// Ported from admin-web/lib/readCorrectionDay.ts — keep the two in step.
// What one day holds for one person, read for the "fix a missed punch" form: the times already on record, and whether the
// shift that day ends the next morning. A person can read their own punches, roster and shifts.

import { supabase } from './supabase';
import { correctionDays, dayKey, type CorrectionDay, type CorrectionInput } from './correctionDays';
import { addDays, punchRange, nepalTodayIso } from './shift';
import { fetchMyCompanyWeekOffConfig } from './weekOff';
import { ATTENDANCE_LOG_COLUMNS, PAYROLL_SUMMARY_COLUMNS, type AttendanceLog, type CompanyHoliday, type Employee, type PayrollSummary, type Shift } from '../types';

/** Null when it cannot be worked out; the form then starts empty. */
export async function readCorrectionDay(employeeId: string, date: string): Promise<CorrectionDay | null> {
  const eve = addDays(date, -1);
  const punches = punchRange(date, date);
  const [employee, shifts, logs, summaries, roster, pattern, holidays, weekOff] = await Promise.all([
    supabase.from('employees').select('*').eq('id', employeeId).single(),
    supabase.from('shifts').select('*'),
    supabase.from('attendance_logs').select(ATTENDANCE_LOG_COLUMNS).eq('employee_id', employeeId).gte('punch_time', punches.since).lt('punch_time', punches.before),
    supabase.from('payroll_summaries').select(PAYROLL_SUMMARY_COLUMNS).eq('employee_id', employeeId).gte('work_date', eve).lte('work_date', date),
    supabase.from('employee_daily_shifts').select('employee_id, work_date, shift_id').eq('employee_id', employeeId).gte('work_date', eve).lte('work_date', addDays(date, 1)),
    supabase.from('employee_weekly_pattern').select('employee_id, weekday, shift_id').eq('employee_id', employeeId),
    supabase.from('company_holidays').select('*').eq('holiday_date', date),
    fetchMyCompanyWeekOffConfig(),
  ]);
  if (!employee.data) return null;
  const input: CorrectionInput = {
    from: date,
    today: date > nepalTodayIso() ? nepalTodayIso() : date,
    shifts: (shifts.data ?? []) as Shift[],
    logs: (logs.data ?? []) as AttendanceLog[],
    summaries: (summaries.data ?? []) as PayrollSummary[],
    roster: (roster.data ?? []) as CorrectionInput['roster'],
    pattern: (pattern.data ?? []) as CorrectionInput['pattern'],
    holidays: (holidays.data ?? []) as CompanyHoliday[],
    weeklyOffDay: weekOff.weeklyOffDay,
  };
  return correctionDays(input, [employee.data as Employee], Date.now()).get(dayKey(employeeId, date)) ?? null;
}
