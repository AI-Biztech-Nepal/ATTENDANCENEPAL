// Ported from admin-web/lib/useKpiOverview.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
import { useEffect, useMemo, useState } from 'react';
import { supabase } from './supabase';
import { fetchAllChecked } from './kpiLoad';
import { fetchMyCompanyWeekOffConfig } from './weekOff';
import { punchRange, nepalTodayIso } from './shift';
import { computeAttendanceKpis, type AttendanceKpi } from './kpi';
import { addDays } from './taskClock';
import { ATTENDANCE_LOG_COLUMNS, PAYROLL_SUMMARY_COLUMNS } from '../types';
import type { AttendanceLog, CompanyHoliday, Employee, PayrollSummary, Shift } from '../types';

/** What does not change from month to month. */
export type KpiBase = {
  employees: Employee[];
  shifts: Shift[];
  weeklyPatternRows: { employee_id: string; weekday: number; shift_id: string | null }[];
  weeklyOffDay: number | null;
  /** Set when the shifts or weekly patterns could not be read, so lateness may be wrong. */
  problem: string;
};

/** What one month needs. `key` says which month it is, so a slow answer for a month the page has
 * already left is never shown against the new one. */
export type KpiMonthData = {
  key: string;
  summaries: PayrollSummary[];
  logs: AttendanceLog[];
  dailyShiftRows: { employee_id: string; work_date: string; shift_id: string | null }[];
  holidays: CompanyHoliday[];
  leave: { employee_id: string; start_date: string; end_date: string }[];
  /** Set when one of the reads failed, so the month's attendance may be incomplete. */
  problem: string;
};

/** The people and settings behind the numbers. With an `employeeId` it is that one person (whatever their
 * status), otherwise every active employee. */
export async function fetchKpiBase(employeeId?: string): Promise<{ base: KpiBase | null; error: string }> {
  const people = supabase.from('employees').select('*');
  const pattern = supabase.from('employee_weekly_pattern').select('employee_id, weekday, shift_id');
  const [employees, shifts, patternRows, config] = await Promise.all([
    employeeId ? people.eq('id', employeeId) : people.eq('status', 'active'),
    supabase.from('shifts').select('*'),
    employeeId ? pattern.eq('employee_id', employeeId) : pattern,
    fetchMyCompanyWeekOffConfig(),
  ]);
  if (employees.error) return { base: null, error: `Could not load employees: ${employees.error.message}` };
  return {
    error: '',
    base: {
      employees: (employees.data ?? []) as Employee[],
      shifts: (shifts.data ?? []) as Shift[],
      weeklyPatternRows: (patternRows.data ?? []) as KpiBase['weeklyPatternRows'],
      weeklyOffDay: config.weeklyOffDay,
      problem: shifts.error || patternRows.error ? `Could not load the shifts: ${(shifts.error ?? patternRows.error)!.message}.` : '',
    },
  };
}

/** The rows the Payroll report reads for the month `start`..`end` (AD date keys), for everyone or for one
 * person. Punches, saved days and the roster start the day before, and punches run to the day after: see
 * punchRange(). */
export async function fetchKpiMonth(start: string, end: string, employeeId?: string): Promise<KpiMonthData> {
  const [summaries, logs, dailyShiftRows, holidays, leave] = await Promise.all([
    fetchAllChecked<PayrollSummary>((a, b) => {
      let q = supabase.from('payroll_summaries').select(PAYROLL_SUMMARY_COLUMNS).gte('work_date', addDays(start, -1)).lte('work_date', end);
      if (employeeId) q = q.eq('employee_id', employeeId);
      return q.range(a, b);
    }, 'the payroll days'),
    fetchAllChecked<AttendanceLog>((a, b) => {
      let q = supabase
        .from('attendance_logs')
        .select(ATTENDANCE_LOG_COLUMNS)
        .gte('punch_time', punchRange(start, end).since)
        .lt('punch_time', punchRange(start, end).before);
      if (employeeId) q = q.eq('employee_id', employeeId);
      return q.range(a, b);
    }, 'the check-ins'),
    fetchAllChecked<{ employee_id: string; work_date: string; shift_id: string | null }>((a, b) => {
      let q = supabase.from('employee_daily_shifts').select('employee_id, work_date, shift_id').gte('work_date', addDays(start, -1)).lte('work_date', addDays(end, 1));
      if (employeeId) q = q.eq('employee_id', employeeId);
      return q.range(a, b);
    }, 'the daily shifts'),
    supabase.from('company_holidays').select('*').gte('holiday_date', start).lte('holiday_date', end),
    (() => {
      let q = supabase.from('leave_requests').select('employee_id, start_date, end_date').eq('status', 'approved').lte('start_date', end).gte('end_date', start);
      if (employeeId) q = q.eq('employee_id', employeeId);
      return q;
    })(),
  ]);
  const other = holidays.error ?? leave.error;
  return {
    key: `${start}|${end}`,
    summaries: summaries.rows,
    logs: logs.rows,
    dailyShiftRows: dailyShiftRows.rows,
    holidays: (holidays.data ?? []) as CompanyHoliday[],
    leave: (leave.data ?? []) as KpiMonthData['leave'],
    problem: summaries.error || logs.error || dailyShiftRows.error || (other ? `Could not load the holidays and leave: ${other.message}.` : ''),
  };
}

export type KpiOverview = {
  loading: boolean;
  error: string;
  /** Everyone who works there in this month, by name. */
  employees: Employee[];
  attendance: Map<string, AttendanceKpi>;
  today: string;
  /** Set when something behind the attendance figures could not be read. */
  problem: string;
};

/**
 * The people and numbers behind the KPI overview for the month `start`..`end` (AD date keys). The
 * attendance numbers come from the same tables, and the same fallbacks, as the Payroll report.
 */
export function useKpiOverview(start: string, end: string): KpiOverview {
  const [base, setBase] = useState<KpiBase | null>(null);
  const [month, setMonth] = useState<KpiMonthData | null>(null);
  const [error, setError] = useState('');
  const today = nepalTodayIso();

  useEffect(() => {
    let live = true;
    fetchKpiBase().then(r => {
      if (!live) return;
      if (r.error) setError(r.error);
      else setBase(r.base);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    fetchKpiMonth(start, end).then(m => {
      if (live) setMonth(m);
    });
    return () => {
      live = false;
    };
  }, [start, end]);

  const employees = useMemo(
    () =>
      (base?.employees ?? [])
        // Someone who joined after the month ended was not working in it.
        .filter(e => !e.date_of_joining || e.date_of_joining <= end)
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    [base, end]
  );

  const attendance = useMemo(() => {
    if (!base || !month || month.key !== `${start}|${end}`) return null;
    return computeAttendanceKpis({
      employees,
      start,
      end,
      today,
      shifts: base.shifts,
      summaries: month.summaries,
      logs: month.logs,
      dailyShiftRows: month.dailyShiftRows,
      weeklyPatternRows: base.weeklyPatternRows,
      weeklyOffDay: base.weeklyOffDay,
      holidays: month.holidays,
      leave: month.leave,
    });
  }, [base, month, employees, start, end, today]);

  const problem = base?.problem || (month?.key === `${start}|${end}` ? month.problem : '');
  return { loading: !attendance && !error, error, employees, attendance: attendance ?? new Map(), today, problem };
}
