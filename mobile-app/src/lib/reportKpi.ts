// Ported from admin-web/lib/reportKpi.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
// What sits behind a KPI card on a person's page: the lines of the report that opens when a card is clicked. Plain code
// with no network, so it can be tested on its own; useKpiReport.ts reads the rows. A guest is known by their reference
// number in the Service log, never by name.

import { rebookingStanding, type CustomerVisit } from './rebookingKpi';

/** The reports a card can open (the cards with a graph). */
export type ReportKind = 'attendance' | 'services' | 'rebooking' | 'utilisation' | 'feedback' | 'nps' | 'colleagues';

/** 'back' = came back within 60 days (with anyone); 'open' = has not, and the 60 days are not over; 'lapsed' = has not, and they are. */
export type GuestState = 'back' | 'open' | 'lapsed';

/** A visit as the rebooking report reads it: one from the Service log also brings the customer's reference number. */
export type ReportVisit = CustomerVisit & { id?: string; customer_ref?: string | null; updated_at?: string | null };

export type GuestLine = {
  /** Tells one guest from another: the visit's key for an admin, a stand-in for an employee. Never shown. */
  key: string;
  /** The guest's reference number in the Service log, or null for one known only from an imported booking. */
  ref: string | null;
  /** The person's first service for this guest in the month, and how many they did for them in it. */
  first: string;
  visits: number;
  /** The first later visit (with anyone) within 60 days, when there was one. */
  returnedOn: string | null;
  /** The last day that would count as coming back. */
  until: string;
  state: GuestState;
};

/**
 * The guests one person served in the month `start`..`end` and whether each came back, counted by the same rule as the
 * rebooking rate (see computeRebooking): a guest booked again when they have a service on a later day than the person's
 * first one for them, with anyone, within 60 days of it. `visits` should run from `start` with no end. Oldest first visit first.
 */
export function rebookingGuests(visits: ReportVisit[], employeeId: string, start: string, end: string, today: string): GuestLine[] {
  const days = new Map<string, string[]>();
  const mine = new Map<string, { first: string; visits: number; ref: string | null }>();
  for (const v of visits) {
    if (!v.customer_key) continue;
    const list = days.get(v.customer_key) ?? [];
    list.push(v.performed_on);
    days.set(v.customer_key, list);
    if (v.employee_id !== employeeId || v.performed_on < start || v.performed_on > end) continue;
    const m = mine.get(v.customer_key);
    if (!m) mine.set(v.customer_key, { first: v.performed_on, visits: 1, ref: v.customer_ref ?? null });
    else {
      m.visits += 1;
      if (v.performed_on < m.first) m.first = v.performed_on;
    }
  }
  const out: GuestLine[] = [];
  for (const [key, m] of mine) {
    const { state, returnedOn, until } = rebookingStanding(m.first, days.get(key) ?? [], today);
    out.push({ key, ref: m.ref, first: m.first, visits: m.visits, returnedOn, until, state });
  }
  return out.sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : (a.ref ?? a.key).localeCompare(b.ref ?? b.key, undefined, { numeric: true })));
}
