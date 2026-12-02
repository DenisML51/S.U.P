import React from 'react';
import { GameIcon, type GameIconId } from '../../ui/GameIcon';
import { cx } from '../../ui/primitives';

/** Whose side a token stands on; a prop (a chest, a statue) belongs to nobody and takes no part in a fight. */
export type TokenSide = 'hero' | 'ally' | 'enemy' | 'prop';

/** How much the viewer knows of a token: the master sees its hit points and the tokens players do not. */
export type TokenViewer = 'master' | 'player';

export interface TokenFace {
  name: string;
  /** Portrait (or art) URL; without one the token shows `icon` or the name's initials. */
  image?: string;
  /** A picture standing in for a portrait (NPCs made quickly, props). */
  icon?: GameIconId;
  /** Framing of the image inside the circle: offset in % of the token and zoom (1 = cover). */
  crop?: { x: number; y: number; zoom: number };
}

export interface MapTokenProps extends TokenFace {
  side: TokenSide;
  /** Side in cells, 1 to 4. */
  size: number;
  /** Side of a cell on the screen, px (the board's zoom applied by its transform, not here). */
  cell: number;
  viewer: TokenViewer;
  /** Hit points, drawn as a ring for the master only. */
  hp?: { current: number; max: number };
  /** Icons of conditions on the token (concentration among them). */
  conditions?: { id: string; name: string; icon: GameIconId }[];
  /** Whose turn it is. */
  current?: boolean;
  /** Down at 0 hit points. */
  down?: boolean;
  /** Seen by the master only. */
  hidden?: boolean;
  selected?: boolean;
  /** Lifted under the hand. */
  dragging?: boolean;
  /** Carried off the board (onto the shelf of maps): the token on the board fades out. */
  carried?: boolean;
  /** `always`: the name under the token; `hover`: shown when pointed at. */
  label?: 'always' | 'hover';
  /** Index number among copies of an NPC ("Гоблин 3"), drawn as a small badge. */
  copy?: number;
  className?: string;
  style?: React.CSSProperties;
  onPointerDown?: (event: React.PointerEvent<HTMLDivElement>) => void;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join('');

/** Circumference of the thin hit point ring on its 100 × 100 grid (r = 48.5). */
const RING = 2 * Math.PI * 48.5;

/**
 * A round token on the map: a portrait in the setting's frame, edged in the colour of its side.
 * Its size is set in cells; the board places it (the token knows nothing of coordinates). Every
 * look — the frame, the light of the current turn, the plate with the name — is the setting's CSS
 * (`.ui-map-token` in `map.css`), so the same token wears each world.
 */
const MapTokenInner: React.FC<MapTokenProps> = ({
  name,
  image,
  icon,
  crop,
  side,
  size,
  cell,
  viewer,
  hp,
  conditions = [],
  current,
  down,
  hidden,
  selected,
  dragging,
  carried,
  label = 'always',
  copy,
  className,
  style,
  onPointerDown,
}) => {
  const side_px = size * cell;
  const showHp = viewer === 'master' && hp && side !== 'prop' && hp.max > 0;
  const hpShare = showHp ? Math.max(0, Math.min(1, hp.current / hp.max)) : 0;
  const hpTone = hpShare > 0.5 ? 'high' : hpShare > 0.25 ? 'mid' : 'low';
  const showName = !(viewer === 'player' && side === 'enemy');
  return (
    <div
      className={cx('ui-map-token', className)}
      data-side={side}
      data-current={current ? '' : undefined}
      data-down={down ? '' : undefined}
      data-hidden={hidden ? '' : undefined}
      data-selected={selected ? '' : undefined}
      data-dragging={dragging ? '' : undefined}
      data-carried={carried ? '' : undefined}
      data-label={label}
      style={{ width: side_px, height: side_px, '--token-size': `${side_px}px`, ...style } as React.CSSProperties}
      onPointerDown={onPointerDown}
      aria-label={showName ? name : 'Враг'}
    >
      <span className="ui-map-token__halo" aria-hidden />
      <span className="ui-map-token__disc">
        {image ? (
          <img
            className="ui-map-token__img"
            src={image}
            alt=""
            draggable={false}
            style={
              crop
                ? {
                    transform: `translate(${crop.x}%, ${crop.y}%) scale(${crop.zoom})`,
                  }
                : undefined
            }
          />
        ) : icon ? (
          <span className="ui-map-token__icon">
            <GameIcon name={icon} kind="item" />
          </span>
        ) : (
          <span className="ui-map-token__initials">{initials(name)}</span>
        )}
        {down && (
          <span className="ui-map-token__down" aria-hidden>
            <GameIcon name="death-skull" kind="item" />
          </span>
        )}
      </span>
      <span className="ui-map-token__ring" aria-hidden />
      {showHp && (
        <svg className="ui-map-token__hp" data-tone={hpTone} viewBox="0 0 100 100" aria-hidden>
          <circle className="ui-map-token__hp-track" cx="50" cy="50" r="48.5" />
          <circle
            className="ui-map-token__hp-fill"
            cx="50"
            cy="50"
            r="48.5"
            strokeDasharray={`${RING * hpShare} ${RING}`}
            transform="rotate(-90 50 50)"
          />
        </svg>
      )}
      {conditions.length > 0 && (
        <span className="ui-map-token__conditions">
          {conditions.slice(0, 4).map((c) => (
            <span key={c.id} className="ui-map-token__condition" title={c.name}>
              <GameIcon name={c.icon} kind="item" />
            </span>
          ))}
          {conditions.length > 4 && (
            <span
              className="ui-map-token__condition ui-map-token__condition--more"
              title={conditions
                .slice(4)
                .map((c) => c.name)
                .join(', ')}
            >
              +{conditions.length - 4}
            </span>
          )}
        </span>
      )}
      {copy !== undefined && <span className="ui-map-token__copy">{copy}</span>}
      {hidden && viewer === 'master' && (
        <span className="ui-map-token__secret" title="Видно только мастеру">
          <GameIcon name="invisible" kind="item" />
        </span>
      )}
      {showName && <span className="ui-map-token__name">{name}</span>}
    </div>
  );
};

export const MapToken = React.memo(MapTokenInner);
