import React, { useState } from 'react';
import { npcMinHP, type CombatantDto, type PartyDto, type PartyNpcDto } from '@itd/schema';
import { assetUrl } from '../../data/api/client';
import { usePartyStore } from '../../store/usePartyStore';
import { GameIcon } from '../../ui/GameIcon';
import { IconCombat, IconPrev } from '../../ui/icons';
import { Button, IconButton, Meter } from '../../ui/primitives';
import { InitiativeDialog } from '../party/InitiativeDialog';
import { NpcFightDialog } from '../party/NpcFightDialog';
import { actsByDex, initiativeBonusOf, isCocFight, npcFirearmReady } from '../party/partyView';
import { QuickHpControl } from './TokenInspector';

/**
 * Left-sidebar "Бой" tab inside the master's map editor: displays the live initiative order,
 * round/turn controls, and clickable combatant cards that focus the token on the map and let the
 * master deal damage or heal both NPCs and heroes right on the spot.
 */
export const MapCombatSidebar: React.FC<{
  party: PartyDto;
  onStartCombat: () => void;
  onMassDamage: () => void;
  onFocusCombatant: (combatant: CombatantDto) => void;
}> = ({ party, onStartCombat, onMassDamage, onFocusCombatant }) => {
  const store = usePartyStore.getState();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingInit, setEditingInit] = useState<CombatantDto | null>(null);
  const [npcSheet, setNpcSheet] = useState<PartyNpcDto | null>(null);

  const fight = party.combat;
  const coc = isCocFight(party);

  if (!fight) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-8 text-center">
        <IconCombat width={32} height={32} className="text-frame-bright/80" />
        <p className="text-xs text-ink-faint">Бой сейчас не идёт.</p>
        {party.sessionStartedAt ? (
          <Button size="sm" variant="primary" onClick={onStartCombat}>
            Начать бой
          </Button>
        ) : (
          <p className="text-[11px] text-ink-faint">Откройте сессию на столе партии, чтобы начать бой.</p>
        )}
      </div>
    );
  }

  const rolling = fight.phase === 'initiative';
  const npcsWaiting = fight.combatants.some((c) => c.kind === 'npc' && c.initiative === null);
  const sorted = [...fight.combatants].sort((a, b) => (b.initiative ?? -999) - (a.initiative ?? -999));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-3 py-3">
      {/* Round & turn controls */}
      <div className="flex flex-col gap-2 rounded border border-line/70 bg-inset/60 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="ui-display text-sm text-frame-bright">
            {rolling ? (coc ? 'Порядок хода' : 'Инициатива') : `Раунд ${fight.round}`}
          </span>
          <Button size="sm" variant="ghost" className="text-danger" onClick={() => void store.endCombat(party.id)}>
            Завершить
          </Button>
        </div>

        {rolling ? (
          <div className="flex flex-col gap-1.5">
            {npcsWaiting && (
              <Button size="sm" variant="secondary" onClick={() => void store.rollNpcInitiative(party.id)}>
                {coc ? 'НПС по ЛВК' : 'Бросить за НПС'}
              </Button>
            )}
            <Button size="sm" variant="primary" onClick={() => void store.beginRounds(party.id)}>
              Начать раунд
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <IconButton
                size={30}
                label="Предыдущий ход"
                onClick={() => void store.previousTurn(party.id, fight.currentCombatantId)}
              >
                <IconPrev width={15} height={15} />
              </IconButton>
              <Button
                size="sm"
                variant="primary"
                className="flex-1"
                onClick={() => void store.nextTurn(party.id, fight.currentCombatantId)}
              >
                Следующий ход
              </Button>
            </div>
            <Button size="sm" variant="ghost" onClick={onMassDamage}>
              Массовый урон
            </Button>
          </div>
        )}
      </div>

      {/* Initiative list */}
      <ul className="ui-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
        {sorted.map((c) => {
          const isCurrent = !rolling && fight.currentCombatantId === c.id;
          const isExpanded = expandedId === c.id;
          const npc = c.kind === 'npc' ? (party.npcs ?? []).find((n) => n.id === c.refId) : undefined;
          const hero = c.kind === 'hero' ? party.heroes.find((h) => h.id === c.refId) : undefined;
          const vitals = c.vitals;
          const down = vitals ? vitals.currentHP <= 0 : false;
          const sideBorder =
            c.kind === 'hero'
              ? 'border-frame-bright/70'
              : npc?.disposition === 'friendly'
                ? 'border-success/70'
                : 'border-danger/70';

          return (
            <li
              key={c.id}
              className={`flex flex-col gap-2 rounded border p-2 transition ${
                isCurrent
                  ? 'border-frame-bright bg-frame/15 shadow-sm'
                  : 'border-line/60 bg-inset/50 hover:border-frame/60'
              } ${down ? 'opacity-65' : ''}`}
            >
              <div
                className="flex cursor-pointer items-center gap-2"
                onClick={() => {
                  setExpandedId(isExpanded ? null : c.id);
                  onFocusCombatant(c);
                }}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingInit(c);
                  }}
                  title="Изменить инициативу"
                  className="grid h-7 w-7 shrink-0 place-items-center rounded border border-line/80 bg-surface text-xs font-bold tabular-nums text-frame-bright hover:border-frame-bright"
                >
                  {c.initiative !== null ? c.initiative : '—'}
                </button>
                <span
                  className={`grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-full border bg-surface text-xs font-semibold text-ink ${sideBorder}`}
                >
                  {c.portrait ? (
                    <img src={assetUrl(c.portrait)} alt="" className="h-full w-full object-cover" />
                  ) : (
                    c.name[0]?.toUpperCase()
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <span className="truncate text-xs font-medium text-ink">{c.name}</span>
                    {isCurrent && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-frame-bright" />}
                  </div>
                  {vitals && (
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] tabular-nums text-ink-faint">
                      <span>
                        {vitals.currentHP}/{vitals.maxHP}
                        {vitals.tempHP > 0 ? `+${vitals.tempHP}` : ''} ХП
                      </span>
                      <span>· КД {vitals.armorClass}</span>
                      {c.moved > 0 && <span>· {c.moved} фт</span>}
                    </div>
                  )}
                </div>
                {npc && (
                  <IconButton
                    size={24}
                    label="Карточка НПС"
                    className="shrink-0 text-ink-faint hover:text-ink"
                    onClick={(e) => {
                      e.stopPropagation();
                      setNpcSheet(npc);
                    }}
                  >
                    <GameIcon name="crossed-swords" kind="item" size={13} />
                  </IconButton>
                )}
              </div>

              {vitals && !isExpanded && (
                <Meter value={Math.max(0, vitals.currentHP)} max={Math.max(1, vitals.maxHP)} extra={vitals.tempHP} tone="hp" height={4} label="Хиты" />
              )}

              {isExpanded && vitals && (
                <QuickHpControl
                  currentHP={vitals.currentHP}
                  maxHP={vitals.maxHP}
                  tempHP={vitals.tempHP}
                  armorClass={vitals.armorClass}
                  onDelta={(delta) => {
                    if (hero) {
                      void store.adjustHeroHp(party.id, hero.id, { delta });
                    } else if (npc) {
                      const floor = npcMinHP(coc || Boolean(npc.coc));
                      const nextHP = Math.max(floor, Math.min(npc.maxHP, npc.currentHP + delta));
                      if (nextHP !== npc.currentHP) void store.updateNpc(party.id, npc.id, { currentHP: nextHP });
                    }
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>

      <InitiativeDialog
        key={editingInit?.id ?? 'none'}
        partyId={party.id}
        setting={party.setting}
        combatant={editingInit}
        bonus={editingInit ? initiativeBonusOf(party, editingInit) : null}
        byDex={actsByDex(party, editingInit)}
        firearmReady={npcFirearmReady(party, editingInit)}
        canRemove
        onClose={() => setEditingInit(null)}
      />

      {npcSheet && (
        <NpcFightDialog
          open
          party={party}
          npc={party.npcs?.find((n) => n.id === npcSheet.id) ?? npcSheet}
          onInitiative={() => {
            const comb = fight.combatants.find((x) => x.kind === 'npc' && x.refId === npcSheet.id);
            setNpcSheet(null);
            if (comb) setEditingInit(comb);
          }}
          onClose={() => setNpcSheet(null)}
        />
      )}
    </div>
  );
};
