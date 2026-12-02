import type { Character, DamageComponent, InventoryItem, ItemRarity } from '@itd/schema';
import { rollFormula, type RandomSource } from './dice';
import type { RestChange, RestKind } from './rest';

/** Maximum magic items a hero can be attuned to at once (D&D 2024). */
export const MAX_ATTUNEMENT_SLOTS = 3;

export const ITEM_RARITY_LABELS: Record<ItemRarity, string> = {
  common: 'Обычный',
  uncommon: 'Необычный',
  rare: 'Редкий',
  veryRare: 'Очень редкий',
  legendary: 'Легендарный',
  artifact: 'Артефакт',
};

export const ITEM_RARITY_ORDER: readonly ItemRarity[] = [
  'common',
  'uncommon',
  'rare',
  'veryRare',
  'legendary',
  'artifact',
];

/** True when an item carries any magical metadata (rarity, +1/+2/+3, attunement, bonuses or charges). */
export function isMagicItem(item: Pick<InventoryItem, 'rarity' | 'magicBonus' | 'requiresAttunement' | 'attuned' | 'bonuses' | 'charges'>): boolean {
  return Boolean(
    item.rarity ||
      item.magicBonus ||
      item.requiresAttunement ||
      item.attuned ||
      item.charges ||
      (item.bonuses && Object.keys(item.bonuses).length > 0),
  );
}

/**
 * Whether an item's magical bonuses are currently active: it must be equipped, and if it requires
 * attunement it must also be attuned.
 */
export function isItemActive(item: Pick<InventoryItem, 'equipped' | 'requiresAttunement' | 'attuned'>): boolean {
  if (!item.equipped) return false;
  return !item.requiresAttunement || Boolean(item.attuned);
}

/** Whether an item's attunement requirement is satisfied (for weapon/armor enchantment math). */
export function isAttunementMet(item: Pick<InventoryItem, 'requiresAttunement' | 'attuned'>): boolean {
  return !item.requiresAttunement || Boolean(item.attuned);
}

/** Items currently attuned by the hero. */
export const attunedItems = (character: Pick<Character, 'inventory'>): InventoryItem[] =>
  character.inventory.filter((item) => item.attuned);

/** Number of attunement slots currently used. */
export const attunedCount = (character: Pick<Character, 'inventory'>): number => attunedItems(character).length;

/** Checks whether the hero can attune to `itemId` under the 3-slot rule. */
export function canAttune(character: Pick<Character, 'inventory'>, itemId: string): { ok: true } | { ok: false; reason: string } {
  const item = character.inventory.find((i) => i.id === itemId);
  if (!item) return { ok: false, reason: 'Предмет не найден' };
  if (item.attuned) return { ok: true };
  if (attunedCount(character) >= MAX_ATTUNEMENT_SLOTS) {
    return { ok: false, reason: `Можно настроиться не более чем на ${MAX_ATTUNEMENT_SLOTS} предмета` };
  }
  return { ok: true };
}

/**
 * Toggles attunement on an item. Attuning respects the 3-slot limit and automatically marks the item
 * as equipped if it is a wearable/wondrous magic item; unattuning leaves it in the inventory.
 */
export function toggleAttuneItem(character: Character, itemId: string): { character: Character; error?: string } {
  const item = character.inventory.find((i) => i.id === itemId);
  if (!item) return { character, error: 'Предмет не найден' };
  if (!item.attuned) {
    const check = canAttune(character, itemId);
    if (!check.ok) return { character, error: check.reason };
  }
  const nextAttuned = !item.attuned;
  const inventory = character.inventory.map((i) =>
    i.id === itemId
      ? {
          ...i,
          attuned: nextAttuned || undefined,
          // Auto-equip wondrous items when attuning so their bonuses activate immediately.
          equipped: nextAttuned && i.type === 'item' ? true : i.equipped,
        }
      : i,
  );
  return { character: { ...character, inventory } };
}

/** Changes the remaining charges on a magic item, clamped to `[0, max]`. */
export function changeItemCharges(character: Character, itemId: string, delta: number): Character {
  return {
    ...character,
    inventory: character.inventory.map((item) => {
      if (item.id !== itemId || !item.charges) return item;
      const current = Math.max(0, Math.min(item.charges.max, item.charges.current + delta));
      return current === item.charges.current ? item : { ...item, charges: { ...item.charges, current } };
    }),
  };
}

/** Enchantment attack bonus of a weapon (+1/+2/+3 + structured attack bonus), 0 if unattuned when required. */
export function weaponMagicAttackBonus(item: Pick<InventoryItem, 'magicBonus' | 'bonuses' | 'requiresAttunement' | 'attuned'>): number {
  if (!isAttunementMet(item)) return 0;
  return (item.magicBonus ?? 0) + (item.bonuses?.attack ?? 0);
}

/** Enchantment damage bonus of a weapon (+1/+2/+3 + structured damage bonus), 0 if unattuned when required. */
export function weaponMagicDamageBonus(item: Pick<InventoryItem, 'magicBonus' | 'bonuses' | 'requiresAttunement' | 'attuned'>): number {
  if (!isAttunementMet(item)) return 0;
  return (item.magicBonus ?? 0) + (item.bonuses?.damage ?? 0);
}

/** Extra elemental/magical damage die of a weapon (Flame Tongue 2d6 fire, Frost Brand 1d6 cold). */
export function weaponMagicExtraDamage(
  item: Pick<InventoryItem, 'bonuses' | 'requiresAttunement' | 'attuned'>,
): DamageComponent | undefined {
  if (!isAttunementMet(item)) return undefined;
  const extra = item.bonuses?.extraDamage;
  return extra && extra.damage.trim() ? extra : undefined;
}

/** Enchantment AC bonus of armor or a shield (+1/+2/+3), 0 if unattuned when required. */
export function armorMagicBonus(item: Pick<InventoryItem, 'magicBonus' | 'requiresAttunement' | 'attuned'>): number {
  if (!isAttunementMet(item)) return 0;
  return item.magicBonus ?? 0;
}

export interface AggregatedItemBonuses {
  ac: number;
  saves: number;
  checks: number;
  spellAttack: number;
  spellDC: number;
  speed: number;
  initiative: number;
  darkvision: number;
  resistances: string[];
  abilities: Record<string, number>;
  abilityFloors: Record<string, number>;
}

/** Aggregates all structured bonuses from active (equipped + attuned when required) magic items. */
export function aggregateItemBonuses(inventory: readonly InventoryItem[] | undefined): AggregatedItemBonuses {
  const out: AggregatedItemBonuses = {
    ac: 0,
    saves: 0,
    checks: 0,
    spellAttack: 0,
    spellDC: 0,
    speed: 0,
    initiative: 0,
    darkvision: 0,
    resistances: [],
    abilities: {},
    abilityFloors: {},
  };
  if (!inventory || inventory.length === 0) return out;
  const seenRes = new Set<string>();

  for (const item of inventory) {
    if (!isItemActive(item)) continue;
    const b = item.bonuses;
    if (!b) continue;
    if (b.ac) out.ac += b.ac;
    if (b.saves) out.saves += b.saves;
    if (b.checks) out.checks += b.checks;
    if (b.spellAttack) out.spellAttack += b.spellAttack;
    if (b.spellDC) out.spellDC += b.spellDC;
    if (b.speed) out.speed += b.speed;
    if (b.initiative) out.initiative += b.initiative;
    if (b.darkvision && b.darkvision > out.darkvision) out.darkvision = b.darkvision;
    if (b.resistances) {
      for (const r of b.resistances) {
        const key = r.trim().toLowerCase();
        if (key && !seenRes.has(key)) {
          seenRes.add(key);
          out.resistances.push(r.trim());
        }
      }
    }
    if (b.abilities) {
      for (const [attr, val] of Object.entries(b.abilities)) {
        if (val) out.abilities[attr] = (out.abilities[attr] ?? 0) + val;
      }
    }
    if (b.abilityFloors) {
      for (const [attr, floor] of Object.entries(b.abilityFloors)) {
        if (floor && floor > (out.abilityFloors[attr] ?? 0)) out.abilityFloors[attr] = floor;
      }
    }
  }
  return out;
}

/** Recharges magic item charges during a short or long rest (dawn items recharge on long rest). */
export function rechargeItemsOnRest(
  inventory: readonly InventoryItem[],
  kind: RestKind,
  random: RandomSource = Math.random,
): { inventory: InventoryItem[]; changes: RestChange[] } {
  const changes: RestChange[] = [];
  const next = inventory.map((item) => {
    const charges = item.charges;
    if (!charges || charges.max <= 0 || charges.current >= charges.max) return item;
    const mode = charges.recharge ?? 'dawn';
    const shouldRecharge = mode === 'short' || (kind === 'long' && (mode === 'long' || mode === 'dawn'));
    if (!shouldRecharge) return item;

    let gain = charges.max - charges.current;
    if (charges.rechargeDice?.trim()) {
      const rolled = rollFormula(charges.rechargeDice, random);
      if (rolled.total > 0) gain = Math.min(gain, rolled.total);
    }
    const after = Math.min(charges.max, charges.current + Math.max(0, gain));
    if (after === charges.current) return item;
    changes.push({
      id: `item-charges-${item.id}`,
      label: `Заряды: ${item.name}`,
      before: charges.current,
      after,
      max: charges.max,
    });
    return { ...item, charges: { ...charges, current: after } };
  });
  return { inventory: next, changes };
}
