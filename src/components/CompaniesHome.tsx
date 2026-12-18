import { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CalendarDays,
  Clock,
  Copy,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type { CompanyWorkspace } from '../types/schedule';
import { COMPANY_ACCENT_COLORS, type CreateCompanyOptions } from '../utils/storage';
import { ModalDialog } from './ModalDialog';
import bowSvg from '../assets/bow.svg';
import flourishDividerSvg from '../assets/flourish-divider.svg';

interface CompaniesHomeProps {
  companies: CompanyWorkspace[];
  onSelectCompany: (companyId: string) => void;
  onCreateCompany: (options: CreateCompanyOptions, openAfterCreate: boolean) => void;
  onUpdateCompanyMeta: (
    companyId: string,
    patch: {
      name: string;
      subtitle: string;
      businessHoursWeekday: string;
      businessHoursSunday: string;
      accentColor: string;
    }
  ) => void;
  onDuplicateCompany: (companyId: string) => void;
  onDeleteCompany: (companyId: string) => void;
  onImportCompanyBackup: (file: File) => void;
}

function getCompanyInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'EP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatUpdatedAt(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
  } catch {
    return '';
  }
}

export function CompaniesHome({
  companies,
  onSelectCompany,
  onCreateCompany,
  onUpdateCompanyMeta,
  onDuplicateCompany,
  onDeleteCompany,
  onImportCompanyBackup,
}: CompaniesHomeProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingCompany, setEditingCompany] = useState<CompanyWorkspace | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CompanyWorkspace | null>(null);

  // Form fields
  const [name, setName] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [weekdayHours, setWeekdayHours] = useState('06:00 – 19:30');
  const [sundayHours, setSundayHours] = useState('06:00 – 12:00');
  const [accentColor, setAccentColor] = useState(COMPANY_ACCENT_COLORS[0]);
  const [startMode, setStartMode] = useState<'blank' | 'demo' | 'duplicate'>('blank');
  const [duplicateSourceId, setDuplicateSourceId] = useState('');
  const [openAfterCreate, setOpenAfterCreate] = useState(true);

  const importInputRef = useRef<HTMLInputElement | null>(null);

  const totalEmployees = useMemo(
    () => companies.reduce((sum, c) => sum + c.data.employees.filter((e) => e.active).length, 0),
    [companies]
  );

  const filteredCompanies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return companies;
    return companies.filter((c) => {
      const cName = (c.data.settings.companyName || '').toLowerCase();
      const cSub = (c.data.settings.unitName || '').toLowerCase();
      return cName.includes(q) || cSub.includes(q);
    });
  }, [companies, searchQuery]);

  const openCreateModal = () => {
    setEditingCompany(null);
    setName('');
    setSubtitle('');
    setWeekdayHours('06:00 – 19:30');
    setSundayHours('06:00 – 12:00');
    setAccentColor(COMPANY_ACCENT_COLORS[companies.length % COMPANY_ACCENT_COLORS.length]);
    setStartMode('blank');
    setDuplicateSourceId(companies[0]?.id ?? '');
    setOpenAfterCreate(true);
    setFormOpen(true);
  };

  const openEditModal = (company: CompanyWorkspace) => {
    setEditingCompany(company);
    setName(company.data.settings.companyName || '');
    setSubtitle(company.data.settings.unitName || '');
    setWeekdayHours(company.data.settings.businessHoursWeekday || '06:00 – 19:30');
    setSundayHours(company.data.settings.businessHoursSunday || '06:00 – 12:00');
    setAccentColor(company.accentColor || COMPANY_ACCENT_COLORS[0]);
    setFormOpen(true);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) return;

    if (editingCompany) {
      onUpdateCompanyMeta(editingCompany.id, {
        name: trimmedName,
        subtitle: subtitle.trim(),
        businessHoursWeekday: weekdayHours.trim() || '06:00 – 19:30',
        businessHoursSunday: sundayHours.trim() || '06:00 – 12:00',
        accentColor,
      });
    } else {
      const sourceCompany =
        startMode === 'duplicate' ? companies.find((c) => c.id === duplicateSourceId) : undefined;
      onCreateCompany(
        {
          name: trimmedName,
          subtitle: subtitle.trim(),
          businessHoursWeekday: weekdayHours.trim() || '06:00 – 19:30',
          businessHoursSunday: sundayHours.trim() || '06:00 – 12:00',
          accentColor,
          mode: startMode,
          sourceData: sourceCompany?.data,
        },
        openAfterCreate
      );
    }

    setFormOpen(false);
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    onDeleteCompany(deleteTarget.id);
    setDeleteTarget(null);
  };

  return (
    <section className="home-view" aria-label="Empresas cadastradas">
      {/* Soft Aesthetic Hero Banner */}
      <div className="home-hero">
        <div className="home-hero-copy">
          <div className="home-hero-eyebrow">
            <img src={bowSvg} alt="" aria-hidden="true" className="ornament-bow" />
            <span>Painel de Empresas</span>
          </div>
          <h1 className="home-hero-title">
            <span className="wavy-underline">Suas Empresas &amp; Escalas</span>
          </h1>
          <p className="home-hero-desc">
            Escolha uma empresa abaixo para organizar turnos, vínculos, cargas horárias e calendários em PDF — cada
            empresa mantém sua própria equipe e histórico separados.
          </p>
          <div className="home-hero-actions">
            <button type="button" className="btn btn-primary" onClick={openCreateModal}>
              <Plus size={15} /> Nova Empresa
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => importInputRef.current?.click()}
            >
              <Upload size={14} /> Importar backup (.json)
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportCompanyBackup(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        <div className="home-hero-stats">
          <div className="wavy-frame-badge home-stat-badge">
            <span className="home-stat-num tabular">{companies.length}</span>
            <span className="home-stat-label">
              {companies.length === 1 ? 'empresa ativa' : 'empresas ativas'}
            </span>
          </div>
          <div className="home-stat-sub tabular">
            <Users size={14} aria-hidden="true" />
            <span>
              {totalEmployees} {totalEmployees === 1 ? 'funcionário no total' : 'funcionários no total'}
            </span>
          </div>
        </div>
      </div>

      {/* Search & Quick Filter Bar */}
      {companies.length > 1 ? (
        <div className="home-toolbar">
          <div className="home-search-wrap">
            <Search size={15} className="home-search-icon" aria-hidden="true" />
            <input
              type="search"
              className="input home-search-input"
              placeholder="Buscar empresa por nome ou unidade..."
              aria-label="Buscar empresa"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <span className="home-toolbar-count tabular">
            Exibindo {filteredCompanies.length} de {companies.length} empresas
          </span>
        </div>
      ) : null}

      {/* Companies Grid or Empty State */}
      {companies.length === 0 ? (
        <div className="card home-empty-card">
          <div className="card-cabana-band" aria-hidden="true" />
          <div className="home-empty-body">
            <img src={bowSvg} alt="" aria-hidden="true" className="home-empty-bow" />
            <h2>Nenhuma empresa cadastrada ainda</h2>
            <p>
              Crie sua primeira empresa para começar a cadastrar funcionários, definir turnos fixos e gerar escalas
              automáticas.
            </p>
            <img src={flourishDividerSvg} alt="" aria-hidden="true" className="home-empty-flourish" />
            <button type="button" className="btn btn-primary" onClick={openCreateModal}>
              <Plus size={15} /> Criar primeira empresa
            </button>
          </div>
        </div>
      ) : filteredCompanies.length === 0 ? (
        <div className="card home-empty-card">
          <div className="home-empty-body">
            <h2>Nenhuma empresa encontrada</h2>
            <p>Nenhuma empresa corresponde a &ldquo;{searchQuery}&rdquo;.</p>
            <button type="button" className="btn" onClick={() => setSearchQuery('')}>
              Limpar busca
            </button>
          </div>
        </div>
      ) : (
        <div className="companies-grid">
          {filteredCompanies.map((company, idx) => {
            const activeCount = company.data.employees.filter((e) => e.active).length;
            const workShiftCount = company.data.shiftTypes.filter((s) => s.countsAsWork).length;
            const assignmentCount = Object.keys(company.data.assignments).length;
            const companyName = company.data.settings.companyName || 'Empresa sem nome';
            const companySub =
              company.data.settings.unitName ||
              `Seg–Sáb ${company.data.settings.businessHoursWeekday || '06:00 – 19:30'}`;
            const updatedLabel = formatUpdatedAt(company.updatedAt);

            return (
              <article
                key={company.id}
                className="company-card"
                style={
                  {
                    '--company-accent': company.accentColor,
                    '--stagger-i': idx,
                  } as React.CSSProperties
                }
              >
                <div className="company-card-band" aria-hidden="true" />

                <div
                  className="company-card-body"
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectCompany(company.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectCompany(company.id);
                    }
                  }}
                >
                  <div className="company-card-head">
                    <span
                      className="company-monogram"
                      style={{ background: company.accentColor }}
                      aria-hidden="true"
                    >
                      {getCompanyInitials(companyName)}
                    </span>

                    <div className="company-card-titles">
                      <h2 className="company-card-name">{companyName}</h2>
                      <span className="company-card-sub">{companySub}</span>
                    </div>
                  </div>

                  <div className="company-metrics">
                    <span className="company-metric-pill tabular">
                      <Users size={13} aria-hidden="true" />
                      {activeCount} {activeCount === 1 ? 'funcionário' : 'funcionários'}
                    </span>
                    <span className="company-metric-pill tabular">
                      <Clock size={13} aria-hidden="true" />
                      {workShiftCount} {workShiftCount === 1 ? 'turno' : 'turnos'}
                    </span>
                    <span className="company-metric-pill tabular">
                      <CalendarDays size={13} aria-hidden="true" />
                      {assignmentCount} {assignmentCount === 1 ? 'marcação' : 'marcações'}
                    </span>
                  </div>
                </div>

                <div className="company-card-footer">
                  <div className="company-card-tools">
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      title="Editar nome, unidade e cor"
                      aria-label={`Editar ${companyName}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditModal(company);
                      }}
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      title="Duplicar empresa (copia turnos e equipe)"
                      aria-label={`Duplicar ${companyName}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDuplicateCompany(company.id);
                      }}
                    >
                      <Copy size={14} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon company-delete-btn"
                      title="Excluir empresa"
                      aria-label={`Excluir ${companyName}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteTarget(company);
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                    {updatedLabel ? (
                      <span className="company-updated-tag" title="Última atualização">
                        {updatedLabel}
                      </span>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onSelectCompany(company.id)}
                  >
                    Abrir escala <ArrowRight size={14} />
                  </button>
                </div>
              </article>
            );
          })}

          {/* Dashed Quick-Add Card */}
          <button
            type="button"
            className="company-card-add"
            style={{ '--stagger-i': filteredCompanies.length } as React.CSSProperties}
            onClick={openCreateModal}
          >
            <span className="company-card-add-icon" aria-hidden="true">
              <Plus size={22} />
            </span>
            <span className="company-card-add-title">Adicionar nova empresa</span>
            <span className="company-card-add-sub">
              Crie uma unidade independente com sua própria equipe e escala
            </span>
          </button>
        </div>
      )}

      {/* Create / Edit Company Modal */}
      <ModalDialog
        open={formOpen}
        title={editingCompany ? 'Editar Empresa' : 'Nova Empresa'}
        onClose={() => setFormOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setFormOpen(false)}>
              Cancelar
            </button>
            <button
              type="submit"
              form="company-form"
              className="btn btn-primary"
              disabled={!name.trim()}
            >
              <Building2 size={14} />
              {editingCompany ? 'Salvar alterações' : 'Criar empresa'}
            </button>
          </>
        }
      >
        <form
          id="company-form"
          onSubmit={handleFormSubmit}
          style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}
        >
          <div className="field">
            <label htmlFor="comp-name">Nome da empresa *</label>
            <input
              id="comp-name"
              className="input"
              required
              autoFocus
              placeholder="Ex.: Padaria Bela Vista, Confeitaria Centro..."
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="comp-sub">Unidade / descrição (opcional)</label>
            <input
              id="comp-sub"
              className="input"
              placeholder="Ex.: Matriz · Seg–Sáb 06:00 – 19:30"
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
            />
            <span className="field-hint">
              Se deixar vazio, preenchemos automaticamente com o horário de funcionamento abaixo.
            </span>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="comp-wd-hours">Horário Seg–Sáb</label>
              <input
                id="comp-wd-hours"
                className="input"
                placeholder="06:00 – 19:30"
                value={weekdayHours}
                onChange={(e) => setWeekdayHours(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="comp-sun-hours">Horário Domingos</label>
              <input
                id="comp-sun-hours"
                className="input"
                placeholder="06:00 – 12:00"
                value={sundayHours}
                onChange={(e) => setSundayHours(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label>Cor do cartão</label>
            <div className="color-swatches" role="group" aria-label="Cor de destaque da empresa">
              {COMPANY_ACCENT_COLORS.map((col) => (
                <button
                  key={col}
                  type="button"
                  className="swatch-btn"
                  style={{ background: col }}
                  aria-label={`Selecionar cor ${col}`}
                  aria-pressed={accentColor === col}
                  onClick={() => setAccentColor(col)}
                />
              ))}
            </div>
          </div>

          {!editingCompany ? (
            <>
              <div className="field">
                <label>Como deseja começar?</label>
                <div className="company-mode-list">
                  <label className="company-mode-option">
                    <input
                      type="radio"
                      name="startMode"
                      checked={startMode === 'blank'}
                      onChange={() => setStartMode('blank')}
                    />
                    <span>
                      <strong>Começar do zero</strong>
                      <span className="field-hint">Turnos padrão (Manhã, Tarde, Domingo, Folga) prontos, sem funcionários</span>
                    </span>
                  </label>

                  <label className="company-mode-option">
                    <input
                      type="radio"
                      name="startMode"
                      checked={startMode === 'demo'}
                      onChange={() => setStartMode('demo')}
                    />
                    <span>
                      <strong>Modelo de exemplo</strong>
                      <span className="field-hint">Começa com 6 funcionários de exemplo para testar rapidamente</span>
                    </span>
                  </label>

                  {companies.length > 0 ? (
                    <label className="company-mode-option">
                      <input
                        type="radio"
                        name="startMode"
                        checked={startMode === 'duplicate'}
                        onChange={() => {
                          setStartMode('duplicate');
                          if (!duplicateSourceId && companies[0]) setDuplicateSourceId(companies[0].id);
                        }}
                      />
                      <span>
                        <strong>Copiar estrutura de outra empresa</strong>
                        <span className="field-hint">Copia turnos, setores, funcionários e regras (com calendário limpo)</span>
                      </span>
                    </label>
                  ) : null}
                </div>
              </div>

              {startMode === 'duplicate' && companies.length > 0 ? (
                <div className="field">
                  <label htmlFor="comp-dup-source">Empresa de origem</label>
                  <select
                    id="comp-dup-source"
                    className="select"
                    value={duplicateSourceId}
                    onChange={(e) => setDuplicateSourceId(e.target.value)}
                  >
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.data.settings.companyName || 'Empresa sem nome'} ({c.data.employees.filter((e) => e.active).length} func.)
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={openAfterCreate}
                  onChange={(e) => setOpenAfterCreate(e.target.checked)}
                />
                Entrar na escala desta empresa assim que criar
              </label>
            </>
          ) : null}
        </form>
      </ModalDialog>

      {/* Safe Delete Confirmation Modal */}
      <ModalDialog
        open={deleteTarget !== null}
        title="Excluir Empresa"
        onClose={() => setDeleteTarget(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setDeleteTarget(null)}>
              Cancelar
            </button>
            <button type="button" className="btn btn-danger" onClick={handleConfirmDelete}>
              <Trash2 size={14} /> Excluir definitivamente
            </button>
          </>
        }
      >
        {deleteTarget ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
            <p style={{ margin: 0, fontSize: '0.88rem', lineHeight: 1.5 }}>
              Tem certeza que deseja excluir{' '}
              <strong>{deleteTarget.data.settings.companyName || 'esta empresa'}</strong>?
            </p>
            <div className="alert-row danger" style={{ fontSize: '0.82rem' }}>
              Esta ação apaga permanentemente os{' '}
              <strong>{deleteTarget.data.employees.filter((e) => e.active).length} funcionário(s)</strong>, turnos e{' '}
              <strong>{Object.keys(deleteTarget.data.assignments).length} marcação(ões)</strong> salvos nesta empresa.
              As demais empresas não serão afetadas.
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </section>
  );
}
