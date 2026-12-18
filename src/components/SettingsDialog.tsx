import { useRef, useState } from 'react';
import { Download, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import type {
  AppData,
  AppSettings,
  Department,
  Holiday,
  ScaleModelConfig,
  SchedulePattern,
  ViewMode,
} from '../types/schedule';
import { createId } from '../utils/storage';
import { formatDateBR, formatMinutes } from '../utils/time';
import { ModalDialog } from './ModalDialog';

interface SettingsDialogProps {
  open: boolean;
  data: AppData;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onSaveDepartment: (dept: Department) => void;
  onDeleteDepartment: (id: string) => void;
  onAddHoliday: (holiday: Holiday) => void;
  onRemoveHoliday: (date: string) => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
  onResetDemo: () => void;
  onClearAllSchedules: () => void;
}

type SettingsTab = 'general' | 'scales' | 'departments' | 'holidays' | 'backup';

const DEPT_COLORS = ['#9b1c2c', '#4a76a6', '#c47582', '#c07645', '#8d5377', '#4a856b', '#74545a'];

export function SettingsDialog({
  open,
  data,
  onClose,
  onUpdateSettings,
  onSaveDepartment,
  onDeleteDepartment,
  onAddHoliday,
  onRemoveHoliday,
  onExportBackup,
  onImportBackup,
  onResetDemo,
  onClearAllSchedules,
}: SettingsDialogProps) {
  const [tab, setTab] = useState<SettingsTab>('general');
  const [deptName, setDeptName] = useState('');
  const [deptCoverage, setDeptCoverage] = useState(1);
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleAddDept = (e: React.FormEvent) => {
    e.preventDefault();
    if (!deptName.trim()) return;
    onSaveDepartment({
      id: createId('dept'),
      name: deptName.trim(),
      color: DEPT_COLORS[data.departments.length % DEPT_COLORS.length],
      minDailyCoverage: Math.max(0, Number(deptCoverage) || 0),
    });
    setDeptName('');
    setDeptCoverage(1);
  };

  const handleAddHoliday = (e: React.FormEvent) => {
    e.preventDefault();
    if (!holidayDate || !holidayName.trim()) return;
    onAddHoliday({ date: holidayDate, name: holidayName.trim() });
    setHolidayDate('');
    setHolidayName('');
  };

  const sortedHolidays = [...data.holidays].sort((a, b) => a.date.localeCompare(b.date));

  return (
    <ModalDialog
      open={open}
      wide
      title="Configurações"
      onClose={onClose}
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Pronto
        </button>
      }
    >
      <div className="segmented" role="group" aria-label="Seções de configuração" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
        <button type="button" aria-pressed={tab === 'general'} onClick={() => setTab('general')}>
          Geral e Regras
        </button>
        <button type="button" aria-pressed={tab === 'scales'} onClick={() => setTab('scales')}>
          Escalas (Transição)
        </button>
        <button type="button" aria-pressed={tab === 'departments'} onClick={() => setTab('departments')}>
          Setores ({data.departments.length})
        </button>
        <button type="button" aria-pressed={tab === 'holidays'} onClick={() => setTab('holidays')}>
          Feriados ({data.holidays.length})
        </button>
        <button type="button" aria-pressed={tab === 'backup'} onClick={() => setTab('backup')}>
          Backup
        </button>
      </div>

      {tab === 'general' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="s-company">Título / Empresa</label>
              <input
                id="s-company"
                className="input"
                type="text"
                value={data.settings.companyName}
                onChange={(e) => onUpdateSettings({ companyName: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="s-unit">Subtítulo / Unidade</label>
              <input
                id="s-unit"
                className="input"
                type="text"
                placeholder="Opcional"
                value={data.settings.unitName}
                onChange={(e) => onUpdateSettings({ unitName: e.target.value })}
              />
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="s-hours-wk">Funcionamento Seg–Sáb</label>
              <input
                id="s-hours-wk"
                className="input"
                type="text"
                placeholder="06:00 – 19:30"
                value={data.settings.businessHoursWeekday}
                onChange={(e) => onUpdateSettings({ businessHoursWeekday: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="s-hours-sun">Funcionamento Domingos</label>
              <input
                id="s-hours-sun"
                className="input"
                type="text"
                placeholder="06:00 – 12:00"
                value={data.settings.businessHoursSunday}
                onChange={(e) => onUpdateSettings({ businessHoursSunday: e.target.value })}
              />
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="s-minm">Mín. Manhã (Seg–Sáb)</label>
              <input
                id="s-minm"
                className="input"
                type="number"
                min={1}
                max={100}
                value={data.settings.minMorningStaff}
                onChange={(e) => onUpdateSettings({ minMorningStaff: Math.max(1, Number(e.target.value) || 1) })}
              />
            </div>
            <div className="field">
              <label htmlFor="s-mint">Mín. Tarde (Seg–Sáb)</label>
              <input
                id="s-mint"
                className="input"
                type="number"
                min={1}
                max={100}
                value={data.settings.minAfternoonStaff}
                onChange={(e) => onUpdateSettings({ minAfternoonStaff: Math.max(1, Number(e.target.value) || 1) })}
              />
            </div>
            <div className="field">
              <label htmlFor="s-minsun">Mín. Domingos</label>
              <input
                id="s-minsun"
                className="input"
                type="number"
                min={1}
                max={100}
                value={data.settings.minSundayStaff}
                onChange={(e) => onUpdateSettings({ minSundayStaff: Math.max(1, Number(e.target.value) || 1) })}
              />
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="s-mshift">Turno da Manhã</label>
              <select
                id="s-mshift"
                className="select"
                value={data.settings.morningShiftId}
                onChange={(e) => onUpdateSettings({ morningShiftId: e.target.value })}
              >
                <option value="">Nenhum</option>
                {data.shiftTypes
                  .filter((s) => s.countsAsWork)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="s-tshift">Turno da Tarde</label>
              <select
                id="s-tshift"
                className="select"
                value={data.settings.afternoonShiftId}
                onChange={(e) => onUpdateSettings({ afternoonShiftId: e.target.value })}
              >
                <option value="">Nenhum</option>
                {data.shiftTypes
                  .filter((s) => s.countsAsWork)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="s-sunshift">Turno de Domingo</label>
              <select
                id="s-sunshift"
                className="select"
                value={data.settings.sundayShiftId}
                onChange={(e) => onUpdateSettings({ sundayShiftId: e.target.value })}
              >
                <option value="">Turno individual</option>
                {data.shiftTypes
                  .filter((s) => s.countsAsWork)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="s-view">Período padrão</label>
              <select
                id="s-view"
                className="select"
                value={data.settings.defaultView}
                onChange={(e) => onUpdateSettings({ defaultView: e.target.value as ViewMode })}
              >
                <option value="week">Semana (7 dias)</option>
                <option value="biweek">Quinzena (14 dias)</option>
                <option value="month">Mês completo</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="s-start">Início da semana</label>
              <select
                id="s-start"
                className="select"
                value={data.settings.weekStartsOn}
                onChange={(e) => onUpdateSettings({ weekStartsOn: Number(e.target.value) as 0 | 1 })}
              >
                <option value={1}>Segunda-feira</option>
                <option value={0}>Domingo</option>
              </select>
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="s-sunoff">Domingos de folga/mês (mín.)</label>
              <input
                id="s-sunoff"
                className="input"
                type="number"
                min={0}
                max={5}
                value={data.settings.minSundaysOffPerMonth}
                onChange={(e) =>
                  onUpdateSettings({ minSundaysOffPerMonth: Math.max(0, Number(e.target.value) || 0) })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="s-rest">Descanso mínimo (h)</label>
              <input
                id="s-rest"
                className="input"
                type="number"
                min={0}
                max={48}
                value={data.settings.minRestHours}
                onChange={(e) => onUpdateSettings({ minRestHours: Math.max(0, Number(e.target.value) || 0) })}
              />
              <span className="field-hint">Interjornada (CLT: 11h)</span>
            </div>
            <div className="field">
              <label htmlFor="s-consec">Máx. dias seguidos</label>
              <input
                id="s-consec"
                className="input"
                type="number"
                min={0}
                max={31}
                value={data.settings.maxConsecutiveDays}
                onChange={(e) => onUpdateSettings({ maxConsecutiveDays: Math.max(0, Number(e.target.value) || 0) })}
              />
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={data.settings.autoBlockOnLimit}
                onChange={(e) => onUpdateSettings({ autoBlockOnLimit: e.target.checked })}
              />
              Bloqueio automático ao exceder carga horária limite do funcionário
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={data.settings.noConsecutiveSundays}
                onChange={(e) => onUpdateSettings({ noConsecutiveSundays: e.target.checked })}
              />
              Proibir 2 domingos seguidos trabalhados
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={data.settings.showShiftHoursInCell}
                onChange={(e) => onUpdateSettings({ showShiftHoursInCell: e.target.checked })}
              />
              Mostrar horas dentro de cada célula
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={data.settings.showWeekendsHighlight}
                onChange={(e) => onUpdateSettings({ showWeekendsHighlight: e.target.checked })}
              />
              Destacar sábado e domingo
            </label>
          </div>
        </div>
      ) : null}

      {tab === 'scales' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <p style={{ margin: 0, fontSize: '0.83rem', color: 'var(--text-muted)' }}>
            Ajuste livremente a carga horária semanal e mensal de cada modelo (6x1, 5x2, 4x3, 12x36) para acompanhar períodos transitórios de jornada.
          </p>
          {(['6x1', '5x2', '4x3', '12x36'] as Array<Exclude<SchedulePattern, 'custom'>>).map((key) => {
            const model: ScaleModelConfig = data.settings.scaleModels[key];
            const dailyMins =
              model.workDaysPerWeek > 0 ? Math.round((model.weeklyHours / model.workDaysPerWeek) * 60) : 0;
            const updateModel = (patch: Partial<ScaleModelConfig>) => {
              onUpdateSettings({
                scaleModels: {
                  ...data.settings.scaleModels,
                  [key]: { ...model, ...patch },
                },
              });
            };
            return (
              <div key={key} className="list-row" style={{ flexWrap: 'wrap', gap: '0.65rem' }}>
                <div style={{ minInlineSize: '155px', flex: 1 }}>
                  <strong style={{ fontSize: '0.88rem' }}>{model.label}</strong>
                  <div className="tabular" style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                    Média diária: {formatMinutes(dailyMins)}/dia
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.78rem' }}>
                    Semanal:
                    <input
                      type="number"
                      className="input tabular"
                      min={1}
                      max={80}
                      step={0.5}
                      value={model.weeklyHours}
                      onChange={(e) => {
                        const wk = Math.max(0, Number(e.target.value) || 0);
                        updateModel({ weeklyHours: wk, monthlyHours: Math.round(wk * 5) });
                      }}
                      style={{ inlineSize: '68px', padding: '0.26rem 0.45rem', textAlign: 'end' }}
                    />
                    h
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.78rem' }}>
                    Mensal:
                    <input
                      type="number"
                      className="input tabular"
                      min={1}
                      max={320}
                      step={1}
                      value={model.monthlyHours}
                      onChange={(e) => updateModel({ monthlyHours: Math.max(0, Number(e.target.value) || 0) })}
                      style={{ inlineSize: '74px', padding: '0.26rem 0.45rem', textAlign: 'end' }}
                    />
                    h
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {tab === 'departments' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <form onSubmit={handleAddDept} style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
            <input
              type="text"
              className="input"
              placeholder="Nome do setor..."
              required
              value={deptName}
              onChange={(e) => setDeptName(e.target.value)}
              style={{ flex: '2 1 180px' }}
            />
            <input
              type="number"
              className="input"
              aria-label="Cobertura mínima diária"
              title="Mínimo de pessoas por dia"
              min={0}
              max={100}
              value={deptCoverage}
              onChange={(e) => setDeptCoverage(Number(e.target.value))}
              style={{ inlineSize: '90px' }}
            />
            <button type="submit" className="btn btn-primary btn-sm">
              <Plus size={14} /> Adicionar
            </button>
          </form>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
            {data.departments.map((dept) => (
              <div key={dept.id} className="list-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                  <span className="shift-dot" style={{ background: dept.color, inlineSize: '0.7rem', blockSize: '0.7rem' }} />
                  <input
                    type="text"
                    className="input"
                    aria-label="Nome do setor"
                    value={dept.name}
                    onChange={(e) => onSaveDepartment({ ...dept, name: e.target.value })}
                    style={{ padding: '0.28rem 0.5rem', inlineSize: '180px' }}
                  />
                  <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Mín./dia:</span>
                  <input
                    type="number"
                    className="input"
                    aria-label={`Cobertura mínima de ${dept.name}`}
                    min={0}
                    max={100}
                    value={dept.minDailyCoverage}
                    onChange={(e) =>
                      onSaveDepartment({ ...dept, minDailyCoverage: Math.max(0, Number(e.target.value) || 0) })
                    }
                    style={{ padding: '0.28rem 0.45rem', inlineSize: '64px' }}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  aria-label={`Excluir setor ${dept.name}`}
                  onClick={() => onDeleteDepartment(dept.id)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === 'holidays' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <form onSubmit={handleAddHoliday} style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
            <input
              type="date"
              className="input"
              aria-label="Data do feriado"
              required
              value={holidayDate}
              onChange={(e) => setHolidayDate(e.target.value)}
              style={{ flex: '1 1 130px' }}
            />
            <input
              type="text"
              className="input"
              aria-label="Nome do feriado"
              placeholder="Nome do feriado..."
              required
              value={holidayName}
              onChange={(e) => setHolidayName(e.target.value)}
              style={{ flex: '2 1 170px' }}
            />
            <button type="submit" className="btn btn-primary btn-sm">
              <Plus size={14} /> Adicionar
            </button>
          </form>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', maxBlockSize: '260px', overflowY: 'auto' }}>
            {sortedHolidays.map((h) => (
              <div key={h.date} className="list-row" style={{ padding: '0.45rem 0.7rem' }}>
                <span style={{ fontSize: '0.84rem' }}>
                  <strong className="tabular">{formatDateBR(h.date)}</strong> — {h.name}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  aria-label={`Remover ${h.name}`}
                  onClick={() => onRemoveHoliday(h.date)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === 'backup' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-muted)' }}>
            Tudo é salvo automaticamente neste navegador. Você pode exportar um backup completo em arquivo JSON ou restaurá-lo em outro computador.
          </p>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={onExportBackup}>
              <Download size={14} /> Baixar Backup (.json)
            </button>
            <button type="button" className="btn" onClick={() => fileInputRef.current?.click()}>
              <Upload size={14} /> Importar Backup (.json)
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportBackup(file);
                e.target.value = '';
              }}
            />
          </div>
          <div
            style={{
              paddingBlockStart: '0.8rem',
              borderBlockStart: '1px solid var(--border)',
              display: 'flex',
              gap: '0.5rem',
              flexWrap: 'wrap',
            }}
          >
            <button type="button" className="btn btn-sm" onClick={onResetDemo}>
              <RotateCcw size={14} /> Restaurar exemplo
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={onClearAllSchedules}>
              <Trash2 size={14} /> Apagar todas as marcações
            </button>
          </div>
        </div>
      ) : null}
    </ModalDialog>
  );
}
