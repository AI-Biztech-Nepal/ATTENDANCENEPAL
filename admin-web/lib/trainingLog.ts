// Training hours (KPI data; each company names the page): what a typed training must look like. The database refuses the
// same things (TRAINING_MIGRATION).

export const TRAINING_MIGRATION = '20261201120000_kpi_training.sql';
export const TRAINING_COLUMNS = 'id, branch_id, training_date, hours, employee_ids, entered_by_name, created_at';
export const MAX_ATTENDEES = 1000;

export type TrainingRow = {
  id: string;
  branch_id: string | null;
  training_date: string;
  hours: number | string;
  /** Who attended; someone since removed is still listed. */
  employee_ids: string[];
  entered_by_name: string | null;
  created_at: string;
};

export type TrainingDraft = { date: string; branch: string; hours: string; people: string[] };
export type TrainingProblem = { field: keyof TrainingDraft; message: string };

export const emptyTraining = (date: string): TrainingDraft => ({ date, branch: '', hours: '', people: [] });

/** The hours typed ("3" or "1.5"), up to two decimals; null when it is not such a number. */
export const readHours = (text: string) => (/^[0-9]{1,3}(\.[0-9]{1,2})?$/.test(text.trim()) ? Number(text.trim()) : null);

/** The first thing wrong with a typed training, or null. */
export function trainingProblem(d: TrainingDraft, today: string, needsBranch: boolean): TrainingProblem | null {
  const bad = (field: keyof TrainingDraft, message: string) => ({ field, message });
  const hours = readHours(d.hours);
  if (!d.date) return bad('date', 'Pick the date.');
  if (d.date > today) return bad('date', 'That date is in the future.');
  if (!d.hours.trim()) return bad('hours', 'Type the hours.');
  if (hours == null) return bad('hours', 'Numbers only, such as 3 or 1.5.');
  if (hours <= 0) return bad('hours', 'Hours must be more than zero.');
  if (hours > 24) return bad('hours', 'One day has 24 hours at most.');
  if (needsBranch && !d.branch) return bad('branch', 'Pick the branch.');
  if (!d.people.length) return bad('people', 'Tick who attended.');
  if (d.people.length > MAX_ATTENDEES) return bad('people', `Too many (${MAX_ATTENDEES} people at most).`);
  return null;
}

export const trainingRow = (d: TrainingDraft) => ({
  training_date: d.date,
  branch_id: d.branch || null,
  hours: readHours(d.hours),
  employee_ids: d.people,
});

export const trainingDraft = (r: TrainingRow): TrainingDraft => ({ date: r.training_date, branch: r.branch_id ?? '', hours: String(Number(r.hours)), people: r.employee_ids });

/** Whether a saved row is the training just typed: the same day, branch, hours and people, in any order. */
export const sameTraining = (r: TrainingRow, d: TrainingDraft) =>
  r.training_date === d.date &&
  (r.branch_id ?? '') === d.branch &&
  Number(r.hours) === readHours(d.hours) &&
  r.employee_ids.length === d.people.length &&
  d.people.every(p => r.employee_ids.includes(p));

export const hoursText = (hours: number | string) => `${Number(hours)} ${Number(hours) === 1 ? 'hour' : 'hours'}`;
export const peopleText = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;
