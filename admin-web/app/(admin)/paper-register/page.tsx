'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { formatAdDate, otherCalendarHint } from '@/lib/calendar';
import { fetchAllChecked, loadProblem, problemsOf } from '@/lib/kpiLoad';
import { fetchMyCompanyWeekOffConfig } from '@/lib/weekOff';
import { addDays, nepalTodayIso, nepalDateTimeToUtcMs, punchRange } from '@/lib/shift';
import { PAYROLL_SUMMARY_COLUMNS, type CompanyHoliday, type PayrollSummary, type Shift } from '@/lib/types';
import {
  REGISTER_LOG_COLUMNS, REGISTER_MIGRATION, REGISTER_STAFF_COLUMNS, buildRegister, checkEntry, parseTime,
  type Entry, type Recorded, type RegisterInput, type RegisterLog, type RegisterPerson, type RegisterRow,
} from '@/lib/paperRegister';
import DatePicker from '@/components/DatePicker';
import ReasonDialog from '@/components/ReasonDialog';
import { notYetInDatabase, REASON_NOT_SAVED } from '@/lib/attendanceReasons';
import { ENTRY_BOX, ENTRY_TH, FormMessages, LockedNote } from '@/components/kpi/EntryParts';

const BUTTON = 'min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40';
const SELECT = 'h-11 rounded-xl border border-slate-300 bg-white px-3.5 pr-9 text-sm font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';

type Typed = { in: string; out: string };
const EMPTY: Typed = { in: '', out: '' };

// Paper attendance register: one day, everyone on the staff, and a box for each time that is not on record yet. Saved times
// become punches marked "Paper register", with who typed them (20261201250000_paper_register.sql). Admin and HR only.
export default function PaperRegisterPage() {
  // useSearchParams needs a Suspense boundary, like the other pages that read the address.
  return (
    <Suspense fallback={null}>
      <PaperRegister />
    </Suspense>
  );
}

function PaperRegister() {
  usePageTitle('Paper register');
  const params = useSearchParams();
  const { system } = useCalendarSystem();
  const today = useMemo(nepalTodayIso, []);
  const [date, setDate] = useState(() => {
    const asked = params.get('date') ?? '';
    return /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked <= today ? asked : today;
  });
  const [branch, setBranch] = useState('');
  const [find, setFind] = useState('');
  // What is typed is kept by day and person, so looking at another day loses nothing.
  const [typed, setTyped] = useState<Record<string, Typed>>({});
  // Lines whose problems are shown: left once, or saved.
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [refused, setRefused] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  // A typed time waiting for the reason it is being removed.
  const [removing, setRemoving] = useState<{ row: RegisterRow; time: Recorded } | null>(null);

  const { role, ownId } = useMe();
  const allowed = role === 'admin' || role === 'hr';
  const register = useRegisterDay(date, today, allowed);
  // An HR's own line is read only: no boxes and no Remove.
  const rows = useMemo(() => register.rows.map(r => (r.person.id === ownId ? readOnly(r) : r)), [register.rows, ownId]);

  const key = (id: string) => `${date}|${id}`;
  // Minutes since the register day began, in Nepal.
  const elapsed = () => (Date.now() - nepalDateTimeToUtcMs(date, '00:00')) / 60000;
  const entryFor = (row: RegisterRow): Entry | null => {
    const t = typed[key(row.person.id)];
    return t && !row.closed ? checkEntry(row.checkIn ? '' : t.in, row.checkOut ? '' : t.out, row, elapsed()) : null;
  };

  // Typed lines count whether or not the search or branch is showing them.
  const waiting = rows.map(row => ({ row, entry: entryFor(row) })).filter((w): w is { row: RegisterRow; entry: Entry } => !!w.entry);
  const wrong = waiting.filter(w => w.entry.error);
  const sought = find.trim().toLowerCase();
  const shown = rows.filter(
    r => (!branch || r.person.branch_id === branch) && (!sought || r.person.name.toLowerCase().includes(sought) || r.person.employee_code.toLowerCase().includes(sought))
  );

  function change(id: string, side: keyof Typed, value: string) {
    setTyped(t => ({ ...t, [key(id)]: { ...(t[key(id)] ?? EMPTY), [side]: value } }));
    setRefused(r => ({ ...r, [key(id)]: '' }));
    setChecked(c => {
      const next = new Set(c);
      next.delete(key(id));
      return next;
    });
    setNotice('');
    setFailure('');
  }

  /** Leaving a box writes the time out in full ("930" -> "09:30"). */
  function tidy(id: string, side: keyof Typed) {
    const value = typed[key(id)]?.[side] ?? '';
    const time = parseTime(value);
    if (time && time !== value) setTyped(t => ({ ...t, [key(id)]: { ...(t[key(id)] ?? EMPTY), [side]: time } }));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving || !waiting.length) return;
    setNotice('');
    setFailure('');
    setChecked(c => new Set([...c, ...waiting.map(w => key(w.row.person.id))]));
    if (wrong.length) {
      setBranch('');
      setFind('');
      setFailure(`Nothing was saved. Fix ${wrong.length === 1 ? `${wrong[0].row.person.name}'s line` : `${wrong.length} lines`} first.`);
      return;
    }
    setSaving(true);
    const done: string[] = [];
    const no: Record<string, string> = {};
    for (const { row, entry } of waiting) {
      const { error } = await supabase.rpc('add_register_attendance', {
        p_employee_id: row.person.id,
        p_date: date,
        p_check_in: entry.checkIn,
        p_check_out: entry.checkOut,
        p_next_day: entry.nextDay,
      });
      if (error) no[key(row.person.id)] = /PGRST202|schema cache/i.test(`${error.code} ${error.message}`) ? loadProblem('the paper register', error, REGISTER_MIGRATION) : error.message;
      else done.push(key(row.person.id));
    }
    setTyped(t => Object.fromEntries(Object.entries(t).filter(([k]) => !done.includes(k))));
    setRefused(r => ({ ...r, ...no }));
    const failed = Object.keys(no).length;
    if (done.length) setNotice(`Saved ${done.length} ${done.length === 1 ? 'person' : 'people'} for ${formatAdDate(date, system)}.`);
    if (failed) {
      setBranch('');
      setFind('');
      setFailure(`${failed} ${failed === 1 ? 'line was' : 'lines were'} not saved. The reason is under the name.`);
    }
    register.reload();
    setSaving(false);
  }

  async function remove({ row, time }: { row: RegisterRow; time: Recorded }, reason: string) {
    setRemoving(null);
    setNotice('');
    setFailure('');
    let { error } = await supabase.rpc('remove_register_time', { p_punch_id: time.removeId, p_reason: reason });
    let dropped = false;
    // The database has no remove_register_time() yet: removed as before, without the reason.
    if (notYetInDatabase(error)) {
      dropped = true;
      ({ error } = await supabase.rpc('remove_register_punch', { p_punch_id: time.removeId }));
    }
    if (error) setFailure(`Could not remove it: ${error.message}`);
    else setNotice(`Removed ${row.person.name}'s ${time.time}.${dropped ? ` ${REASON_NOT_SAVED}` : ''}`);
    register.reload();
  }

  /** Enter moves to the next box instead of saving the sheet. */
  function nextBox(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const boxes = [...(e.currentTarget.form?.querySelectorAll<HTMLInputElement>('input[data-time]') ?? [])];
    boxes[boxes.indexOf(e.currentTarget) + 1]?.focus();
  }

  function go(next: string) {
    if (!next || next > today) return;
    setDate(next);
    setNotice('');
    setFailure('');
  }

  const cell = (row: RegisterRow, side: 'in' | 'out', error: string) => {
    const record = side === 'in' ? row.checkIn : row.checkOut;
    const what = side === 'in' ? 'check-in' : 'check-out';
    if (record) return <OnRecord record={record} onRemove={() => setRemoving({ row, time: record })} label={`Remove ${row.person.name}'s ${what}`} />;
    if (row.closed) return <span className="text-slate-400">–</span>;
    return (
      <span className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-2">
        <input
          data-time
          value={typed[key(row.person.id)]?.[side] ?? ''}
          onChange={e => change(row.person.id, side, e.target.value)}
          onBlur={() => tidy(row.person.id, side)}
          onKeyDown={nextBox}
          inputMode="numeric"
          autoComplete="off"
          maxLength={5}
          placeholder="--:--"
          aria-label={`${row.person.name} ${what}`}
          aria-invalid={!!error}
          disabled={saving}
          className={`${ENTRY_BOX} !w-[78px] tabular-nums sm:!w-24 ${error ? 'border-critical' : 'border-slate-300'}`}
        />
        {side === 'out' && entryFor(row)?.nextDay && <span className="whitespace-nowrap text-xs font-bold text-slate-600">next day</span>}
      </span>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => go(addDays(date, -1))} aria-label="Previous day" className={`${BUTTON} min-w-[44px]`}>
          ‹
        </button>
        <div className="w-52">
          <DatePicker value={date} onChange={go} ariaLabel="Register date" className="min-h-[44px] font-semibold" />
        </div>
        <button type="button" onClick={() => go(addDays(date, 1))} disabled={date >= today} aria-label="Next day" className={`${BUTTON} min-w-[44px]`}>
          ›
        </button>
        <span className="text-sm text-slate-600">
          <b className="text-ink">{new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', timeZone: 'UTC' })}</b>
          {' · '}
          {otherCalendarHint(date, system)}
        </span>
      </div>

      {role === null ? (
        <p className="m-0 text-sm text-slate-600">Loading…</p>
      ) : !allowed ? (
        <p role="alert" className="m-0 text-sm font-semibold text-ink">
          Only an admin or HR can type in the register.
        </p>
      ) : (
        <form noValidate onSubmit={save} className="flex flex-col gap-4">
          <LockedNote days={[date]} />
          {register.error && (
            <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
              {register.error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {register.branches.length > 1 && (
              <select aria-label="Branch" value={branch} onChange={e => setBranch(e.target.value)} className={SELECT}>
                <option value="">All branches</option>
                {register.branches.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
            <input type="search" aria-label="Search by name or code" placeholder="Search by name or code" value={find} onChange={e => setFind(e.target.value)} onKeyDown={e => e.key === 'Enter' && e.preventDefault()} className={`${SELECT} w-full pr-3.5 font-normal sm:w-64`} />
          </div>

          <section aria-labelledby="register-list" className="min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm">
            <h2 id="register-list" className="m-0 px-5 py-4 text-lg font-extrabold text-ink">
              Staff{register.loading ? '' : ` (${shown.length === register.rows.length ? shown.length : `${shown.length} of ${register.rows.length}`})`}
            </h2>
            {register.loading ? (
              <p className="m-0 px-5 pb-5 text-sm text-slate-600">Loading…</p>
            ) : shown.length === 0 ? (
              <p className="m-0 px-5 pb-5 text-sm text-slate-600">
                {register.error ? 'The register could not be read.' : register.rows.length ? 'Nobody matches.' : 'Nobody was on the staff on this day.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left sm:min-w-[620px]">
                  <thead>
                    <tr className="border-y border-slate-200 bg-slate-50">
                      <th scope="col" className={ENTRY_TH}>Employee</th>
                      <th scope="col" className={`${ENTRY_TH} hidden sm:table-cell`}>Shift</th>
                      <th scope="col" className={`${ENTRY_TH} max-sm:!px-1.5`}>Check-in</th>
                      <th scope="col" className={`${ENTRY_TH} pr-5 max-sm:!px-1.5`}>Check-out</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(row => {
                      const entry = entryFor(row);
                      const problem = refused[key(row.person.id)] || (checked.has(key(row.person.id)) ? (entry?.error ?? '') : '');
                      return (
                        <tr
                          key={row.person.id}
                          // Problems show once the whole line is left, not while moving from check-in to check-out.
                          onBlur={e => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setChecked(c => new Set([...c, key(row.person.id)]));
                          }}
                          className="border-b border-slate-100 align-top text-[13px] text-slate-700 last:border-0"
                        >
                          <th scope="row" className="py-3 pl-3 pr-1.5 font-normal sm:pl-5 sm:pr-3">
                            <span className="block text-sm font-bold text-ink">{row.person.name}</span>
                            <span className="block text-xs text-slate-600">{row.person.employee_code}</span>
                            <span className="block whitespace-nowrap text-xs text-slate-600 sm:hidden">{row.shift}</span>
                            {(row.closed || row.holiday) && (
                              <span className="mt-1 inline-block rounded-md bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">{row.closed || 'Holiday'}</span>
                            )}
                            {problem && (
                              <span role="alert" className="mt-1 block max-w-[260px] text-xs font-bold text-critical-text">
                                {problem}
                              </span>
                            )}
                          </th>
                          <td className="hidden whitespace-nowrap px-3 py-3 leading-[44px] sm:table-cell">{row.shift}</td>
                          <td className="px-1.5 py-3 sm:px-3">{cell(row, 'in', problem)}</td>
                          <td className="py-3 pl-1.5 pr-3 sm:pl-3 sm:pr-5">
                            {cell(row, 'out', problem)}
                            {row.others.map(o => (
                              <span key={o.removeId ?? o.time} className="mt-1 block">
                                <span className="block text-xs font-bold text-slate-600">Also typed</span>
                                <OnRecord record={o} onRemove={() => setRemoving({ row, time: o })} label={`Remove ${row.person.name}'s ${o.time}`} />
                              </span>
                            ))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="sticky bottom-2 z-10 flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-md">
            <FormMessages error={failure} notice={notice} />
            <div className="flex flex-wrap items-center justify-end gap-3">
              {waiting.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setTyped(t => Object.fromEntries(Object.entries(t).filter(([k]) => !k.startsWith(`${date}|`))));
                    setRefused({});
                    setFailure('');
                  }}
                  disabled={saving}
                  className="min-h-[44px] px-1 text-sm font-bold text-slate-600 hover:text-ink"
                >
                  Clear
                </button>
              )}
              <button type="submit" disabled={saving || !waiting.length} className="min-h-[44px] rounded-[10px] bg-teal-700 px-7 text-sm font-extrabold text-white hover:bg-teal-800 disabled:opacity-60">
                {saving ? 'Saving…' : waiting.length ? `Save ${waiting.length} ${waiting.length === 1 ? 'person' : 'people'}` : 'Save'}
              </button>
            </div>
          </div>
        </form>
      )}

      {removing && (
        <ReasonDialog
          title="Remove this time?"
          detail={`${removing.row.person.name}, ${removing.time.time} on ${formatAdDate(date, system)}`}
          confirmLabel="Remove"
          danger
          onConfirm={reason => remove(removing, reason)}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

/** A line nobody here may type or take back: someone else does it. */
function readOnly(row: RegisterRow): RegisterRow {
  const kept = (time: Recorded | null) => time && { ...time, removeId: null };
  return { ...row, closed: row.closed || 'Someone else types yours', checkIn: kept(row.checkIn), checkOut: kept(row.checkOut), others: row.others.map(o => ({ ...o, removeId: null })) };
}

/** A time already recorded, where it came from, and Remove for a typed one. */
function OnRecord({ record, onRemove, label }: { record: Recorded; onRemove: () => void; label: string }) {
  return (
    <span className="flex flex-wrap items-start gap-x-2">
      <span className="block">
        <span className="block text-sm font-bold tabular-nums text-ink">
          {record.time}
          {record.nextDay && <span className="ml-1.5 text-xs font-bold text-slate-600">next day</span>}
        </span>
        {record.source && <span className="block max-w-[96px] text-xs text-slate-600 sm:max-w-[200px]">{record.source}</span>}
      </span>
      {record.removeId && (
        <button type="button" onClick={onRemove} aria-label={label} className="min-h-[44px] px-1 text-xs font-extrabold text-critical-text hover:underline sm:-mt-2">
          Remove
        </button>
      )}
    </span>
  );
}

/** Everything one day of the register needs, read again after each save. */
function useRegisterDay(date: string, today: string, enabled: boolean) {
  const [version, setVersion] = useState(0);
  const [done, setDone] = useState<{ date: string; input: RegisterInput | null; branches: { id: string; name: string }[]; error: string } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const before = addDays(date, -1);
    const after = addDays(date, 1);
    // The punches the report would ask for, for this day.
    const punches = punchRange(date, date);
    (async () => {
      const [people, shifts, logs, summaries, roster, pattern, holidays, leave, branches, weekOff] = await Promise.all([
        fetchAllChecked<RegisterPerson>((a, b) => supabase.from('employees').select(REGISTER_STAFF_COLUMNS).order('id').range(a, b), 'the employees'),
        fetchAllChecked<Shift>((a, b) => supabase.from('shifts').select('*').order('id').range(a, b), 'the shifts'),
        fetchAllChecked<RegisterLog>(
          (a, b) => supabase.from('attendance_logs').select(REGISTER_LOG_COLUMNS).gte('punch_time', punches.since).lt('punch_time', punches.before).order('id').range(a, b),
          'the paper register',
          REGISTER_MIGRATION
        ),
        fetchAllChecked<PayrollSummary>((a, b) => supabase.from('payroll_summaries').select(PAYROLL_SUMMARY_COLUMNS).gte('work_date', before).lte('work_date', after).order('id').range(a, b), 'the daily results'),
        fetchAllChecked<RegisterInput['roster'][number]>((a, b) => supabase.from('employee_daily_shifts').select('employee_id, work_date, shift_id').gte('work_date', before).lte('work_date', after).order('id').range(a, b), 'the roster'),
        fetchAllChecked<RegisterInput['pattern'][number]>((a, b) => supabase.from('employee_weekly_pattern').select('employee_id, weekday, shift_id').order('id').range(a, b), 'the weekly shifts'),
        fetchAllChecked<CompanyHoliday>((a, b) => supabase.from('company_holidays').select('*').gte('holiday_date', before).lte('holiday_date', after).order('id').range(a, b), 'the holidays'),
        fetchAllChecked<{ employee_id: string }>((a, b) => supabase.from('leave_requests').select('employee_id').eq('status', 'approved').lte('start_date', date).gte('end_date', date).order('id').range(a, b), 'the leave'),
        fetchAllChecked<{ id: string; name: string }>((a, b) => supabase.from('branches').select('id, name').order('name').range(a, b), 'the branches'),
        fetchMyCompanyWeekOffConfig(),
      ]);
      if (!live) return;
      const error = problemsOf(...[logs, people, shifts, summaries, roster, pattern, holidays, leave, branches].map(r => r.error)).join(' ');
      setDone({
        date,
        // Half a picture would offer boxes for times that are really there, so any failed read shows no sheet.
        input: error
          ? null
          : {
              date,
              today,
              people: people.rows,
              shifts: shifts.rows,
              logs: logs.rows,
              summaries: summaries.rows,
              roster: roster.rows,
              pattern: pattern.rows,
              holidays: holidays.rows,
              weeklyOffDay: weekOff.weeklyOffDay,
              onLeave: new Set(leave.rows.map(l => l.employee_id)),
            },
        branches: branches.rows,
        error,
      });
    })();
    return () => {
      live = false;
    };
  }, [date, today, enabled, version]);

  const current = done?.date === date ? done : null;
  const rows = useMemo(() => (current?.input ? buildRegister(current.input) : []), [current]);
  return {
    loading: !current,
    rows,
    branches: current?.branches ?? [],
    error: current?.error ?? '',
    reload: () => setVersion(v => v + 1),
  };
}

/** The signed-in person's role ('admin', 'hr', …; null while it is read) and, for an HR, their own staff record. */
function useMe(): { role: string | null; ownId: string } {
  const [me, setMe] = useState<{ role: string | null; ownId: string }>({ role: null, ownId: '' });
  useEffect(() => {
    let live = true;
    (async () => {
      const { data } = await supabase.auth.getUser();
      const found = data.user
        ? ((await supabase.from('profiles').select('role, employee_id').eq('id', data.user.id).single()).data as { role?: string; employee_id?: string | null } | null)
        : null;
      if (live) setMe({ role: found?.role ?? '', ownId: found?.role === 'hr' ? (found.employee_id ?? '') : '' });
    })();
    return () => {
      live = false;
    };
  }, []);
  return me;
}
