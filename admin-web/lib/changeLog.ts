// The audit log (20261201230000_audit_log.sql): every record added, changed or removed, with who did it and the old and new
// values, and every sign-in (20261201240000_audit_sign_ins.sql). Written by the database; read by the admin on the Audit log
// page. This file turns a line into words. Plain code with no network, so it can be tested on its own. (lib/auditLog.ts is
// something else: the KPI audit checklists.)

import { formatAdDate, formatDateTime, type CalendarSystem } from './calendar';
import { namesText, roleLabel } from './privateViewLog';

export const AUDIT_MIGRATION = '20261201230000_audit_log.sql';
export const AUDIT_COLUMNS = 'id, at, actor_name, actor_role, actor_kind, action, table_name, record_id, employee_id, employee_name, label, record_date, changes';

export type ChangeAction = 'insert' | 'update' | 'delete' | 'sign_in';
export type Change = { from?: unknown; to?: unknown };
export type ChangeLine = {
  id: number;
  at: string;
  actor_name: string | null;
  actor_role: string | null;
  actor_kind: 'person' | 'device' | 'system' | 'hidden';
  action: ChangeAction;
  table_name: string;
  record_id: string | null;
  employee_id: string | null;
  employee_name: string | null;
  label: string | null;
  record_date: string | null;
  changes: Record<string, Change>;
};

export const ACTION_LABEL: Record<ChangeAction, string> = { insert: 'Added', update: 'Changed', delete: 'Removed', sign_in: 'Signed in' };

export const AREA_LABEL = {
  people: 'Employees',
  logins: 'Logins and roles',
  attendance: 'Attendance and leave',
  shifts: 'Shifts and holidays',
  tasks: 'Tasks',
  feedback: 'Feedback and reviews',
  kpis: 'KPIs',
  company: 'Company setup',
} as const;
export type Area = keyof typeof AREA_LABEL;

/** Each logged table: where it belongs, and what one of its records is called in a sentence. */
export const TABLES: Record<string, [Area, string]> = {
  employees: ['people', 'an employee'],
  employee_history: ['people', 'a work history entry'],
  employee_documents: ['people', 'a document'],
  employee_appraisals: ['people', 'an appraisal'],
  employee_awards: ['people', 'an award'],
  employee_conduct_records: ['people', 'a conduct record'],
  employee_education: ['people', 'an education entry'],
  employee_training: ['people', 'a training entry'],
  employee_work_experience: ['people', 'a work experience entry'],
  employee_separations: ['people', 'an exit record'],
  profiles: ['logins', 'a login'],
  logins: ['logins', 'a sign-in'],
  sign_ins: ['logins', 'a sign-in'],
  attendance_logs: ['attendance', 'a punch'],
  attendance_correction_requests: ['attendance', 'a correction request'],
  attendance_gps_requests: ['attendance', 'an out-of-location request'],
  attendance_removals: ['attendance', 'a removed register time'],
  payroll_summaries: ['attendance', 'a corrected attendance day'],
  leave_requests: ['attendance', 'a leave request'],
  shifts: ['shifts', 'a shift'],
  employee_daily_shifts: ['shifts', 'a roster day'],
  employee_weekly_pattern: ['shifts', 'a weekly shift day'],
  company_holidays: ['shifts', 'a holiday'],
  tasks: ['tasks', 'a task'],
  task_time_logs: ['tasks', 'a task timer'],
  task_updates: ['tasks', 'a progress update'],
  point_redemptions: ['tasks', 'a points request'],
  customer_feedback: ['feedback', 'a customer form'],
  customer_feedback_guests: ['feedback', 'the guest details'],
  colleague_feedback: ['feedback', 'a colleague review'],
  colleague_reviews: ['feedback', 'a review round answer'],
  review_rounds: ['feedback', 'a review round'],
  review_settings: ['feedback', 'the review settings'],
  review_givers: ['feedback', 'a reviewer choice'],
  feedback_roles: ['feedback', 'a feedback role'],
  kpi_months: ['kpis', 'a KPI month'],
  kpi_roles: ['kpis', 'a KPI role'],
  kpi_role_plans: ['kpis', 'the targets of a KPI role'],
  kpi_settings: ['kpis', 'the KPI settings'],
  kpi_form_setup: ['kpis', 'the KPI form setup'],
  kpi_checklists: ['kpis', 'a checklist'],
  kpi_audits: ['kpis', 'a checklist result'],
  kpi_sessions: ['kpis', 'a session entry'],
  kpi_sales: ['kpis', 'an extra sale'],
  kpi_enquiries: ['kpis', 'an enquiry'],
  kpi_turnarounds: ['kpis', 'a turnaround entry'],
  kpi_stockouts: ['kpis', 'a stock entry'],
  kpi_incidents: ['kpis', 'a safety entry'],
  kpi_complaints: ['kpis', 'a complaint'],
  kpi_revenue: ['kpis', 'a revenue entry'],
  kpi_training: ['kpis', 'a training hours entry'],
  custom_kpis: ['kpis', 'an own KPI'],
  custom_kpi_values: ['kpis', 'an own KPI value'],
  service_imports: ['kpis', 'a bookings import'],
  service_records: ['kpis', 'a booking'],
  companies: ['company', 'the company'],
  branches: ['company', 'a branch'],
  departments: ['company', 'a department'],
  branch_departments: ['company', "a branch's department"],
  devices: ['company', 'a device'],
};

export const tablesIn = (area: Area) => Object.keys(TABLES).filter(t => TABLES[t][0] === area);
export const areaOf = (table: string) => (TABLES[table] ? AREA_LABEL[TABLES[table][0]] : 'Other');

const FIELD: Record<string, string> = {
  employee_id: 'Employee',
  employee_ids: 'Employees',
  entered_by_name: 'Entered by',
  subject_id: 'About',
  seller_id: 'Sold by',
  front_desk_id: 'Front desk',
  is_device_bridge: 'Device sign-in',
  sign_in_email: 'Sign-in email',
  device_sign_in: 'Device sign-in',
  user_agent: 'Device',
  ip_address: 'IP address',
  ssf_no: 'SSF number',
  pan_no: 'PAN number',
  ssf_rate: 'SSF rate',
  ssf_employer_rate: 'SSF employer rate',
  pf_rate: 'PF rate',
  tds_rate: 'TDS rate',
  review_note: "Reviewer's reason",
  rework_note: 'Rework reason',
  rework_at: 'Sent back for rework',
  correction_reason: 'Reason',
  corrected_by_name: 'Corrected by (name)',
  reviewed_by_name: 'Reviewed by (name)',
  created_by_name: 'Added by',
  removed_by_name: 'Removed by (name)',
};

export function fieldLabel(column: string): string {
  if (FIELD[column]) return FIELD[column];
  const words = column.replace(/_id$/, '').replace(/_no$/, '_number').replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A field's name in the middle of a sentence: "salary", "SSF number". */
const inLine = (column: string) => fieldLabel(column).replace(/^([A-Z])(?![A-Z])/, c => c.toLowerCase());

/** A browser's or app's own description of itself ("user agent"), as a name: "Chrome on Windows", "the Android app". */
export function deviceName(agent: string): string {
  // React Native sends the phone's own network library, not a browser's name.
  if (/okhttp/i.test(agent)) return 'the Android app';
  if (/CFNetwork|Darwin/.test(agent)) return 'the iPhone app';
  const system = /Windows/.test(agent) ? 'Windows' : /Android/.test(agent) ? 'Android' : /iPhone|iPad|iPod/.test(agent) ? 'iPhone or iPad'
    : /Mac OS X|Macintosh/.test(agent) ? 'Mac' : /Linux/.test(agent) ? 'Linux' : '';
  // Order matters: Edge, Opera and Samsung's browser all call themselves Chrome too, and Chrome calls itself Safari.
  const browser = /Electron/.test(agent) ? 'the desktop app' : /Edg(A|iOS)?\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera'
    : /SamsungBrowser/.test(agent) ? 'Samsung Internet' : /Firefox|FxiOS/.test(agent) ? 'Firefox' : /Chrome|CriOS/.test(agent) ? 'Chrome'
    : /Safari/.test(agent) ? 'Safari' : '';
  if (browser) return system ? `${browser} on ${system}` : browser;
  if (/^(node|undici|deno)\b/i.test(agent)) return 'a server program';
  return agent.slice(0, 60);
}

/** What the words need besides the line: names for the ids in it, and the calendar the app is showing. */
export type Words = { names: Map<string, string>; system: CalendarSystem };

// Columns holding one of a few fixed words, shown tidied up.
const WORDS = new Set(['status', 'role', 'relation', 'leave_type', 'separation_type', 'employment_type', 'employment_status', 'method', 'source', 'period_type', 'exit_interview_status', 'clearance_status', 'settlement_status']);

/** One old or new value as a person would read it. */
export function valueText(table: string, column: string, value: unknown, words: Words): string {
  if (value === null || value === undefined || value === '') return '–';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) {
    if (!value.length) return '–';
    return value.map(v => (v !== null && typeof v === 'object' ? JSON.stringify(v) : valueText(table, column, v, words))).join(', ');
  }
  if (typeof value === 'object') return JSON.stringify(value);
  const text = String(value);
  if (table === 'sign_ins' && column === 'method') return text === 'password' ? 'Password' : 'Emailed link or code';
  if (column === 'method' && text === 'register') return 'Paper register';
  if (column === 'user_agent') return deviceName(text);
  if (text === '(hidden)') return 'Hidden';
  if (text === '(changed)') return 'Changed';
  if (text === '(removed)') return 'Removed';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) return words.names.get(text) ?? 'No longer there';
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return formatAdDate(text, words.system);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return formatDateTime(text, words.system);
  if (/^\d{2}:\d{2}:\d{2}$/.test(text)) return text.slice(0, 5);
  if (WORDS.has(column)) {
    // Tasks call an approved task Completed everywhere in the app.
    if (table === 'tasks' && text === 'approved') return 'Completed';
    if (table === 'tasks' && text === 'rejected') return 'Not done';
    if (text === 'hr') return 'HR';
    const plain = text.replace(/_/g, ' ');
    return plain.charAt(0).toUpperCase() + plain.slice(1);
  }
  return text;
}

/** What changed, for the end of a sentence: old and new for one or two short values, otherwise just the field names. */
function whatChanged(line: ChangeLine, words: Words): string {
  // A name kept beside a login (reviewed_by_name beside reviewed_by) says nothing more in a sentence.
  const columns = Object.keys(line.changes).filter(c => !(c.endsWith('_by_name') && c.replace(/_name$/, '') in line.changes));
  if (columns.length <= 2) {
    const told = columns.map(c => {
      const { from, to } = line.changes[c];
      const unsaid = [from, to].some(v => v === '(hidden)' || v === '(changed)' || (v !== null && typeof v === 'object'));
      const a = valueText(line.table_name, c, from, words);
      const b = valueText(line.table_name, c, to, words);
      if (unsaid || a.length > 40 || b.length > 40) return inLine(c);
      if (a === '–') return `${inLine(c)} set to ${b}`;
      if (b === '–') return `${inLine(c)} cleared (was ${a})`;
      return `${inLine(c)} from ${a} to ${b}`;
    });
    return told.join(', ');
  }
  return namesText(columns.map(inLine));
}

/** A day corrected or removed by hand, or a typed time removed: what was done, to whom, and why. Empty for any other line. */
function attendanceSentence(line: ChangeLine, words: Words): string {
  const who = line.employee_name ? ` for ${line.employee_name}` : '';
  const on = line.record_date ? ` (${formatAdDate(line.record_date, words.system)})` : '';
  const because = (column: string) => (line.changes[column]?.to ? `: ${String(line.changes[column].to)}` : '');
  if (line.table_name === 'attendance_removals' && line.action === 'insert') return `Removed a typed time${who}${on}${because('reason')}`;
  if (line.table_name !== 'payroll_summaries' || line.action === 'delete') return '';
  // A removed day is saved with no times: a new line has neither, a changed one has them going to nothing.
  const times = ['check_in', 'check_out'].filter(c => c in line.changes);
  const removed = line.action === 'insert'
    ? !times.length && line.changes.manually_corrected?.to === true
    : times.length > 0 && times.every(c => line.changes[c].to === null);
  if (removed) return `Removed attendance${who}${on}${because('correction_reason')}`;
  return because('correction_reason') ? `Corrected attendance${who}${on}${because('correction_reason')}` : '';
}

/** The line as a sentence: "Added employee Maya Rai", "Changed Maya Rai's details: salary from 20000 to 25000",
 * "Changed a leave request for Maya Rai (1 Dec 2026): status from Pending to Approved",
 * "Signed in with a password using Chrome on Windows" (who it was is beside the sentence). */
export function changeSentence(line: ChangeLine, words: Words): string {
  if (line.action === 'sign_in') {
    const how = line.changes.method?.to;
    const agent = line.changes.user_agent?.to;
    const by = how === 'password' ? ' with a password' : how ? ' with an emailed link or code' : '';
    return `Signed in${by}${agent ? ` using ${deviceName(String(agent))}` : ''}`;
  }
  const verb = ACTION_LABEL[line.action];
  const name = line.employee_name;
  const handled = attendanceSentence(line, words);
  if (handled) return handled;
  const tail = line.action === 'update' ? `: ${whatChanged(line, words)}` : '';
  if (line.table_name === 'employees') {
    const who = name ?? 'an employee';
    return line.action === 'update' ? `Changed ${name ? `${name}'s` : "an employee's"} details${tail}` : `${verb} employee ${who}`;
  }
  const noun = line.table_name === 'logins' && 'device_sign_in' in line.changes ? 'a device sign-in' : (TABLES[line.table_name]?.[1] ?? `a record in ${line.table_name}`);
  const label = line.label && line.label !== name ? ` “${line.label}”` : '';
  const date = line.record_date ? ` (${formatAdDate(line.record_date, words.system)})` : '';
  return `${verb} ${noun}${label}${name ? ` for ${name}` : ''}${date}${tail}`;
}

export function actorName(line: ChangeLine): string {
  if (line.actor_kind === 'hidden') return 'A colleague';
  if (line.actor_kind === 'system') return 'System';
  if (line.actor_kind === 'device') return line.actor_name ?? 'Device sync';
  return line.actor_name ?? 'No name on file';
}

export function actorNote(line: ChangeLine): string {
  if (line.actor_kind === 'hidden') return 'Name kept private';
  if (line.actor_kind === 'device') return 'Device sync';
  return line.actor_kind === 'person' ? roleLabel(line.actor_role) : '';
}

/** The search box as a PostgREST "or": the text anywhere in who did it, whose record it is, or what the record is called. */
export function searchFilter(search: string): string {
  const text = search.replace(/["\\*]/g, ' ').trim();
  return text ? ['actor_name', 'employee_name', 'label'].map(c => `${c}.ilike."*${text}*"`).join(',') : '';
}

/** The lines after this one, newest first, as a PostgREST "or". */
export const olderThan = (last: ChangeLine) => `at.lt."${last.at}",and(at.eq."${last.at}",id.lt.${last.id})`;
