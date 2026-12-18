import type {
  AppData,
  CompanyWorkspace,
  Employee,
  MultiCompanyStore,
  ScaleModelConfig,
  ScheduleMap,
  SchedulePattern,
} from '../types/schedule';
import { addDays, makeAssignmentKey, resolveStandardShiftIds, startOfWeek, toDateKey } from './time';

const STORAGE_KEY = 'escalapro_data_v1';
const WORKSPACES_STORAGE_KEY = 'escalapro_workspaces_v2';

export const COMPANY_ACCENT_COLORS = [
  '#9b1c2c',
  '#c47582',
  '#4a76a6',
  '#c07645',
  '#4a856b',
  '#8d5377',
];

export function createDefaultScaleModels(): Record<Exclude<SchedulePattern, 'custom'>, ScaleModelConfig> {
  return {
    '6x1': {
      id: '6x1',
      label: '6x1 (6 trab. / 1 folga)',
      workDaysPerWeek: 6,
      offDaysPerWeek: 1,
      weeklyHours: 44,
      monthlyHours: 220,
    },
    '5x2': {
      id: '5x2',
      label: '5x2 (5 trab. / 2 folgas)',
      workDaysPerWeek: 5,
      offDaysPerWeek: 2,
      weeklyHours: 40,
      monthlyHours: 200,
    },
    '4x3': {
      id: '4x3',
      label: '4x3 (4 trab. / 3 folgas)',
      workDaysPerWeek: 4,
      offDaysPerWeek: 3,
      weeklyHours: 36,
      monthlyHours: 180,
    },
    '12x36': {
      id: '12x36',
      label: '12x36 (Alternado)',
      workDaysPerWeek: 3.5,
      offDaysPerWeek: 3.5,
      weeklyHours: 36,
      monthlyHours: 180,
    },
  };
}

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function createDefaultData(): AppData {
  const today = new Date();
  const weekStart = startOfWeek(today, 1);

  const departments = [
    { id: 'dept_padaria', name: 'Padaria', color: '#9b1c2c', minDailyCoverage: 2 },
  ];

  const shiftTypes = [
    {
      id: 'shift_m',
      code: 'M',
      name: 'Manhã',
      startTime: '06:00',
      endTime: '13:30',
      breakMinutes: 30,
      countsAsWork: true,
      isNightShift: false,
      color: '#9b1c2c',
    },
    {
      id: 'shift_t',
      code: 'T',
      name: 'Tarde',
      startTime: '12:00',
      endTime: '19:30',
      breakMinutes: 30,
      countsAsWork: true,
      isNightShift: false,
      color: '#c07645',
    },
    {
      id: 'shift_dom',
      code: 'DOM',
      name: 'Domingo',
      startTime: '06:00',
      endTime: '12:00',
      breakMinutes: 0,
      countsAsWork: true,
      isNightShift: false,
      color: '#4a76a6',
    },
    {
      id: 'shift_int',
      code: 'INT',
      name: 'Intermediário',
      startTime: '08:00',
      endTime: '16:00',
      breakMinutes: 60,
      countsAsWork: true,
      isNightShift: false,
      color: '#8d5377',
    },
    {
      id: 'shift_f',
      code: 'F',
      name: 'Folga',
      startTime: '',
      endTime: '',
      breakMinutes: 0,
      countsAsWork: false,
      isNightShift: false,
      color: '#74545a',
    },
    {
      id: 'shift_fe',
      code: 'FÉR',
      name: 'Férias',
      startTime: '',
      endTime: '',
      breakMinutes: 0,
      countsAsWork: false,
      isNightShift: false,
      color: '#4a856b',
    },
    {
      id: 'shift_at',
      code: 'AT',
      name: 'Atestado',
      startTime: '',
      endTime: '',
      breakMinutes: 0,
      countsAsWork: false,
      isNightShift: false,
      color: '#b3202e',
    },
  ];

  // 6 employees so bakery covers 06:00-19:30 Mon-Sat AND 3 staff every Sunday with >=2 Sundays off & no consecutive Sundays
  const employees: Employee[] = [
    {
      id: 'emp_1',
      name: 'Márcia',
      role: 'Manhã',
      departmentId: 'dept_padaria',
      preferredShiftId: 'shift_m',
      allowedShiftIds: ['shift_m'],
      weeklyTargetHours: 44,
      targetPeriod: 'week',
      linkedToEmployeeId: '',
      linkedEmployeeIds: [],
      flexibleSundayLink: false,
      coveredByEmployeeId: '',
      blockOnLimit: true,
      allowLessThanMinRest: false,
      preferredOffWeekdays: [],
      preferConsecutiveOffDays: false,
      defaultPattern: '6x1',
      color: '#9b1c2c',
      active: true,
      notes: '',
    },
    {
      id: 'emp_2',
      name: 'Jussara',
      role: 'Manhã',
      departmentId: 'dept_padaria',
      preferredShiftId: 'shift_m',
      allowedShiftIds: ['shift_m'],
      weeklyTargetHours: 44,
      targetPeriod: 'week',
      linkedToEmployeeId: '',
      linkedEmployeeIds: [],
      flexibleSundayLink: false,
      coveredByEmployeeId: '',
      blockOnLimit: true,
      allowLessThanMinRest: false,
      preferredOffWeekdays: [],
      preferConsecutiveOffDays: false,
      defaultPattern: '6x1',
      color: '#4a76a6',
      active: true,
      notes: '',
    },
    {
      id: 'emp_3',
      name: 'Carla',
      role: 'Manhã',
      departmentId: 'dept_padaria',
      preferredShiftId: 'shift_m',
      allowedShiftIds: ['shift_m'],
      weeklyTargetHours: 44,
      targetPeriod: 'week',
      linkedToEmployeeId: '',
      linkedEmployeeIds: [],
      flexibleSundayLink: false,
      coveredByEmployeeId: '',
      blockOnLimit: true,
      allowLessThanMinRest: false,
      preferredOffWeekdays: [],
      preferConsecutiveOffDays: false,
      defaultPattern: '6x1',
      color: '#4a856b',
      active: true,
      notes: '',
    },
    {
      id: 'emp_4',
      name: 'Júlia',
      role: 'Tarde',
      departmentId: 'dept_padaria',
      preferredShiftId: 'shift_t',
      allowedShiftIds: ['shift_t'],
      weeklyTargetHours: 44,
      targetPeriod: 'week',
      linkedToEmployeeId: '',
      linkedEmployeeIds: [],
      flexibleSundayLink: false,
      coveredByEmployeeId: '',
      blockOnLimit: true,
      allowLessThanMinRest: false,
      preferredOffWeekdays: [],
      preferConsecutiveOffDays: false,
      defaultPattern: '6x1',
      color: '#c07645',
      active: true,
      notes: '',
    },
    {
      id: 'emp_5',
      name: 'Sônia',
      role: 'Tarde',
      departmentId: 'dept_padaria',
      preferredShiftId: 'shift_t',
      allowedShiftIds: ['shift_t'],
      weeklyTargetHours: 44,
      targetPeriod: 'week',
      linkedToEmployeeId: '',
      linkedEmployeeIds: [],
      flexibleSundayLink: false,
      coveredByEmployeeId: '',
      blockOnLimit: true,
      allowLessThanMinRest: false,
      preferredOffWeekdays: [],
      preferConsecutiveOffDays: false,
      defaultPattern: '6x1',
      color: '#8d5377',
      active: true,
      notes: '',
    },
    {
      id: 'emp_6',
      name: 'Paula',
      role: 'Tarde',
      departmentId: 'dept_padaria',
      preferredShiftId: 'shift_t',
      allowedShiftIds: ['shift_t'],
      weeklyTargetHours: 44,
      targetPeriod: 'week',
      linkedToEmployeeId: '',
      linkedEmployeeIds: [],
      flexibleSundayLink: false,
      coveredByEmployeeId: '',
      blockOnLimit: true,
      allowLessThanMinRest: false,
      preferredOffWeekdays: [],
      preferConsecutiveOffDays: false,
      defaultPattern: '6x1',
      color: '#c47582',
      active: true,
      notes: '',
    },
  ];

  // Seed current week (Mon–Sat 06:00–19:30 covered, Sun 06:00–12:00 with 3 staff)
  const assignments: ScheduleMap = {};
  const patterns: Record<string, string[]> = {
    emp_1: ['shift_m', 'shift_f', 'shift_m', 'shift_m', 'shift_m', 'shift_m', 'shift_dom'],
    emp_2: ['shift_m', 'shift_m', 'shift_m', 'shift_m', 'shift_m', 'shift_m', 'shift_f'],
    emp_3: ['shift_m', 'shift_m', 'shift_f', 'shift_m', 'shift_m', 'shift_m', 'shift_dom'],
    emp_4: ['shift_t', 'shift_t', 'shift_t', 'shift_f', 'shift_t', 'shift_t', 'shift_dom'],
    emp_5: ['shift_t', 'shift_t', 'shift_t', 'shift_t', 'shift_t', 'shift_t', 'shift_f'],
    emp_6: ['shift_t', 'shift_t', 'shift_t', 'shift_t', 'shift_t', 'shift_t', 'shift_f'],
  };

  for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
    const dateKey = toDateKey(addDays(weekStart, dayOffset));
    for (const [empId, seq] of Object.entries(patterns)) {
      const shiftId = seq[dayOffset];
      if (shiftId) {
        assignments[makeAssignmentKey(empId, dateKey)] = { shiftId };
      }
    }
  }

  const year = today.getFullYear();
  const holidays = [
    { date: `${year}-01-01`, name: 'Confraternização Universal' },
    { date: `${year}-04-21`, name: 'Tiradentes' },
    { date: `${year}-05-01`, name: 'Dia do Trabalho' },
    { date: `${year}-09-07`, name: 'Independência do Brasil' },
    { date: `${year}-10-12`, name: 'Nossa Senhora Aparecida' },
    { date: `${year}-11-02`, name: 'Finados' },
    { date: `${year}-11-15`, name: 'Proclamação da República' },
    { date: `${year}-11-20`, name: 'Consciência Negra' },
    { date: `${year}-12-25`, name: 'Natal' },
  ];

  return {
    version: 4,
    settings: {
      companyName: 'Padaria — Escala',
      unitName: 'Seg–Sáb 06:00–19:30 · Dom 06:00–12:00',
      businessHoursWeekday: '06:00 – 19:30',
      businessHoursSunday: '06:00 – 12:00',
      morningShiftId: 'shift_m',
      afternoonShiftId: 'shift_t',
      sundayShiftId: 'shift_dom',
      minMorningStaff: 2,
      minAfternoonStaff: 2,
      minWeekdayStaff: 4,
      minSundayStaff: 3,
      defaultView: 'month',
      weekStartsOn: 1,
      minRestHours: 11,
      maxConsecutiveDays: 5,
      overtimeAlertHours: 0,
      autoBlockOnLimit: true,
      minSundaysOffPerMonth: 2,
      noConsecutiveSundays: true,
      showShiftHoursInCell: true,
      showWeekendsHighlight: true,
      scaleModels: createDefaultScaleModels(),
    },
    departments,
    shiftTypes,
    employees,
    assignments,
    holidays,
  };
}

function normalizeEmployee(emp: Partial<Employee>, fallbackShiftId: string): Employee {
  const legacySingle = emp.linkedToEmployeeId ?? '';
  const linkedEmployeeIds = Array.isArray(emp.linkedEmployeeIds)
    ? emp.linkedEmployeeIds.filter((id): id is string => typeof id === 'string' && id.length > 0 && id !== emp.id)
    : legacySingle && legacySingle !== emp.id
      ? [legacySingle]
      : [];

  const preferredShiftId = emp.preferredShiftId ?? fallbackShiftId;
  const rawAllowed = Array.isArray(emp.allowedShiftIds)
    ? emp.allowedShiftIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : [];
  const allowedShiftIds =
    rawAllowed.length > 0
      ? preferredShiftId && !rawAllowed.includes(preferredShiftId)
        ? [preferredShiftId, ...rawAllowed]
        : rawAllowed
      : preferredShiftId
        ? [preferredShiftId]
        : [];

  return {
    id: emp.id ?? createId('emp'),
    name: emp.name ?? 'Colaborador',
    role: emp.role ?? '',
    departmentId: emp.departmentId ?? '',
    preferredShiftId,
    allowedShiftIds,
    weeklyTargetHours: typeof emp.weeklyTargetHours === 'number' ? emp.weeklyTargetHours : 44,
    targetPeriod: emp.targetPeriod === 'month' ? 'month' : 'week',
    linkedToEmployeeId: linkedEmployeeIds[0] ?? '',
    linkedEmployeeIds,
    flexibleSundayLink: Boolean(emp.flexibleSundayLink),
    coveredByEmployeeId: emp.coveredByEmployeeId ?? '',
    blockOnLimit: emp.blockOnLimit ?? true,
    allowLessThanMinRest: Boolean(emp.allowLessThanMinRest),
    preferredOffWeekdays: Array.isArray(emp.preferredOffWeekdays)
      ? Array.from(
          new Set(
            emp.preferredOffWeekdays.filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6)
          )
        )
      : [],
    preferConsecutiveOffDays: Boolean(emp.preferConsecutiveOffDays),
    defaultPattern: emp.defaultPattern ?? '6x1',
    color: emp.color ?? '#9b1c2c',
    active: emp.active ?? true,
    notes: emp.notes ?? '',
  };
}

export function normalizeAppData(parsed: Partial<AppData> | null | undefined): AppData {
  const defaults = createDefaultData();
  if (!parsed || typeof parsed !== 'object' || !parsed.settings || !Array.isArray(parsed.shiftTypes)) {
    return defaults;
  }

  const shiftTypes = Array.isArray(parsed.shiftTypes) ? [...parsed.shiftTypes] : defaults.shiftTypes;

  // Ensure Morning, Afternoon, and Sunday shift IDs ALWAYS resolve to existing working shifts!
  const resolvedShifts = resolveStandardShiftIds(shiftTypes, {
    morningShiftId: parsed.settings.morningShiftId ?? '',
    afternoonShiftId: parsed.settings.afternoonShiftId ?? '',
    sundayShiftId: parsed.settings.sundayShiftId ?? '',
  });
  const morningShiftId = resolvedShifts.morningShiftId;
  const afternoonShiftId = resolvedShifts.afternoonShiftId;
  const sundayShiftId = resolvedShifts.sundayShiftId;

  const firstWorkShift = shiftTypes.find((s) => s.countsAsWork)?.id ?? '';
  const employees = Array.isArray(parsed.employees)
    ? parsed.employees.map((e) => normalizeEmployee(e, firstWorkShift))
    : defaults.employees;

  return {
    version: 4,
    settings: {
      ...defaults.settings,
      ...parsed.settings,
      morningShiftId,
      afternoonShiftId,
      sundayShiftId,
      scaleModels: {
        ...createDefaultScaleModels(),
        ...(parsed.settings.scaleModels ?? {}),
      },
    },
    departments: Array.isArray(parsed.departments) ? parsed.departments : defaults.departments,
    shiftTypes,
    employees,
    assignments: parsed.assignments && typeof parsed.assignments === 'object' ? parsed.assignments : {},
    holidays: Array.isArray(parsed.holidays) ? parsed.holidays : defaults.holidays,
  };
}

export function loadAppData(): AppData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultData();
    return normalizeAppData(JSON.parse(raw) as Partial<AppData>);
  } catch {
    return createDefaultData();
  }
}

export function saveAppData(data: AppData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

export interface CreateCompanyOptions {
  name: string;
  subtitle?: string;
  businessHoursWeekday?: string;
  businessHoursSunday?: string;
  accentColor?: string;
  mode: 'blank' | 'demo' | 'duplicate';
  sourceData?: AppData;
}

export function createCompanyWorkspace(options: CreateCompanyOptions): CompanyWorkspace {
  const now = new Date().toISOString();
  const cleanName = options.name.trim() || 'Nova Empresa';
  const weekdayHours = (options.businessHoursWeekday ?? '').trim() || '06:00 – 19:30';
  const sundayHours = (options.businessHoursSunday ?? '').trim() || '06:00 – 12:00';
  const cleanSubtitle =
    (options.subtitle ?? '').trim() || `Seg–Sáb ${weekdayHours} · Dom ${sundayHours}`;
  const accentColor = options.accentColor || COMPANY_ACCENT_COLORS[0];

  let baseData: AppData;

  if (options.mode === 'duplicate' && options.sourceData) {
    const cloned = JSON.parse(JSON.stringify(options.sourceData)) as AppData;
    baseData = normalizeAppData({
      ...cloned,
      assignments: {},
      settings: {
        ...cloned.settings,
        companyName: cleanName,
        unitName: cleanSubtitle,
        businessHoursWeekday: weekdayHours,
        businessHoursSunday: sundayHours,
      },
    });
  } else if (options.mode === 'demo') {
    const demo = createDefaultData();
    baseData = {
      ...demo,
      settings: {
        ...demo.settings,
        companyName: cleanName,
        unitName: cleanSubtitle,
        businessHoursWeekday: weekdayHours,
        businessHoursSunday: sundayHours,
      },
    };
  } else {
    const template = createDefaultData();
    baseData = {
      ...template,
      departments: [{ id: createId('dept'), name: 'Geral', color: accentColor, minDailyCoverage: 2 }],
      employees: [],
      assignments: {},
      settings: {
        ...template.settings,
        companyName: cleanName,
        unitName: cleanSubtitle,
        businessHoursWeekday: weekdayHours,
        businessHoursSunday: sundayHours,
      },
    };
  }

  return {
    id: createId('comp'),
    accentColor,
    createdAt: now,
    updatedAt: now,
    data: baseData,
  };
}

export function loadWorkspaces(): MultiCompanyStore {
  try {
    const raw = localStorage.getItem(WORKSPACES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MultiCompanyStore>;
      if (parsed && Array.isArray(parsed.companies)) {
        const companies: CompanyWorkspace[] = parsed.companies
          .filter((c): c is CompanyWorkspace => Boolean(c && typeof c === 'object' && c.data))
          .map((c, idx) => ({
            id: typeof c.id === 'string' && c.id ? c.id : createId('comp'),
            accentColor:
              typeof c.accentColor === 'string' && c.accentColor
                ? c.accentColor
                : COMPANY_ACCENT_COLORS[idx % COMPANY_ACCENT_COLORS.length],
            createdAt: typeof c.createdAt === 'string' ? c.createdAt : new Date().toISOString(),
            updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : new Date().toISOString(),
            data: normalizeAppData(c.data),
          }));
        return { version: 2, companies };
      }
    }
  } catch {
    // Fall through to migration / default
  }

  // Automatic migration from single-company storage (preserves 100% of existing schedules!)
  const existingData = loadAppData();
  const now = new Date().toISOString();
  const migrated: MultiCompanyStore = {
    version: 2,
    companies: [
      {
        id: createId('comp'),
        accentColor: COMPANY_ACCENT_COLORS[0],
        createdAt: now,
        updatedAt: now,
        data: existingData,
      },
    ],
  };
  saveWorkspaces(migrated);
  return migrated;
}

export function saveWorkspaces(store: MultiCompanyStore): void {
  try {
    localStorage.setItem(WORKSPACES_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

export function validateImportedData(raw: unknown): AppData | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<AppData>;
  if (
    !candidate.settings ||
    !Array.isArray(candidate.departments) ||
    !Array.isArray(candidate.shiftTypes) ||
    !Array.isArray(candidate.employees) ||
    !candidate.assignments ||
    typeof candidate.assignments !== 'object'
  ) {
    return null;
  }
  const defaults = createDefaultData();
  const firstWorkShift = candidate.shiftTypes.find((s) => s.countsAsWork)?.id ?? '';
  return {
    version: 3,
    settings: {
      ...defaults.settings,
      ...candidate.settings,
      scaleModels: {
        ...createDefaultScaleModels(),
        ...(candidate.settings.scaleModels ?? {}),
      },
    },
    departments: candidate.departments,
    shiftTypes: candidate.shiftTypes,
    employees: candidate.employees.map((e) => normalizeEmployee(e, firstWorkShift)),
    assignments: candidate.assignments,
    holidays: Array.isArray(candidate.holidays) ? candidate.holidays : [],
  };
}
