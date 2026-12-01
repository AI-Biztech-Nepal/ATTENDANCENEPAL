// The privacy log (20261201220000_private_view_log.sql): who was shown a colleague reviewer's name or a guest's phone or email,
// and when. Written by the database; read by the admin on the Privacy log page. Plain code with no network, so it can be tested
// on its own.

export const VIEW_LOG_MIGRATION = '20261201220000_private_view_log.sql';
export const VIEW_LOG_COLUMNS = 'id, viewer_user, viewer_name, viewer_role, kind, source, subject_ids, record_ids, items, detail, viewed_at';

export type ViewKind = 'reviewer_names' | 'customer_contacts';
export type ViewSource = 'colleague_feedback' | 'guest_history' | 'feedback_forms' | 'bookings_import';

export type ViewLine = {
  id: number;
  viewer_user: string | null;
  viewer_name: string | null;
  viewer_role: string | null;
  kind: ViewKind;
  source: ViewSource;
  subject_ids: string[];
  record_ids: string[];
  items: number;
  detail: string | null;
  viewed_at: string;
};

export const KIND_LABEL: Record<ViewKind, string> = { reviewer_names: 'Reviewer names', customer_contacts: 'Customer contacts' };

export const roleLabel = (role: string | null) => ({ admin: 'Admin', hr: 'HR', employee: 'Employee' })[role ?? ''] ?? '';

/** "Asha", "Asha and Bina", "Asha, Bina and Chandra", "Asha, Bina, Chandra and 2 more". */
export function namesText(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What was shown, in words: "3 names · feedback about Asha and Bina", "Guest history · Ram Sharma", "2 customer forms · Asha",
 * "120 bookings · november.csv". `nameOf` gives an employee's name ("Removed person" when they are gone). */
export function viewDetail(line: ViewLine, nameOf: (id: string) => string): string {
  const who = namesText(line.subject_ids.map(nameOf));
  switch (line.source) {
    case 'colleague_feedback':
      return [plural(line.items, 'name', 'names'), who ? `feedback about ${who}` : ''].filter(Boolean).join(' · ');
    case 'guest_history':
      return `Guest history · ${line.detail ?? 'a guest'}`;
    case 'feedback_forms':
      return [plural(line.items, 'customer form', 'customer forms'), who].filter(Boolean).join(' · ');
    case 'bookings_import':
      return [plural(line.items, 'booking', 'bookings'), line.detail ?? 'an imported file'].join(' · ');
    default:
      return '';
  }
}

/** The start of the day `start` and the start of the day after `end`, in Nepal time, for reading a month of lines. */
export function nepalDayBounds(start: string, end: string): { from: string; to: string } {
  const next = new Date(`${end}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { from: `${start}T00:00:00+05:45`, to: `${next.toISOString().slice(0, 10)}T00:00:00+05:45` };
}
