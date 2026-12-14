// The daily task report: the same duties and the same "who sees what" as AIBIZTECH's website
// (apps/aibiztech/lib/task-report.ts and access.ts there). Keep the two in step.

/** Each section a duty goes with, and the app it belongs to. */
const APP_OF: Record<string, string> = {
  sales: 'stock', inventory: 'stock', share: 'stock', offers: 'stock', leads: 'stock', crm: 'stock', spare_parts: 'stock',
  jobs: 'stock', sanakhat: 'stock', ledger: 'stock', finance: 'stock',
  'finance.payments': 'finance', 'finance.daybook': 'finance', 'hr.employees': 'hr', 'attendance.leave': 'attendance',
};

/** What a Stock role can edit when nothing was switched for the person. An admin can edit all of it. */
const STOCK_EDITS: Record<string, string[]> = {
  stock_supervisor: ['sales', 'inventory', 'spare_parts', 'jobs', 'leads', 'crm', 'share', 'offers', 'ledger', 'finance'],
  parts_supervisor: ['inventory', 'spare_parts', 'ledger', 'jobs'],
  social_media: ['inventory', 'leads', 'crm', 'share', 'offers'],
  sanakhat_officer: ['sanakhat'],
};

export const DUTIES = [
  { key: 'booked', label: 'Booked', needs: ['sales'] },
  { key: 'sold', label: 'Sold', needs: ['sales'] },
  { key: 'added', label: 'Vehicles added', needs: ['inventory'] },
  { key: 'photos', label: 'Photos clicked', needs: ['inventory', 'share'] },
  { key: 'posted', label: 'Vehicles posted', needs: ['share', 'offers'] },
  { key: 'social', label: 'Social media posts', needs: ['share', 'offers', 'leads'] },
  { key: 'leads', label: 'Leads followed up', needs: ['leads', 'crm'] },
  { key: 'parts_out', label: 'Parts issued', needs: ['spare_parts'] },
  { key: 'parts_in', label: 'Parts received', needs: ['spare_parts'] },
  { key: 'jobs_opened', label: 'Job cards opened', needs: ['jobs'] },
  { key: 'jobs_done', label: 'Jobs completed', needs: ['jobs'] },
  { key: 'sanakhat', label: 'Sanakhat done', needs: ['sanakhat'] },
  { key: 'payments', label: 'Payments recorded', needs: ['finance.payments', 'ledger'] },
  { key: 'daybook', label: 'Day Book entry', needs: ['finance', 'finance.daybook'] },
  { key: 'hr', label: 'HR and leave work', needs: ['hr.employees', 'attendance.leave'] },
  { key: 'data', label: 'Data entry', needs: [] as string[] },
];

/** services: the person's role in each app they have; access: what Team Members switched for them. */
export function dutiesFor(services: Record<string, string | undefined>, access: Record<string, string>) {
  const canEdit = (key: string) => {
    const app = APP_OF[key];
    const role = services[app];
    if (!role) return false;
    // A Stock admin is never limited inside Stock.
    if (app === 'stock' && role === 'admin') return true;
    const set = access[key];
    if (set) return set === 'edit';
    return app !== 'stock' || !!STOCK_EDITS[services.stock ?? '']?.includes(key);
  };
  return DUTIES.filter(d => !d.needs.length || d.needs.some(canEdit));
}

/** Only whole counts above zero, and the details. */
export function readAnswers(counts: Record<string, number>, note: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { key } of DUTIES) {
    const n = Math.floor(counts[key] ?? 0);
    if (n > 0 && n < 100000) out[key] = String(n);
  }
  const text = note.trim().slice(0, 1000);
  if (text) out.note = text;
  return out;
}
