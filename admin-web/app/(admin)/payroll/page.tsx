'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import Avatar from '@/components/Avatar';
import StaffSalarySheet from '@/components/StaffSalarySheet';
import PayrollColumnsMenu from '@/components/PayrollColumnsMenu';
import TableExportBar, { downloadExcel } from '@/components/TableExportBar';
import HorizontalScrollButtons from '@/components/HorizontalScrollButtons';
import { fetchCompanyPayrollFormat, fetchCompanyName, type PayrollFormat } from '@/lib/payrollFormat';
import {
  NO_LEAVE_POLICY,
  coveredDaysInRange,
  fetchAll,
  fetchLeavePolicy,
  leavePolicyActive,
  loadLeaveLedgers,
  type LeaveLedger,
  type LeavePolicy,
} from '@/lib/leaveBalance';
import {
  buildPeriodOptions,
  currentSystemYearMonth,
  formatAdDate,
  formatDdMmYyyy,
  systemPeriod,
  type CalendarPeriod,
} from '@/lib/calendar';
import { useCalendarSystem } from '@/lib/calendarSystem';
import {
  applyOvernightShiftCorrection,
  dropPunchesClaimedBySummaries,
  isDeletedDay,
  withoutSupersededSummaries,
  buildWeeklyPatternByEmployee,
  computeDayStatusForResolvedShift,
  formatHoursMinutes,
  isWeekOff,
  nepalDateKey,
  nepalTodayIso,
  resolveShiftForDate,
  type DailyShiftByDate,
  addDays,
  punchRange,
} from '@/lib/shift';
import { fetchMyCompanyWeekOffConfig, leaveDatesByEmployee, weekOffDatesByGender } from '@/lib/weekOff';
import { fetchHrOwnEmployeeId } from '@/lib/reviewAttendance';
import {
  DEFAULT_PAYROLL_REPORT_COLUMNS,
  loadPayrollReportColumns,
  normalizePayrollReportColumns,
  savePayrollReportColumns,
  PAYROLL_REPORT_COLUMNS_KEY,
  type PayrollReportColumns,
} from '@/lib/payrollReportColumns';
import type { AttendanceLog, CompanyHoliday, Employee, LeaveRequest, PayrollSummary, Shift } from '@/lib/types';
import { ATTENDANCE_LOG_COLUMNS, PAYROLL_SUMMARY_COLUMNS } from '@/lib/types';

/** Decimal hours (e.g. row.hours, row.overtime) -> "Xh Ym". */
function fmtHrs(hours: number) {
  return formatHoursMinutes(Math.round(hours * 60));
}

export default function PayrollPage() {
  const { system } = useCalendarSystem();
  const [period, setPeriod] = useState<CalendarPeriod>(() => {
    const { year, month } = currentSystemYearMonth(system);
    return systemPeriod(system, year, month);
  });
  const [summaries, setSummaries] = useState<PayrollSummary[]>([]);
  const [logs, setLogs] = useState<AttendanceLog[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [dailyShiftRows, setDailyShiftRows] = useState<{ employee_id: string; work_date: string; shift_id: string | null }[]>([]);
  const [weeklyOffDay, setWeeklyOffDay] = useState<number | null>(null);
  const [holidays, setHolidays] = useState<CompanyHoliday[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [weeklyPatternRows, setWeeklyPatternRows] = useState<{ employee_id: string; weekday: number; shift_id: string | null }[]>([]);
  const [configLoaded, setConfigLoaded] = useState(false);
  // Yearly paid-leave balance (lib/leaveBalance.ts, set on the Leave page):
  // an absent working day it still covers is paid, and Week Off work earns
  // leave instead of overtime pay.
  const [leavePolicy, setLeavePolicy] = useState<LeavePolicy>(NO_LEAVE_POLICY);
  const [leaveLedgers, setLeaveLedgers] = useState<Map<string, LeaveLedger>>(new Map());
  const [pendingSalary, setPendingSalary] = useState<Record<string, string>>({});
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
  const [editingSalaryId, setEditingSalaryId] = useState<string | null>(null);
  // An HR's own staff record: someone else sets their pay (20261207180000_own_record.sql).
  const [ownId, setOwnId] = useState('');
  useEffect(() => {
    fetchHrOwnEmployeeId().then(setOwnId);
  }, []);
  // Overtime pay is derived from the monthly Salary against an assumed
  // standard workday — both editable per-view here, seeded from (and
  // savable back to) the company's own saved default (companies.
  // ot_hours_per_day/ot_multiplier) rather than a hardcoded 8h/1.5x.
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [otHoursPerDay, setOtHoursPerDay] = useState(8);
  const [otMultiplier, setOtMultiplier] = useState(1.5);
  // Read-only here — set on the Salary Structure page. Applied to each
  // row's attendance-adjusted Total Salary (not the flat monthly Basic), so
  // these amounts shrink for a partial/absent period just like the pay
  // itself does; "SSF by Employee" is the renamed former "TDS" rate, same
  // company-wide column (companies.tds_rate) under the hood.
  const [pfRate, setPfRate] = useState(10);
  const [ssfRate, setSsfRate] = useState(11);
  const [ssfByEmployeeRate, setSsfByEmployeeRate] = useState(0);
  const [overtimeAllowanceRate, setOvertimeAllowanceRate] = useState(0);
  const [otDefaultsDirty, setOtDefaultsDirty] = useState(false);
  const [savingOtDefaults, setSavingOtDefaults] = useState(false);
  const [dataRange, setDataRange] = useState<{ earliest: Date; latest: Date } | null>(null);
  const [employeeId, setEmployeeId] = useState('all');
  const [loading, setLoading] = useState(true);
  // Null until resolved. One customer runs a completely different
  // fixed-salary report (StaffSalarySheet) instead of this one.
  const [payrollFormat, setPayrollFormat] = useState<PayrollFormat | null>(null);
  // undefined leaves the title alone (see usePageTitle) — the
  // staff_salary_sheet branch renders <StaffSalarySheet />, which owns its
  // own title via its own usePageTitle call.
  usePageTitle(payrollFormat === 'staff_salary_sheet' ? undefined : payrollFormat === null ? 'Payroll Report' : 'Attendance-based Payroll Controller');
  // The tenant's own name — printed as the report's document header.
  const [companyName, setCompanyName] = useState<string | null>(null);
  // Optional columns hidden from the report. The same switches are on the
  // Salary Structure page (the cog above its table) — one saved choice
  // (localStorage, see lib/payrollReportColumns). A hidden column is
  // dropped from the table AND from the printed / PDF copy — it's simply not
  // rendered, not print:hidden. Loaded in an effect (not useState init) so
  // server render and first client render match; a `storage` listener keeps
  // an open report tab in sync when the choice is changed elsewhere.
  const [visibleCols, setVisibleCols] = useState<PayrollReportColumns>(DEFAULT_PAYROLL_REPORT_COLUMNS);

  useEffect(() => {
    setVisibleCols(loadPayrollReportColumns());
    function onStorage(e: StorageEvent) {
      if (e.key !== PAYROLL_REPORT_COLUMNS_KEY) return;
      try {
        setVisibleCols(e.newValue ? normalizePayrollReportColumns(JSON.parse(e.newValue)) : DEFAULT_PAYROLL_REPORT_COLUMNS);
      } catch {
        setVisibleCols(DEFAULT_PAYROLL_REPORT_COLUMNS);
      }
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  // Every optional column on this report. One shared value with the Salary
  // Structure cog, so PF / SSF / Overtime flipped here hide the same column
  // there and vice versa, and a change shows up on every payroll surface.
  const REPORT_COLUMN_OPTIONS: [keyof PayrollReportColumns, string][] = [
    ['workedDays', 'Worked Days'],
    ['totalHours', 'Total Hours'],
    ['overtime', 'Overtime'],
    ['lateEarly', 'Late / Early Days'],
    ['pf', 'PF'],
    ['ssfEmployer', 'SSF by Employer'],
    ['ssfEmployee', 'SSF by Employee'],
    // Only offered once the company uses the yearly leave balance.
    ...(leavePolicyActive(leavePolicy, employees) ? ([['paidLeave', 'Paid Leave']] as [keyof PayrollReportColumns, string][]) : []),
  ];
  function toggleVisibleCol(key: keyof PayrollReportColumns) {
    setVisibleCols(c => {
      const next = { ...c, [key]: !c[key] };
      savePayrollReportColumns(next);
      return next;
    });
  }

  // How Basic is turned into this period's pay:
  //  'hourly' — monthly Basic ÷ (working days × hours/day) = an hourly rate,
  //             paid per hour actually worked (+ a clean day per paid-off day).
  //             The long-standing default; a partial day pays partial.
  //  'daily'  — monthly Basic ÷ working days = a day rate, paid per day present
  //             (a partial day still counts as a whole day) + each paid-off day.
  //  'flat'   — ignore attendance, pay the full stored Basic every period
  //             (StaffSalarySheet's fixed-salary model).
  // "Working days" = calendar days in the period − weekly-offs − holidays, so a
  // full month of attendance earns exactly the full Basic. A per-view choice,
  // not persisted.
  const [salaryMode, setSalaryMode] = useState<'hourly' | 'daily' | 'flat'>('hourly');
  const tableScrollRef = useRef<HTMLDivElement>(null);

  // The Overtime toggle drives three columns (Overtime hours, Overtime Salary
  // and the Overtime Allowance); PF, SSF by Employer and SSF by Employee one
  // each — the same switches the Salary Structure table reads. Deductions
  // drives six (Allowance, PF, SSF by Employer, SSF by Employee, Overtime
  // Allowance, Net Payable).
  const hiddenColCount =
    (visibleCols.workedDays ? 0 : 1) +
    (visibleCols.totalHours ? 0 : 1) +
    (visibleCols.overtime ? 0 : 3) +
    (visibleCols.lateEarly ? 0 : 1) +
    (visibleCols.pf ? 0 : 1) +
    (visibleCols.ssfEmployer ? 0 : 1) +
    (visibleCols.ssfEmployee ? 0 : 1) +
    (visibleCols.deductions ? 0 : 6);

  const { start, end } = period;

  // The day-1-to-last-day breakdown lives on its own page (not a popup or
  // an inline dropdown — both fought this page's layout) — carries the
  // current period and overtime settings along since that page has no
  // period picker of its own. The per-employee "count overtime pay?" toggle
  // lives on that page now, not here.
  function detailHref(employeeId: string) {
    const params = new URLSearchParams({
      start,
      end,
      otHoursPerDay: String(otHoursPerDay),
      otMultiplier: String(otMultiplier),
      // Carry the pay basis so the employee's breakdown page reconciles with
      // the row the admin clicked.
      mode: salaryMode,
    });
    return `/payroll/${employeeId}?${params.toString()}`;
  }

  // One customer runs a fixed-salary report instead of this one — resolved
  // on its own so nothing shared changes for everybody else.
  useEffect(() => {
    fetchCompanyPayrollFormat().then(setPayrollFormat);
    fetchCompanyName().then(setCompanyName);
  }, []);

  // The oldest/newest punch on record — bounds the period dropdown to
  // months that actually have data instead of listing years of empty ones.
  useEffect(() => {
    fetchMyCompanyWeekOffConfig().then(({ companyId, weeklyOffDay, otHoursPerDay, otMultiplier, pfRate, ssfRate, tdsRate, overtimeRate }) => {
      setCompanyId(companyId);
      setWeeklyOffDay(weeklyOffDay);
      setOtHoursPerDay(otHoursPerDay);
      setOtMultiplier(otMultiplier);
      setPfRate(pfRate);
      setSsfRate(ssfRate);
      setSsfByEmployeeRate(tdsRate);
      setOvertimeAllowanceRate(overtimeRate);
      setConfigLoaded(true);
    });
    // Not date-scoped (a pattern applies to every week) — see
    // resolveShiftForDate(), which always falls back to it.
    supabase
      .from('employee_weekly_pattern')
      .select('employee_id, weekday, shift_id')
      .then(({ data }) => setWeeklyPatternRows(data ?? []));
    fetchLeavePolicy().then(setLeavePolicy);
  }, []);

  // The Paid Leave switch in the cog turns the balance off for this report.
  const leaveOn = visibleCols.paidLeave && leavePolicyActive(leavePolicy, employees);

  async function saveOtDefaults() {
    if (!companyId) return;
    setSavingOtDefaults(true);
    const { error } = await supabase
      .from('companies')
      .update({ ot_hours_per_day: otHoursPerDay, ot_multiplier: otMultiplier })
      .eq('id', companyId);
    setSavingOtDefaults(false);
    if (!error) setOtDefaultsDirty(false);
  }

  useEffect(() => {
    Promise.all([
      supabase.from('attendance_logs').select('punch_time').order('punch_time', { ascending: true }).limit(1),
      supabase.from('attendance_logs').select('punch_time').order('punch_time', { ascending: false }).limit(1),
    ]).then(([earliestRes, latestRes]) => {
      const earliest = earliestRes.data?.[0]?.punch_time;
      const latest = latestRes.data?.[0]?.punch_time;
      if (!earliest || !latest) {
        setDataRange(null);
        return;
      }
      setDataRange({ earliest: new Date(earliest), latest: new Date(latest) });
    });
  }, []);

  // Picking a period is switching to whichever calendar's real months — BS
  // Shrawan, Bhadra, ... in BS mode, AD January, February, ... in AD mode —
  // each option's start/end is that month's own true day-1-to-last-day span
  // (see Period/monthDateRange), never an AD month wearing a BS label.
  // Toggling AD/BS resets to "this month" in the newly active system, since
  // the previously selected month rarely has an equivalent boundary in the
  // other system.
  useEffect(() => {
    const { year, month } = currentSystemYearMonth(system);
    setPeriod(systemPeriod(system, year, month));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [system]);

  // One flat list of every period this dropdown can jump to, instead of a
  // separate Month select + Year select — picking a period is then one
  // selection instead of two. Bounded to where actual data exists (capped
  // to a max of 12 months back even if data goes further), but "now" is
  // always included so you can jump to the current month before any of its
  // data exists yet.
  const periodOptions = useMemo(() => buildPeriodOptions(system, dataRange, period), [system, dataRange, period]);

  // Same data + same live-calc fallback the Attendance Report page uses
  // (payroll_summaries where the nightly job has run, computeDayStatus()
  // against raw punches where it hasn't) — so a day shows up here exactly
  // when it shows up there, with the same numbers.
  function reload() {
    setLoading(true);
    Promise.all([
      // payroll_summaries/attendance_logs/employee_daily_shifts are one row
      // per employee per day (or per punch) — a company-wide month easily
      // passes PostgREST's default 1000-row cap on a plain select(), which
      // silently truncates rather than erroring. fetchAll pages through
      // every row instead (same fix already applied in leaveBalance.ts for
      // the same three tables).
      fetchAll<PayrollSummary>((a, b) =>
        supabase.from('payroll_summaries').select(PAYROLL_SUMMARY_COLUMNS).gte('work_date', addDays(start, -1)).lte('work_date', end).range(a, b)
      ),
      fetchAll<AttendanceLog>((a, b) =>
        supabase
          .from('attendance_logs')
          .select(ATTENDANCE_LOG_COLUMNS)
          .gte('punch_time', punchRange(start, end).since)
          .lt('punch_time', punchRange(start, end).before)
          .range(a, b)
      ),
      supabase.from('shifts').select('*'),
      supabase.from('employees').select('*').eq('status', 'active'),
      fetchAll<{ employee_id: string; work_date: string; shift_id: string | null }>((a, b) =>
        supabase.from('employee_daily_shifts').select('employee_id, work_date, shift_id').gte('work_date', addDays(start, -1)).lte('work_date', addDays(end, 1)).range(a, b)
      ),
      supabase.from('company_holidays').select('*').gte('holiday_date', start).lte('holiday_date', end),
      supabase.from('leave_requests').select('*').eq('status', 'approved').lte('start_date', end).gte('end_date', start),
    ]).then(([summaries, logs, shiftsRes, employeesRes, rosterRows, holidaysRes, leaveRes]) => {
      // Rows a correction on another date has superseded are left out.
      setSummaries(withoutSupersededSummaries(summaries));
      setLogs(logs);
      setShifts(shiftsRes.data ?? []);
      setEmployees(employeesRes.data ?? []);
      setDailyShiftRows(rosterRows);
      setHolidays(holidaysRes.data ?? []);
      setLeaveRequests(leaveRes.data ?? []);
      setLoading(false);
    });
  }

  useEffect(reload, [start, end]);

  // Walked from 1 Shrawan rather than just this period, so absences earlier
  // in the year have already used their share of the balance.
  useEffect(() => {
    // A staff_salary_sheet company renders StaffSalarySheet, which loads its own.
    if (payrollFormat !== 'standard' || !configLoaded || !leaveOn || employees.length === 0) {
      setLeaveLedgers(new Map());
      return;
    }
    let cancelled = false;
    loadLeaveLedgers({ employees, policy: leavePolicy, weeklyOffDay, until: end, periodStart: start }).then(m => {
      if (!cancelled) setLeaveLedgers(m);
    });
    return () => {
      cancelled = true;
    };
  }, [payrollFormat, employees, leaveOn, leavePolicy, weeklyOffDay, configLoaded, start, end]);

  const dailyShiftByDate: DailyShiftByDate = useMemo(() => {
    const map: DailyShiftByDate = new Map();
    for (const r of dailyShiftRows) {
      let perDate = map.get(r.employee_id);
      if (!perDate) {
        perDate = new Map();
        map.set(r.employee_id, perDate);
      }
      perDate.set(r.work_date, r.shift_id);
    }
    return map;
  }, [dailyShiftRows]);

  // Company-wide Week-off (recurring day + ad-hoc holidays) and approved
  // Leave both count as paid days below, even with zero punches — distinct
  // from the per-employee roster Week Off (dailyShiftByDate), which affects
  // late/early classification but was never actually paid (see calc below).
  // A per-employee lookup: gender-scoped holidays (e.g. Teej) are a paid day
  // off only for the employees they cover.
  const weekOffDatesFor = useMemo(
    () => weekOffDatesByGender(start, end, weeklyOffDay, holidays),
    [start, end, weeklyOffDay, holidays]
  );
  const leaveByEmployee = useMemo(() => leaveDatesByEmployee(leaveRequests), [leaveRequests]);
  const weeklyPattern = useMemo(() => buildWeeklyPatternByEmployee(weeklyPatternRows), [weeklyPatternRows]);

  const daysInRange = useMemo(() => (new Date(end).getTime() - new Date(start).getTime()) / 86400000 + 1, [start, end]);
  // For attendance counting only (possibleDays/absentDays below) — a period
  // running into the future (this month, viewed mid-month) shouldn't count
  // days that haven't happened yet as "absent". daysInRange itself stays the
  // full period length everywhere else (salary is prorated over the whole
  // month regardless of how much of it has elapsed).
  const elapsedDaysInRange = useMemo(() => {
    const today = nepalTodayIso();
    const elapsedEnd = end < today ? end : today;
    return start > elapsedEnd ? 0 : (new Date(elapsedEnd).getTime() - new Date(start).getTime()) / 86400000 + 1;
  }, [start, end]);

  const scopedEmployees = useMemo(
    () => (employeeId === 'all' ? employees : employees.filter(e => e.id === employeeId)),
    [employees, employeeId]
  );

  const byEmployee = useMemo(() => {
    const days: string[] = [];
    const cur = new Date(start + 'T00:00:00Z');
    const endDate = new Date(end + 'T00:00:00Z');
    while (cur <= endDate) {
      days.push(cur.toISOString().slice(0, 10));
      cur.setUTCDate(cur.getUTCDate() + 1);
    }

    const map = new Map<
      string,
      {
        id: string;
        enrollId: string;
        name: string;
        salary: number | null;
        allowance: number;
        days: number;
        /** Days present that are already FINISHED (before today) — an
         * in-progress day isn't earned pay yet in per-day mode. `days`
         * itself still counts today for the Worked Days column. */
        daysToYesterday: number;
        hours: number;
        overtime: number;
        /** Week Off hours that earned leave instead of pay (yearly leave
         * balance). Inside `hours`, but never paid — see calculatedSalary. */
        leaveEarningHours: number;
        lateDays: number;
        earlyDays: number;
        /** Punchless-but-paid days: company Week-off + approved Leave. Used for
         * the absent-days headline. */
        paidOffDays: number;
        /** Approved-Leave days that fall on a working day (a subset of
         * paidOffDays, minus the week-offs). Only these earn extra pay on top
         * of days present — week-offs are already priced into the working-days
         * divisor below. */
        paidLeaveDays: number;
        /** Days in the period that count toward a full month's pay: calendar
         * days minus this employee's weekly-offs and (gender-scoped) holidays.
         * The divisor for the per-day / per-hour rate. */
        workingDays: number;
      }
    >();
    for (const emp of scopedEmployees) {
      map.set(emp.id, {
        id: emp.id,
        enrollId: emp.fingerprint_id ?? '—',
        name: emp.name,
        salary: emp.salary,
        allowance: emp.allowance ?? 0,
        days: 0,
        daysToYesterday: 0,
        hours: 0,
        overtime: 0,
        leaveEarningHours: 0,
        lateDays: 0,
        earlyDays: 0,
        paidOffDays: 0,
        paidLeaveDays: 0,
        workingDays: Math.max(1, Math.round(daysInRange) - weekOffDatesFor(emp.gender).size),
      });
    }

    const today = nepalTodayIso();

    // Per-employee: raw same-date bucketing, corrected for any day whose
    // resolved shift crosses midnight — same fix as the Attendance Report
    // page, computed once per employee rather than inside the day loop.
    const logsByEmployeeDay = new Map<string, Map<string, AttendanceLog[]>>();
    for (const emp of scopedEmployees) {
      const empLogs = logs.filter(l => l.employee_id === emp.id);
      const byDate = new Map<string, AttendanceLog[]>();
      for (const day of days) {
        const dayLogs = empLogs.filter(l => nepalDateKey(l.punch_time) === day);
        if (dayLogs.length > 0) byDate.set(day, dayLogs);
      }
      applyOvernightShiftCorrection(byDate, empLogs, emp, shifts, dailyShiftByDate, weekOffDatesFor(emp.gender), weeklyPattern, days);
      // A punch another day's saved row already owns isn't this day's too.
      dropPunchesClaimedBySummaries(byDate, summaries.filter(s => s.employee_id === emp.id), today);
      logsByEmployeeDay.set(emp.id, byDate);
    }

    for (const day of days) {
      for (const emp of scopedEmployees) {
        const row = map.get(emp.id);
        if (!row) continue;
        const weekOffDateSet = weekOffDatesFor(emp.gender);
        // Today can still gain punches after its payroll_summaries row was
        // computed (that row isn't re-run until tomorrow's nightly job), so
        // always compute today live rather than trusting a possibly-stale
        // summary. Past days' summaries are already final.
        const summary = day === today ? undefined : summaries.find(s => s.employee_id === emp.id && s.work_date === day);
        // A summary row with no check_in is not a worked day — the nightly
        // job swept in a Week Off / Absent day, or the only punch was claimed
        // by an overnight shift the day before. Fall through so it's scored
        // as a paid day off / absence, not counted toward worked days or pay.
        // Week Off attendance that earns leave (yearly leave balance) is paid
        // in leave days only — not as a day or hours of Basic, not overtime.
        const weekOffWorkEarnsLeave = () =>
          leaveOn &&
          leavePolicy.weekOffWorkEarnsLeave &&
          isWeekOff(resolveShiftForDate(emp, shifts, day, dailyShiftByDate, weekOffDateSet, weeklyPattern));
        if (summary && summary.check_in) {
          const earnsLeave = weekOffWorkEarnsLeave();
          row.days += 1;
          if (!earnsLeave) row.daysToYesterday += 1; // a summary row only exists for a past day
          row.hours += Number(summary.total_hours);
          if (earnsLeave) row.leaveEarningHours += Number(summary.total_hours);
          else row.overtime += Number(summary.overtime_hours);
          if (summary.is_late) row.lateDays += 1;
          if (summary.is_early_departure) row.earlyDays += 1;
          continue;
        }
        // A day an admin deleted has no attendance, whatever punches it had.
        const dayLogs = isDeletedDay(summary)
          ? []
          : (logsByEmployeeDay.get(emp.id)?.get(day) ?? []).sort((a, b) => a.punch_time.localeCompare(b.punch_time));
        if (dayLogs.length === 0) {
          // No punch, but still a paid day: company Week-off, a per-employee
          // Week Off picked on the Weekly/Monthly Roster (checked via the
          // same resolveShiftForDate() a day WITH punches already uses
          // below — its own doc comment explains why a roster row wins over
          // the company-wide date), or approved Leave. Tracked separately
          // from `hours`/`days` (which stay a pure worked-attendance count)
          // and added as its own credit in calculatedSalary() below.
          const resolved = resolveShiftForDate(emp, shifts, day, dailyShiftByDate, weekOffDateSet, weeklyPattern);
          const offDay = isWeekOff(resolved);
          const onLeave = leaveByEmployee.get(emp.id)?.has(day) ?? false;
          if (offDay || onLeave) {
            row.paidOffDays += 1;
            // Leave on an actual working day is the only paid-off day that
            // earns pay on top of days present — a week-off is already covered
            // by dividing Basic over working days, not calendar days. Only
            // finished days are earned (see daysToYesterday).
            // With a yearly leave balance, paid leave comes from the ledger
            // (after the loop) — leave past the balance is not paid.
            if (!leaveOn && onLeave && !offDay && day < today) row.paidLeaveDays += 1;
          }
          continue;
        }
        // Not yet processed by compute_payroll_summaries() — compute live
        // from the raw punches, same as the Attendance Report page does.
        const resolved = resolveShiftForDate(emp, shifts, day, dailyShiftByDate, weekOffDateSet, weeklyPattern);
        const live = computeDayStatusForResolvedShift(dayLogs, resolved);
        const earnsLeave = leaveOn && leavePolicy.weekOffWorkEarnsLeave && isWeekOff(resolved);
        row.days += 1;
        if (day < today && !earnsLeave) row.daysToYesterday += 1;
        row.hours += live.totalMinutes / 60;
        if (earnsLeave) row.leaveEarningHours += live.totalMinutes / 60;
        else row.overtime += live.overtimeMinutes / 60;
        if (live.isLate && !emp.attendance_exempt) row.lateDays += 1;
        if (live.isEarly && !emp.attendance_exempt) row.earlyDays += 1;
      }
    }
    // Absent / leave days the yearly balance paid for — earned like approved
    // Leave always was (calculatedSalary below).
    if (leaveOn) {
      for (const row of map.values()) row.paidLeaveDays = coveredDaysInRange(leaveLedgers.get(row.id), start, end);
    }
    return Array.from(map.values()).sort((a, b) => a.enrollId.localeCompare(b.enrollId, undefined, { numeric: true, sensitivity: 'base' }));
  }, [summaries, logs, shifts, scopedEmployees, start, end, daysInRange, dailyShiftByDate, weekOffDatesFor, leaveByEmployee, weeklyPattern, leaveOn, leavePolicy, leaveLedgers]);

  const totals = useMemo(() => {
    const totalHours = byEmployee.reduce((s, r) => s + r.hours, 0);
    const overtimeHours = byEmployee.reduce((s, r) => s + r.overtime, 0);
    const workedDays = byEmployee.reduce((s, r) => s + r.days, 0);
    const paidOffDays = byEmployee.reduce((s, r) => s + r.paidOffDays, 0);
    const lateDays = byEmployee.reduce((s, r) => s + r.lateDays, 0);
    const earlyDays = byEmployee.reduce((s, r) => s + r.earlyDays, 0);
    const possibleDays = scopedEmployees.length * elapsedDaysInRange;
    const absentDays = Math.max(0, possibleDays - workedDays - paidOffDays);
    const attendancePct = possibleDays ? Math.round((workedDays / possibleDays) * 1000) / 10 : 0;
    const totalEmployeeSalary = byEmployee.reduce((s, r) => s + (r.salary ?? 0), 0);
    const totalSalaryPayable = byEmployee.reduce((s, r) => s + (calculatedSalary(r) ?? 0), 0);
    const totalOvertimeSalary = byEmployee.reduce((s, r) => s + (overtimeSalary(r) ?? 0), 0);
    const totalAllowance = byEmployee.reduce((s, r) => s + r.allowance, 0);
    const totalPf = byEmployee.reduce((s, r) => s + (pfDeduction(r) ?? 0), 0);
    const totalSsf = byEmployee.reduce((s, r) => s + (ssfDeduction(r) ?? 0), 0);
    const totalSsfByEmployee = byEmployee.reduce((s, r) => s + (ssfByEmployeeDeduction(r) ?? 0), 0);
    const totalOvertimeAllowance = byEmployee.reduce((s, r) => s + (overtimeAllowance(r) ?? 0), 0);
    const totalNetPayable = byEmployee.reduce((s, r) => s + (netPayable(r) ?? 0), 0);
    return {
      totalHours,
      overtimeHours,
      workedDays,
      absentDays,
      lateDays,
      earlyDays,
      attendancePct,
      totalEmployeeSalary,
      totalSalaryPayable,
      totalOvertimeSalary,
      totalAllowance,
      totalPf,
      totalSsf,
      totalSsfByEmployee,
      totalOvertimeAllowance,
      totalNetPayable,
    };
    // visibleCols: the PF and Overtime switches change the deduction / allowance
    // / Net Payable figures summed here, not just which columns are drawn.
  }, [byEmployee, scopedEmployees, daysInRange, elapsedDaysInRange, otHoursPerDay, otMultiplier, pfRate, ssfRate, ssfByEmployeeRate, overtimeAllowanceRate, salaryMode, visibleCols.pf, visibleCols.overtime]);

  // Row shape the pay math needs — a `byEmployee` entry.
  type PayRow = (typeof byEmployee)[number];

  // Basic → this period's earned pay, per the `salaryMode` picked above.
  // The rate divisor is the employee's WORKING days (calendar days − weekly-offs
  // − holidays), so a full month of attendance earns exactly the full Basic.
  //
  //  hourly: rate = Basic / (workingDays × hours/day); pay = rate × hours
  //          actually worked. Overtime hours (already inside `hours`) are taken
  //          back out and paid separately below at the multiplier. Each paid
  //          Leave day on a working day adds one clean standard day = rate ×
  //          hours/day (week-offs are already priced into the divisor).
  //  daily / flat: rate = Basic / workingDays; pay = rate × (days present +
  //          paid Leave days). A partial day still counts as one whole day; an
  //          absent working day earns nothing.
  function calculatedSalary(row: PayRow): number | null {
    if (row.salary == null) return null;
    const divisorDays = Math.max(1, row.workingDays);
    if (salaryMode === 'daily' || salaryMode === 'flat') {
      const dayRate = row.salary / divisorDays;
      return Math.round(dayRate * (row.daysToYesterday + row.paidLeaveDays));
    }
    const hourlyRate = row.salary / (divisorDays * otHoursPerDay);
    const regularHours = Math.max(0, row.hours - row.overtime - row.leaveEarningHours);
    return Math.round(hourlyRate * regularHours + hourlyRate * otHoursPerDay * row.paidLeaveDays);
  }

  // Overtime is always paid by the hour (even in 'daily' mode) — it's extra
  // hours, not extra days — at the working-days hourly rate × the multiplier.
  function overtimeSalary(row: PayRow): number | null {
    if (row.salary == null) return null;
    if (row.overtime <= 0) return 0;
    const hourlyRate = row.salary / (Math.max(1, row.workingDays) * otHoursPerDay);
    return Math.round(hourlyRate * otMultiplier * row.overtime);
  }

  function totalSalary(row: PayRow): number | null {
    const calculated = calculatedSalary(row);
    if (calculated == null) return null;
    // Hiding the Overtime column also takes overtime pay out of the total —
    // "not shown" means "not counted" for this report.
    return calculated + (visibleCols.overtime ? overtimeSalary(row) ?? 0 : 0);
  }

  // PF / SSF by Employer / SSF by Employee / Overtime Allowance from the Salary
  // Structure page, applied here to the attendance-adjusted amount actually
  // earned this period (calculatedSalary + real overtime pay, regardless of
  // whether the Overtime column itself is currently hidden) rather than the
  // flat monthly Basic — so these shrink for a partial/absent period the
  // same way the pay itself does. Overtime Allowance is a flat % add-on,
  // distinct from the hours-based Overtime Salary already in this report.
  function netPayableBase(row: PayRow): number | null {
    const calculated = calculatedSalary(row);
    if (calculated == null) return null;
    return calculated + (overtimeSalary(row) ?? 0);
  }
  // Off (a company with no PF scheme) means PF is out of Net Payable, not
  // just off the printed table — matches computeSalaryFigures() on Salary
  // Structure/effectivePf, which the same reasoning already applies to.
  function pfDeduction(row: Parameters<typeof netPayableBase>[0]): number | null {
    if (!visibleCols.pf) return 0;
    const base = netPayableBase(row);
    return base == null ? null : Math.round((base * pfRate) / 100);
  }
  function ssfDeduction(row: Parameters<typeof netPayableBase>[0]): number | null {
    const base = netPayableBase(row);
    return base == null ? null : Math.round((base * ssfRate) / 100);
  }
  function ssfByEmployeeDeduction(row: Parameters<typeof netPayableBase>[0]): number | null {
    const base = netPayableBase(row);
    return base == null ? null : Math.round((base * ssfByEmployeeRate) / 100);
  }
  // Same rule as Total Salary's overtime pay above and Salary Structure's
  // Overtime column: off means out of Net Payable, not just off the table.
  // (SSF by Employer / by Employee have no such rule — hiding one is display
  // only and Net Payable still deducts it, as on Salary Structure.)
  function overtimeAllowance(row: Parameters<typeof netPayableBase>[0]): number | null {
    if (!visibleCols.overtime) return 0;
    const base = netPayableBase(row);
    return base == null ? null : Math.round((base * overtimeAllowanceRate) / 100);
  }
  // Allowance is added flat here, never prorated by attendance and never
  // part of the PF/SSF/SSF-by-Employee/Overtime-Allowance percentage base
  // above — those stay Basic-only, exactly like computeSalaryFigures() on
  // Salary Structure. This Net Payable is computed straight from Basic +
  // Allowance, not from a "gross" intermediate — same reasoning as
  // computeSalaryFigures(): Salary Structure's Gross now folds in SSF by
  // Employer for display, but that must never change what Net Payable
  // itself works out to.
  function netPayable(row: Parameters<typeof netPayableBase>[0] & { allowance: number }): number | null {
    const base = netPayableBase(row);
    if (base == null) return null;
    return base + row.allowance - pfDeduction(row)! - ssfDeduction(row)! - ssfByEmployeeDeduction(row)! + overtimeAllowance(row)!;
  }

  function exportCsv() {
    // The export mirrors the on-screen report — columns hidden via the
    // settings menu are left out here too.
    const header = [
      'ID',
      'Employee',
      ...(visibleCols.workedDays ? ['Worked Days'] : []),
      ...(visibleCols.totalHours ? ['Total Hours'] : []),
      ...(visibleCols.overtime ? ['Overtime'] : []),
      'Late Days',
      'Early Days',
      'Salary',
      'Calculated Salary',
      ...(visibleCols.overtime ? ['Overtime Salary'] : []),
      'Total Salary',
      ...(visibleCols.deductions
        ? [
            'Allowance',
            ...(visibleCols.pf ? [`PF (${pfRate}%)`] : []),
            ...(visibleCols.ssfEmployer ? [`SSF by Employer (${ssfRate}%)`] : []),
            ...(visibleCols.ssfEmployee ? [`SSF by Employee (${ssfByEmployeeRate}%)`] : []),
            ...(visibleCols.overtime ? [`Overtime Allowance (${overtimeAllowanceRate}%)`] : []),
            'Net Payable',
          ]
        : []),
    ];
    const lines = byEmployee.map(row => [
      row.enrollId,
      row.name,
      ...(visibleCols.workedDays ? [row.days] : []),
      ...(visibleCols.totalHours ? [fmtHrs(row.hours)] : []),
      ...(visibleCols.overtime ? [fmtHrs(row.overtime)] : []),
      row.lateDays,
      row.earlyDays,
      row.salary ?? '',
      calculatedSalary(row) ?? '',
      ...(visibleCols.overtime ? [overtimeSalary(row) ?? ''] : []),
      totalSalary(row) ?? '',
      ...(visibleCols.deductions
        ? [
            row.allowance,
            ...(visibleCols.pf ? [pfDeduction(row) ?? ''] : []),
            ...(visibleCols.ssfEmployer ? [ssfDeduction(row) ?? ''] : []),
            ...(visibleCols.ssfEmployee ? [ssfByEmployeeDeduction(row) ?? ''] : []),
            ...(visibleCols.overtime ? [overtimeAllowance(row) ?? ''] : []),
            netPayable(row) ?? '',
          ]
        : []),
    ]);
    downloadExcel(`payroll_${start}_to_${end}.csv`, header, lines);
  }

  async function applySalaryChange(employeeId: string, salary: string) {
    const { error } = await supabase.from('employees').update({ salary: salary ? Number(salary) : null }).eq('id', employeeId);
    return error;
  }

  // Each row saves/cancels on its own — no single bulk "save everything"
  // button, so one row's edit can't accidentally carry another row's
  // half-finished edit along with it.
  function hasPendingSalaryChange(row: { id: string; salary: number | null }): boolean {
    const draft = pendingSalary[row.id];
    if (draft === undefined) return false;
    return draft !== (row.salary != null ? String(row.salary) : '');
  }

  async function saveSalaryRow(employeeId: string) {
    const draft = pendingSalary[employeeId];
    if (draft === undefined) return;
    setSavingRowId(employeeId);
    const error = await applySalaryChange(employeeId, draft);
    setSavingRowId(null);
    if (error) {
      alert(`Could not save: ${error.message}`);
      return;
    }
    setPendingSalary(p => {
      const next = { ...p };
      delete next[employeeId];
      return next;
    });
    setEditingSalaryId(null);
    reload();
  }

  function cancelSalaryRow(employeeId: string) {
    setPendingSalary(p => {
      const next = { ...p };
      delete next[employeeId];
      return next;
    });
    setEditingSalaryId(null);
  }

  // Plain functions returning JSX (not components) so the same edit-in-place
  // markup can be reused by both the desktop table and the mobile card list
  // below without wrapping it in a nested component — a nested component
  // would get a fresh identity every render and remount (losing focus on
  // the salary input while typing).
  function salaryCellContent(row: (typeof byEmployee)[number]) {
    return editingSalaryId === row.id ? (
      <>
        <input
          autoFocus
          type="number"
          min="0"
          step="0.01"
          placeholder="—"
          value={pendingSalary[row.id] ?? (row.salary != null ? String(row.salary) : '')}
          onChange={e => setPendingSalary(p => ({ ...p, [row.id]: e.target.value }))}
          className="w-28 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600"
        />
        {hasPendingSalaryChange(row) && (
          <div className="mt-1 flex gap-2">
            <button
              onClick={() => cancelSalaryRow(row.id)}
              disabled={savingRowId === row.id}
              className="text-xs font-medium text-slate-500 hover:underline disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              onClick={() => saveSalaryRow(row.id)}
              disabled={savingRowId === row.id}
              className="text-xs font-semibold text-accent hover:underline disabled:opacity-60"
            >
              {savingRowId === row.id ? 'Saving…' : 'Save'}
            </button>
          </div>
        )}
      </>
    ) : (
      <div className="flex items-center gap-2">
        <span className="text-ink">{row.salary != null ? row.salary.toLocaleString() : '—'}</span>
        {row.id !== ownId && (
          <button onClick={() => setEditingSalaryId(row.id)} title="Edit salary" className="text-slate-400 hover:text-accent print:hidden">
            <EditIcon className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    );
  }

  // Every company's format is the Staff Salary Sheet (20260911140000); the
  // hourly report below is only for a company set back to 'standard'. Hold
  // a plain loading state until the format resolves, so nobody sees a flash
  // of the wrong report first.
  if (payrollFormat === null) {
    return (
      <>
        <p className="p-8 text-center text-sm text-slate-400">Loading…</p>
      </>
    );
  }
  if (payrollFormat === 'staff_salary_sheet') {
    return <StaffSalarySheet />;
  }

  return (
    <>
      {/* Force the printed / PDF report onto a landscape page — the 16-column
          table never fits upright. An UNNAMED @page (not `@page name`) is the
          only form Chrome reliably honours for orientation; it also drops the
          browser's own date / title header, so the paper margin is re-applied
          as padding on <main>. Only the standard report renders here (the
          fixed-salary customer is swapped to StaffSalarySheet above), so this
          is unconditional. */}
      <style
        dangerouslySetInnerHTML={{
          __html: '@media print{@page{size:A4 landscape;margin:0}main{padding:9mm !important}}',
        }}
      />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 print:hidden">
        <div className="rounded-xl bg-warning-bg p-3 shadow-sm ring-1 ring-inset ring-warning/10">
          <span className="text-xs font-medium text-warning-text/80">Overtime Salary</span>
          <div className="mt-1 text-base font-bold text-warning-text">
            {totals.totalOvertimeSalary.toLocaleString(undefined, { maximumFractionDigits: 0 })}
          </div>
          <div className="mt-1 flex items-center gap-1 text-[11px] text-warning-text/70">
            <input
              type="number"
              min="0"
              step="0.5"
              value={otHoursPerDay}
              onChange={e => {
                setOtHoursPerDay(Number(e.target.value) || 0);
                setOtDefaultsDirty(true);
              }}
              title="Standard hours per day"
              className="w-10 rounded border border-warning/30 bg-white px-1 py-0.5 text-center text-warning-text"
            />
            h/day ×
            <input
              type="number"
              min="0"
              step="0.1"
              value={otMultiplier}
              onChange={e => {
                setOtMultiplier(Number(e.target.value) || 0);
                setOtDefaultsDirty(true);
              }}
              title="Overtime rate multiplier"
              className="w-10 rounded border border-warning/30 bg-white px-1 py-0.5 text-center text-warning-text"
            />
            x
          </div>
          {otDefaultsDirty && (
            <button
              type="button"
              onClick={saveOtDefaults}
              disabled={savingOtDefaults || !companyId}
              className="mt-1 text-[11px] font-medium text-warning-text underline decoration-dotted hover:text-warning-text/80 disabled:opacity-50"
            >
              {savingOtDefaults ? 'Saving…' : 'Save as company default'}
            </button>
          )}
        </div>
        <div className="rounded-xl bg-good-bg p-3 shadow-sm ring-1 ring-inset ring-good/10">
          <span className="text-xs font-medium text-good-text/80">Total Salary Payable</span>
          <div className="mt-1 text-base font-bold text-good-text">{totals.totalSalaryPayable.toLocaleString()}</div>
          <div className="mt-0.5 text-[11px] text-good-text/70">
            Earned so far this period
            {visibleCols.deductions && ` · Net Payable ${totals.totalNetPayable.toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
          </div>
        </div>
        <div className="rounded-xl bg-info-bg p-3 shadow-sm ring-1 ring-inset ring-info/10">
          <span className="text-xs font-medium text-info-text/80">Total Employees Salary</span>
          <div className="mt-1 text-base font-bold text-info-text">{totals.totalEmployeeSalary.toLocaleString()}</div>
          <div className="mt-0.5 text-[11px] text-info-text/70">Full monthly salary, all staff</div>
        </div>
        <div className="rounded-xl bg-purple-50 p-3 shadow-sm ring-1 ring-inset ring-purple-200">
          <span className="text-xs font-medium text-purple-700/80">Overtime Tracked</span>
          <div className="mt-1 text-base font-bold text-purple-700">{fmtHrs(totals.overtimeHours)}</div>
          <div className="mt-0.5 text-[11px] text-purple-700/70">This period</div>
        </div>
        <div className="rounded-xl bg-accent/10 p-3 shadow-sm ring-1 ring-inset ring-accent/10">
          <span className="text-xs font-medium text-accent/80">Total Payable Hours</span>
          <div className="mt-1 text-base font-bold text-accent">{fmtHrs(totals.totalHours)}</div>
          <div className="mt-0.5 text-[11px] text-accent/70">Across {scopedEmployees.length} staff</div>
        </div>
        <div
          className={`rounded-xl p-3 shadow-sm ring-1 ring-inset ${
            totals.attendancePct >= 75
              ? 'bg-good-bg ring-good/10'
              : totals.attendancePct >= 50
                ? 'bg-warning-bg ring-warning/10'
                : 'bg-critical-bg ring-critical/10'
          }`}
        >
          <span
            className={`text-xs font-medium ${
              totals.attendancePct >= 75 ? 'text-good-text/80' : totals.attendancePct >= 50 ? 'text-warning-text/80' : 'text-critical-text/80'
            }`}
          >
            Average Attendance
          </span>
          <div
            className={`mt-1 text-base font-bold ${
              totals.attendancePct >= 75 ? 'text-good-text' : totals.attendancePct >= 50 ? 'text-warning-text' : 'text-critical-text'
            }`}
          >
            {totals.attendancePct}%
          </div>
          <div
            className={`mt-0.5 text-[11px] ${
              totals.attendancePct >= 75 ? 'text-good-text/70' : totals.attendancePct >= 50 ? 'text-warning-text/70' : 'text-critical-text/70'
            }`}
          >
            Worked days vs possible
          </div>
        </div>
      </div>

      {/* First print-visible block — the summary grid above is `print:hidden`
          — so the page opens on the masthead. Landscape is set by the @page
          rule injected above. */}
      <div className="mt-6 overflow-hidden rounded-xl border border-slate-200 bg-white pb-2 shadow-sm print:overflow-visible print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-accent/10 via-accent/5 to-transparent px-4 py-4 sm:px-6 print:hidden">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-white">
              <ReportIcon className="h-5 w-5" />
            </span>
            <h2 className="text-lg font-bold text-ink">{period.label} Salary Report</h2>
          </div>

          <div
            className="flex items-center gap-1.5"
            title="How Basic becomes this period's pay: per hour actually worked, or a whole day for every day present. Either way Basic is divided by the month's working days (calendar days minus weekly-offs and holidays), and an absent working day earns nothing."
          >
            <div className="inline-flex overflow-hidden rounded-lg border border-slate-200 text-xs font-semibold shadow-sm">
              {(
                [
                  ['hourly', 'Per Hour'],
                  ['daily', 'Per Day'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setSalaryMode(mode)}
                  className={`px-3 py-2 ${salaryMode === mode ? 'bg-accent text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <PersonIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-accent" />
            <select
              value={employeeId}
              onChange={e => setEmployeeId(e.target.value)}
              className="min-w-[13rem] rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm shadow-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
            >
              <option value="all">All Employees</option>
              {employees.map(e => (
                <option key={e.id} value={e.id}>
                  {e.name} (ID {e.fingerprint_id ?? '—'})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={period.key}
              onChange={e => {
                const found = periodOptions.find(o => o.key === e.target.value);
                if (found) setPeriod(found);
              }}
              className="rounded-lg border border-accent/30 bg-white px-3 py-2 text-sm font-bold text-ink shadow-sm"
            >
              {periodOptions.map(o => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-400 shadow-sm">
              <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
              {formatDdMmYyyy(start, system)} to {formatDdMmYyyy(end, system)}
              <span className="text-slate-400">({daysInRange}d)</span>
            </div>
          </div>

          <TableExportBar
            onExportCsv={exportCsv}
            disabled={loading}
            leading={
              <PayrollColumnsMenu
                cols={visibleCols}
                onToggle={toggleVisibleCol}
                options={REPORT_COLUMN_OPTIONS}
                title="Payroll report columns"
                description="Hides the column from this report and its printed / PDF / Excel copy. PF, SSF and Overtime are shared with the Salary Structure table — flipping one here flips it there too. Hiding Overtime also takes overtime pay out of the totals, and turning PF off drops it from Net Payable; hiding SSF is display only. Paid Leave off pays as if there were no leave balance: absences aren’t paid from it and Week Off work counts as a paid day and overtime again."
              />
            }
          />
        </div>
        {/* Print-only masthead — gives the report a proper document header
            (company name, title, the period it covers, headcount, when it
            was run) instead of opening straight into a bare table. The
            company name is pulled live from the tenant's own record. */}
        <div className="hidden px-4 pt-2 print:block sm:px-6">
          {companyName ? (
            <div className="break-words text-lg font-bold leading-tight text-black sm:text-xl">{companyName}</div>
          ) : null}
          <h1 className="break-words text-base font-bold leading-tight text-black sm:text-lg">{period.label} Salary Report</h1>
          <p className="mt-1 break-words text-[11px] text-black">
            Pay period: {formatDdMmYyyy(start, system)} – {formatDdMmYyyy(end, system)} ({daysInRange} days) · {byEmployee.length} employee
            {byEmployee.length === 1 ? '' : 's'}
          </p>
          <p className="break-words text-[11px] text-black">Generated: {formatDdMmYyyy(nepalTodayIso(), system)}</p>
        </div>

        {/* Phones get one card per employee — the 10-column table below
            would otherwise need horizontal scrolling to read anything. */}
        <div className="mt-3 divide-y divide-slate-100 md:hidden print:hidden">
          {byEmployee.map(row => (
            <div key={row.id} className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar name={row.name} />
                  <div className="min-w-0">
                    <Link href={detailHref(row.id)} className="truncate font-medium text-ink hover:text-accent hover:underline">
                      {row.name}
                    </Link>
                    <div className="text-xs text-slate-500">
                      ID {row.enrollId} · {row.days} days · {row.lateDays} late · {row.earlyDays} early
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-[11px] uppercase tracking-wide text-slate-400">Total Salary</div>
                  <div className="text-base font-bold text-good-text">
                    {totalSalary(row) != null ? totalSalary(row)!.toLocaleString() : '—'}
                  </div>
                </div>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 text-sm">
                {visibleCols.totalHours && (
                  <div>
                    <dt className="text-[11px] uppercase tracking-wide text-slate-400">Total Hours</dt>
                    <dd className="text-ink">{fmtHrs(row.hours)}</dd>
                  </div>
                )}
                {visibleCols.overtime && (
                  <div>
                    <dt className="text-[11px] uppercase tracking-wide text-slate-400">Overtime</dt>
                    <dd className="text-ink">{fmtHrs(row.overtime)}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-[11px] uppercase tracking-wide text-slate-400">Salary</dt>
                  <dd>{salaryCellContent(row)}</dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wide text-slate-400">Calculated Salary</dt>
                  <dd className="text-ink">
                    {calculatedSalary(row) != null ? calculatedSalary(row)!.toLocaleString() : '—'}
                    {visibleCols.overtime && overtimeSalary(row) != null && (
                      <span className="text-slate-400"> ({overtimeSalary(row)!.toLocaleString()})</span>
                    )}
                  </dd>
                </div>
                {visibleCols.overtime && (
                  <div>
                    <dt className="text-[11px] uppercase tracking-wide text-slate-400">Overtime Salary</dt>
                    <dd className="text-ink tabular-nums">
                      {overtimeSalary(row) != null ? overtimeSalary(row)!.toLocaleString() : '—'}
                    </dd>
                  </div>
                )}
                {visibleCols.deductions && (
                  <>
                    <div>
                      <dt className="text-[11px] uppercase tracking-wide text-slate-400">Allowance</dt>
                      <dd className="text-ink tabular-nums">{row.allowance.toLocaleString()}</dd>
                    </div>
                    {visibleCols.pf && (
                      <div>
                        <dt className="text-[11px] uppercase tracking-wide text-slate-400">PF</dt>
                        <dd className="text-critical-text tabular-nums">{pfDeduction(row) != null ? pfDeduction(row)!.toLocaleString() : '—'}</dd>
                      </div>
                    )}
                    {visibleCols.ssfEmployer && (
                      <div>
                        <dt className="text-[11px] uppercase tracking-wide text-slate-400">SSF by Employer</dt>
                        <dd className="text-critical-text tabular-nums">{ssfDeduction(row) != null ? ssfDeduction(row)!.toLocaleString() : '—'}</dd>
                      </div>
                    )}
                    {visibleCols.ssfEmployee && (
                      <div>
                        <dt className="text-[11px] uppercase tracking-wide text-slate-400">SSF by Employee</dt>
                        <dd className="text-critical-text tabular-nums">
                          {ssfByEmployeeDeduction(row) != null ? ssfByEmployeeDeduction(row)!.toLocaleString() : '—'}
                        </dd>
                      </div>
                    )}
                    {visibleCols.overtime && (
                      <div>
                        <dt className="text-[11px] uppercase tracking-wide text-slate-400">Overtime Allowance</dt>
                        <dd className="text-good-text tabular-nums">{overtimeAllowance(row) != null ? overtimeAllowance(row)!.toLocaleString() : '—'}</dd>
                      </div>
                    )}
                    <div>
                      <dt className="text-[11px] uppercase tracking-wide text-slate-400">Net Payable</dt>
                      <dd className="font-bold text-good-text tabular-nums">{netPayable(row) != null ? netPayable(row)!.toLocaleString() : '—'}</dd>
                    </div>
                  </>
                )}
              </dl>
            </div>
          ))}
          {byEmployee.length === 0 && (
            <p className="p-8 text-center text-sm text-slate-400">{loading ? 'Loading…' : 'No active employees.'}</p>
          )}
          {byEmployee.length > 0 && (
            <div className="flex items-center justify-center gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold">
              <span className="text-good-text">{totals.workedDays} present days</span>
              <span className="text-slate-300">·</span>
              <span className="text-critical-text">{totals.absentDays} absent days</span>
            </div>
          )}
        </div>

        <HorizontalScrollButtons targetRef={tableScrollRef} />
        <div
          ref={tableScrollRef}
          className="print-report print-report-fit mt-4 hidden max-h-[65vh] overflow-auto md:block print:!block print:max-h-none print:overflow-visible"
        >
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="sticky top-0 z-10 border-y border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <th className="sticky left-0 z-20 w-16 whitespace-nowrap bg-slate-50 px-3 py-2 font-medium">ID</th>
              <th className="sticky left-16 z-20 whitespace-nowrap bg-slate-50 px-3 py-2 font-medium border-r border-slate-300 shadow-[10px_0_10px_-6px_rgba(15,23,42,0.22)] print:shadow-none">
                Employee
              </th>
              {visibleCols.workedDays && <th className="whitespace-nowrap px-3 py-2 font-medium">Worked Days</th>}
              {visibleCols.totalHours && <th className="whitespace-nowrap px-3 py-2 font-medium">Total Hours</th>}
              {visibleCols.overtime && <th className="whitespace-nowrap px-3 py-2 font-medium">Overtime</th>}
              {visibleCols.lateEarly && <th className="whitespace-nowrap px-3 py-2 font-medium">Late / Early Days</th>}
              <th className="whitespace-nowrap px-3 py-2 font-medium">Salary</th>
              <th className="whitespace-nowrap px-3 py-2 font-medium">Calculated Salary</th>
              {visibleCols.overtime && <th className="whitespace-nowrap pl-2 pr-3 py-2 font-medium">Overtime Salary</th>}
              <th
                className={`whitespace-nowrap px-3 py-2 font-medium ${
                  visibleCols.deductions
                    ? ''
                    : 'sticky right-0 z-20 bg-slate-50 shadow-[-6px_0_6px_-4px_rgba(0,0,0,0.08)] print:static print:shadow-none'
                }`}
              >
                Total Salary
              </th>
              {visibleCols.deductions && (
                <>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">Allowance</th>
                  {visibleCols.pf && <th className="whitespace-nowrap px-3 py-2 font-medium text-critical-text">PF ({pfRate}%)</th>}
                  {visibleCols.ssfEmployer && (
                    <th className="whitespace-nowrap px-3 py-2 font-medium text-critical-text">SSF by Employer ({ssfRate}%)</th>
                  )}
                  {visibleCols.ssfEmployee && (
                    <th className="whitespace-nowrap px-3 py-2 font-medium text-critical-text">SSF by Employee ({ssfByEmployeeRate}%)</th>
                  )}
                  {visibleCols.overtime && (
                    <th className="whitespace-nowrap px-3 py-2 font-medium text-good-text">Overtime Allowance ({overtimeAllowanceRate}%)</th>
                  )}
                  <th className="sticky right-0 z-20 whitespace-nowrap bg-slate-50 px-3 py-2 font-medium shadow-[-6px_0_6px_-4px_rgba(0,0,0,0.08)] print:static print:shadow-none">
                    Net Payable
                  </th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {byEmployee.map((row, i) => {
              const rowBg = i % 2 === 1 ? 'bg-slate-50' : 'bg-white';
              return (
                <tr key={row.id} className={`border-b border-slate-100 last:border-0 hover:bg-slate-100 ${i % 2 === 1 ? 'bg-slate-50/60' : ''}`}>
                  <td className={`sticky left-0 z-[1] whitespace-nowrap px-3 py-2 text-slate-600 ${rowBg}`}>{row.enrollId}</td>
                  <td
                    className={`sticky left-16 z-[1] whitespace-nowrap px-3 py-2 font-medium text-ink border-r border-slate-300 shadow-[10px_0_10px_-6px_rgba(15,23,42,0.22)] print:shadow-none ${rowBg}`}
                  >
                    <Link href={detailHref(row.id)} className="flex items-center gap-2.5 hover:text-accent hover:underline">
                      <span className="print:hidden">
                        <Avatar name={row.name} />
                      </span>
                      {row.name}
                    </Link>
                  </td>
                  {visibleCols.workedDays && (
                    <td className="whitespace-nowrap px-3 py-2 text-slate-600">{row.days}</td>
                  )}
                  {visibleCols.totalHours && <td className="whitespace-nowrap px-3 py-2 text-slate-600">{fmtHrs(row.hours)}</td>}
                  {visibleCols.overtime && <td className="whitespace-nowrap px-3 py-2 text-slate-600">{fmtHrs(row.overtime)}</td>}
                  {visibleCols.lateEarly && (
                    <td className="whitespace-nowrap px-3 py-2 text-xs">
                      <span className="text-warning-text">{row.lateDays}L</span>
                      {' / '}
                      <span className="text-critical-text">{row.earlyDays}E</span>
                    </td>
                  )}
                  <td className="whitespace-nowrap px-3 py-2">{salaryCellContent(row)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                    {calculatedSalary(row) != null ? calculatedSalary(row)!.toLocaleString() : '—'}
                    {visibleCols.overtime && overtimeSalary(row) != null && (
                      <span className="text-slate-400"> ({overtimeSalary(row)!.toLocaleString()})</span>
                    )}
                  </td>
                  {visibleCols.overtime && (
                    <td className="whitespace-nowrap pl-2 pr-3 py-2 text-slate-600 tabular-nums">
                      {overtimeSalary(row) != null ? overtimeSalary(row)!.toLocaleString() : '—'}
                    </td>
                  )}
                  <td
                    className={`whitespace-nowrap px-3 py-2 font-bold text-good-text ${
                      visibleCols.deductions ? '' : `sticky right-0 z-[1] shadow-[-6px_0_6px_-4px_rgba(0,0,0,0.08)] print:static print:shadow-none ${rowBg}`
                    }`}
                  >
                    {totalSalary(row) != null ? totalSalary(row)!.toLocaleString() : '—'}
                  </td>
                  {visibleCols.deductions && (
                    <>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600 tabular-nums">{row.allowance.toLocaleString()}</td>
                      {visibleCols.pf && (
                        <td className="whitespace-nowrap px-3 py-2 text-critical-text tabular-nums">
                          {pfDeduction(row) != null ? pfDeduction(row)!.toLocaleString() : '—'}
                        </td>
                      )}
                      {visibleCols.ssfEmployer && (
                        <td className="whitespace-nowrap px-3 py-2 text-critical-text tabular-nums">
                          {ssfDeduction(row) != null ? ssfDeduction(row)!.toLocaleString() : '—'}
                        </td>
                      )}
                      {visibleCols.ssfEmployee && (
                        <td className="whitespace-nowrap px-3 py-2 text-critical-text tabular-nums">
                          {ssfByEmployeeDeduction(row) != null ? ssfByEmployeeDeduction(row)!.toLocaleString() : '—'}
                        </td>
                      )}
                      {visibleCols.overtime && (
                        <td className="whitespace-nowrap px-3 py-2 text-good-text tabular-nums">
                          {overtimeAllowance(row) != null ? overtimeAllowance(row)!.toLocaleString() : '—'}
                        </td>
                      )}
                      <td
                        className={`sticky right-0 z-[1] whitespace-nowrap px-3 py-2 font-bold text-good-text shadow-[-6px_0_6px_-4px_rgba(0,0,0,0.08)] print:static print:shadow-none ${rowBg}`}
                      >
                        {netPayable(row) != null ? netPayable(row)!.toLocaleString() : '—'}
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
            {byEmployee.length === 0 && (
              <tr>
                <td colSpan={16 - hiddenColCount} className="px-4 py-8 text-center text-slate-400">
                  {loading ? 'Loading…' : 'No active employees.'}
                </td>
              </tr>
            )}
          </tbody>
          {byEmployee.length > 0 && (
            <tfoot>
              <tr className="sticky bottom-0 border-t-2 border-slate-200 bg-slate-50 text-sm font-bold text-ink">
                <td
                  colSpan={2}
                  className="sticky left-0 z-[1] whitespace-nowrap bg-slate-50 px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-slate-500 border-r border-slate-300 shadow-[10px_0_10px_-6px_rgba(15,23,42,0.22)] print:shadow-none"
                >
                  Total
                </td>
                {visibleCols.workedDays && (
                  <td className="whitespace-nowrap px-3 py-2 text-xs">
                    <span className="text-good-text">{totals.workedDays}P</span>
                    {' / '}
                    <span className="text-critical-text">{totals.absentDays}A</span>
                  </td>
                )}
                {visibleCols.totalHours && <td className="whitespace-nowrap px-3 py-2">{fmtHrs(totals.totalHours)}</td>}
                {visibleCols.overtime && <td className="whitespace-nowrap px-3 py-2">{fmtHrs(totals.overtimeHours)}</td>}
                {visibleCols.lateEarly && (
                  <td className="whitespace-nowrap px-3 py-2 text-xs">
                    <span className="text-warning-text">{totals.lateDays}L</span>
                    {' / '}
                    <span className="text-critical-text">{totals.earlyDays}E</span>
                  </td>
                )}
                <td className="whitespace-nowrap px-3 py-2">{totals.totalEmployeeSalary.toLocaleString()}</td>
                <td className="whitespace-nowrap px-3 py-2">
                  {totals.totalSalaryPayable.toLocaleString()}
                  {visibleCols.overtime && ` (${totals.totalOvertimeSalary.toLocaleString(undefined, { maximumFractionDigits: 0 })})`}
                </td>
                {visibleCols.overtime && (
                  <td className="whitespace-nowrap pl-2 pr-3 py-2">
                    {totals.totalOvertimeSalary.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </td>
                )}
                <td
                  className={`whitespace-nowrap px-3 py-2 text-good-text ${
                    visibleCols.deductions ? '' : 'sticky right-0 z-20 bg-slate-50 shadow-[-6px_0_6px_-4px_rgba(0,0,0,0.08)] print:static print:shadow-none'
                  }`}
                >
                  {(totals.totalSalaryPayable + (visibleCols.overtime ? totals.totalOvertimeSalary : 0)).toLocaleString(undefined, {
                    maximumFractionDigits: 0,
                  })}
                </td>
                {visibleCols.deductions && (
                  <>
                    <td className="whitespace-nowrap px-3 py-2">{totals.totalAllowance.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                    {visibleCols.pf && (
                      <td className="whitespace-nowrap px-3 py-2">{totals.totalPf.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                    )}
                    {visibleCols.ssfEmployer && (
                      <td className="whitespace-nowrap px-3 py-2">{totals.totalSsf.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                    )}
                    {visibleCols.ssfEmployee && (
                      <td className="whitespace-nowrap px-3 py-2">{totals.totalSsfByEmployee.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                    )}
                    {visibleCols.overtime && (
                      <td className="whitespace-nowrap px-3 py-2 text-good-text">
                        {totals.totalOvertimeAllowance.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                      </td>
                    )}
                    <td className="sticky right-0 z-20 whitespace-nowrap bg-slate-50 px-3 py-2 text-good-text shadow-[-6px_0_6px_-4px_rgba(0,0,0,0.08)] print:static print:shadow-none">
                      {totals.totalNetPayable.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                    </td>
                  </>
                )}
              </tr>
            </tfoot>
          )}
        </table>
        </div>

        {/* Print-only sign-off — the last thing that makes it read as a
            payroll document rather than a table export. */}
        {byEmployee.length > 0 && (
          <div className="hidden px-4 pb-6 pt-12 print:block sm:px-6">
            <div className="flex justify-between gap-12 text-[11px] text-black">
              <div className="w-52 border-t border-black pt-1 text-center">Prepared by</div>
              <div className="w-52 border-t border-black pt-1 text-center">Approved by</div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function PersonIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={className}>
      <circle cx="12" cy="8" r="3.5" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 20c1.2-3.5 4-5.5 7.5-5.5s6.3 2 7.5 5.5" />
    </svg>
  );
}

function ReportIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M7 3h7l5 5v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M14 3v5h5M9 13h6M9 17h6M9 9h2" />
    </svg>
  );
}

function EditIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function CalendarIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={className}>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path strokeLinecap="round" d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}
