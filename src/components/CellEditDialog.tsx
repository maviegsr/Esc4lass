import { useEffect, useMemo, useState } from 'react';
import { Link2, Lock, Trash2 } from 'lucide-react';
import type { AppSettings, Employee, ScheduleMap, ShiftAssignment, ShiftType } from '../types/schedule';
import {
  checkCompanionSatisfied,
  checkWorkloadBlock,
  computeShiftMinutes,
  formatDateBR,
  formatMinutes,
  getEmployeeLinkIds,
  getShiftTypeMinutes,
} from '../utils/time';
import { ModalDialog } from './ModalDialog';

interface CellEditDialogProps {
  open: boolean;
  employee: Employee | null;
  allEmployees: Employee[];
  dateKey: string;
  assignment: ShiftAssignment | undefined;
  assignments: ScheduleMap;
  shiftTypes: ShiftType[];
  settings: AppSettings;
  onClose: () => void;
  onSave: (assignment: ShiftAssignment) => void;
  onClear: () => void;
  onSwitchToAnchor?: (anchor: Employee) => void;
  onUnlinkEmployee?: (employee: Employee) => void;
}

export function CellEditDialog({
  open,
  employee,
  allEmployees,
  dateKey,
  assignment,
  assignments,
  shiftTypes,
  settings,
  onClose,
  onSave,
  onClear,
}: CellEditDialogProps) {
  const [shiftId, setShiftId] = useState('');
  const [useCustomTime, setUseCustomTime] = useState(false);
  const [customStartTime, setCustomStartTime] = useState('08:00');
  const [customEndTime, setCustomEndTime] = useState('17:00');
  const [customBreakMinutes, setCustomBreakMinutes] = useState(60);
  const [extraMinutes, setExtraMinutes] = useState(0);
  const [note, setNote] = useState('');

  const shiftMap = useMemo(() => new Map(shiftTypes.map((s) => [s.id, s])), [shiftTypes]);

  useEffect(() => {
    if (!open) return;
    const defaultShiftId = assignment?.shiftId ?? employee?.preferredShiftId ?? shiftTypes[0]?.id ?? '';
    const matched = shiftTypes.find((s) => s.id === defaultShiftId);
    setShiftId(defaultShiftId);
    const hasCustom = Boolean(assignment?.customStartTime || assignment?.customEndTime);
    setUseCustomTime(hasCustom);
    setCustomStartTime(assignment?.customStartTime ?? matched?.startTime ?? '08:00');
    setCustomEndTime(assignment?.customEndTime ?? matched?.endTime ?? '17:00');
    setCustomBreakMinutes(assignment?.customBreakMinutes ?? matched?.breakMinutes ?? 60);
    setExtraMinutes(assignment?.extraMinutes ?? 0);
    setNote(assignment?.note ?? '');
  }, [open, assignment, employee, shiftTypes]);

  const selectedShift = shiftTypes.find((s) => s.id === shiftId);

  const previewAssignment: ShiftAssignment | null = shiftId
    ? {
        shiftId,
        ...(useCustomTime
          ? {
              customStartTime,
              customEndTime,
              customBreakMinutes: Math.max(0, Number(customBreakMinutes) || 0),
            }
          : {}),
        ...(extraMinutes !== 0 ? { extraMinutes: Number(extraMinutes) || 0 } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      }
    : null;

  const previewMinutes = (() => {
    if (!selectedShift) return 0;
    if (useCustomTime) {
      return computeShiftMinutes(customStartTime, customEndTime, customBreakMinutes, extraMinutes);
    }
    if (!selectedShift.countsAsWork) return Math.max(0, extraMinutes);
    return Math.max(0, getShiftTypeMinutes(selectedShift) + extraMinutes);
  })();

  const blockCheck = useMemo(() => {
    if (!employee || !dateKey || !previewAssignment) {
      return { blocked: false, reason: undefined };
    }
    return checkWorkloadBlock(employee, dateKey, previewAssignment, assignments, shiftMap, settings);
  }, [employee, dateKey, previewAssignment, assignments, shiftMap, settings]);

  const companionCheck = useMemo(() => {
    if (!employee || !dateKey || !previewAssignment || !selectedShift?.countsAsWork) {
      return { ok: true, reason: undefined };
    }
    return checkCompanionSatisfied(employee, dateKey, previewAssignment.shiftId, assignments, allEmployees, shiftMap);
  }, [employee, dateKey, previewAssignment, selectedShift, assignments, allEmployees, shiftMap]);

  const handleShiftSelect = (id: string) => {
    setShiftId(id);
    const s = shiftTypes.find((item) => item.id === id);
    if (s && !useCustomTime) {
      setCustomStartTime(s.startTime || '08:00');
      setCustomEndTime(s.endTime || '17:00');
      setCustomBreakMinutes(s.breakMinutes || 0);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!previewAssignment || blockCheck.blocked || !companionCheck.ok) return;
    onSave(previewAssignment);
    onClose();
  };

  const title = employee ? `${employee.name} — ${formatDateBR(dateKey)}` : 'Editar turno do dia';

  const linkedCompanionNames = useMemo(() => {
    if (!employee) return [];
    const ids = getEmployeeLinkIds(employee);
    return ids
      .map((id) => allEmployees.find((e) => e.id === id)?.name)
      .filter((n): n is string => Boolean(n));
  }, [employee, allEmployees]);

  return (
    <ModalDialog
      open={open}
      title={title}
      onClose={onClose}
      footer={
        <>
          {assignment ? (
            <button
              type="button"
              className="btn btn-danger"
              style={{ marginInlineEnd: 'auto' }}
              onClick={() => {
                onClear();
                onClose();
              }}
            >
              <Trash2 size={15} /> Remover do dia
            </button>
          ) : null}
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            form="cell-edit-form"
            className="btn btn-primary"
            disabled={!shiftId || blockCheck.blocked || !companionCheck.ok}
          >
            Salvar ({formatMinutes(previewMinutes)})
          </button>
        </>
      }
    >
      <form id="cell-edit-form" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem' }}>
        {linkedCompanionNames.length > 0 ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.45rem',
              padding: '0.52rem 0.7rem',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--accent-soft)',
              color: 'var(--accent)',
              fontSize: '0.78rem',
              fontWeight: 500,
            }}
          >
            <Link2 size={14} style={{ flexShrink: 0 }} />
            <span>
              <strong>{employee?.name}</strong> só pode trabalhar junto com{' '}
              <strong>{linkedCompanionNames.join(' ou ')}</strong> (mas {linkedCompanionNames.join(' / ')} pode trabalhar normalmente sem {employee?.name}).
            </span>
          </div>
        ) : null}
        {blockCheck.blocked ? (
          <div className="alert-row danger">
            <Lock size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong>Carga horária excedida</strong>
              <div>{blockCheck.reason}</div>
            </div>
          </div>
        ) : null}

        {!companionCheck.ok ? (
          <div className="alert-row danger">
            <Link2 size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong>Acompanhante obrigatória ausente</strong>
              <div>{companionCheck.reason}</div>
            </div>
          </div>
        ) : null}

        <div className="field">
          <label>Escolha o turno ou situação</label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(145px, 1fr))', gap: '0.45rem' }}>
            {shiftTypes.map((shift) => {
              const mins = getShiftTypeMinutes(shift);
              const active = shift.id === shiftId;
              return (
                <button
                  key={shift.id}
                  type="button"
                  className="shift-chip"
                  aria-pressed={active}
                  style={{
                    '--chip-color': shift.color,
                    borderRadius: 'var(--radius-sm)',
                    justifyContent: 'flex-start',
                    padding: '0.48rem 0.6rem',
                  } as React.CSSProperties}
                  onClick={() => handleShiftSelect(shift.id)}
                >
                  <span className="shift-dot" />
                  <span style={{ textAlign: 'start', lineHeight: 1.2 }}>
                    <strong style={{ display: 'block', fontSize: '0.8rem' }}>
                      {shift.code} · {shift.name}
                    </strong>
                    <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                      {shift.countsAsWork ? `${shift.startTime}–${shift.endTime} (${formatMinutes(mins)})` : 'Folga / 0h'}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={useCustomTime}
            onChange={(e) => setUseCustomTime(e.target.checked)}
          />
          Personalizar horário ou intervalo somente neste dia
        </label>

        {useCustomTime ? (
          <div className="form-grid">
            <div className="field">
              <label htmlFor="cell-start">Entrada</label>
              <input
                id="cell-start"
                className="input"
                type="time"
                value={customStartTime}
                onChange={(e) => setCustomStartTime(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="cell-end">Saída</label>
              <input
                id="cell-end"
                className="input"
                type="time"
                value={customEndTime}
                onChange={(e) => setCustomEndTime(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="cell-break">Intervalo (min)</label>
              <input
                id="cell-break"
                className="input"
                type="number"
                min={0}
                max={360}
                step={5}
                value={customBreakMinutes}
                onChange={(e) => setCustomBreakMinutes(Number(e.target.value))}
              />
            </div>
          </div>
        ) : null}

        <div className="form-grid">
          <div className="field">
            <label htmlFor="cell-extra">Ajuste manual (min +/-)</label>
            <input
              id="cell-extra"
              className="input"
              type="number"
              min={-480}
              max={480}
              step={15}
              value={extraMinutes}
              onChange={(e) => setExtraMinutes(Number(e.target.value))}
            />
          </div>
          <div className="field">
            <label htmlFor="cell-note">Observação</label>
            <input
              id="cell-note"
              className="input"
              type="text"
              placeholder="Opcional..."
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>
      </form>
    </ModalDialog>
  );
}
