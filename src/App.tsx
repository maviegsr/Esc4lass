import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Info,
  Pencil,
  Printer,
  Settings,
} from 'lucide-react';
import brandMarkSvg from './assets/brand-mark.svg';
import bowSvg from './assets/bow.svg';
import flourishDividerSvg from './assets/flourish-divider.svg';
import { runViewTransition } from './utils/transitions';
import type {
  AppData,
  AppSettings,
  CompanyWorkspace,
  Department,
  Employee,
  Holiday,
  MultiCompanyStore,
  ScheduleDiagnostic,
  ShiftAssignment,
  ShiftType,
  ViewMode,
} from './types/schedule';
import {
  addDays,
  buildScheduleCSV,
  checkCompanionSatisfied,
  checkWorkloadBlock,
  computeDailyCoverageAlerts,
  computeEmployeeStats,
  formatDateBR,
  getEmployeeLinkIds,
  getMonthDates,
  getPeriodDates,
  isWorkingAssignment,
  makeAssignmentKey,
  resolveStandardShiftIds,
  shiftAnchorDate,
  toDateKey,
} from './utils/time';
import {
  applyDayOffCover,
  generateAutoSchedule,
  syncLinkedSchedule,
} from './utils/autoSchedule';
import {
  COMPANY_ACCENT_COLORS,
  createCompanyWorkspace,
  createDefaultData,
  createId,
  loadWorkspaces,
  saveWorkspaces,
  validateImportedData,
  type CreateCompanyOptions,
} from './utils/storage';
import { CompaniesHome } from './components/CompaniesHome';
import { LoadingScreen, type LoadingMode } from './components/LoadingScreen';
import { ScheduleGrid } from './components/ScheduleGrid';
import type { AutoScheduleRequest } from './components/AutoScheduleDialog';
import { SummaryPanel } from './components/SummaryPanel';
import { ShiftsManagerDialog } from './components/ShiftsManagerDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { PdfExportDialog } from './components/PdfExportDialog';

type ActiveView = 'schedule' | 'summary';
type ToastVariant = 'success' | 'error' | 'info';

interface ToastState {
  id: number;
  message: string;
  variant: ToastVariant;
}

interface CellFeedback {
  key: string;
  type: 'ok' | 'err';
  seq: number;
}

function inferToastVariant(msg: string): ToastVariant {
  const lower = msg.toLowerCase();
  if (
    lower.includes('erro') ||
    lower.includes('inválid') ||
    lower.includes('bloquead') ||
    lower.includes('pendênc') ||
    lower.includes('ausente') ||
    lower.includes('não pode')
  ) {
    return 'error';
  }
  if (
    lower.includes('salva') ||
    lower.includes('salvo') ||
    lower.includes('criada') ||
    lower.includes('gerada') ||
    lower.includes('gerado') ||
    lower.includes('atualizad') ||
    lower.includes('restaurad') ||
    lower.includes('exportad') ||
    lower.includes('copiad') ||
    lower.includes('baixad') ||
    lower.includes('duplicada') ||
    lower.includes('importado')
  ) {
    return 'success';
  }
  return 'info';
}

interface CompanyWorkspaceViewProps {
  data: AppData;
  setData: (updater: AppData | ((prev: AppData) => AppData)) => void;
  onBackToHome: () => void;
  onScreenTransition: (label: string, sublabel: string, action: () => void) => void;
  showToast: (msg: string, variant?: ToastVariant) => void;
}

function CompanyWorkspaceView({
  data,
  setData,
  onBackToHome,
  onScreenTransition,
  showToast,
}: CompanyWorkspaceViewProps) {
  const [activeView, setActiveView] = useState<ActiveView>('schedule');
  const [viewMode, setViewMode] = useState<ViewMode>(() => data.settings.defaultView);
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [shiftsModalOpen, setShiftsModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [pdfModalEmployees, setPdfModalEmployees] = useState<Employee[] | null>(null);
  const [pdfAnchorDate, setPdfAnchorDate] = useState<Date | null>(null);
  const [pdfHiddenEmployeeIds, setPdfHiddenEmployeeIds] = useState<string[]>([]);
  const [pdfIncludeSummary, setPdfIncludeSummary] = useState(true);
  const [generationDiagnostics, setGenerationDiagnostics] = useState<ScheduleDiagnostic[]>([]);
  const [cellFeedback, setCellFeedback] = useState<CellFeedback | null>(null);
  const cellFeedbackTimerRef = useRef<number | null>(null);

  const triggerCellFeedback = useCallback((key: string, type: 'ok' | 'err') => {
    if (cellFeedbackTimerRef.current) {
      window.clearTimeout(cellFeedbackTimerRef.current);
    }
    setCellFeedback((prev) => ({ key, type, seq: (prev?.seq ?? 0) + 1 }));
    cellFeedbackTimerRef.current = window.setTimeout(() => {
      setCellFeedback(null);
    }, 460);
  }, []);

  useEffect(() => {
    return () => {
      if (cellFeedbackTimerRef.current) window.clearTimeout(cellFeedbackTimerRef.current);
    };
  }, []);

  const dates = useMemo(
    () => getPeriodDates(anchorDate, viewMode, data.settings.weekStartsOn),
    [anchorDate, viewMode, data.settings.weekStartsOn]
  );

  const shiftMap = useMemo(() => new Map(data.shiftTypes.map((s) => [s.id, s])), [data.shiftTypes]);

  const totalAlerts = useMemo(() => {
    const holidaySet = new Set(data.holidays.map((h) => h.date));
    const empAlerts = data.employees
      .filter((e) => e.active)
      .reduce(
        (sum, emp) =>
          sum +
          computeEmployeeStats(emp, dates, data.assignments, shiftMap, holidaySet, data.settings, data.employees).alerts
            .length,
        0
      );
    const covAlerts = computeDailyCoverageAlerts(dates, data.employees, data.assignments, shiftMap, data.settings).length;
    return empAlerts + covAlerts;
  }, [data, dates, shiftMap]);

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (trimmed) {
      setData((prev) => ({
        ...prev,
        settings: { ...prev.settings, companyName: trimmed },
      }));
    }
    setEditingTitle(false);
  };

  /**
   * Sets a single assignment with one-way link semantics:
   * - If employee A is linked to B: A CANNOT work without B,
   *   but B CAN work freely without A!
   * - If B is taken off a shift/day so A would be left alone, A is automatically moved to Folga
   *   (B is never blocked by A!).
   */
  const handleSetAssignment = (
    employeeId: string,
    dateKey: string,
    assignment: ShiftAssignment | null
  ) => {
    const targetEmp = data.employees.find((e) => e.id === employeeId);
    if (!targetEmp) return;

    // 1. Check companion link constraint when scheduling a working shift manually for a linked employee
    if (assignment && isWorkingAssignment(assignment, shiftMap)) {
      const compCheck = checkCompanionSatisfied(
        targetEmp,
        dateKey,
        assignment.shiftId,
        data.assignments,
        data.employees,
        shiftMap
      );
      if (!compCheck.ok) {
        triggerCellFeedback(makeAssignmentKey(employeeId, dateKey), 'err');
        showToast(compCheck.reason || 'Acompanhante obrigatória ausente neste turno.', 'error');
        return;
      }
    }

    // 2. Check auto-block on target employee ONLY (anchor is NEVER blocked by dependents!)
    const block = checkWorkloadBlock(targetEmp, dateKey, assignment, data.assignments, shiftMap, data.settings);
    if (block.blocked) {
      triggerCellFeedback(makeAssignmentKey(employeeId, dateKey), 'err');
      showToast(block.reason || 'Bloqueado: carga horária limite excedida.', 'error');
      return;
    }

    // 3. Apply assignment (do NOT force dependents to work when anchor works — anchor can work alone!)
    const isNowOff = !isWorkingAssignment(assignment ?? undefined, shiftMap);

    let nextAssignments = { ...data.assignments };
    const key = makeAssignmentKey(employeeId, dateKey);
    if (assignment === null) {
      delete nextAssignments[key];
    } else {
      nextAssignments[key] = assignment;
    }

    // 4. One-way protection: if removing/changing anchor left a linked dependent working alone,
    // automatically move that dependent to Folga (or clear) so nobody linked works without a companion!
    const offShift = data.shiftTypes.find((s) => !s.countsAsWork);
    const strandedDependents: string[] = [];
    for (const dep of data.employees) {
      if (!dep.active || dep.id === employeeId) continue;
      const depLinks = getEmployeeLinkIds(dep);
      if (!depLinks.includes(employeeId)) continue;
      const depKey = makeAssignmentKey(dep.id, dateKey);
      const depAsg = nextAssignments[depKey];
      if (!depAsg || !isWorkingAssignment(depAsg, shiftMap)) continue;
      const check = checkCompanionSatisfied(dep, dateKey, depAsg.shiftId, nextAssignments, data.employees, shiftMap);
      if (!check.ok) {
        if (offShift) {
          nextAssignments[depKey] = { shiftId: offShift.id };
        } else {
          delete nextAssignments[depKey];
        }
        strandedDependents.push(dep.name);
      }
    }

    // 5. Trigger day-off cover if marked as off
    let coverFeedback: string | null = null;
    if (isNowOff && targetEmp.coveredByEmployeeId) {
      const coverOutcome = applyDayOffCover(
        targetEmp,
        dateKey,
        nextAssignments,
        data.employees,
        data.shiftTypes,
        data.settings
      );
      nextAssignments = coverOutcome.assignments;
      if (coverOutcome.applied && coverOutcome.coverEmployeeName) {
        coverFeedback = `${coverOutcome.coverEmployeeName} escalada automaticamente para cobrir ${targetEmp.name} (${coverOutcome.shiftName}).`;
      } else if (coverOutcome.warning) {
        coverFeedback = coverOutcome.warning;
      }
    }

    setData((prev) => ({ ...prev, assignments: nextAssignments }));
    triggerCellFeedback(key, 'ok');

    if (strandedDependents.length > 0) {
      showToast(
        `${strandedDependents.join(', ')} passou para Folga em ${formatDateBR(dateKey)} (não pode trabalhar sem ${targetEmp.name}).`
      );
    } else if (coverFeedback) {
      showToast(coverFeedback);
    }
  };

  const handleAutoSchedule = (req: AutoScheduleRequest, visibleEmployees: Employee[]) => {
    const workloadMap = new Map(req.employeeWorkloads.map((w) => [w.id, w]));

    const applyWorkloadOverrides = (list: Employee[]) =>
      list.map((emp) => {
        const ov = workloadMap.get(emp.id);
        if (!ov) return emp;
        return {
          ...emp,
          weeklyTargetHours: ov.targetHours,
          targetPeriod: ov.targetPeriod,
          defaultPattern: ov.defaultPattern,
        };
      });

    const updatedVisibleEmployees = applyWorkloadOverrides(visibleEmployees);

    let finalAssignments = { ...data.assignments };
    let totalScheduledWork = 0;
    let totalLinkedMirrored = 0;
    let totalCoverAssignments = 0;
    const allDiagnostics: ScheduleDiagnostic[] = [];

    if (req.scope === 'year') {
      const targetYear = anchorDate.getFullYear();
      for (let m = 0; m < 12; m++) {
        const mDates = getMonthDates(new Date(targetYear, m, 1, 12, 0, 0, 0));
        const res = generateAutoSchedule({
          dates: mDates,
          employees: updatedVisibleEmployees,
          shiftTypes: data.shiftTypes,
          existingAssignments: finalAssignments,
          settings: data.settings,
          offShiftId: req.offShiftId,
          morningShiftId: req.morningShiftId,
          afternoonShiftId: req.afternoonShiftId,
          sundayShiftId: req.sundayShiftId,
          minWeekdayStaff: req.minWeekdayStaff,
          minMorningStaff: req.minMorningStaff,
          minAfternoonStaff: req.minAfternoonStaff,
          minSundayStaff: req.minSundayStaff,
          minSundaysOffPerMonth: req.minSundaysOffPerMonth,
          noConsecutiveSundays: req.noConsecutiveSundays,
          maxConsecutiveDays: req.maxConsecutiveDays,
          minRestHours: req.minRestHours,
          respectWorkloadLimit: req.respectWorkloadLimit,
          respectLinks: req.respectLinks,
          respectCovers: req.respectCovers,
          overwriteExisting: req.overwriteExisting,
        });
        finalAssignments = res.assignments;
        totalScheduledWork += res.scheduledWorkShifts;
        totalLinkedMirrored = Math.max(totalLinkedMirrored, res.linkedMirroredCount);
        totalCoverAssignments += res.coverAssignmentsCount;
        if (allDiagnostics.length < 12) {
          allDiagnostics.push(...res.diagnostics.slice(0, 12 - allDiagnostics.length));
        }
      }
    } else {
      const targetDates = req.scope === 'month' ? getMonthDates(anchorDate) : dates;
      const result = generateAutoSchedule({
        dates: targetDates,
        employees: updatedVisibleEmployees,
        shiftTypes: data.shiftTypes,
        existingAssignments: data.assignments,
        settings: data.settings,
        offShiftId: req.offShiftId,
        morningShiftId: req.morningShiftId,
        afternoonShiftId: req.afternoonShiftId,
        sundayShiftId: req.sundayShiftId,
        minWeekdayStaff: req.minWeekdayStaff,
        minMorningStaff: req.minMorningStaff,
        minAfternoonStaff: req.minAfternoonStaff,
        minSundayStaff: req.minSundayStaff,
        minSundaysOffPerMonth: req.minSundaysOffPerMonth,
        noConsecutiveSundays: req.noConsecutiveSundays,
        maxConsecutiveDays: req.maxConsecutiveDays,
        minRestHours: req.minRestHours,
        respectWorkloadLimit: req.respectWorkloadLimit,
        respectLinks: req.respectLinks,
        respectCovers: req.respectCovers,
        overwriteExisting: req.overwriteExisting,
      });
      finalAssignments = result.assignments;
      totalScheduledWork = result.scheduledWorkShifts;
      totalLinkedMirrored = result.linkedMirroredCount;
      totalCoverAssignments = result.coverAssignmentsCount;
      allDiagnostics.push(...result.diagnostics);
    }

    setData((prev) => ({
      ...prev,
      employees: applyWorkloadOverrides(prev.employees),
      settings: {
        ...prev.settings,
        morningShiftId: req.morningShiftId,
        afternoonShiftId: req.afternoonShiftId,
        sundayShiftId: req.sundayShiftId,
        minMorningStaff: req.minMorningStaff,
        minAfternoonStaff: req.minAfternoonStaff,
        minWeekdayStaff: req.minWeekdayStaff,
        minSundayStaff: req.minSundayStaff,
        minSundaysOffPerMonth: req.minSundaysOffPerMonth,
        noConsecutiveSundays: req.noConsecutiveSundays,
        maxConsecutiveDays: req.maxConsecutiveDays,
        minRestHours: req.minRestHours,
      },
      assignments: finalAssignments,
    }));

    setGenerationDiagnostics(allDiagnostics);

    if (req.scope === 'year' && viewMode !== 'year') {
      setViewMode('year');
    } else if (req.scope === 'month' && viewMode !== 'month') {
      setViewMode('month');
    }

    if (allDiagnostics.length > 0) {
      showToast('Escala gerada com pendências — veja "Resolva dessa forma" abaixo da tabela.');
    } else {
      const extras: string[] = [];
      if (totalLinkedMirrored > 0) extras.push(`${totalLinkedMirrored} linkada(s)`);
      if (totalCoverAssignments > 0) extras.push(`${totalCoverAssignments} cobertura(s) de folga`);
      showToast(
        req.scope === 'year'
          ? `Escala anual de ${anchorDate.getFullYear()} gerada! ${totalScheduledWork} turnos distribuídos nos 12 meses.`
          : `Escala gerada perfeitamente! ${totalScheduledWork} turnos${extras.length ? ` · ${extras.join(', ')}` : ''}.`
      );
    }
  };

  const handleCopyPreviousPeriod = (visibleEmployees: Employee[]) => {
    const stepDays = dates.length;
    let copied = 0;
    let skippedByBlock = 0;

    setData((prev) => {
      const sMap = new Map(prev.shiftTypes.map((s) => [s.id, s]));
      const nextAssignments = { ...prev.assignments };

      // Independent employees first, then linked employees (so companion presence is checked accurately)
      const ordered = [...visibleEmployees].sort(
        (a, b) => getEmployeeLinkIds(a).length - getEmployeeLinkIds(b).length
      );

      for (const emp of ordered) {
        for (const date of dates) {
          const dk = toDateKey(date);
          const prevKey = makeAssignmentKey(emp.id, toDateKey(addDays(date, -stepDays)));
          const prevVal = prev.assignments[prevKey];
          if (!prevVal) continue;

          if (isWorkingAssignment(prevVal, sMap)) {
            const comp = checkCompanionSatisfied(emp, dk, prevVal.shiftId, nextAssignments, prev.employees, sMap);
            if (!comp.ok) {
              skippedByBlock += 1;
              continue;
            }
          }

          const block = checkWorkloadBlock(emp, dk, prevVal, nextAssignments, sMap, prev.settings);
          if (block.blocked) {
            skippedByBlock += 1;
            continue;
          }
          nextAssignments[makeAssignmentKey(emp.id, dk)] = { ...prevVal };
          copied += 1;
        }
      }

      return { ...prev, assignments: nextAssignments };
    });

    if (copied > 0) {
      showToast(
        `${copied} turno(s) copiados.${skippedByBlock > 0 ? ` (${skippedByBlock} bloqueados por limite/link)` : ''}`
      );
    } else {
      showToast('Sem turnos no período anterior para copiar.');
    }
  };

  const handleClearPeriod = (visibleEmployees: Employee[]) => {
    if (!window.confirm('Limpar todos os turnos deste período?')) return;
    setData((prev) => {
      const nextAssignments = { ...prev.assignments };
      for (const emp of visibleEmployees) {
        for (const date of dates) {
          delete nextAssignments[makeAssignmentKey(emp.id, toDateKey(date))];
        }
      }
      return { ...prev, assignments: nextAssignments };
    });
    showToast('Período limpo.');
  };

  const handleExportCSV = (visibleEmployees: Employee[]) => {
    const csv = buildScheduleCSV(data, visibleEmployees, dates);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `escala_${toDateKey(dates[0])}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('CSV exportado.');
  };

  const handleOpenPdfModal = (candidateEmployees: Employee[], customAnchorDate?: Date) => {
    setPdfModalEmployees(candidateEmployees);
    setPdfAnchorDate(customAnchorDate ?? null);
    setPdfModalOpen(true);
  };

  const handleConfirmMonthlyPDF = async (visibleEmployees: Employee[], includeSummaryPage: boolean) => {
    try {
      const { exportMonthlySchedulePDF } = await import('./utils/pdfExport');
      const targetAnchor = pdfAnchorDate ?? anchorDate;
      const result = exportMonthlySchedulePDF(data, visibleEmployees, targetAnchor, { includeSummaryPage });
      const totalPool = (pdfModalEmployees ?? activeEmployees).length;
      const hiddenCount = Math.max(0, totalPool - visibleEmployees.length);
      showToast(
        hiddenCount > 0
          ? `PDF gerado com ${visibleEmployees.length} funcionário(s) (${hiddenCount} oculto(s)): ${result.filename}`
          : `PDF calendário gerado (${result.dayCount} dias): ${result.filename}`
      );
    } catch (err) {
      console.error('Erro ao gerar PDF mensal:', err);
      const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
      showToast(`Erro ao gerar o PDF mensal${detail}. Tente recarregar a página (F5).`);
    }
  };

  const handleSaveEmployee = (emp: Employee, syncFromLinkedNow: boolean) => {
    setData((prev) => {
      const exists = prev.employees.some((e) => e.id === emp.id);
      const nextEmployees = exists
        ? prev.employees.map((e) => (e.id === emp.id ? emp : e))
        : [...prev.employees, emp];

      let nextAssignments = prev.assignments;
      if (syncFromLinkedNow && emp.linkedToEmployeeId) {
        nextAssignments = syncLinkedSchedule(prev.assignments, nextEmployees, emp.linkedToEmployeeId);
      }

      return {
        ...prev,
        employees: nextEmployees,
        assignments: nextAssignments,
      };
    });

    if (syncFromLinkedNow && emp.linkedToEmployeeId) {
      const anchor = data.employees.find((e) => e.id === emp.linkedToEmployeeId);
      showToast(`"${emp.name}" salva e linkada com ${anchor?.name ?? 'colega'}.`);
    } else {
      showToast(`"${emp.name}" salva.`);
    }
  };

  const handleDeleteEmployee = (id: string) => {
    setData((prev) => {
      const nextAssignments = { ...prev.assignments };
      for (const key of Object.keys(nextAssignments)) {
        if (key.startsWith(`${id}__`)) delete nextAssignments[key];
      }
      return {
        ...prev,
        employees: prev.employees
          .filter((e) => e.id !== id)
          .map((e) => {
            const nextLinks = getEmployeeLinkIds(e).filter((lid) => lid !== id);
            return {
              ...e,
              linkedToEmployeeId: nextLinks[0] ?? '',
              linkedEmployeeIds: nextLinks,
              coveredByEmployeeId: e.coveredByEmployeeId === id ? '' : e.coveredByEmployeeId,
            };
          }),
        assignments: nextAssignments,
      };
    });
    showToast('Funcionário removido.');
  };

  const handleSaveShift = (shift: ShiftType) => {
    setData((prev) => {
      const exists = prev.shiftTypes.some((s) => s.id === shift.id);
      const nextShiftTypes = exists
        ? prev.shiftTypes.map((s) => (s.id === shift.id ? shift : s))
        : [...prev.shiftTypes, shift];
      const resolved = resolveStandardShiftIds(nextShiftTypes, prev.settings);
      return {
        ...prev,
        shiftTypes: nextShiftTypes,
        settings: {
          ...prev.settings,
          morningShiftId: resolved.morningShiftId,
          afternoonShiftId: resolved.afternoonShiftId,
          sundayShiftId: resolved.sundayShiftId,
        },
      };
    });
    showToast(`Turno "${shift.name}" salvo.`);
  };

  const handleDeleteShift = (id: string) => {
    setData((prev) => {
      const nextAssignments = { ...prev.assignments };
      for (const [key, val] of Object.entries(nextAssignments)) {
        if (val.shiftId === id) delete nextAssignments[key];
      }
      const nextShiftTypes = prev.shiftTypes.filter((s) => s.id !== id);
      const resolved = resolveStandardShiftIds(nextShiftTypes, {
        morningShiftId: prev.settings.morningShiftId === id ? '' : prev.settings.morningShiftId,
        afternoonShiftId: prev.settings.afternoonShiftId === id ? '' : prev.settings.afternoonShiftId,
        sundayShiftId: prev.settings.sundayShiftId === id ? '' : prev.settings.sundayShiftId,
      });
      return {
        ...prev,
        shiftTypes: nextShiftTypes,
        settings: {
          ...prev.settings,
          morningShiftId: resolved.morningShiftId,
          afternoonShiftId: resolved.afternoonShiftId,
          sundayShiftId: resolved.sundayShiftId,
        },
        employees: prev.employees.map((e) => ({
          ...e,
          preferredShiftId: e.preferredShiftId === id ? '' : e.preferredShiftId,
          allowedShiftIds: (e.allowedShiftIds ?? []).filter((sid) => sid !== id),
        })),
        assignments: nextAssignments,
      };
    });
    showToast('Turno excluído.');
  };

  const handleApplyCalculatedBakeryShifts = (updates: {
    morningStart: string;
    morningEnd: string;
    afternoonStart: string;
    afternoonEnd: string;
    weekdayBreak: number;
    sundayStart: string;
    sundayEnd: string;
    sundayBreak: number;
  }) => {
    setData((prev) => {
      const mId = prev.settings.morningShiftId || prev.shiftTypes.find((s) => s.code === 'M')?.id;
      const tId = prev.settings.afternoonShiftId || prev.shiftTypes.find((s) => s.code === 'T')?.id;
      const dId = prev.settings.sundayShiftId || prev.shiftTypes.find((s) => s.code === 'DOM')?.id;

      const nextShifts = prev.shiftTypes.map((s) => {
        if (s.id === mId) {
          return { ...s, startTime: updates.morningStart, endTime: updates.morningEnd, breakMinutes: updates.weekdayBreak };
        }
        if (s.id === tId) {
          return { ...s, startTime: updates.afternoonStart, endTime: updates.afternoonEnd, breakMinutes: updates.weekdayBreak };
        }
        if (s.id === dId) {
          return { ...s, startTime: updates.sundayStart, endTime: updates.sundayEnd, breakMinutes: updates.sundayBreak };
        }
        return s;
      });

      const wdRange = `${updates.morningStart} – ${updates.afternoonEnd}`;
      const sunRange = `${updates.sundayStart} – ${updates.sundayEnd}`;

      return {
        ...prev,
        shiftTypes: nextShifts,
        settings: {
          ...prev.settings,
          businessHoursWeekday: wdRange,
          businessHoursSunday: sunRange,
          unitName: `Seg–Sáb ${wdRange} · Dom ${sunRange}`,
        },
      };
    });
    showToast('Horários de entrada e saída atualizados para Manhã, Tarde e Domingo!');
  };

  const handleSaveDepartment = (dept: Department) => {
    setData((prev) => {
      const exists = prev.departments.some((d) => d.id === dept.id);
      return {
        ...prev,
        departments: exists
          ? prev.departments.map((d) => (d.id === dept.id ? dept : d))
          : [...prev.departments, dept],
      };
    });
  };

  const handleDeleteDepartment = (id: string) => {
    setData((prev) => ({
      ...prev,
      departments: prev.departments.filter((d) => d.id !== id),
      employees: prev.employees.map((e) => (e.departmentId === id ? { ...e, departmentId: '' } : e)),
    }));
  };

  const handleUpdateSettings = (patch: Partial<AppSettings>) => {
    setData((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
    if (patch.defaultView) {
      setViewMode(patch.defaultView);
    }
  };

  const handleAddHoliday = (holiday: Holiday) => {
    setData((prev) => ({
      ...prev,
      holidays: [...prev.holidays.filter((h) => h.date !== holiday.date), holiday],
    }));
  };

  const handleRemoveHoliday = (date: string) => {
    setData((prev) => ({
      ...prev,
      holidays: prev.holidays.filter((h) => h.date !== date),
    }));
  };

  const handleExportBackup = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `escala_backup_${toDateKey(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup baixado.');
  };

  const handleImportBackup = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      const validated = validateImportedData(parsed);
      if (!validated) {
        showToast('Arquivo JSON inválido.');
        return;
      }
      setData(validated);
      setViewMode(validated.settings.defaultView);
      showToast('Backup restaurado!');
    } catch {
      showToast('Erro ao ler arquivo.');
    }
  };

  const handleResetDemo = () => {
    if (!window.confirm('Restaurar dados de exemplo nesta empresa?')) return;
    const fresh = createDefaultData();
    setData({
      ...fresh,
      settings: {
        ...fresh.settings,
        companyName: data.settings.companyName || fresh.settings.companyName,
        unitName: data.settings.unitName || fresh.settings.unitName,
      },
    });
    setViewMode(fresh.settings.defaultView);
    setAnchorDate(new Date());
    showToast('Exemplo restaurado.');
  };

  const handleClearAllSchedules = () => {
    if (!window.confirm('Apagar todas as marcações de escala?')) return;
    setData((prev) => ({ ...prev, assignments: {} }));
    showToast('Marcações apagadas.');
  };

  const activeEmployees = useMemo(() => data.employees.filter((e) => e.active), [data.employees]);

  return (
    <>
      <header className="app-header">
        <div className="header-inner">
          <div className="brand-inline">
            <button
              type="button"
              className="btn btn-sm btn-back-home no-print"
              title="Voltar para a tela inicial de empresas"
              onClick={onBackToHome}
            >
              <ArrowLeft size={14} /> Empresas
            </button>

            <div className="brand-mark" aria-hidden="true">
              <img src={brandMarkSvg} alt="" />
            </div>

            {editingTitle ? (
              <input
                className="inline-title-input"
                aria-label="Nome da escala ou empresa"
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitTitle();
                  if (e.key === 'Escape') setEditingTitle(false);
                }}
              />
            ) : (
              <button
                type="button"
                className="inline-title-btn"
                title="Clique para renomear"
                onClick={() => {
                  setTitleDraft(data.settings.companyName);
                  setEditingTitle(true);
                }}
              >
                <span className="inline-title-text">
                  {data.settings.companyName || 'Minha Escala'}
                  <Pencil size={12} className="inline-title-edit-icon no-print" aria-hidden="true" />
                </span>
                {data.settings.unitName ? (
                  <span className="inline-title-sub">{data.settings.unitName}</span>
                ) : null}
              </button>
            )}
          </div>

          <nav className="header-nav no-print" aria-label="Navegação principal">
            <button
              type="button"
              aria-current={activeView === 'schedule' ? 'page' : undefined}
              onClick={() => {
                if (activeView === 'schedule') return;
                onScreenTransition('Escala de Trabalho', 'Carregando grade de turnos...', () =>
                  setActiveView('schedule')
                );
              }}
            >
              Escala
            </button>
            <button
              type="button"
              aria-current={activeView === 'summary' ? 'page' : undefined}
              onClick={() => {
                if (activeView === 'summary') return;
                onScreenTransition('Resumo de Carga Horária', 'Calculando horas e alertas...', () =>
                  setActiveView('summary')
                );
              }}
            >
              Resumo
              {totalAlerts > 0 ? <span className="pill pill-danger">{totalAlerts}</span> : null}
            </button>
          </nav>

          <div className="header-tools no-print">
            <button type="button" className="btn btn-sm" onClick={() => setShiftsModalOpen(true)}>
              <Clock size={14} /> Turnos
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setSettingsModalOpen(true)}>
              <Settings size={14} /> Configurar
            </button>
            <button
              type="button"
              className="btn btn-sm"
              title="Baixar Calendário Mensal em PDF (pronto para imprimir e colar na parede)"
              onClick={() => handleOpenPdfModal(activeEmployees)}
              disabled={activeEmployees.length === 0}
            >
              <FileText size={14} /> PDF Calendário
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              title="Exportar CSV (Excel)"
              aria-label="Exportar CSV"
              onClick={() => handleExportCSV(activeEmployees)}
            >
              <Download size={15} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              title="Imprimir"
              aria-label="Imprimir"
              onClick={() => window.print()}
            >
              <Printer size={15} />
            </button>
          </div>
        </div>
      </header>

      <main id="main-view-anchor" tabIndex={-1} className="app-main view-focus-anchor">
        {activeView === 'schedule' ? (
          <ScheduleGrid
            data={data}
            dates={dates}
            anchorDate={anchorDate}
            viewMode={viewMode}
            onViewModeChange={(mode) => runViewTransition(() => setViewMode(mode))}
            onSelectDateAndMode={(nextDate, nextMode) =>
              runViewTransition(() => {
                setAnchorDate(nextDate);
                setViewMode(nextMode);
              })
            }
            onNavigate={(dir) => setAnchorDate((prev) => shiftAnchorDate(prev, viewMode, dir))}
            onGoToday={() => setAnchorDate(new Date())}
            onSetAssignment={handleSetAssignment}
            onAutoSchedule={handleAutoSchedule}
            onCopyPreviousPeriod={handleCopyPreviousPeriod}
            onClearPeriod={handleClearPeriod}
            onSaveEmployee={handleSaveEmployee}
            onDeleteEmployee={handleDeleteEmployee}
            onOpenShiftsModal={() => setShiftsModalOpen(true)}
            onExportMonthlyPDF={handleOpenPdfModal}
            generationDiagnostics={generationDiagnostics}
            onDismissWarnings={() => setGenerationDiagnostics([])}
            cellFeedback={cellFeedback}
          />
        ) : (
          <div className="view-stage">
            <SummaryPanel
              data={data}
              dates={dates}
              viewMode={viewMode}
              onExportCSV={handleExportCSV}
              onExportMonthlyPDF={handleOpenPdfModal}
            />
          </div>
        )}
      </main>

      <footer className="app-main app-footer-motif no-print" style={{ flex: 0, paddingBlock: '0.9rem 1.75rem' }}>
        <img src={flourishDividerSvg} alt="" aria-hidden="true" />
        <span className="app-footer-script">{data.settings.companyName || 'EscalaPro'}</span>
        <span>Organização de Escalas e Carga Horária</span>
        <span className="app-footer-copyright">
          &copy; {new Date().getFullYear()} <strong>mavie</strong>. Todos os direitos reservados.
        </span>
      </footer>

      <ShiftsManagerDialog
        open={shiftsModalOpen}
        shiftTypes={data.shiftTypes}
        settings={data.settings}
        onClose={() => setShiftsModalOpen(false)}
        onSaveShift={handleSaveShift}
        onDeleteShift={handleDeleteShift}
        onApplyCalculatedBakeryShifts={handleApplyCalculatedBakeryShifts}
      />

      <SettingsDialog
        open={settingsModalOpen}
        data={data}
        onClose={() => setSettingsModalOpen(false)}
        onUpdateSettings={handleUpdateSettings}
        onSaveDepartment={handleSaveDepartment}
        onDeleteDepartment={handleDeleteDepartment}
        onAddHoliday={handleAddHoliday}
        onRemoveHoliday={handleRemoveHoliday}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        onResetDemo={handleResetDemo}
        onClearAllSchedules={handleClearAllSchedules}
      />

      <PdfExportDialog
        open={pdfModalOpen}
        employees={pdfModalEmployees ?? activeEmployees}
        shiftTypes={data.shiftTypes}
        anchorDate={pdfAnchorDate ?? anchorDate}
        hiddenEmployeeIds={pdfHiddenEmployeeIds}
        includeSummaryPage={pdfIncludeSummary}
        onChangeHiddenIds={setPdfHiddenEmployeeIds}
        onChangeIncludeSummary={setPdfIncludeSummary}
        onClose={() => setPdfModalOpen(false)}
        onConfirmExport={handleConfirmMonthlyPDF}
      />
    </>
  );
}

export function App() {
  const [store, setStore] = useState<MultiCompanyStore>(() => loadWorkspaces());
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [loadingOverlay, setLoadingOverlay] = useState<{
    visible: boolean;
    mode: LoadingMode;
    label: string;
    sublabel: string;
  }>({
    visible: true,
    mode: 'splash',
    label: 'EscalaPro',
    sublabel: 'Preparando suas escalas com carinho',
  });
  const toastSeqRef = useRef(0);
  const transitionTimersRef = useRef<number[]>([]);

  const clearTransitionTimers = useCallback(() => {
    for (const id of transitionTimersRef.current) {
      window.clearTimeout(id);
    }
    transitionTimersRef.current = [];
  }, []);

  // Soft boutique splash screen on initial opening (waits for fonts + brief serene reveal)
  useEffect(() => {
    let cancelled = false;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const minDelay = reduced ? 180 : 680;
    const maxDelay = reduced ? 320 : 1150;

    const minTimer = new Promise<void>((resolve) => {
      const id = window.setTimeout(resolve, minDelay);
      transitionTimersRef.current.push(id);
    });
    const fontWait =
      typeof document !== 'undefined' && document.fonts?.ready
        ? Promise.race([
            document.fonts.ready.then(() => undefined),
            new Promise<void>((resolve) => {
              const id = window.setTimeout(resolve, maxDelay);
              transitionTimersRef.current.push(id);
            }),
          ])
        : Promise.resolve();

    Promise.all([minTimer, fontWait]).then(() => {
      if (cancelled) return;
      setLoadingOverlay((prev) => (prev.mode === 'splash' ? { ...prev, visible: false } : prev));
    });

    return () => {
      cancelled = true;
      clearTransitionTimers();
    };
  }, [clearTransitionTimers]);

  // Smooth frosted transition loading screen between major views
  const triggerScreenTransition = useCallback(
    (label: string, sublabel: string, action: () => void) => {
      clearTransitionTimers();
      const reduced =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (reduced) {
        action();
        requestAnimationFrame(() => {
          document.querySelector<HTMLElement>('#main-view-anchor')?.focus({ preventScroll: true });
        });
        return;
      }

      setLoadingOverlay({
        visible: true,
        mode: 'transition',
        label,
        sublabel,
      });

      const swapId = window.setTimeout(() => {
        action();
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        const hideId = window.setTimeout(() => {
          setLoadingOverlay((prev) => ({ ...prev, visible: false }));
          requestAnimationFrame(() => {
            document.querySelector<HTMLElement>('#main-view-anchor')?.focus({ preventScroll: true });
          });
        }, 190);
        transitionTimersRef.current.push(hideId);
      }, 170);

      transitionTimersRef.current.push(swapId);
    },
    [clearTransitionTimers]
  );

  const showToast = useCallback((message: string, variant?: ToastVariant) => {
    toastSeqRef.current += 1;
    setToast({
      id: toastSeqRef.current,
      message,
      variant: variant ?? inferToastVariant(message),
    });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3400);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    saveWorkspaces(store);
  }, [store]);

  const activeCompany = useMemo(
    () => (activeCompanyId ? store.companies.find((c) => c.id === activeCompanyId) ?? null : null),
    [store.companies, activeCompanyId]
  );

  const handleUpdateActiveCompanyData = useCallback(
    (updater: AppData | ((prev: AppData) => AppData)) => {
      if (!activeCompanyId) return;
      const now = new Date().toISOString();
      setStore((prev) => ({
        ...prev,
        companies: prev.companies.map((comp) => {
          if (comp.id !== activeCompanyId) return comp;
          const nextData = typeof updater === 'function' ? updater(comp.data) : updater;
          return {
            ...comp,
            updatedAt: now,
            data: nextData,
          };
        }),
      }));
    },
    [activeCompanyId]
  );

  const handleCreateCompany = useCallback(
    (options: CreateCompanyOptions, openAfterCreate: boolean) => {
      const created = createCompanyWorkspace(options);
      setStore((prev) => ({
        ...prev,
        companies: [...prev.companies, created],
      }));
      if (openAfterCreate) {
        triggerScreenTransition(
          created.data.settings.companyName || 'Nova Empresa',
          'Abrindo escala da empresa...',
          () => setActiveCompanyId(created.id)
        );
      }
      showToast(`Empresa "${created.data.settings.companyName}" criada!`, 'success');
    },
    [showToast, triggerScreenTransition]
  );

  const handleUpdateCompanyMeta = useCallback(
    (
      companyId: string,
      patch: {
        name: string;
        subtitle: string;
        businessHoursWeekday: string;
        businessHoursSunday: string;
        accentColor: string;
      }
    ) => {
      const now = new Date().toISOString();
      setStore((prev) => ({
        ...prev,
        companies: prev.companies.map((c) => {
          if (c.id !== companyId) return c;
          const resolvedSubtitle =
            patch.subtitle ||
            `Seg–Sáb ${patch.businessHoursWeekday} · Dom ${patch.businessHoursSunday}`;
          return {
            ...c,
            accentColor: patch.accentColor,
            updatedAt: now,
            data: {
              ...c.data,
              settings: {
                ...c.data.settings,
                companyName: patch.name,
                unitName: resolvedSubtitle,
                businessHoursWeekday: patch.businessHoursWeekday,
                businessHoursSunday: patch.businessHoursSunday,
              },
            },
          };
        }),
      }));
      showToast(`Dados de "${patch.name}" atualizados.`);
    },
    [showToast]
  );

  const handleDuplicateCompany = useCallback(
    (companyId: string) => {
      const source = store.companies.find((c) => c.id === companyId);
      if (!source) return;
      const nextColor =
        COMPANY_ACCENT_COLORS[store.companies.length % COMPANY_ACCENT_COLORS.length];
      const duplicated = createCompanyWorkspace({
        name: `${source.data.settings.companyName || 'Empresa'} (Cópia)`,
        subtitle: source.data.settings.unitName,
        businessHoursWeekday: source.data.settings.businessHoursWeekday,
        businessHoursSunday: source.data.settings.businessHoursSunday,
        accentColor: nextColor,
        mode: 'duplicate',
        sourceData: source.data,
      });
      setStore((prev) => ({
        ...prev,
        companies: [...prev.companies, duplicated],
      }));
      showToast(`Empresa duplicada: "${duplicated.data.settings.companyName}".`);
    },
    [store.companies, showToast]
  );

  const handleDeleteCompany = useCallback(
    (companyId: string) => {
      const target = store.companies.find((c) => c.id === companyId);
      setStore((prev) => ({
        ...prev,
        companies: prev.companies.filter((c) => c.id !== companyId),
      }));
      if (activeCompanyId === companyId) {
        setActiveCompanyId(null);
      }
      showToast(`Empresa "${target?.data.settings.companyName || 'selecionada'}" excluída.`);
    },
    [store.companies, activeCompanyId, showToast]
  );

  const handleImportCompanyBackup = useCallback(
    async (file: File) => {
      try {
        const parsed = JSON.parse(await file.text());
        const validated = validateImportedData(parsed);
        if (!validated) {
          showToast('Arquivo JSON inválido.');
          return;
        }
        const now = new Date().toISOString();
        const nextColor =
          COMPANY_ACCENT_COLORS[store.companies.length % COMPANY_ACCENT_COLORS.length];
        const imported: CompanyWorkspace = {
          id: createId('comp'),
          accentColor: nextColor,
          createdAt: now,
          updatedAt: now,
          data: validated,
        };
        setStore((prev) => ({
          ...prev,
          companies: [...prev.companies, imported],
        }));
        showToast(`Backup importado como nova empresa: "${validated.settings.companyName}".`);
      } catch {
        showToast('Erro ao ler o arquivo JSON.');
      }
    },
    [store.companies.length, showToast]
  );

  return (
    <div className="app-shell">
      <img
        src={bowSvg}
        alt=""
        aria-hidden="true"
        className="deco-bow deco-bow-left no-print"
      />
      <img
        src={bowSvg}
        alt=""
        aria-hidden="true"
        className="deco-bow deco-bow-right no-print"
      />

      {activeCompany ? (
        <CompanyWorkspaceView
          key={activeCompany.id}
          data={activeCompany.data}
          setData={handleUpdateActiveCompanyData}
          onBackToHome={() =>
            triggerScreenTransition('Suas Empresas', 'Voltando à tela inicial...', () =>
              setActiveCompanyId(null)
            )
          }
          onScreenTransition={triggerScreenTransition}
          showToast={showToast}
        />
      ) : (
        <>
          <header className="app-header">
            <div className="header-inner">
              <div className="brand-inline">
                <div className="brand-mark" aria-hidden="true">
                  <img src={brandMarkSvg} alt="" />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.02rem' }}>
                  <span className="inline-title-text">EscalaPro</span>
                  <span className="inline-title-sub">Gestão de Escalas por Empresa</span>
                </div>
              </div>

              <div className="header-tools no-print">
                <span className="pill pill-accent tabular">
                  {store.companies.length}{' '}
                  {store.companies.length === 1 ? 'empresa cadastrada' : 'empresas cadastradas'}
                </span>
              </div>
            </div>
          </header>

          <main id="main-view-anchor" tabIndex={-1} className="app-main view-focus-anchor">
            <CompaniesHome
              companies={store.companies}
              onSelectCompany={(id) => {
                const target = store.companies.find((c) => c.id === id);
                triggerScreenTransition(
                  target?.data.settings.companyName || 'Empresa',
                  'Abrindo escala da empresa...',
                  () => setActiveCompanyId(id)
                );
              }}
              onCreateCompany={handleCreateCompany}
              onUpdateCompanyMeta={handleUpdateCompanyMeta}
              onDuplicateCompany={handleDuplicateCompany}
              onDeleteCompany={handleDeleteCompany}
              onImportCompanyBackup={handleImportCompanyBackup}
            />
          </main>

          <footer
            className="app-main app-footer-motif no-print"
            style={{ flex: 0, paddingBlock: '0.9rem 1.75rem' }}
          >
            <img src={flourishDividerSvg} alt="" aria-hidden="true" />
            <span className="app-footer-script">EscalaPro</span>
            <span>Organização de Escalas e Carga Horária</span>
            <span className="app-footer-copyright">
              &copy; {new Date().getFullYear()} <strong>mavie</strong>. Todos os direitos reservados.
            </span>
          </footer>
        </>
      )}

      <LoadingScreen
        visible={loadingOverlay.visible}
        mode={loadingOverlay.mode}
        label={loadingOverlay.label}
        sublabel={loadingOverlay.sublabel}
      />

      {toast ? (
        <div
          key={toast.id}
          className={`toast toast-${toast.variant} no-print`}
          role={toast.variant === 'error' ? 'alert' : 'status'}
          aria-live={toast.variant === 'error' ? 'assertive' : 'polite'}
        >
          <span className="toast-icon" aria-hidden="true">
            {toast.variant === 'success' ? (
              <CheckCircle2 size={15} />
            ) : toast.variant === 'error' ? (
              <AlertCircle size={15} />
            ) : (
              <Info size={15} />
            )}
          </span>
          <span>{toast.message}</span>
        </div>
      ) : null}
    </div>
  );
}

export default App;
