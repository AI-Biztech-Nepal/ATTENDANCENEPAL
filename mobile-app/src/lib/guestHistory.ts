// Ported from admin-web/lib/guestHistory.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { MIGRATION, isMissingTable } from './kpiLoad';

// One guest's history: every feedback form typed for them, read through guest_history() (20261125160000_guest_names_and_history.sql).
// The guest is opened from a form the signed-in person can see; the database matches the guest's other forms by phone,
// otherwise by name. Admin and HR get everything, with the guest's phone and email; an employee gets only the forms about
// themselves. (Visits are not part of it: the Service log knows a customer only by a reference number.)

/** Where a guest was opened from: a feedback form. */
export type GuestAnchor = { feedbackId: string };

export type GuestForm = {
  id: string;
  day: string;
  employee_id: string;
  employee_name: string | null;
  rating: number | null;
  recommend: number | null;
  comment: string | null;
  reference: string | null;
};
export type GuestHistory = { name: string | null; phone: string | null; email: string | null; forms: GuestForm[] };

/** The numbers at the top of a guest's history, and their forms, newest first. */
export function summariseGuest(h: GuestHistory): { forms: number; average: number | null; firstDay: string | null; lastDay: string | null; entries: GuestForm[] } {
  const rated = h.forms.map(f => f.rating).filter((r): r is number => r != null);
  const average = rated.length ? Math.round((rated.reduce((n, r) => n + r, 0) / rated.length) * 10) / 10 : null;
  const entries = [...h.forms].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  return { forms: h.forms.length, average, firstDay: entries[entries.length - 1]?.day ?? null, lastDay: entries[0]?.day ?? null, entries };
}

const anchorKey = (a: GuestAnchor | null) => a?.feedbackId ?? '';

/** A guest's history, read when `anchor` is set. */
export function useGuestHistory(anchor: GuestAnchor | null): { loading: boolean; history: GuestHistory | null; error: string } {
  const key = anchorKey(anchor);
  const [done, setDone] = useState<{ key: string; history: GuestHistory | null; error: string } | null>(null);

  useEffect(() => {
    if (!anchor) return;
    let live = true;
    supabase.rpc('guest_history', { p_feedback_id: anchor.feedbackId }).then(({ data, error }) => {
      if (!live) return;
      if (error) {
        const e = error as { code?: string; message?: string };
        setDone({ key, history: null, error: isMissingTable(e) ? `The guest history is not set up in the database yet (run ${MIGRATION.guests2}).` : `Could not load the history: ${e.message || 'the database did not say why'}.` });
        return;
      }
      const h = (data ?? {}) as Partial<GuestHistory>;
      setDone({ key, history: { name: h.name ?? null, phone: h.phone ?? null, email: h.email ?? null, forms: h.forms ?? [] }, error: '' });
    });
    return () => {
      live = false;
    };
    // `key` carries the anchor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!anchor) return { loading: false, history: null, error: '' };
  return done && done.key === key ? { loading: false, history: done.history, error: done.error } : { loading: true, history: null, error: '' };
}
