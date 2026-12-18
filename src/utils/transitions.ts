import { flushSync } from 'react-dom';

type ViewTransitionLike = {
  finished: Promise<void>;
};

type DocumentWithViewTransition = Document & {
  startViewTransition?: (callback: () => void) => ViewTransitionLike;
};

/**
 * Runs a React state update inside the browser's View Transitions API when supported
 * and when the user has not requested reduced motion, falling back cleanly otherwise.
 * Optionally routes focus to a newly revealed heading/container for accessibility.
 */
export function runViewTransition(update: () => void, focusSelector?: string): void {
  const focusTarget = () => {
    if (!focusSelector) return;
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(focusSelector);
      if (el) el.focus({ preventScroll: true });
    });
  };

  const doc = document as DocumentWithViewTransition;
  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (!doc.startViewTransition || reducedMotion) {
    update();
    focusTarget();
    return;
  }

  try {
    const transition = doc.startViewTransition(() => {
      flushSync(() => {
        update();
      });
    });
    transition.finished.finally(focusTarget);
  } catch {
    update();
    focusTarget();
  }
}
