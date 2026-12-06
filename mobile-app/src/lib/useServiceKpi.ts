// Ported from admin-web/lib/useServiceKpi.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
// The services KPIs (number of services performed, hour utilisation per day) come from the Service log: see useServiceLog.ts.
// What stays here is the month range the KPI hooks share.

/** A month as AD date keys, first and last day. */
export type MonthRange = { start: string; end: string };
