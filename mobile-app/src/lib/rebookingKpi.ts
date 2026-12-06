// Ported from admin-web/lib/rebookingKpi.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
// KPI 5, rebooking rate: of the customers an employee served in a month, how many came back. Plain code with no
// network, so it can be tested on its own; useRebookingKpi.ts reads the rows. A customer is told apart by a key
// (customer_key): their reference number in the Service log, or the code on a booking imported before the import was removed.

/** One service for a customer: who performed it, which customer, on which day (AD date key). */
export type CustomerVisit = { employee_id: string; customer_key: string; performed_on: string };

/** `served` customers, of whom `back` booked again. `open` more have not, but their 60 days are not over, so they still may: while there
 * are any the rate is provisional. */
export type Rebooking = { served: number; back: number; open: number };

/** A customer who comes back within this many days of the person's first visit with them in the month has booked again ("rebooked within
 * 60 days", the owner's document). */
export const REBOOKING_DAYS = 60;

/** Whole days from one AD date key to another (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}

/** An AD date key moved by whole days. */
export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Pass this as the last day to read visits up to, when there is no limit: later visits are read and the 60 days decide which count. */
export const NO_END = '9999-12-31';

/** How a customer stands, from the person's first visit with them `first` and the days of every visit by the customer (to anyone): back
 * (a later day within 60 days of `first`, and the first such day), open (not back, 60 days not over: they may still come), or lapsed
 * (not back, and the 60 days are over). `until` is the last day that counts. */
export function rebookingStanding(first: string, visitDays: string[], today: string): { state: 'back' | 'open' | 'lapsed'; returnedOn: string | null; until: string } {
  const until = addDays(first, REBOOKING_DAYS);
  const returnedOn = visitDays.filter(d => d > first && d <= until).sort()[0] ?? null;
  return { state: returnedOn ? 'back' : today <= until ? 'open' : 'lapsed', returnedOn, until };
}

/**
 * Each person's rebooking for the month `start`..`end` (AD date keys), as of `today`.
 *
 * - A customer is *served* by a person in the month when the person performed a service for them in it, however many
 *   times: that counts once.
 * - They *booked again* when the customer has a service on a later day than the person's first one for them in the month, within 60
 *   days of it. The later service can be with anyone, and can fall after the month ends, so `visits` should run from `start` with no
 *   end (a day after the 60 days is read and ignored).
 * - A customer who has not come back, and whose 60 days are not over, is "not yet": they may still come back, and the rate is
 *   provisional. Once the 60 days are over they have not booked again.
 *
 * Visits with no customer are left out. People with no customers in the month have no entry.
 */
export function computeRebooking(visits: CustomerVisit[], start: string, end: string, today: string): Map<string, Rebooking> {
  const days = new Map<string, string[]>();
  const firstVisit = new Map<string, Map<string, string>>();
  for (const v of visits) {
    if (!v.customer_key) continue;
    const list = days.get(v.customer_key) ?? [];
    list.push(v.performed_on);
    days.set(v.customer_key, list);
    if (v.performed_on < start || v.performed_on > end) continue;
    const mine = firstVisit.get(v.employee_id) ?? new Map<string, string>();
    const seen = mine.get(v.customer_key);
    if (seen === undefined || v.performed_on < seen) mine.set(v.customer_key, v.performed_on);
    firstVisit.set(v.employee_id, mine);
  }
  const out = new Map<string, Rebooking>();
  for (const [employeeId, customers] of firstVisit) {
    let back = 0;
    let open = 0;
    for (const [customer, first] of customers) {
      const { state } = rebookingStanding(first, days.get(customer) ?? [], today);
      if (state === 'back') back += 1;
      else if (state === 'open') open += 1;
    }
    out.set(employeeId, { served: customers.size, back, open });
  }
  return out;
}

/** The rate as a whole percent, or null when there was nobody to count. */
export const rebookingPct = (r: Rebooking): number | null => (r.served > 0 ? Math.round((r.back / r.served) * 100) : null);
