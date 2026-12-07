import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ATTRIBUTES_LIST } from '@itd/game-logic';
import { DND, DND_ICONS, type ClassDef } from '@itd/game-logic/dnd';
import { DIE } from '../../../i18n';
import { GameIcon } from '../../../ui/GameIcon';
import { IconCheck, IconNext, IconPrev } from '../../../ui/icons';
import { Button, IconButton, cx } from '../../../ui/primitives';
import { useAtLeast } from '../../../ui/useBreakpoint';
import { WireDie, type DieShape } from '../../../ui/WireDie';

const EASE = [0.22, 1, 0.36, 1] as const;

const attributeName = (id: string) => ATTRIBUTES_LIST.find((a) => a.id === id)?.name ?? id;
const padIndex = (n: number) => String(n).padStart(2, '0');

/** Scale, vertical arc drop, opacity and horizontal spread by distance from the focused center pillar. */
const ARC_SCALE = [1, 0.87, 0.76, 0.66] as const;
const ARC_Y = [0, 18, 40, 66] as const;
const ARC_BRIGHTNESS = [1, 0.62, 0.42, 0.28] as const;

/**
 * Full-window D&D class selection inspired by 7-pillar perspective class carousels: 3 pillars flank
 * each side of the illuminated central pillar in a shallow arc over faint concentric orbital halos.
 * Choosing a class collapses the stage and slides the left steps & right hero summary panels in.
 */
export const ClassPillarStage: React.FC<{
  classes?: ClassDef[];
  initialClassId?: string;
  onChoose: (id: string) => void;
}> = ({ classes = DND.classes, initialClassId, onChoose }) => {
  const reducedMotion = useReducedMotion();
  const desktop = useAtLeast('desktop');
  const tablet = useAtLeast('tablet');
  const reach = desktop ? 3 : tablet ? 2 : 1;

  const [index, setIndex] = useState(() => {
    if (!initialClassId) return 0;
    const found = classes.findIndex((c) => c.id === initialClassId);
    return found >= 0 ? found : 0;
  });

  const count = classes.length;
  const focused = classes[index] ?? classes[0]!;
  const step = useCallback((delta: number) => setIndex((i) => (i + delta + count) % count), [count]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === 'ArrowLeft') step(-1);
      else if (event.key === 'ArrowRight') step(1);
      else if (event.key === 'Enter' && focused) onChoose(focused.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focused, onChoose, step]);

  // Cyclic shortest signed distance from `index` so pillars form an endless ring.
  const half = Math.floor(count / 2);
  const offsets = useMemo(
    () =>
      classes.map((_, i) => {
        let diff = (i - index + count) % count;
        if (diff > half) diff -= count;
        return diff;
      }),
    [classes, index, count, half],
  );

  // Track previous offsets so a pillar wrapping from far left to far right jumps instead of flying across the front.
  const prevOffsets = useRef<Record<string, number>>({});
  useEffect(() => {
    classes.forEach((cls, i) => {
      prevOffsets.current[cls.id] = offsets[i]!;
    });
  });

  const panned = useRef(false);
  // Horizontal spacing between adjacent pillars as a percentage of pillar width.
  const stridePct = desktop ? 86 : tablet ? 92 : 96;

  return (
    <div
      className="ui-pillar-stage relative flex h-full w-full flex-col items-center justify-between overflow-x-clip py-2"
      onPointerDownCapture={() => {
        panned.current = false;
      }}
    >
      {/* Top-right slide counter (e.g. 04 / 12) */}
      <div
        className="pointer-events-none absolute right-2 top-0 flex items-baseline gap-1.5 max-sm:hidden"
        aria-live="polite"
      >
        <span className="ui-numeric text-2xl font-semibold leading-none text-frame-bright">
          {padIndex(index + 1)}
        </span>
        <span className="ui-numeric text-xs text-ink-faint">/ {padIndex(count)}</span>
      </div>

      {/* Concentric orbital halo rings behind the 7-pillar arc */}
      <svg
        className="ui-pillar-stage__halo pointer-events-none absolute left-1/2 top-[44%] h-[min(78vh,680px)] w-[min(78vh,680px)] -translate-x-1/2 -translate-y-1/2 text-frame-bright/20"
        viewBox="0 0 600 600"
        fill="none"
        stroke="currentColor"
        aria-hidden
      >
        <circle cx="300" cy="300" r="286" strokeWidth="0.8" strokeDasharray="3 9" opacity="0.55" />
        <circle cx="300" cy="300" r="232" strokeWidth="0.9" opacity="0.45" />
        <circle cx="300" cy="300" r="172" strokeWidth="0.7" strokeDasharray="1 7" opacity="0.6" />
        <line x1="20" y1="300" x2="580" y2="300" strokeWidth="0.6" opacity="0.25" />
      </svg>

      {/* 7-Pillar Perspective Arc */}
      <motion.div
        className="relative flex min-h-0 w-full flex-1 touch-pan-y items-center justify-center"
        onPanStart={() => {
          panned.current = true;
        }}
        onPanEnd={(_, info) => {
          if (Math.abs(info.offset.x) < 42 || Math.abs(info.offset.x) < Math.abs(info.offset.y)) return;
          step(info.offset.x < 0 ? 1 : -1);
        }}
        onClickCapture={(event) => {
          if (!panned.current) return;
          panned.current = false;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <div className="relative h-[min(52vh,460px)] w-full max-sm:h-[min(48vh,390px)]">
          {classes.map((cls, i) => {
            const offset = offsets[i]!;
            const distance = Math.abs(offset);
            if (distance > reach) return null;
            const isFocused = offset === 0;
            const prev = prevOffsets.current[cls.id];
            const wrapped = prev !== undefined && Math.abs(prev - offset) > reach;
            const scale = ARC_SCALE[Math.min(distance, 3)]!;
            const y = ARC_Y[Math.min(distance, 3)]!;
            const brightness = ARC_BRIGHTNESS[Math.min(distance, 3)]!;
            // Slight compression for outer pillars so 7 pillars sit harmoniously across desktop width.
            const spread =
              distance === 0
                ? 0
                : Math.sign(offset) * (stridePct + (distance - 1) * (stridePct * 0.84));

            return (
              <div
                key={cls.id}
                className="pointer-events-none absolute left-1/2 top-1/2 -translate-y-1/2"
                style={{
                  zIndex: 20 - distance,
                  width: 'clamp(9.4rem, 11.8vw, 12.25rem)',
                  height: '100%',
                }}
              >
                <motion.div
                  className="pointer-events-auto h-full w-full will-change-transform"
                  initial={false}
                  animate={{
                    x: `${-50 + spread}%`,
                    y,
                    scale,
                    filter: `brightness(${brightness}) saturate(${isFocused ? 1.05 : 0.72})`,
                  }}
                  transition={
                    wrapped || reducedMotion
                      ? { duration: 0 }
                      : { duration: 0.48, ease: EASE }
                  }
                >
                  <ClassPillar
                    classDef={cls}
                    focused={isFocused}
                    onClick={() => (isFocused ? onChoose(cls.id) : setIndex(i))}
                  />
                </motion.div>
              </div>
            );
          })}
        </div>

        {/* Flanking navigation arrows */}
        <IconButton
          label="Предыдущий класс"
          size={44}
          onClick={() => step(-1)}
          className="absolute left-4 z-30 border border-frame/40 bg-bg-deep/65 backdrop-blur-md hover:border-frame-bright max-sm:left-0"
        >
          <IconPrev width={22} height={22} />
        </IconButton>
        <IconButton
          label="Следующий класс"
          size={44}
          onClick={() => step(1)}
          className="absolute right-4 z-30 border border-frame/40 bg-bg-deep/65 backdrop-blur-md hover:border-frame-bright max-sm:right-0"
        >
          <IconNext width={22} height={22} />
        </IconButton>
      </motion.div>

      {/* Focused class brief + primary CTA */}
      <div className="relative z-20 mt-3 flex w-full max-w-2xl flex-col items-center gap-3.5 text-center max-sm:mt-2 max-sm:gap-2.5">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={focused.id}
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
            transition={{ duration: 0.24, ease: EASE }}
            className="space-y-1.5 px-2"
          >
            <p className="line-clamp-2 text-sm leading-relaxed text-ink-muted max-sm:text-xs">
              {focused.description}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-ink-faint">
              <span>
                Кость хитов{' '}
                <strong className="ui-numeric font-semibold text-frame-bright">
                  {DIE}
                  {focused.hitDie}
                </strong>
              </span>
              <span aria-hidden>·</span>
              <span>
                Основные:{' '}
                <strong className="font-medium text-ink">{focused.primary.map(attributeName).join(', ')}</strong>
              </span>
              <span aria-hidden>·</span>
              <span>
                Спасброски:{' '}
                <strong className="font-medium text-ink">{focused.saves.map(attributeName).join(', ')}</strong>
              </span>
            </div>
          </motion.div>
        </AnimatePresence>

        <Button
          variant="primary"
          size="lg"
          icon={<IconCheck width={18} height={18} />}
          className="min-w-[230px]"
          onClick={() => onChoose(focused.id)}
        >
          Выбрать класс
        </Button>
      </div>
    </div>
  );
};

// ------------------------------------------------------------------------------------------------

/** One tall monumental vertical pillar for a D&D class. */
const ClassPillar: React.FC<{
  classDef: ClassDef;
  focused: boolean;
  onClick: () => void;
}> = ({ classDef, focused, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={focused ? `Выбрать класс: ${classDef.name}` : classDef.name}
    aria-pressed={focused}
    data-focused={focused || undefined}
    className="ui-pillar group relative flex h-full w-full flex-col items-center justify-between overflow-hidden px-4 pb-6 pt-7 text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-frame-bright"
  >
    {/* Inner ornamental frame */}
    <span className="ui-pillar__inner pointer-events-none absolute inset-[6px]" aria-hidden />

    {/* Top-right glowing hit-die pip badge */}
    <span className="ui-pillar__pip ui-numeric" aria-hidden>
      {DIE}
      {classDef.hitDie}
    </span>

    {/* Upper medallion with double circular ring + class crest */}
    <span className="ui-pillar__medallion relative mt-3 grid h-[6.2rem] w-[6.2rem] shrink-0 place-items-center rounded-full max-sm:h-[5rem] max-sm:w-[5rem]">
      <svg
        className="ui-pillar__rings pointer-events-none absolute inset-0 h-full w-full"
        viewBox="0 0 120 120"
        fill="none"
        stroke="currentColor"
        aria-hidden
      >
        <circle cx="60" cy="60" r="56" strokeWidth="1.2" opacity="0.85" />
        <circle cx="60" cy="60" r="49" strokeWidth="0.7" strokeDasharray="2 5" opacity="0.65" />
      </svg>
      <GameIcon
        name={DND_ICONS.classes[classDef.id]}
        kind="ability"
        size={52}
        className="ui-pillar__crest relative z-10 transition-transform duration-300 group-hover:scale-105"
      />
    </span>

    {/* Divider diamond & class name */}
    <span className="relative z-10 my-auto flex flex-col items-center gap-2 pt-3">
      <span className="ui-pillar__diamond" aria-hidden />
      <span
        className={cx(
          'ui-pillar__name ui-display ui-title max-w-full break-words leading-[1.08]',
          classDef.name.length > 20
            ? 'text-[0.88rem] tracking-[0.02em]'
            : classDef.name.length > 12
              ? 'text-[1.12rem]'
              : 'text-[1.42rem]',
        )}
      >
        {classDef.name}
      </span>
      <span className="ui-pillar__sub line-clamp-2 text-[11px] uppercase tracking-[0.14em]">
        {classDef.primary.map(attributeName).join(' · ')}
      </span>
      {classDef.source && (
        <span className="ui-pillar__source text-[10px] uppercase tracking-[0.16em]">
          Хоумбрю · {classDef.source}
        </span>
      )}
    </span>

    {/* Spinning wireframe hit die at pillar base */}
    <span className="relative z-10 mt-2 flex flex-col items-center gap-1">
      <WireDie
        shape={`d${classDef.hitDie}` as DieShape}
        spin={focused ? 2.4 : 0.45}
        phase={classDef.hitDie}
        className="ui-pillar__die h-10 w-10"
      />
    </span>
  </button>
);
