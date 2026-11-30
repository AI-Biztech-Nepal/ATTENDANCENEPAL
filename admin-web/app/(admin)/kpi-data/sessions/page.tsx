'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, formatAdDate, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { nepalDateTimeToUtcMs, nepalTodayIso } from '@/lib/shift';
import { fetchMyCompanyWeekOffConfig } from '@/lib/weekOff';
import { otherCalendarSpan, parseMonthParam } from '@/lib/kpi';
import { isMissingTable, loadProblem } from '@/lib/kpiLoad';
import { SESSIONS_MIGRATION, SESSION_COLUMNS, emptySession, offShiftReason, sessionDraft, sessionProblem, sessionRow, type SessionDraft, type SessionProblem, type SessionRow } from '@/lib/sessionLog';
import type { Employee } from '@/lib/types';
import DatePicker from '@/components/DatePicker';
import { DuplicateNote, ENTRY_BOX, ENTRY_PAGE_SIZE, ENTRY_TH, EditButton, EnteredBy, EntryHeader, Field, FormButtons, FormMessages, ListFooter, useStaffAndOutlets } from '@/components/kpi/EntryParts';

// One treatment per row, typed in from the paper session log. The checks of the workflow document: required fields and
// sensible times, no duplicate, the therapist on shift that day, a customer reference instead of a name. Who typed a row
// and when comes from the database. Months are not locked yet, so every date up to today can be typed.
export default function SessionLogPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <SessionLog />
    </Suspense>
  );
}

function SessionLog() {
  usePageTitle('Session log');
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const { people, outlets, error: setupError } = useStaffAndOutlets();

  const [draft, setDraft] = useState<SessionDraft>(() => emptySession(today));
  const [editing, setEditing] = useState<SessionRow | null>(null);
  const [problem, setProblem] = useState<SessionProblem | null>(null);
  const [formError, setFormError] = useState('');
  const [duplicate, setDuplicate] = useState<SessionDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const therapistRef = useRef<HTMLSelectElement>(null);

  const [anchor, setAnchor] = useState(() => parseMonthParam(params.get('date')) ?? todayAnchor());
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ key: string; rows: SessionRow[]; total: number; error: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);
  const listKey = `${start}|${end}|${page}`;
  const shown = list?.key === listKey ? list : null;

  useEffect(() => {
    let live = true;
    (async () => {
      const { data, count, error } = await supabase
        .from('kpi_sessions')
        .select(SESSION_COLUMNS, { count: 'exact' })
        .gte('session_date', start)
        .lte('session_date', end)
        .order('session_date', { ascending: false })
        .order('started_at', { ascending: false })
        .range(page * ENTRY_PAGE_SIZE, page * ENTRY_PAGE_SIZE + ENTRY_PAGE_SIZE - 1);
      if (!live) return;
      setList({
        key: `${start}|${end}|${page}`,
        rows: (data as SessionRow[] | null) ?? [],
        total: count ?? 0,
        error: error ? loadProblem('the session log', error, SESSIONS_MIGRATION) : '',
      });
    })();
    return () => {
      live = false;
    };
  }, [start, end, page, reloadKey]);

  const nameOf = (id: string | null) => people.find(p => p.id === id)?.name ?? '—';
  // People still working here, plus whoever the row being edited already names.
  const choices = (current: string) => people.filter(p => p.status === 'active' || p.id === current);

  function change(field: keyof SessionDraft, value: string) {
    setDraft(d => ({ ...d, [field]: value }));
    setProblem(null);
    setDuplicate(null);
    setFormError('');
    setNotice('');
  }

  function reset(next: SessionDraft = emptySession(today)) {
    setDraft(next);
    setEditing(null);
    setProblem(null);
    setDuplicate(null);
    setFormError('');
  }

  function edit(row: SessionRow) {
    reset(sessionDraft(row));
    setEditing(row);
    setNotice('');
    therapistRef.current?.focus();
  }

  /** Reads what the shift rule needs for one therapist on one day. */
  async function shiftCheck(person: Employee, date: string): Promise<string> {
    const from = nepalDateTimeToUtcMs(date, '00:00');
    const [punches, leave, shifts, roster, pattern, holidays, config] = await Promise.all([
      supabase.from('attendance_logs').select('id').eq('employee_id', person.id).gte('punch_time', new Date(from).toISOString()).lt('punch_time', new Date(from + 86400000).toISOString()).limit(1),
      supabase.from('leave_requests').select('id').eq('employee_id', person.id).eq('status', 'approved').lte('start_date', date).gte('end_date', date).limit(1),
      supabase.from('shifts').select('*'),
      supabase.from('employee_daily_shifts').select('shift_id').eq('employee_id', person.id).eq('work_date', date),
      supabase.from('employee_weekly_pattern').select('employee_id, weekday, shift_id').eq('employee_id', person.id),
      supabase.from('company_holidays').select('holiday_date, applies_to').eq('holiday_date', date),
      fetchMyCompanyWeekOffConfig(),
    ]);
    const failed = [punches, leave, shifts, roster, pattern, holidays].find(r => r.error)?.error;
    // Not knowing is not the same as being on shift.
    if (failed) return `Could not check the shift: ${failed.message}`;
    return offShiftReason({
      person,
      date,
      punched: !!punches.data?.length,
      onLeave: !!leave.data?.length,
      shifts: shifts.data ?? [],
      roster: roster.data ?? [],
      pattern: pattern.data ?? [],
      weeklyOffDay: config.weeklyOffDay,
      holidays: holidays.data ?? [],
    });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setNotice('');
    setFormError('');
    setDuplicate(null);
    const found = sessionProblem(draft, today, outlets.length > 0);
    setProblem(found);
    if (found) return;
    const person = people.find(p => p.id === draft.therapist);
    if (!person) return;
    setSaving(true);
    // A saved session whose day and therapist are unchanged was already checked: only its other details are being fixed.
    if (!editing || editing.session_date !== draft.date || editing.employee_id !== draft.therapist) {
      const off = await shiftCheck(person, draft.date);
      if (off) {
        setSaving(false);
        setProblem({ field: 'therapist', message: off });
        return;
      }
    }
    const row = sessionRow(draft);
    const { data, error } = editing
      ? await supabase.from('kpi_sessions').update(row).eq('id', editing.id).select('id')
      : await supabase.from('kpi_sessions').insert(row).select('id');
    setSaving(false);
    if (error) {
      if (error.code === '23505') setDuplicate(draft);
      else setFormError(isMissingTable(error) ? loadProblem('the session log', error, SESSIONS_MIGRATION) : `Could not save: ${error.message}`);
      return;
    }
    if (!data?.length) {
      setFormError('Nothing was saved: you may not have permission to change this session.');
      return;
    }
    setNotice(`Saved: ${person.name} · ${formatAdDate(draft.date, system)} · ${draft.started}.`);
    // Ready for the next line of the paper log: the day, the outlet and the front desk usually stay.
    reset({ ...emptySession(draft.date), outlet: draft.outlet, frontDesk: draft.frontDesk });
    setAnchor(parseMonthParam(draft.date) ?? todayAnchor());
    setPage(0);
    setReloadKey(k => k + 1);
    therapistRef.current?.focus();
  }

  const error = (field: keyof SessionDraft) => (problem?.field === field ? problem.message : '');
  const box = (field: keyof SessionDraft) => `${ENTRY_BOX} ${error(field) ? 'border-critical' : 'border-slate-300'}`;
  const isDuplicate = (r: SessionRow) => !!duplicate && r.employee_id === duplicate.therapist && r.session_date === duplicate.date && r.started_at.slice(0, 5) === duplicate.started;
  const rows = shown?.rows ?? [];

  const time = (field: 'arrived' | 'booked' | 'started' | 'ended', title: string) => (
    <Field title={title} error={error(field)}>
      <input type="time" value={draft[field]} onChange={e => change(field, e.target.value)} aria-invalid={!!error(field)} className={box(field)} />
    </Field>
  );
  const personSelect = (field: 'therapist' | 'frontDesk', title: string) => (
    <Field title={title} error={error(field)}>
      <select
        ref={field === 'therapist' ? therapistRef : undefined}
        value={draft[field]}
        onChange={e => change(field, e.target.value)}
        aria-invalid={!!error(field)}
        className={`${box(field)} pr-9`}
      >
        <option value="">Choose…</option>
        {choices(draft[field]).map(p => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <div className="flex flex-col gap-4">
      <EntryHeader
        label={label}
        subtitle={otherSpan}
        onStep={direction => {
          setAnchor(a => stepAnchor(system, a, direction));
          setPage(0);
        }}
      />

      {(setupError || shown?.error) && (
        <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
          {setupError || shown?.error}
        </p>
      )}

      <div className="flex flex-wrap items-start gap-5">
        <form noValidate onSubmit={save} aria-labelledby="session-form" className="flex w-full min-w-0 max-w-[440px] flex-[1_1_360px] flex-col gap-3.5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 id="session-form" className="m-0 text-lg font-extrabold text-ink">
            {editing ? 'Edit session' : 'New session'}
          </h2>
          {duplicate && <DuplicateNote what="session" />}
          <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
            {/* Not a <label>: the date box has its own name. */}
            <div className="flex min-w-0 flex-col gap-1.5 text-[13px] font-extrabold text-ink">
              Date
              <DatePicker value={draft.date} onChange={v => change('date', v)} ariaLabel="Date" className="min-h-[44px] font-medium" />
              {error('date') && <span role="alert" className="font-bold text-critical-text">{error('date')}</span>}
            </div>
            {outlets.length > 0 && (
              <Field title="Outlet" error={error('outlet')}>
                <select value={draft.outlet} onChange={e => change('outlet', e.target.value)} aria-invalid={!!error('outlet')} className={`${box('outlet')} pr-9`}>
                  <option value="">Choose…</option>
                  {outlets.map(o => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {personSelect('therapist', 'Therapist')}
            <Field title="Customer reference" error={error('customerRef')}>
              <input value={draft.customerRef} onChange={e => change('customerRef', e.target.value)} inputMode="numeric" autoComplete="off" aria-invalid={!!error('customerRef')} className={box('customerRef')} />
            </Field>
            {personSelect('frontDesk', 'Front desk')}
            {time('arrived', 'Guest arrived')}
            {time('booked', 'Booked start (if booked)')}
            {time('started', 'Started')}
            {time('ended', 'Ended')}
          </div>
          <FormMessages error={formError} notice={notice} />
          <FormButtons
            cancel={editing ? 'Cancel' : 'Clear'}
            onCancel={() => {
              reset();
              setNotice('');
            }}
            save={editing ? 'Save changes' : 'Save'}
            saving={saving}
          />
        </form>

        <section aria-labelledby="saved-sessions" className="min-w-0 flex-[3_1_560px] overflow-hidden rounded-xl border border-slate-200 bg-white pt-5 shadow-sm">
          <h2 id="saved-sessions" className="m-0 px-5 pb-3.5 text-lg font-extrabold text-ink">
            Saved sessions
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] border-collapse text-left">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50">
                  {['Date', 'Therapist', 'Customer ref', 'Arrived · booked', 'Start · end', 'Entered by'].map(h => (
                    <th key={h} scope="col" className={ENTRY_TH}>
                      {h}
                    </th>
                  ))}
                  <th scope="col" aria-label="Actions" className="px-3 py-3" />
                </tr>
              </thead>
              <tbody>
                {!shown || rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-sm text-slate-600">
                      {!shown ? 'Loading…' : shown.error ? 'Could not be read.' : `No sessions in ${label}.`}
                    </td>
                  </tr>
                ) : (
                  rows.map(r => (
                    <tr key={r.id} className={`border-b border-slate-100 text-[13px] text-slate-700 last:border-0 ${isDuplicate(r) ? 'bg-critical-bg' : ''}`}>
                      <td className="whitespace-nowrap py-3 pl-5 pr-3">{formatAdDate(r.session_date, system)}</td>
                      <td className="px-3 py-3">{nameOf(r.employee_id)}</td>
                      <td className="px-3 py-3 font-extrabold tabular-nums text-ink">{r.customer_ref}</td>
                      <td className="whitespace-nowrap px-3 py-3 tabular-nums">
                        {r.arrived_at.slice(0, 5)} · {r.booked_at?.slice(0, 5) ?? '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 tabular-nums">
                        {r.started_at.slice(0, 5)} · {r.ended_at.slice(0, 5)}
                      </td>
                      <EnteredBy name={r.entered_by_name} at={r.created_at} />
                      <EditButton label={`Edit the session of ${nameOf(r.employee_id)} on ${formatAdDate(r.session_date, system)} at ${r.started_at.slice(0, 5)}`} onClick={() => edit(r)} />
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <ListFooter page={page} shown={rows.length} total={shown?.total ?? 0} onPage={setPage} />
        </section>
      </div>
    </div>
  );
}
