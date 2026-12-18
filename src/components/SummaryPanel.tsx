import { useMemo } from 'react';
import { CheckCircle2, Download, FileText, Printer } from 'lucide-react';
import type {
  AppData,
  DiagnosticCategory,
  Employee,
  EmployeeAlert,
  ScheduleDiagnostic,
  ViewMode,
} from '../types/schedule';
import { computeDailyCoverageAlerts, computeEmployeeStats, formatMinutes, formatPeriodLabel } from '../utils/time';
import { DiagnosticsPanel } from './DiagnosticsPanel';
import bowSvg from '../assets/bow.svg';

interface SummaryPanelProps {
  data: AppData;
  dates: Date[];
  viewMode: ViewMode;
  onExportCSV: (employees: Employee[]) => void;
  onExportMonthlyPDF: (employees: Employee[]) => void;
}

export function SummaryPanel({
  data,
  dates,
  viewMode,
  onExportCSV,
  onExportMonthlyPDF,
}: SummaryPanelProps) {
  const shiftMap = useMemo(() => new Map(data.shiftTypes.map((s) => [s.id, s])), [data.shiftTypes]);
  const deptMap = useMemo(() => new Map(data.departments.map((d) => [d.id, d])), [data.departments]);
  const holidaySet = useMemo(() => new Set(data.holidays.map((h) => h.date)), [data.holidays]);

  const activeEmployees = useMemo(() => data.employees.filter((e) => e.active), [data.employees]);

  const rows = useMemo(() => {
    return activeEmployees.map((emp) => ({
      employee: emp,
      department: deptMap.get(emp.departmentId),
      stats: computeEmployeeStats(emp, dates, data.assignments, shiftMap, holidaySet, data.settings, data.employees),
    }));
  }, [activeEmployees, deptMap, dates, data.assignments, shiftMap, holidaySet, data.settings, data.employees]);

  const coverageAlerts = useMemo(
    () => computeDailyCoverageAlerts(dates, activeEmployees, data.assignments, shiftMap, data.settings),
    [dates, activeEmployees, data.assignments, shiftMap, data.settings]
  );

  const allDiagnostics = useMemo<ScheduleDiagnostic[]>(() => {
    const alertTypeToCategory = (type: EmployeeAlert['type']): DiagnosticCategory => {
      if (type === 'consecutive_sundays' || type === 'sundays_off') return 'sunday';
      if (type === 'link_alone') return 'links';
      if (type === 'interjornada' || type === 'consecutive') return 'rest_streak';
      return 'workload';
    };

    const covDiagnostics: ScheduleDiagnostic[] = coverageAlerts.map((c) => ({
      category: c.isSunday ? 'sunday' : 'coverage',
      severity: c.severity,
      subject: c.isSunday ? 'Domingo' : c.shiftLabel ? `Turno ${c.shiftLabel}` : 'Cobertura Diária',
      problem: c.message,
      solution: c.solution,
    }));

    const empDiagnostics: ScheduleDiagnostic[] = rows.flatMap((r) =>
      r.stats.alerts.map((alert) => ({
        category: alertTypeToCategory(alert.type),
        severity: alert.severity,
        subject: r.employee.name,
        problem: alert.message,
        solution: alert.solution,
      }))
    );

    return [...covDiagnostics, ...empDiagnostics];
  }, [rows, coverageAlerts]);

  const grandWorked = rows.reduce((sum, r) => sum + r.stats.workedMinutes, 0);
  const grandTarget = rows.reduce((sum, r) => sum + r.stats.targetMinutes, 0);
  const grandBalance = grandWorked - grandTarget;

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div className="card">
        <div className="card-cabana-band no-print" aria-hidden="true" />
        <div className="card-header">
          <div>
            <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
              <img src={bowSvg} alt="" aria-hidden="true" className="ornament-bow sm no-print" />
              <span>Resumo de Carga Horária — {formatPeriodLabel(dates, viewMode)}</span>
            </h2>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Soma automática das horas trabalhadas, meta proporcional aos {dates.length} dias do período, saldo e verificações de regras.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem' }} className="no-print">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onExportMonthlyPDF(activeEmployees)}
              disabled={activeEmployees.length === 0}
            >
              <FileText size={14} /> PDF Calendário
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onExportCSV(activeEmployees)}
              disabled={activeEmployees.length === 0}
            >
              <Download size={14} /> Exportar CSV (Excel)
            </button>
            <button type="button" className="btn btn-sm" onClick={() => window.print()}>
              <Printer size={14} /> Imprimir Relatório
            </button>
          </div>
        </div>

        <div tabIndex={0} role="region" aria-label="Tabela de carga horária por colaborador" style={{ overflowX: 'auto' }}>
          <table className="report-table">
            <thead>
              <tr>
                <th>Colaborador</th>
                <th>Setor</th>
                <th className="num">Trabalhado</th>
                <th className="num">Meta ({dates.length}d)</th>
                <th className="num">Saldo</th>
                <th style={{ minInlineSize: '150px' }}>Progresso</th>
                <th className="num">Dias Trab.</th>
                <th className="num">Folgas</th>
                <th className="num">Dom. Trab.</th>
                <th className="num">Dom. Folga</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ employee, department, stats }) => {
                const pct = stats.targetMinutes > 0 ? Math.min(130, (stats.workedMinutes / stats.targetMinutes) * 100) : 0;
                const barClass =
                  stats.alerts.some((a) => a.severity === 'danger')
                    ? 'danger'
                    : stats.balanceMinutes > data.settings.overtimeAlertHours * 60
                      ? 'warn'
                      : pct >= 95
                        ? 'ok'
                        : '';
                const pillClass =
                  stats.balanceMinutes > data.settings.overtimeAlertHours * 60
                    ? 'pill-warn'
                    : stats.balanceMinutes >= 0
                      ? 'pill-ok'
                      : 'pill-neutral';

                return (
                  <tr key={employee.id}>
                    <td>
                      <strong>{employee.name}</strong>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        {employee.weeklyTargetHours}h/{employee.targetPeriod === 'month' ? 'mês' : 'sem'}
                        {employee.linkedToEmployeeId ? ' · Linkada' : ''}
                      </div>
                    </td>
                    <td>
                      {department ? (
                        <span className="pill pill-neutral" style={{ borderColor: department.color, color: department.color }}>
                          {department.name}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="num tabular">
                      <strong>{formatMinutes(stats.workedMinutes)}</strong>
                    </td>
                    <td className="num tabular" style={{ color: 'var(--text-muted)' }}>
                      {formatMinutes(stats.targetMinutes)}
                    </td>
                    <td className="num tabular">
                      <span className={`pill ${pillClass}`}>{formatMinutes(stats.balanceMinutes, true)}</span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <div className="progress-track">
                          <div className={`progress-fill ${barClass}`} style={{ width: `${Math.min(100, pct)}%` }} />
                        </div>
                        <span className="tabular" style={{ fontSize: '0.75rem', minInlineSize: '2.5rem', textAlign: 'end' }}>
                          {Math.round(pct)}%
                        </span>
                      </div>
                    </td>
                    <td className="num tabular">{stats.workedDays}</td>
                    <td className="num tabular">{stats.offDays}</td>
                    <td className="num tabular">{stats.sundaysWorked}</td>
                    <td className="num tabular">
                      <span
                        className={`pill ${
                          dates.length >= 28 && stats.sundaysOff < data.settings.minSundaysOffPerMonth
                            ? 'pill-danger'
                            : 'pill-ok'
                        }`}
                      >
                        {stats.sundaysOff}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr style={{ background: 'var(--surface-2)', fontWeight: 800 }}>
                <td colSpan={2}>Total da Equipe ({rows.length} colaboradores)</td>
                <td className="num tabular">{formatMinutes(grandWorked)}</td>
                <td className="num tabular">{formatMinutes(grandTarget)}</td>
                <td className="num tabular">{formatMinutes(grandBalance, true)}</td>
                <td colSpan={5} />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Rules & Alerts Panel (screen only — never printed/PDF) */}
      <div className="card no-print">
        <div className="card-header">
          <div>
            <h3>Verificação Automática de Regras ({allDiagnostics.length})</h3>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              Cobertura mín.: {Math.max(1, data.settings.minMorningStaff)} Manhã + {Math.max(1, data.settings.minAfternoonStaff)} Tarde (Seg–Sáb) e {Math.max(1, data.settings.minSundayStaff)} (Dom) • Domingos folga/mês: mín. {data.settings.minSundaysOffPerMonth}
            </p>
          </div>
        </div>
        <div className="card-body">
          {allDiagnostics.length === 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--success)', fontWeight: 600 }}>
              <CheckCircle2 size={18} /> Tudo certo! Nenhum alerta de cobertura, interjornada, sequência longa ou carga horária neste período.
            </div>
          ) : (
            <DiagnosticsPanel
              variant="embedded"
              title="Pendências organizadas por categoria:"
              items={allDiagnostics}
            />
          )}
        </div>
      </div>
    </section>
  );
}
