import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ACTION_SLOTS,
  CONDITIONS,
  actionLimitsOf,
  activeFeaturesOf,
  activeFormOf,
  armorClassOf,
  attacksPerActionOf,
  experienceProgress,
  formatModifier,
  initiativeModifier,
  isDead,
  isStable,
  isStackable,
  itemQuantity,
  maxSanityOf,
  parseRangeFeet,
  rollsDeathSaves,
  setActionLimit,
  setSpentActions,
  speedHint,
  speedOf,
  spellBlocker,
  spentActionsOf,
  strikesLeft,
  totalCopper,
  totalMaxHP,
  type ActionSlot,
} from '@itd/game-logic';
import type { Character, Resource } from '@itd/schema';
import { useCharacterStore } from '../../store/useCharacterStore';
import { ACTION_TYPES } from '../../ui/actionTypes';
import { CharacterArt } from '../../ui/CharacterArt';
import { NumberField } from '../../ui/forms';
import { CONDITION_ICONS, CatalogIcon, GameIcon, tileStyle } from '../../ui/GameIcon';
import {
  IconAdvantage,
  IconAmmunition,
  IconArmor,
  IconCheck,
  IconCoins,
  IconDisadvantage,
  IconInventory,
  IconSpeed,
} from '../../ui/icons';
import { LevelReady } from '../../ui/ornaments';
import { Button, Panel, cx } from '../../ui/primitives';
import { longPress } from '../../ui/longPress';
import { locale } from '../../i18n';
import { useEndConcentration, useEndFeature } from '../sheet/Concentration';
import { useRollMode } from '../sheet/RollMode';
import { SaveMark } from '../sheet/parts/DeathSaves';
import { useSheetDialogs, type EntryKind } from '../sheet/dialogs/context';
import { useActs } from '../sheet/useActs';
import { useInventory } from '../sheet/useInventory';
import { ActionShape, SlotHint } from './Hotbar';
import { HudTip, useHudTip } from './HudTip';
import { SLOT_GROUPS, buildSlots, type Slot, type SlotGroup } from './slots';

interface CompactHint {
  key: string;
  title: string;
  lines: string[];
}

function useCompactHint(side: 'auto' | 'left' = 'auto') {
  const { tip, bind, hold } = useHudTip<CompactHint>();
  const view = (
    <HudTip
      rect={tip?.rect ?? null}
      tipKey={tip?.value.key ?? ''}
      width={240}
      side={side}
      className="text-center"
      hold={hold}
    >
      {tip && (
        <>
          <div className="ui-display text-base leading-tight text-ink">{tip.value.title}</div>
          {tip.value.lines.map((line, i) => (
            <div
              key={i}
              className={cx(
                'text-sm',
                i === tip.value.lines.length - 1 && tip.value.lines.length > 1
                  ? 'mt-2 text-[11px] text-ink-faint'
                  : 'mt-1 text-ink-muted',
              )}
            >
              {line}
            </div>
          ))}
        </>
      )}
    </HudTip>
  );
  return { bind, view };
}

/** Closes a floating compact popover on outside click or Escape. */
function useDismiss(open: boolean, ref: React.RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, ref, onClose]);
}

const ENTER = { duration: 0.4, ease: [0.22, 1, 0.36, 1] } as const;

/** Advantage / disadvantage toggle pair shared by compact popovers. */
const CompactRollMode: React.FC = () => {
  const chosen = useRollMode((s) => s.chosen);
  const choose = useRollMode((s) => s.choose);
  const options = [
    { value: 'advantage', Icon: IconAdvantage, tone: 'success', label: 'Преимущество' },
    { value: 'disadvantage', Icon: IconDisadvantage, tone: 'danger', label: 'Помеха' },
  ] as const;
  return (
    <div role="group" aria-label="Следующий бросок к20" className="grid grid-cols-2 gap-1.5">
      {options.map(({ value, Icon, tone, label }) => {
        const on = chosen === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={on}
            onClick={() => choose(on ? null : value)}
            className={cx(
              'flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs transition',
              on
                ? 'border-[rgb(var(--chip-tone)/0.75)] bg-[rgb(var(--chip-tone)/0.18)] text-ink'
                : 'border-line/70 bg-inset/60 text-ink-muted hover:border-frame/60 hover:text-ink',
            )}
            style={{ '--chip-tone': `var(--c-${tone})` } as React.CSSProperties}
          >
            <Icon width={14} height={14} style={{ color: `rgb(var(--c-${tone}))` }} />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
};

/* ==========================================================================
 * Bottom-Left: Fable Portrait Medallion + Wine Status Ribbon + Chest Drawer
 * ========================================================================== */
const PortraitCluster: React.FC<{
  character: Character;
  mapName?: string | null;
  dashed?: boolean;
  canDash?: boolean;
  remainingFeet?: number | null;
  onDash?: () => void;
  onOpenSheet: () => void;
}> = ({ character, mapName, dashed = false, canDash = false, remainingFeet = null, onDash, onOpenSheet }) => {
  const dialogs = useSheetDialogs();
  const endConcentration = useEndConcentration();
  const endFeature = useEndFeature();
  const { bind, view } = useCompactHint();
  const [bagOpen, setBagOpen] = useState(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const bagRef = useRef<HTMLDivElement>(null);
  useDismiss(bagOpen || speedOpen, bagRef, () => {
    setBagOpen(false);
    setSpeedOpen(false);
  });

  const down = character.currentHP <= 0;
  const form = activeFormOf(character);
  const activeFeatures = activeFeaturesOf(character);
  const conditions = character.conditions.map((id) => ({ id, condition: CONDITIONS.find((c) => c.id === id) }));
  const progress = experienceProgress(character.level, character.experience);
  const ammunition = character.inventory.filter((i) => i.type === 'ammunition' && isStackable(i));
  const arrows = ammunition.reduce((sum, i) => sum + itemQuantity(i), 0);
  const gold = totalCopper(character.currency) / 100;

  // Primary status ribbon above the nameplate (like Fable's wine-red "CRIMINAL" ribbon).
  const ribbon: { label: string; tone: 'wine' | 'accent'; onClick: () => void; hint: CompactHint } | null = down
    ? {
        label: isDead(character) ? 'Погиб' : isStable(character) ? 'Стабилен' : 'При смерти',
        tone: 'wine',
        onClick: () => dialogs.open({ kind: 'health' }),
        hint: {
          key: 'ribbon:down',
          title: 'Спасброски от смерти',
          lines: [
            `Успехов ${character.deathSaves?.successes ?? 0} из 3 · провалов ${character.deathSaves?.failures ?? 0} из 3`,
            'Нажмите: бросок и отметки',
          ],
        },
      }
    : conditions.length > 0
      ? {
          label:
            conditions.length === 1
              ? (conditions[0]!.condition?.name ?? conditions[0]!.id)
              : `${conditions[0]!.condition?.name ?? conditions[0]!.id} +${conditions.length - 1}`,
          tone: 'wine',
          onClick: () => dialogs.open({ kind: 'body' }),
          hint: {
            key: 'ribbon:cond',
            title: 'Состояния',
            lines: [...conditions.map((c) => c.condition?.name ?? c.id), 'Нажмите: тело и состояния'],
          },
        }
      : character.concentratingOn
        ? {
            label: `Концентрация · ${character.concentratingOn.name}`,
            tone: 'accent',
            onClick: () => endConcentration('по желанию'),
            hint: {
              key: 'ribbon:conc',
              title: `Концентрация: ${character.concentratingOn.name}`,
              lines: ['Урон требует спасброска Телосложения', 'Нажмите, чтобы прекратить'],
            },
          }
        : activeFeatures.length > 0
          ? {
              label: activeFeatures[0]!.name,
              tone: 'accent',
              onClick: () => endFeature(activeFeatures[0]!.id, activeFeatures[0]!.name),
              hint: {
                key: 'ribbon:feat',
                title: `Действует: ${activeFeatures[0]!.name}`,
                lines: ['Нажмите, чтобы прекратить'],
              },
            }
          : null;

  return (
    <motion.div
      ref={bagRef}
      className="ui-chud-left pointer-events-auto"
      initial={{ opacity: 0, x: -20, y: 12 }}
      animate={{ opacity: 1, x: 0, y: 0 }}
      transition={ENTER}
    >
      {/* Status ribbon + Hero nameplate sitting directly above the circular portrait */}
      <div className="ui-chud-identity">
        <AnimatePresence>
          {ribbon && (
            <motion.button
              key={ribbon.label}
              type="button"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.18 }}
              onClick={ribbon.onClick}
              className={cx('ui-chud-ribbon', ribbon.tone === 'accent' && 'ui-chud-ribbon--accent')}
              {...bind(ribbon.hint)}
            >
              <span className="truncate">{ribbon.label}</span>
            </motion.button>
          )}
        </AnimatePresence>

        <div className="ui-chud-nameplate">
          <button
            type="button"
            onClick={onOpenSheet}
            className="ui-chud-emblem"
            aria-label="Открыть лист персонажа"
            title="Открыть лист персонажа"
          >
            <CatalogIcon id="fb:star" size={14} />
          </button>
          <button
            type="button"
            onClick={onOpenSheet}
            className="ui-chud-name"
            title="Открыть лист персонажа"
          >
            <span className="ui-display truncate">{character.name}</span>
            {mapName && <span className="ui-chud-sub truncate">{mapName}</span>}
          </button>
        </div>
      </div>

      {/* Circular portrait medallion (replacing Fable's minimap) + 4-o'clock chest button */}
      <div className="ui-chud-medallion-row">
        <div
          className={cx(
            'ui-chud-portrait',
            down && 'ui-chud-portrait--down',
            character.tempHP > 0 && 'ui-chud-portrait--shielded',
          )}
        >
          <button
            type="button"
            onClick={() => dialogs.open({ kind: 'body' })}
            className="ui-chud-portrait__frame"
            aria-label="Тело и состояния"
            {...bind({ key: 'body', title: 'Тело и состояния', lines: ['Раны, состояния, защита'] })}
          >
            <CharacterArt
              source={character}
              kind="portrait"
              className="h-full w-full transition-transform duration-500 hover:scale-105"
            />
          </button>

          {/* Secondary active markers along the top-right rim so concentration/features stay one click away even with conditions */}
          <div className="ui-chud-portrait__orbit">
            {character.concentratingOn && ribbon?.hint.key !== 'ribbon:conc' && (
              <button
                type="button"
                onClick={() => endConcentration('по желанию')}
                className="ui-chud-orbit-chip"
                style={{ color: 'rgb(var(--c-accent))' }}
                aria-label={`Прекратить концентрацию: ${character.concentratingOn.name}`}
                {...bind({
                  key: 'orbit:conc',
                  title: `Концентрация: ${character.concentratingOn.name}`,
                  lines: ['Нажмите, чтобы прекратить'],
                })}
              >
                <CatalogIcon id="psychic-waves" size={14} />
              </button>
            )}
            {activeFeatures.slice(0, 2).map((ability) => (
              <button
                key={ability.id}
                type="button"
                onClick={() => endFeature(ability.id, ability.name)}
                className="ui-chud-orbit-chip"
                style={{ color: 'rgb(var(--c-accent))' }}
                aria-label={`Прекратить: ${ability.name}`}
                {...bind({
                  key: `orbit:f:${ability.id}`,
                  title: `Действует: ${ability.name}`,
                  lines: ['Нажмите, чтобы прекратить'],
                })}
              >
                <GameIcon name={ability.iconName} kind="ability" size={14} />
              </button>
            ))}
            {conditions.slice(0, 2).map(({ id, condition }) => (
              <button
                key={id}
                type="button"
                onClick={() => dialogs.open({ kind: 'body' })}
                className="ui-chud-orbit-chip ui-chud-orbit-chip--danger"
                aria-label={condition?.name ?? id}
                {...bind({
                  key: `orbit:c:${id}`,
                  title: condition?.name ?? id,
                  lines: ['Нажмите: тело и состояния'],
                })}
              >
                <CatalogIcon id={CONDITION_ICONS[id] ?? 'terror'} size={14} />
              </button>
            ))}
          </div>

          {form && (
            <span
              className="ui-chud-portrait__form"
              aria-label={form.name}
              {...bind({ key: 'form', title: form.name, lines: ['Звериный облик'] })}
            >
              <GameIcon name={form.iconName} kind="ability" size={16} />
            </span>
          )}

          {character.tempHP > 0 && (
            <span className="ui-chud-portrait__temp" title="Временные хиты">
              +{character.tempHP}
            </span>
          )}

          {down && rollsDeathSaves(character) && !isDead(character) && (
            <button
              type="button"
              onClick={() => dialogs.open({ kind: 'health' })}
              className="ui-chud-portrait__deaths"
              aria-label="Спасброски от смерти"
            >
              <span className="flex gap-0.5">
                {[1, 2, 3].map((m) => (
                  <SaveMark key={m} size={10} tone="success" on={m <= (character.deathSaves?.successes ?? 0)} />
                ))}
              </span>
              <span className="flex gap-0.5">
                {[1, 2, 3].map((m) => (
                  <SaveMark key={m} size={10} tone="danger" on={m <= (character.deathSaves?.failures ?? 0)} />
                ))}
              </span>
            </button>
          )}
        </div>

        {/* Floating Chest button at 4 o'clock + AC & Speed stat pills beside it */}
        <div className="ui-chud-left-tools">
          <button
            type="button"
            onClick={() => setBagOpen((v) => !v)}
            aria-expanded={bagOpen}
            aria-label="Кошелёк, опыт и снаряжение"
            className={cx('ui-chud-chest', bagOpen && 'ui-chud-chest--open')}
            {...bind({
              key: 'chest',
              title: 'Снаряжение и герой',
              lines: [
                `Золото: ${Math.floor(gold)} зм${ammunition.length > 0 ? ` · Боеприпасы: ${arrows}` : ''}`,
                'Нажмите, чтобы открыть',
              ],
            })}
          >
            <IconInventory width={20} height={20} />
            {progress.canLevelUp && <span className="ui-chud-chest__dot" aria-hidden />}
          </button>

          <button
            type="button"
            onClick={() => dialogs.open({ kind: 'armor' })}
            aria-label={`Класс брони: ${armorClassOf(character)}`}
            className="ui-chud-stat-pill"
            {...bind({
              key: 'left:ac',
              title: `Класс брони · ${armorClassOf(character)}`,
              lines: ['Нажмите, чтобы изменить'],
            })}
          >
            <IconArmor width={16} height={16} className="text-frame-bright" />
            <span className="ui-display ui-numeric text-sm text-ink">{armorClassOf(character)}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setBagOpen(false);
              setSpeedOpen((v) => !v);
            }}
            aria-label={`Скорость: ${remainingFeet ?? (dashed ? speedOf(character) * 2 : speedOf(character))}`}
            className={cx('ui-chud-stat-pill', dashed && 'ring-1 ring-accent')}
            {...bind({
              key: 'left:speed',
              title: dashed
                ? `Рывок · ${remainingFeet ?? speedOf(character) * 2} фт`
                : `Скорость · ${remainingFeet ?? speedOf(character)} фт`,
              lines: [speedHint(character), 'Нажмите для рывка'],
            })}
          >
            <IconSpeed width={15} height={15} className={dashed ? 'text-accent' : 'text-frame-bright'} />
            <span className={cx('ui-display ui-numeric text-sm', dashed ? 'text-accent' : 'text-ink')}>
              {remainingFeet ?? (dashed ? speedOf(character) * 2 : speedOf(character))}
            </span>
          </button>
        </div>
      </div>

      {/* Speed & Dash popover above the portrait */}
      <AnimatePresence>
        {speedOpen && (
          <motion.div
            className="ui-chud-popover ui-chud-popover--left"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: 0.16 }}
          >
            <Panel className="flex w-64 flex-col gap-2.5 p-3 shadow-2xl">
              <div className="flex items-baseline justify-between gap-2">
                <span className="ui-display text-sm text-ink">Скорость</span>
                <span className="ui-numeric text-sm font-semibold text-frame-bright">
                  {remainingFeet !== null
                    ? `осталось ${remainingFeet} фт`
                    : `${dashed ? speedOf(character) * 2 : speedOf(character)} фт`}
                </span>
              </div>
              <p className="text-xs text-ink-muted">{speedHint(character)}</p>
              {dashed ? (
                <div className="rounded border border-accent/50 bg-accent/15 px-2.5 py-1.5 text-center text-xs font-medium text-ink">
                  Рывок активен (×2)
                </div>
              ) : canDash && onDash ? (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    onDash();
                    setSpeedOpen(false);
                  }}
                >
                  Совершить рывок (×2 · {speedOf(character) * 2} фт)
                </Button>
              ) : (
                <p className="text-[11px] text-ink-faint">Рывок доступен в ваш ход в бою.</p>
              )}
            </Panel>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Quick drawer popover above the portrait */}
      <AnimatePresence>
        {bagOpen && (
          <motion.div
            className="ui-chud-popover ui-chud-popover--left"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: 0.16 }}
          >
            <Panel className="w-[18.5rem] space-y-3 p-3.5 shadow-2xl">
              <div className="flex items-center justify-between border-b border-line/60 pb-2">
                <span className="ui-display text-sm text-frame-bright">Снаряжение и герой</span>
                <button
                  type="button"
                  onClick={() => {
                    setBagOpen(false);
                    onOpenSheet();
                  }}
                  className="text-xs text-ink-muted transition hover:text-ink"
                >
                  Лист →
                </button>
              </div>

              <CompactRollMode />

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBagOpen(false);
                    dialogs.open({ kind: 'currency' });
                  }}
                  className="flex items-center gap-2 rounded-md border border-line/60 bg-inset/60 px-2.5 py-2 text-left transition hover:border-frame/60"
                >
                  <IconCoins width={18} height={18} className="shrink-0 text-xp" />
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">Кошелёк</div>
                    <div className="ui-numeric truncate text-sm text-ink">
                      {gold.toLocaleString(locale, { maximumFractionDigits: 1 })} зм
                    </div>
                  </div>
                </button>

                {ammunition.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setBagOpen(false);
                      dialogs.open({ kind: 'item', id: ammunition[0]!.id });
                    }}
                    className="flex items-center gap-2 rounded-md border border-line/60 bg-inset/60 px-2.5 py-2 text-left transition hover:border-frame/60"
                  >
                    <IconAmmunition width={18} height={18} className="shrink-0 text-frame-bright" />
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">Припасы</div>
                      <div className="ui-numeric truncate text-sm text-ink">{arrows}</div>
                    </div>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setBagOpen(false);
                      dialogs.open({ kind: 'body' });
                    }}
                    className="flex items-center gap-2 rounded-md border border-line/60 bg-inset/60 px-2.5 py-2 text-left transition hover:border-frame/60"
                  >
                    <IconArmor width={18} height={18} className="shrink-0 text-frame-bright" />
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">Состояния</div>
                      <div className="truncate text-sm text-ink">
                        {conditions.length > 0 ? `${conditions.length} акт.` : 'В норме'}
                      </div>
                    </div>
                  </button>
                )}
              </div>

              {/* Slim Experience progress inside drawer */}
              <button
                type="button"
                onClick={() => {
                  setBagOpen(false);
                  dialogs.open({ kind: 'experience' });
                }}
                className="group block w-full space-y-1.5 rounded-md border border-line/50 bg-inset/50 px-2.5 py-2 text-left transition hover:border-frame/60"
              >
                <div className="flex items-baseline justify-between text-xs">
                  <span className="text-ink-muted">
                    Опыт · <strong className="ui-numeric text-frame-bright">{character.level} ур.</strong>
                  </span>
                  <span className="tabular-nums text-ink-faint">
                    {character.experience.toLocaleString(locale)}
                    {!progress.isMaxLevel && ` / ${progress.nextLevelXP.toLocaleString(locale)}`}
                  </span>
                </div>
                <span className="relative block">
                  <span className="ui-hud-xp">
                    <motion.span
                      className="ui-hud-xp__fill"
                      animate={{ width: `${Math.min(progress.progress, 100)}%` }}
                      transition={{ duration: 0.5 }}
                    />
                  </span>
                  {progress.canLevelUp && <LevelReady />}
                </span>
              </button>
            </Panel>
          </motion.div>
        )}
      </AnimatePresence>

      {view}
    </motion.div>
  );
};

/* ==========================================================================
 * Bottom-Center: 10-Slot Quick Strip + Action Pips + Fable Health Bar + Level
 * ========================================================================== */
const CENTER_SLOT_COUNT = 10;

interface CenterPin {
  kind: EntryKind;
  id: string;
}

interface CatalogEntry {
  kind: EntryKind;
  id: string;
  name: string;
  subtitle: string;
  iconName?: string;
  iconKind: 'attack' | 'ability' | 'spell' | 'item' | 'resource';
  color?: string;
}

const ENTRY_FILTERS: { id: 'all' | EntryKind; label: string }[] = [
  { id: 'all', label: 'Все' },
  { id: 'attack', label: 'Атаки' },
  { id: 'ability', label: 'Умения' },
  { id: 'spell', label: 'Магия' },
  { id: 'trait', label: 'Черты' },
  { id: 'item', label: 'Вещи' },
  { id: 'resource', label: 'Ресурсы' },
];

const centerStorageKey = (characterId: string) => `itd.combat.compactCenter.${characterId}`;

function readCenterPins(characterId: string): (CenterPin | null)[] {
  try {
    const raw = localStorage.getItem(centerStorageKey(characterId));
    if (!raw) return Array<CenterPin | null>(CENTER_SLOT_COUNT).fill(null);
    const parsed = JSON.parse(raw) as (CenterPin | null)[];
    return Array.from({ length: CENTER_SLOT_COUNT }, (_, i) => parsed[i] ?? null);
  } catch {
    return Array<CenterPin | null>(CENTER_SLOT_COUNT).fill(null);
  }
}

const CenterQuickStrip: React.FC<{ character: Character }> = ({ character }) => {
  const dialogs = useSheetDialogs();
  const { bind, view } = useCompactHint();
  const [pins, setPins] = useState<(CenterPin | null)[]>(() => readCenterPins(character.id));
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [filter, setFilter] = useState<'all' | EntryKind>('all');
  const [query, setQuery] = useState('');
  const stripRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPins(readCenterPins(character.id));
  }, [character.id]);

  useDismiss(editingIdx !== null, stripRef, () => setEditingIdx(null));

  const persist = (next: (CenterPin | null)[]) => {
    setPins(next);
    try {
      localStorage.setItem(centerStorageKey(character.id), JSON.stringify(next));
    } catch {
      // Ignore storage limits.
    }
  };

  const allEntries = useMemo<CatalogEntry[]>(() => {
    const list: CatalogEntry[] = [];
    for (const a of character.attacks) {
      list.push({
        kind: 'attack',
        id: a.id,
        name: a.name,
        subtitle: `Атака · ${ACTION_TYPES[a.actionType].short}`,
        iconName: a.iconName,
        iconKind: 'attack',
        color: a.color,
      });
    }
    for (const ab of character.abilities) {
      list.push({
        kind: 'ability',
        id: ab.id,
        name: ab.name,
        subtitle: ab.actionType === 'passive' ? 'Пассивная способность' : `Способность · ${ACTION_TYPES[ab.actionType].short}`,
        iconName: ab.iconName,
        iconKind: 'ability',
        color: ab.color,
      });
    }
    for (const sp of character.spells) {
      list.push({
        kind: 'spell',
        id: sp.id,
        name: sp.name,
        subtitle: sp.level === 0 ? 'Заговор' : `Заклинание · ${sp.level} круг`,
        iconName: sp.iconName,
        iconKind: 'spell',
        color: sp.color,
      });
    }
    for (const tr of character.traits) {
      list.push({
        kind: 'trait',
        id: tr.id,
        name: tr.name,
        subtitle: 'Черта / особенность',
        iconName: tr.iconName,
        iconKind: 'ability',
      });
    }
    for (const it of character.inventory) {
      list.push({
        kind: 'item',
        id: it.id,
        name: it.name,
        subtitle: 'Предмет',
        iconName: it.iconName,
        iconKind: 'item',
        color: it.color,
      });
    }
    for (const res of character.resources) {
      list.push({
        kind: 'resource',
        id: res.id,
        name: res.name,
        subtitle: `Ресурс · ${res.current}/${res.max}`,
        iconName: res.iconName,
        iconKind: 'resource',
        color: res.color,
      });
    }
    return list;
  }, [character]);

  const byKey = useMemo(() => new Map(allEntries.map((e) => [`${e.kind}:${e.id}`, e])), [allEntries]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return allEntries.filter((e) => {
      if (filter !== 'all' && e.kind !== filter) return false;
      if (needle && !e.name.toLowerCase().includes(needle) && !e.subtitle.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [allEntries, filter, query]);

  const assignPin = (index: number, entry: CatalogEntry | null) => {
    const next = [...pins];
    next[index] = entry ? { kind: entry.kind, id: entry.id } : null;
    persist(next);
    setEditingIdx(null);
  };

  return (
    <div ref={stripRef} className="ui-chud-quickbar" aria-label="Быстрые иконки персонажа">
      {pins.map((pin, idx) => {
        const entry = pin ? byKey.get(`${pin.kind}:${pin.id}`) : undefined;
        const active = editingIdx === idx;
        if (!entry) {
          return (
            <button
              key={idx}
              type="button"
              onClick={() => setEditingIdx(active ? null : idx)}
              onContextMenu={(e) => {
                e.preventDefault();
                setEditingIdx(active ? null : idx);
              }}
              aria-label={`Слот ${idx + 1}: добавить иконку`}
              className={cx('ui-chud-qslot ui-chud-qslot--empty', active && 'ui-chud-qslot--picking')}
              {...bind({
                key: `qslot:empty:${idx}`,
                title: `Слот ${idx + 1}`,
                lines: ['Нажмите, чтобы добавить действие, умение, черту или предмет'],
              })}
            >
              <span className="text-xs opacity-50">+</span>
            </button>
          );
        }
        return (
          <button
            key={idx}
            type="button"
            onClick={() => dialogs.open({ kind: entry.kind, id: entry.id })}
            onContextMenu={(e) => {
              e.preventDefault();
              setEditingIdx(active ? null : idx);
            }}
            aria-label={entry.name}
            className={cx('ui-chud-qslot', active && 'ui-chud-qslot--picking')}
            style={tileStyle(entry.color)}
            {...bind({
              key: `qslot:${idx}:${entry.kind}:${entry.id}`,
              title: entry.name,
              lines: [entry.subtitle, 'ЛКМ — подробности · ПКМ — заменить'],
            })}
          >
            <GameIcon name={entry.iconName} kind={entry.iconKind} size={24} className="ui-chud-orb__icon" />
          </button>
        );
      })}

      <AnimatePresence>
        {editingIdx !== null && (
          <motion.div
            className="ui-chud-popover ui-chud-popover--center"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: 0.15 }}
          >
            <Panel className="w-[24rem] p-3 shadow-2xl">
              <div className="mb-2 flex items-center justify-between gap-2 border-b border-line/60 pb-2">
                <span className="ui-display text-sm text-frame-bright">
                  Слот {editingIdx + 1} · выбрать элемент
                </span>
                {pins[editingIdx] && (
                  <button
                    type="button"
                    onClick={() => assignPin(editingIdx, null)}
                    className="text-xs text-ink-faint transition hover:text-danger"
                  >
                    Убрать
                  </button>
                )}
              </div>

              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Поиск по названию…"
                className="ui-input mb-2 h-8 w-full py-0 text-xs"
              />

              <div className="mb-2 flex flex-wrap gap-1">
                {ENTRY_FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={cx(
                      'rounded px-2 py-0.5 text-[11px] transition',
                      filter === f.id
                        ? 'border border-frame/70 bg-accent/20 text-frame-bright'
                        : 'border border-transparent text-ink-muted hover:text-ink',
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="ui-scroll max-h-[15rem] space-y-1 overflow-y-auto pr-0.5">
                {filtered.map((entry) => {
                  const isCurrent =
                    pins[editingIdx]?.kind === entry.kind && pins[editingIdx]?.id === entry.id;
                  return (
                    <button
                      key={`${entry.kind}:${entry.id}`}
                      type="button"
                      onClick={() => assignPin(editingIdx, entry)}
                      className={cx(
                        'flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left transition',
                        isCurrent
                          ? 'border-frame-bright/70 bg-accent/15'
                          : 'border-line/40 bg-inset/50 hover:border-frame/60',
                      )}
                    >
                      <span
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-frame/60 bg-surface/80"
                        style={tileStyle(entry.color)}
                      >
                        <GameIcon name={entry.iconName} kind={entry.iconKind} size={17} className="ui-hud-slot__icon" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-xs text-ink">
                          <span className="truncate">{entry.name}</span>
                          {isCurrent && <IconCheck width={12} height={12} className="shrink-0 text-frame-bright" />}
                        </span>
                        <span className="block truncate text-[10px] text-ink-faint">{entry.subtitle}</span>
                      </span>
                    </button>
                  );
                })}
                {filtered.length === 0 && (
                  <p className="py-4 text-center text-xs text-ink-faint">Ничего не нашлось</p>
                )}
              </div>
            </Panel>
          </motion.div>
        )}
      </AnimatePresence>

      {view}
    </div>
  );
};

const VitalsCluster: React.FC<{ character: Character }> = ({ character }) => {
  const updateCharacter = useCharacterStore((s) => s.updateCharacter);
  const dialogs = useSheetDialogs();
  const { bind, view } = useCompactHint();
  const [editingActions, setEditingActions] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);
  useDismiss(editingActions, actionsRef, () => setEditingActions(false));

  const limits = actionLimitsOf(character);
  const spent = spentActionsOf(character);
  const maxHP = totalMaxHP(character);
  const maxSanity = maxSanityOf(character);
  const progress = experienceProgress(character.level, character.experience);
  const hpTotal = Math.max(maxHP + (character.maxHPReduction ?? 0), 1);
  const hpPct = Math.max(0, Math.min(100, (character.currentHP / hpTotal) * 100));
  const tempPct = Math.max(0, Math.min(100 - hpPct, (character.tempHP / hpTotal) * 100));
  const lostPct = Math.max(0, Math.min(100, ((character.maxHPReduction ?? 0) / hpTotal) * 100));
  const hpLow = character.currentHP <= 0 || character.currentHP / Math.max(maxHP, 1) < 0.25;

  const sanityPct = maxSanity > 0 ? Math.max(0, Math.min(100, (character.sanity / maxSanity) * 100)) : 0;
  const sanityLow = maxSanity > 0 && (character.sanity <= 0 || character.sanity / maxSanity < 0.25);

  const toggleAction = (slot: ActionSlot, index: number) =>
    updateCharacter((doc) =>
      setSpentActions(doc, slot, index < spentActionsOf(doc)[slot] ? index : index + 1),
    );

  return (
    <motion.div
      className="ui-chud-center pointer-events-auto"
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...ENTER, delay: 0.05 }}
    >
      {/* Glowing Action Pips centered directly above the HP bar (like Fable's glowing gem) */}
      <div ref={actionsRef} className="ui-chud-actions">
        {ACTION_SLOTS.map((slot) => (
          <div key={slot} className="flex items-center gap-1" aria-label={ACTION_TYPES[slot].label}>
            {Array.from({ length: limits[slot] }, (_, i) => {
              const used = i < spent[slot];
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => toggleAction(slot, i)}
                  {...longPress(() => setEditingActions((v) => !v))}
                  aria-pressed={used}
                  className={cx('ui-chud-pip', used && 'ui-chud-pip--spent')}
                  style={{ '--pip-tone': `var(--c-${ACTION_TYPES[slot].token})` } as React.CSSProperties}
                  {...bind({
                    key: `act:${slot}:${i}`,
                    title: ACTION_TYPES[slot].label,
                    lines: [used ? 'Потрачено' : 'Доступно', 'ЛКМ — отметить · ПКМ — сколько за ход'],
                  })}
                >
                  <ActionShape type={slot} size={13} hollow={used} />
                </button>
              );
            })}
          </div>
        ))}
        {(spent.strikes ?? 0) > 0 && attacksPerActionOf(character) > 1 && (
          <span
            className="ui-chud-strikes"
            {...bind({
              key: 'strikes',
              title: 'Действие «Атака»',
              lines: [
                `Атак: ${spent.strikes} из ${attacksPerActionOf(character)}`,
                strikesLeft(character) > 0 ? 'Следующая атака — без нового действия' : 'Все атаки действия сделаны',
              ],
            })}
          >
            {spent.strikes}/{attacksPerActionOf(character)}
          </span>
        )}

        <AnimatePresence>
          {editingActions && (
            <motion.div
              className="ui-chud-popover ui-chud-popover--center"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.15 }}
            >
              <Panel ornate={false} className="w-72 p-3 shadow-2xl">
                <div className="mb-2 text-xs uppercase tracking-[0.16em] text-ink-muted">Действий за ход</div>
                <div className="grid grid-cols-3 gap-2">
                  {ACTION_SLOTS.map((slot) => (
                    <label key={slot} className="space-y-1 text-xs text-ink-muted">
                      <span className="flex items-center gap-1.5">
                        <ActionShape type={slot} size={10} />
                        {ACTION_TYPES[slot].short}
                      </span>
                      <NumberField
                        label={ACTION_TYPES[slot].label}
                        min={1}
                        max={9}
                        value={limits[slot]}
                        onChange={(n) => updateCharacter((doc) => setActionLimit(doc, slot, n))}
                        className="w-full"
                      />
                    </label>
                  ))}
                </div>
              </Panel>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Beveled Fable-style Health Bar */}
      <button
        type="button"
        onClick={() => dialogs.open({ kind: 'health' })}
        aria-label={`Здоровье: ${character.currentHP} из ${maxHP}`}
        className={cx('ui-chud-hp', hpLow && 'ui-chud-hp--low')}
        style={{ '--chud-pct': `${hpPct}%` } as React.CSSProperties}
        {...bind({
          key: 'hp',
          title: 'Здоровье',
          lines: [
            `${character.currentHP} / ${maxHP}${character.tempHP > 0 ? ` · временные +${character.tempHP}` : ''}`,
            ...(character.maxHPReduction
              ? [`Максимум снижен на ${character.maxHPReduction} до продолжительного отдыха`]
              : []),
            'Нажмите: урон и лечение',
          ],
        })}
      >
        <span className="ui-chud-hp__outer">
          <span className="ui-chud-hp__track">
            <motion.span
              className="ui-chud-hp__fill"
              style={{ backgroundColor: `rgb(var(--c-${hpLow ? 'danger' : 'hp'}))` }}
              animate={{ width: `${hpPct}%` }}
              transition={{ type: 'spring', stiffness: 130, damping: 22 }}
            />
            {character.tempHP > 0 && (
              <motion.span
                className="ui-chud-hp__temp"
                style={{ left: `${hpPct}%` }}
                animate={{ width: `${tempPct}%` }}
                transition={{ type: 'spring', stiffness: 130, damping: 22 }}
              />
            )}
            {(character.maxHPReduction ?? 0) > 0 && (
              <span className="ui-chud-hp__lost" style={{ width: `${lostPct}%` }} />
            )}
          </span>
        </span>
        {hpPct > 0 && hpPct < 100 && <span className="ui-chud-needle" aria-hidden />}
        <span className="ui-chud-hp__text ui-numeric">
          {character.currentHP}
          <span className="opacity-65"> / {maxHP}</span>
          {character.tempHP > 0 && <span className="ml-1 text-temp-hp">+{character.tempHP}</span>}
        </span>
      </button>

      {/* Ultra-slim Sanity bar tucked neatly below HP */}
      {maxSanity > 0 && (
        <button
          type="button"
          onClick={() => dialogs.open({ kind: 'sanity' })}
          aria-label={`Рассудок: ${character.sanity} из ${maxSanity}`}
          className={cx('ui-chud-sanity', sanityLow && 'ui-chud-sanity--low')}
          style={{ '--chud-pct': `${sanityPct}%` } as React.CSSProperties}
          {...bind({
            key: 'sanity',
            title: 'Рассудок',
            lines: [`${character.sanity} / ${maxSanity}`, 'Нажмите, чтобы изменить'],
          })}
        >
          <span className="ui-chud-sanity__track">
            <motion.span
              className="ui-chud-sanity__fill"
              style={{ backgroundColor: `rgb(var(--c-${sanityLow ? 'danger' : 'sanity'}))` }}
              animate={{ width: `${sanityPct}%` }}
              transition={{ type: 'spring', stiffness: 130, damping: 22 }}
            />
          </span>
          {sanityPct > 0 && sanityPct < 100 && <span className="ui-chud-needle" aria-hidden />}
        </button>
      )}

      {/* 10 customizable quick-reference icons below HP and above XP */}
      <CenterQuickStrip character={character} />

      {/* Long Experience & Level bar with standard HUD LevelReady animation */}
      <button
        type="button"
        onClick={() => dialogs.open({ kind: 'experience' })}
        aria-label={`Уровень ${character.level}`}
        className="ui-chud-level group"
        {...bind({
          key: 'center-level',
          title: `${character.level} уровень`,
          lines: [
            progress.isMaxLevel
              ? `${character.experience.toLocaleString(locale)} опыта`
              : `${character.experience.toLocaleString(locale)} / ${progress.nextLevelXP.toLocaleString(locale)} опыта`,
            progress.canLevelUp ? 'Доступен новый уровень!' : 'Нажмите: опыт и уровень',
          ],
        })}
      >
        <span className="ui-chud-level__label">
          <span className="ui-display ui-numeric text-sm text-frame-bright">{character.level}</span> ур.
        </span>
        <span className="relative block flex-1">
          <span className="ui-hud-xp">
            <motion.span
              className="ui-hud-xp__fill"
              animate={{ width: `${Math.min(progress.progress, 100)}%` }}
              transition={{ duration: 0.6 }}
            />
          </span>
          {progress.canLevelUp && <LevelReady />}
        </span>
        <span className="ui-chud-level__xp tabular-nums">
          {character.experience.toLocaleString(locale)}
          {!progress.isMaxLevel && ` / ${progress.nextLevelXP.toLocaleString(locale)}`}
        </span>
      </button>

      {view}
    </motion.div>
  );
};

/* ==========================================================================
 * Right Edge: Vertical Resource Medallions (all shown, sleek left-aligned tip)
 * ========================================================================== */
const RightResourceRail: React.FC<{ character: Character }> = ({ character }) => {
  const updateResourceCount = useCharacterStore((s) => s.updateResourceCount);
  const dialogs = useSheetDialogs();
  const [hovered, setHovered] = useState<{ resource: Resource; rect: DOMRect } | null>(null);

  const resources = character.resources.filter((r) => r.max > 0);
  if (resources.length === 0) return null;

  const liveHovered = hovered ? resources.find((r) => r.id === hovered.resource.id) : undefined;

  return (
    <motion.div
      className="ui-chud-resources pointer-events-auto"
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ ...ENTER, delay: 0.08 }}
    >
      {resources.map((resource) => (
        <button
          key={resource.id}
          type="button"
          onClick={() => updateResourceCount(resource.id, -1)}
          {...longPress(() => dialogs.open({ kind: 'resource', id: resource.id }))}
          onMouseEnter={(e) => setHovered({ resource, rect: e.currentTarget.getBoundingClientRect() })}
          onMouseLeave={() => setHovered((prev) => (prev?.resource.id === resource.id ? null : prev))}
          onFocus={(e) => {
            if (e.currentTarget.matches(':focus-visible')) {
              setHovered({ resource, rect: e.currentTarget.getBoundingClientRect() });
            }
          }}
          onBlur={() => setHovered((prev) => (prev?.resource.id === resource.id ? null : prev))}
          className={cx('ui-chud-res', resource.current === 0 && 'ui-chud-res--empty')}
          aria-label={`${resource.name}: ${resource.current} из ${resource.max}`}
        >
          <GameIcon name={resource.iconName} kind="resource" size={18} color={resource.color} />
          <span className="ui-chud-res__count ui-numeric">{resource.current}</span>
        </button>
      ))}

      {createPortal(
        <AnimatePresence>
          {hovered && liveHovered && (
            <motion.div
              key={liveHovered.id}
              className="pointer-events-none fixed z-[250] w-[14rem]"
              style={{
                left: Math.max(12, hovered.rect.left - 232),
                top: hovered.rect.top + hovered.rect.height / 2,
              }}
              initial={{ opacity: 0, x: 6, y: '-50%' }}
              animate={{ opacity: 1, x: 0, y: '-50%' }}
              exit={{ opacity: 0, x: 4, y: '-50%', transition: { duration: 0.08 } }}
              transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            >
              <Panel ornate={false} className="space-y-1.5 px-3.5 py-2.5 shadow-2xl">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="ui-display truncate text-sm leading-tight text-ink">{liveHovered.name}</span>
                  <span className="ui-numeric shrink-0 text-xs font-semibold text-frame-bright">
                    {liveHovered.current}
                    <span className="opacity-55"> / {liveHovered.max}</span>
                  </span>
                </div>
                <div className="h-[3px] w-full overflow-hidden rounded-full bg-bg-deep/75">
                  <span
                    className="block h-full transition-[width] duration-200"
                    style={{
                      width: `${Math.max(0, Math.min(100, (liveHovered.current / Math.max(liveHovered.max, 1)) * 100))}%`,
                      backgroundColor: liveHovered.color || 'rgb(var(--c-frame-bright))',
                    }}
                  />
                </div>
                <div className="text-[11px] text-ink-faint">ЛКМ — потратить · ПКМ — карточка</div>
              </Panel>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </motion.div>
  );
};

/* ==========================================================================
 * Bottom-Right: Fable Diamond AC Badge + 4-Circle Action Cross + Page Dots
 * ========================================================================== */
const CROSS_POSITIONS = ['top', 'left', 'right', 'bottom'] as const;
const CROSS_LABELS = ['Верхний слот', 'Левый слот', 'Правый слот', 'Нижний слот'] as const;

type CrossPins = Partial<Record<SlotGroup, (string | null)[]>>;

const pinsStorageKey = (characterId: string) => `itd.combat.compactSlots.${characterId}`;

function useCrossPins(characterId: string) {
  const [pins, setPins] = useState<CrossPins>(() => {
    try {
      const raw = localStorage.getItem(pinsStorageKey(characterId));
      return raw ? (JSON.parse(raw) as CrossPins) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      const raw = localStorage.getItem(pinsStorageKey(characterId));
      setPins(raw ? (JSON.parse(raw) as CrossPins) : {});
    } catch {
      setPins({});
    }
  }, [characterId]);

  const persist = (next: CrossPins) => {
    setPins(next);
    try {
      localStorage.setItem(pinsStorageKey(characterId), JSON.stringify(next));
    } catch {
      // Ignore storage limits.
    }
  };

  const assign = (group: SlotGroup, index: number, slotKey: string | null, currentResolved: (Slot | undefined)[]) => {
    const base: (string | null)[] = Array.from({ length: 4 }, (_, i) => pins[group]?.[i] ?? currentResolved[i]?.key ?? null);
    if (slotKey) {
      const existing = base.indexOf(slotKey);
      if (existing !== -1 && existing !== index) {
        base[existing] = base[index] ?? null;
      }
    }
    base[index] = slotKey;
    persist({ ...pins, [group]: base });
  };

  const resetGroup = (group: SlotGroup) => {
    const next = { ...pins };
    delete next[group];
    persist(next);
  };

  return { pins, assign, resetGroup };
}

const ActionCrossCluster: React.FC<{
  character: Character;
  inCombat: boolean;
  locked: boolean;
  initiative: number | null;
  onInitiative?: () => void;
  onHoverRange?: (feet: number | null) => void;
}> = ({ character, inCombat, locked, initiative, onInitiative, onHoverRange }) => {
  const slotsByGroup = useMemo(() => buildSlots(character, inCombat), [character, inCombat]);
  const groups = useMemo(
    () => SLOT_GROUPS.filter((g) => g.id !== 'spells' || character.spells.length > 0),
    [character.spells.length],
  );
  const [groupId, setGroupId] = useState<SlotGroup>('attacks');
  const activeGroup = groups.find((g) => g.id === groupId) ?? groups[0]!;
  const activeIndex = groups.indexOf(activeGroup);
  const activeSlots = slotsByGroup[activeGroup.id];
  const { pins, assign, resetGroup } = useCrossPins(character.id);

  // Resolve 4 cross slots: explicit pins first, then auto-fill remaining orbs with unassigned slots.
  const crossSlots = useMemo<(Slot | undefined)[]>(() => {
    const saved = pins[activeGroup.id];
    const byKey = new Map(activeSlots.map((s) => [s.key, s]));
    const used = new Set<string>();
    const result: (Slot | undefined)[] = [undefined, undefined, undefined, undefined];
    if (saved) {
      for (let i = 0; i < 4; i++) {
        const key = saved[i];
        const found = key ? byKey.get(key) : undefined;
        if (found && !used.has(found.key)) {
          result[i] = found;
          used.add(found.key);
        }
      }
    }
    let cursor = 0;
    for (let i = 0; i < 4; i++) {
      if (result[i]) continue;
      // Respect an explicit null only if the user has customized this group and cleared that orb.
      if (saved && saved[i] === null) continue;
      while (cursor < activeSlots.length && used.has(activeSlots[cursor]!.key)) cursor++;
      if (cursor < activeSlots.length) {
        const next = activeSlots[cursor]!;
        result[i] = next;
        used.add(next.key);
      }
    }
    return result;
  }, [activeSlots, pins, activeGroup.id]);

  const [allOpen, setAllOpen] = useState(false);
  const [pickingOrb, setPickingOrb] = useState<number | null>(null);
  const [statsOpen, setStatsOpen] = useState(false);
  const clusterRef = useRef<HTMLDivElement>(null);
  useDismiss(allOpen || statsOpen || pickingOrb !== null, clusterRef, () => {
    setAllOpen(false);
    setPickingOrb(null);
    setStatsOpen(false);
  });

  const acts = useActs({ inCombat });
  const inventory = useInventory();
  const dialogs = useSheetDialogs();
  const rollMode = useRollMode((s) => s.chosen);
  const { tip, bind, hold, clear } = useHudTip<Slot>();
  const { bind: bindSimple, view: simpleView } = useCompactHint('left');

  useEffect(() => {
    if (!onHoverRange) return;
    const slot = tip?.value;
    if (!slot) {
      onHoverRange(null);
      return;
    }
    const rangeFact = slot.facts.find(([label]) => label === 'Дистанция' || label === 'Дальность');
    const feet = rangeFact ? parseRangeFeet(rangeFact[1]) : slot.kind === 'attack' ? 5 : null;
    onHoverRange(feet && feet > 0 ? feet : null);
  }, [tip, onHoverRange]);

  const activateSlot = (slot: Slot) => {
    if (locked) return;
    if (slot.kind === 'attack') {
      const entry = character.attacks.find((a) => a.id === slot.id);
      if (entry) acts.attack(entry);
    } else if (slot.kind === 'ability') {
      const entry = character.abilities.find((a) => a.id === slot.id);
      if (entry) acts.activate(entry);
    } else if (slot.kind === 'spell') {
      const entry = character.spells.find((s) => s.id === slot.id);
      if (entry) acts.cast(entry);
    } else {
      const item = character.inventory.find((i) => i.id === slot.id);
      if (item) inventory.changeQuantity(item, -1);
    }
  };

  const openCard = (slot: Slot) => {
    clear();
    dialogs.open({ kind: slot.kind, id: slot.id });
  };

  const openOrbPicker = (index: number) => (event: React.MouseEvent) => {
    event.preventDefault();
    clear();
    setStatsOpen(false);
    setAllOpen(false);
    setPickingOrb((prev) => (prev === index ? null : index));
  };

  const hinted =
    tip &&
    Object.values(slotsByGroup)
      .flat()
      .find((s) => s.key === tip.value.key);

  const lastWheel = useRef(0);
  const onWheelCross = (event: React.WheelEvent) => {
    if (Math.abs(event.deltaY) < 10 || event.timeStamp - lastWheel.current < 220) return;
    lastWheel.current = event.timeStamp;
    const step = event.deltaY > 0 ? 1 : -1;
    const next = groups[(activeIndex + step + groups.length) % groups.length]!;
    setGroupId(next.id);
    setPickingOrb(null);
  };

  const ac = armorClassOf(character);
  const casters = character.casters ?? [];
  const spellDcValue =
    casters.length > 1 ? casters.map((c) => c.saveDC).join('/') : (character.spellcastingDifficultyValue ?? '—');
  const spellDcLabel = character.spellcastingDifficultyName || 'СЛ';
  const isMagicTab = activeGroup.id === 'spells';
  const diamondVal = isMagicTab ? spellDcValue : formatModifier(character.proficiencyBonus);
  const diamondTitle = isMagicTab
    ? `${spellDcLabel} заклинаний · ${spellDcValue}`
    : `Бонус мастерства · ${formatModifier(character.proficiencyBonus)}`;
  const blocker = spellBlocker(character);
  const extraCount = Math.max(0, activeSlots.length - 4);
  const hasCustomPins = Boolean(pins[activeGroup.id]);

  return (
    <motion.div
      ref={clusterRef}
      className="ui-chud-right pointer-events-auto"
      initial={{ opacity: 0, x: 20, y: 12 }}
      animate={{ opacity: 1, x: 0, y: 0 }}
      transition={{ ...ENTER, delay: 0.04 }}
    >
      {/* Top Fable Diamond: Mastery bonus on martial/general tabs, Spell Save DC on magic tab */}
      <button
        type="button"
        onClick={() => {
          setAllOpen(false);
          setPickingOrb(null);
          setStatsOpen((v) => !v);
        }}
        aria-expanded={statsOpen}
        aria-label={`${diamondTitle} — статы боя`}
        className={cx('ui-chud-diamond', statsOpen && 'ui-chud-diamond--open')}
        {...bindSimple({
          key: `diamond:${activeGroup.id}`,
          title: diamondTitle,
          lines: [
            isMagicTab && casters.length > 1
              ? casters.map((c) => `${c.name}: ${c.saveDC}`).join(', ')
              : `КБ ${ac} · Иниц. ${initiative ?? formatModifier(initiativeModifier(character))}`,
            'Нажмите: статы боя и преимущество',
          ],
        })}
      >
        <svg viewBox="0 0 80 80" className="ui-chud-diamond__svg" aria-hidden>
          <polygon points="40,4 76,40 40,76 4,40" className="ui-chud-diamond__fill" />
          <polygon points="40,4 76,40 40,76 4,40" className="ui-chud-diamond__outer" />
          <polygon points="40,9.5 70.5,40 40,70.5 9.5,40" className="ui-chud-diamond__inner" />
          <circle cx="40" cy="4" r="2" className="ui-chud-diamond__gem" />
          <circle cx="76" cy="40" r="2" className="ui-chud-diamond__gem" />
          <circle cx="40" cy="76" r="2" className="ui-chud-diamond__gem" />
          <circle cx="4" cy="40" r="2" className="ui-chud-diamond__gem" />
        </svg>
        <span className="ui-chud-diamond__val ui-display ui-numeric">{diamondVal}</span>
        {rollMode && (
          <span
            className="ui-chud-diamond__mode"
            style={{ backgroundColor: `rgb(var(--c-${rollMode === 'advantage' ? 'success' : 'danger'}))` }}
            title={rollMode === 'advantage' ? 'Преимущество активно' : 'Помеха активна'}
          />
        )}
      </button>

      {/* 4-Circle Action Cross + Center Pill + Right Vertical Category Dots */}
      <div className={cx('ui-chud-cross-wrap', locked && 'ui-turn-locked')} onWheel={onWheelCross}>
        <div className="ui-chud-cross" role="group" aria-label={activeGroup.label}>
          {CROSS_POSITIONS.map((pos, idx) => {
            const slot = crossSlots[idx];
            const isPicking = pickingOrb === idx;
            if (!slot) {
              return (
                <button
                  key={pos}
                  type="button"
                  onClick={openOrbPicker(idx)}
                  onContextMenu={openOrbPicker(idx)}
                  aria-label={`${CROSS_LABELS[idx]}: назначить действие`}
                  className={cx(
                    'ui-chud-orb ui-chud-orb--empty',
                    `ui-chud-orb--${pos}`,
                    isPicking && 'ui-chud-orb--picking',
                  )}
                  {...bindSimple({
                    key: `empty:${activeGroup.id}:${idx}`,
                    title: CROSS_LABELS[idx],
                    lines: ['Пустой слот', 'ЛКМ или ПКМ — назначить действие'],
                  })}
                >
                  <span className="text-sm text-ink-faint/60">+</span>
                </button>
              );
            }
            return (
              <motion.button
                key={`${activeGroup.id}:${idx}:${slot.key}`}
                type="button"
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.16 }}
                onClick={() => activateSlot(slot)}
                onContextMenu={openOrbPicker(idx)}
                aria-label={slot.name}
                className={cx(
                  'ui-chud-orb',
                  `ui-chud-orb--${pos}`,
                  slot.blocked && !slot.active && 'ui-chud-orb--blocked',
                  slot.active && 'ui-chud-orb--on',
                  isPicking && 'ui-chud-orb--picking',
                )}
                style={tileStyle(slot.color)}
                {...bind(slot)}
              >
                <GameIcon name={slot.iconName} kind={slot.kind} size={28} className="ui-chud-orb__icon" />
                {slot.level !== undefined && (
                  <span className="ui-chud-orb__badge">{slot.level === 0 ? '·' : slot.level}</span>
                )}
                {slot.count !== undefined && <span className="ui-chud-orb__badge">{slot.count}</span>}
                {slot.actionType && slot.count === undefined && slot.level === undefined && (
                  <ActionShape type={slot.actionType} size={10} className="ui-chud-orb__shape" />
                )}
              </motion.button>
            );
          })}

          {/* Center Pill (where Fable's "RT" sits): opens full hotbar popover */}
          <button
            type="button"
            onClick={() => {
              setStatsOpen(false);
              setPickingOrb(null);
              setAllOpen((v) => !v);
            }}
            aria-expanded={allOpen}
            aria-label={`${activeGroup.label}: открыть все (${activeSlots.length})`}
            className={cx('ui-chud-center-pill', allOpen && 'ui-chud-center-pill--open')}
            {...bindSimple({
              key: 'cross-center',
              title: `${activeGroup.label} (${activeSlots.length})`,
              lines: ['ЛКМ — все категории · ПКМ по слоту — выбор действия', 'Колесо мыши — сменить категорию'],
            })}
          >
            <CatalogIcon id={activeGroup.icon} size={15} />
            {extraCount > 0 && <span className="ui-chud-center-pill__more">+{extraCount}</span>}
          </button>
        </div>

        {/* Vertical Category Dots on the right edge (exact Fable 3–4 vertical dots) */}
        <div className="ui-chud-dots" role="tablist" aria-label="Категории действий">
          {groups.map((g) => {
            const on = g.id === activeGroup.id;
            return (
              <button
                key={g.id}
                type="button"
                role="tab"
                aria-selected={on}
                aria-label={`${g.label} (${slotsByGroup[g.id].length})`}
                onClick={() => {
                  setGroupId(g.id);
                  setPickingOrb(null);
                }}
                className={cx('ui-chud-dot', on && 'ui-chud-dot--on')}
                {...bindSimple({
                  key: `dot:${g.id}`,
                  title: g.label,
                  lines: [`Слотов: ${slotsByGroup[g.id].length}`],
                })}
              />
            );
          })}
        </div>
      </div>

      {/* Right-click Category Actions & Slot Assignment Popover */}
      <AnimatePresence>
        {pickingOrb !== null && (
          <motion.div
            className="ui-chud-popover ui-chud-popover--right"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: 0.16 }}
          >
            <Panel className="w-[22rem] p-3 shadow-2xl">
              <div className="mb-2 flex items-center justify-between gap-2 border-b border-line/60 pb-2">
                <div className="min-w-0">
                  <div className="ui-display flex items-center gap-1.5 text-sm text-frame-bright">
                    <CatalogIcon id={activeGroup.icon} size={14} />
                    <span>{activeGroup.label}</span>
                  </div>
                  <div className="text-[11px] text-ink-faint">
                    {CROSS_LABELS[pickingOrb]} · выберите действие для слота
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {crossSlots[pickingOrb] && (
                    <button
                      type="button"
                      onClick={() => {
                        assign(activeGroup.id, pickingOrb, null, crossSlots);
                        setPickingOrb(null);
                      }}
                      className="text-xs text-ink-faint transition hover:text-danger"
                    >
                      Очистить
                    </button>
                  )}
                  {hasCustomPins && (
                    <button
                      type="button"
                      onClick={() => {
                        resetGroup(activeGroup.id);
                        setPickingOrb(null);
                      }}
                      className="text-xs text-ink-muted transition hover:text-ink"
                    >
                      Сброс
                    </button>
                  )}
                </div>
              </div>

              <div className="ui-scroll max-h-[18rem] space-y-1 overflow-y-auto pr-0.5">
                {activeSlots.length > 0 ? (
                  activeSlots.map((slot) => {
                    const isHere = crossSlots[pickingOrb]?.key === slot.key;
                    return (
                      <div
                        key={slot.key}
                        className={cx(
                          'flex items-center gap-2 rounded-md border px-2 py-1.5 transition',
                          isHere
                            ? 'border-frame-bright/70 bg-accent/15'
                            : 'border-line/40 bg-inset/50 hover:border-frame/60',
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            assign(activeGroup.id, pickingOrb, slot.key, crossSlots);
                            setPickingOrb(null);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          {...bind(slot)}
                        >
                          <span
                            className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-frame/60 bg-surface/80"
                            style={tileStyle(slot.color)}
                          >
                            <GameIcon name={slot.iconName} kind={slot.kind} size={20} className="ui-hud-slot__icon" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5 text-sm leading-tight text-ink">
                              <span className="truncate">{slot.name}</span>
                              {isHere && <IconCheck width={12} height={12} className="shrink-0 text-frame-bright" />}
                            </span>
                            <span className="block truncate text-[11px] text-ink-faint">{slot.subtitle}</span>
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() => activateSlot(slot)}
                          className="shrink-0 rounded border border-frame/55 bg-surface/80 px-2 py-1 text-[11px] text-frame-bright transition hover:border-frame-bright disabled:opacity-40"
                          title="Использовать сейчас"
                        >
                          Исп.
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPickingOrb(null);
                            openCard(slot);
                          }}
                          className="shrink-0 rounded border border-line/60 px-1.5 py-1 text-[11px] text-ink-muted transition hover:border-frame/60 hover:text-ink"
                          title="Открыть карточку"
                        >
                          Инфо
                        </button>
                      </div>
                    );
                  })
                ) : (
                  <p className="flex flex-col items-center justify-center gap-2 py-6 text-center text-xs text-ink-faint">
                    <CatalogIcon id={activeGroup.icon} size={24} className="opacity-40" />
                    {activeGroup.id === 'spells' && blocker
                      ? `Пока действует «${blocker.name}», заклинания не творятся`
                      : activeGroup.empty}
                  </p>
                )}
              </div>
            </Panel>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Stats & RollMode Popover (from Diamond AC badge) */}
      <AnimatePresence>
        {statsOpen && (
          <motion.div
            className="ui-chud-popover ui-chud-popover--right"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: 0.16 }}
          >
            <Panel className="w-[18.5rem] space-y-3 p-3.5 shadow-2xl">
              <div className="flex items-center justify-between border-b border-line/60 pb-2">
                <span className="ui-display text-sm text-frame-bright">Параметры боя</span>
                <button
                  type="button"
                  onClick={() => {
                    setStatsOpen(false);
                    dialogs.open({ kind: 'armor' });
                  }}
                  className="text-xs text-ink-muted transition hover:text-ink"
                >
                  Изменить КБ
                </button>
              </div>

              <CompactRollMode />

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setStatsOpen(false);
                    dialogs.open({ kind: 'armor' });
                  }}
                  className="rounded-md border border-line/60 bg-inset/60 px-2 py-2 text-center transition hover:border-frame/60"
                >
                  <div className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">КБ</div>
                  <div className="ui-display ui-numeric text-lg text-ink">{ac}</div>
                </button>
                <button
                  type="button"
                  disabled={!onInitiative}
                  onClick={() => {
                    setStatsOpen(false);
                    onInitiative?.();
                  }}
                  className={cx(
                    'rounded-md border border-line/60 bg-inset/60 px-2 py-2 text-center',
                    onInitiative && 'transition hover:border-frame/60',
                  )}
                >
                  <div className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">Иниц.</div>
                  <div className="ui-display ui-numeric text-lg text-ink">
                    {initiative ?? formatModifier(initiativeModifier(character))}
                  </div>
                </button>
                <div className="rounded-md border border-line/60 bg-inset/60 px-2 py-2 text-center">
                  <div className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">Мастер.</div>
                  <div className="ui-display ui-numeric text-lg text-ink">
                    {formatModifier(character.proficiencyBonus)}
                  </div>
                </div>
                <div
                  className="col-span-2 rounded-md border border-line/60 bg-inset/60 px-2.5 py-2 text-center"
                  title={speedHint(character)}
                >
                  <div className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">Скорость</div>
                  <div className="ui-display ui-numeric text-base text-ink">{speedOf(character)}</div>
                </div>
                <div
                  className="rounded-md border border-line/60 bg-inset/60 px-2 py-2 text-center"
                  title={
                    casters.length > 1
                      ? casters.map((c) => `${c.name}: ${c.saveDC}`).join(', ')
                      : 'Сложность спасброска от ваших чар'
                  }
                >
                  <div className="truncate text-[10px] uppercase tracking-[0.14em] text-ink-faint">
                    {character.spellcastingDifficultyName || 'СЛ'}
                  </div>
                  <div className="ui-display ui-numeric text-base text-ink">
                    {casters.length > 1
                      ? casters.map((c) => c.saveDC).join('/')
                      : (character.spellcastingDifficultyValue ?? '—')}
                  </div>
                </div>
              </div>
            </Panel>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Full Category / Hotbar Popover (from Center Pill) */}
      <AnimatePresence>
        {allOpen && (
          <motion.div
            className="ui-chud-popover ui-chud-popover--right"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: 0.16 }}
          >
            <Panel className="w-[22.5rem] p-3 shadow-2xl">
              <div className="mb-2.5 flex items-center gap-1 border-b border-line/60 pb-2">
                {groups.map((g) => {
                  const on = g.id === activeGroup.id;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setGroupId(g.id)}
                      className={cx(
                        'flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition',
                        on ? 'bg-accent/20 text-frame-bright' : 'text-ink-muted hover:text-ink',
                      )}
                    >
                      <CatalogIcon id={g.icon} size={13} />
                      <span>{g.label}</span>
                      <span className="tabular-nums opacity-65">{slotsByGroup[g.id].length}</span>
                    </button>
                  );
                })}
              </div>

              <div className="ui-scroll max-h-[16rem] overflow-y-auto pr-0.5">
                {activeSlots.length > 0 ? (
                  <div className={cx('flex flex-wrap gap-2', locked && 'ui-turn-locked')}>
                    {activeSlots.map((slot) => (
                      <button
                        key={slot.key}
                        type="button"
                        onClick={() => activateSlot(slot)}
                        {...longPress(() => openCard(slot))}
                        aria-label={slot.name}
                        className={cx(
                          'ui-hud-slot ui-hud-slot--tile',
                          slot.blocked && !slot.active && 'ui-hud-slot--blocked',
                          slot.active && 'ui-hud-slot--on',
                        )}
                        style={tileStyle(slot.color)}
                        data-kind={slot.kind}
                        {...bind(slot)}
                      >
                        <GameIcon name={slot.iconName} kind={slot.kind} size={32} className="ui-hud-slot__icon" />
                        {slot.level !== undefined && (
                          <span className="ui-hud-slot__level">{slot.level === 0 ? '·' : slot.level}</span>
                        )}
                        {slot.count !== undefined && <span className="ui-hud-slot__count">{slot.count}</span>}
                        {slot.actionType && slot.count === undefined && (
                          <ActionShape type={slot.actionType} size={11} className="ui-hud-slot__shape" />
                        )}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="flex flex-col items-center justify-center gap-2 py-6 text-center text-xs text-ink-faint">
                    <CatalogIcon id={activeGroup.icon} size={24} className="opacity-40" />
                    {activeGroup.id === 'spells' && blocker
                      ? `Пока действует «${blocker.name}», заклинания не творятся`
                      : activeGroup.empty}
                  </p>
                )}
              </div>
            </Panel>
          </motion.div>
        )}
      </AnimatePresence>

      <HudTip rect={hinted ? tip.rect : null} tipKey={hinted?.key ?? ''} side="left" hold={hold}>
        {hinted && <SlotHint slot={hinted} />}
      </HudTip>
      {simpleView}
    </motion.div>
  );
};

/* ==========================================================================
 * CompactHud: Fable-inspired minimal perimeter HUD for maximum map visibility
 * ========================================================================== */
export const CompactHud: React.FC<{
  character: Character;
  inCombat: boolean;
  locked: boolean;
  initiative: number | null;
  mapName?: string | null;
  dashed?: boolean;
  canDash?: boolean;
  remainingFeet?: number | null;
  onDash?: () => void;
  onInitiative?: () => void;
  onOpenSheet: () => void;
  onHoverRange?: (feet: number | null) => void;
}> = ({
  character,
  inCombat,
  locked,
  initiative,
  mapName,
  dashed,
  canDash,
  remainingFeet,
  onDash,
  onInitiative,
  onOpenSheet,
  onHoverRange,
}) => (
  <>
    <RightResourceRail character={character} />
    <div className="ui-chud-dock pointer-events-none">
      <PortraitCluster
        character={character}
        mapName={mapName}
        dashed={dashed}
        canDash={canDash}
        remainingFeet={remainingFeet}
        onDash={onDash}
        onOpenSheet={onOpenSheet}
      />
      <VitalsCluster character={character} />
      <ActionCrossCluster
        character={character}
        inCombat={inCombat}
        locked={locked}
        initiative={initiative}
        onInitiative={onInitiative}
        onHoverRange={onHoverRange}
      />
    </div>
  </>
);
