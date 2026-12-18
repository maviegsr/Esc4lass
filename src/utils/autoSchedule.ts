import type {
  AppSettings,
  DiagnosticCategory,
  Employee,
  ScheduleDiagnostic,
  ScheduleMap,
  ShiftAssignment,
  ShiftType,
} from '../types/schedule';
import {
  addDays,
  checkCompanionSatisfied,
  checkWorkloadBlock,
  formatMinutes,
  fromDateKey,
  getAssignmentMinutes,
  getEmployeeLinkIds,
  getEmployeeTargetMinutesForDates,
  getShiftTypeMinutes,
  isWorkingAssignment,
  makeAssignmentKey,
  parseTimeToMinutes,
  resolveStandardShiftIds,
  startOfWeek,
  toDateKey,
} from './time';

/**
 * Returns employees that are strictly 1-to-1 linked ONLY to `sourceEmployeeId`
 * (used for automatic live mirroring on manual edits).
 */
export function getStrictSingleFollowers(employees: Employee[], sourceEmployeeId: string): Employee[] {
  const result: Employee[] = [];
  const visited = new Set<string>([sourceEmployeeId]);
  const queue = [sourceEmployeeId];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    for (const emp of employees) {
      const linkIds = getEmployeeLinkIds(emp);
      if (linkIds.length === 1 && linkIds[0] === currentId && !visited.has(emp.id)) {
        visited.add(emp.id);
        result.push(emp);
        queue.push(emp.id);
      }
    }
  }
  return result;
}

/** Alias kept for compatibility */
export const getLinkedFollowers = getStrictSingleFollowers;

/**
 * Checks whether adding `candidateAnchorId` to `employeeId`'s companions would create a direct single-link deadlock cycle.
 */
export function wouldCreateLinkCycle(
  employees: Employee[],
  employeeId: string,
  candidateAnchorId: string
): boolean {
  if (!candidateAnchorId) return false;
  if (employeeId === candidateAnchorId) return true;
  const byId = new Map(employees.map((e) => [e.id, e]));
  // Prevent cycle only if candidateAnchor is strictly single-linked back to employeeId
  let cursor: string | undefined = candidateAnchorId;
  const seen = new Set<string>([employeeId]);
  while (cursor) {
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    const curEmp = byId.get(cursor);
    const links = curEmp ? getEmployeeLinkIds(curEmp) : [];
    cursor = links.length === 1 ? links[0] : undefined;
  }
  return false;
}

/**
 * Replicates assignments of `sourceEmployeeId` onto its strict 1-to-1 followers
 * (respecting `flexibleSundayLink`: if true, Sundays are NOT overwritten when editing weekdays/Sundays).
 */
export function syncLinkedSchedule(
  assignments: ScheduleMap,
  employees: Employee[],
  sourceEmployeeId: string,
  dateKeys?: string[]
): ScheduleMap {
  const followers = getStrictSingleFollowers(employees, sourceEmployeeId);
  if (followers.length === 0) return assignments;

  const next = { ...assignments };
  const keysToSync =
    dateKeys ??
    Array.from(
      new Set(
        Object.keys(assignments)
          .filter(
            (k) => k.startsWith(`${sourceEmployeeId}__`) || followers.some((f) => k.startsWith(`${f.id}__`))
          )
          .map((k) => k.split('__')[1])
          .filter(Boolean)
      )
    );

  for (const dk of keysToSync) {
    const isSunday = fromDateKey(dk).getDay() === 0;
    const sourceVal = next[makeAssignmentKey(sourceEmployeeId, dk)];
    for (const follower of followers) {
      if (isSunday && follower.flexibleSundayLink) continue;
      const fKey = makeAssignmentKey(follower.id, dk);
      if (sourceVal) {
        next[fKey] = { ...sourceVal };
      } else {
        delete next[fKey];
      }
    }
  }

  return next;
}

export function getCoverShiftId(
  absentEmployee: Employee,
  dateKey: string,
  shiftTypes: ShiftType[],
  settings: AppSettings
): string {
  const shiftMap = new Map(shiftTypes.map((s) => [s.id, s]));
  const firstWorkShift = shiftTypes.find((s) => s.countsAsWork);
  const date = fromDateKey(dateKey);
  if (date.getDay() === 0 && settings.sundayShiftId && shiftMap.has(settings.sundayShiftId)) {
    return settings.sundayShiftId;
  }
  if (absentEmployee.preferredShiftId && shiftMap.has(absentEmployee.preferredShiftId)) {
    return absentEmployee.preferredShiftId;
  }
  return firstWorkShift?.id ?? '';
}

export interface DayOffCoverOutcome {
  assignments: ScheduleMap;
  applied: boolean;
  coverEmployeeName?: string;
  shiftName?: string;
  warning?: string;
}

export function applyDayOffCover(
  absentEmployee: Employee,
  dateKey: string,
  assignments: ScheduleMap,
  employees: Employee[],
  shiftTypes: ShiftType[],
  settings: AppSettings
): DayOffCoverOutcome {
  if (!absentEmployee.coveredByEmployeeId) {
    return { assignments, applied: false };
  }

  const coverEmp = employees.find((e) => e.id === absentEmployee.coveredByEmployeeId && e.active);
  if (!coverEmp || coverEmp.id === absentEmployee.id) {
    return { assignments, applied: false };
  }

  const coverLinks = getEmployeeLinkIds(coverEmp);
  if (coverLinks.length === 1 && coverLinks[0] === absentEmployee.id) {
    return {
      assignments,
      applied: false,
      warning: `${coverEmp.name} só pode trabalhar com ${absentEmployee.name}, então não pode cobrir sua folga.`,
    };
  }

  const shiftMap = new Map(shiftTypes.map((s) => [s.id, s]));
  const coverShiftId = getCoverShiftId(absentEmployee, dateKey, shiftTypes, settings);
  const coverShift = shiftMap.get(coverShiftId);
  if (!coverShift) {
    return { assignments, applied: false };
  }

  const existingCover = assignments[makeAssignmentKey(coverEmp.id, dateKey)];
  if (existingCover && existingCover.shiftId === coverShiftId) {
    return { assignments, applied: false };
  }

  const nextAssignment: ShiftAssignment = {
    shiftId: coverShiftId,
    note: `Cobrindo ${absentEmployee.name}`,
  };

  // Verify companion constraint for coverEmp if coverEmp also has links
  const compCheck = checkCompanionSatisfied(coverEmp, dateKey, coverShiftId, assignments, employees, shiftMap);
  if (!compCheck.ok) {
    return {
      assignments,
      applied: false,
      warning: `${coverEmp.name} não pôde cobrir ${absentEmployee.name}: ${compCheck.reason}`,
    };
  }

  const block = checkWorkloadBlock(coverEmp, dateKey, nextAssignment, assignments, shiftMap, settings);
  if (block.blocked) {
    return {
      assignments,
      applied: false,
      warning: `${coverEmp.name} não pôde cobrir a folga de ${absentEmployee.name}: ${block.reason}`,
    };
  }

  // One-way link rule: coverEmp (even if others are linked to them) can work freely without forcing followers!
  const nextAssignments: ScheduleMap = {
    ...assignments,
    [makeAssignmentKey(coverEmp.id, dateKey)]: nextAssignment,
  };

  return {
    assignments: nextAssignments,
    applied: true,
    coverEmployeeName: coverEmp.name,
    shiftName: coverShift.name,
  };
}

export interface AutoScheduleOptions {
  dates: Date[];
  employees: Employee[];
  shiftTypes: ShiftType[];
  existingAssignments: ScheduleMap;
  settings: AppSettings;
  offShiftId: string;
  morningShiftId: string;
  afternoonShiftId: string;
  sundayShiftId: string;
  minWeekdayStaff: number;
  minMorningStaff: number;
  minAfternoonStaff: number;
  minSundayStaff: number;
  minSundaysOffPerMonth: number;
  noConsecutiveSundays: boolean;
  maxConsecutiveDays: number;
  minRestHours: number;
  respectWorkloadLimit: boolean;
  respectLinks: boolean;
  respectCovers: boolean;
  overwriteExisting: boolean;
}

export interface AutoScheduleResult {
  assignments: ScheduleMap;
  scheduledWorkShifts: number;
  scheduledOffDays: number;
  linkedMirroredCount: number;
  coverAssignmentsCount: number;
  warnings: string[];
  diagnostics: ScheduleDiagnostic[];
}

interface SundayCandidate {
  emp: Employee;
  linkIds: string[];
  flexibleSunday: boolean;
  workedCount: number;
  isAfternoon: boolean;
  needsSatOff: boolean;
  prefersSundayOff: boolean;
}

function makePairKey(a: string, b: string): string {
  return a < b ? `${a}__${b}` : `${b}__${a}`;
}

/**
 * Exact subset solver for Sundays supporting:
 * - Multi-link OR constraints ("Júlia can work if Márcia OR Rosa is ALSO in the subset")
 * - Flexible Sunday links ("on Sunday, any colleague can accompany if >= 2 people work")
 * - Varied Sunday pairings (penalizes repeating the exact same pair of colleagues across Sundays!)
 * - Balanced Manhã + Tarde mix (preserves Saturday afternoon coverage!)
 */
function pickOptimalSundayTeam(
  eligible: SundayCandidate[],
  target: number,
  respectLinks: boolean,
  totalAfternoonCount: number,
  requiredAfternoonSat: number,
  coWorkCounts: Map<string, number>
): SundayCandidate[] {
  if (eligible.length === 0 || target <= 0) return [];

  const isSubsetValid = (subset: SundayCandidate[]): boolean => {
    if (!respectLinks) return true;
    const idSet = new Set(subset.map((c) => c.emp.id));
    for (const c of subset) {
      if (c.linkIds.length === 0) continue;
      if (c.flexibleSunday) {
        if (subset.length < 2) return false;
      } else {
        const hasCompanion = c.linkIds.some((cid) => idSet.has(cid));
        if (!hasCompanion) return false;
      }
    }
    return true;
  };

  if (eligible.length <= 18) {
    let bestSubset: SundayCandidate[] = [];
    let bestScore = Infinity;
    const current: SundayCandidate[] = [];

    const evaluate = () => {
      if (current.length === 0) return;
      if (!isSubsetValid(current)) return;

      const count = current.length;
      const shortfall = Math.max(0, target - count);
      const overshoot = Math.max(0, count - target);
      let afternoonTaken = 0;
      let morningTaken = 0;
      let fairnessSum = 0;
      let sundayPrefPenalty = 0;
      for (const c of current) {
        if (c.isAfternoon && c.needsSatOff) afternoonTaken++;
        if (!c.isAfternoon) morningTaken++;
        fairnessSum += c.workedCount;
        if (c.prefersSundayOff) sundayPrefPenalty += 1;
      }
      const leavesSatAfternoonShort =
        totalAfternoonCount > 0 && totalAfternoonCount - afternoonTaken < requiredAfternoonSat ? 1 : 0;
      const shiftImbalance = Math.abs(morningTaken - afternoonTaken);

      // Lookahead guard: do NOT burn ALL of a remaining linked employee's companions on THIS Sunday,
      // which would leave that linked employee stranded without any companion on the NEXT Sunday!
      let strandedNextSunday = 0;
      if (respectLinks) {
        const chosenSet = new Set(current.map((c) => c.emp.id));
        const remaining = eligible.filter((c) => !chosenSet.has(c.emp.id));
        const remainingIds = new Set(remaining.map((c) => c.emp.id));
        for (const rem of remaining) {
          if (rem.linkIds.length > 0 && !rem.flexibleSunday) {
            const hasCompanionNext = rem.linkIds.some((cid) => remainingIds.has(cid));
            if (!hasCompanionNext) strandedNextSunday++;
          }
        }
      }

      // Variety penalty: gently discourage repeating the exact same pairs every Sunday!
      let coWorkPenalty = 0;
      for (let i = 0; i < current.length; i++) {
        for (let j = i + 1; j < current.length; j++) {
          coWorkPenalty += coWorkCounts.get(makePairKey(current[i].emp.id, current[j].emp.id)) ?? 0;
        }
      }

      const score =
        shortfall * 1_000_000 +
        strandedNextSunday * 250_000 +
        leavesSatAfternoonShort * 100_000 +
        overshoot * 10_000 +
        shiftImbalance * 500 +
        fairnessSum * 50 +
        sundayPrefPenalty * 25 +
        coWorkPenalty * 15;

      if (score < bestScore) {
        bestScore = score;
        bestSubset = [...current];
      }
    };

    const dfs = (idx: number) => {
      if (current.length === target) {
        evaluate();
        return;
      }
      if (idx === eligible.length) {
        evaluate();
        return;
      }
      // Prune if remaining candidates can't improve beyond an already-found exact target solution
      if (bestScore < 1_000_000 && current.length + (eligible.length - idx) < target) {
        return;
      }

      current.push(eligible[idx]);
      dfs(idx + 1);
      current.pop();

      dfs(idx + 1);
    };

    dfs(0);
    return bestSubset;
  }

  // Fallback for very large teams (>18 eligible)
  const sorted = [...eligible].sort((a, b) => a.workedCount - b.workedCount);
  const picked: SundayCandidate[] = [];
  for (const c of sorted) {
    if (picked.length >= target) break;
    if (c.linkIds.length === 0 || c.flexibleSunday) {
      picked.push(c);
    }
  }
  const pickedIds = new Set(picked.map((p) => p.emp.id));
  for (const c of sorted) {
    if (picked.length >= target) break;
    if (pickedIds.has(c.emp.id)) continue;
    if (c.linkIds.some((cid) => pickedIds.has(cid))) {
      picked.push(c);
      pickedIds.add(c.emp.id);
    }
  }
  return picked;
}

function shortDate(dk: string): string {
  const [, m, d] = dk.split('-');
  return `${d}/${m}`;
}

export function generateAutoSchedule(options: AutoScheduleOptions): AutoScheduleResult {
  const {
    dates,
    employees,
    shiftTypes,
    existingAssignments,
    settings,
    offShiftId,
    morningShiftId: rawMorningShiftId,
    afternoonShiftId: rawAfternoonShiftId,
    sundayShiftId: rawSundayShiftId,
    minWeekdayStaff,
    minMorningStaff,
    minAfternoonStaff,
    minSundayStaff,
    minSundaysOffPerMonth,
    noConsecutiveSundays,
    maxConsecutiveDays,
    minRestHours,
    respectWorkloadLimit,
    respectLinks,
    respectCovers,
    overwriteExisting,
  } = options;

  // Always resolve Morning, Afternoon, and Sunday shift IDs against live `shiftTypes`
  // so deleting/recreating shifts in "Turnos" NEVER breaks Mon–Sat Morning/Afternoon coverage!
  const resolvedShiftIds = resolveStandardShiftIds(shiftTypes, {
    morningShiftId: rawMorningShiftId || settings.morningShiftId,
    afternoonShiftId: rawAfternoonShiftId || settings.afternoonShiftId,
    sundayShiftId: rawSundayShiftId || settings.sundayShiftId,
  });
  const morningShiftId = resolvedShiftIds.morningShiftId;
  const afternoonShiftId = resolvedShiftIds.afternoonShiftId;
  const sundayShiftId = resolvedShiftIds.sundayShiftId;
  const canUseReducedRest = (emp: Employee): boolean => Boolean(emp.allowLessThanMinRest);

  const shiftMap = new Map(shiftTypes.map((s) => [s.id, s]));
  const firstWorkShift = shiftTypes.find((s) => s.countsAsWork);
  const nextAssignments: ScheduleMap = { ...existingAssignments };
  const diagnostics: ScheduleDiagnostic[] = [];
  const pushDiag = (
    category: DiagnosticCategory,
    problem: string,
    solution: string,
    opts?: { severity?: 'danger' | 'warning'; subject?: string }
  ) => {
    diagnostics.push({
      category,
      severity: opts?.severity ?? 'danger',
      subject: opts?.subject,
      problem,
      solution,
    });
  };
  const buildResult = (
    assignments: ScheduleMap,
    scheduledWorkShifts: number,
    scheduledOffDays: number,
    linkedMirroredCount: number,
    coverAssignmentsCount: number
  ): AutoScheduleResult => ({
    assignments,
    scheduledWorkShifts,
    scheduledOffDays,
    linkedMirroredCount,
    coverAssignmentsCount,
    diagnostics,
    warnings: diagnostics.map((d) => `${d.problem} Resolva dessa forma: ${d.solution}`),
  });

  if (dates.length === 0) {
    pushDiag(
      'config',
      'Nenhum período de datas foi selecionado para gerar a escala.',
      'Volte à grade, selecione Semana, Quinzena ou Mês e tente novamente.',
      { subject: 'Período' }
    );
    return buildResult(nextAssignments, 0, 0, 0, 0);
  }

  const activeEmployees = employees.filter((e) => e.active);
  if (activeEmployees.length === 0) {
    pushDiag(
      'config',
      'Não há nenhum funcionário ativo cadastrado.',
      'Clique em "+ Adicionar funcionário" no final da tabela para cadastrar sua equipe antes de gerar a escala.',
      { subject: 'Equipe' }
    );
    return buildResult(nextAssignments, 0, 0, 0, 0);
  }

  if (!firstWorkShift) {
    pushDiag(
      'config',
      'Não existe nenhum turno de trabalho configurado.',
      'Clique em "Turnos" no topo e crie pelo menos um turno de trabalho (ex.: Manhã e Tarde).',
      { subject: 'Turnos' }
    );
    return buildResult(nextAssignments, 0, 0, 0, 0);
  }

  const activeIds = new Set(activeEmployees.map((e) => e.id));
  const empById = new Map(activeEmployees.map((e) => [e.id, e]));

  // Resolve active companion links per employee
  const activeLinksByEmp = new Map<string, string[]>();
  for (const emp of activeEmployees) {
    const validLinks = respectLinks
      ? getEmployeeLinkIds(emp).filter((id) => activeIds.has(id))
      : [];
    activeLinksByEmp.set(emp.id, validLinks);
  }

  // Helper: resolve all allowed working shifts for an employee (preferred first)
  const getAllowedWorkShifts = (emp: Employee): ShiftType[] => {
    const ids: string[] = [];
    if (emp.preferredShiftId && shiftMap.get(emp.preferredShiftId)?.countsAsWork) {
      ids.push(emp.preferredShiftId);
    }
    if (Array.isArray(emp.allowedShiftIds)) {
      for (const sid of emp.allowedShiftIds) {
        if (sid && !ids.includes(sid) && shiftMap.get(sid)?.countsAsWork) {
          ids.push(sid);
        }
      }
    }
    if (ids.length === 0) ids.push(firstWorkShift.id);
    return ids.map((id) => shiftMap.get(id)!).filter(Boolean);
  };

  // Order employees:
  // 0 = independent fixed-shift staff, 1 = independent flexible multi-shift staff (fills gaps!), 2+ = linked staff
  const orderedEmployees = [...activeEmployees].sort((a, b) => {
    const aLinks = activeLinksByEmp.get(a.id)?.length ?? 0;
    const bLinks = activeLinksByEmp.get(b.id)?.length ?? 0;
    const aFlex = aLinks === 0 && getAllowedWorkShifts(a).length > 1 ? 1 : 0;
    const bFlex = bLinks === 0 && getAllowedWorkShifts(b).length > 1 ? 1 : 0;
    const aRank = aLinks > 0 ? 2 + aLinks : aFlex;
    const bRank = bLinks > 0 ? 2 + bLinks : bFlex;
    return aRank - bRank;
  });
  const linkedCount = activeEmployees.filter((e) => (activeLinksByEmp.get(e.id)?.length ?? 0) > 0).length;

  const sundaysByMonth = new Map<string, string[]>();
  for (const d of dates) {
    if (d.getDay() === 0) {
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const list = sundaysByMonth.get(ym) ?? [];
      list.push(toDateKey(d));
      sundaysByMonth.set(ym, list);
    }
  }

  const dateKeys = dates.map(toDateKey);
  const periodDateKeySet = new Set(dateKeys);
  const getWeekKey = (d: Date) => toDateKey(startOfWeek(d, settings.weekStartsOn));
  const getMonthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

  // Effective weekly/monthly limits & exact period targets per employee
  const empPeriodTargetMinutes = new Map<string, number>();
  const empLimits = new Map<string, { weeklyLimit: number; monthlyLimit: number }>();
  for (const emp of activeEmployees) {
    const periodTarget = getEmployeeTargetMinutesForDates(emp, dates);
    empPeriodTargetMinutes.set(emp.id, periodTarget);

    let weeklyLimit = Infinity;
    let monthlyLimit = Infinity;
    if (respectWorkloadLimit && emp.blockOnLimit && emp.weeklyTargetHours > 0) {
      const mins = Math.round(emp.weeklyTargetHours * 60);
      if (emp.targetPeriod === 'week') {
        weeklyLimit = mins;
        if (dates.length >= 28 && periodTarget > 0) {
          monthlyLimit = periodTarget;
        }
      } else {
        monthlyLimit = periodTarget > 0 ? periodTarget : mins;
      }
    }
    empLimits.set(emp.id, { weeklyLimit, monthlyLimit });
  }

  const getShiftForEmpOnDay = (emp: Employee, isSunday: boolean): ShiftType => {
    if (isSunday && sundayShiftId && shiftMap.has(sundayShiftId)) {
      return shiftMap.get(sundayShiftId)!;
    }
    return shiftMap.get(emp.preferredShiftId) ?? firstWorkShift;
  };

  // Helper: check if shiftA on day D followed by shiftB on day D+1 violates minRestHours
  const shiftsViolateRest = (shiftA: ShiftType, shiftB: ShiftType): boolean => {
    if (minRestHours <= 0) return false;
    const aStart = parseTimeToMinutes(shiftA.startTime);
    const aEnd = parseTimeToMinutes(shiftA.endTime);
    const bStart = parseTimeToMinutes(shiftB.startTime);
    if (aStart === null || aEnd === null || bStart === null) return false;
    const endAbs = aEnd <= aStart ? aEnd + 24 * 60 : aEnd;
    const nextStartAbs = 24 * 60 + bStart;
    const rest = nextStartAbs - endAbs;
    return rest >= 0 && rest < minRestHours * 60;
  };

  // Pre-compute Saturday-off need before Sunday 06:00:
  // If a flexible employee has AT LEAST ONE allowed weekday shift (e.g. Manhã 06:00–13:30) that respects 11h rest before Sunday 06:00,
  // they do NOT need Saturday off (they can simply work Manhã on Saturday and Domingo on Sunday!).
  const needsSatOffByEmp = new Map<string, boolean>();
  for (const emp of activeEmployees) {
    const suShift = getShiftForEmpOnDay(emp, true);
    const allowedShifts = getAllowedWorkShifts(emp);
    const allViolate = allowedShifts.every((wdShift) => shiftsViolateRest(wdShift, suShift));
    needsSatOffByEmp.set(emp.id, allViolate);
  }

  const totalAfternoonHeadcount = afternoonShiftId
    ? activeEmployees.filter((e) => getAllowedWorkShifts(e).some((s) => s.id === afternoonShiftId)).length
    : 0;
  const requiredAfternoonSat = Math.max(1, minAfternoonStaff || 1);

  // =========================================================================
  // STEP 1: Exact Sunday Solver with Multi-Link OR Companions & Varied Pairings
  // =========================================================================
  const workedSundaysByEmp = new Map<string, Set<string>>();
  const lastSundayWorkedDate = new Map<string, string | null>();
  const coWorkCounts = new Map<string, number>();
  const firstSundayDate = dates.find((d) => d.getDay() === 0);

  for (const emp of activeEmployees) {
    workedSundaysByEmp.set(emp.id, new Set<string>());
    let priorWorked: string | null = null;
    if (firstSundayDate) {
      const priorSunKey = toDateKey(addDays(firstSundayDate, -7));
      if (isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, priorSunKey)], shiftMap)) {
        priorWorked = priorSunKey;
      }
    }
    lastSundayWorkedDate.set(emp.id, priorWorked);
  }

  const targetSundayHeadcount = Math.max(1, minSundayStaff || 1);
  const sundayShortfallDiags: Array<{ sunShort: string; diag: ScheduleDiagnostic }> = [];

  for (const [, monthSundays] of sundaysByMonth.entries()) {
    const maxSundaysWorkable = Math.max(0, monthSundays.length - Math.max(0, minSundaysOffPerMonth));
    const monthWorkedCount = new Map<string, number>();
    for (const emp of activeEmployees) monthWorkedCount.set(emp.id, 0);

    for (let sIdx = 0; sIdx < monthSundays.length; sIdx++) {
      const sunKey = monthSundays[sIdx];

      const blockedByPrevSunday: string[] = [];
      const blockedByMonthlyCap: string[] = [];
      const eligibleCandidates: SundayCandidate[] = [];

      for (const emp of orderedEmployees) {
        const count = monthWorkedCount.get(emp.id) ?? 0;
        const prevSun = lastSundayWorkedDate.get(emp.id);

        if (count >= maxSundaysWorkable) {
          blockedByMonthlyCap.push(emp.name);
          continue;
        }
        if (noConsecutiveSundays && prevSun) {
          blockedByPrevSunday.push(`${emp.name} (trabalhou em ${shortDate(prevSun)})`);
          continue;
        }
        eligibleCandidates.push({
          emp,
          linkIds: activeLinksByEmp.get(emp.id) ?? [],
          flexibleSunday: emp.flexibleSundayLink,
          workedCount: count,
          isAfternoon: Boolean(afternoonShiftId && emp.preferredShiftId === afternoonShiftId),
          needsSatOff: needsSatOffByEmp.get(emp.id) ?? false,
          prefersSundayOff: (emp.preferredOffWeekdays ?? []).includes(0),
        });
      }

      const picked = pickOptimalSundayTeam(
        eligibleCandidates,
        targetSundayHeadcount,
        respectLinks,
        totalAfternoonHeadcount,
        requiredAfternoonSat,
        coWorkCounts
      );

      const chosenIds = new Set(picked.map((c) => c.emp.id));
      for (const c of picked) {
        workedSundaysByEmp.get(c.emp.id)!.add(sunKey);
        monthWorkedCount.set(c.emp.id, (monthWorkedCount.get(c.emp.id) ?? 0) + 1);
      }

      for (let i = 0; i < picked.length; i++) {
        for (let j = i + 1; j < picked.length; j++) {
          const pk = makePairKey(picked[i].emp.id, picked[j].emp.id);
          coWorkCounts.set(pk, (coWorkCounts.get(pk) ?? 0) + 1);
        }
      }

      if (picked.length < targetSundayHeadcount) {
        const reasons: string[] = [];
        const fixes: string[] = [];

        const totalSlotsNeeded = monthSundays.length * targetSundayHeadcount;
        const maxSlotsPossible = activeEmployees.length * maxSundaysWorkable;

        if (activeEmployees.length < targetSundayHeadcount) {
          const missing = targetSundayHeadcount - activeEmployees.length;
          reasons.push(`só existem ${activeEmployees.length} funcionário(s) ativo(s)`);
          fixes.push(
            `adicione pelo menos mais ${missing} funcionário(s) em "+ Adicionar funcionário", ou diminua o mínimo de Domingos para ${activeEmployees.length} no botão "Escalar Auto"`
          );
        } else if (maxSlotsPossible < totalSlotsNeeded) {
          const minNeeded = maxSundaysWorkable > 0 ? Math.ceil(totalSlotsNeeded / maxSundaysWorkable) : targetSundayHeadcount * 2;
          reasons.push(
            `${activeEmployees.length} pessoas com no mínimo ${minSundaysOffPerMonth} domingo(s) de folga/mês somam no máximo ${maxSlotsPossible} vagas, mas ${monthSundays.length} domingos × ${targetSundayHeadcount} pessoas precisam de ${totalSlotsNeeded}`
          );
          fixes.push(
            `cadastre mais ${minNeeded - activeEmployees.length} funcionário(s), OU reduza "Domingos de folga/mês" para ${Math.max(0, minSundaysOffPerMonth - 1)}, OU reduza o número de pessoas aos Domingos em "Escalar Auto"`
          );
        }

        const blockedByLink = eligibleCandidates
          .filter((c) => !chosenIds.has(c.emp.id) && c.linkIds.length > 0 && !c.flexibleSunday)
          .map((c) => {
            const names = c.linkIds.map((id) => empById.get(id)?.name ?? id).join(' ou ');
            return `${c.emp.name} (precisa de ${names})`;
          });

        if (blockedByLink.length > 0) {
          reasons.push(`bloqueados por link sem acompanhante disponível: ${blockedByLink.join('; ')}`);
          const firstLinked = eligibleCandidates.find(
            (c) => !chosenIds.has(c.emp.id) && c.linkIds.length > 0 && !c.flexibleSunday
          );
          fixes.push(
            `clique em ${firstLinked?.emp.name ?? 'quem está linkada'} na tabela e marque "Nos domingos, pode variar com qualquer colega escalada" ou adicione mais acompanhantes no link`
          );
        }

        if (blockedByPrevSunday.length > 0) {
          reasons.push(`trabalharam no domingo anterior: ${blockedByPrevSunday.join('; ')}`);
          if (sIdx === 0) {
            fixes.push(
              `troque quem trabalhou no último domingo do mês anterior para Folga (F) para liberar mais gente em ${shortDate(sunKey)}`
            );
          } else if (fixes.length === 0) {
            fixes.push(
              `cadastre mais 1 funcionário ou reduza para ${Math.max(1, targetSundayHeadcount - 1)} pessoas aos Domingos em "Escalar Auto"`
            );
          }
        }

        if (blockedByMonthlyCap.length > 0 && fixes.length === 0) {
          reasons.push(`atingiram o limite mensal de domingos: ${blockedByMonthlyCap.join('; ')}`);
          fixes.push(`reduza "Domingos de folga/mês" ou cadastre mais funcionários para revezar nos domingos`);
        }

        sundayShortfallDiags.push({
          sunShort: shortDate(sunKey),
          diag: {
            category: blockedByLink.length > 0 && activeEmployees.length >= targetSundayHeadcount ? 'links' : 'sunday',
            severity: 'danger',
            subject: `Domingo ${shortDate(sunKey)}`,
            problem: `Ficou com ${picked.length}/${targetSundayHeadcount} funcionário(s) (${reasons.join(' · ')}).`,
            solution: fixes.length > 0 ? fixes.join('; OU ') + '.' : 'Ajuste os mínimos de domingo ou adicione mais funcionários em "+ Adicionar funcionário".',
          },
        });
      }

      for (const emp of activeEmployees) {
        lastSundayWorkedDate.set(emp.id, chosenIds.has(emp.id) ? sunKey : null);
      }
    }
  }

  for (const item of sundayShortfallDiags) {
    diagnostics.push(item.diag);
  }

  // Identify ONLY the minimum Saturdays where forcing Sunday-working Tarde employees off on Saturday
  // would leave Saturday Tarde short — considering ONLY employees who explicitly allow < minRestHours!
  const allowSatWorkBeforeSunKeys = new Set<string>();
  if (afternoonShiftId) {
    const fixedAfternoonWorkingSun = (sunKey: string) =>
      orderedEmployees.filter(
        (emp) =>
          workedSundaysByEmp.get(emp.id)?.has(sunKey) &&
          needsSatOffByEmp.get(emp.id) &&
          getAllowedWorkShifts(emp).some((s) => s.id === afternoonShiftId)
      );

    for (const date of dates) {
      if (date.getDay() !== 0) continue;
      const sunKey = toDateKey(date);
      const satKey = toDateKey(addDays(date, -1));
      const tardeSun = fixedAfternoonWorkingSun(sunKey);
      const remainingSatTarde = totalAfternoonHeadcount - tardeSun.length;
      if (remainingSatTarde < requiredAfternoonSat) {
        const neededOnSat = requiredAfternoonSat - remainingSatTarde;
        const willingOnSat = tardeSun.filter((e) => canUseReducedRest(e));
        for (let i = 0; i < Math.min(neededOnSat, willingOnSat.length); i++) {
          allowSatWorkBeforeSunKeys.add(makeAssignmentKey(willingOnSat[i].id, satKey));
        }
      }
    }
  }

  // =========================================================================
  // STEP 2: Per-Shift Staggered Weekday-Off Slots + Preferred & Consecutive Off Days!
  // Employees with explicit `preferredOffWeekdays` are placed FIRST so teammates stagger around them.
  // =========================================================================
  const weekdayOffRotation = [2, 3, 4, 1, 5]; // Ter, Qua, Qui, Seg, Sex (keeps Saturday covered by default!)
  const assignedWeekdayOff = new Map<string, number>();
  const assignedOffSequence = new Map<string, number[]>();
  const teamOffLoadByShift = new Map<string, Map<number, number>>();

  const getTeamLoadMap = (shiftKey: string) => {
    let m = teamOffLoadByShift.get(shiftKey);
    if (!m) {
      m = new Map<number, number>();
      for (const d of [1, 2, 3, 4, 5, 6]) m.set(d, 0);
      teamOffLoadByShift.set(shiftKey, m);
    }
    return m;
  };

  // Place employees with explicit off-day preferences first so others stagger cleanly around them
  const step2Order = [...orderedEmployees].sort((a, b) => {
    const aHasPref = (a.preferredOffWeekdays?.length ?? 0) > 0 ? 0 : a.preferConsecutiveOffDays ? 1 : 2;
    const bHasPref = (b.preferredOffWeekdays?.length ?? 0) > 0 ? 0 : b.preferConsecutiveOffDays ? 1 : 2;
    return aHasPref - bHasPref;
  });

  step2Order.forEach((emp) => {
    const shiftKey = emp.preferredShiftId || '__default__';
    const loadMap = getTeamLoadMap(shiftKey);

    const partnerIds = new Set<string>();
    if (respectCovers) {
      if (emp.coveredByEmployeeId) partnerIds.add(emp.coveredByEmployeeId);
      for (const other of orderedEmployees) {
        if (other.coveredByEmployeeId === emp.id) partnerIds.add(other.id);
      }
    }
    if (respectLinks) {
      for (const other of orderedEmployees) {
        const oLinks = activeLinksByEmp.get(other.id) ?? [];
        if (oLinks.length >= 2 && oLinks.includes(emp.id)) {
          for (const coId of oLinks) {
            if (coId !== emp.id) partnerIds.add(coId);
          }
        }
      }
    }
    const partnerDays = new Set<number>();
    for (const pid of partnerIds) {
      const pd = assignedWeekdayOff.get(pid);
      if (pd !== undefined) partnerDays.add(pd);
    }

    const prefAll = emp.preferredOffWeekdays ?? [];
    const prefersSunOff = prefAll.includes(0);
    const prefMonSat = prefAll.filter((d) => d >= 1 && d <= 6);
    const wantsConsecutive = Boolean(emp.preferConsecutiveOffDays);

    // Order preferred Mon–Sat days: if Sunday is also preferred (or consecutive offs wanted),
    // put Monday (1) or Saturday (6) first so it pairs directly with Sunday off!
    const orderedPrefMonSat = [...prefMonSat].sort((a, b) => {
      if (prefersSunOff || wantsConsecutive) {
        const aAdjSun = a === 1 ? 0 : a === 6 ? 1 : 2;
        const bAdjSun = b === 1 ? 0 : b === 6 ? 1 : 2;
        if (aAdjSun !== bAdjSun) return aAdjSun - bAdjSun;
      }
      return a - b;
    });

    const seq: number[] = [];
    for (const d of orderedPrefMonSat) {
      if (seq.length < 3 && !seq.includes(d)) {
        seq.push(d);
      }
    }

    // Fill remaining slots up to 3 from Mon–Fri (keeping Saturday covered unless explicitly chosen above)
    while (seq.length < 3) {
      const slot = seq.length;
      const candidates = weekdayOffRotation
        .filter((d) => !seq.includes(d))
        .sort((a, b) => {
          // If slot 0 and employee prefers Sunday off + consecutive offs, prefer Monday (1) to pair with Sunday!
          if (slot === 0 && (prefersSunOff || wantsConsecutive) && a !== b) {
            if (a === 1 && (loadMap.get(1) ?? 0) <= (loadMap.get(b) ?? 0) + 6) return -1;
            if (b === 1 && (loadMap.get(1) ?? 0) <= (loadMap.get(a) ?? 0) + 6) return 1;
          }

          // If consecutive offs are preferred and we already have a chosen day, prefer an adjacent weekday!
          if (wantsConsecutive && seq.length > 0) {
            const aAdj = seq.some((s) => Math.abs(a - s) === 1) ? 0 : 1;
            const bAdj = seq.some((s) => Math.abs(b - s) === 1) ? 0 : 1;
            if (aAdj !== bAdj) return aAdj - bAdj;
          }

          const aPartner = slot === 0 && partnerDays.has(a) ? 1 : 0;
          const bPartner = slot === 0 && partnerDays.has(b) ? 1 : 0;
          if (aPartner !== bPartner) return aPartner - bPartner;

          const loadDiff = (loadMap.get(a) ?? 0) - (loadMap.get(b) ?? 0);
          if (loadDiff !== 0) return loadDiff;

          if (!wantsConsecutive && seq.length > 0) {
            const distA = Math.abs(a - seq[0]);
            const distB = Math.abs(b - seq[0]);
            if (distA !== distB) return distB - distA;
          }
          return weekdayOffRotation.indexOf(a) - weekdayOffRotation.indexOf(b);
        });
      const chosen = candidates[0] ?? weekdayOffRotation[slot % weekdayOffRotation.length];
      seq.push(chosen);
    }

    // Record team load weights so subsequent colleagues on the same shift stagger around these off days
    seq.forEach((chosen, slot) => {
      const isExplicitPref = prefMonSat.includes(chosen);
      const weight =
        slot === 0
          ? isExplicitPref
            ? 14
            : 10
          : slot === 1 && (emp.defaultPattern === '5x2' || emp.defaultPattern === '4x3' || isExplicitPref)
            ? 8
            : slot === 2 && emp.defaultPattern === '4x3'
              ? 4
              : 1;
      loadMap.set(chosen, (loadMap.get(chosen) ?? 0) + weight);
    });

    assignedWeekdayOff.set(emp.id, seq[0]);
    assignedOffSequence.set(emp.id, seq);
  });

  // =========================================================================
  // STEP 3: Chronological Day-by-Day Scheduling (Independent first, then Multi-Linked!)
  // Enforces strict chronological workload cutoff BEFORE assigning each day!
  // =========================================================================
  const weekUsedByEmp = new Map<string, Map<string, number>>();
  const monthUsedByEmp = new Map<string, Map<string, number>>();
  const lockedWeeksByEmp = new Map<string, Map<string, string>>();
  const lockedMonthsByEmp = new Map<string, Map<string, string>>();
  const offReasonByEmpDate = new Map<string, string>();

  let scheduledWorkShifts = 0;
  let scheduledOffDays = 0;

  const violatesRestFromPreviousDay = (empId: string, date: Date, nextShift: ShiftType): boolean => {
    if (minRestHours <= 0) return false;
    const prevKey = toDateKey(addDays(date, -1));
    const prevAsg = nextAssignments[makeAssignmentKey(empId, prevKey)];
    if (!isWorkingAssignment(prevAsg, shiftMap) || !prevAsg?.shiftId) return false;
    const prevShift = shiftMap.get(prevAsg.shiftId);
    if (!prevShift) return false;
    const pStart = parseTimeToMinutes(prevAsg.customStartTime ?? prevShift.startTime);
    const pEnd = parseTimeToMinutes(prevAsg.customEndTime ?? prevShift.endTime);
    const nStart = parseTimeToMinutes(nextShift.startTime);
    if (pStart === null || pEnd === null || nStart === null) return false;
    const prevEndAbs = pEnd <= pStart ? pEnd + 24 * 60 : pEnd;
    const nextStartAbs = 24 * 60 + nStart;
    const rest = nextStartAbs - prevEndAbs;
    return rest >= 0 && rest < minRestHours * 60;
  };

  const violatesRestIntoNextDay = (empId: string, date: Date, currentShift: ShiftType): boolean => {
    if (minRestHours <= 0) return false;
    const nextKey = toDateKey(addDays(date, 1));
    const nextAsg = nextAssignments[makeAssignmentKey(empId, nextKey)];
    if (!isWorkingAssignment(nextAsg, shiftMap) || !nextAsg?.shiftId) return false;
    const nextShift = shiftMap.get(nextAsg.shiftId);
    if (!nextShift) return false;
    const cStart = parseTimeToMinutes(currentShift.startTime);
    const cEnd = parseTimeToMinutes(currentShift.endTime);
    const nStart = parseTimeToMinutes(nextAsg.customStartTime ?? nextShift.startTime);
    if (cStart === null || cEnd === null || nStart === null) return false;
    const curEndAbs = cEnd <= cStart ? cEnd + 24 * 60 : cEnd;
    const nextStartAbs = 24 * 60 + nStart;
    const rest = nextStartAbs - curEndAbs;
    return rest >= 0 && rest < minRestHours * 60;
  };

  const wouldExceedConsecutive = (empId: string, date: Date): boolean => {
    if (maxConsecutiveDays <= 0) return false;
    let before = 0;
    for (let i = 1; i <= maxConsecutiveDays; i++) {
      if (isWorkingAssignment(nextAssignments[makeAssignmentKey(empId, toDateKey(addDays(date, -i)))], shiftMap)) {
        before++;
      } else {
        break;
      }
    }
    let after = 0;
    for (let i = 1; i <= maxConsecutiveDays; i++) {
      if (isWorkingAssignment(nextAssignments[makeAssignmentKey(empId, toDateKey(addDays(date, i)))], shiftMap)) {
        after++;
      } else {
        break;
      }
    }
    return before + 1 + after > maxConsecutiveDays;
  };

  const reqMorningForPick = Math.max(1, minMorningStaff || 1);
  const reqAfternoonForPick = Math.max(1, minAfternoonStaff || 1);

  for (const emp of orderedEmployees) {
    const linkIds = activeLinksByEmp.get(emp.id) ?? [];
    const allowedShifts = getAllowedWorkShifts(emp);
    const workedSundaysSet = workedSundaysByEmp.get(emp.id)!;
    const { weeklyLimit, monthlyLimit } = empLimits.get(emp.id)!;
    const compWeekday = assignedWeekdayOff.get(emp.id) ?? 2;
    const offSeq = assignedOffSequence.get(emp.id) ?? [2, 4, 5];

    const weekUsed = new Map<string, number>();
    const monthUsed = new Map<string, number>();
    const lockedWeeks = new Map<string, string>();
    const lockedMonths = new Map<string, string>();
    weekUsedByEmp.set(emp.id, weekUsed);
    monthUsedByEmp.set(emp.id, monthUsed);
    lockedWeeksByEmp.set(emp.id, lockedWeeks);
    lockedMonthsByEmp.set(emp.id, lockedMonths);

    const visitedWeeks = new Set<string>();
    for (const d of dates) {
      const wk = getWeekKey(d);
      if (!visitedWeeks.has(wk)) {
        visitedWeeks.add(wk);
        const wStart = startOfWeek(d, settings.weekStartsOn);
        let outsideMins = 0;
        for (let i = 0; i < 7; i++) {
          const wd = addDays(wStart, i);
          const wdk = toDateKey(wd);
          if (!periodDateKeySet.has(wdk)) {
            outsideMins += getAssignmentMinutes(nextAssignments[makeAssignmentKey(emp.id, wdk)], shiftMap);
          }
        }
        weekUsed.set(wk, outsideMins);
      }
    }

    const visitedMonths = new Set<string>();
    for (const d of dates) {
      const mk = getMonthKey(d);
      if (!visitedMonths.has(mk)) {
        visitedMonths.add(mk);
        const year = d.getFullYear();
        const month = d.getMonth();
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        let outsideMonthMins = 0;
        for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
          const md = new Date(year, month, dayNum, 12, 0, 0, 0);
          const mdk = toDateKey(md);
          if (!periodDateKeySet.has(mdk) && mdk < dateKeys[0]) {
            outsideMonthMins += getAssignmentMinutes(nextAssignments[makeAssignmentKey(emp.id, mdk)], shiftMap);
          }
        }
        monthUsed.set(mk, outsideMonthMins);
      }
    }

    let consecutiveStreak = 0;
    const firstDate = dates[0];
    for (let back = 1; back <= 14; back++) {
      const prevKey = toDateKey(addDays(firstDate, -back));
      if (isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, prevKey)], shiftMap)) {
        consecutiveStreak += 1;
      } else {
        break;
      }
    }

    const weekHasWorkedSunday = new Map<string, boolean>();
    for (const d of dates) {
      if (d.getDay() === 0 && workedSundaysSet.has(toDateKey(d))) {
        weekHasWorkedSunday.set(getWeekKey(d), true);
      }
    }

    const needsSaturdayOffForRest = needsSatOffByEmp.get(emp.id) ?? false;

    dates.forEach((date, dayIdx) => {
      const dk = toDateKey(date);
      const aKey = makeAssignmentKey(emp.id, dk);
      const existing = nextAssignments[aKey];
      const wk = getWeekKey(date);
      const mk = getMonthKey(date);
      const dow = date.getDay();
      const isSunday = dow === 0;

      if (!overwriteExisting && existing) {
        const mins = getAssignmentMinutes(existing, shiftMap);
        const works = isWorkingAssignment(existing, shiftMap);
        if (works) {
          const nextW = (weekUsed.get(wk) ?? 0) + mins;
          const nextM = (monthUsed.get(mk) ?? 0) + mins;
          weekUsed.set(wk, nextW);
          monthUsed.set(mk, nextM);
          if (respectWorkloadLimit && nextW >= weeklyLimit && !lockedWeeks.has(wk)) {
            lockedWeeks.set(wk, dk);
          }
          if (respectWorkloadLimit && nextM >= monthlyLimit && !lockedMonths.has(mk)) {
            lockedMonths.set(mk, dk);
          }
          consecutiveStreak += 1;
        } else {
          consecutiveStreak = 0;
          offReasonByEmpDate.set(aKey, 'folga já preenchida anteriormente');
        }
        return;
      }

      let dayShift = getShiftForEmpOnDay(emp, isSunday);
      let shouldWork = true;
      let offReason = '';

      // 1) PRE-SCHEDULING CHRONOLOGICAL WORKLOAD LOCK
      if (respectWorkloadLimit) {
        const curWeek = weekUsed.get(wk) ?? 0;
        const curMonth = monthUsed.get(mk) ?? 0;
        if (lockedMonths.has(mk)) {
          shouldWork = false;
          offReason = `bloqueado a partir de ${shortDate(lockedMonths.get(mk)!)} por atingir carga horária mensal (${Math.round(monthlyLimit / 60)}h)`;
        } else if (lockedWeeks.has(wk)) {
          shouldWork = false;
          offReason = `bloqueado a partir de ${shortDate(lockedWeeks.get(wk)!)} por atingir carga horária semanal (${Math.round(weeklyLimit / 60)}h)`;
        } else if (curMonth >= monthlyLimit) {
          shouldWork = false;
          lockedMonths.set(mk, dk);
          offReason = `bloqueado a partir de ${shortDate(dk)} por atingir carga horária mensal (${Math.round(monthlyLimit / 60)}h)`;
        } else if (curWeek >= weeklyLimit) {
          shouldWork = false;
          lockedWeeks.set(wk, dk);
          offReason = `bloqueado a partir de ${shortDate(dk)} por atingir carga horária semanal (${Math.round(weeklyLimit / 60)}h)`;
        }
      }

      // 2) DYNAMIC SHIFT SELECTION FOR FLEXIBLE MULTI-SHIFT EMPLOYEES & COMPANION LINK CHECK
      if (shouldWork && !isSunday && allowedShifts.length > 1 && (!respectLinks || linkIds.length === 0)) {
        const tomorrowKey = toDateKey(addDays(date, 1));
        const worksTomorrowSunday = dow === 6 && workedSundaysSet.has(tomorrowKey);
        const sunShift = getShiftForEmpOnDay(emp, true);
        const satSafeShift = allowedShifts.find((s) => !shiftsViolateRest(s, sunShift));

        // If working Sunday later this week, check if an upcoming planned day off exists between today and Saturday.
        // Once past the weekly off (no day off before Saturday), staying on `satSafeShift` (Manhã) prevents
        // getting trapped on Tarde -> Saturday OFF before Sunday 06:00!
        const sundayLaterThisWeek = weekHasWorkedSunday.get(wk) && dow >= 1 && dow <= 6;
        const hasUpcomingOffBeforeSat =
          sundayLaterThisWeek && compWeekday > dow && compWeekday < 6;
        const shouldStaySatSafe = sundayLaterThisWeek && !hasUpcomingOffBeforeSat && Boolean(satSafeShift);

        const safeShifts = allowedShifts.filter((s) => {
          if (violatesRestFromPreviousDay(emp.id, date, s)) return false;
          if (worksTomorrowSunday && shiftsViolateRest(s, sunShift)) return false;
          return true;
        });

        const candidateShifts =
          safeShifts.length > 0 ? safeShifts : canUseReducedRest(emp) ? [...allowedShifts] : [];

        if (candidateShifts.length === 0) {
          shouldWork = false;
          offReason = `folga para cumprir ${minRestHours}h de descanso entre turnos`;
        } else {
          const countAssignedShift = (sid: string) =>
            activeEmployees.filter((o) => nextAssignments[makeAssignmentKey(o.id, dk)]?.shiftId === sid).length;

          candidateShifts.sort((a, b) => {
            if (shouldStaySatSafe && satSafeShift) {
              const aTrapsSat = shiftsViolateRest(a, satSafeShift) ? 1 : 0;
              const bTrapsSat = shiftsViolateRest(b, satSafeShift) ? 1 : 0;
              if (aTrapsSat !== bTrapsSat) return aTrapsSat - bTrapsSat;
            }
            const needOf = (s: ShiftType) => {
              const cur = countAssignedShift(s.id);
              if (s.id === morningShiftId) return Math.max(0, reqMorningForPick - cur);
              if (s.id === afternoonShiftId) return Math.max(0, reqAfternoonForPick - cur);
              return 0;
            };
            const needDiff = needOf(b) - needOf(a);
            if (needDiff !== 0) return needDiff;
            const prefDiff = (a.id === emp.preferredShiftId ? 0 : 1) - (b.id === emp.preferredShiftId ? 0 : 1);
            if (prefDiff !== 0) return prefDiff;
            return countAssignedShift(a.id) - countAssignedShift(b.id);
          });
          dayShift = candidateShifts[0];
        }
      }

      if (shouldWork && respectLinks && linkIds.length > 0) {
        const companionNames = linkIds.map((id) => empById.get(id)?.name ?? id).join(' ou ');
        if (isSunday) {
          if (!workedSundaysSet.has(dk)) {
            shouldWork = false;
            offReason = 'folga de domingo';
          } else if (!emp.flexibleSundayLink) {
            const anyCompWorkingSun = linkIds.some((cid) =>
              isWorkingAssignment(nextAssignments[makeAssignmentKey(cid, dk)], shiftMap)
            );
            if (!anyCompWorkingSun) {
              shouldWork = false;
              offReason = `nenhuma acompanhante (${companionNames}) ficou escalada neste domingo`;
            }
          }
        } else {
          const workingCompShifts: ShiftType[] = [];
          const fallbackCompShifts: ShiftType[] = [];
          for (const cid of linkIds) {
            const cAsg = nextAssignments[makeAssignmentKey(cid, dk)];
            if (isWorkingAssignment(cAsg, shiftMap) && cAsg?.shiftId) {
              const s = shiftMap.get(cAsg.shiftId);
              if (s) {
                if (!violatesRestFromPreviousDay(emp.id, date, s)) {
                  workingCompShifts.push(s);
                } else if (canUseReducedRest(emp)) {
                  fallbackCompShifts.push(s);
                }
              }
            }
          }
          const usableCompShifts = workingCompShifts.length > 0 ? workingCompShifts : fallbackCompShifts;
          if (usableCompShifts.length === 0) {
            shouldWork = false;
            offReason = `nenhuma acompanhante (${companionNames}) em turno compatível com ${minRestHours}h de descanso`;
          } else {
            const matchingPreferred = usableCompShifts.find((s) => s.id === emp.preferredShiftId);
            const matchingAllowed = usableCompShifts.find((s) => allowedShifts.some((a) => a.id === s.id));
            dayShift = matchingPreferred ?? matchingAllowed ?? usableCompShifts[0];
          }
        }
      }

      // 3) Standard rest, Sunday, and pattern rules
      if (shouldWork) {
        const tomorrowKey = toDateKey(addDays(date, 1));
        const worksTomorrowSunday = dow === 6 && workedSundaysSet.has(tomorrowKey);
        const satKeyOfThisWeek = toDateKey(
          addDays(startOfWeek(date, settings.weekStartsOn), settings.weekStartsOn === 1 ? 5 : 6)
        );
        const thisWeekSatAllowed = allowSatWorkBeforeSunKeys.has(makeAssignmentKey(emp.id, satKeyOfThisWeek));
        const effectiveCompWeekday =
          needsSaturdayOffForRest && weekHasWorkedSunday.get(wk) && !thisWeekSatAllowed ? 6 : compWeekday;

        const wStart = startOfWeek(date, settings.weekStartsOn);
        const prevSundayKey = toDateKey(addDays(wStart, settings.weekStartsOn === 1 ? -1 : -7));
        const workedImmediatelyPriorSunday =
          workedSundaysSet.has(prevSundayKey) ||
          isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, prevSundayKey)], shiftMap);
        const needsMidweekBreakAfterSunday =
          !weekHasWorkedSunday.get(wk) &&
          maxConsecutiveDays > 0 &&
          (maxConsecutiveDays <= 5 || (workedImmediatelyPriorSunday && maxConsecutiveDays <= 6));
        const empPrefOffs = emp.preferredOffWeekdays ?? [];
        const safeMidweekOffDay =
          compWeekday === 6 && !empPrefOffs.includes(6)
            ? 3
            : emp.preferConsecutiveOffDays && !workedImmediatelyPriorSunday && empPrefOffs.length === 0
              ? 1
              : compWeekday;

        // Check Saturday rest dynamically against the actual `dayShift` chosen!
        const satRestConflict = (() => {
          if (!worksTomorrowSunday || minRestHours <= 0) return false;
          if (allowSatWorkBeforeSunKeys.has(aKey)) return false;
          const sStart = parseTimeToMinutes(dayShift.startTime);
          const sEnd = parseTimeToMinutes(dayShift.endTime);
          const suStart = parseTimeToMinutes(getShiftForEmpOnDay(emp, true).startTime);
          if (sStart === null || sEnd === null || suStart === null) return false;
          const endAbs = sEnd <= sStart ? sEnd + 24 * 60 : sEnd;
          const rest = 24 * 60 + suStart - endAbs;
          return rest >= 0 && rest < minRestHours * 60;
        })();

        if (isSunday) {
          shouldWork = workedSundaysSet.has(dk);
          if (!shouldWork) offReason = 'folga de domingo';
        } else if (satRestConflict) {
          shouldWork = false;
          offReason = `folga no sábado para cumprir ${minRestHours}h de descanso antes do domingo às ${getShiftForEmpOnDay(emp, true).startTime}`;
        } else if (emp.defaultPattern === '5x2') {
          // 5x2 in a 7-day bakery: 2 days off per week staggered across team (keeps Saturday covered!)
          const worksSunThisWeek = Boolean(weekHasWorkedSunday.get(wk));
          const satOffThisWeek = needsSaturdayOffForRest && !thisWeekSatAllowed;
          const offDaysNeededMonSat = worksSunThisWeek ? (satOffThisWeek ? 1 : 2) : 1;
          const plannedOffDows = offSeq.slice(0, offDaysNeededMonSat);
          if (plannedOffDows.includes(dow)) {
            shouldWork = false;
            offReason = 'folga da escala 5x2 (2 folgas/semana)';
          }
        } else if (emp.defaultPattern === '4x3') {
          // 4x3 in a 7-day bakery: 3 days off per week staggered across team
          const worksSunThisWeek = Boolean(weekHasWorkedSunday.get(wk));
          const satOffThisWeek = needsSaturdayOffForRest && !thisWeekSatAllowed;
          const offDaysNeededMonSat = worksSunThisWeek ? (satOffThisWeek ? 2 : 3) : 2;
          const plannedOffDows = offSeq.slice(0, offDaysNeededMonSat);
          if (plannedOffDows.includes(dow)) {
            shouldWork = false;
            offReason = 'folga da escala 4x3 (3 folgas/semana)';
          }
        } else if (needsMidweekBreakAfterSunday && dow === safeMidweekOffDay) {
          shouldWork = false;
          offReason = `folga semanal para não ultrapassar ${maxConsecutiveDays} dias seguidos`;
        } else if (emp.defaultPattern === '12x36') {
          shouldWork = (dayIdx + (assignedWeekdayOff.get(emp.id) ?? 0)) % 2 === 0;
          if (!shouldWork) offReason = 'folga 12x36';
        } else {
          if (linkIds.length === 1 && !emp.flexibleSundayLink && maxConsecutiveDays >= 6) {
            // Already off whenever anchor is off
          } else if (weekHasWorkedSunday.get(wk) && dow === effectiveCompWeekday) {
            shouldWork = false;
            offReason = 'folga semanal compensatória do domingo trabalhado';
          } else if (
            weekHasWorkedSunday.get(wk) &&
            maxConsecutiveDays > 0 &&
            effectiveCompWeekday >= 1 &&
            7 - effectiveCompWeekday > maxConsecutiveDays &&
            dow === Math.min(5, effectiveCompWeekday + Math.max(2, maxConsecutiveDays - 2))
          ) {
            // Preserve Monday off (e.g. Sun+Mon consecutive!) while preventing Tue..Sun from exceeding maxConsecutiveDays and dropping Sunday!
            shouldWork = false;
            offReason = `folga intermediária para manter domingo trabalhado dentro de ${maxConsecutiveDays} dias seguidos`;
          }
        }
      }

      if (shouldWork && !canUseReducedRest(emp) && violatesRestFromPreviousDay(emp.id, date, dayShift)) {
        shouldWork = false;
        offReason = `folga para cumprir ${minRestHours}h de descanso após o turno anterior`;
      }

      if (shouldWork && maxConsecutiveDays > 0 && consecutiveStreak >= maxConsecutiveDays) {
        shouldWork = false;
        offReason = `atingiu o limite de ${maxConsecutiveDays} dias seguidos sem folga`;
      }

      // 4) PRE-ASSIGNMENT WORKLOAD CHECK: if today's shift would exceed limit, LOCK from today onward!
      const dayShiftMinutes = getShiftTypeMinutes(dayShift);
      if (shouldWork && respectWorkloadLimit) {
        const curWeek = weekUsed.get(wk) ?? 0;
        const curMonth = monthUsed.get(mk) ?? 0;

        if (curMonth + dayShiftMinutes > monthlyLimit) {
          shouldWork = false;
          lockedMonths.set(mk, dk);
          offReason = `bloqueado a partir de ${shortDate(dk)} (já tem ${Math.round(curMonth / 60)}h/${Math.round(monthlyLimit / 60)}h no mês)`;
        } else if (curWeek + dayShiftMinutes > weeklyLimit) {
          shouldWork = false;
          lockedWeeks.set(wk, dk);
          offReason = `bloqueado a partir de ${shortDate(dk)} (já tem ${Math.round(curWeek / 60)}h/${Math.round(weeklyLimit / 60)}h na semana)`;
        }
      }

      if (shouldWork) {
        nextAssignments[aKey] = { shiftId: dayShift.id };
        weekUsed.set(wk, (weekUsed.get(wk) ?? 0) + dayShiftMinutes);
        monthUsed.set(mk, (monthUsed.get(mk) ?? 0) + dayShiftMinutes);
        consecutiveStreak += 1;
        scheduledWorkShifts += 1;
      } else {
        if (offShiftId) {
          nextAssignments[aKey] = { shiftId: offShiftId };
          scheduledOffDays += 1;
        } else {
          delete nextAssignments[aKey];
        }
        offReasonByEmpDate.set(aKey, offReason || 'folga');
        consecutiveStreak = 0;
      }
    });
  }

  // =========================================================================
  // STEP 3b: Sunday Rescue Pass (if workload lock dropped someone from a Sunday)
  // =========================================================================
  for (const date of dates) {
    if (date.getDay() !== 0) continue;
    const dk = toDateKey(date);
    const wk = getWeekKey(date);
    const mk = getMonthKey(date);

    const countSunWorking = () =>
      activeEmployees.filter((emp) => isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, dk)], shiftMap))
        .length;

    while (countSunWorking() < targetSundayHeadcount) {
      const monthSundays = sundaysByMonth.get(mk) ?? [];
      const maxSundaysWorkable = Math.max(0, monthSundays.length - Math.max(0, minSundaysOffPerMonth));
      const prevSunKey = toDateKey(addDays(date, -7));
      const nextSunKey = toDateKey(addDays(date, 7));

      const candidates = orderedEmployees
        .filter((emp) => !isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, dk)], shiftMap))
        .filter((emp) => !wouldExceedConsecutive(emp.id, date))
        .filter((emp) => {
          if (respectWorkloadLimit) {
            if (lockedWeeksByEmp.get(emp.id)?.has(wk) || lockedMonthsByEmp.get(emp.id)?.has(mk)) return false;
            const sMins = getShiftTypeMinutes(getShiftForEmpOnDay(emp, true));
            const { weeklyLimit, monthlyLimit } = empLimits.get(emp.id) ?? {
              weeklyLimit: Infinity,
              monthlyLimit: Infinity,
            };
            const wUsed = weekUsedByEmp.get(emp.id)?.get(wk) ?? 0;
            const mUsed = monthUsedByEmp.get(emp.id)?.get(mk) ?? 0;
            if (wUsed + sMins > weeklyLimit || mUsed + sMins > monthlyLimit) return false;
          }
          if (respectLinks) {
            const sunShiftId = getShiftForEmpOnDay(emp, true).id;
            const comp = checkCompanionSatisfied(emp, dk, sunShiftId, nextAssignments, activeEmployees, shiftMap);
            if (!comp.ok) return false;
          }
          if (
            noConsecutiveSundays &&
            (isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, prevSunKey)], shiftMap) ||
              isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, nextSunKey)], shiftMap))
          ) {
            return false;
          }
          const workedThisMonth = monthSundays.filter((sk) =>
            isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, sk)], shiftMap)
          ).length;
          if (workedThisMonth >= maxSundaysWorkable) return false;

          const satKey = toDateKey(addDays(date, -1));
          if (
            !canUseReducedRest(emp) &&
            needsSatOffByEmp.get(emp.id) &&
            isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, satKey)], shiftMap)
          ) {
            return false;
          }
          return true;
        })
        .sort((a, b) => {
          const satKey = toDateKey(addDays(date, -1));
          const aSatRest =
            needsSatOffByEmp.get(a.id) &&
            isWorkingAssignment(nextAssignments[makeAssignmentKey(a.id, satKey)], shiftMap)
              ? 1
              : 0;
          const bSatRest =
            needsSatOffByEmp.get(b.id) &&
            isWorkingAssignment(nextAssignments[makeAssignmentKey(b.id, satKey)], shiftMap)
              ? 1
              : 0;
          return aSatRest - bSatRest || (weekUsedByEmp.get(a.id)?.get(wk) ?? 0) - (weekUsedByEmp.get(b.id)?.get(wk) ?? 0);
        });

      if (candidates.length === 0) break;
      const pick = candidates[0];
      const sunShift = getShiftForEmpOnDay(pick, true);
      const sunShiftMins = getShiftTypeMinutes(sunShift);
      nextAssignments[makeAssignmentKey(pick.id, dk)] = { shiftId: sunShift.id };
      weekUsedByEmp.get(pick.id)?.set(wk, (weekUsedByEmp.get(pick.id)?.get(wk) ?? 0) + sunShiftMins);
      monthUsedByEmp.get(pick.id)?.set(mk, (monthUsedByEmp.get(pick.id)?.get(mk) ?? 0) + sunShiftMins);
      scheduledWorkShifts += 1;
      if (scheduledOffDays > 0) scheduledOffDays -= 1;
    }
  }

  // =========================================================================
  // STEP 4: Enforce Day-Off Cover Rules ("Quando X estiver de folga, Y cobre")
  // =========================================================================
  let coverAssignmentsCount = 0;
  if (respectCovers) {
    for (const date of dates) {
      const dk = toDateKey(date);
      const isSunday = date.getDay() === 0;
      const wk = getWeekKey(date);
      const mk = getMonthKey(date);

      for (const absentEmp of orderedEmployees) {
        if (!absentEmp.coveredByEmployeeId) continue;
        const coverEmp = empById.get(absentEmp.coveredByEmployeeId);
        if (!coverEmp || coverEmp.id === absentEmp.id) continue;

        const absentWorks = isWorkingAssignment(nextAssignments[makeAssignmentKey(absentEmp.id, dk)], shiftMap);
        if (absentWorks) continue;

        const coverShiftId = getCoverShiftId(absentEmp, dk, shiftTypes, settings);
        const coverShift = shiftMap.get(coverShiftId);
        if (!coverShift) continue;

        if (respectLinks) {
          const comp = checkCompanionSatisfied(coverEmp, dk, coverShiftId, nextAssignments, activeEmployees, shiftMap);
          if (!comp.ok) continue;
        }

        const curCoverAssignment = nextAssignments[makeAssignmentKey(coverEmp.id, dk)];
        const curCoverWorks = isWorkingAssignment(curCoverAssignment, shiftMap);

        if (!curCoverWorks && wouldExceedConsecutive(coverEmp.id, date)) {
          continue;
        }

        if (isSunday && !curCoverWorks) {
          const prevSunKey = toDateKey(addDays(date, -7));
          const nextSunKey = toDateKey(addDays(date, 7));
          if (
            noConsecutiveSundays &&
            (isWorkingAssignment(nextAssignments[makeAssignmentKey(coverEmp.id, prevSunKey)], shiftMap) ||
              isWorkingAssignment(nextAssignments[makeAssignmentKey(coverEmp.id, nextSunKey)], shiftMap))
          ) {
            continue;
          }
        }

        const coverShiftMins = getShiftTypeMinutes(coverShift);
        const existingCoverMins = getAssignmentMinutes(curCoverAssignment, shiftMap);
        const deltaMins = coverShiftMins - existingCoverMins;
        const { weeklyLimit, monthlyLimit } = empLimits.get(coverEmp.id) ?? {
          weeklyLimit: Infinity,
          monthlyLimit: Infinity,
        };
        const cWeekUsed = weekUsedByEmp.get(coverEmp.id)?.get(wk) ?? 0;
        const cMonthUsed = monthUsedByEmp.get(coverEmp.id)?.get(mk) ?? 0;

        if (respectWorkloadLimit) {
          if (lockedWeeksByEmp.get(coverEmp.id)?.has(wk) || lockedMonthsByEmp.get(coverEmp.id)?.has(mk)) continue;
          if (deltaMins > 0 && (cWeekUsed + deltaMins > weeklyLimit || cMonthUsed + deltaMins > monthlyLimit)) continue;
        }

        if (!curCoverWorks || curCoverAssignment?.shiftId !== coverShiftId) {
          nextAssignments[makeAssignmentKey(coverEmp.id, dk)] = {
            shiftId: coverShiftId,
            note: `Cobrindo ${absentEmp.name}`,
          };
          weekUsedByEmp.get(coverEmp.id)?.set(wk, cWeekUsed + deltaMins);
          monthUsedByEmp.get(coverEmp.id)?.set(mk, cMonthUsed + deltaMins);
          if (!curCoverWorks) {
            scheduledWorkShifts += 1;
            if (scheduledOffDays > 0) scheduledOffDays -= 1;
          }
          coverAssignmentsCount += 1;
        }
      }
    }
  }

  // =========================================================================
  // STEP 5: Per-Shift AND Total Mon–Sat Safety Net (Manhã + Tarde + Total)
  // =========================================================================
  const requiredMorning = Math.max(1, minMorningStaff || 1);
  const requiredAfternoon = Math.max(1, minAfternoonStaff || 1);
  const requiredTotalWeekday = Math.max(1, minWeekdayStaff || 1, requiredMorning + requiredAfternoon);

  const shiftTargets: Array<{ shiftId: string; required: number; label: string }> = [];
  if (morningShiftId && shiftMap.has(morningShiftId)) {
    shiftTargets.push({
      shiftId: morningShiftId,
      required: requiredMorning,
      label: shiftMap.get(morningShiftId)!.name,
    });
  }
  if (afternoonShiftId && shiftMap.has(afternoonShiftId) && afternoonShiftId !== morningShiftId) {
    shiftTargets.push({
      shiftId: afternoonShiftId,
      required: requiredAfternoon,
      label: shiftMap.get(afternoonShiftId)!.name,
    });
  }

  for (const date of dates) {
    const dk = toDateKey(date);
    const dow = date.getDay();
    if (dow === 0) continue;

    const wk = getWeekKey(date);
    const mk = getMonthKey(date);
    const tomorrowKey = toDateKey(addDays(date, 1));

    for (const target of shiftTargets) {
      const targetShift = shiftMap.get(target.shiftId)!;
      const targetShiftMins = getShiftTypeMinutes(targetShift);

      const countShiftToday = () =>
        activeEmployees.filter((emp) => nextAssignments[makeAssignmentKey(emp.id, dk)]?.shiftId === target.shiftId)
          .length;

      while (countShiftToday() < target.required) {
        const candidates = orderedEmployees
          .filter((emp) => !isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, dk)], shiftMap))
          .filter(
            (emp) =>
              !respectWorkloadLimit ||
              (!lockedWeeksByEmp.get(emp.id)?.has(wk) && !lockedMonthsByEmp.get(emp.id)?.has(mk))
          )
          .filter((emp) => !wouldExceedConsecutive(emp.id, date))
          .filter((emp) => {
            if (respectLinks) {
              const comp = checkCompanionSatisfied(emp, dk, target.shiftId, nextAssignments, activeEmployees, shiftMap);
              if (!comp.ok) return false;
            }
            const hasRestViolation =
              violatesRestFromPreviousDay(emp.id, date, targetShift) ||
              violatesRestIntoNextDay(emp.id, date, targetShift) ||
              (dow === 6 &&
                workedSundaysByEmp.get(emp.id)?.has(tomorrowKey) &&
                shiftsViolateRest(targetShift, getShiftForEmpOnDay(emp, true)));
            if (hasRestViolation && !canUseReducedRest(emp)) return false;
            return true;
          })
          .map((emp) => {
            const { weeklyLimit, monthlyLimit } = empLimits.get(emp.id) ?? {
              weeklyLimit: Infinity,
              monthlyLimit: Infinity,
            };
            const wUsed = weekUsedByEmp.get(emp.id)?.get(wk) ?? 0;
            const mUsed = monthUsedByEmp.get(emp.id)?.get(mk) ?? 0;
            const fitsLimit =
              !respectWorkloadLimit ||
              (wUsed + targetShiftMins <= weeklyLimit && mUsed + targetShiftMins <= monthlyLimit);
            const empAllowed = getAllowedWorkShifts(emp);
            const shiftPriority =
              emp.preferredShiftId === target.shiftId
                ? 0
                : empAllowed.some((s) => s.id === target.shiftId)
                  ? 1
                  : 2;
            const restPenalty =
              violatesRestFromPreviousDay(emp.id, date, targetShift) ||
              violatesRestIntoNextDay(emp.id, date, targetShift) ||
              (dow === 6 &&
                workedSundaysByEmp.get(emp.id)?.has(tomorrowKey) &&
                shiftsViolateRest(targetShift, getShiftForEmpOnDay(emp, true)))
                ? 1
                : 0;
            const prefOffPenalty = (emp.preferredOffWeekdays ?? []).includes(dow) ? 1 : 0;
            return { emp, wUsed, mUsed, fitsLimit, shiftPriority, restPenalty, prefOffPenalty };
          })
          .filter((c) => c.fitsLimit)
          .sort(
            (a, b) =>
              a.restPenalty - b.restPenalty ||
              a.prefOffPenalty - b.prefOffPenalty ||
              a.shiftPriority - b.shiftPriority ||
              a.wUsed - b.wUsed
          );

        if (candidates.length === 0) {
          // Try rebalancing an already-working flexible employee from a surplus shift on this day (respecting 11h rest!)
          const flexSwapCandidate = orderedEmployees.find((emp) => {
            const curAsg = nextAssignments[makeAssignmentKey(emp.id, dk)];
            if (!curAsg || curAsg.shiftId === target.shiftId || !isWorkingAssignment(curAsg, shiftMap)) return false;
            const empAllowed = getAllowedWorkShifts(emp);
            if (!empAllowed.some((s) => s.id === target.shiftId)) return false;
            if (violatesRestFromPreviousDay(emp.id, date, targetShift)) return false;
            if (violatesRestIntoNextDay(emp.id, date, targetShift)) return false;
            if (dow === 6 && workedSundaysByEmp.get(emp.id)?.has(tomorrowKey)) {
              if (shiftsViolateRest(targetShift, getShiftForEmpOnDay(emp, true))) return false;
            }
            // Ensure moving emp out of their current shift doesn't push that shift below its minimum!
            const curShiftId = curAsg.shiftId;
            const curShiftMin =
              curShiftId === morningShiftId
                ? requiredMorning
                : curShiftId === afternoonShiftId
                  ? requiredAfternoon
                  : 0;
            const curShiftCount = activeEmployees.filter(
              (o) => nextAssignments[makeAssignmentKey(o.id, dk)]?.shiftId === curShiftId
            ).length;
            if (curShiftCount - 1 < curShiftMin) return false;
            // Ensure no linked dependent is relying solely on emp in curShiftId
            if (respectLinks) {
              const wouldStrandDependent = activeEmployees.some((dep) => {
                if (dep.id === emp.id) return false;
                const depAsg = nextAssignments[makeAssignmentKey(dep.id, dk)];
                if (depAsg?.shiftId !== curShiftId) return false;
                const dLinks = activeLinksByEmp.get(dep.id) ?? [];
                if (!dLinks.includes(emp.id)) return false;
                return !dLinks.some(
                  (cid) => cid !== emp.id && nextAssignments[makeAssignmentKey(cid, dk)]?.shiftId === curShiftId
                );
              });
              if (wouldStrandDependent) return false;
            }
            return true;
          });

          if (!flexSwapCandidate) break;

          const prevMins = getAssignmentMinutes(nextAssignments[makeAssignmentKey(flexSwapCandidate.id, dk)], shiftMap);
          const delta = targetShiftMins - prevMins;
          nextAssignments[makeAssignmentKey(flexSwapCandidate.id, dk)] = { shiftId: target.shiftId };
          weekUsedByEmp
            .get(flexSwapCandidate.id)
            ?.set(wk, (weekUsedByEmp.get(flexSwapCandidate.id)?.get(wk) ?? 0) + delta);
          monthUsedByEmp
            .get(flexSwapCandidate.id)
            ?.set(mk, (monthUsedByEmp.get(flexSwapCandidate.id)?.get(mk) ?? 0) + delta);
          continue;
        }

        const best = candidates[0];
        nextAssignments[makeAssignmentKey(best.emp.id, dk)] = { shiftId: target.shiftId };
        weekUsedByEmp.get(best.emp.id)?.set(wk, best.wUsed + targetShiftMins);
        monthUsedByEmp.get(best.emp.id)?.set(mk, best.mUsed + targetShiftMins);
        scheduledWorkShifts += 1;
        if (scheduledOffDays > 0) scheduledOffDays -= 1;
      }
    }

    const countTotalToday = () =>
      activeEmployees.filter((emp) => isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, dk)], shiftMap))
        .length;

    while (countTotalToday() < requiredTotalWeekday) {
      const candidates = orderedEmployees
        .filter((emp) => !isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, dk)], shiftMap))
        .filter(
          (emp) =>
            !respectWorkloadLimit ||
            (!lockedWeeksByEmp.get(emp.id)?.has(wk) && !lockedMonthsByEmp.get(emp.id)?.has(mk))
        )
        .filter((emp) => !wouldExceedConsecutive(emp.id, date))
        .map((emp) => {
          const empAllowed = getAllowedWorkShifts(emp);
          let chosenShift = empAllowed.find(
            (s) =>
              !violatesRestFromPreviousDay(emp.id, date, s) &&
              !violatesRestIntoNextDay(emp.id, date, s) &&
              !(dow === 6 && workedSundaysByEmp.get(emp.id)?.has(tomorrowKey) && shiftsViolateRest(s, getShiftForEmpOnDay(emp, true)))
          );
          if (!chosenShift) return null;

          if (respectLinks) {
            const links = activeLinksByEmp.get(emp.id) ?? [];
            if (links.length > 0) {
              const compShifts = links
                .map((cid) => nextAssignments[makeAssignmentKey(cid, dk)]?.shiftId)
                .filter((sid): sid is string => Boolean(sid && shiftMap.get(sid)?.countsAsWork))
                .map((sid) => shiftMap.get(sid)!)
                .filter(
                  (s) =>
                    !violatesRestFromPreviousDay(emp.id, date, s) &&
                    !violatesRestIntoNextDay(emp.id, date, s)
                );
              if (compShifts.length === 0) return null;
              chosenShift =
                compShifts.find((s) => s.id === emp.preferredShiftId) ??
                compShifts.find((s) => empAllowed.some((a) => a.id === s.id)) ??
                compShifts[0];
            }
          }
          const sMins = getShiftTypeMinutes(chosenShift);
          const { weeklyLimit, monthlyLimit } = empLimits.get(emp.id) ?? {
            weeklyLimit: Infinity,
            monthlyLimit: Infinity,
          };
          const wUsed = weekUsedByEmp.get(emp.id)?.get(wk) ?? 0;
          const mUsed = monthUsedByEmp.get(emp.id)?.get(mk) ?? 0;
          const fitsLimit = !respectWorkloadLimit || (wUsed + sMins <= weeklyLimit && mUsed + sMins <= monthlyLimit);
          if (!fitsLimit) return null;
          return { emp, shift: chosenShift, sMins, wUsed, mUsed };
        })
        .filter((c): c is NonNullable<typeof c> => c !== null)
        .sort((a, b) => a.wUsed - b.wUsed);

      if (candidates.length === 0) break;

      const best = candidates[0];
      nextAssignments[makeAssignmentKey(best.emp.id, dk)] = { shiftId: best.shift.id };
      weekUsedByEmp.get(best.emp.id)?.set(wk, best.wUsed + best.sMins);
      monthUsedByEmp.get(best.emp.id)?.set(mk, best.mUsed + best.sMins);
      scheduledWorkShifts += 1;
      if (scheduledOffDays > 0) scheduledOffDays -= 1;
    }
  }

  // =========================================================================
  // STEP 5A: INDISPENSABLE Mon–Sat Morning & Afternoon Coverage Guarantee!
  // 1) Surplus-Day Off-Swap: moves a same-shift worker from a surplus day (> required)
  //    to a deficient day (< required) — preserves exact weekly/monthly hours (even if locked!).
  // 2) Open-Bakery Guard: ensures NO Mon–Sat EVER has 0 Morning OR 0 Afternoon
  //    (rebalancing from opposite shift or pulling an off employee when indispensable).
  // =========================================================================
  const wouldLeaveDependentAloneOnDate = (empId: string, dk: string, currentShiftId: string): boolean => {
    if (!respectLinks) return false;
    return activeEmployees.some((dep) => {
      if (dep.id === empId) return false;
      const depAsg = nextAssignments[makeAssignmentKey(dep.id, dk)];
      if (!depAsg || depAsg.shiftId !== currentShiftId || !isWorkingAssignment(depAsg, shiftMap)) return false;
      const dLinks = activeLinksByEmp.get(dep.id) ?? [];
      if (!dLinks.includes(empId)) return false;
      return !dLinks.some(
        (cid) => cid !== empId && nextAssignments[makeAssignmentKey(cid, dk)]?.shiftId === currentShiftId
      );
    });
  };

  // Pass 1: Surplus-Day Off-Swap (fixes 0/req and <req without changing anyone's total monthly hours!)
  for (let swapRound = 0; swapRound < 3; swapRound++) {
    let anySwapped = false;

    for (const date of dates) {
      if (date.getDay() === 0) continue;
      const dk = toDateKey(date);
      const wk = getWeekKey(date);
      const mk = getMonthKey(date);
      const tomorrowKey = toDateKey(addDays(date, 1));

      for (const target of shiftTargets) {
        const targetShift = shiftMap.get(target.shiftId)!;
        const targetShiftMins = getShiftTypeMinutes(targetShift);

        const countOnDate = (checkDk: string, sid: string) =>
          activeEmployees.filter((o) => nextAssignments[makeAssignmentKey(o.id, checkDk)]?.shiftId === sid).length;

        while (countOnDate(dk, target.shiftId) < target.required) {
          const isZeroEmergency = countOnDate(dk, target.shiftId) === 0;
          let bestSwap: {
            emp: Employee;
            donorDate: Date;
            donorDk: string;
            donorWk: string;
            donorMk: string;
            sameWeek: boolean;
            donorSurplus: number;
            shiftPref: number;
            restPen: number;
            prefOffPen: number;
            donorIsPrefOff: number;
          } | null = null;

          for (const emp of orderedEmployees) {
            if (isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, dk)], shiftMap)) continue;
            const empAllowed = getAllowedWorkShifts(emp);
            const isPref = emp.preferredShiftId === target.shiftId;
            const isAllowed = empAllowed.some((s) => s.id === target.shiftId);
            if (!isPref && !isAllowed) continue;

            if (respectLinks) {
              const comp = checkCompanionSatisfied(emp, dk, target.shiftId, nextAssignments, activeEmployees, shiftMap);
              if (!comp.ok) continue;
            }

            const hasRestViolation =
              violatesRestFromPreviousDay(emp.id, date, targetShift) ||
              violatesRestIntoNextDay(emp.id, date, targetShift) ||
              (date.getDay() === 6 &&
                workedSundaysByEmp.get(emp.id)?.has(tomorrowKey) &&
                shiftsViolateRest(targetShift, getShiftForEmpOnDay(emp, true)));
            if (hasRestViolation && !canUseReducedRest(emp)) continue;

            // Search for a donor Mon–Sat day in the same month where `emp` works `target.shiftId`
            // Normally requires donorCount > target.required; if `dk` has 0 people, allow any donor with >= 2 people!
            for (const donorDate of dates) {
              if (donorDate.getDay() === 0) continue;
              const donorDk = toDateKey(donorDate);
              if (donorDk === dk) continue;
              const donorMk = getMonthKey(donorDate);
              if (donorMk !== mk) continue;
              const donorAsg = nextAssignments[makeAssignmentKey(emp.id, donorDk)];
              if (!donorAsg || donorAsg.shiftId !== target.shiftId) continue;

              const donorCount = countOnDate(donorDk, target.shiftId);
              const minDonorKeep = isZeroEmergency ? 2 : target.required + 1;
              if (donorCount < minDonorKeep) continue;
              if (wouldLeaveDependentAloneOnDate(emp.id, donorDk, target.shiftId)) continue;

              const donorWk = getWeekKey(donorDate);
              const sameWeek = donorWk === wk;

              // If cross-week swap and weekly limit is strict, ensure target week won't exceed weeklyLimit (unless rescuing 0)
              if (!isZeroEmergency && !sameWeek && respectWorkloadLimit && emp.targetPeriod === 'week') {
                const { weeklyLimit } = empLimits.get(emp.id) ?? { weeklyLimit: Infinity };
                const targetWUsed = weekUsedByEmp.get(emp.id)?.get(wk) ?? 0;
                if (targetWUsed + targetShiftMins > weeklyLimit) continue;
              }

              // Temporarily simulate removing donorDk to verify consecutive-day streak on `date`
              const savedDonor = nextAssignments[makeAssignmentKey(emp.id, donorDk)];
              if (offShiftId) nextAssignments[makeAssignmentKey(emp.id, donorDk)] = { shiftId: offShiftId };
              else delete nextAssignments[makeAssignmentKey(emp.id, donorDk)];
              const exceedsSeq = wouldExceedConsecutive(emp.id, date);
              nextAssignments[makeAssignmentKey(emp.id, donorDk)] = savedDonor;
              if (exceedsSeq) continue;

            const prefOffPen = (emp.preferredOffWeekdays ?? []).includes(date.getDay()) ? 1 : 0;
            const donorIsPrefOff = (emp.preferredOffWeekdays ?? []).includes(donorDate.getDay()) ? 1 : 0;
            const candidate = {
              emp,
              donorDate,
              donorDk,
              donorWk,
              donorMk,
              sameWeek,
              donorSurplus: donorCount - target.required,
              shiftPref: isPref ? 0 : 1,
              restPen: hasRestViolation ? 1 : 0,
              prefOffPen,
              donorIsPrefOff,
            };

            if (
              !bestSwap ||
              candidate.restPen < bestSwap.restPen ||
              (candidate.restPen === bestSwap.restPen &&
                (candidate.prefOffPen < bestSwap.prefOffPen ||
                  (candidate.prefOffPen === bestSwap.prefOffPen &&
                    (candidate.donorIsPrefOff > bestSwap.donorIsPrefOff ||
                      (candidate.donorIsPrefOff === bestSwap.donorIsPrefOff &&
                        (Number(candidate.sameWeek) > Number(bestSwap.sameWeek) ||
                          (candidate.sameWeek === bestSwap.sameWeek &&
                            (candidate.shiftPref < bestSwap.shiftPref ||
                              (candidate.shiftPref === bestSwap.shiftPref &&
                                candidate.donorSurplus > bestSwap.donorSurplus)))))))))
            ) {
              bestSwap = candidate;
            }
            }
          }

          if (!bestSwap) break;

          // Execute exact 1-for-1 swap: donorDk -> Folga, dk -> targetShift!
          const donorMins = getAssignmentMinutes(
            nextAssignments[makeAssignmentKey(bestSwap.emp.id, bestSwap.donorDk)],
            shiftMap
          );
          if (offShiftId) {
            nextAssignments[makeAssignmentKey(bestSwap.emp.id, bestSwap.donorDk)] = { shiftId: offShiftId };
          } else {
            delete nextAssignments[makeAssignmentKey(bestSwap.emp.id, bestSwap.donorDk)];
          }
          nextAssignments[makeAssignmentKey(bestSwap.emp.id, dk)] = { shiftId: target.shiftId };

          weekUsedByEmp
            .get(bestSwap.emp.id)
            ?.set(bestSwap.donorWk, Math.max(0, (weekUsedByEmp.get(bestSwap.emp.id)?.get(bestSwap.donorWk) ?? 0) - donorMins));
          weekUsedByEmp
            .get(bestSwap.emp.id)
            ?.set(wk, (weekUsedByEmp.get(bestSwap.emp.id)?.get(wk) ?? 0) + targetShiftMins);
          monthUsedByEmp
            .get(bestSwap.emp.id)
            ?.set(mk, Math.max(0, (monthUsedByEmp.get(bestSwap.emp.id)?.get(mk) ?? 0) - donorMins + targetShiftMins));
          offReasonByEmpDate.set(
            makeAssignmentKey(bestSwap.emp.id, bestSwap.donorDk),
            `folga remanejada para cobrir ${target.label} em ${shortDate(dk)}`
          );
          anySwapped = true;
        }
      }
    }

    if (!anySwapped) break;
  }

  // Pass 2: INDISPENSABLE Open-Bakery Guard — NEVER allow 0 Morning OR 0 Afternoon on any Mon–Sat!
  if (activeEmployees.length >= 2 && shiftTargets.length >= 2) {
    const moveEmpShiftOnDate = (empId: string, d: Date, newShiftId: string, noteText?: string) => {
      const dKey = toDateKey(d);
      const dWk = getWeekKey(d);
      const dMk = getMonthKey(d);
      const prevMins = getAssignmentMinutes(nextAssignments[makeAssignmentKey(empId, dKey)], shiftMap);
      const nextMins = getShiftTypeMinutes(shiftMap.get(newShiftId)!);
      const delta = nextMins - prevMins;
      nextAssignments[makeAssignmentKey(empId, dKey)] = {
        shiftId: newShiftId,
        ...(noteText ? { note: noteText } : {}),
      };
      weekUsedByEmp.get(empId)?.set(dWk, Math.max(0, (weekUsedByEmp.get(empId)?.get(dWk) ?? 0) + delta));
      monthUsedByEmp.get(empId)?.set(dMk, Math.max(0, (monthUsedByEmp.get(empId)?.get(dMk) ?? 0) + delta));
    };

    for (let dayIdx = 0; dayIdx < dates.length; dayIdx++) {
      const date = dates[dayIdx];
      if (date.getDay() === 0) continue;
      const dk = toDateKey(date);
      const wk = getWeekKey(date);
      const mk = getMonthKey(date);
      const tomorrowKey = toDateKey(addDays(date, 1));

      for (const target of shiftTargets) {
        const targetShift = shiftMap.get(target.shiftId)!;
        const targetShiftMins = getShiftTypeMinutes(targetShift);

        const countShiftToday = activeEmployees.filter(
          (o) => nextAssignments[makeAssignmentKey(o.id, dk)]?.shiftId === target.shiftId
        ).length;
        if (countShiftToday > 0) continue;

        let rescued = false;

        // 2a-i: Rebalance an independent colleague from the opposite shift (with clean 11h rest OR clean next-day cascade!)
        const tryOppositeRebalance = (allowCascade: boolean, ignoreRestIfLastResort: boolean): boolean => {
          const candidates = orderedEmployees
            .filter((emp) => {
              const curAsg = nextAssignments[makeAssignmentKey(emp.id, dk)];
              if (!curAsg || curAsg.shiftId === target.shiftId || !isWorkingAssignment(curAsg, shiftMap)) return false;
              if (respectLinks && (activeLinksByEmp.get(emp.id)?.length ?? 0) > 0) return false;
              if (wouldLeaveDependentAloneOnDate(emp.id, dk, curAsg.shiftId)) return false;
              const curShiftCount = activeEmployees.filter(
                (o) => nextAssignments[makeAssignmentKey(o.id, dk)]?.shiftId === curAsg.shiftId
              ).length;
              if (curShiftCount < 2) return false;

              if (ignoreRestIfLastResort) return true;

              const prevConflict = violatesRestFromPreviousDay(emp.id, date, targetShift);
              if (prevConflict && !canUseReducedRest(emp)) return false;

              const nextConflict =
                violatesRestIntoNextDay(emp.id, date, targetShift) ||
                (date.getDay() === 6 &&
                  workedSundaysByEmp.get(emp.id)?.has(tomorrowKey) &&
                  shiftsViolateRest(targetShift, getShiftForEmpOnDay(emp, true)));

              if (!nextConflict || canUseReducedRest(emp)) return true;
              if (!allowCascade) return false;

              // Check if cascading `emp` onto `target.shiftId` on consecutive working days (Mon–Sat) clears the next-day conflict!
              let cursorIdx = dayIdx + 1;
              while (cursorIdx < dates.length) {
                const cDate = dates[cursorIdx];
                const cDk = toDateKey(cDate);
                const cAsg = nextAssignments[makeAssignmentKey(emp.id, cDk)];
                if (!cAsg || !isWorkingAssignment(cAsg, shiftMap)) return true; // Reached an off day — clean!
                if (cDate.getDay() === 0) {
                  // Cannot cascade across Sunday; check rest into Sunday
                  return !shiftsViolateRest(targetShift, getShiftForEmpOnDay(emp, true));
                }
                if (cAsg.shiftId === target.shiftId) return true; // Already on target shift — clean!
                if (wouldLeaveDependentAloneOnDate(emp.id, cDk, cAsg.shiftId)) return false;
                const cCount = activeEmployees.filter(
                  (o) => nextAssignments[makeAssignmentKey(o.id, cDk)]?.shiftId === cAsg.shiftId
                ).length;
                if (cCount < 2) return false; // Would empty opposite shift on cascaded day
                cursorIdx += 1;
              }
              return true;
            })
            .sort((a, b) => {
              const aFlex = getAllowedWorkShifts(a).some((s) => s.id === target.shiftId) ? 0 : 1;
              const bFlex = getAllowedWorkShifts(b).some((s) => s.id === target.shiftId) ? 0 : 1;
              return aFlex - bFlex;
            });

          if (candidates.length === 0) return false;
          const pick = candidates[0];
          moveEmpShiftOnDate(pick.id, date, target.shiftId, `Cobertura indispensável (${target.label})`);

          // Apply cascade if needed to preserve 11h rest into subsequent days
          if (allowCascade && !ignoreRestIfLastResort && violatesRestIntoNextDay(pick.id, date, targetShift)) {
            let cursorIdx = dayIdx + 1;
            while (cursorIdx < dates.length) {
              const cDate = dates[cursorIdx];
              if (cDate.getDay() === 0) break;
              const cDk = toDateKey(cDate);
              const cAsg = nextAssignments[makeAssignmentKey(pick.id, cDk)];
              if (!cAsg || !isWorkingAssignment(cAsg, shiftMap) || cAsg.shiftId === target.shiftId) break;
              moveEmpShiftOnDate(pick.id, cDate, target.shiftId, `Ajuste de descanso (${target.label})`);
              cursorIdx += 1;
            }
          }
          return true;
        };

        rescued = tryOppositeRebalance(false, false) || tryOppositeRebalance(true, false);

        // 2a-ii: Move a linked group (e.g. Márcia + Júlia together) from opposite shift -> target shift
        // if the opposite shift STILL keeps >= 1 other worker on this day!
        if (!rescued) {
          for (const anchor of orderedEmployees) {
            const aAsg = nextAssignments[makeAssignmentKey(anchor.id, dk)];
            if (!aAsg || aAsg.shiftId === target.shiftId || !isWorkingAssignment(aAsg, shiftMap)) continue;
            if (respectLinks && (activeLinksByEmp.get(anchor.id)?.length ?? 0) > 0) continue;

            const depsOnSameShift = activeEmployees.filter((dep) => {
              if (dep.id === anchor.id) return false;
              const dAsg = nextAssignments[makeAssignmentKey(dep.id, dk)];
              if (!dAsg || dAsg.shiftId !== aAsg.shiftId) return false;
              const dLinks = activeLinksByEmp.get(dep.id) ?? [];
              return dLinks.includes(anchor.id);
            });
            if (depsOnSameShift.length === 0) continue;

            const group = [anchor, ...depsOnSameShift];
            const curShiftCount = activeEmployees.filter(
              (o) => nextAssignments[makeAssignmentKey(o.id, dk)]?.shiftId === aAsg.shiftId
            ).length;
            if (curShiftCount - group.length < 1) continue; // Keep >= 1 on opposite shift!

            const groupRestOk = group.every(
              (m) =>
                canUseReducedRest(m) ||
                (!violatesRestFromPreviousDay(m.id, date, targetShift) &&
                  !violatesRestIntoNextDay(m.id, date, targetShift) &&
                  !(
                    date.getDay() === 6 &&
                    workedSundaysByEmp.get(m.id)?.has(tomorrowKey) &&
                    shiftsViolateRest(targetShift, getShiftForEmpOnDay(m, true))
                  ))
            );
            if (!groupRestOk) continue;

            for (const m of group) {
              moveEmpShiftOnDate(m.id, date, target.shiftId, `Cobertura indispensável (${target.label})`);
            }
            rescued = true;
            break;
          }
        }

        // 2b: Pull ANY off employee on this day (preferring zero consecutive violation, zero rest violation, same shift)
        if (!rescued) {
          const emergencyOffCandidates = orderedEmployees
            .filter((emp) => !isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, dk)], shiftMap))
            .filter((emp) => {
              if (respectLinks) {
                const comp = checkCompanionSatisfied(emp, dk, target.shiftId, nextAssignments, activeEmployees, shiftMap);
                if (!comp.ok) return false;
              }
              const restConflict =
                violatesRestFromPreviousDay(emp.id, date, targetShift) ||
                violatesRestIntoNextDay(emp.id, date, targetShift) ||
                (date.getDay() === 6 &&
                  workedSundaysByEmp.get(emp.id)?.has(tomorrowKey) &&
                  shiftsViolateRest(targetShift, getShiftForEmpOnDay(emp, true)));
              if (restConflict && !canUseReducedRest(emp)) return false;
              return true;
            })
            .map((emp) => {
              const restPen =
                violatesRestFromPreviousDay(emp.id, date, targetShift) ||
                violatesRestIntoNextDay(emp.id, date, targetShift) ||
                (date.getDay() === 6 &&
                  workedSundaysByEmp.get(emp.id)?.has(tomorrowKey) &&
                  shiftsViolateRest(targetShift, getShiftForEmpOnDay(emp, true)))
                  ? 1
                  : 0;
              const seqPen = wouldExceedConsecutive(emp.id, date) ? 1 : 0;
              const prefPen = emp.preferredShiftId === target.shiftId ? 0 : 1;
              const mUsed = monthUsedByEmp.get(emp.id)?.get(mk) ?? 0;
              return { emp, restPen, seqPen, prefPen, mUsed };
            })
            .sort(
              (a, b) =>
                a.seqPen - b.seqPen ||
                a.restPen - b.restPen ||
                a.prefPen - b.prefPen ||
                a.mUsed - b.mUsed
            );

          if (emergencyOffCandidates.length > 0 && emergencyOffCandidates[0].seqPen === 0) {
            const pick = emergencyOffCandidates[0].emp;
            nextAssignments[makeAssignmentKey(pick.id, dk)] = {
              shiftId: target.shiftId,
              note: `Cobertura indispensável (${target.label})`,
            };
            weekUsedByEmp.get(pick.id)?.set(wk, (weekUsedByEmp.get(pick.id)?.get(wk) ?? 0) + targetShiftMins);
            monthUsedByEmp.get(pick.id)?.set(mk, (monthUsedByEmp.get(pick.id)?.get(mk) ?? 0) + targetShiftMins);
            scheduledWorkShifts += 1;
            if (scheduledOffDays > 0) scheduledOffDays -= 1;
            rescued = true;
          }
        }

        // 2c: ABSOLUTE LAST-RESORT OPEN-BAKERY GUARANTEE — NEVER leave a Mon–Sat Morning or Afternoon at 0!
        if (!rescued) {
          rescued = tryOppositeRebalance(false, true);
        }
        if (!rescued) {
          // Last-resort linked-group move ignoring rest
          for (const anchor of orderedEmployees) {
            const aAsg = nextAssignments[makeAssignmentKey(anchor.id, dk)];
            if (!aAsg || aAsg.shiftId === target.shiftId || !isWorkingAssignment(aAsg, shiftMap)) continue;
            if (respectLinks && (activeLinksByEmp.get(anchor.id)?.length ?? 0) > 0) continue;
            const deps = activeEmployees.filter((dep) => {
              if (dep.id === anchor.id) return false;
              const dAsg = nextAssignments[makeAssignmentKey(dep.id, dk)];
              if (!dAsg || dAsg.shiftId !== aAsg.shiftId) return false;
              return (activeLinksByEmp.get(dep.id) ?? []).includes(anchor.id);
            });
            const group = [anchor, ...deps];
            const curShiftCount = activeEmployees.filter(
              (o) => nextAssignments[makeAssignmentKey(o.id, dk)]?.shiftId === aAsg.shiftId
            ).length;
            if (curShiftCount - group.length < 1) continue;
            for (const m of group) {
              moveEmpShiftOnDate(m.id, date, target.shiftId, `Cobertura indispensável (${target.label})`);
            }
            rescued = true;
            break;
          }
        }
        if (!rescued) {
          // Last-resort off-day pull (prefers non-consecutive first)
          const anyOff = orderedEmployees
            .filter((emp) => !isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, dk)], shiftMap))
            .filter((emp) => !respectLinks || (activeLinksByEmp.get(emp.id)?.length ?? 0) === 0)
            .sort(
              (a, b) =>
                Number(wouldExceedConsecutive(a.id, date)) - Number(wouldExceedConsecutive(b.id, date)) ||
                (monthUsedByEmp.get(a.id)?.get(mk) ?? 0) - (monthUsedByEmp.get(b.id)?.get(mk) ?? 0)
            );
          if (anyOff.length > 0) {
            const pick = anyOff[0];
            nextAssignments[makeAssignmentKey(pick.id, dk)] = {
              shiftId: target.shiftId,
              note: `Cobertura indispensável (${target.label})`,
            };
            weekUsedByEmp.get(pick.id)?.set(wk, (weekUsedByEmp.get(pick.id)?.get(wk) ?? 0) + targetShiftMins);
            monthUsedByEmp.get(pick.id)?.set(mk, (monthUsedByEmp.get(pick.id)?.get(mk) ?? 0) + targetShiftMins);
            scheduledWorkShifts += 1;
            if (scheduledOffDays > 0) scheduledOffDays -= 1;
          }
        }
      }
    }
  }

  // Pass 3: Streak Guard — if an emergency open-bakery pull created a streak > maxConsecutiveDays,
  // automatically give that employee an off-day inside the streak on a day where their shift still has >= 2 people!
  if (maxConsecutiveDays > 0) {
    for (const emp of orderedEmployees) {
      let guard = 0;
      while (guard < 10) {
        guard += 1;
        let streakStart = -1;
        let streakLen = 0;
        let brokenThisPass = false;

        for (let i = 0; i < dates.length; i++) {
          const dk = toDateKey(dates[i]);
          if (isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, dk)], shiftMap)) {
            if (streakStart === -1) streakStart = i;
            streakLen += 1;
            if (streakLen > maxConsecutiveDays) {
              // Search inside [streakStart + 1 .. i] (preferring middle of streak) for a Mon–Sat day we can safely turn OFF
              const mid = Math.floor((streakStart + i) / 2);
              const indices: number[] = [];
              for (let k = streakStart; k <= i; k++) indices.push(k);
              indices.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));

              for (const idx of indices) {
                const d = dates[idx];
                if (d.getDay() === 0) continue; // Keep Sundays intact
                const cDk = toDateKey(d);
                const cAsg = nextAssignments[makeAssignmentKey(emp.id, cDk)];
                if (!cAsg || !cAsg.shiftId) continue;
                const shiftCount = activeEmployees.filter(
                  (o) => nextAssignments[makeAssignmentKey(o.id, cDk)]?.shiftId === cAsg.shiftId
                ).length;
                if (shiftCount < 2) continue; // NEVER drop a Mon–Sat shift to 0!
                if (wouldLeaveDependentAloneOnDate(emp.id, cDk, cAsg.shiftId)) {
                  // Only allow if removing anchor + dependent(s) STILL keeps >= 1 other worker on this shift
                  const deps = activeEmployees.filter((dep) => {
                    if (dep.id === emp.id) return false;
                    const da = nextAssignments[makeAssignmentKey(dep.id, cDk)];
                    if (!da || da.shiftId !== cAsg.shiftId) return false;
                    const dl = activeLinksByEmp.get(dep.id) ?? [];
                    return dl.includes(emp.id) && !dl.some((cid) => cid !== emp.id && nextAssignments[makeAssignmentKey(cid, cDk)]?.shiftId === cAsg.shiftId);
                  });
                  if (shiftCount - 1 - deps.length < 1) continue;
                  for (const dep of deps) {
                    const depMins = getAssignmentMinutes(nextAssignments[makeAssignmentKey(dep.id, cDk)], shiftMap);
                    if (offShiftId) nextAssignments[makeAssignmentKey(dep.id, cDk)] = { shiftId: offShiftId };
                    else delete nextAssignments[makeAssignmentKey(dep.id, cDk)];
                    weekUsedByEmp.get(dep.id)?.set(getWeekKey(d), Math.max(0, (weekUsedByEmp.get(dep.id)?.get(getWeekKey(d)) ?? 0) - depMins));
                    monthUsedByEmp.get(dep.id)?.set(getMonthKey(d), Math.max(0, (monthUsedByEmp.get(dep.id)?.get(getMonthKey(d)) ?? 0) - depMins));
                  }
                }
                const cMins = getAssignmentMinutes(cAsg, shiftMap);
                if (offShiftId) nextAssignments[makeAssignmentKey(emp.id, cDk)] = { shiftId: offShiftId };
                else delete nextAssignments[makeAssignmentKey(emp.id, cDk)];
                weekUsedByEmp.get(emp.id)?.set(getWeekKey(d), Math.max(0, (weekUsedByEmp.get(emp.id)?.get(getWeekKey(d)) ?? 0) - cMins));
                monthUsedByEmp.get(emp.id)?.set(getMonthKey(d), Math.max(0, (monthUsedByEmp.get(emp.id)?.get(getMonthKey(d)) ?? 0) - cMins));
                brokenThisPass = true;
                break;
              }
              if (brokenThisPass) break;
            }
          } else {
            streakStart = -1;
            streakLen = 0;
          }
        }
        if (!brokenThisPass) break;
      }
    }
  }

  // =========================================================================
  // STEP 5B: Complete Monthly Workload Using ONLY Fixed Whole Shifts
  // NEVER alters shift entry/exit times (customStartTime / customEndTime remain untouched!).
  // =========================================================================
  const getEmpPeriodWorked = (empId: string): number => {
    let sum = 0;
    for (const d of dates) {
      sum += getAssignmentMinutes(nextAssignments[makeAssignmentKey(empId, toDateKey(d))], shiftMap);
    }
    return sum;
  };

  const getDayBounds = (empId: string, dk: string) => {
    const asg = nextAssignments[makeAssignmentKey(empId, dk)];
    if (!asg || !isWorkingAssignment(asg, shiftMap)) return null;
    const shift = shiftMap.get(asg.shiftId);
    if (!shift) return null;
    const s = parseTimeToMinutes(asg.customStartTime ?? shift.startTime);
    const e = parseTimeToMinutes(asg.customEndTime ?? shift.endTime);
    if (s === null || e === null) return null;
    const endAbs = e <= s ? e + 24 * 60 : e;
    return { asg, shift, startMin: s, endMin: endAbs };
  };

  const checkRestWindow = (
    empId: string,
    date: Date,
    candStart: number,
    candEnd: number,
    strictRest: boolean
  ): boolean => {
    const minReq = strictRest ? Math.max(0, minRestHours) * 60 : 0;
    const prevBounds = getDayBounds(empId, toDateKey(addDays(date, -1)));
    if (prevBounds) {
      const restBefore = 24 * 60 + candStart - prevBounds.endMin;
      if (restBefore < minReq) return false;
    }
    const nextBounds = getDayBounds(empId, toDateKey(addDays(date, 1)));
    if (nextBounds) {
      const restAfter = 24 * 60 + nextBounds.startMin - candEnd;
      if (restAfter < minReq) return false;
    }
    return true;
  };

  const addExtraWorkDayIfHelpful = (emp: Employee, strictPatternCap: boolean): boolean => {
    const targetMins = empPeriodTargetMinutes.get(emp.id) ?? 0;
    if (targetMins <= 0) return false;
    const curWorked = getEmpPeriodWorked(emp.id);
    const deficit = targetMins - curWorked;
    const empAllowed = getAllowedWorkShifts(emp);
    const minAllowedShiftMins = Math.min(...empAllowed.map((s) => getShiftTypeMinutes(s)).filter((m) => m > 0));
    if (!Number.isFinite(minAllowedShiftMins) || deficit < minAllowedShiftMins) return false;

    const { weeklyLimit } = empLimits.get(emp.id) ?? { weeklyLimit: Infinity };
    const links = activeLinksByEmp.get(emp.id) ?? [];

    const maxPatternWorkDays =
      emp.defaultPattern === '5x2' ? 5 : emp.defaultPattern === '4x3' ? 4 : emp.defaultPattern === '12x36' ? 4 : 6;

    interface ExtraDayCandidate {
      date: Date;
      dk: string;
      wk: string;
      mk: string;
      shift: ShiftType;
      shiftMins: number;
      restPenalty: number;
      prefOffPen: number;
      shiftStaffCount: number;
      weekUsedMins: number;
    }

    const candidates: ExtraDayCandidate[] = [];

    for (const date of dates) {
      const dow = date.getDay();
      if (dow === 0) continue; // Never break Sunday off minimums
      if (strictPatternCap && (emp.preferredOffWeekdays ?? []).includes(dow)) continue;
      const dk = toDateKey(date);
      if (isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, dk)], shiftMap)) continue;
      if (wouldExceedConsecutive(emp.id, date)) continue;

      const wk = getWeekKey(date);
      const mk = getMonthKey(date);

      if (strictPatternCap) {
        const wStart = startOfWeek(date, settings.weekStartsOn);
        let workDaysInWeek = 0;
        for (let i = 0; i < 7; i++) {
          if (isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, toDateKey(addDays(wStart, i)))], shiftMap)) {
            workDaysInWeek += 1;
          }
        }
        if (workDaysInWeek >= maxPatternWorkDays) continue;
      }

      const possibleShifts: ShiftType[] = [];
      if (respectLinks && links.length > 0) {
        for (const cid of links) {
          const cAsg = nextAssignments[makeAssignmentKey(cid, dk)];
          if (isWorkingAssignment(cAsg, shiftMap) && cAsg?.shiftId) {
            const s = shiftMap.get(cAsg.shiftId);
            if (s && !possibleShifts.some((p) => p.id === s.id)) possibleShifts.push(s);
          }
        }
      } else {
        possibleShifts.push(...empAllowed);
      }

      for (const s of possibleShifts) {
        const sMins = getShiftTypeMinutes(s);
        if (sMins <= 0 || sMins > deficit) continue;
        const wUsed = weekUsedByEmp.get(emp.id)?.get(wk) ?? 0;
        if (strictPatternCap && emp.targetPeriod === 'week' && respectWorkloadLimit && wUsed + sMins > weeklyLimit) {
          continue;
        }
        if (respectLinks) {
          const comp = checkCompanionSatisfied(emp, dk, s.id, nextAssignments, activeEmployees, shiftMap);
          if (!comp.ok) continue;
        }

        const sStart = parseTimeToMinutes(s.startTime);
        const sEnd = parseTimeToMinutes(s.endTime);
        if (sStart === null || sEnd === null) continue;
        const sEndAbs = sEnd <= sStart ? sEnd + 24 * 60 : sEnd;

        const strictOk = checkRestWindow(emp.id, date, sStart, sEndAbs, true);
        if (!strictOk && !canUseReducedRest(emp)) continue;
        if (!strictOk && !checkRestWindow(emp.id, date, sStart, sEndAbs, false)) continue;

        const shiftStaffCount = activeEmployees.filter(
          (o) => nextAssignments[makeAssignmentKey(o.id, dk)]?.shiftId === s.id
        ).length;

        const prefOffPen = (emp.preferredOffWeekdays ?? []).includes(dow) ? 1 : 0;
        candidates.push({
          date,
          dk,
          wk,
          mk,
          shift: s,
          shiftMins: sMins,
          restPenalty: strictOk ? 0 : 1,
          prefOffPen,
          shiftStaffCount,
          weekUsedMins: wUsed,
        });
      }
    }

    if (candidates.length === 0) return false;
    candidates.sort(
      (a, b) =>
        a.prefOffPen - b.prefOffPen ||
        a.restPenalty - b.restPenalty ||
        a.shiftStaffCount - b.shiftStaffCount ||
        a.weekUsedMins - b.weekUsedMins
    );

    const best = candidates[0];
    nextAssignments[makeAssignmentKey(emp.id, best.dk)] = { shiftId: best.shift.id };
    weekUsedByEmp.get(emp.id)?.set(best.wk, (weekUsedByEmp.get(emp.id)?.get(best.wk) ?? 0) + best.shiftMins);
    monthUsedByEmp.get(emp.id)?.set(best.mk, (monthUsedByEmp.get(emp.id)?.get(best.mk) ?? 0) + best.shiftMins);
    scheduledWorkShifts += 1;
    if (scheduledOffDays > 0) scheduledOffDays -= 1;
    return true;
  };

  for (const emp of orderedEmployees) {
    const targetMins = empPeriodTargetMinutes.get(emp.id) ?? 0;
    if (targetMins <= 0) continue;

    // Pass 1: Add eligible whole fixed shifts within pattern days & respecting preferred off days
    let safetyLoop = 0;
    while (safetyLoop < 15 && addExtraWorkDayIfHelpful(emp, true)) {
      safetyLoop += 1;
    }

    // Pass 2: If still short by at least 1 whole fixed shift, fill remaining eligible weekday offs
    let extraLoop = 0;
    while (extraLoop < 10 && addExtraWorkDayIfHelpful(emp, false)) {
      extraLoop += 1;
    }
  }

  // =========================================================================
  // STEP 6: Forensic Diagnostic Explanations (exact per-employee root causes!)
  // =========================================================================
  const describeOffStaffOnDate = (dk: string): string => {
    const reasons: string[] = [];
    for (const emp of activeEmployees) {
      if (isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, dk)], shiftMap)) continue;
      const why = offReasonByEmpDate.get(makeAssignmentKey(emp.id, dk)) || 'em folga';
      reasons.push(`${emp.name}: ${why}`);
    }
    return reasons.join('; ');
  };

  const formatShortList = (list: string[]) =>
    list.length <= 4 ? list.join(', ') : `${list.slice(0, 4).join(', ')} (+${list.length - 4} dia(s))`;

  // Check Sundays after workload cutoffs
  const flaggedSundayShortDates = new Set(sundayShortfallDiags.map((item) => item.sunShort));
  for (const date of dates) {
    if (date.getDay() !== 0) continue;
    const dk = toDateKey(date);
    const sd = shortDate(dk);
    if (flaggedSundayShortDates.has(sd)) continue;
    let sunCount = 0;
    for (const emp of activeEmployees) {
      if (isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, dk)], shiftMap)) sunCount += 1;
    }
    if (sunCount < targetSundayHeadcount) {
      const offDesc = describeOffStaffOnDate(dk);
      const hitLimit = offDesc.includes('carga horária');
      pushDiag(
        'sunday',
        `Ficou com ${sunCount}/${targetSundayHeadcount} funcionário(s) (${offDesc}).`,
        hitLimit
          ? 'Aumente a carga horária semanal/mensal de quem foi bloqueado em "Escalar Auto", OU reduza a duração dos turnos em "Turnos → Calcular pela Padaria".'
          : 'Adicione mais 1 funcionário ou ajuste a quantidade de pessoas aos Domingos em "Escalar Auto".',
        { severity: 'danger', subject: `Domingo ${sd}` }
      );
    }
  }

  const zeroDays: string[] = [];
  const lowMorning: Array<{ dk: string; count: number }> = [];
  const lowAfternoon: Array<{ dk: string; count: number }> = [];
  const lowWeekdayTotal: Array<{ dk: string; count: number }> = [];

  for (const date of dates) {
    const dk = toDateKey(date);
    if (date.getDay() === 0) continue;
    let total = 0;
    let mCount = 0;
    let tCount = 0;
    for (const emp of activeEmployees) {
      const a = nextAssignments[makeAssignmentKey(emp.id, dk)];
      if (isWorkingAssignment(a, shiftMap)) {
        total += 1;
        if (morningShiftId && a?.shiftId === morningShiftId) mCount += 1;
        if (afternoonShiftId && a?.shiftId === afternoonShiftId) tCount += 1;
      }
    }
    if (total === 0) {
      zeroDays.push(shortDate(dk));
      continue;
    }
    if (morningShiftId && shiftMap.has(morningShiftId) && mCount < requiredMorning) {
      lowMorning.push({ dk, count: mCount });
    }
    if (afternoonShiftId && shiftMap.has(afternoonShiftId) && tCount < requiredAfternoon) {
      lowAfternoon.push({ dk, count: tCount });
    }
    if (total < requiredTotalWeekday) {
      lowWeekdayTotal.push({ dk, count: total });
    }
  }

  if (zeroDays.length > 0) {
    const sampleDate = dates.find((d) => shortDate(toDateKey(d)) === zeroDays[0]);
    const sampleKey = sampleDate ? toDateKey(sampleDate) : dateKeys[0];
    pushDiag(
      'coverage',
      `Dias sem ninguém (0 funcionários): ${formatShortList(zeroDays)} (${describeOffStaffOnDate(sampleKey)}).`,
      'Aumente a carga horária limite dos funcionários em "Escalar Auto" ou cadastre mais funcionários em "+ Adicionar funcionário".',
      { severity: 'danger', subject: 'Padaria fechada' }
    );
  }

  if (lowMorning.length > 0) {
    const sample = lowMorning[0];
    const offDesc = describeOffStaffOnDate(sample.dk);
    const hitLimit = offDesc.includes('carga horária');
    const hasZero = lowMorning.some((x) => x.count === 0);
    pushDiag(
      'coverage',
      `Abaixo de ${requiredMorning} pessoa(s) em ${lowMorning.length} dia(s): ${formatShortList(
        lowMorning.map((x) => `${shortDate(x.dk)} (${x.count}/${requiredMorning})`)
      )}. Em ${shortDate(sample.dk)}: ${offDesc}.`,
      hitLimit
        ? 'Aumente a carga horária limite de quem foi bloqueado em "Escalar Auto", OU marque 1 pessoa da Tarde como flexível ("Manhã / Tarde") clicando no nome dela.'
        : 'Clique em 1 funcionário da Tarde e marque também o turno "Manhã" (flexível) para cobrir as folgas da manhã, OU adicione mais 1 pessoa para a Manhã.',
      { severity: hasZero ? 'danger' : 'warning', subject: 'Turno Manhã' }
    );
  }

  if (lowAfternoon.length > 0) {
    const sample = lowAfternoon[0];
    const offDesc = describeOffStaffOnDate(sample.dk);
    const hasSatRest = offDesc.includes('folga no sábado para cumprir');
    const hitLimit = offDesc.includes('carga horária');
    const hasLinkBlock = offDesc.includes('acompanhante');
    const hasZero = lowAfternoon.some((x) => x.count === 0);
    const fixParts: string[] = [];
    if (hasSatRest) {
      fixParts.push(
        `clique no nome de 1 funcionária da Tarde e marque "Permitir menos de ${minRestHours}h de descanso entre turnos caso necessário"`,
        `clique em 1 ou 2 funcionários na tabela e marque os dois turnos ("Manhã" e "Tarde" em "Turnos em que pode trabalhar") para que trabalhem Sábado Manhã + Domingo 06:00 sem violar ${minRestHours}h de descanso`
      );
    }
    if (hasLinkBlock) {
      fixParts.push('adicione mais acompanhantes do turno da Tarde no link da funcionária clicando no nome dela');
    }
    if (hitLimit) {
      fixParts.push('aumente a carga horária semanal/mensal de quem atingiu o limite em "Escalar Auto"');
    }
    if (fixParts.length === 0) {
      fixParts.push(
        'marque 1 funcionário da Manhã como flexível ("Manhã / Tarde") clicando no nome dele, OU cadastre mais 1 pessoa para a Tarde'
      );
    } else {
      fixParts.push('cadastre mais 1 pessoa para o turno da Tarde em "+ Adicionar funcionário"');
    }

    pushDiag(
      'coverage',
      `Abaixo de ${requiredAfternoon} pessoa(s) em ${lowAfternoon.length} dia(s): ${formatShortList(
        lowAfternoon.map((x) => `${shortDate(x.dk)} (${x.count}/${requiredAfternoon})`)
      )}. Em ${shortDate(sample.dk)}: ${offDesc}.`,
      fixParts.join(', OU ') + '.',
      { severity: hasZero ? 'danger' : 'warning', subject: 'Turno Tarde' }
    );
  }

  // Only emit total weekday warning if not already fully explained by Morning/Afternoon warnings
  if (lowWeekdayTotal.length > 0 && lowMorning.length === 0 && lowAfternoon.length === 0) {
    const sample = lowWeekdayTotal[0];
    const offDesc = describeOffStaffOnDate(sample.dk);
    const missingTotal = Math.max(1, requiredTotalWeekday - activeEmployees.length);
    pushDiag(
      'coverage',
      `Abaixo de ${requiredTotalWeekday} funcionários em ${lowWeekdayTotal.length} dia(s): ${formatShortList(
        lowWeekdayTotal.map((x) => `${shortDate(x.dk)} (${x.count}/${requiredTotalWeekday})`)
      )}. Em ${shortDate(sample.dk)}: ${offDesc}.`,
      activeEmployees.length < requiredTotalWeekday
        ? `Cadastre pelo menos mais ${missingTotal} funcionário(s) em "+ Adicionar funcionário", OU reduza a meta de Manhã/Tarde em "Escalar Auto".`
        : 'Marque 1 ou mais funcionários como flexíveis ("Manhã / Tarde"), aumente o limite de carga horária de quem bloqueou, ou ajuste os mínimos em "Escalar Auto".',
      { severity: 'warning', subject: 'Total Seg–Sáb' }
    );
  }

  // Check if any employee still exceeded maxConsecutiveDays (only when team size is too small to avoid it)
  if (maxConsecutiveDays > 0) {
    for (const emp of activeEmployees) {
      let cur = 0;
      let maxSeen = 0;
      for (const d of dates) {
        if (isWorkingAssignment(nextAssignments[makeAssignmentKey(emp.id, toDateKey(d))], shiftMap)) {
          cur += 1;
          if (cur > maxSeen) maxSeen = cur;
        } else {
          cur = 0;
        }
      }
      if (maxSeen > maxConsecutiveDays) {
        pushDiag(
          'rest_streak',
          `Ficou com ${maxSeen} dias seguidos trabalhados (limite escolhido: ${maxConsecutiveDays} dias) para manter a padaria aberta em todos os turnos.`,
          `Cadastre mais 1 funcionário em "+ Adicionar funcionário", aumente "Máx. dias seguidos trabalhados" para ${maxSeen} em "Escalar Auto", ou reduza o mínimo de pessoas por turno.`,
          { severity: 'warning', subject: emp.name }
        );
      }
    }
  }

  // Check if any employee is missing at least 1 whole fixed shift of their monthly target
  for (const emp of activeEmployees) {
    const targetMins = empPeriodTargetMinutes.get(emp.id) ?? 0;
    if (targetMins <= 0) continue;
    const worked = getEmpPeriodWorked(emp.id);
    const missing = targetMins - worked;
    const baseShiftMins = getShiftTypeMinutes(getShiftForEmpOnDay(emp, false));
    if (baseShiftMins > 0 && missing >= baseShiftMins) {
      const fixes: string[] = [];
      if (!canUseReducedRest(emp)) {
        fixes.push(
          `clique no nome de ${emp.name} e marque "Permitir menos de ${minRestHours}h de descanso entre turnos caso necessário"`
        );
      }
      if (emp.defaultPattern === '4x3' || emp.defaultPattern === '5x2') {
        fixes.push(`troque a escala de ${emp.name} de ${emp.defaultPattern} para 6x1 em "Escalar Auto"`);
      }
      fixes.push(
        `ajuste a carga horária mensal de ${emp.name} para ${formatMinutes(worked)} em "Escalar Auto" ou ajuste a duração fixa do turno em "Turnos"`
      );
      pushDiag(
        'workload',
        `Ficou com ${formatMinutes(worked)} de ${formatMinutes(targetMins)} (faltou pelo menos 1 turno inteiro — ${formatMinutes(missing)}).`,
        fixes.join(', OU ') + '.',
        { severity: 'warning', subject: emp.name }
      );
    }
  }

  return buildResult(nextAssignments, scheduledWorkShifts, scheduledOffDays, linkedCount, coverAssignmentsCount);
}
