import { useMemo, useState } from 'react';
import { CalendarDays, FileText, Users } from 'lucide-react';
import bowSvg from '../assets/bow.svg';
import type { AppData, Employee, ShiftType } from '../types/schedule';
import {
  formatMinutes,
  getAssignmentMinutes,
  getMonthDates,
  isWorkingAssignment,
  makeAssignmentKey,
  resolveStandardShiftIds,
  toDateKey,
} from '../utils/time';

interface AnnualScheduleViewProps {
  data: AppData;
  year: number;
  employees: Employee[];
  onOpenMonth: (year: number, monthIndex: number) => void;
  onExportMonthPDF: (monthDate: Date, employees: Employee[]) => void;
}

const MONTH_FULL = [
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

const DOW_INITIALS_MON = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];
const DOW_INITIALS_SUN = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

export function AnnualScheduleView({
  data,
  year,
  employees,
  onOpenMonth,
  onExportMonthPDF,
}: AnnualScheduleViewProps) {
  const [selectedEmpId, setSelectedEmpId] = useState<string>('ALL');

  const todayKey = toDateKey(new Date());
  const shiftMap = useMemo(() => new Map(data.shiftTypes.map((s) => [s.id, s])), [data.shiftTypes]);
  const holidayMap = useMemo(() => new Map(data.holidays.map((h) => [h.date, h.name])), [data.holidays]);

  const selectedEmp = useMemo(
    () => (selectedEmpId === 'ALL' ? null : employees.find((e) => e.id === selectedEmpId) ?? null),
    [selectedEmpId, employees]
  );

  const minMorning = Math.max(1, data.settings.minMorningStaff || 1);
  const minAfternoon = Math.max(1, data.settings.minAfternoonStaff || 1);
  const minSunday = Math.max(1, data.settings.minSundayStaff || 1);
  const resolvedShifts = useMemo(
    () => resolveStandardShiftIds(data.shiftTypes, data.settings),
    [data.shiftTypes, data.settings]
  );
  const hasMorningShift = Boolean(resolvedShifts.morningShiftId && shiftMap.has(resolvedShifts.morningShiftId));
  const hasAfternoonShift = Boolean(resolvedShifts.afternoonShiftId && shiftMap.has(resolvedShifts.afternoonShiftId));

  const dowHeaders = data.settings.weekStartsOn === 0 ? DOW_INITIALS_SUN : DOW_INITIALS_MON;

  // Precompute all 12 months data + employee monthly matrix in one clean pass
  const annualComputation = useMemo(() => {
    const months = Array.from({ length: 12 }, (_, monthIndex) => {
      const refDate = new Date(year, monthIndex, 1, 12, 0, 0, 0);
      const dates = getMonthDates(refDate);
      const firstDow = dates[0].getDay();
      const leadingBlanks = (firstDow - data.settings.weekStartsOn + 7) % 7;

      let scheduledDays = 0;
      let okDays = 0;
      let lowDays = 0;
      let monthWorkedMins = 0;

      const dayCells = dates.map((d) => {
        const dk = toDateKey(d);
        const isSun = d.getDay() === 0;
        const holidayName = holidayMap.get(dk);

        if (selectedEmp) {
          const asg = data.assignments[makeAssignmentKey(selectedEmp.id, dk)];
          const shift: ShiftType | undefined = asg ? shiftMap.get(asg.shiftId) : undefined;
          const mins = getAssignmentMinutes(asg, shiftMap);
          const works = isWorkingAssignment(asg, shiftMap);
          if (asg) scheduledDays += 1;
          if (works) monthWorkedMins += mins;

          const start = asg?.customStartTime ?? shift?.startTime ?? '';
          const end = asg?.customEndTime ?? shift?.endTime ?? '';
          const rangeText = start && end ? ` (${start}–${end})` : '';
          const tooltip = `${String(d.getDate()).padStart(2, '0')}/${String(monthIndex + 1).padStart(2, '0')}${
            holidayName ? ` · ${holidayName}` : ''
          }: ${shift ? `${shift.name}${rangeText}` : 'Sem marcação'}`;

          return {
            date: d,
            dk,
            isSun,
            holidayName,
            status: shift ? (works ? 'emp-work' : 'emp-off') : ('empty' as const),
            color: shift?.color,
            code: shift?.code,
            tooltip,
          };
        }

        // Team mode: evaluate daily coverage & build rich hover tooltip
        let workingCount = 0;
        let mCount = 0;
        let tCount = 0;
        const morningNames: string[] = [];
        const afternoonNames: string[] = [];
        const otherNames: string[] = [];
        const offNames: string[] = [];

        for (const emp of employees) {
          const asg = data.assignments[makeAssignmentKey(emp.id, dk)];
          if (!asg) continue;
          const s = shiftMap.get(asg.shiftId);
          if (!s) continue;
          if (isWorkingAssignment(asg, shiftMap)) {
            workingCount += 1;
            monthWorkedMins += getAssignmentMinutes(asg, shiftMap);
            if (hasMorningShift && asg.shiftId === resolvedShifts.morningShiftId) {
              mCount += 1;
              morningNames.push(emp.name);
            } else if (hasAfternoonShift && asg.shiftId === resolvedShifts.afternoonShiftId) {
              tCount += 1;
              afternoonNames.push(emp.name);
            } else {
              otherNames.push(emp.name);
            }
          } else {
            offNames.push(emp.name);
          }
        }

        const hasAnyAssignment = workingCount > 0 || offNames.length > 0;
        if (hasAnyAssignment) scheduledDays += 1;

        let isLow = false;
        if (hasAnyAssignment) {
          if (isSun) {
            isLow = workingCount < minSunday;
          } else {
            isLow =
              workingCount === 0 ||
              (hasMorningShift && mCount < minMorning) ||
              (hasAfternoonShift && tCount < minAfternoon);
          }
          if (isLow) lowDays += 1;
          else okDays += 1;
        }

        const parts: string[] = [];
        if (holidayName) parts.push(`Feriado: ${holidayName}`);
        if (isSun) {
          parts.push(
            workingCount > 0
              ? `Domingo (${workingCount}/${minSunday}): ${[...morningNames, ...afternoonNames, ...otherNames].join(', ')}`
              : 'Domingo: sem escalados'
          );
        } else {
          if (morningNames.length > 0) parts.push(`Manhã: ${morningNames.join(', ')}`);
          if (afternoonNames.length > 0) parts.push(`Tarde: ${afternoonNames.join(', ')}`);
          if (otherNames.length > 0) parts.push(`Outros: ${otherNames.join(', ')}`);
        }
        if (offNames.length > 0) parts.push(`Folga: ${offNames.join(', ')}`);

        const tooltip = `${String(d.getDate()).padStart(2, '0')}/${String(monthIndex + 1).padStart(2, '0')}${
          parts.length > 0 ? ' — ' + parts.join(' · ') : ' — Sem escala'
        }`;

        return {
          date: d,
          dk,
          isSun,
          holidayName,
          status: !hasAnyAssignment
            ? ('empty' as const)
            : isLow
              ? workingCount === 0 || (!isSun && ((hasMorningShift && mCount === 0) || (hasAfternoonShift && tCount === 0)))
                ? ('danger' as const)
                : ('warn' as const)
              : ('ok' as const),
          color: undefined,
          code: undefined,
          tooltip,
        };
      });

      return {
        monthIndex,
        refDate,
        label: MONTH_FULL[monthIndex],
        shortLabel: MONTH_SHORT[monthIndex],
        totalDays: dates.length,
        leadingBlanks,
        scheduledDays,
        okDays,
        lowDays,
        monthWorkedMins,
        dayCells,
      };
    });

    // Annual per-employee hours matrix (12 months + total + sundays)
    const empMatrix = employees.map((emp) => {
      const monthlyMins: number[] = [];
      let totalMins = 0;
      let totalWorkedDays = 0;
      let totalOffDays = 0;
      let totalSunWorked = 0;
      let totalSunOff = 0;

      for (let m = 0; m < 12; m++) {
        const mDates = getMonthDates(new Date(year, m, 1, 12, 0, 0, 0));
        let mins = 0;
        for (const d of mDates) {
          const dk = toDateKey(d);
          const asg = data.assignments[makeAssignmentKey(emp.id, dk)];
          const works = isWorkingAssignment(asg, shiftMap);
          if (works) {
            const dm = getAssignmentMinutes(asg, shiftMap);
            mins += dm;
            totalWorkedDays += 1;
            if (d.getDay() === 0) totalSunWorked += 1;
          } else if (asg) {
            totalOffDays += 1;
            if (d.getDay() === 0) totalSunOff += 1;
          }
        }
        monthlyMins.push(mins);
        totalMins += mins;
      }

      return {
        employee: emp,
        monthlyMins,
        totalMins,
        totalWorkedDays,
        totalOffDays,
        totalSunWorked,
        totalSunOff,
      };
    });

    const grandYearMinutes = empMatrix.reduce((s, r) => s + r.totalMins, 0);
    const filledMonthsCount = months.filter((m) => m.scheduledDays > 0).length;

    return { months, empMatrix, grandYearMinutes, filledMonthsCount };
  }, [
    year,
    employees,
    selectedEmp,
    data.assignments,
    data.settings,
    shiftMap,
    holidayMap,
    minMorning,
    minAfternoon,
    minSunday,
    hasMorningShift,
    hasAfternoonShift,
  ]);

  return (
    <section className="annual-view" aria-label={`Visualização anual de ${year}`}>
      {/* Liquid Glass Top Filter & Legend Bar */}
      <div className="glass-strip no-print" style={{ justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.82rem', fontWeight: 600 }}>
            <Users size={14} /> Visualizar:
          </span>
          <select
            className="select"
            aria-label="Filtrar visualização anual por funcionário"
            value={selectedEmpId}
            onChange={(e) => setSelectedEmpId(e.target.value)}
            style={{ inlineSize: 'auto', padding: '0.28rem 0.6rem', fontSize: '0.8rem' }}
          >
            <option value="ALL">Equipe completa ({employees.length})</option>
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.name}
                {emp.role ? ` (${emp.role})` : ''}
              </option>
            ))}
          </select>

          <span className="pill pill-neutral tabular">
            {annualComputation.filledMonthsCount}/12 meses com escala ·{' '}
            {formatMinutes(annualComputation.grandYearMinutes)} no ano
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
          {selectedEmp ? (
            data.shiftTypes.slice(0, 6).map((s) => (
              <span key={s.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.28rem' }}>
                <span className="shift-dot" style={{ background: s.color }} />
                {s.code} ({s.name})
              </span>
            ))
          ) : (
            <>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.28rem' }}>
                <span className="annual-legend-box ok" /> Cobertura OK
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.28rem' }}>
                <span className="annual-legend-box warn" /> Abaixo da meta
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.28rem' }}>
                <span className="annual-legend-box danger" /> Turno zerado
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.28rem' }}>
                <span className="annual-legend-box empty" /> Sem escala
              </span>
            </>
          )}
        </div>
      </div>

      {/* 12-Month Calendar Grid */}
      <div className="annual-grid">
        {annualComputation.months.map((m) => {
          const isCurrentMonth =
            new Date().getFullYear() === year && new Date().getMonth() === m.monthIndex;

          return (
            <article
              key={m.monthIndex}
              className={`annual-month-card ${isCurrentMonth ? 'is-current-month' : ''}`}
              style={{ '--stagger-i': m.monthIndex } as React.CSSProperties}
            >
              <header className="annual-month-header">
                <button
                  type="button"
                  className="annual-month-title-btn"
                  onClick={() => onOpenMonth(year, m.monthIndex)}
                  title={`Abrir escala completa de ${m.label} de ${year}`}
                >
                  <CalendarDays size={13} />
                  <span>{m.label}</span>
                </button>

                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                  {m.scheduledDays > 0 ? (
                    <span
                      className={`pill tabular ${
                        !selectedEmp && m.lowDays > 0 ? 'pill-warn' : 'pill-ok'
                      }`}
                      style={{ fontSize: '0.68rem', padding: '0.1rem 0.42rem' }}
                    >
                      {formatMinutes(m.monthWorkedMins)}
                    </span>
                  ) : (
                    <span style={{ fontSize: '0.7rem', color: 'var(--text-subtle)' }}>Vazio</span>
                  )}

                  <button
                    type="button"
                    className="btn btn-ghost btn-icon no-print"
                    style={{ padding: '0.2rem', inlineSize: '24px', blockSize: '24px' }}
                    title={`Baixar PDF Calendário de ${m.label}/${year}`}
                    aria-label={`Baixar PDF Calendário de ${m.label}/${year}`}
                    disabled={employees.length === 0}
                    onClick={() => onExportMonthPDF(m.refDate, employees)}
                  >
                    <FileText size={13} />
                  </button>
                </div>
              </header>

              <div className="annual-dow-row" aria-hidden="true">
                {dowHeaders.map((ch, idx) => (
                  <span key={idx}>{ch}</span>
                ))}
              </div>

              <div className="annual-days-grid">
                {Array.from({ length: m.leadingBlanks }, (_, i) => (
                  <span key={`blank-${i}`} className="annual-day-blank" aria-hidden="true" />
                ))}

                {m.dayCells.map((cell) => {
                  const isToday = cell.dk === todayKey;
                  const customStyle =
                    cell.status === 'emp-work' || cell.status === 'emp-off'
                      ? ({ '--day-color': cell.color } as React.CSSProperties)
                      : undefined;

                  return (
                    <button
                      key={cell.dk}
                      type="button"
                      className={`annual-day-cell status-${cell.status} ${cell.isSun ? 'is-sun' : ''} ${
                        cell.holidayName ? 'is-holiday' : ''
                      } ${isToday ? 'is-today' : ''}`}
                      style={customStyle}
                      title={cell.tooltip}
                      onClick={() => onOpenMonth(year, m.monthIndex)}
                    >
                      {cell.date.getDate()}
                    </button>
                  );
                })}
              </div>
            </article>
          );
        })}
      </div>

      {/* Annual Team Workload Matrix (Jan – Dez + Total Anual) */}
      <div className="card">
        <div className="card-cabana-band no-print" aria-hidden="true" />
        <div className="card-header">
          <div>
            <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
              <img src={bowSvg} alt="" aria-hidden="true" className="ornament-bow sm no-print" />
              <span>Resumo Anual de Carga Horária — {year}</span>
            </h2>
            <p style={{ margin: '0.18rem 0 0', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              Clique em qualquer mês para abrir e editar a escala detalhada.
            </p>
          </div>
          <span className="wavy-frame-badge tabular">
            Total da equipe em {year}: {formatMinutes(annualComputation.grandYearMinutes)}
          </span>
        </div>

        <div tabIndex={0} role="region" aria-label={`Carga horária anual de ${year}`} style={{ overflowX: 'auto' }}>
          <table className="report-table annual-matrix-table">
            <thead>
              <tr>
                <th>Colaborador</th>
                {MONTH_SHORT.map((ml, idx) => (
                  <th key={ml} className="num">
                    <button
                      type="button"
                      className="annual-th-btn"
                      onClick={() => onOpenMonth(year, idx)}
                      title={`Abrir ${MONTH_FULL[idx]} de ${year}`}
                    >
                      {ml}
                    </button>
                  </th>
                ))}
                <th className="num">Total {year}</th>
                <th className="num">Domingos</th>
              </tr>
            </thead>
            <tbody>
              {annualComputation.empMatrix.map((row) => (
                <tr key={row.employee.id}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                      <span className="shift-dot" style={{ background: row.employee.color }} />
                      <strong>{row.employee.name}</strong>
                    </div>
                  </td>
                  {row.monthlyMins.map((mins, idx) => (
                    <td key={idx} className="num tabular">
                      <button
                        type="button"
                        className="annual-cell-link"
                        style={{ color: mins > 0 ? 'var(--text)' : 'var(--text-subtle)' }}
                        onClick={() => onOpenMonth(year, idx)}
                        title={`Abrir ${MONTH_FULL[idx]} de ${year}`}
                      >
                        {mins > 0 ? formatMinutes(mins) : '—'}
                      </button>
                    </td>
                  ))}
                  <td className="num tabular">
                    <strong>{formatMinutes(row.totalMins)}</strong>
                    <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', fontWeight: 400 }}>
                      {row.totalWorkedDays}d trab · {row.totalOffDays}d folga
                    </div>
                  </td>
                  <td className="num tabular" style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    {row.totalSunWorked} trab / {row.totalSunOff} folga
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
