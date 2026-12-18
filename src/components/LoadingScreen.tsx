import bowSvg from '../assets/bow.svg';
import flourishDividerSvg from '../assets/flourish-divider.svg';
import loadingRingSvg from '../assets/loading-ring.svg';

export type LoadingMode = 'splash' | 'transition';

interface LoadingScreenProps {
  visible: boolean;
  mode: LoadingMode;
  label?: string;
  sublabel?: string;
}

export function LoadingScreen({ visible, mode, label, sublabel }: LoadingScreenProps) {
  const isSplash = mode === 'splash';
  const titleText = label || (isSplash ? 'EscalaPro' : 'Carregando...');
  const subText =
    sublabel || (isSplash ? 'Preparando suas escalas com carinho' : 'Atualizando visualização');

  return (
    <div
      className={`loading-overlay loading-mode-${mode} ${visible ? 'is-visible' : 'is-hidden'} no-print`}
      role="status"
      aria-live="polite"
      aria-hidden={!visible}
    >
      {isSplash ? <div className="loading-top-awning" aria-hidden="true" /> : null}

      <div className="loading-card">
        <div className="loading-emblem" aria-hidden="true">
          <img src={loadingRingSvg} alt="" className="loading-ring" />
          <img src={bowSvg} alt="" className="loading-bow" />
        </div>

        <div className="loading-copy">
          <span className="loading-title">{titleText}</span>
          <span className="loading-subtitle">{subText}</span>
        </div>

        <div className="loading-bar-track" aria-hidden="true">
          <div className="loading-bar-fill" />
        </div>

        {isSplash ? (
          <img src={flourishDividerSvg} alt="" aria-hidden="true" className="loading-flourish" />
        ) : null}
      </div>
    </div>
  );
}
