export type ViewMode = 'week' | 'biweek' | 'month' | 'year';

export type SchedulePattern = '5x2' | '6x1' | '4x3' | '12x36' | 'custom';

export interface ScaleModelConfig {
  id: Exclude<SchedulePattern, 'custom'>;
  label: string;
  workDaysPerWeek: number;
  offDaysPerWeek: number;
  weeklyHours: number;
  monthlyHours: number;
}

export type WorkloadPeriod = 'week' | 'month';

export interface ShiftType {
  id: string;
  code: string;
  name: string;
  startTime: string; // HH:MM or '' for non-working shifts
  endTime: string;   // HH:MM or '' for non-working shifts
  breakMinutes: number;
  countsAsWork: boolean;
  isNightShift: boolean;
  color: string;
}

export interface Department {
  id: string;
  name: string;
  color: string;
  minDailyCoverage: number;
}

export interface Employee {
  id: string;
  name: string;
  role: string;
  departmentId: string;
  /** Default/preferred shift assigned during auto-scheduling (e.g. Manhã or Tarde) */
  preferredShiftId: string;
  /** All work shifts this employee is allowed to work (e.g. ['shift_m', 'shift_t'] for flexible Manhã/Tarde staff) */
  allowedShiftIds: string[];
  /** Predetermined workload target in hours (per week or per month based on targetPeriod) */
  weeklyTargetHours: number;
  targetPeriod: WorkloadPeriod;
  /** Legacy single-link id (kept synced with linkedEmployeeIds[0] for compatibility) */
  linkedToEmployeeId: string;
  /** List of trusted companions: this employee can ONLY work if at least ONE of these colleagues is on the same shift */
  linkedEmployeeIds: string[];
  /** On Sundays (when 3+ staff work together), allow pairing with any working colleague instead of only linkedEmployeeIds */
  flexibleSundayLink: boolean;
  /** If set, whenever THIS employee is on a day off, the chosen employee automatically covers their shift */
  coveredByEmployeeId: string;
  /** Automatically blocks scheduling more work shifts once predetermined workload is exceeded */
  blockOnLimit: boolean;
  /** Optional per-employee allowance for < minRestHours between consecutive shifts when needed */
  allowLessThanMinRest: boolean;
  /** Preferred weekdays off (0=Dom, 1=Seg, ..., 6=Sáb). Empty = automatic team staggering */
  preferredOffWeekdays: number[];
  /** Prefer placing this employee's days off consecutively (e.g. Sunday + Monday or 2 adjacent weekdays) */
  preferConsecutiveOffDays: boolean;
  defaultPattern: SchedulePattern;
  color: string;
  active: boolean;
  notes: string;
}

export interface ShiftAssignment {
  shiftId: string;
  customStartTime?: string;
  customEndTime?: string;
  customBreakMinutes?: number;
  extraMinutes?: number;
  note?: string;
}

/** Key format: `${employeeId}__${YYYY-MM-DD}` */
export type ScheduleMap = Record<string, ShiftAssignment>;

export interface Holiday {
  date: string; // YYYY-MM-DD
  name: string;
}

export interface AppSettings {
  companyName: string;
  unitName: string;
  businessHoursWeekday: string; // e.g. '06:00 – 19:30'
  businessHoursSunday: string;  // e.g. '06:00 – 12:00'
  morningShiftId: string;       // e.g. 'shift_m'
  afternoonShiftId: string;     // e.g. 'shift_t'
  sundayShiftId: string;        // Default shift used on Sundays (e.g. 'shift_dom' 06:00–12:00)
  minMorningStaff: number;      // Minimum staff on Morning team Mon–Sat (never 0)
  minAfternoonStaff: number;    // Minimum staff on Afternoon team Mon–Sat (never 0)
  minWeekdayStaff: number;      // Overall minimum Mon–Sat
  minSundayStaff: number;       // Minimum staff on Sundays (e.g. 3)
  defaultView: ViewMode;
  weekStartsOn: 0 | 1; // 0 = Domingo, 1 = Segunda
  minRestHours: number;
  maxConsecutiveDays: number;
  overtimeAlertHours: number;
  autoBlockOnLimit: boolean;
  minSundaysOffPerMonth: number;
  noConsecutiveSundays: boolean;
  showShiftHoursInCell: boolean;
  showWeekendsHighlight: boolean;
  scaleModels: Record<Exclude<SchedulePattern, 'custom'>, ScaleModelConfig>;
}

export interface AppData {
  version: number;
  settings: AppSettings;
  departments: Department[];
  shiftTypes: ShiftType[];
  employees: Employee[];
  assignments: ScheduleMap;
  holidays: Holiday[];
}

export interface CompanyWorkspace {
  id: string;
  accentColor: string;
  createdAt: string;
  updatedAt: string;
  data: AppData;
}

export interface MultiCompanyStore {
  version: number;
  companies: CompanyWorkspace[];
}

export type DiagnosticCategory =
  | 'coverage'
  | 'sunday'
  | 'rest_streak'
  | 'links'
  | 'workload'
  | 'config';

export interface ScheduleDiagnostic {
  category: DiagnosticCategory;
  severity?: 'danger' | 'warning';
  subject?: string;
  problem: string;
  solution: string;
}

export interface EmployeeAlert {
  type: 'interjornada' | 'consecutive' | 'overtime' | 'underload' | 'consecutive_sundays' | 'sundays_off' | 'link_alone';
  severity: 'warning' | 'danger';
  message: string;
  solution: string;
  date?: string;
}

export interface CoverageAlert {
  date: string;
  isSunday: boolean;
  shiftLabel?: string;
  workingCount: number;
  requiredCount: number;
  severity: 'warning' | 'danger';
  message: string;
  solution: string;
}

export interface EmployeePeriodStats {
  workedMinutes: number;
  targetMinutes: number;
  balanceMinutes: number;
  workedDays: number;
  offDays: number;
  nightShifts: number;
  sundaysWorked: number;
  sundaysOff: number;
  holidaysWorked: number;
  maxConsecutiveStreak: number;
  isAtOrOverLimit: boolean;
  alerts: EmployeeAlert[];
}
