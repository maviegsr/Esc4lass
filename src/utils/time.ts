import type {
  AppData,
  CoverageAlert,
  Employee,
  EmployeeAlert,
  EmployeePeriodStats,
  ScheduleMap,
  ShiftAssignment,
  ShiftType,
  ViewMode,
  WorkloadPeriod,
} from '../types/schedule';

export function makeAssignmentKey(employeeId: string, dateKey: string): string {
  return `${employeeId}__${dateKey}`;
}

export function parseTimeToMinutes(timeStr: string): number | null {
  if (!timeStr || !/^\d{1,2}:\d{2}$/.test(timeStr.trim())) return null;
  const [hStr, mStr] = timeStr.trim().split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/**
 * Computes net duration in minutes between start and end HH:MM (handles overnight shifts crossing midnight).
 */
export function computeShiftMinutes(
  startTime: string,
  endTime: string,
  breakMinutes: number,
  extraMinutes = 0
): number {
  const start = parseTimeToMinutes(startTime);
  const end = parseTimeToMinutes(endTime);
  if (start === null || end === null) return Math.max(0, extraMinutes);
  let raw = end - start;
  if (raw <= 0) {
    raw += 24 * 60;
  }
  const net = raw - Math.max(0, breakMinutes || 0) + (extraMinutes || 0);
  return Math.max(0, net);
}

export function getShiftTypeMinutes(shift: ShiftType): number {
  if (!shift.countsAsWork) return 0;
  return computeShiftMinutes(shift.startTime, shift.endTime, shift.breakMinutes, 0);
}

export function getAssignmentMinutes(
  assignment: ShiftAssignment | undefined,
  shiftMap: Map<string, ShiftType>
): number {
  if (!assignment) return 0;
  const shift = shiftMap.get(assignment.shiftId);
  if (!shift) return 0;
  if (!shift.countsAsWork && !assignment.customStartTime && !assignment.extraMinutes) {
    return 0;
  }
  const start = assignment.customStartTime ?? shift.startTime;
  const end = assignment.customEndTime ?? shift.endTime;
  const brk = assignment.customBreakMinutes ?? shift.breakMinutes;
  const extra = assignment.extraMinutes ?? 0;
  if (!shift.countsAsWork && !assignment.customStartTime) {
    return Math.max(0, extra);
  }
  return computeShiftMinutes(start, end, brk, extra);
}

export function formatMinutes(totalMinutes: number, signed = false): string {
  const sign = totalMinutes < 0 ? '-' : signed && totalMinutes > 0 ? '+' : '';
  const abs = Math.round(Math.abs(totalMinutes));
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  if (mins === 0) return `${sign}${hours}h`;
  return `${sign}${hours}h${String(mins).padStart(2, '0')}`;
}

export function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function fromDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function addDays(date: Date, delta: number): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0);
  copy.setDate(copy.getDate() + delta);
  return copy;
}

export function startOfWeek(date: Date, weekStartsOn: 0 | 1): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0);
  const day = copy.getDay();
  const diff = (day - weekStartsOn + 7) % 7;
  copy.setDate(copy.getDate() - diff);
  return copy;
}

export function getMonthDates(date: Date): Date[] {
  const year = date.getFullYear();
  const month = date.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: daysInMonth }, (_, i) => new Date(year, month, i + 1, 12, 0, 0, 0));
}

export function getYearDates(date: Date): Date[] {
  const year = date.getFullYear();
  const all: Date[] = [];
  for (let m = 0; m < 12; m++) {
    const days = new Date(year, m + 1, 0).getDate();
    for (let d = 1; d <= days; d++) {
      all.push(new Date(year, m, d, 12, 0, 0, 0));
    }
  }
  return all;
}

export function getPeriodDates(
  anchorDate: Date,
  viewMode: ViewMode,
  weekStartsOn: 0 | 1
): Date[] {
  if (viewMode === 'week') {
    const start = startOfWeek(anchorDate, weekStartsOn);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }
  if (viewMode === 'biweek') {
    const start = startOfWeek(anchorDate, weekStartsOn);
    return Array.from({ length: 14 }, (_, i) => addDays(start, i));
  }
  if (viewMode === 'year') {
    return getYearDates(anchorDate);
  }
  return getMonthDates(anchorDate);
}

export function shiftAnchorDate(anchorDate: Date, viewMode: ViewMode, direction: -1 | 1): Date {
  if (viewMode === 'week') return addDays(anchorDate, direction * 7);
  if (viewMode === 'biweek') return addDays(anchorDate, direction * 14);
  if (viewMode === 'year') {
    return new Date(anchorDate.getFullYear() + direction, anchorDate.getMonth(), 1, 12, 0, 0, 0);
  }
  return new Date(anchorDate.getFullYear(), anchorDate.getMonth() + direction, 1, 12, 0, 0, 0);
}

const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTH_NAMES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];
const MONTH_SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

export function getWeekdayShort(date: Date): string {
  return WEEKDAY_SHORT[date.getDay()];
}

export function formatMonthName(date: Date): string {
  return `${MONTH_NAMES[date.getMonth()]} de ${date.getFullYear()}`;
}

export function formatPeriodLabel(dates: Date[], viewMode: ViewMode): string {
  if (dates.length === 0) return '';
  const first = dates[0];
  const last = dates[dates.length - 1];
  if (viewMode === 'year') {
    return `Ano de ${first.getFullYear()}`;
  }
  if (viewMode === 'month') {
    return `${MONTH_NAMES[first.getMonth()]} de ${first.getFullYear()}`;
  }
  const sameMonth = first.getMonth() === last.getMonth() && first.getFullYear() === last.getFullYear();
  if (sameMonth) {
    return `${first.getDate()} – ${last.getDate()} de ${MONTH_NAMES[first.getMonth()]} ${first.getFullYear()}`;
  }
  return `${first.getDate()} ${MONTH_SHORT[first.getMonth()]} – ${last.getDate()} ${MONTH_SHORT[last.getMonth()]} ${last.getFullYear()}`;
}

export function formatDateBR(dateKey: string): string {
  const [y, m, d] = dateKey.split('-');
  if (!y || !m || !d) return dateKey;
  return `${d}/${m}/${y}`;
}

/**
 * Calculates target minutes for an employee across a list of dates,
 * supporting both weekly ('week') and monthly ('month') configured targets.
 */
export function getEmployeeTargetMinutesForDates(employee: Employee, dates: Date[]): number {
  if (dates.length === 0 || employee.weeklyTargetHours <= 0) return 0;
  if (employee.targetPeriod === 'month') {
    if (dates.length >= 360) {
      return Math.round(employee.weeklyTargetHours * 12 * 60);
    }
    const refMonthDays = new Date(dates[0].getFullYear(), dates[0].getMonth() + 1, 0).getDate();
    if (dates.length === refMonthDays) {
      return Math.round(employee.weeklyTargetHours * 60);
    }
    return Math.round((employee.weeklyTargetHours / refMonthDays) * dates.length * 60);
  }
  return Math.round((employee.weeklyTargetHours / 7) * dates.length * 60);
}

/**
 * Returns the exact limit window (calendar week or calendar month) containing dateKey.
 */
export function getLimitWindowDates(
  dateKey: string,
  targetPeriod: WorkloadPeriod,
  weekStartsOn: 0 | 1
): Date[] {
  const targetDate = fromDateKey(dateKey);
  if (targetPeriod === 'month') {
    return getMonthDates(targetDate);
  }
  const start = startOfWeek(targetDate, weekStartsOn);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export interface WorkloadBlockCheck {
  blocked: boolean;
  currentMinutes: number;
  projectedMinutes: number;
  limitMinutes: number;
  periodText: string;
  reason?: string;
}

/**
 * Checks whether applying nextAssignment on dateKey would exceed the employee's predetermined workload limit,
 * OR whether the employee had already reached/exceeded their limit on prior days of the same week/month.
 */
export function checkWorkloadBlock(
  employee: Employee,
  dateKey: string,
  nextAssignment: ShiftAssignment | null,
  assignments: ScheduleMap,
  shiftMap: Map<string, ShiftType>,
  settings: AppData['settings']
): WorkloadBlockCheck {
  const limitMinutes = Math.round(employee.weeklyTargetHours * 60);
  const periodText = employee.targetPeriod === 'month' ? 'no mês' : 'na semana';

  if (!settings.autoBlockOnLimit || !employee.blockOnLimit || limitMinutes <= 0) {
    return { blocked: false, currentMinutes: 0, projectedMinutes: 0, limitMinutes, periodText };
  }

  const existing = assignments[makeAssignmentKey(employee.id, dateKey)];
  const existingMins = getAssignmentMinutes(existing, shiftMap);
  const nextMins = nextAssignment ? getAssignmentMinutes(nextAssignment, shiftMap) : 0;

  // Always allow clearing, switching to Folga (0h), or reducing hours
  if (nextMins <= existingMins) {
    return { blocked: false, currentMinutes: 0, projectedMinutes: 0, limitMinutes, periodText };
  }

  const windowDates = getLimitWindowDates(dateKey, employee.targetPeriod, settings.weekStartsOn);
  let workedBeforeDate = 0;
  let currentMinutes = 0;
  for (const d of windowDates) {
    const dk = toDateKey(d);
    const mins = getAssignmentMinutes(assignments[makeAssignmentKey(employee.id, dk)], shiftMap);
    currentMinutes += mins;
    if (dk < dateKey) {
      workedBeforeDate += mins;
    }
  }

  // Chronological block: if cumulative hours BEFORE dateKey already reached/exceeded the limit, block immediately
  if (workedBeforeDate >= limitMinutes) {
    return {
      blocked: true,
      currentMinutes,
      projectedMinutes: currentMinutes - existingMins + nextMins,
      limitMinutes,
      periodText,
      reason: `Bloqueado antes de escalar: ${employee.name} já acumulou ${formatMinutes(workedBeforeDate)} antes de ${formatDateBR(dateKey)} (limite: ${formatMinutes(limitMinutes)} ${periodText}).`,
    };
  }

  const projectedMinutes = currentMinutes - existingMins + nextMins;
  if (projectedMinutes > limitMinutes) {
    return {
      blocked: true,
      currentMinutes,
      projectedMinutes,
      limitMinutes,
      periodText,
      reason: `Bloqueado antes de escalar: ${employee.name} já tem ${formatMinutes(currentMinutes)} ${periodText} e atingiria ${formatMinutes(projectedMinutes)} (limite: ${formatMinutes(limitMinutes)}).`,
    };
  }

  return { blocked: false, currentMinutes, projectedMinutes, limitMinutes, periodText };
}

/**
 * Returns true if the employee cannot be scheduled on `dateKey` because either:
 * 1) Cumulative hours strictly before `dateKey` in the week/month already reached or exceeded the limit, OR
 * 2) Adding their standard shift for `dateKey` (Sunday shift on Sunday, preferred shift Mon–Sat) would exceed the limit.
 */
export function isEmployeeLimitReachedOnDate(
  employee: Employee,
  dateKey: string,
  assignments: ScheduleMap,
  shiftMap: Map<string, ShiftType>,
  settings: AppData['settings']
): boolean {
  const limitMinutes = Math.round(employee.weeklyTargetHours * 60);
  if (!settings.autoBlockOnLimit || !employee.blockOnLimit || limitMinutes <= 0) return false;

  const windowDates = getLimitWindowDates(dateKey, employee.targetPeriod, settings.weekStartsOn);
  let workedBefore = 0;
  let workedTotal = 0;
  for (const d of windowDates) {
    const dk = toDateKey(d);
    const mins = getAssignmentMinutes(assignments[makeAssignmentKey(employee.id, dk)], shiftMap);
    workedTotal += mins;
    if (dk < dateKey) workedBefore += mins;
  }

  if (workedBefore >= limitMinutes || workedTotal >= limitMinutes) return true;

  // Also check if adding the employee's standard shift for this day would exceed the limit
  const dayDate = fromDateKey(dateKey);
  const isSun = dayDate.getDay() === 0;
  const candidateShiftId =
    isSun && settings.sundayShiftId && shiftMap.has(settings.sundayShiftId)
      ? settings.sundayShiftId
      : employee.preferredShiftId;
  const candidateShift = candidateShiftId ? shiftMap.get(candidateShiftId) : undefined;
  const candidateMins = candidateShift ? getShiftTypeMinutes(candidateShift) : 0;

  if (candidateMins > 0 && workedTotal + candidateMins > limitMinutes) {
    return true;
  }

  return false;
}

function getShiftInterval(
  dayIndex: number,
  assignment: ShiftAssignment | undefined,
  shiftMap: Map<string, ShiftType>
): { startAbs: number; endAbs: number } | null {
  if (!assignment) return null;
  const shift = shiftMap.get(assignment.shiftId);
  if (!shift || !shift.countsAsWork) return null;
  const start = parseTimeToMinutes(assignment.customStartTime ?? shift.startTime);
  const end = parseTimeToMinutes(assignment.customEndTime ?? shift.endTime);
  if (start === null || end === null) return null;
  const base = dayIndex * 24 * 60;
  const startAbs = base + start;
  const endAbs = base + (end <= start ? end + 24 * 60 : end);
  return { startAbs, endAbs };
}

export function isWorkingAssignment(
  assignment: ShiftAssignment | undefined,
  shiftMap: Map<string, ShiftType>
): boolean {
  if (!assignment) return false;
  const shift = shiftMap.get(assignment.shiftId);
  const mins = getAssignmentMinutes(assignment, shiftMap);
  return Boolean(shift && (shift.countsAsWork || mins > 0));
}

export function getEmployeeLinkIds(employee: Employee): string[] {
  if (Array.isArray(employee.linkedEmployeeIds) && employee.linkedEmployeeIds.length > 0) {
    return employee.linkedEmployeeIds.filter((id) => id && id !== employee.id);
  }
  if (employee.linkedToEmployeeId && employee.linkedToEmployeeId !== employee.id) {
    return [employee.linkedToEmployeeId];
  }
  return [];
}

/**
 * Checks whether `employee` is accompanied by at least one allowed companion on `dateKey` for `shiftId`.
 * - If `linkedEmployeeIds` is empty, always satisfied.
 * - On Sunday with `flexibleSundayLink`, satisfied if ANY other active employee is working that Sunday.
 * - Otherwise, satisfied if at least ONE employee in `linkedEmployeeIds` is working on `dateKey`
 *   (on the same shift Mon–Sat, or any working shift on Sunday).
 */
export function checkCompanionSatisfied(
  employee: Employee,
  dateKey: string,
  shiftId: string,
  assignments: ScheduleMap,
  allEmployees: Employee[],
  shiftMap: Map<string, ShiftType>
): { ok: boolean; companionNames: string[]; reason?: string } {
  const linkIds = getEmployeeLinkIds(employee);
  if (linkIds.length === 0) return { ok: true, companionNames: [] };

  const activeById = new Map(allEmployees.filter((e) => e.active).map((e) => [e.id, e]));
  const companions = linkIds.map((id) => activeById.get(id)).filter((e): e is Employee => Boolean(e));
  if (companions.length === 0) return { ok: true, companionNames: [] };

  const isSunday = fromDateKey(dateKey).getDay() === 0;
  const companionNames = companions.map((c) => c.name);

  if (isSunday && employee.flexibleSundayLink) {
    const anyColleagueWorking = allEmployees.some(
      (other) =>
        other.active &&
        other.id !== employee.id &&
        isWorkingAssignment(assignments[makeAssignmentKey(other.id, dateKey)], shiftMap)
    );
    if (anyColleagueWorking) return { ok: true, companionNames };
    return {
      ok: false,
      companionNames,
      reason: `${employee.name} não pode trabalhar sozinha no domingo ${formatDateBR(dateKey)} (nenhuma outra colega escalada).`,
    };
  }

  const hasCompanion = companions.some((comp) => {
    const compAsg = assignments[makeAssignmentKey(comp.id, dateKey)];
    if (!isWorkingAssignment(compAsg, shiftMap)) return false;
    if (isSunday) return true; // Everyone works together on Sunday
    return compAsg?.shiftId === shiftId;
  });

  if (hasCompanion) return { ok: true, companionNames };

  const namesList = companionNames.join(' ou ');
  return {
    ok: false,
    companionNames,
    reason: `${employee.name} só pode trabalhar acompanhada de ${namesList}${isSunday ? ' no domingo' : ' no mesmo turno'} (${formatDateBR(dateKey)}).`,
  };
}

export function computeEmployeeStats(
  employee: Employee,
  dates: Date[],
  assignments: ScheduleMap,
  shiftMap: Map<string, ShiftType>,
  holidaySet: Set<string>,
  settings: AppData['settings'],
  allEmployees: Employee[] = []
): EmployeePeriodStats {
  let workedMinutes = 0;
  let workedDays = 0;
  let offDays = 0;
  let nightShifts = 0;
  let sundaysWorked = 0;
  let sundaysOff = 0;
  let holidaysWorked = 0;
  let currentStreak = 0;
  let maxConsecutiveStreak = 0;
  const alerts: EmployeeAlert[] = [];

  const prevDateKey = dates.length > 0 ? toDateKey(addDays(dates[0], -1)) : null;
  let prevInterval = prevDateKey
    ? getShiftInterval(-1, assignments[makeAssignmentKey(employee.id, prevDateKey)], shiftMap)
    : null;

  // Check if previous Sunday before the displayed period was worked
  let prevSundayWorked = false;
  const firstSunday = dates.find((d) => d.getDay() === 0);
  if (firstSunday) {
    const priorSundayKey = toDateKey(addDays(firstSunday, -7));
    prevSundayWorked = isWorkingAssignment(
      assignments[makeAssignmentKey(employee.id, priorSundayKey)],
      shiftMap
    );
  }

  dates.forEach((date, idx) => {
    const dateKey = toDateKey(date);
    const assignment = assignments[makeAssignmentKey(employee.id, dateKey)];
    const shift = assignment ? shiftMap.get(assignment.shiftId) : undefined;
    const mins = getAssignmentMinutes(assignment, shiftMap);
    const isWorking = Boolean(shift && (shift.countsAsWork || mins > 0));
    const isSunday = date.getDay() === 0;

    if (isSunday) {
      if (isWorking) {
        sundaysWorked += 1;
        if (settings.noConsecutiveSundays && prevSundayWorked) {
          alerts.push({
            type: 'consecutive_sundays',
            severity: 'danger',
            date: dateKey,
            message: `2 domingos seguidos trabalhados (${formatDateBR(dateKey)})`,
            solution: `Troque o domingo ${formatDateBR(dateKey)} (ou o domingo anterior) de ${employee.name} para Folga (F) e escale uma colega que folgou no domingo anterior.`,
          });
        }
        prevSundayWorked = true;
      } else {
        sundaysOff += 1;
        prevSundayWorked = false;
      }
    }

    if (isWorking) {
      workedMinutes += mins;
      workedDays += 1;
      currentStreak += 1;
      if (currentStreak > maxConsecutiveStreak) {
        maxConsecutiveStreak = currentStreak;
      }
      if (shift?.isNightShift) nightShifts += 1;
      if (holidaySet.has(dateKey)) holidaysWorked += 1;

      if (allEmployees.length > 0 && assignment) {
        const compCheck = checkCompanionSatisfied(
          employee,
          dateKey,
          assignment.shiftId,
          assignments,
          allEmployees,
          shiftMap
        );
        if (!compCheck.ok && compCheck.reason) {
          alerts.push({
            type: 'link_alone',
            severity: 'danger',
            date: dateKey,
            message: compCheck.reason,
            solution: `Escale ${compCheck.companionNames.join(' ou ')} no mesmo turno em ${formatDateBR(dateKey)}, troque ${employee.name} para Folga (F), ou clique no nome de ${employee.name} para ajustar os links.`,
          });
        }
      }

      const curInterval = getShiftInterval(idx, assignment, shiftMap);
      if (prevInterval && curInterval && settings.minRestHours > 0) {
        const restMinutes = curInterval.startAbs - prevInterval.endAbs;
        const minRestMinutes = settings.minRestHours * 60;
        if (restMinutes < 0) {
          alerts.push({
            type: 'interjornada',
            severity: 'danger',
            date: dateKey,
            message: `Sobreposição de horários antes de ${formatDateBR(dateKey)}`,
            solution: `Ajuste o horário de saída do dia anterior ou a entrada em ${formatDateBR(dateKey)} para não haver sobreposição.`,
          });
        } else if (restMinutes < minRestMinutes && !employee.allowLessThanMinRest) {
          alerts.push({
            type: 'interjornada',
            severity: 'danger',
            date: dateKey,
            message: `Descanso de apenas ${formatMinutes(restMinutes)} antes de ${formatDateBR(dateKey)} (mín.: ${settings.minRestHours}h)`,
            solution: `Dê Folga (F) no dia anterior para ${employee.name}, troque o dia anterior para turno Manhã, OU clique no nome de ${employee.name} na tabela e marque "Permitir menos de ${settings.minRestHours}h de descanso entre turnos caso necessário".`,
          });
        }
      }
      prevInterval = curInterval;
    } else {
      if (assignment) offDays += 1;
      currentStreak = 0;
      prevInterval = null;
    }
  });

  if (settings.maxConsecutiveDays > 0 && maxConsecutiveStreak > settings.maxConsecutiveDays) {
    alerts.push({
      type: 'consecutive',
      severity: 'warning',
      message: `${maxConsecutiveStreak} dias seguidos sem folga (limite: ${settings.maxConsecutiveDays})`,
      solution: `Marque Folga (F) em 1 dia no meio dessa sequência de ${employee.name} para quebrar os dias seguidos.`,
    });
  }

  // Monthly minimum Sundays off check (when viewing a full month of 28+ days)
  const totalSundaysInPeriod = sundaysWorked + sundaysOff;
  if (
    dates.length >= 28 &&
    settings.minSundaysOffPerMonth > 0 &&
    totalSundaysInPeriod > 0 &&
    sundaysOff < settings.minSundaysOffPerMonth
  ) {
    const missing = settings.minSundaysOffPerMonth - sundaysOff;
    alerts.push({
      type: 'sundays_off',
      severity: 'danger',
      message: `Apenas ${sundaysOff} domingo(s) de folga no mês (mínimo exigido: ${settings.minSundaysOffPerMonth})`,
      solution: `Marque Folga (F) em mais ${missing} domingo(s) para ${employee.name}, ou clique em "Escalar Auto" para redistribuir os domingos.`,
    });
  }

  const targetMinutes = getEmployeeTargetMinutesForDates(employee, dates);
  const balanceMinutes = workedMinutes - targetMinutes;
  const overtimeAlertMins = settings.overtimeAlertHours * 60;
  if (targetMinutes > 0 && settings.overtimeAlertHours >= 0 && balanceMinutes > overtimeAlertMins) {
    alerts.push({
      type: 'overtime',
      severity: 'warning',
      message: `Carga horária excedida em ${formatMinutes(balanceMinutes, true)}`,
      solution: `Troque 1 turno de ${employee.name} para Folga (F), reduza as horas clicando em um dia, ou clique no nome de ${employee.name} para aumentar a carga horária limite.`,
    });
  } else if (dates.length >= 28 && workedDays > 0 && targetMinutes > 0 && balanceMinutes < 0) {
    alerts.push({
      type: 'underload',
      severity: 'warning',
      message: `Faltam ${formatMinutes(-balanceMinutes)} para cumprir toda a carga mensal (${formatMinutes(workedMinutes)} / ${formatMinutes(targetMinutes)})`,
      solution: `Clique em "Escalar Auto" para completar automaticamente as horas restantes de ${employee.name} sem deixar sobrar horas, ou adicione/estenda turnos manualmente na tabela.`,
    });
  }

  return {
    workedMinutes,
    targetMinutes,
    balanceMinutes,
    workedDays,
    offDays,
    nightShifts,
    sundaysWorked,
    sundaysOff,
    holidaysWorked,
    maxConsecutiveStreak,
    isAtOrOverLimit: targetMinutes > 0 && workedMinutes >= targetMinutes,
    alerts,
  };
}

/**
 * Automatically resolves Morning, Afternoon, and Sunday shift IDs even if the user deleted/recreated shifts
 * (so stale settings IDs can NEVER break Morning/Afternoon/Sunday coverage or PDF color grouping!).
 */
export function resolveStandardShiftIds(
  shiftTypes: ShiftType[],
  settings: Pick<AppData['settings'], 'morningShiftId' | 'afternoonShiftId' | 'sundayShiftId'>
): { morningShiftId: string; afternoonShiftId: string; sundayShiftId: string } {
  const workShifts = shiftTypes.filter((s) => s.countsAsWork);
  const byId = new Map(workShifts.map((s) => [s.id, s]));

  const isSundayLike = (s: ShiftType) => {
    const code = s.code.trim().toUpperCase();
    const name = s.name.trim().toLowerCase();
    return code === 'DOM' || code === 'D' || name.includes('domingo') || name === 'dom';
  };
  const isMorningLike = (s: ShiftType) => {
    const code = s.code.trim().toUpperCase();
    const name = s.name.trim().toLowerCase();
    return code === 'M' || code === 'MAN' || name.includes('manh') || name.includes('abert');
  };
  const isAfternoonLike = (s: ShiftType) => {
    const code = s.code.trim().toUpperCase();
    const name = s.name.trim().toLowerCase();
    return code === 'T' || code === 'TAR' || name.includes('tard') || name.includes('fech');
  };

  let sundayShiftId =
    settings.sundayShiftId && byId.has(settings.sundayShiftId)
      ? settings.sundayShiftId
      : workShifts.find(isSundayLike)?.id ?? '';

  let morningShiftId =
    settings.morningShiftId && byId.has(settings.morningShiftId)
      ? settings.morningShiftId
      : workShifts.find((s) => s.id !== sundayShiftId && isMorningLike(s))?.id ?? '';

  let afternoonShiftId =
    settings.afternoonShiftId && byId.has(settings.afternoonShiftId)
      ? settings.afternoonShiftId
      : workShifts.find((s) => s.id !== sundayShiftId && s.id !== morningShiftId && isAfternoonLike(s))?.id ?? '';

  // Time-based fallback if shifts have custom names/codes (earliest start = Morning, latest end = Afternoon)
  const nonSunday = workShifts.filter((s) => s.id !== sundayShiftId);
  if (!morningShiftId && nonSunday.length > 0) {
    const sortedStart = [...nonSunday].sort(
      (a, b) => (parseTimeToMinutes(a.startTime) ?? 9999) - (parseTimeToMinutes(b.startTime) ?? 9999)
    );
    morningShiftId = sortedStart[0]?.id ?? '';
  }
  if (!afternoonShiftId && nonSunday.length > 1) {
    const remaining = nonSunday.filter((s) => s.id !== morningShiftId);
    const sortedEnd = [...remaining].sort(
      (a, b) => (parseTimeToMinutes(b.endTime) ?? 0) - (parseTimeToMinutes(a.endTime) ?? 0)
    );
    afternoonShiftId = sortedEnd[0]?.id ?? '';
  }

  return { morningShiftId, afternoonShiftId, sundayShiftId };
}

export function computeDailyCoverageAlerts(
  dates: Date[],
  employees: Employee[],
  assignments: ScheduleMap,
  shiftMap: Map<string, ShiftType>,
  settings: AppData['settings']
): CoverageAlert[] {
  const alerts: CoverageAlert[] = [];
  const active = employees.filter((e) => e.active);
  const minMorning = Math.max(1, settings.minMorningStaff || 1);
  const minAfternoon = Math.max(1, settings.minAfternoonStaff || 1);
  const minSunday = Math.max(1, settings.minSundayStaff || 1);

  const resolved = resolveStandardShiftIds(Array.from(shiftMap.values()), settings);
  const hasMorningShift = Boolean(resolved.morningShiftId && shiftMap.has(resolved.morningShiftId));
  const hasAfternoonShift = Boolean(resolved.afternoonShiftId && shiftMap.has(resolved.afternoonShiftId));
  const morningName = resolved.morningShiftId ? shiftMap.get(resolved.morningShiftId)?.name ?? 'Manhã' : 'Manhã';
  const afternoonName = resolved.afternoonShiftId ? shiftMap.get(resolved.afternoonShiftId)?.name ?? 'Tarde' : 'Tarde';

  for (const date of dates) {
    const dk = toDateKey(date);
    const isSunday = date.getDay() === 0;

    let workingCount = 0;
    let morningCount = 0;
    let afternoonCount = 0;

    for (const emp of active) {
      const asg = assignments[makeAssignmentKey(emp.id, dk)];
      if (isWorkingAssignment(asg, shiftMap)) {
        workingCount += 1;
        if (hasMorningShift && asg?.shiftId === resolved.morningShiftId) morningCount += 1;
        if (hasAfternoonShift && asg?.shiftId === resolved.afternoonShiftId) afternoonCount += 1;
      }
    }

    if (workingCount === 0) {
      alerts.push({
        date: dk,
        isSunday,
        workingCount: 0,
        requiredCount: isSunday ? minSunday : minMorning + minAfternoon,
        severity: 'danger',
        message: `${formatDateBR(dk)} (${getWeekdayShort(date)}): 0 funcionários escalados.`,
        solution: `Clique em uma célula de ${formatDateBR(dk)} para escalar alguém ou clique em "Escalar Auto" para preencher o mês automaticamente.`,
      });
      continue;
    }

    if (isSunday) {
      if (workingCount < minSunday) {
        alerts.push({
          date: dk,
          isSunday: true,
          workingCount,
          requiredCount: minSunday,
          severity: 'danger',
          message: `${formatDateBR(dk)} (Dom): ${workingCount}/${minSunday} funcionários.`,
          solution: `Escale mais ${minSunday - workingCount} pessoa(s) no domingo ${formatDateBR(dk)} (que não tenha trabalhado no domingo anterior), ou ajuste o mínimo de domingos em "Escalar Auto".`,
        });
      }
    } else {
      if (hasMorningShift && morningCount < minMorning) {
        alerts.push({
          date: dk,
          isSunday: false,
          shiftLabel: morningName,
          workingCount: morningCount,
          requiredCount: minMorning,
          severity: morningCount === 0 ? 'danger' : 'warning',
          message:
            morningCount === 0
              ? `${formatDateBR(dk)} (${getWeekdayShort(date)}) — Padaria SEM equipe na ${morningName} (0/${minMorning}) — horário descoberto!`
              : `${formatDateBR(dk)} (${getWeekdayShort(date)}) — ${morningName}: ${morningCount}/${minMorning} pessoa(s).`,
          solution: `Escale pelo menos ${minMorning - morningCount} pessoa(s) na ${morningName} em ${formatDateBR(dk)}, ou clique em "Escalar Auto" para redistribuir as folgas automaticamente.`,
        });
      }
      if (hasAfternoonShift && afternoonCount < minAfternoon) {
        alerts.push({
          date: dk,
          isSunday: false,
          shiftLabel: afternoonName,
          workingCount: afternoonCount,
          requiredCount: minAfternoon,
          severity: afternoonCount === 0 ? 'danger' : 'warning',
          message:
            afternoonCount === 0
              ? `${formatDateBR(dk)} (${getWeekdayShort(date)}) — Padaria SEM equipe na ${afternoonName} (0/${minAfternoon}) — horário descoberto!`
              : `${formatDateBR(dk)} (${getWeekdayShort(date)}) — ${afternoonName}: ${afternoonCount}/${minAfternoon} pessoa(s).`,
          solution: `Escale pelo menos ${minAfternoon - afternoonCount} pessoa(s) na ${afternoonName} em ${formatDateBR(dk)}, ou clique no nome de 1 funcionária da ${afternoonName} e marque "Permitir menos de ${settings.minRestHours}h de descanso entre turnos caso necessário".`,
        });
      }
      const minTotalWeekday = Math.max(1, settings.minWeekdayStaff || 1, minMorning + minAfternoon);
      if (workingCount < minTotalWeekday) {
        alerts.push({
          date: dk,
          isSunday: false,
          workingCount,
          requiredCount: minTotalWeekday,
          severity: 'warning',
          message: `${formatDateBR(dk)} (${getWeekdayShort(date)}): ${workingCount}/${minTotalWeekday} funcionários.`,
          solution: `Escale mais ${minTotalWeekday - workingCount} pessoa(s) em ${formatDateBR(dk)} ou ajuste a meta de pessoas em "Escalar Auto".`,
        });
      }
    }
  }

  return alerts;
}

export function buildScheduleCSV(
  data: AppData,
  employees: Employee[],
  dates: Date[]
): string {
  const shiftMap = new Map(data.shiftTypes.map((s) => [s.id, s]));
  const deptMap = new Map(data.departments.map((d) => [d.id, d.name]));
  const holidaySet = new Set(data.holidays.map((h) => h.date));

  const escapeCSV = (val: string) => {
    const str = String(val ?? '');
    if (str.includes(';') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headers = [
    'Funcionário',
    'Cargo',
    'Setor',
    ...dates.map(
      (d) =>
        `${getWeekdayShort(d)} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`
    ),
    'Total Trabalhado',
    'Meta do Período',
    'Saldo',
    'Domingos Trab.',
    'Domingos Folga',
  ];

  const rows = employees.map((emp) => {
    const stats = computeEmployeeStats(emp, dates, data.assignments, shiftMap, holidaySet, data.settings);
    const cells = dates.map((d) => {
      const a = data.assignments[makeAssignmentKey(emp.id, toDateKey(d))];
      if (!a) return '';
      const shift = shiftMap.get(a.shiftId);
      if (!shift) return '';
      const mins = getAssignmentMinutes(a, shiftMap);
      const start = a.customStartTime ?? shift.startTime;
      const end = a.customEndTime ?? shift.endTime;
      const range = start && end ? ` ${start}-${end}` : '';
      return shift.countsAsWork ? `${shift.code}${range} (${formatMinutes(mins)})` : shift.code;
    });
    return [
      emp.name,
      emp.role,
      deptMap.get(emp.departmentId) ?? '',
      ...cells,
      formatMinutes(stats.workedMinutes),
      formatMinutes(stats.targetMinutes),
      formatMinutes(stats.balanceMinutes, true),
      String(stats.sundaysWorked),
      String(stats.sundaysOff),
    ];
  });

  return '\uFEFF' + [headers, ...rows].map((r) => r.map(escapeCSV).join(';')).join('\r\n');
}
