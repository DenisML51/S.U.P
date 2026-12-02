import React, { useState } from 'react';
import { MAP_LIMITS, type MapTokenDto, type PartyDto, type PartyMapDto } from '@itd/schema';
import { assetUrl } from '../../data/api/client';
import { GameIcon, type GameIconId } from '../../ui/GameIcon';
import { IconTrash } from '../../ui/icons';
import { Button, IconButton, Input, SectionTitle } from '../../ui/primitives';
import { ROSTER_DRAG_MIME, type RosterDragPayload } from './tokenView';

const PROP_PRESETS: { label: string; icon: GameIconId; size?: number }[] = [
  { label: 'Сундук', icon: 'open-treasure-chest' },
  { label: 'Костёр', icon: 'campfire' },
  { label: 'Фонарь', icon: 'lantern' },
  { label: 'Факел', icon: 'torch' },
  { label: 'Ключ', icon: 'key' },
  { label: 'Алтарь', icon: 'crown', size: 2 },
];

const startDrag = (payload: RosterDragPayload) => (event: React.DragEvent) => {
  event.dataTransfer.setData(ROSTER_DRAG_MIME, JSON.stringify(payload));
  event.dataTransfer.effectAllowed = 'copy';
};

/**
 * The master's roster beside the map: Party heroes (with Shift+click multi-select for batch
 * transfer to another map), Hostile & Friendly NPCs (with quick hide/reveal and lift off map)
 * and Props.
 */
export const MapRosterPanel: React.FC<{
  party: PartyDto;
  maps: PartyMapDto[];
  openMap: PartyMapDto;
  onPlace: (payload: RosterDragPayload) => void;
  onRemoveToken: (tokenId: string) => void;
  onToggleHidden: (tokenId: string, hidden: boolean) => void;
  onMoveHeroesToMap: (heroIds: string[], targetMapId: string) => void;
  onFocusToken: (mapId: string, tokenId: string) => void;
  onCreateNpc: (disposition: 'hostile' | 'friendly') => void;
}> = ({
  party,
  maps,
  openMap,
  onPlace,
  onRemoveToken,
  onToggleHidden,
  onMoveHeroesToMap,
  onFocusToken,
  onCreateNpc,
}) => {
  const [propName, setPropName] = useState('');
  const [pickedHeroes, setPickedHeroes] = useState<string[]>([]);
  const [targetMapId, setTargetMapId] = useState<string>('');

  const heroToken = new Map<string, { map: PartyMapDto; token: MapTokenDto }>();
  const npcToken = new Map<string, { map: PartyMapDto; token: MapTokenDto }>();
  for (const map of maps) {
    for (const token of map.tokens) {
      if (token.kind === 'hero' && token.heroId) heroToken.set(token.heroId, { map, token });
      if (token.kind === 'npc' && token.npcId) npcToken.set(token.npcId, { map, token });
    }
  }

  const npcs = party.npcs ?? [];
  const enemies = npcs.filter((n) => n.disposition === 'hostile');
  const allies = npcs.filter((n) => n.disposition === 'friendly');

  const toggleHeroPick = (heroId: string, shift: boolean) => {
    setPickedHeroes((prev) => {
      if (shift || prev.length > 0) {
        return prev.includes(heroId) ? prev.filter((id) => id !== heroId) : [...prev, heroId];
      }
      return prev;
    });
  };

  const renderPlaceBadge = (where: { map: PartyMapDto; token: MapTokenDto } | undefined) => {
    if (!where) return <span className="text-[11px] text-ink-faint">не на карте</span>;
    const here = where.map.id === openMap.id;
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onFocusToken(where.map.id, where.token.id);
        }}
        className="truncate text-[11px] text-frame-bright hover:underline"
        title={here ? 'Показать на карте' : `Открыть карту «${where.map.name}»`}
      >
        {here ? 'на этой карте' : where.map.name}
      </button>
    );
  };

  const renderNpcRow = (npc: (typeof npcs)[number], tone: 'danger' | 'success') => {
    const where = npcToken.get(npc.id);
    const payload: RosterDragPayload = { kind: 'npc', npcId: npc.id };
    const isHidden = where?.token.hidden ?? false;
    return (
      <li
        key={npc.id}
        draggable
        onDragStart={startDrag(payload)}
        className={`flex cursor-grab items-center gap-2 rounded border border-line/60 bg-inset/50 px-2.5 py-1.5 active:cursor-grabbing ${
          tone === 'danger' ? 'hover:border-danger/60' : 'hover:border-success/60'
        }`}
      >
        <span
          className={`grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-full border bg-surface text-xs font-semibold text-ink ${
            tone === 'danger' ? 'border-danger/70' : 'border-success/70'
          }`}
        >
          {npc.portraitAssetId ? (
            <img src={assetUrl(npc.portraitAssetId)} alt="" className="h-full w-full object-cover" />
          ) : (
            npc.name[0]?.toUpperCase()
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-medium text-ink">{npc.name}</span>
            {isHidden && <span className="text-[10px] text-ink-faint">скрыт</span>}
          </div>
          <div className="flex items-center gap-2">
            {tone === 'danger' && (
              <span className="text-[11px] tabular-nums text-ink-faint">
                {npc.currentHP}/{npc.maxHP} ХП
              </span>
            )}
            {renderPlaceBadge(where)}
          </div>
        </div>
        {where ? (
          <div className="flex shrink-0 items-center gap-0.5">
            <IconButton
              size={26}
              label={isHidden ? 'Показать игрокам' : 'Скрыть от игроков'}
              className={isHidden ? 'text-frame-bright' : 'text-ink-faint hover:text-ink'}
              onClick={() => onToggleHidden(where.token.id, !isHidden)}
            >
              <GameIcon name="invisible" kind="item" size={14} />
            </IconButton>
            <IconButton
              size={26}
              label="Убрать с карты"
              className="text-ink-faint hover:text-danger"
              onClick={() => onRemoveToken(where.token.id)}
            >
              <IconTrash width={14} height={14} />
            </IconButton>
          </div>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => onPlace(payload)} title="Поставить на карту">
            +
          </Button>
        )}
      </li>
    );
  };

  const chosenMapId = maps.some((m) => m.id === targetMapId) ? targetMapId : (maps[0]?.id ?? '');

  return (
    <div className="flex flex-col gap-5">
      <p className="text-xs text-ink-faint">
        Перетащите фишку на клетку или нажмите «+». Shift+клик по героям — выбрать группу для переноса.
      </p>

      {/* Party heroes */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <SectionTitle>Отряд ({party.heroes.length})</SectionTitle>
          {pickedHeroes.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setPickedHeroes([])}>
              Сбросить ({pickedHeroes.length})
            </Button>
          )}
        </div>

        {pickedHeroes.length > 0 && maps.length > 0 && (
          <div className="flex flex-col gap-2 rounded border border-frame-bright/60 bg-frame/10 p-2.5">
            <div className="text-xs font-medium text-ink">
              Выбрано героев: {pickedHeroes.length}
            </div>
            <div className="flex gap-1.5">
              <select
                value={chosenMapId}
                onChange={(e) => setTargetMapId(e.target.value)}
                className="ui-input min-w-0 flex-1 py-1 text-xs"
                aria-label="Целевая карта"
              >
                {maps.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="primary"
                disabled={!chosenMapId}
                onClick={() => {
                  if (!chosenMapId) return;
                  onMoveHeroesToMap(pickedHeroes, chosenMapId);
                  setPickedHeroes([]);
                }}
              >
                Перенести
              </Button>
            </div>
          </div>
        )}

        {party.heroes.length === 0 ? (
          <p className="text-xs text-ink-faint">За столом пока нет героев.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {party.heroes.map((hero) => {
              const where = heroToken.get(hero.id);
              const payload: RosterDragPayload = { kind: 'hero', heroId: hero.id };
              const picked = pickedHeroes.includes(hero.id);
              return (
                <li
                  key={hero.id}
                  draggable
                  onDragStart={startDrag(payload)}
                  onClick={(e) => {
                    if (e.shiftKey || pickedHeroes.length > 0) {
                      e.preventDefault();
                      toggleHeroPick(hero.id, e.shiftKey);
                    }
                  }}
                  className={`flex cursor-grab items-center gap-2 rounded border px-2.5 py-1.5 transition active:cursor-grabbing ${
                    picked
                      ? 'border-frame-bright bg-frame/20'
                      : 'border-line/60 bg-inset/50 hover:border-frame/70'
                  }`}
                >
                  <span className="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-full border border-frame-bright/70 bg-surface text-xs font-semibold text-ink">
                    {hero.portrait ? (
                      <img src={assetUrl(hero.portrait)} alt="" className="h-full w-full object-cover" />
                    ) : (
                      hero.name[0]?.toUpperCase()
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-ink">{hero.name}</div>
                    {renderPlaceBadge(where)}
                  </div>
                  {where ? (
                    <IconButton
                      size={26}
                      label="Убрать с карты"
                      className="shrink-0 text-ink-faint hover:text-danger"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveToken(where.token.id);
                      }}
                    >
                      <IconTrash width={14} height={14} />
                    </IconButton>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlace(payload);
                      }}
                      title="Поставить на карту"
                    >
                      +
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Hostile NPCs */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <SectionTitle>Враги ({enemies.length})</SectionTitle>
          <Button size="sm" variant="ghost" onClick={() => onCreateNpc('hostile')}>
            + НПС
          </Button>
        </div>
        {enemies.length === 0 ? (
          <p className="text-xs text-ink-faint">Врагов пока нет.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">{enemies.map((npc) => renderNpcRow(npc, 'danger'))}</ul>
        )}
      </section>

      {/* Friendly NPCs */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <SectionTitle>Союзники ({allies.length})</SectionTitle>
          <Button size="sm" variant="ghost" onClick={() => onCreateNpc('friendly')}>
            + НПС
          </Button>
        </div>
        {allies.length === 0 ? (
          <p className="text-xs text-ink-faint">Союзников пока нет.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">{allies.map((npc) => renderNpcRow(npc, 'success'))}</ul>
        )}
      </section>

      {/* Props */}
      <section className="flex flex-col gap-2">
        <SectionTitle>Предметы</SectionTitle>
        <div className="grid grid-cols-2 gap-1.5">
          {PROP_PRESETS.map((preset) => {
            const payload: RosterDragPayload = { kind: 'prop', label: preset.label, icon: preset.icon, size: preset.size };
            return (
              <button
                key={preset.label}
                type="button"
                draggable
                onDragStart={startDrag(payload)}
                onClick={() => onPlace(payload)}
                className="flex cursor-grab items-center gap-2 rounded border border-line/60 bg-inset/50 px-2.5 py-1.5 text-left text-xs text-ink hover:border-frame/70 active:cursor-grabbing"
              >
                <GameIcon name={preset.icon} kind="item" size={14} className="shrink-0 text-ink-muted" />
                <span className="truncate">{preset.label}</span>
              </button>
            );
          })}
        </div>
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const label = propName.trim();
            if (!label) return;
            onPlace({ kind: 'prop', label, icon: 'open-treasure-chest' });
            setPropName('');
          }}
        >
          <Input
            value={propName}
            maxLength={MAP_LIMITS.tokenLabel}
            placeholder="Свой предмет…"
            onChange={(e) => setPropName(e.target.value)}
            className="min-w-0 flex-1"
          />
          <Button type="submit" size="sm" disabled={!propName.trim()}>
            +
          </Button>
        </form>
      </section>
    </div>
  );
};
