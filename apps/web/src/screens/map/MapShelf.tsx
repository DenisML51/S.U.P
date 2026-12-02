import React from 'react';
import { GameIcon } from '../../ui/GameIcon';
import { cx } from '../../ui/primitives';
import { ROSTER_DRAG_MIME } from './tokenView';

export interface ShelfMap {
  id: string;
  name: string;
  /** Picture of the map (the image itself, shown small). */
  thumb?: React.ReactNode;
  /** Heroes standing on it: the master sees at a glance where the party is. */
  heroes: { id: string; name: string; image?: string }[];
  /** Tokens of NPCs and props on it. */
  others: number;
  /** Whether the active combat is taking place on this map. */
  inCombat?: boolean;
}

/**
 * The master's maps of the table, a column of small pictures beside the board. One is open on the
 * board; a hero's token dragged onto another map's picture moves the hero there (the board finds the
 * picture under the hand by `data-map-drop`). The picture under a dragged token lights up.
 */
export const MapShelf: React.FC<{
  maps: ShelfMap[];
  openId: string;
  /** The map whose picture a dragged token is over. */
  dropId?: string | null;
  onOpen: (id: string) => void;
  onDragHover?: (mapId: string | null) => void;
  onDropPayload?: (raw: string, mapId: string) => void;
  onAdd?: () => void;
  className?: string;
}> = ({ maps, openId, dropId, onOpen, onDragHover, onDropPayload, onAdd, className }) => (
  <nav className={cx('ui-shelf', className)} aria-label="Карты стола">
    <header className="ui-shelf__head">
      <span className="ui-shelf__title">Карты</span>
      <span className="ui-shelf__count">
        {maps.length} / 20
      </span>
    </header>
    <ol className="ui-shelf__list">
      {maps.map((map, index) => (
        <li key={map.id}>
          <button
            type="button"
            className="ui-shelf__map"
            data-map-drop={map.id}
            aria-current={map.id === openId ? 'true' : undefined}
            data-drop={dropId === map.id ? '' : undefined}
            onClick={() => onOpen(map.id)}
            onDragOver={
              onDropPayload
                ? (e) => {
                    if (!e.dataTransfer.types.includes(ROSTER_DRAG_MIME)) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    onDragHover?.(map.id);
                  }
                : undefined
            }
            onDragLeave={
              onDropPayload
                ? (e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onDragHover?.(null);
                  }
                : undefined
            }
            onDrop={
              onDropPayload
                ? (e) => {
                    e.preventDefault();
                    onDragHover?.(null);
                    const raw = e.dataTransfer.getData(ROSTER_DRAG_MIME);
                    if (raw) onDropPayload(raw, map.id);
                  }
                : undefined
            }
          >
            <span className="ui-shelf__thumb">
              {map.thumb}
              <span className="ui-shelf__index">{String(index + 1).padStart(2, '0')}</span>
              {map.inCombat && (
                <span
                  className="absolute right-1.5 top-1.5 rounded bg-danger/90 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white shadow"
                  title="На этой карте идёт бой"
                >
                  Бой
                </span>
              )}
              {dropId === map.id && <span className="ui-shelf__drop">Перенести сюда</span>}
            </span>
            <span className="ui-shelf__name">{map.name}</span>
            <span className="ui-shelf__who">
              {map.heroes.map((hero) => (
                <span key={hero.id} className="ui-shelf__hero" title={hero.name}>
                  {hero.image ? <img src={hero.image} alt="" /> : hero.name[0]}
                </span>
              ))}
              {map.heroes.length === 0 && <span className="ui-shelf__empty">нет героев</span>}
              {map.others > 0 && <span className="ui-shelf__others">+{map.others}</span>}
            </span>
          </button>
        </li>
      ))}
    </ol>
    {onAdd && (
      <button type="button" className="ui-shelf__add" onClick={onAdd}>
        <GameIcon name="compass" kind="item" size={16} />
        Новая карта
      </button>
    )}
  </nav>
);
