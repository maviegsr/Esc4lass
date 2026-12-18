import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eraser,
  FileText,
  Link2,
  Lock,
  Pencil,
  Plus,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AppData,
  DiagnosticCategory,
  Employee,
  EmployeeAlert,
  ScheduleDiagnostic,
  ShiftAssignment,
  ViewMode,
} from '../types/schedule';
import {
  computeDailyCoverageAlerts,
  computeEmployeeStats,
  formatMinutes,
  formatPeriodLabel,
  getAssignmentMinutes,
  getEmployeeLinkIds,
  getShiftTypeMinutes,
  getWeekdayShort,
  isEmployeeLimitReachedOnDate,
  makeAssignmentKey,
  resolveStandardShiftIds,
  toDateKey,
} from '../utils/time';
import { AutoScheduleDialog, type AutoScheduleRequest } from './AutoScheduleDialog';
import { AnnualScheduleView } from './AnnualScheduleView';
import { CellEditDialog } from './CellEditDialog';
import { DiagnosticsPanel } from './DiagnosticsPanel';
import { EmployeeEditDialog } from './EmployeeEditDialog';
import bowSvg from '../assets/bow.svg';

interface ScheduleGridProps {
  data: AppData;
  dates: Date[];
  anchorDate: Date;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  onSelectDateAndMode: (date: Date, mode: ViewMode) => void;
  onNavigate: (direction: -1 | 1) => void;
  onGoToday: () => void;
  onSetAssignment: (employeeId: string, dateKey: string, assignment: ShiftAssignment | null) => void;
  onAutoSchedule: (req: AutoScheduleRequest, visibleEmployees: Employee[]) => void;
  onCopyPreviousPeriod: (visibleEmployees: Employee[]) => void;
  onClearPeriod: (visibleEmployees: Employee[]) => void;
  onSaveEmployee: (emp: Employee, syncFromLinkedNow: boolean) => void;
  onDeleteEmployee: (id: string) => void;
  onOpenShiftsModal: () => void;
  onExportMonthlyPDF: (visibleEmployees: Employee[], customAnchorDate?: Date) => void;
  generationDiagnostics: ScheduleDiagnostic[];
  onDismissWarnings: () => void;
  cellFeedback?: { key: string; type: 'ok' | 'err'; seq: number } | null;
}

const ERASER_TOKEN = '__ERASER__';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function ScheduleGrid({
  data,
  dates,
  anchorDate,
  viewMode,
  onViewModeChange,
  onSelectDateAndMode,
  onNavigate,
  onGoToday,
  onSetAssignment,
  onAutoSchedule,
  onCopyPreviousPeriod,
  onClearPeriod,
  onSaveEmployee,
  onDeleteEmployee,
  onOpenShiftsModal,
  onExportMonthlyPDF,
  generationDiagnostics,
  onDismissWarnings,
  cellFeedback,
}: ScheduleGridProps) {
  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [brushShiftId, setBrushShiftId] = useState<string | null>(null);
  const [editingCell, setEditingCell] = useState<{ employee: Employee; dateKey: string } | null>(null);
  const [employeeModal, setEmployeeModal] = useState<{ open: boolean; employee: Employee | null }>({
    open: false,
    employee: null,
  });
  const [autoScheduleOpen, setAutoScheduleOpen] = useState(false);

  const todayKey = toDateKey(new Date());
  const shiftMap = useMemo(() => new Map(data.shiftTypes.map((s) => [s.id, s])), [data.shiftTypes]);
  const empMap = useMemo(() => new Map(data.employees.map((e) => [e.id, e])), [data.employees]);
  const holidayMap = useMemo(() => new Map(data.holidays.map((h) => [h.date, h.name])), [data.holidays]);
  const holidaySet = useMemo(() => new Set(data.holidays.map((h) => h.date)), [data.holidays]);

  const activeEmployees = useMemo(() => {
    return data.employees.filter((emp) => {
      if (!emp.active) return false;
      if (departmentFilter !== 'ALL' && emp.departmentId !== departmentFilter) return false;
      return true;
    });
  }, [data.employees, departmentFilter]);

  const statsByEmployee = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeEmployeeStats>>();
    for (const emp of activeEmployees) {
      map.set(
        emp.id,
        computeEmployeeStats(emp, dates, data.assignments, shiftMap, holidaySet, data.settings, data.employees)
      );
    }
    return map;
  }, [activeEmployees, dates, data.assignments, shiftMap, holidaySet, data.settings, data.employees]);

  const grandTotals = useMemo(() => {
    let workedMinutes = 0;
    let targetMinutes = 0;
    for (const st of statsByEmployee.values()) {
      workedMinutes += st.workedMinutes;
      targetMinutes += st.targetMinutes;
    }
    return {
      workedMinutes,
      balanceMinutes: workedMinutes - targetMinutes,
    };
  }, [statsByEmployee]);

  const dailySummary = useMemo(() => {
    const minMorning = Math.max(1, data.settings.minMorningStaff || 1);
    const minAfternoon = Math.max(1, data.settings.minAfternoonStaff || 1);
    const minSunday = Math.max(1, data.settings.minSundayStaff || 3);
    const resolved = resolveStandardShiftIds(data.shiftTypes, data.settings);
    const morningId = resolved.morningShiftId;
    const afternoonId = resolved.afternoonShiftId;
    const hasShiftSplit = Boolean(
      morningId && afternoonId && morningId !== afternoonId && shiftMap.has(morningId) && shiftMap.has(afternoonId)
    );
    const morningCode = (morningId && shiftMap.get(morningId)?.code) || 'M';
    const afternoonCode = (afternoonId && shiftMap.get(afternoonId)?.code) || 'T';

    return dates.map((date) => {
      const dateKey = toDateKey(date);
      const isSunday = date.getDay() === 0;
      let workingCount = 0;
      let morningCount = 0;
      let afternoonCount = 0;
      let dayMinutes = 0;
      for (const emp of activeEmployees) {
        const a = data.assignments[makeAssignmentKey(emp.id, dateKey)];
        if (!a) continue;
        const shift = shiftMap.get(a.shiftId);
        const mins = getAssignmentMinutes(a, shiftMap);
        if (shift?.countsAsWork || mins > 0) {
          workingCount += 1;
          dayMinutes += mins;
          if (hasShiftSplit && a.shiftId === morningId) morningCount += 1;
          if (hasShiftSplit && a.shiftId === afternoonId) afternoonCount += 1;
        }
      }
      const minTotalWeekday = Math.max(1, data.settings.minWeekdayStaff || 1, minMorning + minAfternoon);
      const isLow = isSunday
        ? workingCount < minSunday
        : hasShiftSplit
          ? morningCount < minMorning ||
            afternoonCount < minAfternoon ||
            workingCount < minTotalWeekday ||
            workingCount === 0
          : workingCount < minTotalWeekday;

      return {
        dateKey,
        isSunday,
        hasShiftSplit,
        morningCode,
        afternoonCode,
        morningCount,
        afternoonCount,
        minMorning,
        minAfternoon,
        minTotalWeekday,
        minSunday,
        workingCount,
        dayMinutes,
        isLow,
      };
    });
  }, [dates, activeEmployees, data.assignments, shiftMap, data.settings]);

  const periodLabel = formatPeriodLabel(dates, viewMode);

  // Summarize any live coverage or employee rule issues in the displayed table (categorized + "Resolva dessa forma")
  const liveTableIssues = useMemo<ScheduleDiagnostic[]>(() => {
    const issues: ScheduleDiagnostic[] = [];
    const covAlerts = computeDailyCoverageAlerts(dates, activeEmployees, data.assignments, shiftMap, data.settings);
    const resolved = resolveStandardShiftIds(data.shiftTypes, data.settings);
    const morningName = resolved.morningShiftId ? shiftMap.get(resolved.morningShiftId)?.name : undefined;
    const afternoonName = resolved.afternoonShiftId ? shiftMap.get(resolved.afternoonShiftId)?.name : undefined;

    const shortDate = (dk: string) => {
      const [, m, d] = dk.split('-');
      return `${d}/${m}`;
    };
    const fmtList = (arr: string[]) => (arr.length <= 6 ? arr.join(', ') : `${arr.slice(0, 6).join(', ')} (+${arr.length - 6})`);

    const zeroDays = covAlerts.filter((a) => a.workingCount === 0).map((a) => shortDate(a.date));
    const lowSun = covAlerts
      .filter((a) => a.isSunday && a.workingCount > 0)
      .map((a) => `${shortDate(a.date)} (${a.workingCount}/${a.requiredCount})`);
    const lowMorning = covAlerts
      .filter((a) => !a.isSunday && a.shiftLabel && a.shiftLabel === morningName)
      .map((a) => `${shortDate(a.date)} (${a.workingCount}/${a.requiredCount})`);
    const lowAfternoon = covAlerts
      .filter((a) => !a.isSunday && a.shiftLabel && a.shiftLabel === afternoonName)
      .map((a) => `${shortDate(a.date)} (${a.workingCount}/${a.requiredCount})`);
    const lowWeekdayTotal = covAlerts
      .filter((a) => !a.isSunday && !a.shiftLabel && a.workingCount > 0)
      .map((a) => `${shortDate(a.date)} (${a.workingCount}/${a.requiredCount})`);

    if (zeroDays.length > 0) {
      issues.push({
        category: 'coverage',
        severity: 'danger',
        subject: 'Padaria fechada',
        problem: `Dia(s) com 0 funcionários escalados: ${fmtList(zeroDays)}.`,
        solution: 'Clique nas células desses dias para escalar alguém ou clique em "Escalar Auto" para preencher o mês.',
      });
    }
    if (lowSun.length > 0) {
      issues.push({
        category: 'sunday',
        severity: 'danger',
        subject: 'Domingos',
        problem: `Abaixo do mínimo de ${Math.max(1, data.settings.minSundayStaff)} funcionários em: ${fmtList(lowSun)}.`,
        solution:
          'Escale mais pessoas nesses domingos (que não tenham trabalhado no domingo anterior), adicione mais funcionários ou reduza o mínimo de Domingos em "Escalar Auto".',
      });
    }
    if (lowMorning.length > 0) {
      issues.push({
        category: 'coverage',
        severity: lowMorning.some((s) => s.includes('(0/')) ? 'danger' : 'warning',
        subject: 'Turno Manhã',
        problem: `Abaixo de ${Math.max(1, data.settings.minMorningStaff)} pessoa(s) em: ${fmtList(lowMorning)}.`,
        solution:
          'Escale mais pessoas na Manhã nesses dias, marque 1 funcionária da Tarde como flexível ("Manhã / Tarde") clicando no nome dela, ou cadastre mais 1 pessoa para a Manhã.',
      });
    }
    if (lowAfternoon.length > 0) {
      issues.push({
        category: 'coverage',
        severity: lowAfternoon.some((s) => s.includes('(0/')) ? 'danger' : 'warning',
        subject: 'Turno Tarde',
        problem: `Abaixo de ${Math.max(1, data.settings.minAfternoonStaff)} pessoa(s) em: ${fmtList(lowAfternoon)}.`,
        solution:
          'Clique em 1 ou 2 funcionários e marque ambos os turnos ("Manhã" e "Tarde" — flexível) para cobrir sábados sem violar 11h de descanso, ou cadastre mais 1 pessoa para a Tarde.',
      });
    }
    if (lowWeekdayTotal.length > 0 && lowMorning.length === 0 && lowAfternoon.length === 0) {
      issues.push({
        category: 'coverage',
        severity: 'warning',
        subject: 'Total Seg–Sáb',
        problem: `Abaixo de ${Math.max(1, data.settings.minWeekdayStaff, data.settings.minMorningStaff + data.settings.minAfternoonStaff)} funcionários em: ${fmtList(lowWeekdayTotal)}.`,
        solution: 'Escale mais pessoas nesses dias ou ajuste os mínimos de Manhã e Tarde em "Escalar Auto".',
      });
    }

    const alertTypeToCategory = (type: EmployeeAlert['type']): DiagnosticCategory => {
      if (type === 'consecutive_sundays' || type === 'sundays_off') return 'sunday';
      if (type === 'link_alone') return 'links';
      if (type === 'interjornada' || type === 'consecutive') return 'rest_streak';
      return 'workload';
    };

    for (const emp of activeEmployees) {
      const st = statsByEmployee.get(emp.id);
      if (!st) continue;
      for (const al of st.alerts) {
        issues.push({
          category: alertTypeToCategory(al.type),
          severity: al.severity,
          subject: emp.name,
          problem: `${al.message}.`,
          solution: al.solution,
        });
      }
    }
    return issues;
  }, [dates, activeEmployees, data.assignments, data.shiftTypes, shiftMap, data.settings, statsByEmployee]);

  const handleCellClick = (employee: Employee, dateKey: string, openModalForce = false) => {
    if (openModalForce || !brushShiftId) {
      setEditingCell({ employee, dateKey });
      return;
    }
    if (brushShiftId === ERASER_TOKEN) {
      onSetAssignment(employee.id, dateKey, null);
      return;
    }
    const existing = data.assignments[makeAssignmentKey(employee.id, dateKey)];
    if (existing && existing.shiftId === brushShiftId && !existing.customStartTime && !existing.note) {
      onSetAssignment(employee.id, dateKey, null);
    } else {
      onSetAssignment(employee.id, dateKey, { shiftId: brushShiftId });
    }
  };

  return (
    <>
      {/* Minimal 1-row Period & Quick Actions Bar */}
      <div className="workspace-bar no-print">
        <div className="period-nav">
          <button type="button" className="btn btn-icon" aria-label="Período anterior" onClick={() => onNavigate(-1)}>
            <ChevronLeft size={16} />
          </button>
          <button type="button" className="btn btn-sm" onClick={onGoToday}>
            Hoje
          </button>
          <button type="button" className="btn btn-icon" aria-label="Próximo período" onClick={() => onNavigate(1)}>
            <ChevronRight size={16} />
          </button>
          <span className="period-title-wrap">
            <img src={bowSvg} alt="" aria-hidden="true" className="ornament-bow" />
            <span className="period-title wavy-underline">{periodLabel}</span>
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
          <div className="segmented" role="group" aria-label="Período exibido">
            {(['week', 'biweek', 'month', 'year'] as ViewMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={viewMode === mode}
                onClick={() => onViewModeChange(mode)}
              >
                {mode === 'week' ? 'Semana' : mode === 'biweek' ? 'Quinzena' : mode === 'month' ? 'Mês' : 'Ano'}
              </button>
            ))}
          </div>

          {data.departments.length > 1 ? (
            <select
              className="select"
              aria-label="Filtrar setor"
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
              style={{ inlineSize: 'auto', paddingBlock: '0.35rem', fontSize: '0.8rem' }}
            >
              <option value="ALL">Todos os setores</option>
              {data.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          ) : null}

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setAutoScheduleOpen(true)}
            disabled={activeEmployees.length === 0 || data.shiftTypes.length === 0}
          >
            <Sparkles size={14} /> Escalar Auto
          </button>

          <button
            type="button"
            className="btn btn-sm"
            title="Baixar Calendário Mensal em PDF (pronto para colar na parede)"
            onClick={() => onExportMonthlyPDF(activeEmployees)}
            disabled={activeEmployees.length === 0}
          >
            <FileText size={14} /> PDF Calendário
          </button>

          <button
            type="button"
            className="btn btn-sm"
            title="Copiar escala do período anterior"
            onClick={() => onCopyPreviousPeriod(activeEmployees)}
            disabled={activeEmployees.length === 0}
          >
            <Copy size={14} /> Copiar anterior
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-icon"
            title="Limpar turnos do período"
            aria-label="Limpar turnos do período"
            onClick={() => onClearPeriod(activeEmployees)}
            disabled={activeEmployees.length === 0}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>

      {viewMode === 'year' ? (
        <div className="view-stage">
          <AnnualScheduleView
            data={data}
            year={anchorDate.getFullYear()}
            employees={activeEmployees}
            onOpenMonth={(yr, monthIdx) =>
              onSelectDateAndMode(new Date(yr, monthIdx, 1, 12, 0, 0, 0), 'month')
            }
            onExportMonthPDF={(monthDate, emps) => onExportMonthlyPDF(emps, monthDate)}
          />
        </div>
      ) : (
        <div key={viewMode} className="view-stage" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {/* Compact Liquid Glass Quick Status Strip */}
      <div className="glass-strip no-print">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap', fontSize: '0.8rem' }}>
          <button
            type="button"
            className="pill pill-neutral"
            style={{
              border: '1px solid var(--border)',
              background: 'var(--glass-strong)',
              padding: '0.24rem 0.62rem',
              cursor: 'pointer',
              color: 'var(--text)',
            }}
            title="Clique para ajustar cobertura e gerar escala automática"
            onClick={() => setAutoScheduleOpen(true)}
          >
            Meta: <strong>{Math.max(1, data.settings.minMorningStaff)} Manhã</strong> ·{' '}
            <strong>{Math.max(1, data.settings.minAfternoonStaff)} Tarde</strong> (Seg–Sáb) ·{' '}
            <strong>{Math.max(1, data.settings.minSundayStaff)} Dom</strong>
          </button>
          <span className="tabular" style={{ color: 'var(--text-muted)' }}>
            Total escalado: <strong style={{ color: 'var(--text)' }}>{formatMinutes(grandTotals.workedMinutes)}</strong>
          </span>
        </div>

        <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
          {brushShiftId
            ? brushShiftId === ERASER_TOKEN
              ? 'Modo borracha: clique nos dias para limpar'
              : `Modo pincel (${shiftMap.get(brushShiftId)?.name ?? ''}): clique nos dias para preencher · Botão direito edita`
            : 'Clique no nome para editar pessoa · Clique no dia para editar turno'}
        </span>
      </div>

      {/* Slim Shift Brush Bar */}
      <div className="brush-strip no-print" role="group" aria-label="Seleção rápida de turnos">
        <span className="brush-label">Clique rápido:</span>

        <button
          type="button"
          className="shift-chip"
          aria-pressed={brushShiftId === null}
          onClick={() => setBrushShiftId(null)}
        >
          Editar dia
        </button>

        {data.shiftTypes.map((shift) => {
          const mins = getShiftTypeMinutes(shift);
          return (
            <button
              key={shift.id}
              type="button"
              className="shift-chip"
              aria-pressed={brushShiftId === shift.id}
              style={{ '--chip-color': shift.color } as React.CSSProperties}
              onClick={() => setBrushShiftId(brushShiftId === shift.id ? null : shift.id)}
              title={
                shift.countsAsWork
                  ? `${shift.name}: ${shift.startTime}–${shift.endTime} (${formatMinutes(mins)})`
                  : shift.name
              }
            >
              <span className="shift-dot" />
              <span>{shift.code}</span>
              <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>
                {shift.countsAsWork ? formatMinutes(mins) : shift.name}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          className="shift-chip"
          aria-pressed={brushShiftId === ERASER_TOKEN}
          style={{ '--chip-color': '#9b1c2c' } as React.CSSProperties}
          onClick={() => setBrushShiftId(brushShiftId === ERASER_TOKEN ? null : ERASER_TOKEN)}
        >
          <Eraser size={12} /> Limpar
        </button>

        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ marginInlineStart: 'auto' }}
          onClick={onOpenShiftsModal}
        >
          <Settings2 size={13} /> Editar turnos
        </button>
      </div>

      {/* Minimalist Sticky Schedule Table */}
      <div
        tabIndex={0}
        role="region"
        aria-labelledby="schedule-table-caption"
        className="table-wrapper"
      >
        <table className={`schedule-table ${viewMode === 'month' ? 'compact' : ''}`}>
          <caption id="schedule-table-caption">
            Escala {data.settings.companyName} — {periodLabel}
          </caption>

          <thead>
            <tr>
              <th scope="col">Funcionário</th>
              {dates.map((date) => {
                const dateKey = toDateKey(date);
                const isToday = dateKey === todayKey;
                const isWeekend = date.getDay() === 0 || date.getDay() === 6;
                const holidayName = holidayMap.get(dateKey);
                const colClass = isToday
                  ? 'col-today'
                  : holidayName
                    ? 'col-holiday'
                    : isWeekend && data.settings.showWeekendsHighlight
                      ? 'col-weekend'
                      : '';
                return (
                  <th key={dateKey} scope="col" className={colClass} title={holidayName || undefined}>
                    <div className="day-header">
                      <span className="day-weekday">{getWeekdayShort(date)}</span>
                      <span className="day-num tabular">
                        {String(date.getDate()).padStart(2, '0')}/{String(date.getMonth() + 1).padStart(2, '0')}
                      </span>
                      {holidayName ? <span className="day-holiday-dot">Feriado</span> : null}
                    </div>
                  </th>
                );
              })}
              <th scope="col" className="summary-col">
                Carga Horária
              </th>
            </tr>
          </thead>

          <tbody>
            {activeEmployees.map((emp) => {
              const stats = statsByEmployee.get(emp.id)!;
              const allowedShiftNames = Array.from(
                new Set([emp.preferredShiftId, ...(emp.allowedShiftIds ?? [])].filter(Boolean))
              )
                .map((id) => shiftMap.get(id)?.name)
                .filter((n): n is string => Boolean(n));
              const shiftLabel = allowedShiftNames.length > 0 ? allowedShiftNames.join(' / ') : emp.role || 'Sem turno';
              const linkIds = getEmployeeLinkIds(emp);
              const linkedCompanions = linkIds
                .map((id) => empMap.get(id))
                .filter((e): e is Employee => Boolean(e));
              const coverEmp = emp.coveredByEmployeeId ? empMap.get(emp.coveredByEmployeeId) : undefined;
              const isLockedPeriod =
                data.settings.autoBlockOnLimit && emp.blockOnLimit && stats.isAtOrOverLimit;

              const balanceClass =
                stats.alerts.some((a) => a.severity === 'danger')
                  ? 'pill-danger'
                  : stats.balanceMinutes > data.settings.overtimeAlertHours * 60
                    ? 'pill-warn'
                    : stats.balanceMinutes >= 0
                      ? 'pill-ok'
                      : 'pill-neutral';

              return (
                <tr key={emp.id}>
                  <th scope="row">
                    <button
                      type="button"
                      className="emp-row-btn"
                      title="Clique para editar nome, turno, carga horária, bloqueio ou link"
                      onClick={() => setEmployeeModal({ open: true, employee: emp })}
                    >
                      <span className="emp-avatar" style={{ background: emp.color }}>
                        {getInitials(emp.name)}
                      </span>
                      <span className="emp-meta">
                        <span className="emp-name">{emp.name}</span>
                        <span className="emp-role">
                          {shiftLabel} · {emp.weeklyTargetHours}h/
                          {emp.targetPeriod === 'month' ? 'mês' : 'sem'}
                        </span>
                        {linkedCompanions.length > 0 ? (
                          <span className="emp-link-badge">
                            <Link2 size={10} /> Com {linkedCompanions.map((c) => c.name).join(' ou ')}
                            {emp.flexibleSundayLink ? ' (Dom livre)' : ''}
                          </span>
                        ) : null}
                        {coverEmp ? (
                          <span className="emp-link-badge" style={{ color: 'var(--success)' }}>
                            <ShieldCheck size={10} /> Folga: {coverEmp.name} cobre
                          </span>
                        ) : null}
                      </span>
                      <Pencil size={13} className="emp-edit-hint no-print" aria-hidden="true" />
                    </button>
                  </th>

                  {dates.map((date) => {
                    const dateKey = toDateKey(date);
                    const isToday = dateKey === todayKey;
                    const isWeekend = date.getDay() === 0 || date.getDay() === 6;
                    const holidayName = holidayMap.get(dateKey);
                    const colClass = isToday
                      ? 'col-today'
                      : holidayName
                        ? 'col-holiday'
                        : isWeekend && data.settings.showWeekendsHighlight
                          ? 'col-weekend'
                          : '';

                    const cellKey = makeAssignmentKey(emp.id, dateKey);
                    const assignment = data.assignments[cellKey];
                    const fbClass =
                      cellFeedback?.key === cellKey
                        ? cellFeedback.type === 'ok'
                          ? 'cell-feedback-ok'
                          : 'cell-feedback-err'
                        : '';
                    const shift = assignment ? shiftMap.get(assignment.shiftId) : undefined;
                    const mins = getAssignmentMinutes(assignment, shiftMap);
                    const hasCustom = Boolean(
                      assignment?.note || assignment?.customStartTime || assignment?.extraMinutes
                    );
                    const isCellLocked =
                      (!shift || !shift.countsAsWork) &&
                      isEmployeeLimitReachedOnDate(emp, dateKey, data.assignments, shiftMap, data.settings);

                    const tooltip = isCellLocked
                      ? `Bloqueado antes de escalar: ${emp.name} atingiu a carga horária limite (${emp.weeklyTargetHours}h/${emp.targetPeriod === 'month' ? 'mês' : 'sem'})`
                      : shift
                        ? `${shift.name}${
                            assignment?.customStartTime
                              ? ` (${assignment.customStartTime}–${assignment.customEndTime})`
                              : shift.startTime
                                ? ` (${shift.startTime}–${shift.endTime})`
                                : ''
                          }${mins > 0 ? ` · ${formatMinutes(mins)}` : ''}${
                            assignment?.note ? ` · ${assignment.note}` : ''
                          }`
                        : 'Clique para definir turno';

                    const displayStart = assignment?.customStartTime ?? shift?.startTime ?? '';
                    const displayEnd = assignment?.customEndTime ?? shift?.endTime ?? '';
                    const hasTimeRange = Boolean(displayStart && displayEnd && shift?.countsAsWork);

                    return (
                      <td key={dateKey} className={colClass}>
                        <button
                          type="button"
                          className={`cell-btn ${shift ? 'assigned' : ''} ${isCellLocked ? 'locked' : ''} ${fbClass}`}
                          style={shift ? ({ '--cell-color': shift.color } as React.CSSProperties) : undefined}
                          title={tooltip}
                          aria-label={`${emp.name}, ${getWeekdayShort(date)} ${date.getDate()}/${date.getMonth() + 1}: ${
                            shift
                              ? `${shift.name}${hasTimeRange ? ` ${displayStart} às ${displayEnd}` : ''} ${mins > 0 ? formatMinutes(mins) : ''}`
                              : isCellLocked
                                ? 'bloqueado'
                                : 'vazio'
                          }`}
                          onClick={(e) => handleCellClick(emp, dateKey, e.shiftKey)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            handleCellClick(emp, dateKey, true);
                          }}
                        >
                          {shift ? (
                            <>
                              <span className="cell-code">{shift.code}</span>
                              {viewMode !== 'month' && hasTimeRange ? (
                                <span className="cell-times tabular">
                                  {displayStart}–{displayEnd}
                                </span>
                              ) : null}
                              {data.settings.showShiftHoursInCell && mins > 0 ? (
                                <span className="cell-hours tabular">{formatMinutes(mins)}</span>
                              ) : null}
                              {isCellLocked ? (
                                <Lock
                                  size={9}
                                  aria-hidden="true"
                                  style={{
                                    position: 'absolute',
                                    insetBlockStart: '3px',
                                    insetInlineEnd: '3px',
                                    color: 'var(--text-subtle)',
                                  }}
                                />
                              ) : hasCustom ? (
                                <span className="cell-note-dot" aria-hidden="true" />
                              ) : null}
                            </>
                          ) : isCellLocked ? (
                            <Lock size={12} style={{ color: 'var(--text-subtle)' }} aria-hidden="true" />
                          ) : (
                            <span className="cell-empty-plus" aria-hidden="true">
                              +
                            </span>
                          )}
                        </button>
                      </td>
                    );
                  })}

                  <td className="summary-col">
                    <div className="hours-summary">
                      <span className="hours-total tabular">{formatMinutes(stats.workedMinutes)}</span>
                      <span className="hours-sub tabular">
                        Meta {formatMinutes(stats.targetMinutes)}
                        <span className={`pill ${balanceClass}`}>{formatMinutes(stats.balanceMinutes, true)}</span>
                      </span>
                      <div style={{ display: 'flex', gap: '0.25rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        {isLockedPeriod ? (
                          <span
                            className="pill pill-neutral"
                            title="Bloqueio automático ativo: carga horária limite atingida"
                          >
                            <Lock size={10} /> Limite
                          </span>
                        ) : null}
                        {stats.alerts.length > 0 ? (
                          <span
                            className="pill pill-danger no-print"
                            title={stats.alerts.map((a) => a.message).join('\n')}
                          >
                            <AlertTriangle size={10} /> {stats.alerts.length}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </td>
                </tr>
              );
            })}

            {/* Direct inline "Add Employee" row */}
            <tr className="no-print">
              <th scope="row" style={{ padding: 0 }}>
                <button
                  type="button"
                  className="add-row-btn"
                  onClick={() => setEmployeeModal({ open: true, employee: null })}
                >
                  <Plus size={15} /> Adicionar funcionário
                </button>
              </th>
              <td colSpan={dates.length + 1} style={{ background: 'transparent' }} />
            </tr>
          </tbody>

          <tfoot>
            <tr>
              <th scope="row">
                Cobertura diária
                <div style={{ color: 'var(--text-muted)', fontWeight: 400, fontSize: '0.7rem' }}>
                  Seg–Sáb: {Math.max(1, data.settings.minWeekdayStaff, data.settings.minMorningStaff + data.settings.minAfternoonStaff)}p ({Math.max(1, data.settings.minMorningStaff)}M+{Math.max(1, data.settings.minAfternoonStaff)}T) · Dom: {Math.max(1, data.settings.minSundayStaff)}p
                </div>
              </th>
              {dailySummary.map((day) => {
                const isZero = day.workingCount === 0;
                const tooltip = isZero
                  ? 'ALERTA: 0 funcionários escalados!'
                  : day.isSunday
                    ? `Domingo: ${day.workingCount}/${day.minSunday} funcionários · ${formatMinutes(day.dayMinutes)}`
                    : day.hasShiftSplit
                      ? `Total: ${day.workingCount}/${day.minTotalWeekday} · Manhã: ${day.morningCount}/${day.minMorning} · Tarde: ${day.afternoonCount}/${day.minAfternoon} · ${formatMinutes(day.dayMinutes)}`
                      : `${day.workingCount}/${day.minTotalWeekday} escalados · ${formatMinutes(day.dayMinutes)}`;

                return (
                  <td
                    key={day.dateKey}
                    className={`tabular ${day.isLow ? 'coverage-low' : ''}`}
                    title={tooltip}
                  >
                    {day.isSunday ? (
                      <div>
                        {day.workingCount}p{day.isLow ? ' !' : ''}
                      </div>
                    ) : day.hasShiftSplit ? (
                      <div style={{ fontSize: '0.72rem', lineHeight: 1.25 }}>
                        <span style={{ color: day.morningCount < day.minMorning ? 'var(--danger)' : undefined }}>
                          {day.morningCount}
                          {day.morningCode}
                        </span>
                        {' · '}
                        <span style={{ color: day.afternoonCount < day.minAfternoon ? 'var(--danger)' : undefined }}>
                          {day.afternoonCount}
                          {day.afternoonCode}
                        </span>
                      </div>
                    ) : (
                      <div>
                        {day.workingCount}p{day.isLow ? ' !' : ''}
                      </div>
                    )}
                    <div
                      style={{
                        fontSize: '0.67rem',
                        color: day.isLow ? 'var(--danger)' : 'var(--text-muted)',
                        fontWeight: 500,
                      }}
                    >
                      {formatMinutes(day.dayMinutes)}
                    </div>
                  </td>
                );
              })}
              <td className="summary-col tabular">
                <div>{formatMinutes(grandTotals.workedMinutes)}</div>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 500 }}>
                  Saldo {formatMinutes(grandTotals.balanceMinutes, true)}
                </div>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Minimalist Shift Entry/Exit Timetable Legend (also visible when printing!) */}
      <div className="shift-legend" aria-label="Horários de entrada e saída dos turnos">
        <strong style={{ color: 'var(--text)' }}>Horários:</strong>
        {data.shiftTypes
          .filter((s) => s.countsAsWork)
          .map((s) => {
            const mins = getShiftTypeMinutes(s);
            return (
              <span key={s.id} className="shift-legend-item tabular">
                <span className="shift-dot" style={{ background: s.color }} />
                <strong style={{ color: 'var(--text)' }}>
                  {s.code} ({s.name}):
                </strong>{' '}
                {s.startTime}–{s.endTime}
                {s.breakMinutes > 0 ? ` · interv. ${s.breakMinutes}m` : ''} ({formatMinutes(mins)})
              </span>
            );
          })}
      </div>

      {/* Categorized Diagnostics Box Directly Below the Table with "Resolva dessa forma" (never printed/PDF) */}
      <DiagnosticsPanel
        title={
          generationDiagnostics.length > 0
            ? 'A escala solicitada não pôde ser gerada completamente — veja como resolver:'
            : 'Pendências detectadas nesta escala — veja como resolver:'
        }
        items={generationDiagnostics.length > 0 ? generationDiagnostics : liveTableIssues}
        onDismiss={generationDiagnostics.length > 0 ? onDismissWarnings : undefined}
      />
        </div>
      )}

      {/* Cell Edit Modal */}
      <CellEditDialog
        open={Boolean(editingCell)}
        employee={editingCell?.employee ?? null}
        allEmployees={data.employees}
        dateKey={editingCell?.dateKey ?? ''}
        assignment={
          editingCell
            ? data.assignments[makeAssignmentKey(editingCell.employee.id, editingCell.dateKey)]
            : undefined
        }
        assignments={data.assignments}
        shiftTypes={data.shiftTypes}
        settings={data.settings}
        onClose={() => setEditingCell(null)}
        onSave={(next) => {
          if (editingCell) {
            onSetAssignment(editingCell.employee.id, editingCell.dateKey, next);
          }
        }}
        onClear={() => {
          if (editingCell) {
            onSetAssignment(editingCell.employee.id, editingCell.dateKey, null);
          }
        }}
        onSwitchToAnchor={(anchor) => {
          if (editingCell) {
            setEditingCell({ employee: anchor, dateKey: editingCell.dateKey });
          }
        }}
        onUnlinkEmployee={(emp) => {
          onSaveEmployee({ ...emp, linkedToEmployeeId: '', linkedEmployeeIds: [], flexibleSundayLink: false }, false);
        }}
      />

      {/* Employee Quick Edit / Add Modal */}
      <EmployeeEditDialog
        open={employeeModal.open}
        employee={employeeModal.employee}
        allEmployees={data.employees}
        departments={data.departments}
        shiftTypes={data.shiftTypes}
        settings={data.settings}
        defaultColorIndex={data.employees.length}
        onClose={() => setEmployeeModal({ open: false, employee: null })}
        onSave={onSaveEmployee}
        onDelete={onDeleteEmployee}
      />

      {/* Smart Auto-Schedule Modal */}
      <AutoScheduleDialog
        open={autoScheduleOpen}
        employees={activeEmployees}
        shiftTypes={data.shiftTypes}
        settings={data.settings}
        anchorDate={anchorDate}
        periodLabel={periodLabel}
        onClose={() => setAutoScheduleOpen(false)}
        onGenerate={(req) => onAutoSchedule(req, activeEmployees)}
      />
    </>
  );
}
