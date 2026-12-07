import React, { useMemo, useState } from 'react';
import {
  ITEM_RARITY_LABELS,
  MAX_ATTUNEMENT_SLOTS,
  armorClassOf,
  attunedCount,
  carriedWeight,
  isStackable,
  itemQuantity,
} from '@itd/game-logic';
import type { Character, InventoryItem, ItemType } from '@itd/schema';
import { GameIcon, type GameIconId } from '../../../ui/GameIcon';
import { Segmented } from '../../../ui/forms';
import { Ledger, LedgerBullet, LedgerRow, MetaLine, MetaValue } from '../../../ui/Ledger';
import { Button, IconButton, Tabs, cx } from '../../../ui/primitives';
import { IconCreate, IconMinus, IconPlus } from '../../../ui/icons';
import { plainText } from '../../../ui/text';
import { SectionNotes } from '../parts/EditableText';
import { SectionAside, SectionList } from '../SectionAside';
import { damageParts, describeDamage } from '../parts/damage';
import { useInventory } from '../useInventory';
import { useSheetText } from '../useSheetText';
import { useSheetDialogs } from '../dialogs/context';
import { itemKindLabel } from '../../../ui/characterLabels';
import { isEquippable } from '../dialogs/ItemDialog';

type Filter = 'all' | 'equipped' | ItemType;
type ViewMode = 'grid' | 'list';

const VIEW_KEY = 'itd.inventoryView';

const readViewMode = (): ViewMode => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
};

const writeViewMode = (mode: ViewMode) => {
  try {
    localStorage.setItem(VIEW_KEY, mode);
  } catch {
    // Ignored when storage is unavailable.
  }
};

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Всё' },
  { id: 'equipped', label: 'Снаряжено' },
  { id: 'weapon', label: 'Оружие' },
  { id: 'armor', label: 'Броня' },
  { id: 'ammunition', label: 'Боеприпасы' },
  { id: 'item', label: 'Предметы' },
];

const matches = (item: InventoryItem, filter: Filter) =>
  filter === 'all' || (filter === 'equipped' ? item.equipped : item.type === filter);

/** Picks a meaningful RPG icon when an item has no custom `iconName`. */
function resolveItemIcon(item: InventoryItem): GameIconId | string {
  if (item.iconName) return item.iconName;
  const lower = item.name.toLowerCase();
  if (item.type === 'ammunition') return 'arrow-cluster';
  if (item.type === 'armor') {
    if (item.shield || /щит|баклер|shield|buckler/.test(lower)) return 'checked-shield';
    return 'chest-armor';
  }
  if (item.type === 'weapon') {
    if (/лук|арбалет|пращ|bow|crossbow|sling/.test(lower)) return 'bow-arrow';
    if (/кинжал|нож|кортик|dagger|knife/.test(lower)) return 'cloak-dagger';
    if (/топор|секир|алебард|axe|halberd/.test(lower)) return 'battle-axe';
    if (/молот|булав|палиц|кувалд|hammer|mace|maul/.test(lower)) return 'warhammer';
    if (/посох|жезл|палочк|staff|wand|rod/.test(lower)) return 'wizard-staff';
    return item.magicBonus ? 'rune-sword' : 'broadsword';
  }
  if (/зель|эликсир|настой|флакон|potion|elixir|vial/.test(lower)) return 'health-potion';
  if (/свит|пергамент|scroll/.test(lower)) return 'scroll-unfurled';
  if (/книг|том|гримуар|book|tome/.test(lower)) return 'spell-book';
  if (/кольц|амулет|обруч|ожерел|камен|ring|amulet|gem/.test(lower)) return 'gems';
  if (/посох|жезл|палочк|staff|wand|rod/.test(lower)) return 'wizard-staff';
  if (/ключ|key/.test(lower)) return 'key';
  if (/фонар|факел|свеч|lantern|torch/.test(lower)) return 'lantern';
  return 'swap-bag';
}

/** Short hover tooltip describing the item's key mechanics. */
function itemTooltip(item: InventoryItem): string {
  const parts: string[] = [item.name];
  if (item.rarity) parts.push(ITEM_RARITY_LABELS[item.rarity]);
  if (item.magicBonus) parts.push(item.magicBonus > 0 ? `+${item.magicBonus}` : `${item.magicBonus}`);
  const dmg = damageParts(item);
  if (dmg.length > 0) parts.push(describeDamage(dmg));
  if (item.type === 'armor' && item.baseAC !== undefined) parts.push(`КБ ${item.baseAC + (item.magicBonus ?? 0)}`);
  if (item.equipped) parts.push('надето');
  if (item.attuned) parts.push('настроен');
  if (item.weight > 0) parts.push(`${item.weight} фнт`);
  return parts.join(' · ');
}

/** Bullet that wears or takes off an item: filled while equipped. */
const EquipMark: React.FC<{ item: InventoryItem; onToggle: () => void }> = ({ item, onToggle }) => (
  <button
    type="button"
    onClick={onToggle}
    title={item.equipped ? 'Снять' : 'Надеть'}
    aria-pressed={item.equipped}
    aria-label={`${item.name}: ${item.equipped ? 'надето' : 'не надето'}`}
    className="ui-ledger__bullet grid h-6 w-6 shrink-0 place-items-center transition-transform hover:scale-110"
  >
    <LedgerBullet filled={item.equipped} />
  </button>
);

const describeItem = (item: InventoryItem) => {
  const damage = damageParts(item);
  return [
    itemKindLabel(item),
    item.rarity && ITEM_RARITY_LABELS[item.rarity],
    item.magicBonus ? <MetaValue>{item.magicBonus > 0 ? `+${item.magicBonus}` : `${item.magicBonus}`}</MetaValue> : false,
    item.attuned ? 'настроен' : item.requiresAttunement ? 'требует настройки' : false,
    item.charges && (
      <>
        заряды <MetaValue>{item.charges.current}/{item.charges.max}</MetaValue>
      </>
    ),
    item.type === 'armor' && item.baseAC !== undefined && (
      <>
        КБ <MetaValue>{item.baseAC + (item.magicBonus ?? 0)}</MetaValue>
      </>
    ),
    damage.length > 0 && <MetaValue>{describeDamage(damage)}</MetaValue>,
    item.weight > 0 && `${item.weight} фнт`,
    plainText(item.description),
  ];
};

interface InventoryGroup {
  id: string;
  title: string;
  items: InventoryItem[];
}

/**
 * Everything the hero carries, on one page in the middle: categorized icon grid by default (with a
 * toggle to the compact ledger list), rarity borders, stack/charge counters, and the full card in
 * the right column.
 */
export const EquipmentSection: React.FC<{ character: Character }> = ({ character }) => {
  const saveText = useSheetText();
  const [filter, setFilter] = useState<Filter>('all');
  const [viewMode, setViewMode] = useState<ViewMode>(readViewMode);
  const dialogs = useSheetDialogs();
  const items = useMemo(
    () => character.inventory.filter((item) => matches(item, filter)),
    [character.inventory, filter],
  );
  const equipped = filter === 'equipped';

  const { toggleEquip, changeQuantity } = useInventory();
  const attuned = attunedCount(character);
  const hasAttunable = attuned > 0 || character.inventory.some((i) => i.requiresAttunement);
  const isDnd = character.build?.ruleset === 'dnd2024';

  const switchView = (mode: ViewMode) => {
    setViewMode(mode);
    writeViewMode(mode);
  };

  // Categorize when showing all items in grid view; specific filters render a single flat grid.
  const groups = useMemo<InventoryGroup[]>(() => {
    if (filter !== 'all') {
      const label = FILTERS.find((f) => f.id === filter)?.label ?? 'Вещи';
      return items.length > 0 ? [{ id: filter, title: label, items }] : [];
    }
    const worn = items.filter((i) => i.equipped);
    const bag = items.filter((i) => !i.equipped);
    const raw: InventoryGroup[] = [
      { id: 'equipped', title: 'Снаряжено', items: worn },
      { id: 'weapon', title: 'Оружие', items: bag.filter((i) => i.type === 'weapon') },
      { id: 'armor', title: 'Броня', items: bag.filter((i) => i.type === 'armor') },
      { id: 'ammunition', title: 'Боеприпасы', items: bag.filter((i) => i.type === 'ammunition') },
      { id: 'item', title: 'Предметы', items: bag.filter((i) => i.type === 'item') },
    ];
    return raw.filter((g) => g.items.length > 0);
  }, [filter, items]);

  const headerAside = (
    <span className="flex flex-wrap items-center gap-3 tabular-nums">
      {hasAttunable && (
        <span title="Настроенные магические предметы (максимум 3)">
          настройка {attuned}/{MAX_ATTUNEMENT_SLOTS}
        </span>
      )}
      {equipped ? (
        <span title="Класс брони по надетому снаряжению">КБ {armorClassOf(character)}</span>
      ) : (
        <span>вес {carriedWeight(character)} фнт</span>
      )}
      {isDnd && (
        <Button size="row" variant="ghost" onClick={() => dialogs.open({ kind: 'itemCatalog' })}>
          Каталог
        </Button>
      )}
      <Segmented
        label="Вид инвентаря"
        value={viewMode}
        onChange={switchView}
        options={[
          { value: 'grid', label: 'Сетка' },
          { value: 'list', label: 'Список' },
        ]}
      />
    </span>
  );

  return (
    <div className="flex h-full gap-8">
      <SectionList>
        <Tabs
          label="Тип вещей"
          value={filter}
          onChange={setFilter}
          items={FILTERS.map((option) => ({
            ...option,
            count:
              option.id === 'all' ? undefined : character.inventory.filter((item) => matches(item, option.id)).length,
          }))}
        />

        {viewMode === 'list' ? (
          <Ledger
            title={equipped ? 'Снаряжено' : 'Снаряжение и вещи'}
            className="min-h-0"
            aside={headerAside}
            addLabel="Добавить предмет"
            onAdd={() => dialogs.open({ kind: 'item' })}
          >
            {items.map((item) => {
              const stackable = isStackable(item);
              return (
                <LedgerRow
                  key={item.id}
                  leading={
                    isEquippable(item) ? (
                      <EquipMark item={item} onToggle={() => toggleEquip(item)} />
                    ) : undefined
                  }
                  dim={stackable && itemQuantity(item) === 0}
                  active={item.equipped}
                  title={item.name}
                  meta={<MetaLine parts={describeItem(item)} />}
                  selected={dialogs.isSelected('item', item.id)}
                  onOpen={() => dialogs.openEntry('item', item.id)}
                  value={
                    stackable && (
                      <span className="flex items-center gap-1">
                        <IconButton
                          label={`Убрать: ${item.name}`}
                          size={22}
                          onClick={() => changeQuantity(item, -1)}
                          disabled={itemQuantity(item) <= 0}
                        >
                          <IconMinus width={12} height={12} />
                        </IconButton>
                        <span className="w-7 text-center">{itemQuantity(item)}</span>
                        <IconButton
                          label={`Добавить: ${item.name}`}
                          size={22}
                          onClick={() => changeQuantity(item, 1)}
                        >
                          <IconPlus width={12} height={12} />
                        </IconButton>
                      </span>
                    )
                  }
                />
              );
            })}
            {items.length === 0 && <li className="py-4 text-sm opacity-60">{equipped ? 'Ничего не надето' : 'Здесь пока пусто'}</li>}
          </Ledger>
        ) : (
          <section className="ui-inv-board flex min-h-0 flex-col">
            <header className="ui-inv-board__head ui-ledger__head flex flex-wrap items-center justify-between gap-3 pb-3">
              <h2 className="ui-display ui-title text-[1.2rem] leading-none text-frame-bright">
                {equipped ? 'Снаряжено' : 'Снаряжение и вещи'}
              </h2>
              <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                {headerAside}
                <IconButton label="Добавить предмет" size={28} onClick={() => dialogs.open({ kind: 'item' })}>
                  <IconCreate width={15} height={15} />
                </IconButton>
              </div>
            </header>

            {groups.length === 0 ? (
              <p className="py-6 text-sm opacity-60">{equipped ? 'Ничего не надето' : 'Здесь пока пусто'}</p>
            ) : (
              <div className="mt-2 space-y-6">
                {groups.map((group) => (
                  <div key={group.id} className="ui-inv-group">
                    {filter === 'all' && (
                      <div className="ui-inv-group__head mb-3 flex items-center gap-3">
                        <h3 className="ui-display text-xs uppercase tracking-[0.2em] text-frame-bright/90">
                          {group.title}
                        </h3>
                        <span className="ui-inv-group__rule flex-1" aria-hidden />
                        <span className="ui-numeric text-[11px] text-ink-faint">{group.items.length}</span>
                      </div>
                    )}
                    <div className="ui-inv-grid">
                      {group.items.map((item) => (
                        <InventorySlot
                          key={item.id}
                          item={item}
                          selected={dialogs.isSelected('item', item.id)}
                          onOpenEntry={dialogs.openEntry}
                          onToggleEquip={isEquippable(item) ? toggleEquip : undefined}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {equipped ? (
          <SectionNotes title="О снаряжении" value={character.equipmentNotes} onSave={saveText('equipmentNotes')} className="mt-8" />
        ) : (
          <SectionNotes value={character.inventoryNotes} onSave={saveText('inventoryNotes')} className="mt-8" />
        )}
      </SectionList>
      <SectionAside fit />
    </div>
  );
};

// ------------------------------------------------------------------------------------------------
// Inventory Grid Slot
// ------------------------------------------------------------------------------------------------

const InventorySlot: React.FC<{
  item: InventoryItem;
  selected: boolean;
  onOpenEntry: (kind: 'item', id: string) => void;
  onToggleEquip?: (item: InventoryItem) => void;
}> = React.memo(({ item, selected, onOpenEntry, onToggleEquip }) => {
  const stackable = isStackable(item);
  const qty = stackable ? itemQuantity(item) : null;
  const depleted = qty === 0;
  const badge = item.charges
    ? `${item.charges.current}/${item.charges.max}`
    : qty !== null && qty !== 1
      ? `${qty}`
      : null;

  return (
    <div className="ui-inv-cell flex min-w-0 flex-col items-center gap-1.5">
      <button
        type="button"
        onClick={() => onOpenEntry('item', item.id)}
        onDoubleClick={onToggleEquip ? () => onToggleEquip(item) : undefined}
        title={itemTooltip(item)}
        aria-label={item.name}
        aria-pressed={selected}
        data-equipped={item.equipped || undefined}
        data-selected={selected || undefined}
        data-rarity={item.rarity || undefined}
        data-depleted={depleted || undefined}
        style={item.color ? ({ '--slot-tint': item.color } as React.CSSProperties) : undefined}
        className={cx('ui-inv-slot group relative grid w-full place-items-center', depleted && 'opacity-45')}
      >
        <GameIcon
          name={resolveItemIcon(item)}
          kind="item"
          size={34}
          color={item.color}
          className="ui-inv-slot__icon transition-transform duration-200 group-hover:scale-110"
        />

        {/* Equipped diamond pip (top-left) */}
        {item.equipped && <span className="ui-inv-slot__equipped" title="Снаряжено" aria-hidden />}

        {/* Magic bonus or attunement mark (top-right) */}
        {(item.magicBonus || item.attuned) && (
          <span className="ui-inv-slot__bonus ui-numeric" aria-hidden>
            {item.magicBonus ? (item.magicBonus > 0 ? `+${item.magicBonus}` : `${item.magicBonus}`) : '✦'}
          </span>
        )}

        {/* Stack quantity or charges counter */}
        {badge && <span className="ui-inv-slot__count ui-numeric">{badge}</span>}
      </button>

      <span
        className={cx(
          'ui-inv-cell__name w-full truncate text-center text-[11px] leading-tight',
          selected ? 'font-medium text-frame-bright' : item.equipped ? 'text-ink' : 'text-ink-muted',
        )}
      >
        {item.name}
      </span>
    </div>
  );
});
InventorySlot.displayName = 'InventorySlot';
