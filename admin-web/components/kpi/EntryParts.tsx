'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { formatAdDate, formatDateTime } from '@/lib/calendar';
import { lockedMonth } from '@/lib/kpiPublish';
import { useKpiMonths } from '@/lib/useKpiMonths';
import type { Employee } from '@/lib/types';
import type { FormId, FormSetup } from '@/lib/kpiForms';
import { useFormSetup } from '@/lib/useFormSetup';
import { loadOutletBranches, useOutletLockedMonths } from '@/lib/outlet';
import MonthStepper from '@/components/kpi/MonthStepper';

// The pieces the KPI data entry pages share (app/(admin)/kpi-data/...): a form with its errors under each box on one
// side, and the month's saved entries, each with who entered it and when, on the other.

export const ENTRY_PAGE_SIZE = 10;
export const ENTRY_BOX = 'h-11 w-full min-w-0 rounded-lg border bg-white px-3 text-sm font-medium text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';
export const ENTRY_TH = 'px-3 py-3 text-xs font-extrabold uppercase tracking-wider text-slate-600 first:pl-5';

/** Who is typing on the entry pages: Admin / HR (everyone, every branch, back to KPI data), or an outlet manager, who writes down their
 * own outlet's audits and complaints (their team, their branch, back to Outlet; no checklist editing). */
// `home` is where the back link goes: the Outlet page by default for outlet == true, a role's own page for the front desk, none (null) for Finance.
const EntryScope = createContext<{ outlet: boolean; home?: { href: string; label: string } | null }>({ outlet: false });
export const EntryScopeProvider = EntryScope.Provider;
export const useEntryScope = () => useContext(EntryScope);

/** The back link of an entry page, or null for none. */
function useEntryHome() {
  const { outlet, home } = useEntryScope();
  return home !== undefined ? home : outlet ? { href: '/outlet', label: 'Outlet' } : { href: '/kpi-data', label: 'KPI data' };
}

/** Everyone in the company and its branches (`outlets`), for the pickers; for an outlet manager the team and the outlet.
 * `canPick(id)` leaves the signed-in person out: nobody but the Admin may type KPI rows about themselves (20261207200000,
 * 20261207220000). `canPick(id, true)` keeps a front desk in, where they may still be: the receiver of a visit, the handler of an enquiry. */
export function useStaffAndOutlets() {
  const { outlet } = useEntryScope();
  const [people, setPeople] = useState<Employee[]>([]);
  const [outlets, setOutlets] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState('');
  const [self, setSelf] = useState({ me: '', desk: false });
  useEffect(() => {
    (async () => {
      const staff = outlet ? await supabase.rpc('outlet_team') : await supabase.from('employees').select('id, name, department, gender, status').order('name');
      const branches = outlet ? await loadOutletBranches() : (await supabase.from('branches').select('id, name').order('name')).data;
      if (staff.error) setError(`Could not load the employees: ${staff.error.message}`);
      setPeople((staff.data ?? []) as Employee[]);
      setOutlets(branches ?? []);
      setSelf(await fetchKpiSelf());
    })();
  }, [outlet]);
  const canPick = (id: string, deskMay = false) => id !== self.me || (deskMay && self.desk);
  return { people, outlets, error, canPick };
}

async function fetchKpiSelf(): Promise<{ me: string; desk: boolean }> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { me: '', desk: false };
  const p = (await supabase.from('profiles').select('role, employee_id').eq('id', auth.user.id).single()).data as { role?: string; employee_id?: string | null } | null;
  if (!p?.employee_id || p.role === 'admin') return { me: '', desk: false };
  return { me: p.employee_id, desk: p.role === 'employee' && (await supabase.rpc('my_staff_role')).data === 'front_desk' };
}

/** Shows a form's page only to a company that switched the form on, and hands the page that company's setup. */
export function FormGate({ form, children }: { form: FormId; children: (setup: FormSetup) => React.ReactNode }) {
  const { loading, setup, error } = useFormSetup();
  const home = useEntryHome();
  if (loading) return <p className="m-0 text-sm text-slate-600">Loading…</p>;
  if (error) {
    return (
      <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
        {error}
      </p>
    );
  }
  if (!setup?.forms[form].on) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p role="alert" className="m-0 text-sm font-semibold text-ink">
          This form is not switched on.
        </p>
        {home && (
          <Link href={home.href} className="inline-flex min-h-[44px] items-center text-sm font-extrabold text-teal-700 hover:text-teal-800">
            ‹ {home.label}
          </Link>
        )}
      </div>
    );
  }
  return <>{children(setup)}</>;
}

/** The way back to the list of data types, and the month whose entries are listed. */
export function EntryHeader({ label, subtitle, onStep }: { label: string; subtitle: string; onStep: (direction: 1 | -1) => void }) {
  const home = useEntryHome();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {home ? (
        <Link href={home.href} className="inline-flex min-h-[44px] items-center text-sm font-extrabold text-teal-700 hover:text-teal-800">
          ‹ {home.label}
        </Link>
      ) : (
        <span />
      )}
      <MonthStepper label={label} subtitle={subtitle} onPrevious={() => onStep(-1)} onNext={() => onStep(1)} />
    </div>
  );
}

/** A labelled box with what is wrong with it underneath. */
export function Field({ title, error, children }: { title: string; error: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-[13px] font-extrabold text-ink">
      {title}
      {children}
      {error && (
        <span role="alert" className="font-bold text-critical-text">
          {error}
        </span>
      )}
    </label>
  );
}

export function DuplicateNote({ what }: { what: string }) {
  return (
    <p role="alert" className="m-0 rounded-lg bg-critical-bg px-3.5 py-3 text-[13px] font-extrabold text-critical-text">
      Duplicate: this {what} is already saved.
    </p>
  );
}

/** What went wrong, or what was just saved, above a form's buttons. */
export function FormMessages({ error, notice }: { error: string; notice: string }) {
  return (
    <>
      {error && (
        <p role="alert" className="m-0 text-sm font-semibold text-critical-text">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="m-0 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] font-semibold text-emerald-800">
          {notice}
        </p>
      )}
    </>
  );
}

/** Shown when one of an entry's days is in a published month: what is typed counts once that month is reopened. */
export function LockedNote({ days }: { days: string[] }) {
  const { months: adminMonths } = useKpiMonths();
  const { outlet } = useEntryScope();
  const managerMonths = useOutletLockedMonths(outlet);
  // An outlet manager cannot read the months table, so theirs come through outlet_locked_months().
  const months = outlet ? managerMonths : adminMonths;
  const { system } = useCalendarSystem();
  const month = days.map(day => (day ? lockedMonth(months, day) : null)).find(Boolean);
  if (!month) return null;
  return (
    <p role="status" className="m-0 rounded-lg bg-warning-bg px-3.5 py-3 text-[13px] font-extrabold text-warning-text">
      {formatAdDate(month.period_start, system)} to {formatAdDate(month.period_end, system)} is published. This entry will wait until the month is reopened.
    </p>
  );
}

/** Clear (or Cancel while editing) on the left, Save on the right. `days` are the entry's, for the published-month note. */
export function FormButtons({ cancel, onCancel, save, saving, days }: { cancel: string; onCancel: () => void; save: string; saving: boolean; days?: string[] }) {
  return (
    <>
    {days && <LockedNote days={days} />}
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <button type="button" onClick={onCancel} className="min-h-[44px] px-1 text-sm font-bold text-slate-600 hover:text-ink">
        {cancel}
      </button>
      <button type="submit" disabled={saving} className="min-h-[44px] rounded-[10px] bg-teal-700 px-7 text-sm font-extrabold text-white hover:bg-teal-800 disabled:opacity-60">
        {saving ? 'Saving…' : save}
      </button>
    </div>
    </>
  );
}

/** The "Entered by" cell: the name, and the day and time under it. */
export function EnteredBy({ name, at }: { name: string | null; at: string }) {
  const { system } = useCalendarSystem();
  return (
    <td className="px-3 py-3">
      <span className="block">{name ?? '—'}</span>
      <span className="block text-xs text-slate-600">{formatDateTime(at, system)}</span>
    </td>
  );
}

export function EditButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <td className="px-3 py-3 text-right">
      <button type="button" onClick={onClick} aria-label={label} className="min-h-[44px] min-w-[44px] text-[13px] font-extrabold text-teal-700 hover:underline">
        Edit
      </button>
    </td>
  );
}

/** "1–10 of 38" with Previous and Next. */
export function ListFooter({ page, shown, total, onPage }: { page: number; shown: number; total: number; onPage: (page: number) => void }) {
  const lastPage = Math.max(0, Math.ceil(total / ENTRY_PAGE_SIZE) - 1);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3">
      <div className="text-[13px] text-slate-600">{shown > 0 ? `${page * ENTRY_PAGE_SIZE + 1}–${page * ENTRY_PAGE_SIZE + shown} of ${total}` : ''}</div>
      <div className="flex gap-2">
        {[
          { text: 'Previous', off: page === 0, to: page - 1 },
          { text: 'Next', off: page >= lastPage, to: page + 1 },
        ].map(b => (
          <button
            key={b.text}
            type="button"
            disabled={b.off}
            onClick={() => onPage(b.to)}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 text-[13px] font-bold text-ink hover:bg-slate-50 disabled:opacity-60"
          >
            {b.text}
          </button>
        ))}
      </div>
    </div>
  );
}
