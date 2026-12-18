import { Eye, EyeOff, FileText } from 'lucide-react';
import type { Employee, ShiftType } from '../types/schedule';
import { formatMonthName } from '../utils/time';
import { ModalDialog } from './ModalDialog';

interface PdfExportDialogProps {
  open: boolean;
  employees: Employee[];
  shiftTypes: ShiftType[];
  anchorDate: Date;
  hiddenEmployeeIds: string[];
  includeSummaryPage: boolean;
  onChangeHiddenIds: (ids: string[]) => void;
  onChangeIncludeSummary: (include: boolean) => void;
  onClose: () => void;
  onConfirmExport: (visibleEmployees: Employee[], includeSummaryPage: boolean) => void;
}

export function PdfExportDialog({
  open,
  employees,
  shiftTypes,
  anchorDate,
  hiddenEmployeeIds,
  includeSummaryPage,
  onChangeHiddenIds,
  onChangeIncludeSummary,
  onClose,
  onConfirmExport,
}: PdfExportDialogProps) {
  const shiftMap = new Map(shiftTypes.map((s) => [s.id, s]));
  const hiddenSet = new Set(hiddenEmployeeIds);
  const visibleEmployees = employees.filter((e) => !hiddenSet.has(e.id));
  const hiddenCount = employees.length - visibleEmployees.length;
  const monthLabel = formatMonthName(anchorDate);

  const toggleEmployee = (empId: string) => {
    if (hiddenSet.has(empId)) {
      onChangeHiddenIds(hiddenEmployeeIds.filter((id) => id !== empId));
    } else {
      onChangeHiddenIds([...hiddenEmployeeIds, empId]);
    }
  };

  const showAll = () => onChangeHiddenIds([]);
  const hideAll = () => onChangeHiddenIds(employees.map((e) => e.id));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (visibleEmployees.length === 0) return;
    onConfirmExport(visibleEmployees, includeSummaryPage);
    onClose();
  };

  return (
    <ModalDialog
      open={open}
      title={`Gerar PDF Calendário — ${monthLabel}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            form="pdf-export-form"
            className="btn btn-primary"
            disabled={visibleEmployees.length === 0}
          >
            <FileText size={14} /> Baixar PDF ({visibleEmployees.length}{' '}
            {visibleEmployees.length === 1 ? 'funcionário' : 'funcionários'})
          </button>
        </>
      }
    >
      <form
        id="pdf-export-form"
        onSubmit={handleSubmit}
        style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}
      >
        <p style={{ margin: 0, fontSize: '0.83rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
          Escolha quais funcionários devem aparecer no calendário de parede em PDF. Ocultar alguém aqui{' '}
          <strong>não altera nada</strong> na escala nem nas horas dos outros funcionários.
        </p>

        {/* Selection header + quick actions */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
            <span className="pill pill-accent tabular">
              {visibleEmployees.length} de {employees.length} no PDF
            </span>
            {hiddenCount > 0 ? (
              <span className="pill pill-neutral tabular">
                {hiddenCount} oculto{hiddenCount === 1 ? '' : 's'}
              </span>
            ) : null}
          </div>

          <div style={{ display: 'inline-flex', gap: '0.35rem' }}>
            <button
              type="button"
              className="btn btn-sm"
              style={{ padding: '0.25rem 0.6rem', fontSize: '0.76rem' }}
              onClick={showAll}
              disabled={hiddenCount === 0}
            >
              Mostrar todos
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ padding: '0.25rem 0.6rem', fontSize: '0.76rem' }}
              onClick={hideAll}
              disabled={visibleEmployees.length === 0}
            >
              Ocultar todos
            </button>
          </div>
        </div>

        {/* Employee visibility list */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '0.38rem',
            maxBlockSize: '260px',
            overflowY: 'auto',
            padding: '0.5rem',
            borderRadius: 'var(--radius-md)',
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
          }}
        >
          {employees.map((emp) => {
            const isVisible = !hiddenSet.has(emp.id);
            const prefShift = shiftMap.get(emp.preferredShiftId);

            return (
              <label
                key={emp.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.6rem',
                  padding: '0.48rem 0.65rem',
                  borderRadius: 'var(--radius-sm)',
                  background: isVisible ? 'var(--glass-strong)' : 'transparent',
                  border: `1px solid ${isVisible ? 'var(--border)' : 'transparent'}`,
                  opacity: isVisible ? 1 : 0.62,
                  cursor: 'pointer',
                  transition: 'opacity 140ms ease, background 140ms ease',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', minInlineSize: 0 }}>
                  <input
                    type="checkbox"
                    checked={isVisible}
                    onChange={() => toggleEmployee(emp.id)}
                    style={{ inlineSize: '15px', blockSize: '15px', accentColor: 'var(--accent)', cursor: 'pointer' }}
                  />
                  <span className="shift-dot" style={{ background: emp.color }} />
                  <span
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      minInlineSize: 0,
                    }}
                  >
                    <strong
                      style={{
                        fontSize: '0.84rem',
                        textDecoration: isVisible ? 'none' : 'line-through',
                      }}
                    >
                      {emp.name}
                    </strong>
                    <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                      {prefShift
                        ? `${prefShift.name} (${prefShift.startTime}–${prefShift.endTime})`
                        : emp.role || 'Funcionário'}
                    </span>
                  </span>
                </span>

                <span
                  className={`pill ${isVisible ? 'pill-accent' : 'pill-neutral'}`}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', flexShrink: 0 }}
                >
                  {isVisible ? (
                    <>
                      <Eye size={11} /> Visível
                    </>
                  ) : (
                    <>
                      <EyeOff size={11} /> Oculto no PDF
                    </>
                  )}
                </span>
              </label>
            );
          })}
        </div>

        {/* Optional summary page toggle */}
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={includeSummaryPage}
            onChange={(e) => onChangeIncludeSummary(e.target.checked)}
          />
          Incluir Página 2 com o Resumo de Carga Horária da equipe
        </label>
      </form>
    </ModalDialog>
  );
}
