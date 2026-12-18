import { useEffect, useState } from 'react';
import { CalendarDays, Clock, Link2, Lock, ShieldCheck, Trash2 } from 'lucide-react';
import type {
  AppSettings,
  Department,
  Employee,
  SchedulePattern,
  ShiftType,
  WorkloadPeriod,
} from '../types/schedule';
import { createId } from '../utils/storage';
import { wouldCreateLinkCycle } from '../utils/autoSchedule';
import { formatMinutes, getEmployeeLinkIds, getShiftTypeMinutes } from '../utils/time';
import { ModalDialog } from './ModalDialog';

interface EmployeeEditDialogProps {
  open: boolean;
  employee: Employee | null;
  allEmployees: Employee[];
  departments: Department[];
  shiftTypes: ShiftType[];
  settings: AppSettings;
  defaultColorIndex: number;
  onClose: () => void;
  onSave: (emp: Employee, syncFromLinkedNow: boolean) => void;
  onDelete?: (id: string) => void;
}

const AVATAR_COLORS = [
  '#9b1c2c',
  '#c47582',
  '#4a76a6',
  '#c07645',
  '#8d5377',
  '#4a856b',
  '#b55b6c',
  '#7b6c94',
  '#74545a',
];

const WEEKDAY_OPTIONS: Array<{ dow: number; label: string }> = [
  { dow: 0, label: 'Dom' },
  { dow: 1, label: 'Seg' },
  { dow: 2, label: 'Ter' },
  { dow: 3, label: 'Qua' },
  { dow: 4, label: 'Qui' },
  { dow: 5, label: 'Sex' },
  { dow: 6, label: 'Sáb' },
];

export function EmployeeEditDialog({
  open,
  employee,
  allEmployees,
  departments,
  shiftTypes,
  settings,
  defaultColorIndex,
  onClose,
  onSave,
  onDelete,
}: EmployeeEditDialogProps) {
  const workShifts = shiftTypes.filter((s) => s.countsAsWork);

  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [preferredShiftId, setPreferredShiftId] = useState('');
  const [allowedShiftIds, setAllowedShiftIds] = useState<string[]>([]);
  const [weeklyTargetHours, setWeeklyTargetHours] = useState(44);
  const [targetPeriod, setTargetPeriod] = useState<WorkloadPeriod>('week');
  const [linkedEmployeeIds, setLinkedEmployeeIds] = useState<string[]>([]);
  const [flexibleSundayLink, setFlexibleSundayLink] = useState(false);
  const [coveredByEmployeeId, setCoveredByEmployeeId] = useState('');
  const [syncFromLinkedNow, setSyncFromLinkedNow] = useState(true);
  const [blockOnLimit, setBlockOnLimit] = useState(true);
  const [allowLessThanMinRest, setAllowLessThanMinRest] = useState(false);
  const [preferredOffWeekdays, setPreferredOffWeekdays] = useState<number[]>([]);
  const [preferConsecutiveOffDays, setPreferConsecutiveOffDays] = useState(false);
  const [defaultPattern, setDefaultPattern] = useState<SchedulePattern>('6x1');
  const [color, setColor] = useState(AVATAR_COLORS[0]);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!open) return;
    if (employee) {
      setName(employee.name);
      setRole(employee.role);
      setDepartmentId(employee.departmentId);
      const pref = employee.preferredShiftId || workShifts[0]?.id || '';
      setPreferredShiftId(pref);
      const savedAllowed =
        Array.isArray(employee.allowedShiftIds) && employee.allowedShiftIds.length > 0
          ? employee.allowedShiftIds
          : pref
            ? [pref]
            : [];
      setAllowedShiftIds(pref && !savedAllowed.includes(pref) ? [pref, ...savedAllowed] : savedAllowed);
      setWeeklyTargetHours(employee.weeklyTargetHours);
      setTargetPeriod(employee.targetPeriod || 'week');
      setLinkedEmployeeIds(getEmployeeLinkIds(employee));
      setFlexibleSundayLink(Boolean(employee.flexibleSundayLink));
      setCoveredByEmployeeId(employee.coveredByEmployeeId || '');
      setSyncFromLinkedNow(true);
      setBlockOnLimit(employee.blockOnLimit ?? true);
      setAllowLessThanMinRest(Boolean(employee.allowLessThanMinRest));
      setPreferredOffWeekdays(Array.isArray(employee.preferredOffWeekdays) ? employee.preferredOffWeekdays : []);
      setPreferConsecutiveOffDays(Boolean(employee.preferConsecutiveOffDays));
      setDefaultPattern(employee.defaultPattern || '6x1');
      setColor(employee.color);
      setNotes(employee.notes);
    } else {
      setName('');
      setRole('');
      setDepartmentId(departments[0]?.id ?? '');
      const firstId = workShifts[0]?.id ?? '';
      setPreferredShiftId(firstId);
      setAllowedShiftIds(firstId ? [firstId] : []);
      setWeeklyTargetHours(44);
      setTargetPeriod('week');
      setLinkedEmployeeIds([]);
      setFlexibleSundayLink(false);
      setCoveredByEmployeeId('');
      setSyncFromLinkedNow(true);
      setBlockOnLimit(true);
      setAllowLessThanMinRest(false);
      setPreferredOffWeekdays([]);
      setPreferConsecutiveOffDays(false);
      setDefaultPattern('6x1');
      setColor(AVATAR_COLORS[defaultColorIndex % AVATAR_COLORS.length]);
      setNotes('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, employee]);

  const currentId = employee?.id ?? '__NEW__';
  const eligibleLinkTargets = allEmployees.filter(
    (other) => other.active && other.id !== currentId && !wouldCreateLinkCycle(allEmployees, currentId, other.id)
  );
  const eligibleCoverTargets = allEmployees.filter(
    (other) => other.active && other.id !== currentId && !getEmployeeLinkIds(other).includes(currentId)
  );

  const toggleAllowedShift = (sid: string) => {
    setAllowedShiftIds((prev) => {
      if (prev.includes(sid)) {
        // Keep at least one shift (never remove preferredShiftId unless changing it)
        if (sid === preferredShiftId) return prev;
        return prev.filter((id) => id !== sid);
      }
      return [...prev, sid];
    });
  };

  const handlePreferredShiftChange = (newPref: string) => {
    setPreferredShiftId(newPref);
    setAllowedShiftIds((prev) => {
      if (!newPref) return prev;
      // Replace old single shift or ensure new preferred shift is included
      const next = prev.filter((id) => id !== preferredShiftId || prev.length > 1);
      return next.includes(newPref) ? next : [newPref, ...next];
    });
  };

  const toggleCompanion = (id: string) => {
    setLinkedEmployeeIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const selectedCompanions = linkedEmployeeIds
    .map((id) => allEmployees.find((e) => e.id === id))
    .filter((e): e is Employee => Boolean(e));

  const togglePreferredOffDay = (dow: number) => {
    setPreferredOffWeekdays((prev) =>
      prev.includes(dow) ? prev.filter((d) => d !== dow) : [...prev, dow].sort((a, b) => a - b)
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const cleanLinks = linkedEmployeeIds.filter((id) => id !== currentId);
    onSave(
      {
        id: employee?.id ?? createId('emp'),
        name: name.trim(),
        role: role.trim(),
        departmentId,
        preferredShiftId,
        allowedShiftIds: preferredShiftId
          ? Array.from(new Set([preferredShiftId, ...allowedShiftIds]))
          : allowedShiftIds,
        weeklyTargetHours: Math.max(0, Number(weeklyTargetHours) || 0),
        targetPeriod,
        linkedToEmployeeId: cleanLinks[0] ?? '',
        linkedEmployeeIds: cleanLinks,
        flexibleSundayLink: cleanLinks.length > 0 ? flexibleSundayLink : false,
        coveredByEmployeeId,
        blockOnLimit,
        allowLessThanMinRest,
        preferredOffWeekdays,
        preferConsecutiveOffDays,
        defaultPattern,
        color,
        active: true,
        notes: notes.trim(),
      },
      cleanLinks.length === 1 && syncFromLinkedNow
    );
    onClose();
  };

  return (
    <ModalDialog
      open={open}
      title={employee ? `Editar — ${employee.name}` : 'Novo Funcionário'}
      onClose={onClose}
      footer={
        <>
          {employee && onDelete ? (
            <button
              type="button"
              className="btn btn-danger"
              style={{ marginInlineEnd: 'auto' }}
              onClick={() => {
                if (window.confirm(`Remover "${employee.name}" da escala?`)) {
                  onDelete(employee.id);
                  onClose();
                }
              }}
            >
              <Trash2 size={14} /> Excluir
            </button>
          ) : null}
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" form="emp-quick-form" className="btn btn-primary">
            Salvar
          </button>
        </>
      }
    >
      <form id="emp-quick-form" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="emp-q-name">Nome *</label>
            <input
              id="emp-q-name"
              className="input"
              type="text"
              required
              autoFocus
              placeholder="Ex.: Júlia, Márcia..."
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="emp-q-role">Cargo / Função</label>
            <input
              id="emp-q-role"
              className="input"
              type="text"
              placeholder="Opcional"
              value={role}
              onChange={(e) => setRole(e.target.value)}
            />
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="emp-q-shift">Turno padrão</label>
            <select
              id="emp-q-shift"
              className="select"
              value={preferredShiftId}
              onChange={(e) => handlePreferredShiftChange(e.target.value)}
            >
              <option value="">Selecionar turno...</option>
              {workShifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.name} ({s.startTime}–{s.endTime}, {formatMinutes(getShiftTypeMinutes(s))})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="emp-q-pattern">Escala padrão</label>
            <select
              id="emp-q-pattern"
              className="select"
              value={defaultPattern}
              onChange={(e) => {
                const pat = e.target.value as SchedulePattern;
                setDefaultPattern(pat);
                if (pat !== 'custom' && settings.scaleModels[pat]) {
                  const m = settings.scaleModels[pat];
                  setWeeklyTargetHours(targetPeriod === 'month' ? m.monthlyHours : m.weeklyHours);
                }
              }}
            >
              <option value="6x1">
                6x1 (1 folga/sem · padrão {settings.scaleModels['6x1'].weeklyHours}h/sem)
              </option>
              <option value="5x2">
                5x2 (2 folgas/sem · padrão {settings.scaleModels['5x2'].weeklyHours}h/sem)
              </option>
              <option value="4x3">
                4x3 (3 folgas/sem · padrão {settings.scaleModels['4x3'].weeklyHours}h/sem)
              </option>
              <option value="12x36">
                12x36 (Alternado · padrão {settings.scaleModels['12x36'].weeklyHours}h/sem)
              </option>
              <option value="custom">Personalizada</option>
            </select>
          </div>
        </div>

        {/* Flexible Multi-Shift Option ("Pode trabalhar Manhã e Tarde respeitando 11h") */}
        {workShifts.length > 1 ? (
          <div className="field">
            <label>Turnos em que pode trabalhar (marque mais de um se for flexível)</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
              {workShifts
                .filter((s) => s.code.toUpperCase() !== 'DOM')
                .map((s) => {
                  const active = allowedShiftIds.includes(s.id) || s.id === preferredShiftId;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      className="shift-chip"
                      aria-pressed={active}
                      style={{ '--chip-color': s.color } as React.CSSProperties}
                      onClick={() => toggleAllowedShift(s.id)}
                    >
                      <span className="shift-dot" />
                      {s.code} · {s.name}
                    </button>
                  );
                })}
            </div>
            <span className="field-hint">
              {allowedShiftIds.length > 1
                ? 'Flexível: na escala automática pode trabalhar em qualquer um dos turnos marcados, sempre respeitando as 11h de descanso.'
                : 'Marque também outro turno (ex.: Manhã + Tarde) se esta pessoa puder alternar de turno entre dias.'}
            </span>
          </div>
        ) : null}

        {/* Workload & Auto-block */}
        <div
          style={{
            padding: '0.75rem 0.85rem',
            borderRadius: 'var(--radius-md)',
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.65rem',
          }}
        >
          <div className="form-grid">
            <div className="field">
              <label htmlFor="emp-q-hours">Carga horária limite (h)</label>
              <input
                id="emp-q-hours"
                className="input"
                type="number"
                min={0}
                max={320}
                step={0.5}
                required
                value={weeklyTargetHours}
                onChange={(e) => setWeeklyTargetHours(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="emp-q-period">Período do limite</label>
              <select
                id="emp-q-period"
                className="select"
                value={targetPeriod}
                onChange={(e) => setTargetPeriod(e.target.value as WorkloadPeriod)}
              >
                <option value="month">Por mês (ex.: 180h/mês)</option>
                <option value="week">Por semana (ex.: 44h/sem)</option>
              </select>
            </div>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={blockOnLimit}
              onChange={(e) => setBlockOnLimit(e.target.checked)}
            />
            <Lock size={13} /> Bloquear automaticamente antes de exceder esta carga horária
          </label>

          <label className="checkbox-row" style={{ alignItems: 'flex-start', gap: '0.5rem' }}>
            <input
              type="checkbox"
              checked={allowLessThanMinRest}
              onChange={(e) => setAllowLessThanMinRest(e.target.checked)}
              style={{ marginTop: '0.16rem' }}
            />
            <span style={{ display: 'flex', flexDirection: 'column', gap: '0.1rem' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.32rem' }}>
                <Clock size={13} /> Permitir menos de {settings.minRestHours || 11}h de descanso entre turnos caso necessário
              </span>
              <span className="field-hint">
                Prioriza sempre {settings.minRestHours || 11}h de descanso, mas libera descanso reduzido (ex.: Sábado Tarde → Domingo 06:00) para esta pessoa se precisar fechar a escala.
              </span>
            </span>
          </label>
        </div>

        {/* Preferred Days Off & Consecutive Offs */}
        <div
          style={{
            padding: '0.75rem 0.85rem',
            borderRadius: 'var(--radius-md)',
            background:
              preferredOffWeekdays.length > 0 || preferConsecutiveOffDays
                ? 'var(--accent-soft)'
                : 'var(--surface-2)',
            border: `1px solid ${
              preferredOffWeekdays.length > 0 || preferConsecutiveOffDays
                ? 'color-mix(in srgb, var(--accent) 35%, transparent)'
                : 'var(--border)'
            }`,
            display: 'flex',
            flexDirection: 'column',
            gap: '0.55rem',
          }}
        >
          <div className="field">
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
              <CalendarDays size={13} /> Dias de folga preferenciais (opcional)
            </label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.32rem', paddingBlock: '0.12rem' }}>
              {WEEKDAY_OPTIONS.map(({ dow, label }) => {
                const selected = preferredOffWeekdays.includes(dow);
                return (
                  <button
                    key={dow}
                    type="button"
                    className="shift-chip"
                    aria-pressed={selected}
                    style={{ '--chip-color': 'var(--accent)' } as React.CSSProperties}
                    onClick={() => togglePreferredOffDay(dow)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <span className="field-hint">
              {preferredOffWeekdays.length === 0 && !preferConsecutiveOffDays
                ? 'Sem preferência fixa: a escala automática distribui as folgas entre a equipe.'
                : preferredOffWeekdays.length > 0
                  ? `Preferência: folgar em ${preferredOffWeekdays
                      .map((d) => WEEKDAY_OPTIONS.find((w) => w.dow === d)?.label ?? '')
                      .join(', ')}${preferConsecutiveOffDays ? ' (seguidas sempre que possível)' : ''}.`
                  : 'Preferência: folgas seguidas sempre que tiver 2+ folgas na semana (ex.: Dom + Seg).'}
            </span>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={preferConsecutiveOffDays}
              onChange={(e) => setPreferConsecutiveOffDays(e.target.checked)}
            />
            Folgas seguidas preferencialmente (ex.: Domingo + Segunda ou dois dias juntos)
          </label>
        </div>

        {/* Multi-Link Companion Feature ("Márcia OU Rosa" + Varied Sundays) */}
        <div
          style={{
            padding: '0.75rem 0.85rem',
            borderRadius: 'var(--radius-md)',
            background: linkedEmployeeIds.length > 0 ? 'var(--accent-soft)' : 'var(--surface-2)',
            border: `1px solid ${
              linkedEmployeeIds.length > 0 ? 'color-mix(in srgb, var(--accent) 35%, transparent)' : 'var(--border)'
            }`,
            display: 'flex',
            flexDirection: 'column',
            gap: '0.55rem',
          }}
        >
          <div className="field">
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
              <Link2 size={13} /> Linkar com (só trabalha acompanhada de uma das pessoas marcadas)
            </label>

            {eligibleLinkTargets.length === 0 ? (
              <span className="field-hint">Cadastre mais funcionários para criar links.</span>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', paddingBlock: '0.15rem' }}>
                {eligibleLinkTargets.map((target) => {
                  const selected = linkedEmployeeIds.includes(target.id);
                  return (
                    <button
                      key={target.id}
                      type="button"
                      className="shift-chip"
                      aria-pressed={selected}
                      style={{ '--chip-color': target.color } as React.CSSProperties}
                      onClick={() => toggleCompanion(target.id)}
                    >
                      <span className="shift-dot" />
                      {target.name}
                    </button>
                  );
                })}
              </div>
            )}

            <span className="field-hint">
              {selectedCompanions.length === 0
                ? 'Sem link: escala independente.'
                : selectedCompanions.length === 1
                  ? `${name.trim() || 'Esta pessoa'} NÃO pode trabalhar sem ${selectedCompanions[0].name} — mas ${selectedCompanions[0].name} PODE trabalhar normalmente sem ${name.trim() || 'ela'}.`
                  : `${name.trim() || 'Esta pessoa'} só trabalha quando ${selectedCompanions.map((c) => c.name).join(' ou ')} estiver no mesmo turno — mas elas podem trabalhar normalmente sem ${name.trim() || 'ela'}.`}
            </span>
          </div>

          {selectedCompanions.length > 0 ? (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={flexibleSundayLink}
                onChange={(e) => setFlexibleSundayLink(e.target.checked)}
              />
              Nos domingos, pode variar com qualquer colega escalada (já que trabalham 3 juntas)
            </label>
          ) : null}

          {selectedCompanions.length === 1 ? (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={syncFromLinkedNow}
                onChange={(e) => setSyncFromLinkedNow(e.target.checked)}
              />
              Copiar agora a escala atual de {selectedCompanions[0].name} (opcional, apenas uma vez)
            </label>
          ) : null}
        </div>

        {/* Day-Off Cover Feature */}
        <div
            style={{
              padding: '0.75rem 0.85rem',
              borderRadius: 'var(--radius-md)',
              background: coveredByEmployeeId ? 'var(--success-soft)' : 'var(--surface-2)',
              border: `1px solid ${coveredByEmployeeId ? 'color-mix(in srgb, var(--success) 35%, transparent)' : 'var(--border)'}`,
              display: 'flex',
              flexDirection: 'column',
              gap: '0.45rem',
            }}
          >
            <div className="field">
              <label htmlFor="emp-q-cover" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                <ShieldCheck size={13} /> Quem cobre as folgas desta pessoa? (opcional)
              </label>
              <select
                id="emp-q-cover"
                className="select"
                value={coveredByEmployeeId}
                onChange={(e) => setCoveredByEmployeeId(e.target.value)}
              >
                <option value="">Sem cobertura fixa</option>
                {eligibleCoverTargets.map((target) => (
                  <option key={target.id} value={target.id}>
                    Quando {name.trim() || 'esta pessoa'} folgar, {target.name} cobre o turno
                  </option>
                ))}
              </select>
            </div>
          </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="emp-q-dept">Setor</label>
            <select
              id="emp-q-dept"
              className="select"
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
            >
              <option value="">Sem setor</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Cor</label>
            <div className="color-swatches">
              {AVATAR_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="swatch-btn"
                  aria-label={`Cor ${c}`}
                  aria-pressed={color === c}
                  style={{ background: c }}
                  onClick={() => setColor(c)}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="field">
          <label htmlFor="emp-q-notes">Observação (opcional)</label>
          <input
            id="emp-q-notes"
            className="input"
            type="text"
            placeholder="Ex.: Não pode ficar sozinha na abertura..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
      </form>
    </ModalDialog>
  );
}
