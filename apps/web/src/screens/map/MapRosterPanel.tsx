import React, { useState } from 'react';
import { MAP_LIMITS, type MapTokenDto, type PartyDto, type PartyMapDto } from '@itd/schema';
import { assetUrl } from '../../data/api/client';
import { GameIcon, type GameIconId } from '../../ui/GameIcon';
import { Button, Input, SectionTitle } from '../../ui/primitives';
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
 * The master's roster beside the map: Party heroes, Hostile NPCs, Friendly NPCs and Props.
 * Every row can be dragged straight onto a cell of the board or placed at the entry/center by click.
 */
export const MapRosterPanel: React.FC<{
  party: PartyDto;
  maps: PartyMapDto[];
  openMap: PartyMapDto;
  onPlace: (payload: RosterDragPayload) => void;
  onFocusToken: (mapId: string, tokenId: string) => void;
  onCreateNpc: (disposition: 'hostile' | 'friendly') => void;
}> = ({ party, maps, openMap, onPlace, onFocusToken, onCreateNpc }) => {
  const [propName, setPropName] = useState('');

  // Locate where each hero and NPC currently stands across all maps of the party.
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

  return (
    <div className="flex flex-col gap-5">
      <p className="text-xs text-ink-faint">
        Перетащите фишку на клетку или нажмите «+», чтобы поставить в точку входа.
      </p>

      {/* Party heroes */}
      <section className="flex flex-col gap-2">
        <SectionTitle>Отряд ({party.heroes.length})</SectionTitle>
        {party.heroes.length === 0 ? (
          <p className="text-xs text-ink-faint">За столом пока нет героев.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {party.heroes.map((hero) => {
              const where = heroToken.get(hero.id);
              const payload: RosterDragPayload = { kind: 'hero', heroId: hero.id };
              return (
                <li
                  key={hero.id}
                  draggable
                  onDragStart={startDrag(payload)}
                  className="flex cursor-grab items-center gap-2.5 rounded border border-line/60 bg-inset/50 px-2.5 py-1.5 hover:border-frame/70 active:cursor-grabbing"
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
                  <Button size="sm" variant="ghost" onClick={() => onPlace(payload)} title="Поставить на карту">
                    +
                  </Button>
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
          <ul className="flex flex-col gap-1.5">
            {enemies.map((npc) => {
              const where = npcToken.get(npc.id);
              const payload: RosterDragPayload = { kind: 'npc', npcId: npc.id };
              return (
                <li
                  key={npc.id}
                  draggable
                  onDragStart={startDrag(payload)}
                  className="flex cursor-grab items-center gap-2.5 rounded border border-line/60 bg-inset/50 px-2.5 py-1.5 hover:border-danger/60 active:cursor-grabbing"
                >
                  <span className="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-full border border-danger/70 bg-surface text-xs font-semibold text-ink">
                    {npc.portraitAssetId ? (
                      <img src={assetUrl(npc.portraitAssetId)} alt="" className="h-full w-full object-cover" />
                    ) : (
                      npc.name[0]?.toUpperCase()
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-ink">{npc.name}</div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] tabular-nums text-ink-faint">
                        {npc.currentHP}/{npc.maxHP} ХП
                      </span>
                      {renderPlaceBadge(where)}
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => onPlace(payload)} title="Поставить на карту">
                    +
                  </Button>
                </li>
              );
            })}
          </ul>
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
          <ul className="flex flex-col gap-1.5">
            {allies.map((npc) => {
              const where = npcToken.get(npc.id);
              const payload: RosterDragPayload = { kind: 'npc', npcId: npc.id };
              return (
                <li
                  key={npc.id}
                  draggable
                  onDragStart={startDrag(payload)}
                  className="flex cursor-grab items-center gap-2.5 rounded border border-line/60 bg-inset/50 px-2.5 py-1.5 hover:border-success/60 active:cursor-grabbing"
                >
                  <span className="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-full border border-success/70 bg-surface text-xs font-semibold text-ink">
                    {npc.portraitAssetId ? (
                      <img src={assetUrl(npc.portraitAssetId)} alt="" className="h-full w-full object-cover" />
                    ) : (
                      npc.name[0]?.toUpperCase()
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-ink">{npc.name}</div>
                    {renderPlaceBadge(where)}
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => onPlace(payload)} title="Поставить на карту">
                    +
                  </Button>
                </li>
              );
            })}
          </ul>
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
