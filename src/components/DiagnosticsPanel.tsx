import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  Clock,
  Gauge,
  Link2,
  Settings2,
  Store,
  Sun,
  X,
} from 'lucide-react';
import type { DiagnosticCategory, ScheduleDiagnostic } from '../types/schedule';

interface DiagnosticsPanelProps {
  title: string;
  items: ScheduleDiagnostic[];
  onDismiss?: () => void;
  variant?: 'banner' | 'embedded';
}

interface CategoryMeta {
  id: DiagnosticCategory;
  label: string;
  shortLabel: string;
  description: string;
  accent: string;
  Icon: typeof AlertTriangle;
}

const CATEGORY_ORDER: DiagnosticCategory[] = [
  'coverage',
  'sunday',
  'links',
  'rest_streak',
  'workload',
  'config',
];

const CATEGORY_META: Record<DiagnosticCategory, CategoryMeta> = {
  coverage: {
    id: 'coverage',
    label: 'Cobertura da Padaria (Manhã / Tarde)',
    shortLabel: 'Cobertura',
    description: 'Dias de Seg–Sáb com turno zerado ou abaixo do mínimo configurado.',
    accent: '#9b1c2c',
    Icon: Store,
  },
  sunday: {
    id: 'sunday',
    label: 'Domingos',
    shortLabel: 'Domingos',
    description: 'Quantidade de pessoas aos domingos, folgas mínimas e domingos seguidos.',
    accent: '#b06426',
    Icon: Sun,
  },
  links: {
    id: 'links',
    label: 'Vínculos / Acompanhantes',
    shortLabel: 'Vínculos',
    description: 'Funcionária linkada sem acompanhante obrigatória (ex.: atendente sem caixa).',
    accent: '#8d4c70',
    Icon: Link2,
  },
  rest_streak: {
    id: 'rest_streak',
    label: 'Descanso e Dias Seguidos',
    shortLabel: 'Descanso / Sequência',
    description: 'Intervalo mínimo entre turnos (interjornada) e limite de dias seguidos trabalhados.',
    accent: '#b85346',
    Icon: Clock,
  },
  workload: {
    id: 'workload',
    label: 'Carga Horária',
    shortLabel: 'Carga Horária',
    description: 'Diferença entre horas escaladas e a meta semanal/mensal definida.',
    accent: '#4a76a6',
    Icon: Gauge,
  },
  config: {
    id: 'config',
    label: 'Configuração Geral',
    shortLabel: 'Configuração',
    description: 'Cadastros obrigatórios ausentes para montar a escala.',
    accent: '#74545a',
    Icon: Settings2,
  },
};

export function DiagnosticsPanel({
  title,
  items,
  onDismiss,
  variant = 'banner',
}: DiagnosticsPanelProps) {
  const [selectedCategory, setSelectedCategory] = useState<DiagnosticCategory | 'ALL'>('ALL');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const grouped = useMemo(() => {
    const map = new Map<DiagnosticCategory, ScheduleDiagnostic[]>();
    for (const item of items) {
      const cat = item.category || 'config';
      const list = map.get(cat) ?? [];
      list.push(item);
      map.set(cat, list);
    }
    return CATEGORY_ORDER.filter((cat) => (map.get(cat)?.length ?? 0) > 0).map((cat) => ({
      meta: CATEGORY_META[cat],
      items: map.get(cat)!,
    }));
  }, [items]);

  if (items.length === 0) return null;

  const activeFilter: DiagnosticCategory | 'ALL' =
    selectedCategory !== 'ALL' && !grouped.some((g) => g.meta.id === selectedCategory)
      ? 'ALL'
      : selectedCategory;

  const visibleGroups =
    activeFilter === 'ALL' ? grouped : grouped.filter((g) => g.meta.id === activeFilter);

  const toggleCollapse = (cat: DiagnosticCategory) => {
    setCollapsed((prev) => ({ ...prev, [cat]: !prev[cat] }));
  };

  return (
    <section
      className={`schedule-diagnostics no-print ${variant === 'embedded' ? 'is-embedded' : ''}`}
      role="alert"
      aria-live="polite"
    >
      <div className="schedule-diagnostics-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
            <AlertTriangle size={16} />
            <span>{title}</span>
          </span>
          <span style={{ fontSize: '0.76rem', fontWeight: 500, color: 'var(--text-muted)' }}>
            {items.length} {items.length === 1 ? 'pendência' : 'pendências'} em {grouped.length}{' '}
            {grouped.length === 1 ? 'categoria' : 'categorias'} — filtradas por assunto para facilitar a correção.
          </span>
        </div>

        {onDismiss ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm no-print"
            style={{ color: 'var(--danger)', padding: '0.2rem 0.55rem' }}
            onClick={onDismiss}
          >
            <X size={14} /> Fechar aviso
          </button>
        ) : null}
      </div>

      {/* Category Filter Pills (shown when 2+ categories exist) */}
      {grouped.length > 1 ? (
        <div className="diag-filter-bar" role="group" aria-label="Filtrar erros por categoria">
          <button
            type="button"
            className="diag-filter-chip"
            aria-pressed={activeFilter === 'ALL'}
            onClick={() => setSelectedCategory('ALL')}
          >
            Todas ({items.length})
          </button>
          {grouped.map(({ meta, items: catItems }) => {
            const Icon = meta.Icon;
            return (
              <button
                key={meta.id}
                type="button"
                className="diag-filter-chip"
                aria-pressed={activeFilter === meta.id}
                style={{ '--cat-accent': meta.accent } as React.CSSProperties}
                onClick={() => setSelectedCategory(meta.id)}
              >
                <Icon size={12} />
                <span>{meta.shortLabel}</span>
                <span className="diag-chip-count tabular">{catItems.length}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Categorized Groups */}
      <div className="diag-groups">
        {visibleGroups.map(({ meta, items: catItems }) => {
          const Icon = meta.Icon;
          const isCollapsed = Boolean(collapsed[meta.id]);

          return (
            <div
              key={meta.id}
              className="diag-category-card"
              style={{ '--cat-accent': meta.accent } as React.CSSProperties}
            >
              <button
                type="button"
                className="diag-category-header"
                aria-expanded={!isCollapsed}
                onClick={() => toggleCollapse(meta.id)}
              >
                <span className="diag-category-title-wrap">
                  <span className="diag-category-icon" aria-hidden="true">
                    <Icon size={14} />
                  </span>
                  <span className="diag-category-text">
                    <strong>{meta.label}</strong>
                    <span className="diag-category-desc">{meta.description}</span>
                  </span>
                </span>

                <span className="diag-category-right">
                  <span className="diag-category-badge tabular">
                    {catItems.length} {catItems.length === 1 ? 'item' : 'itens'}
                  </span>
                  <ChevronRight
                    size={15}
                    className={`diag-chevron ${!isCollapsed ? 'is-open' : ''}`}
                    aria-hidden="true"
                  />
                </span>
              </button>

              {!isCollapsed ? (
                <ul className="diag-category-list">
                  {catItems.map((item, idx) => (
                    <li key={idx} className="diagnostic-item">
                      <div className="diagnostic-problem">
                        {item.subject ? <span className="diagnostic-subject">{item.subject}</span> : null}
                        <span>{item.problem}</span>
                      </div>
                      <div className="diagnostic-solution">
                        <span className="diagnostic-solution-tag">Resolva dessa forma</span>
                        <span>{item.solution}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
