import { useState } from 'react';
import { Calculator, CheckCircle2, Pencil, Plus, Trash2 } from 'lucide-react';
import type { AppSettings, ShiftType } from '../types/schedule';
import { createId } from '../utils/storage';
import { computeShiftMinutes, formatMinutes, getShiftTypeMinutes, parseTimeToMinutes } from '../utils/time';
import { ModalDialog } from './ModalDialog';

interface ShiftsManagerDialogProps {
  open: boolean;
  shiftTypes: ShiftType[];
  settings: AppSettings;
  onClose: () => void;
  onSaveShift: (shift: ShiftType) => void;
  onDeleteShift: (id: string) => void;
  onApplyCalculatedBakeryShifts: (
    updates: {
      morningStart: string;
      morningEnd: string;
      afternoonStart: string;
      afternoonEnd: string;
      weekdayBreak: number;
      sundayStart: string;
      sundayEnd: string;
      sundayBreak: number;
    }
  ) => void;
}

const SHIFT_COLORS = [
  '#9b1c2c',
  '#c47582',
  '#4a76a6',
  '#4a856b',
  '#c07645',
  '#8d5377',
  '#b55b6c',
  '#6a8cb3',
  '#a67b56',
  '#74545a',
];

function minutesToHHMM(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function parseRange(rangeStr: string, fallbackOpen: string, fallbackClose: string): [string, string] {
  const matches = rangeStr.match(/\d{1,2}:\d{2}/g);
  if (matches && matches.length >= 2) {
    return [matches[0].padStart(5, '0'), matches[1].padStart(5, '0')];
  }
  return [fallbackOpen, fallbackClose];
}

export function ShiftsManagerDialog({
  open,
  shiftTypes,
  settings,
  onClose,
  onSaveShift,
  onDeleteShift,
  onApplyCalculatedBakeryShifts,
}: ShiftsManagerDialogProps) {
  const [editingId, setEditingId] = useState<string | 'NEW' | 'CALC' | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [startTime, setStartTime] = useState('06:00');
  const [endTime, setEndTime] = useState('13:30');
  const [breakMinutes, setBreakMinutes] = useState(30);
  const [countsAsWork, setCountsAsWork] = useState(true);
  const [isNightShift, setIsNightShift] = useState(false);
  const [color, setColor] = useState(SHIFT_COLORS[0]);

  // Bakery-hours calculator state
  const [defaultWdOpen, defaultWdClose] = parseRange(settings.businessHoursWeekday, '06:00', '19:30');
  const [defaultSunOpen, defaultSunClose] = parseRange(settings.businessHoursSunday, '06:00', '12:00');

  const [wkOpen, setWkOpen] = useState(defaultWdOpen);
  const [wkClose, setWkClose] = useState(defaultWdClose);
  const [sunOpen, setSunOpen] = useState(defaultSunOpen);
  const [sunClose, setSunClose] = useState(defaultSunClose);
  const [calcScalePreset, setCalcScalePreset] = useState<'6x1' | '5x2' | '4x3' | 'custom'>('6x1');
  const [calcWeeklyTarget, setCalcWeeklyTarget] = useState(44);
  const [targetNetMinutes, setTargetNetMinutes] = useState(440); // 7h20
  const [calcBreakMinutes, setCalcBreakMinutes] = useState(60);
  const [sunBreakMinutes, setSunBreakMinutes] = useState(0);

  const applyScalePresetToCalc = (preset: '6x1' | '5x2' | '4x3' | 'custom', customWeekly?: number) => {
    setCalcScalePreset(preset);
    if (preset === 'custom') return;
    const model = settings.scaleModels[preset];
    const weekly = customWeekly ?? model.weeklyHours;
    setCalcWeeklyTarget(weekly);
    const workDays = Math.max(1, model.workDaysPerWeek);
    setTargetNetMinutes(Math.round((weekly / workDays) * 60));
  };

  const openCalculator = () => {
    const [o1, c1] = parseRange(settings.businessHoursWeekday, '06:00', '19:30');
    const [o2, c2] = parseRange(settings.businessHoursSunday, '06:00', '12:00');
    setWkOpen(o1);
    setWkClose(c1);
    setSunOpen(o2);
    setSunClose(c2);
    setEditingId('CALC');
  };

  const startNew = () => {
    setEditingId('NEW');
    setCode('');
    setName('');
    setStartTime('06:00');
    setEndTime('13:30');
    setBreakMinutes(30);
    setCountsAsWork(true);
    setIsNightShift(false);
    setColor(SHIFT_COLORS[shiftTypes.length % SHIFT_COLORS.length]);
  };

  const startEdit = (shift: ShiftType) => {
    setEditingId(shift.id);
    setCode(shift.code);
    setName(shift.name);
    setStartTime(shift.startTime || '06:00');
    setEndTime(shift.endTime || '13:30');
    setBreakMinutes(shift.breakMinutes);
    setCountsAsWork(shift.countsAsWork);
    setIsNightShift(shift.isNightShift);
    setColor(shift.color);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim()) return;
    onSaveShift({
      id: editingId && editingId !== 'NEW' && editingId !== 'CALC' ? editingId : createId('shift'),
      code: code.trim().toUpperCase().slice(0, 6),
      name: name.trim(),
      startTime: countsAsWork ? startTime : '',
      endTime: countsAsWork ? endTime : '',
      breakMinutes: countsAsWork ? Math.max(0, Number(breakMinutes) || 0) : 0,
      countsAsWork,
      isNightShift: countsAsWork ? isNightShift : false,
      color,
    });
    setEditingId(null);
  };

  // Live calculation from bakery open/close hours
  const calcPreview = (() => {
    const oMin = parseTimeToMinutes(wkOpen) ?? 360;
    let cMin = parseTimeToMinutes(wkClose) ?? 1170;
    if (cMin <= oMin) cMin += 1440;
    const span = Math.max(60, targetNetMinutes + Math.max(0, calcBreakMinutes));
    const morningStartMin = oMin;
    const morningEndMin = oMin + span;
    const afternoonStartMin = cMin - span;
    const afternoonEndMin = cMin;
    const overlapMin = morningEndMin - afternoonStartMin;
    const sundayNetMin = computeShiftMinutes(sunOpen, sunClose, sunBreakMinutes);

    return {
      morningStart: minutesToHHMM(morningStartMin),
      morningEnd: minutesToHHMM(morningEndMin),
      afternoonStart: minutesToHHMM(afternoonStartMin),
      afternoonEnd: minutesToHHMM(afternoonEndMin),
      overlapMin,
      sundayNetMin,
    };
  })();

  const previewMinutes = countsAsWork ? computeShiftMinutes(startTime, endTime, breakMinutes) : 0;

  return (
    <ModalDialog
      open={open}
      wide
      title={
        editingId === 'CALC'
          ? 'Calcular Turnos pelo Horário da Padaria'
          : editingId
            ? editingId === 'NEW'
              ? 'Novo Turno'
              : 'Editar Turno'
            : 'Turnos e Horários'
      }
      onClose={() => {
        setEditingId(null);
        onClose();
      }}
      footer={
        editingId === 'CALC' ? (
          <>
            <button type="button" className="btn" onClick={() => setEditingId(null)}>
              Voltar
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                onApplyCalculatedBakeryShifts({
                  morningStart: calcPreview.morningStart,
                  morningEnd: calcPreview.morningEnd,
                  afternoonStart: calcPreview.afternoonStart,
                  afternoonEnd: calcPreview.afternoonEnd,
                  weekdayBreak: calcBreakMinutes,
                  sundayStart: sunOpen,
                  sundayEnd: sunClose,
                  sundayBreak: sunBreakMinutes,
                });
                setEditingId(null);
              }}
            >
              Aplicar nos turnos M, T e DOM
            </button>
          </>
        ) : editingId ? (
          <>
            <button type="button" className="btn" onClick={() => setEditingId(null)}>
              Voltar
            </button>
            <button type="submit" form="shift-mgr-form" className="btn btn-primary">
              Salvar ({formatMinutes(previewMinutes)})
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn" style={{ marginInlineEnd: 'auto' }} onClick={openCalculator}>
              <Calculator size={14} /> Calcular pela Padaria
            </button>
            <button type="button" className="btn btn-primary" onClick={startNew}>
              <Plus size={14} /> Novo Turno
            </button>
            <button type="button" className="btn" onClick={onClose}>
              Concluir
            </button>
          </>
        )
      }
    >
      {editingId === 'CALC' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="calc-wk-open">Abertura Seg–Sáb</label>
              <input id="calc-wk-open" className="input" type="time" value={wkOpen} onChange={(e) => setWkOpen(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="calc-wk-close">Fechamento Seg–Sáb</label>
              <input id="calc-wk-close" className="input" type="time" value={wkClose} onChange={(e) => setWkClose(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="calc-sun-open">Abertura Domingo</label>
              <input id="calc-sun-open" className="input" type="time" value={sunOpen} onChange={(e) => setSunOpen(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="calc-sun-close">Fechamento Domingo</label>
              <input id="calc-sun-close" className="input" type="time" value={sunClose} onChange={(e) => setSunClose(e.target.value)} />
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="calc-scale">Escala base (transição)</label>
              <select
                id="calc-scale"
                className="select"
                value={calcScalePreset}
                onChange={(e) => applyScalePresetToCalc(e.target.value as '6x1' | '5x2' | '4x3' | 'custom')}
              >
                <option value="6x1">6x1 (6 dias/sem)</option>
                <option value="5x2">5x2 (5 dias/sem)</option>
                <option value="4x3">4x3 (4 dias/sem)</option>
                <option value="custom">Personalizado (min/dia)</option>
              </select>
            </div>

            {calcScalePreset !== 'custom' ? (
              <div className="field">
                <label htmlFor="calc-wk-hrs">Carga semanal da {calcScalePreset} (h)</label>
                <input
                  id="calc-wk-hrs"
                  className="input tabular"
                  type="number"
                  min={10}
                  max={60}
                  step={0.5}
                  value={calcWeeklyTarget}
                  onChange={(e) => {
                    const val = Math.max(1, Number(e.target.value) || 0);
                    applyScalePresetToCalc(calcScalePreset, val);
                  }}
                />
                <span className="field-hint">
                  Dá {formatMinutes(targetNetMinutes)} líquidas por dia
                </span>
              </div>
            ) : (
              <div className="field">
                <label htmlFor="calc-net-min">Carga líquida por dia (minutos)</label>
                <input
                  id="calc-net-min"
                  className="input tabular"
                  type="number"
                  min={120}
                  max={720}
                  step={5}
                  value={targetNetMinutes}
                  onChange={(e) => setTargetNetMinutes(Math.max(60, Number(e.target.value) || 60))}
                />
                <span className="field-hint">Equivale a {formatMinutes(targetNetMinutes)}/dia</span>
              </div>
            )}

            <div className="field">
              <label htmlFor="calc-brk">Intervalo Seg–Sáb (min)</label>
              <input
                id="calc-brk"
                className="input tabular"
                type="number"
                min={0}
                max={180}
                step={5}
                value={calcBreakMinutes}
                onChange={(e) => setCalcBreakMinutes(Math.max(0, Number(e.target.value) || 0))}
              />
              <span className="field-hint">CLT: 60 min (&gt;6h) ou 15 min (≤6h)</span>
            </div>

            <div className="field">
              <label htmlFor="calc-sbrk">Intervalo Domingo (min)</label>
              <input
                id="calc-sbrk"
                className="input tabular"
                type="number"
                min={0}
                max={120}
                step={5}
                value={sunBreakMinutes}
                onChange={(e) => setSunBreakMinutes(Math.max(0, Number(e.target.value) || 0))}
              />
            </div>
          </div>

          {/* Live Calculated Timetable */}
          <div
            style={{
              padding: '0.85rem 1rem',
              borderRadius: 'var(--radius-md)',
              background: 'var(--surface-2)',
              border: '1px solid var(--border)',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.5rem',
            }}
          >
            <strong style={{ fontSize: '0.84rem' }}>Horários calculados automaticamente:</strong>
            <div className="list-row">
              <span>
                <strong>Manhã (M)</strong> — Seg a Sáb
              </span>
              <span className="tabular" style={{ fontWeight: 700 }}>
                {calcPreview.morningStart} às {calcPreview.morningEnd}
                <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>
                  {' '}
                  (interv. {calcBreakMinutes}m · {formatMinutes(targetNetMinutes)})
                </span>
              </span>
            </div>
            <div className="list-row">
              <span>
                <strong>Tarde (T)</strong> — Seg a Sáb
              </span>
              <span className="tabular" style={{ fontWeight: 700 }}>
                {calcPreview.afternoonStart} às {calcPreview.afternoonEnd}
                <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>
                  {' '}
                  (interv. {calcBreakMinutes}m · {formatMinutes(targetNetMinutes)})
                </span>
              </span>
            </div>
            <div className="list-row">
              <span>
                <strong>Domingo (DOM)</strong>
              </span>
              <span className="tabular" style={{ fontWeight: 700 }}>
                {sunOpen} às {sunClose}
                <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>
                  {' '}
                  ({sunBreakMinutes ? `interv. ${sunBreakMinutes}m · ` : ''}
                  {formatMinutes(calcPreview.sundayNetMin)})
                </span>
              </span>
            </div>

            {calcPreview.overlapMin >= 0 ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', color: 'var(--success)', fontWeight: 600 }}>
                <CheckCircle2 size={15} />
                Padaria 100% coberta das {wkOpen} às {wkClose} com {formatMinutes(calcPreview.overlapMin)} de sobreposição ({calcPreview.afternoonStart}–{calcPreview.morningEnd}) para troca de turno e almoço.
              </div>
            ) : (
              <div className="alert-row danger" style={{ fontSize: '0.8rem' }}>
                Atenção: ficaria uma janela descoberta de {formatMinutes(Math.abs(calcPreview.overlapMin))} entre {calcPreview.morningEnd} e {calcPreview.afternoonStart}! Aumente a carga ou o intervalo.
              </div>
            )}
          </div>
        </div>
      ) : editingId ? (
        <form id="shift-mgr-form" onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="sm-code">Sigla *</label>
              <input
                id="sm-code"
                className="input"
                type="text"
                maxLength={6}
                required
                autoFocus
                placeholder="Ex.: M, T, DOM, F"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </div>
            <div className="field">
              <label htmlFor="sm-name">Nome *</label>
              <input
                id="sm-name"
                className="input"
                type="text"
                required
                placeholder="Ex.: Manhã, Tarde, Domingo..."
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={countsAsWork}
              onChange={(e) => setCountsAsWork(e.target.checked)}
            />
            Soma horas na carga horária
          </label>

          {countsAsWork ? (
            <>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="sm-start">Entrada</label>
                  <input
                    id="sm-start"
                    className="input"
                    type="time"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="sm-end">Saída</label>
                  <input
                    id="sm-end"
                    className="input"
                    type="time"
                    required
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="sm-break">Intervalo (min)</label>
                  <input
                    id="sm-break"
                    className="input"
                    type="number"
                    min={0}
                    max={360}
                    step={5}
                    value={breakMinutes}
                    onChange={(e) => setBreakMinutes(Number(e.target.value))}
                  />
                </div>
              </div>

              <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                Duração líquida calculada: <strong className="tabular">{formatMinutes(previewMinutes)}</strong>
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={isNightShift}
                  onChange={(e) => setIsNightShift(e.target.checked)}
                />
                Turno noturno
              </label>
            </>
          ) : null}

          <div className="field">
            <label>Cor</label>
            <div className="color-swatches">
              {SHIFT_COLORS.map((c) => (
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
              <input
                type="color"
                aria-label="Cor personalizada"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                style={{
                  inlineSize: '1.8rem',
                  blockSize: '1.6rem',
                  border: '1px solid var(--border-strong)',
                  borderRadius: '6px',
                  padding: '1px',
                  background: 'var(--surface)',
                }}
              />
            </div>
          </div>
        </form>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          {shiftTypes.map((shift) => {
            const mins = getShiftTypeMinutes(shift);
            return (
              <div key={shift.id} className="list-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
                  <span className="shift-badge-sm" style={{ background: shift.color }}>
                    {shift.code}
                  </span>
                  <div>
                    <strong style={{ fontSize: '0.88rem' }}>{shift.name}</strong>
                    <div className="tabular" style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                      {shift.countsAsWork
                        ? `Entrada ${shift.startTime} · Saída ${shift.endTime}${shift.breakMinutes ? ` · Interv. ${shift.breakMinutes}m` : ''} · ${formatMinutes(mins)}`
                        : 'Não soma horas'}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '0.3rem' }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    aria-label={`Editar ${shift.name}`}
                    onClick={() => startEdit(shift)}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    aria-label={`Excluir ${shift.name}`}
                    onClick={() => {
                      if (window.confirm(`Excluir o turno "${shift.name}"?`)) {
                        onDeleteShift(shift.id);
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </ModalDialog>
  );
}
