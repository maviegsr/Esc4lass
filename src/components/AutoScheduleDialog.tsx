import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Clock, Link2, Lock, Minus, Plus, ShieldCheck, Sparkles, Sun, Sunrise, Sunset } from 'lucide-react';
import type { AppSettings, Employee, SchedulePattern, ShiftType, WorkloadPeriod } from '../types/schedule';
import {
  formatMinutes,
  formatMonthName,
  getEmployeeLinkIds,
  getShiftTypeMinutes,
  resolveStandardShiftIds,
} from '../utils/time';
import { ModalDialog } from './ModalDialog';

export interface EmployeeWorkloadOverride {
  id: string;
  targetHours: number;
  targetPeriod: WorkloadPeriod;
  defaultPattern: SchedulePattern;
}

export interface AutoScheduleRequest {
  scope: 'month' | 'year' | 'current';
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
  employeeWorkloads: EmployeeWorkloadOverride[];
}

interface AutoScheduleDialogProps {
  open: boolean;
  employees: Employee[];
  shiftTypes: ShiftType[];
  settings: AppSettings;
  anchorDate: Date;
  periodLabel: string;
  onClose: () => void;
  onGenerate: (req: AutoScheduleRequest) => void;
}

const DOW_SHORT_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export function AutoScheduleDialog({
  open,
  employees,
  shiftTypes,
  settings,
  anchorDate,
  periodLabel,
  onClose,
  onGenerate,
}: AutoScheduleDialogProps) {
  const workShifts = useMemo(() => shiftTypes.filter((s) => s.countsAsWork), [shiftTypes]);
  const offShifts = useMemo(() => shiftTypes.filter((s) => !s.countsAsWork), [shiftTypes]);
  const shiftMap = useMemo(() => new Map(shiftTypes.map((s) => [s.id, s])), [shiftTypes]);
  const empMap = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  const [scope, setScope] = useState<'month' | 'year' | 'current'>('month');
  const [offShiftId, setOffShiftId] = useState(offShifts[0]?.id ?? '');
  const [morningShiftId, setMorningShiftId] = useState(settings.morningShiftId || '');
  const [afternoonShiftId, setAfternoonShiftId] = useState(settings.afternoonShiftId || '');
  const [sundayShiftId, setSundayShiftId] = useState(settings.sundayShiftId || '');

  const [minMorningStaff, setMinMorningStaff] = useState(Math.max(1, settings.minMorningStaff || 2));
  const [minAfternoonStaff, setMinAfternoonStaff] = useState(Math.max(1, settings.minAfternoonStaff || 2));
  const [minSundayStaff, setMinSundayStaff] = useState(Math.max(1, settings.minSundayStaff || 3));

  const [minSundaysOffPerMonth, setMinSundaysOffPerMonth] = useState(settings.minSundaysOffPerMonth);
  const [noConsecutiveSundays, setNoConsecutiveSundays] = useState(settings.noConsecutiveSundays);
  const [maxConsecutiveDays, setMaxConsecutiveDays] = useState(settings.maxConsecutiveDays);
  const [minRestHours, setMinRestHours] = useState(settings.minRestHours);

  const [respectWorkloadLimit, setRespectWorkloadLimit] = useState(settings.autoBlockOnLimit);
  const [respectLinks, setRespectLinks] = useState(true);
  const [respectCovers, setRespectCovers] = useState(true);
  const [overwriteExisting, setOverwriteExisting] = useState(true);

  const [workloads, setWorkloads] = useState<
    Record<string, { hours: number; period: WorkloadPeriod; pattern: SchedulePattern }>
  >({});
  const [bulkPattern, setBulkPattern] = useState<Exclude<SchedulePattern, 'custom'>>('6x1');
  const [bulkHours, setBulkHours] = useState(settings.scaleModels['6x1']?.weeklyHours ?? 44);
  const [bulkPeriod, setBulkPeriod] = useState<WorkloadPeriod>('week');

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const resolved = resolveStandardShiftIds(shiftTypes, settings);
    setMorningShiftId(resolved.morningShiftId);
    setAfternoonShiftId(resolved.afternoonShiftId);
    setSundayShiftId(resolved.sundayShiftId);
    setMinMorningStaff(Math.max(1, settings.minMorningStaff || 2));
    setMinAfternoonStaff(Math.max(1, settings.minAfternoonStaff || 2));
    setMinSundayStaff(Math.max(1, settings.minSundayStaff || 3));
    setMinSundaysOffPerMonth(settings.minSundaysOffPerMonth);
    setNoConsecutiveSundays(settings.noConsecutiveSundays);
    setMaxConsecutiveDays(settings.maxConsecutiveDays);
    setMinRestHours(settings.minRestHours);
    setRespectWorkloadLimit(settings.autoBlockOnLimit);
    setOffShiftId((prev) => prev || offShifts[0]?.id || '');

    const initialWorkloads: Record<string, { hours: number; period: WorkloadPeriod; pattern: SchedulePattern }> = {};
    for (const emp of employees) {
      initialWorkloads[emp.id] = {
        hours: emp.weeklyTargetHours,
        period: emp.targetPeriod || 'week',
        pattern: emp.defaultPattern || '6x1',
      };
    }
    setWorkloads(initialWorkloads);
  }, [open, settings, employees, offShifts]);

  const monthLabel = formatMonthName(anchorDate);
  const totalWeekdayNeeded = minMorningStaff + minAfternoonStaff;
  const morningShift = shiftMap.get(morningShiftId);
  const afternoonShift = shiftMap.get(afternoonShiftId);
  const sundayShift = shiftMap.get(sundayShiftId);

  const handleBulkPatternSelect = (pat: Exclude<SchedulePattern, 'custom'>) => {
    setBulkPattern(pat);
    const model = settings.scaleModels[pat];
    if (model) {
      setBulkHours(bulkPeriod === 'month' ? model.monthlyHours : model.weeklyHours);
    }
  };

  const handleBulkPeriodChange = (period: WorkloadPeriod) => {
    setBulkPeriod(period);
    const model = settings.scaleModels[bulkPattern];
    if (model) {
      setBulkHours(period === 'month' ? model.monthlyHours : model.weeklyHours);
    }
  };

  const applyBulkScaleToAll = () => {
    const safeHours = Math.max(0, Number(bulkHours) || 0);
    setWorkloads((prev) => {
      const next = { ...prev };
      for (const emp of employees) {
        next[emp.id] = { hours: safeHours, period: bulkPeriod, pattern: bulkPattern };
      }
      return next;
    });
  };

  const preflightNotes: string[] = [];
  if (totalWeekdayNeeded > employees.length) {
    preflightNotes.push(
      `Seg–Sáb precisa de ${totalWeekdayNeeded} pessoas/dia (${minMorningStaff} Manhã + ${minAfternoonStaff} Tarde), mas só há ${employees.length} funcionário(s) ativo(s).`
    );
  }
  if (minSundayStaff > employees.length) {
    preflightNotes.push(
      `Domingos precisam de ${minSundayStaff} pessoas, mas só há ${employees.length} funcionário(s) ativo(s).`
    );
  } else if (noConsecutiveSundays && minSundaysOffPerMonth >= 2 && employees.length < minSundayStaff * 2) {
    preflightNotes.push(
      `Para ${minSundayStaff} pessoas todos os domingos sem repetir 2 domingos seguidos e com ${minSundaysOffPerMonth} folgas/mês, são necessários pelo menos ${minSundayStaff * 2} funcionários (atual: ${employees.length}).`
    );
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const employeeWorkloads: EmployeeWorkloadOverride[] = employees.map((emp) => {
      const w = workloads[emp.id];
      return {
        id: emp.id,
        targetHours: Math.max(0, Number(w?.hours ?? emp.weeklyTargetHours) || 0),
        targetPeriod: w?.period ?? emp.targetPeriod ?? 'week',
        defaultPattern: w?.pattern ?? emp.defaultPattern ?? '6x1',
      };
    });
    onGenerate({
      scope,
      offShiftId,
      morningShiftId,
      afternoonShiftId,
      sundayShiftId,
      minWeekdayStaff: totalWeekdayNeeded,
      minMorningStaff,
      minAfternoonStaff,
      minSundayStaff,
      minSundaysOffPerMonth: Math.max(0, Number(minSundaysOffPerMonth) || 0),
      noConsecutiveSundays,
      maxConsecutiveDays: Math.max(0, Number(maxConsecutiveDays) || 0),
      minRestHours: Math.max(0, Number(minRestHours) || 0),
      respectWorkloadLimit,
      respectLinks,
      respectCovers,
      overwriteExisting,
      employeeWorkloads,
    });
    onClose();
  };

  return (
    <ModalDialog
      open={open}
      wide
      title="Gerar Escala Automática"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" form="auto-sched-form" className="btn btn-primary" disabled={employees.length === 0}>
            <Sparkles size={14} /> Gerar Escala (
            {scope === 'year' ? `Ano ${anchorDate.getFullYear()}` : scope === 'month' ? monthLabel : periodLabel})
          </button>
        </>
      }
    >
      <form id="auto-sched-form" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem' }}>
        {/* 1. Visual Stepper Cards — Crystal Clear Bakery Staffing */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}>
            <strong style={{ fontSize: '0.86rem' }}>Quantas pessoas você precisa por período?</strong>
            <span className="pill pill-neutral tabular">
              Seg–Sáb: {totalWeekdayNeeded} pessoas/dia · Dom: {minSundayStaff} pessoas
            </span>
          </div>

          <div className="stepper-grid">
            <div className="stepper-card">
              <span className="stepper-title" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', color: 'var(--accent)' }}>
                <Sunrise size={15} /> Manhã (Seg–Sáb)
              </span>
              <div className="stepper-controls">
                <button
                  type="button"
                  className="stepper-btn"
                  aria-label="Diminuir pessoas na Manhã"
                  disabled={minMorningStaff <= 1}
                  onClick={() => setMinMorningStaff((v) => Math.max(1, v - 1))}
                >
                  <Minus size={14} />
                </button>
                <span key={minMorningStaff} className="stepper-value is-ticking tabular">
                  {minMorningStaff}
                </span>
                <button
                  type="button"
                  className="stepper-btn"
                  aria-label="Aumentar pessoas na Manhã"
                  onClick={() => setMinMorningStaff((v) => Math.min(50, v + 1))}
                >
                  <Plus size={14} />
                </button>
              </div>
              <span className="stepper-sub tabular">
                {morningShift ? `${morningShift.startTime}–${morningShift.endTime}` : 'Turno Manhã'}
              </span>
            </div>

            <div className="stepper-card">
              <span className="stepper-title" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', color: 'var(--warning)' }}>
                <Sunset size={15} /> Tarde (Seg–Sáb)
              </span>
              <div className="stepper-controls">
                <button
                  type="button"
                  className="stepper-btn"
                  aria-label="Diminuir pessoas na Tarde"
                  disabled={minAfternoonStaff <= 1}
                  onClick={() => setMinAfternoonStaff((v) => Math.max(1, v - 1))}
                >
                  <Minus size={14} />
                </button>
                <span key={minAfternoonStaff} className="stepper-value is-ticking tabular">
                  {minAfternoonStaff}
                </span>
                <button
                  type="button"
                  className="stepper-btn"
                  aria-label="Aumentar pessoas na Tarde"
                  onClick={() => setMinAfternoonStaff((v) => Math.min(50, v + 1))}
                >
                  <Plus size={14} />
                </button>
              </div>
              <span className="stepper-sub tabular">
                {afternoonShift ? `${afternoonShift.startTime}–${afternoonShift.endTime}` : 'Turno Tarde'}
              </span>
            </div>

            <div className="stepper-card">
              <span className="stepper-title" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', color: 'var(--teal)' }}>
                <Sun size={15} /> Domingos
              </span>
              <div className="stepper-controls">
                <button
                  type="button"
                  className="stepper-btn"
                  aria-label="Diminuir pessoas aos Domingos"
                  disabled={minSundayStaff <= 1}
                  onClick={() => setMinSundayStaff((v) => Math.max(1, v - 1))}
                >
                  <Minus size={14} />
                </button>
                <span key={minSundayStaff} className="stepper-value is-ticking tabular">
                  {minSundayStaff}
                </span>
                <button
                  type="button"
                  className="stepper-btn"
                  aria-label="Aumentar pessoas aos Domingos"
                  onClick={() => setMinSundayStaff((v) => Math.min(50, v + 1))}
                >
                  <Plus size={14} />
                </button>
              </div>
              <span className="stepper-sub tabular">
                {sundayShift ? `${sundayShift.startTime}–${sundayShift.endTime}` : settings.businessHoursSunday}
              </span>
            </div>
          </div>
        </div>

        {/* Immediate Preflight Warning */}
        {preflightNotes.length > 0 ? (
          <div className="alert-row danger" style={{ flexDirection: 'column', gap: '0.3rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 700 }}>
              <AlertCircle size={15} /> Atenção antes de gerar:
            </div>
            {preflightNotes.map((note, idx) => (
              <div key={idx} style={{ fontSize: '0.82rem' }}>
                • {note}
              </div>
            ))}
          </div>
        ) : null}

        {/* 2. Per-Employee Scale & Monthly/Weekly Workload */}
        <div
          style={{
            padding: '0.8rem 0.9rem',
            borderRadius: 'var(--radius-md)',
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.58rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: '0.84rem' }}>
              Escala e carga horária ({employees.length}) — 100% da carga cumprida, sem sobrar horas
            </strong>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', flexWrap: 'wrap' }}>
              <select
                className="select"
                aria-label="Modelo de escala em lote"
                value={bulkPattern}
                onChange={(e) => handleBulkPatternSelect(e.target.value as Exclude<SchedulePattern, 'custom'>)}
                style={{ inlineSize: 'auto', padding: '0.24rem 0.45rem', fontSize: '0.76rem' }}
              >
                <option value="6x1">6x1</option>
                <option value="5x2">5x2</option>
                <option value="4x3">4x3</option>
                <option value="12x36">12x36</option>
              </select>
              <input
                type="number"
                className="input tabular"
                aria-label="Carga horária para aplicar a todos"
                min={0}
                max={320}
                step={0.5}
                value={bulkHours}
                onChange={(e) => setBulkHours(Number(e.target.value))}
                style={{ inlineSize: '64px', padding: '0.24rem 0.4rem', fontSize: '0.78rem', textAlign: 'end' }}
              />
              <select
                className="select"
                aria-label="Período em lote"
                value={bulkPeriod}
                onChange={(e) => handleBulkPeriodChange(e.target.value as WorkloadPeriod)}
                style={{ inlineSize: 'auto', padding: '0.24rem 0.4rem', fontSize: '0.76rem' }}
              >
                <option value="week">h/sem</option>
                <option value="month">h/mês</option>
              </select>
              <button
                type="button"
                className="btn btn-sm"
                style={{ padding: '0.25rem 0.58rem', fontSize: '0.75rem' }}
                onClick={applyBulkScaleToAll}
              >
                Aplicar a todos
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', maxBlockSize: '190px', overflowY: 'auto' }}>
            {employees.map((emp) => {
              const linkNames = getEmployeeLinkIds(emp)
                .map((id) => empMap.get(id)?.name)
                .filter((n): n is string => Boolean(n));
              const cover = emp.coveredByEmployeeId ? empMap.get(emp.coveredByEmployeeId) : undefined;
              const shiftNames = Array.from(
                new Set([emp.preferredShiftId, ...(emp.allowedShiftIds ?? [])].filter(Boolean))
              )
                .map((id) => shiftMap.get(id)?.name)
                .filter((n): n is string => Boolean(n));
              const w = workloads[emp.id] ?? {
                hours: emp.weeklyTargetHours,
                period: emp.targetPeriod || 'week',
                pattern: emp.defaultPattern || '6x1',
              };

              return (
                <div
                  key={emp.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    padding: '0.38rem 0.55rem',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--glass-strong)',
                    border: '1px solid var(--border)',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minInlineSize: '140px', flex: 1 }}>
                    <span className="shift-dot" style={{ background: emp.color }} />
                    <strong style={{ fontSize: '0.82rem' }}>{emp.name}</strong>
                    {linkNames.length > 0 ? (
                      <span style={{ fontSize: '0.72rem', color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: '0.18rem' }}>
                        <Link2 size={11} /> {linkNames.join(' ou ')}
                      </span>
                    ) : (
                      <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                        · {shiftNames.length > 0 ? shiftNames.join(' / ') : '1º turno'}
                      </span>
                    )}
                    {cover ? (
                      <span style={{ fontSize: '0.72rem', color: 'var(--success)', display: 'inline-flex', alignItems: 'center', gap: '0.15rem' }}>
                        <ShieldCheck size={11} /> {cover.name}
                      </span>
                    ) : null}
                    {(emp.preferredOffWeekdays?.length ?? 0) > 0 || emp.preferConsecutiveOffDays ? (
                      <span style={{ fontSize: '0.71rem', color: 'var(--text-muted)' }}>
                        · Folga:{' '}
                        {(emp.preferredOffWeekdays?.length ?? 0) > 0
                          ? emp.preferredOffWeekdays.map((d) => DOW_SHORT_LABELS[d]).join('+')
                          : 'seguidas'}
                        {(emp.preferredOffWeekdays?.length ?? 0) > 0 && emp.preferConsecutiveOffDays ? ' (seg.)' : ''}
                      </span>
                    ) : null}
                    {emp.allowLessThanMinRest ? (
                      <span
                        style={{
                          fontSize: '0.7rem',
                          color: 'var(--warning)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.15rem',
                        }}
                        title={`Descanso menor que ${minRestHours || 11}h permitido para ${emp.name} caso necessário`}
                      >
                        <Clock size={10} /> &lt;{minRestHours || 11}h ok
                      </span>
                    ) : null}
                  </div>

                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.28rem' }}>
                    <select
                      className="select"
                      aria-label={`Escala de ${emp.name}`}
                      value={w.pattern}
                      onChange={(e) => {
                        const pat = e.target.value as SchedulePattern;
                        const model = pat !== 'custom' ? settings.scaleModels[pat] : undefined;
                        setWorkloads((prev) => ({
                          ...prev,
                          [emp.id]: {
                            ...w,
                            pattern: pat,
                            ...(model
                              ? { hours: w.period === 'month' ? model.monthlyHours : model.weeklyHours }
                              : {}),
                          },
                        }));
                      }}
                      style={{ inlineSize: 'auto', padding: '0.24rem 0.4rem', fontSize: '0.76rem' }}
                    >
                      <option value="6x1">6x1</option>
                      <option value="5x2">5x2</option>
                      <option value="4x3">4x3</option>
                      <option value="12x36">12x36</option>
                      <option value="custom">Pers.</option>
                    </select>
                    <input
                      type="number"
                      className="input tabular"
                      aria-label={`Carga horária de ${emp.name}`}
                      min={0}
                      max={320}
                      step={0.5}
                      value={w.hours}
                      onChange={(e) =>
                        setWorkloads((prev) => ({
                          ...prev,
                          [emp.id]: { ...w, hours: Math.max(0, Number(e.target.value) || 0) },
                        }))
                      }
                      style={{ inlineSize: '64px', padding: '0.24rem 0.4rem', fontSize: '0.79rem', textAlign: 'end' }}
                    />
                    <select
                      className="select"
                      aria-label={`Período da carga de ${emp.name}`}
                      value={w.period}
                      onChange={(e) =>
                        setWorkloads((prev) => ({
                          ...prev,
                          [emp.id]: { ...w, period: e.target.value as WorkloadPeriod },
                        }))
                      }
                      style={{ inlineSize: 'auto', padding: '0.24rem 0.4rem', fontSize: '0.76rem' }}
                    >
                      <option value="month">h/mês</option>
                      <option value="week">h/sem</option>
                    </select>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 3. Main Rules */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
            gap: '0.75rem',
          }}
        >
          <div className="field">
            <label htmlFor="as-scope">Período</label>
            <select
              id="as-scope"
              className="select"
              value={scope}
              onChange={(e) => setScope(e.target.value as 'month' | 'year' | 'current')}
            >
              <option value="month">Mês inteiro — {monthLabel}</option>
              <option value="year">Ano inteiro — {anchorDate.getFullYear()} (12 meses)</option>
              <option value="current">Período exibido ({periodLabel})</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="as-maxseq">Máx. dias seguidos trabalhados</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <button
                type="button"
                className="stepper-btn"
                aria-label="Diminuir máximo de dias seguidos"
                disabled={maxConsecutiveDays <= 1}
                onClick={() => setMaxConsecutiveDays((v) => Math.max(1, v - 1))}
              >
                <Minus size={14} />
              </button>
              <input
                id="as-maxseq"
                className="input tabular"
                type="number"
                min={1}
                max={14}
                value={maxConsecutiveDays === 0 ? '' : maxConsecutiveDays}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === '') {
                    setMaxConsecutiveDays(0);
                    return;
                  }
                  const n = Number(raw);
                  if (!Number.isNaN(n)) setMaxConsecutiveDays(Math.min(14, Math.max(0, Math.floor(n))));
                }}
                onBlur={() => {
                  if (maxConsecutiveDays < 1) setMaxConsecutiveDays(1);
                }}
                style={{ textAlign: 'center' }}
              />
              <button
                type="button"
                className="stepper-btn"
                aria-label="Aumentar máximo de dias seguidos"
                disabled={maxConsecutiveDays >= 14}
                onClick={() => setMaxConsecutiveDays((v) => Math.min(14, v + 1))}
              >
                <Plus size={14} />
              </button>
            </div>
            <span className="field-hint">Ex.: 5 impede trabalhar 6 dias seguidos.</span>
          </div>
          <div className="field">
            <label htmlFor="as-sunoff">Domingos de folga/mês (mín.)</label>
            <input
              id="as-sunoff"
              className="input tabular"
              type="number"
              min={0}
              max={5}
              value={minSundaysOffPerMonth}
              onChange={(e) => setMinSundaysOffPerMonth(Math.max(0, Number(e.target.value) || 0))}
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0.45rem' }}>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={noConsecutiveSundays}
              onChange={(e) => setNoConsecutiveSundays(e.target.checked)}
            />
            Proibir 2 domingos seguidos
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={respectWorkloadLimit}
              onChange={(e) => setRespectWorkloadLimit(e.target.checked)}
            />
            <Lock size={13} /> Bloquear ao atingir carga horária
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={respectLinks}
              onChange={(e) => setRespectLinks(e.target.checked)}
            />
            <Link2 size={13} /> Respeitar links (ex.: Márcia ou Rosa)
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={respectCovers}
              onChange={(e) => setRespectCovers(e.target.checked)}
            />
            <ShieldCheck size={13} /> Aplicar cobertura de folgas
          </label>
        </div>

        {/* 4. Collapsible Advanced Options (keeps modal clean and uncluttered!) */}
        <details className="glass-details">
          <summary>Ajustes avançados (descanso mínimo, turno de domingo e marcação de folga)</summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="as-sunshift">Turno aos domingos</label>
                <select
                  id="as-sunshift"
                  className="select"
                  value={sundayShiftId}
                  onChange={(e) => setSundayShiftId(e.target.value)}
                >
                  <option value="">Turno padrão individual</option>
                  {workShifts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name} ({s.startTime}–{s.endTime}, {formatMinutes(getShiftTypeMinutes(s))})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="as-off">Marcação de folga</label>
                <select
                  id="as-off"
                  className="select"
                  value={offShiftId}
                  onChange={(e) => setOffShiftId(e.target.value)}
                >
                  <option value="">Deixar vazio</option>
                  {offShifts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="field">
              <label htmlFor="as-rest">Descanso mínimo entre turnos (h)</label>
              <input
                id="as-rest"
                className="input tabular"
                type="number"
                min={0}
                max={48}
                value={minRestHours}
                onChange={(e) => setMinRestHours(Math.max(0, Number(e.target.value) || 0))}
              />
            </div>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={overwriteExisting}
                onChange={(e) => setOverwriteExisting(e.target.checked)}
              />
              Substituir turnos já preenchidos neste período
            </label>
          </div>
        </details>
      </form>
    </ModalDialog>
  );
}
