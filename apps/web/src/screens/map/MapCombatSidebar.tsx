import React, { useState } from 'react';
import { CONDITIONS } from '@itd/game-logic';
import { npcMinHP, type CombatantDto, type PartyDto, type PartyNpcDto } from '@itd/schema';
import { assetUrl } from '../../data/api/client';
import { usePartyStore } from '../../store/usePartyStore';
import { ConfirmDialog, Dialog } from '../../ui/Dialog';
import { Switch } from '../../ui/forms';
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
  trackSpeed?: boolean;
  onToggleTrackSpeed?: (trackSpeed: boolean) => void;
  onStartCombat: () => void;
  onMassDamage: () => void;
  onFocusCombatant: (combatant: CombatantDto) => void;
}> = ({ party, trackSpeed = true, onToggleTrackSpeed, onStartCombat, onMassDamage, onFocusCombatant }) => {
  const store = usePartyStore.getState();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingInit, setEditingInit] = useState<CombatantDto | null>(null);
  const [npcSheet, setNpcSheet] = useState<PartyNpcDto | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [pickHeroes, setPickHeroes] = useState<string[]>([]);
  const [pickNpcs, setPickNpcs] = useState<string[]>([]);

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
          <Button size="sm" variant="ghost" className="text-danger" onClick={() => setConfirmEnd(true)}>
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
            <div className="flex gap-1.5">
              <Button size="sm" variant="ghost" className="flex-1" onClick={onMassDamage}>
                Масс. урон
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="flex-1"
                onClick={() => {
                  setPickHeroes([]);
                  setPickNpcs([]);
                  setAddOpen(true);
                }}
              >
                + Участник
              </Button>
            </div>
          </div>
        )}
        {onToggleTrackSpeed && (
          <div className="border-t border-line/50 pt-1.5">
            <Switch
              checked={trackSpeed}
              onChange={onToggleTrackSpeed}
              label="Учёт шагов на карте"
            />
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
                <div className="flex flex-col gap-2">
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
                  {npc && (
                    <div className="flex flex-wrap gap-1">
                      {CONDITIONS.map((cond) => {
                        const active = npc.conditions.includes(cond.id);
                        return (
                          <button
                            key={cond.id}
                            type="button"
                            onClick={() => {
                              const next = active
                                ? npc.conditions.filter((x) => x !== cond.id)
                                : [...npc.conditions, cond.id];
                              void store.updateNpc(party.id, npc.id, { conditions: next });
                            }}
                            className={`rounded border px-1.5 py-0.5 text-[10px] transition ${
                              active
                                ? 'border-frame-bright bg-frame/25 text-ink'
                                : 'border-line/50 bg-bg/40 text-ink-faint hover:border-frame/60 hover:text-ink'
                            }`}
                          >
                            {cond.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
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

      <ConfirmDialog
        open={confirmEnd}
        title="Завершить бой?"
        message="Трекер инициативы и текущий раунд будут сброшены."
        confirmLabel="Завершить бой"
        danger
        setting={party.setting}
        onConfirm={() => {
          setConfirmEnd(false);
          void store.endCombat(party.id);
        }}
        onCancel={() => setConfirmEnd(false)}
      />

      <Dialog open={addOpen} onClose={() => setAddOpen(false)} title="Добавить участников в бой" setting={party.setting}>
        {(() => {
          const inHeroIds = new Set(fight.combatants.filter((c) => c.kind === 'hero').map((c) => c.refId));
          const inNpcIds = new Set(fight.combatants.filter((c) => c.kind === 'npc').map((c) => c.refId));
          const availHeroes = party.heroes.filter((h) => !inHeroIds.has(h.id));
          const availNpcs = (party.npcs ?? []).filter((n) => !inNpcIds.has(n.id));
          const toggle = (list: string[], id: string, setter: (v: string[]) => void) =>
            setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
          return (
            <div className="flex flex-col gap-4">
              {availHeroes.length === 0 && availNpcs.length === 0 ? (
                <p className="text-sm text-ink-faint">Все герои и НПС партии уже участвуют в бою.</p>
              ) : (
                <>
                  {availHeroes.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs uppercase tracking-wider text-ink-faint">Герои</span>
                      <div className="flex flex-wrap gap-1.5">
                        {availHeroes.map((h) => {
                          const picked = pickHeroes.includes(h.id);
                          return (
                            <Button
                              key={h.id}
                              size="sm"
                              variant={picked ? 'primary' : 'ghost'}
                              onClick={() => toggle(pickHeroes, h.id, setPickHeroes)}
                            >
                              {h.name}
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {availNpcs.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs uppercase tracking-wider text-ink-faint">НПС</span>
                      <div className="ui-scroll flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">
                        {availNpcs.map((n) => {
                          const picked = pickNpcs.includes(n.id);
                          return (
                            <Button
                              key={n.id}
                              size="sm"
                              variant={picked ? 'primary' : 'ghost'}
                              onClick={() => toggle(pickNpcs, n.id, setPickNpcs)}
                            >
                              {n.name}
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setAddOpen(false)}>
                  Отмена
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={pickHeroes.length === 0 && pickNpcs.length === 0}
                  onClick={async () => {
                    await store.addCombatants(party.id, { heroIds: pickHeroes, npcIds: pickNpcs });
                    setAddOpen(false);
                  }}
                >
                  Добавить ({pickHeroes.length + pickNpcs.length})
                </Button>
              </div>
            </div>
          );
        })()}
      </Dialog>
    </div>
  );
};
