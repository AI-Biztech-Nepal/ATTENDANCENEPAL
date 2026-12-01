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

/** Where it was seen: the part of the app the database wrote the line from. */
export const SOURCE_LABEL: Record<ViewSource, string> = {
  colleague_feedback: 'Colleague reviews',
  guest_history: 'Guest history',
  feedback_forms: 'Customer feedback forms',
  bookings_import: 'Imported bookings',
};

/** What was shown, as a sentence: "Saw who gave 3 reviews about Maya Rai", "Saw who gave 51 reviews about 25 people: Asha, Bina,
 * Chandra and 22 more", "Opened Ram Sharma's guest history, with the phone and email", "Saw the phone or email on 2 customer forms
 * of Asha", "Saw 120 guest phone numbers in november.csv". `nameOf` gives an employee's name ("Removed person" when they are gone). */
export function viewDetail(line: ViewLine, nameOf: (id: string) => string): string {
  const people = line.subject_ids.length;
  const who = namesText(line.subject_ids.map(nameOf));
  switch (line.source) {
    case 'colleague_feedback':
      return `Saw who gave ${plural(line.items, 'review', 'reviews')}${people === 1 ? ` about ${who}` : people > 1 ? ` about ${people} people: ${who}` : ''}`;
    case 'guest_history':
      return `Opened ${line.detail ? `${line.detail}'s guest history` : 'a guest history'}, with the phone and email`;
    case 'feedback_forms':
      return `Saw the phone or email on ${plural(line.items, 'customer form', 'customer forms')}${who ? ` of ${who}` : ''}`;
    case 'bookings_import':
      return `Saw ${plural(line.items, 'guest phone number', 'guest phone numbers')} in ${line.detail ?? 'an imported file'}`;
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
