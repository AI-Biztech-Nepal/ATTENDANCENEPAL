export type Branch = {
  id: string;
  name: string;
  branch_code: string;
  latitude: number | null;
  longitude: number | null;
  radius_meters: number;
};

/** employees.gender — nullable; a null/unset gender gets company-wide ('all')
 * holidays only, never a gender-scoped one. */
export type Gender = 'male' | 'female';

/** company_holidays.applies_to — 'all' is the default and every holiday's
 * behaviour before gender scoping existed. */
export type HolidayScope = 'all' | 'male' | 'female';

export type Department = {
  id: string;
  name: string;
  created_at: string;
};

export type BranchDepartment = {
  branch_id: string;
  department_id: string;
};

export type Employee = {
  id: string;
  employee_code: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  department: string | null;
  designation: string | null;
  branch_id: string | null;
  fingerprint_id: string | null;
  username: string | null;
  profile_photo_url: string | null;
  gender: Gender | null;
  status: 'active' | 'inactive';
  date_of_joining: string | null;
  resigned_at: string | null;
  salary: number | null;
  allowance: number | null;
  emergency_contact_name: string | null;
  emergency_contact_relationship: string | null;
  emergency_contact_phone: string | null;
  skills: string[];
  pan_no: string | null;
  ssf_no: string | null;
  attendance_exempt: boolean;
  /** Manages the outlet (branch) they are on (20261206200000_outlet_manager.sql). Optional: the column may not exist yet. */
  is_outlet_manager?: boolean;
  /** Front desk, attendant supervisor or finance (20261206210000_staff_roles.sql). Optional: the column may not exist yet. */
  staff_role?: 'front_desk' | 'attendant_supervisor' | 'finance' | null;
  /** The company this employee belongs to — names the top folder of their stored documents. */
  company_id?: string | null;
  /** Paid-leave days this employee gets each fiscal year, set on the Leave
   * page. Null = none (there is no company-wide default).
   * Optional: the column comes from 20260911110000 and may not exist yet. */
  annual_leave_days?: number | null;
  created_at: string;

  // HR profile columns (20261101120000_employee_hr_profile.sql). Optional:
  // rows loaded before that migration has been run don't carry them.
  employment_type?: 'permanent' | 'contract' | 'part_time' | null;
  /** HR label layered on `status` — read it through effectiveStatus(). */
  employment_status?: 'active' | 'probation' | 'suspended' | 'terminated' | 'resigned';
  contract_start?: string | null;
  contract_end?: string | null;
  reporting_to?: string | null;
  official_phone?: string | null;
  personal_email?: string | null;
  date_of_birth?: string | null;
  nationality?: string | null;
  marital_status?: 'single' | 'married' | 'other' | null;
  blood_group?: string | null;
  citizenship_no?: string | null;
  citizenship_issued_district?: string | null;
  citizenship_issue_date?: string | null;
  permanent_province?: string | null;
  permanent_district?: string | null;
  permanent_municipality?: string | null;
  permanent_ward?: string | null;
  permanent_tole?: string | null;
  temporary_province?: string | null;
  temporary_district?: string | null;
  temporary_municipality?: string | null;
  temporary_ward?: string | null;
  temporary_tole?: string | null;
  father_name?: string | null;
  mother_name?: string | null;
  grandfather_name?: string | null;
  spouse_name?: string | null;
  emergency_contact_address?: string | null;
};

export type EmployeeEducation = {
  id: string;
  employee_id: string;
  degree: string;
  institution: string | null;
  /** Awarding board / university. Optional until the HR profile migration is run. */
  board_university?: string | null;
  year: number | null;
  /** Whether `year` is Bikram Sambat or AD. */
  year_calendar?: 'AD' | 'BS';
};

export type EmployeeTraining = {
  id: string;
  employee_id: string;
  title: string;
  provider: string | null;
  start_date: string | null;
  end_date: string | null;
};

export type EmployeeWorkExperience = {
  id: string;
  employee_id: string;
  employer: string;
  role: string | null;
  description: string | null;
  start_date: string | null;
  end_date: string | null;
};

export type Profile = {
  id: string;
  employee_id: string | null;
  role: 'admin' | 'hr' | 'employee';
  full_name: string | null;
  company_name: string | null;
  pan_no: string | null;
  location: string | null;
  photo_url: string | null;
};

export type Device = {
  id: string;
  name: string;
  branch_id: string | null;
  ip_address: string;
  port: number;
  serial_number: string | null;
  status: 'online' | 'offline';
  last_sync: string | null;
};

export type DeviceSyncEvent = {
  id: string;
  device_id: string;
  sync_type: 'users' | 'logs';
  status: 'pending' | 'running' | 'success' | 'failed' | 'cancelled';
  requested_at: string;
  completed_at: string | null;
  summary: string | null;
  error: string | null;
};

export type Shift = {
  id: string;
  name: string;
  type: 'fixed' | 'flexible' | 'rotational';
  start_time: string;
  end_time: string;
  grace_minutes: number;
  department: string | null;
  employee_id: string | null;
};

export type AttendanceLog = {
  id: string;
  employee_id: string;
  device_id: string | null;
  punch_time: string;
  punch_type: '0' | '1' | '2' | '3';
  /** 'register': typed from the paper register by Admin or HR. */
  method: 'zkteco' | 'gps' | 'qr' | 'selfie' | 'register';
  verification_mode: string | null;
};

/** Column list for `.from('attendance_logs').select(...)` — exactly the
 * AttendanceLog fields. The table also has lat/lng/accuracy_m/qr_token_id/
 * selfie_url/match_score/created_at, which nothing reads; `select('*')` pulled
 * those on every punch row (a big chunk of egress on the payroll/report pages). */
export const ATTENDANCE_LOG_COLUMNS = 'id, employee_id, device_id, punch_time, punch_type, method, verification_mode';

export type LeaveType = 'sick' | 'casual' | 'annual' | 'unpaid';

export type LeaveRequest = {
  id: string;
  employee_id: string;
  leave_type: LeaveType;
  start_date: string;
  end_date: string;
  reason: string | null;
  status: 'pending' | 'approved' | 'rejected';
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
};

export type CorrectionRequest = {
  id: string;
  employee_id: string;
  work_date: string;
  requested_check_in: string | null;
  requested_check_out: string | null;
  reason: string | null;
  status: 'pending' | 'approved' | 'rejected';
  reviewed_by: string | null;
  reviewed_at: string | null;
  /** Who added and reviewed it, and the reviewer's reason: written by the database (20261201280000). */
  created_by_name?: string | null;
  reviewed_by_name?: string | null;
  review_note?: string | null;
  created_at: string;
  lat: number | null;
  lng: number | null;
  /** Which device the requester says the correction should be attributed
   * to — optional, set from the Attendance Report's correction dialog. */
  device_id: string | null;
};

/** From my_attendance_zone(): a row only when this person's branch has a saved
 * location, so a punch inside radius_m is approved automatically. distance_m is
 * null until a location is sent. blocks_outside: a punch outside is refused,
 * otherwise it waits for Admin/HR. */
export type AttendanceZone = {
  branch_name: string;
  radius_m: number;
  distance_m: number | null;
  inside: boolean;
  blocks_outside: boolean;
};

export type AttendanceGpsRequest = {
  id: string;
  employee_id: string;
  punch_type: '0' | '1' | '2' | '3';
  punch_time: string;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  status: 'pending' | 'approved' | 'rejected';
  reviewed_by: string | null;
  reviewed_at: string | null;
  reviewed_by_name?: string | null;
  review_note?: string | null;
  created_at: string;
};

/** One customer feedback form, typed in from the paper the customer filled in. The rating and the recommend
 * number can each be empty (a skipped question); a form with neither and no comment is never saved. */
export type CustomerFeedback = {
  id: string;
  employee_id: string;
  company_id?: string | null;
  /** The date written on the form (not the day it was typed in). */
  given_on: string;
  reference: string | null;
  /** Service rating, 1 to 5. */
  rating: number | null;
  /** Would recommend, 0 to 10. */
  recommend: number | null;
  comment: string | null;
  /** Who the guest is, kept apart from the form where only admin and HR can read it. Added to the row after it is read. */
  guest?: { guest_name: string | null; guest_phone: string | null; guest_email: string | null } | null;
  created_at: string;
};

export type TaskStatus = 'pending' | 'in_progress' | 'submitted' | 'approved' | 'rejected';
export type TaskSource = 'assigned' | 'self';

export type Task = {
  id: string;
  title: string;
  description: string | null;
  assigned_to: string;
  assigned_by: string | null;
  status: TaskStatus;
  source: TaskSource;
  /** The slot the task is scheduled for on `due_date` ("09:00:00"), or null when it has none yet. */
  start_time: string | null;
  end_time: string | null;
  due_date: string | null;
  work_notes: string | null;
  review_note: string | null;
  /** Set when a manager sent the finished task back to be done again: why, and when (20261203160000_task_reminders.sql). */
  rework_note?: string | null;
  rework_at?: string | null;
  /** Staff submit this and a supervisor verifies it, so it does not finish by the clock (20261206180000_task_signoff.sql). */
  needs_signoff?: boolean;
  submitted_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
};

export type TaskTimeLog = {
  id: string;
  task_id: string;
  employee_id: string;
  started_at: string;
  ended_at: string | null;
  created_at: string;
};

/** A progress note the task's assignee wrote on it. */
export type TaskUpdate = {
  id: string;
  task_id: string;
  employee_id: string;
  note: string;
  created_at: string;
};

export type CompanyHoliday = {
  id: string;
  company_id: string;
  holiday_date: string;
  name: string;
  applies_to: HolidayScope;
  created_by: string | null;
  created_at: string;
};

export type PayrollSummary = {
  id: string;
  employee_id: string;
  work_date: string;
  shift_name: string | null;
  check_in: string | null;
  check_out: string | null;
  total_hours: number;
  is_late: boolean;
  late_minutes: number;
  is_early_departure: boolean;
  early_departure_minutes: number;
  overtime_hours: number;
  manually_corrected: boolean;
  overtime_approved: boolean;
  /** Which device a manually-corrected day is attributed to — set only via
   * the Attendance Report's correction dialog (see AttendanceReportTable's
   * device picker); null for every ordinary, punch-derived day, where the
   * Device column is read live off attendance_logs instead. */
  device_id: string | null;
  computed_at: string;
};

/** Column list for `.from('payroll_summaries').select(...)` — exactly the
 * PayrollSummary fields, so `select(PAYROLL_SUMMARY_COLUMNS)` is identical to
 * `select('*')` for the code but future-proof against wide columns. */
export const PAYROLL_SUMMARY_COLUMNS =
  'id, employee_id, work_date, shift_name, check_in, check_out, total_hours, is_late, late_minutes, is_early_departure, early_departure_minutes, overtime_hours, manually_corrected, overtime_approved, device_id, computed_at';
