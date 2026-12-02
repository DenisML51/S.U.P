import React, { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import type { Setting } from '@itd/schema';

/** How long the title stays on the screen, ms, for each world (the sci-fi readout types itself out). */
const DURATION: Record<Setting, number> = {
  'elden-ring': 5200,
  fable: 5000,
  'sci-fi': 4800,
  lovecraft: 5600,
};

/** Specks of light round the fable title (fairy dust) and of dust in the lamp light (Lovecraft). */
const SPECKS = 18;

/**
 * The name of a place laid over the whole screen as a hero enters it, the way a soulslike
 * announces an area: once, large, then gone. Each world writes it its own way (`.ui-loctitle--*` in
 * `map.css`): the Lands Between in wide gilt capitals on a smoke band; the storybook in its flared
 * capitals with a sparkle on the gilt line; the terminal types it out under a location readout;
 * Arkham surfaces it out of ink under a dated journal line. Takes no clicks.
 */
export const LocationTitle: React.FC<{
  setting: Setting;
  title: string;
  /** A smaller line: the region, a date in the journal, a sector code. */
  subtitle?: string;
  onEnd: () => void;
}> = ({ setting, title, subtitle, onEnd }) => {
  const duration = DURATION[setting];
  useEffect(() => {
    const timer = window.setTimeout(onEnd, duration);
    return () => window.clearTimeout(timer);
  }, [onEnd, duration]);
  const letters = useMemo(() => Array.from(title), [title]);
  const specks = useMemo(
    () =>
      Array.from({ length: SPECKS }, () => ({
        '--sx': (Math.random() * 2 - 1).toFixed(3),
        '--sy': (Math.random() * 2 - 1).toFixed(3),
        '--sd': Math.random().toFixed(3),
        '--ss': Math.random().toFixed(3),
      })),
    [],
  );
  return createPortal(
    <div
      className={`ui-loctitle ui-loctitle--${setting}`}
      style={{ '--loc-ms': `${duration}ms`, '--loc-letters': letters.length } as React.CSSProperties}
      role="status"
      aria-live="polite"
    >
      <span className="ui-loctitle__veil" aria-hidden />
      <span className="ui-loctitle__band" aria-hidden />
      <div className="ui-loctitle__body">
        {subtitle && <span className="ui-loctitle__subtitle">{subtitle}</span>}
        <span className="ui-loctitle__title" aria-label={title}>
          {letters.map((letter, index) => (
            <span key={index} className="ui-loctitle__letter" style={{ '--i': index } as React.CSSProperties} aria-hidden>
              {letter === ' ' ? '\u00a0' : letter}
            </span>
          ))}
        </span>
        <span className="ui-loctitle__rule" aria-hidden>
          <i />
        </span>
      </div>
      <span className="ui-loctitle__specks" aria-hidden>
        {specks.map((style, index) => (
          <b key={index} style={style as React.CSSProperties} />
        ))}
      </span>
    </div>,
    document.body,
  );
};
