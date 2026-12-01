'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import Badge from '@/components/Badge';
import DatePicker from '@/components/DatePicker';
import ReasonDialog from '@/components/ReasonDialog';
import { needsReason, REASON_NOT_SAVED, reviewedLine } from '@/lib/attendanceReasons';
import { fetchHrOwnEmployeeId, reviewAttendanceRequest } from '@/lib/reviewAttendance';
import HorizontalScrollButtons from '@/components/HorizontalScrollButtons';
import { formatAdDate } from '@/lib/calendar';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { addDays, nepalDateKey, nepalDateTimeToUtcMs, nepalTodayIso, punchMinuteOfDay, punchRange, punchTypeLabel } from '@/lib/shift';
import { fetchAll } from '@/lib/leaveBalance';
import { fetchMyCompanyWeekOffConfig } from '@/lib/weekOff';
import { correctionDays, dayKey, type CorrectionDay, type CorrectionInput } from '@/lib/correctionDays';
import { ATTENDANCE_LOG_COLUMNS, PAYROLL_SUMMARY_COLUMNS } from '@/lib/types';
import type { AttendanceLog, CompanyHoliday, Employee, CorrectionRequest, AttendanceGpsRequest, PayrollSummary, Shift } from '@/lib/types';

function formatTime(value: string | null) {
  if (!value) return '—';
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** Punch timestamp -> "HH:MM" in Nepal local time, for the time inputs. */
function punchHhmm(iso: string) {
  const m = punchMinuteOfDay(iso);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** First day of the current month in Nepal, 'YYYY-MM-DD' (AD). */
function startOfThisMonthIso() {
  return `${nepalTodayIso().slice(0, 8)}01`;
}

type EmptyDay = { employeeId: string; employeeName: string; date: string; existing: string; missing: 'Check In' | 'Check Out' };

type UnifiedRequest =
  | { kind: 'correction'; id: string; employee_id: string; status: string; created_at: string; data: CorrectionRequest }
  | { kind: 'gps'; id: string; employee_id: string; status: string; created_at: string; data: AttendanceGpsRequest };

export default function CorrectionsPage() {
  usePageTitle('Attendance Corrections');
  const { system } = useCalendarSystem();
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const [requests, setRequests] = useState<CorrectionRequest[]>([]);
  const [gpsRequests, setGpsRequests] = useState<AttendanceGpsRequest[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  // This month's punches and what is needed to sort them into duties; null until all of it has been read.
  const [attendance, setAttendance] = useState<CorrectionInput | null>(null);
  const [filter, setFilter] = useState<'All' | 'pending' | 'approved' | 'rejected'>('pending');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A review waiting for its reason.
  const [asking, setAsking] = useState<{ item: UnifiedRequest; action: 'approve' | 'reject' } | null>(null);
  // An HR's own staff record: they cannot decide its requests.
  const [ownId, setOwnId] = useState('');
  useEffect(() => {
    fetchHrOwnEmployeeId().then(setOwnId);
  }, []);

  // "Add correction" — admin/HR creating a request on an employee's behalf.
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ employeeId: '', workDate: nepalTodayIso(), checkIn: '', checkOut: '', nextDay: false, reason: '' });
  const [savingAdd, setSavingAdd] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  function reload() {
    supabase
      .from('attendance_correction_requests')
      .select('*')
      .order('created_at', { ascending: false })
      .then(({ data }) => setRequests(data ?? []));
    supabase
      .from('attendance_gps_requests')
      .select('*')
      .order('created_at', { ascending: false })
      .then(({ data }) => setGpsRequests(data ?? []));
    supabase.from('employees').select('*').then(({ data }) => setEmployees(data ?? []));
    readMonth().then(setAttendance);
  }
  useEffect(reload, []);

  const activeEmployees = useMemo(
    () => employees.filter(e => e.status === 'active').sort((a, b) => a.name.localeCompare(b.name)),
    [employees]
  );
  const employeeName = (id: string) => employees.find(e => e.id === id)?.name ?? 'Unknown';

  // What each person's day holds this month, night shifts sorted as the Attendance report sorts them.
  const days = useMemo(
    () => (attendance ? correctionDays(attendance, employees, Date.now()) : new Map<string, CorrectionDay>()),
    [attendance, employees]
  );

  // Finished days with one time and not the other — the entries an admin most
  // often needs to fix. A day still running (today, or last night's shift) is
  // not a gap yet.
  const incompleteDays = useMemo<EmptyDay[]>(() => {
    const out: EmptyDay[] = [];
    for (const d of days.values()) {
      if (!d.missing) continue;
      out.push({
        employeeId: d.employeeId,
        employeeName: employeeName(d.employeeId),
        date: d.date,
        existing: d.checkIn ? `In ${punchHhmm(d.checkIn)}` : `Out ${punchHhmm(d.checkOut!)}`,
        missing: d.missing,
      });
    }
    return out.sort((a, b) => b.date.localeCompare(a.date) || a.employeeName.localeCompare(b.employeeName));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);

  // Pre-fill the in/out times from that employee-day's existing punches when
  // both employee and date are chosen, and tick "Next day" for a night shift.
  useEffect(() => {
    if (!form.employeeId || !form.workDate) return;
    const day = days.get(dayKey(form.employeeId, form.workDate));
    setForm(f => ({
      ...f,
      checkIn: day?.checkIn ? punchHhmm(day.checkIn) : f.checkIn,
      checkOut: day?.checkOut ? punchHhmm(day.checkOut) : f.checkOut,
      nextDay: !!day?.night,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.employeeId, form.workDate, days]);

  function openAdd(prefill?: Partial<typeof form>) {
    setAddError(null);
    setForm({ employeeId: '', workDate: nepalTodayIso(), checkIn: '', checkOut: '', nextDay: false, reason: '', ...prefill });
    setShowAdd(true);
  }

  async function createCorrection() {
    setAddError(null);
    if (!form.employeeId) return setAddError('Pick an employee.');
    if (!form.workDate) return setAddError('Pick a date.');
    if (form.workDate > nepalTodayIso()) return setAddError('Work date cannot be in the future.');
    if (!form.checkIn || !form.checkOut) {
      // calc_payroll_fields needs both to work out hours — a one-sided
      // correction would zero the day out on approval.
      return setAddError('Enter both a check-in and a check-out time.');
    }
    const inTs = new Date(nepalDateTimeToUtcMs(form.workDate, form.checkIn)).toISOString();
    const outDate = form.nextDay ? addDays(form.workDate, 1) : form.workDate;
    const outTs = new Date(nepalDateTimeToUtcMs(outDate, form.checkOut)).toISOString();
    if (outTs <= inTs) {
      return setAddError(form.nextDay ? 'Check-out must be after check-in.' : 'Check-out must be after check-in — tick "Next day" if they left the following morning.');
    }
    // The database refuses this too, but only when the request is approved.
    if (Date.parse(outTs) - Date.parse(inTs) > 24 * 60 * 60 * 1000) {
      return setAddError('Check-out is more than 24 hours after check-in. Check the date and the "Next day" box.');
    }
    if (!form.reason.trim()) return setAddError('Type a reason.');
    setSavingAdd(true);
    const { error: insertError } = await supabase.from('attendance_correction_requests').insert({
      employee_id: form.employeeId,
      work_date: form.workDate,
      requested_check_in: inTs,
      requested_check_out: outTs,
      reason: form.reason.trim(),
    });
    setSavingAdd(false);
    if (insertError) {
      setAddError(insertError.message);
      return;
    }
    setShowAdd(false);
    setFilter('pending');
    reload();
  }

  const unified: UnifiedRequest[] = useMemo(() => {
    const corrections: UnifiedRequest[] = requests.map(r => ({
      kind: 'correction',
      id: r.id,
      employee_id: r.employee_id,
      status: r.status,
      created_at: r.created_at,
      data: r,
    }));
    const gps: UnifiedRequest[] = gpsRequests.map(r => ({
      kind: 'gps',
      id: r.id,
      employee_id: r.employee_id,
      status: r.status,
      created_at: r.created_at,
      data: r,
    }));
    return [...corrections, ...gps].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [requests, gpsRequests]);

  const filtered = useMemo(
    () => (filter === 'All' ? unified : unified.filter(r => r.status === filter)),
    [unified, filter]
  );

  /** Approve or Reject was pressed: asks for the reason first where one is needed. */
  function start(item: UnifiedRequest, action: 'approve' | 'reject') {
    if (needsReason(action, item.kind, item.kind === 'correction' ? item.data.reason : null)) setAsking({ item, action });
    else review(item, action, '');
  }

  async function review(item: UnifiedRequest, action: 'approve' | 'reject', note: string) {
    setAsking(null);
    setBusyId(item.id);
    setError(null);
    const { error: reviewError, noteDropped } = await reviewAttendanceRequest(item, action, note);
    setBusyId(null);
    if (reviewError) {
      setError(reviewError);
      return;
    }
    if (noteDropped) setError(REASON_NOT_SAVED);
    reload();
  }

  /** Who added the request, when it was not the employee. */
  const addedBy = (item: UnifiedRequest) =>
    item.kind === 'correction' && item.data.created_by_name && item.data.created_by_name !== employeeName(item.employee_id) ? item.data.created_by_name : '';

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        {(['All', 'pending', 'approved', 'rejected'] as const).map(f => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-4 py-1.5 text-sm font-medium capitalize ${
              filter === f ? 'bg-accent text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            {f}
          </button>
        ))}
        <button
          onClick={() => openAdd()}
          className="ml-auto flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-accent/90"
        >
          <PlusIcon className="h-4 w-4" />
          Add Correction
        </button>
      </div>

      {error && <p className="mb-4 text-sm text-critical">{error}</p>}

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="divide-y divide-slate-100 md:hidden">
          {filtered.map(item => {
            const lat = item.kind === 'correction' ? item.data.lat : item.data.lat;
            const lng = item.kind === 'correction' ? item.data.lng : item.data.lng;
            return (
              <div key={`${item.kind}-${item.id}`} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-ink">{employeeName(item.employee_id)}</div>
                    <div className="text-xs text-slate-500">
                      {item.kind === 'correction' ? 'Missed Punch' : punchTypeLabel(item.data.punch_type)} ·{' '}
                      {item.kind === 'correction'
                        ? formatAdDate(item.data.work_date, system)
                        : formatAdDate(nepalDateKey(item.data.punch_time), system)}
                    </div>
                  </div>
                  <Badge tone={item.status === 'approved' ? 'good' : item.status === 'rejected' ? 'critical' : 'warning'}>
                    {item.status}
                  </Badge>
                </div>
                <div className="mt-2 text-sm text-slate-600">
                  {item.kind === 'correction'
                    ? `In ${formatTime(item.data.requested_check_in)} · Out ${formatTime(item.data.requested_check_out)}`
                    : formatTime(item.data.punch_time)}
                </div>
                {item.kind === 'correction' && item.data.reason && (
                  <div className="mt-1 break-words text-xs text-slate-500">{item.data.reason}</div>
                )}
                {addedBy(item) && <div className="text-xs text-slate-400">Added by {addedBy(item)}</div>}
                {item.status !== 'pending' && (
                  <div className="mt-1 break-words text-xs text-slate-500">
                    <span className="font-medium text-ink">{reviewedLine(item.data, item.kind === 'gps')}</span>
                    {item.data.review_note && `: ${item.data.review_note}`}
                  </div>
                )}
                {lat != null && lng != null && (
                  <a
                    href={`https://www.google.com/maps?q=${lat},${lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-block text-xs text-accent hover:underline"
                  >
                    View location
                  </a>
                )}
                {item.status === 'pending' && item.employee_id === ownId && <div className="mt-2 text-xs font-medium text-slate-500">Someone else has to approve this</div>}
                {item.status === 'pending' && item.employee_id !== ownId && (
                  <div className="mt-3 flex gap-2">
                    <button
                      disabled={busyId === item.id}
                      onClick={() => start(item, 'approve')}
                      className="rounded-md bg-good px-3 py-1.5 text-xs font-semibold text-white hover:bg-good/90 disabled:opacity-50"
                    >
                      Approve
                    </button>
                    <button
                      disabled={busyId === item.id}
                      onClick={() => start(item, 'reject')}
                      className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {filtered.length === 0 && <p className="p-8 text-center text-sm text-slate-400">No {filter !== 'All' ? filter : ''} requests.</p>}
        </div>

        <HorizontalScrollButtons targetRef={tableScrollRef} />
        <div ref={tableScrollRef} className="hidden overflow-x-auto md:block">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <th className="px-5 py-3 font-medium">Employee</th>
              <th className="px-5 py-3 font-medium">Type</th>
              <th className="px-5 py-3 font-medium">Date</th>
              <th className="px-5 py-3 font-medium">Details</th>
              <th className="px-5 py-3 font-medium">Reason</th>
              <th className="px-5 py-3 font-medium">Location</th>
              <th className="px-5 py-3 font-medium">Status</th>
              <th className="px-5 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map(item => {
              const lat = item.kind === 'correction' ? item.data.lat : item.data.lat;
              const lng = item.kind === 'correction' ? item.data.lng : item.data.lng;
              return (
                <tr key={`${item.kind}-${item.id}`} className="border-b border-slate-100 last:border-0">
                  <td className="px-5 py-3 font-medium text-ink">{employeeName(item.employee_id)}</td>
                  <td className="px-5 py-3 text-slate-600">
                    {item.kind === 'correction' ? 'Missed Punch' : punchTypeLabel(item.data.punch_type)}
                  </td>
                  <td className="px-5 py-3 text-slate-600">
                    {item.kind === 'correction'
                      ? formatAdDate(item.data.work_date, system)
                      : formatAdDate(nepalDateKey(item.data.punch_time), system)}
                  </td>
                  <td className="px-5 py-3 text-slate-600">
                    {item.kind === 'correction'
                      ? `In ${formatTime(item.data.requested_check_in)} · Out ${formatTime(item.data.requested_check_out)}`
                      : formatTime(item.data.punch_time)}
                  </td>
                  <td className="max-w-xs break-words px-5 py-3 text-slate-600">
                    {item.kind === 'correction' ? item.data.reason ?? '—' : '—'}
                    {addedBy(item) && <span className="block text-xs text-slate-400">Added by {addedBy(item)}</span>}
                  </td>
                  <td className="px-5 py-3 text-slate-600">
                    {lat != null && lng != null ? (
                      <a
                        href={`https://www.google.com/maps?q=${lat},${lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-accent hover:underline"
                      >
                        View
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-5 py-3">
                    <Badge tone={item.status === 'approved' ? 'good' : item.status === 'rejected' ? 'critical' : 'warning'}>
                      {item.status}
                    </Badge>
                  </td>
                  <td className="px-5 py-3">
                    {item.status === 'pending' && item.employee_id === ownId ? (
                      <span className="block min-w-[140px] text-xs text-slate-500">Someone else has to approve this</span>
                    ) : item.status === 'pending' ? (
                      <div className="flex gap-2">
                        <button
                          disabled={busyId === item.id}
                          onClick={() => start(item, 'approve')}
                          className="rounded-md bg-good px-3 py-1 text-xs font-semibold text-white hover:bg-good/90 disabled:opacity-50"
                        >
                          Approve
                        </button>
                        <button
                          disabled={busyId === item.id}
                          onClick={() => start(item, 'reject')}
                          className="rounded-md border border-slate-200 px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span className="block min-w-[140px] max-w-[240px] break-words text-xs text-slate-500">
                        {reviewedLine(item.data, item.kind === 'gps')}
                        {item.data.review_note && <span className="block text-slate-400">{item.data.review_note}</span>}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={8} className="px-5 py-8 text-center text-slate-400">
                  No {filter !== 'All' ? filter : ''} requests.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>

      {asking && (
        <ReasonDialog
          title={asking.action === 'reject' ? 'Reject this request?' : 'Why approve this?'}
          detail={`${employeeName(asking.item.employee_id)}, ${formatAdDate(asking.item.kind === 'correction' ? asking.item.data.work_date : nepalDateKey(asking.item.data.punch_time), system)}`}
          confirmLabel={asking.action === 'reject' ? 'Reject' : 'Approve'}
          danger={asking.action === 'reject'}
          onConfirm={note => review(asking.item, asking.action, note)}
          onClose={() => setAsking(null)}
        />
      )}

      {showAdd && (
        <div
          className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/30 p-4 sm:p-8"
          onClick={() => setShowAdd(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl bg-white p-6 shadow-lg"
            onClick={e => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-ink">Add Correction</h3>
            <p className="mt-1 text-xs text-slate-500">
              Creates a pending request on the employee&apos;s behalf. Approve it below to apply — it recalculates that
              day and locks it against the nightly recompute.
            </p>

            {incompleteDays.length > 0 && (
              <div className="mt-4">
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  Incomplete entries this month
                </div>
                <div className="max-h-40 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
                  {incompleteDays.map(d => (
                    <button
                      key={`${d.employeeId}-${d.date}`}
                      onClick={() =>
                        setForm(f => ({ ...f, employeeId: d.employeeId, workDate: d.date, checkIn: '', checkOut: '' }))
                      }
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50 ${
                        form.employeeId === d.employeeId && form.workDate === d.date ? 'bg-accent/5' : ''
                      }`}
                    >
                      <span className="min-w-0 truncate">
                        <span className="font-medium text-ink">{d.employeeName}</span>
                        <span className="text-slate-500"> · {formatAdDate(d.date, system)}</span>
                      </span>
                      <span className="shrink-0 text-xs text-slate-400">
                        {d.existing} · no {d.missing.toLowerCase()}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Employee</label>
                <select
                  value={form.employeeId}
                  onChange={e => setForm(f => ({ ...f, employeeId: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
                >
                  <option value="">Select employee…</option>
                  {activeEmployees.map(e => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                      {e.fingerprint_id ? ` (ID ${e.fingerprint_id})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">Work date</label>
                  <DatePicker value={form.workDate} onChange={v => setForm(f => ({ ...f, workDate: v }))} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">Check-in</label>
                  <input
                    type="time"
                    value={form.checkIn}
                    onChange={e => setForm(f => ({ ...f, checkIn: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">Check-out</label>
                  <input
                    type="time"
                    value={form.checkOut}
                    onChange={e => setForm(f => ({ ...f, checkOut: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
                  />
                  <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600">
                    <input
                      type="checkbox"
                      checked={form.nextDay}
                      onChange={e => setForm(f => ({ ...f, nextDay: e.target.checked }))}
                      className="h-3.5 w-3.5 rounded border-slate-300"
                    />
                    Next day
                  </label>
                </div>
              </div>
              <p className="text-[11px] text-slate-400">
                Both times are required — the day&apos;s existing punches are loaded in automatically, so just fix or fill
                the one that&apos;s wrong.
              </p>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Reason</label>
                <input
                  value={form.reason}
                  onChange={e => setForm(f => ({ ...f, reason: e.target.value }))}
                  placeholder="e.g. forgot to punch out"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
                />
              </div>
            </div>

            {addError && <p className="mt-3 text-sm text-critical">{addError}</p>}

            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setShowAdd(false)}
                className="rounded-lg px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                onClick={createCorrection}
                disabled={savingAdd}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent/90 disabled:opacity-60"
              >
                {savingAdd ? 'Creating…' : 'Create request'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * This month's punches (from Nepal midnight, a day early for the night shift that began last month), with the shifts, roster,
 * holidays and saved daily results that decide which day each punch belongs to. Paged: a busy company passes PostgREST's
 * 1000-row cap well before month-end, and a cut-off read would silently drop entries from the list.
 */
async function readMonth(): Promise<CorrectionInput> {
  const from = startOfThisMonthIso();
  const today = nepalTodayIso();
  const eve = addDays(from, -1);
  const [logs, summaries, shifts, roster, pattern, holidays, weekOff] = await Promise.all([
    fetchAll<AttendanceLog>((a, b) => supabase.from('attendance_logs').select(ATTENDANCE_LOG_COLUMNS).gte('punch_time', punchRange(from, today).since).range(a, b)),
    fetchAll<PayrollSummary>((a, b) => supabase.from('payroll_summaries').select(PAYROLL_SUMMARY_COLUMNS).gte('work_date', eve).lte('work_date', today).range(a, b)),
    supabase.from('shifts').select('*'),
    fetchAll<CorrectionInput['roster'][number]>((a, b) => supabase.from('employee_daily_shifts').select('employee_id, work_date, shift_id').gte('work_date', eve).lte('work_date', addDays(today, 1)).range(a, b)),
    fetchAll<CorrectionInput['pattern'][number]>((a, b) => supabase.from('employee_weekly_pattern').select('employee_id, weekday, shift_id').range(a, b)),
    supabase.from('company_holidays').select('*').gte('holiday_date', from).lte('holiday_date', today),
    fetchMyCompanyWeekOffConfig(),
  ]);
  return {
    from,
    today,
    logs,
    summaries,
    shifts: (shifts.data ?? []) as Shift[],
    roster,
    pattern,
    holidays: (holidays.data ?? []) as CompanyHoliday[],
    weeklyOffDay: weekOff.weeklyOffDay,
  };
}

function PlusIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
