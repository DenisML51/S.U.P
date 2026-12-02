import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PartyDto, PartyHeroDto, PartyMapDto } from '@itd/schema';
import { assetUrl } from '../../data/api/client';
import { GameIcon } from '../../ui/GameIcon';
import { Corners } from '../../ui/ornaments';
import { Button, Panel } from '../../ui/primitives';
import { FogCanvas } from '../map/FogCanvas';
import { toBoardTokens } from '../map/tokenView';

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/**
 * Diptych location card on the player's party table: shows a live fog-aware preview of the map
 * centred on the player's hero alongside the location title, visible companions on the same map,
 * and a button to jump straight into the full map view.
 */
export const HeroLocationCard: React.FC<{
  party: PartyDto;
  hero: PartyHeroDto;
  map: PartyMapDto;
  userId: string | undefined;
  onOpenMap: () => void;
  /** Optional custom map artwork when `map.imageAssetId` is absent (e.g. dev showcase). */
  fallbackBackground?: React.ReactNode;
}> = ({ party, hero, map, userId, onOpenMap, fallbackBackground }) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 380, height: 200 });

  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) setBox({ width: rect.width, height: rect.height });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const heroToken = useMemo(
    () => map.tokens.find((t) => t.kind === 'hero' && t.heroId === hero.id),
    [map.tokens, hero.id],
  );

  const boardTokens = useMemo(
    () => toBoardTokens(map.tokens, party, 'player', userId),
    [map.tokens, party, userId],
  );

  const nearbyAllies = useMemo(() => {
    const names: string[] = [];
    for (const token of boardTokens) {
      if (heroToken && token.id === heroToken.id) continue;
      if (token.side === 'hero' || token.side === 'ally') {
        if (token.name && !names.includes(token.name)) names.push(token.name);
      }
    }
    return names;
  }, [boardTokens, heroToken]);

  const inMapCombat = party.combat !== null && (!party.combat.mapId || party.combat.mapId === map.id);

  // Camera centred on the player's hero token, showing ~10 grid cells vertically.
  const transform = useMemo(() => {
    const { width: vw, height: vh } = box;
    const fitScale = Math.max(vw / Math.max(1, map.width), vh / Math.max(1, map.height));
    const cellScale = vh / Math.max(1, map.grid.cell * 10);
    const scale = clamp(cellScale, fitScale, 1.4);

    const targetX = heroToken
      ? map.grid.offsetX + (heroToken.x + heroToken.size / 2) * map.grid.cell
      : map.width / 2;
    const targetY = heroToken
      ? map.grid.offsetY + (heroToken.y + heroToken.size / 2) * map.grid.cell
      : map.height / 2;

    const scaledW = map.width * scale;
    const scaledH = map.height * scale;

    const tx =
      scaledW <= vw
        ? (vw - scaledW) / 2
        : clamp(vw / 2 - targetX * scale, vw - scaledW, 0);
    const ty =
      scaledH <= vh
        ? (vh - scaledH) / 2
        : clamp(vh / 2 - targetY * scale, vh - scaledH, 0);

    return `translate(${tx}px, ${ty}px) scale(${scale})`;
  }, [box, heroToken, map.grid.cell, map.grid.offsetX, map.grid.offsetY, map.height, map.width]);

  const columns = Math.max(1, Math.floor((map.width - map.grid.offsetX) / Math.max(1, map.grid.cell)));
  const rows = Math.max(1, Math.floor((map.height - map.grid.offsetY) / Math.max(1, map.grid.cell)));

  return (
    <Panel className="ui-location-card grid shrink-0 grid-cols-1 overflow-hidden p-0 sm:grid-cols-[1.35fr_1fr]">
      <button
        type="button"
        onClick={onOpenMap}
        title={`Открыть карту «${map.name}»`}
        className="ui-location-card__preview group relative block min-h-[11.5rem] w-full overflow-hidden bg-bg-deep text-left sm:min-h-[13rem]"
      >
        <div ref={viewportRef} className="absolute inset-0 overflow-hidden">
          <div
            className="absolute left-0 top-0 origin-top-left will-change-transform"
            style={{ width: map.width, height: map.height, transform }}
          >
            {map.imageAssetId ? (
              <img
                src={assetUrl(map.imageAssetId)}
                width={map.width}
                height={map.height}
                alt=""
                draggable={false}
                className="block max-w-none"
              />
            ) : fallbackBackground ? (
              fallbackBackground
            ) : (
              <div style={{ width: map.width, height: map.height }} className="bg-inset" />
            )}

            {map.grid.visible && (
              <div
                className="pointer-events-none absolute"
                style={{
                  left: map.grid.offsetX,
                  top: map.grid.offsetY,
                  width: columns * map.grid.cell,
                  height: rows * map.grid.cell,
                  opacity: map.grid.opacity * 0.75,
                  backgroundImage: `linear-gradient(to right, ${map.grid.color} ${map.grid.thickness}px, transparent ${map.grid.thickness}px), linear-gradient(to bottom, ${map.grid.color} ${map.grid.thickness}px, transparent ${map.grid.thickness}px)`,
                  backgroundSize: `${map.grid.cell}px ${map.grid.cell}px`,
                }}
              />
            )}

            {boardTokens.map((token) => {
              const isMine = heroToken?.id === token.id;
              const sizePx = token.size * map.grid.cell;
              const left = map.grid.offsetX + token.x * map.grid.cell;
              const top = map.grid.offsetY + token.y * map.grid.cell;
              const initial = (token.name || '?').trim().charAt(0).toUpperCase();
              const ringColor = isMine
                ? 'rgb(var(--c-frame-bright))'
                : token.side === 'enemy'
                  ? 'rgb(var(--c-danger))'
                  : token.side === 'hero' || token.side === 'ally'
                    ? 'rgb(var(--c-success))'
                    : 'rgb(var(--c-frame))';

              return (
                <div
                  key={token.id}
                  className="pointer-events-none absolute flex items-center justify-center"
                  style={{ left, top, width: sizePx, height: sizePx }}
                >
                  {isMine && (
                    <span
                      className="ui-location-card__pulse absolute rounded-full"
                      style={{
                        width: sizePx * 0.92,
                        height: sizePx * 0.92,
                        border: `2px solid ${ringColor}`,
                      }}
                    />
                  )}
                  <span
                    className="relative flex items-center justify-center overflow-hidden rounded-full bg-bg-deep text-ink shadow-md"
                    style={{
                      width: sizePx * 0.84,
                      height: sizePx * 0.84,
                      border: `${Math.max(2, sizePx * 0.06)}px solid ${ringColor}`,
                      fontSize: Math.max(12, sizePx * 0.36),
                    }}
                  >
                    {token.image ? (
                      <img
                        src={token.image}
                        alt=""
                        draggable={false}
                        className="h-full w-full object-cover object-top"
                      />
                    ) : (
                      <span className="ui-display leading-none">{initial}</span>
                    )}
                  </span>
                </div>
              );
            })}

            {map.fog.enabled && map.vision && (
              <FogCanvas
                width={map.width}
                height={map.height}
                grid={map.grid}
                vision={map.vision}
                ambientLight={map.fog.ambientLight}
              />
            )}
          </div>
        </div>

        {/* Soft edge vignette & hover sheen */}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-bg-deep/20 via-transparent to-surface/65 transition-opacity duration-300 group-hover:opacity-70"
        />
        <Corners />
      </button>

      <div className="ui-location-card__body flex min-w-0 flex-col justify-between gap-4 p-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-frame-bright/85">
            <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
            <span className="truncate">{inMapCombat ? 'Бой на карте' : 'Ваш герой на карте'}</span>
          </div>
          <div className="ui-display mt-1.5 truncate text-xl leading-snug text-ink">{map.name}</div>
          {map.subtitle && <p className="mt-0.5 line-clamp-1 text-xs text-ink-muted">{map.subtitle}</p>}
          {nearbyAllies.length > 0 && (
            <p className="mt-2 line-clamp-2 text-xs text-ink-faint">
              Рядом: <span className="text-ink-muted">{nearbyAllies.join(', ')}</span>
            </p>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            className="w-full"
            icon={<GameIcon name="compass" kind="item" size={16} />}
            onClick={onOpenMap}
          >
            Открыть карту
          </Button>
        </div>
      </div>
    </Panel>
  );
};
