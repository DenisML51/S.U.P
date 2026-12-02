import React, { useState } from 'react';
import {
  ATTRIBUTES_LIST,
  ITEM_RARITY_LABELS,
  ITEM_RARITY_ORDER,
  LIMB_IDS,
  LIMB_NAMES,
  MAX_ATTUNEMENT_SLOTS,
  attunedCount,
  createEntityId,
  isMagicItem,
  isShield,
  isStackable,
  isWeaponStack,
  itemQuantity,
  removeItem,
  saveItem,
} from '@itd/game-logic';
import type {
  Character,
  InventoryItem,
  ItemBonuses,
  ItemRarity,
  ItemRecharge,
  ItemType,
  LimbArmor,
  WeaponClass,
} from '@itd/schema';
import { useCharacterStore } from '../../../store/useCharacterStore';
import { ITEM_TYPE_LABEL, itemClassName, itemKindLabel } from '../../../ui/characterLabels';
import { MarkdownField, NumberField, Segmented, Select, Switch } from '../../../ui/forms';
import { Button, Field, IconButton, Input } from '../../../ui/primitives';
import { Prose } from '../../../ui/Prose';
import { IconMinus, IconPlus } from '../../../ui/icons';
import { damageParts } from '../parts/damage';
import { useInventory, withBuild } from '../useInventory';
import { EntryForm, EntryView, useEntryDraft } from './entry';
import {
  CardRule,
  DamageEditor,
  DamageFigures,
  FormSection,
  KeyFacts,
  MinorFacts,
  EntryBadge,
  EntryNameField,
} from './parts';

const TYPE_OPTIONS: ItemType[] = ['item', 'weapon', 'armor', 'ammunition'];
const MAGIC_BONUS_OPTIONS = [0, 1, 2, 3] as const;
const RECHARGE_LABELS: Record<ItemRecharge, string> = {
  dawn: 'На рассвете (долгий отдых)',
  long: 'Долгий отдых',
  short: 'Короткий отдых',
  manual: 'Вручную',
};

export const isEquippable = (item: InventoryItem) =>
  item.type === 'armor' ||
  item.type === 'weapon' ||
  isShield(item) ||
  Boolean(item.requiresAttunement || item.magicBonus || (item.bonuses && Object.keys(item.bonuses).length > 0));

/** Armour that covers no limb: each one counts as unarmoured. */
const NO_LIMB_ARMOR: LimbArmor = { head: 0, torso: 0, rightArm: 0, leftArm: 0, rightLeg: 0, leftLeg: 0 };

const blankItem = (): InventoryItem => ({
  id: createEntityId('item'),
  name: '',
  type: 'item',
  equipped: false,
  weight: 0,
  cost: 0,
  description: '',
  quantity: 1,
});

/** "КБ 14 + ЛВК (макс. 2)": what a piece of armour gives. */
const armorValue = (item: InventoryItem) => {
  const magic = item.magicBonus ?? 0;
  if (isShield(item)) return `+${2 + magic}`;
  const dex = !item.dexModifier
    ? ''
    : item.maxDexModifier == null
      ? ' + ЛВК'
      : ` + ЛВК ≤ ${item.maxDexModifier}`;
  return `${(item.baseAC ?? 10) + magic}${dex}`;
};

function cleanBonuses(b: ItemBonuses | undefined): ItemBonuses | undefined {
  if (!b) return undefined;
  const out: ItemBonuses = {};
  if (b.attack) out.attack = b.attack;
  if (b.damage) out.damage = b.damage;
  if (b.extraDamage?.damage?.trim()) out.extraDamage = { damage: b.extraDamage.damage.trim(), type: b.extraDamage.type.trim() };
  if (b.ac) out.ac = b.ac;
  if (b.saves) out.saves = b.saves;
  if (b.checks) out.checks = b.checks;
  if (b.spellAttack) out.spellAttack = b.spellAttack;
  if (b.spellDC) out.spellDC = b.spellDC;
  if (b.speed) out.speed = b.speed;
  if (b.initiative) out.initiative = b.initiative;
  if (b.darkvision) out.darkvision = b.darkvision;
  const res = (b.resistances ?? []).map((r) => r.trim()).filter(Boolean);
  if (res.length > 0) out.resistances = res;
  if (b.abilities) {
    const entries = Object.entries(b.abilities).filter(([, v]) => v !== 0);
    if (entries.length > 0) out.abilities = Object.fromEntries(entries);
  }
  if (b.abilityFloors) {
    const entries = Object.entries(b.abilityFloors).filter(([, v]) => v > 0);
    if (entries.length > 0) out.abilityFloors = Object.fromEntries(entries);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** An item: what it is, what it gives when worn, and how many there are. */
export const ItemDialog: React.FC<{ open: boolean; id?: string; edit?: boolean; onClose: () => void }> = ({
  open,
  id,
  edit,
  onClose,
}) => {
  const character = useCharacterStore((s) => s.character) as Character;
  const updateCharacter = useCharacterStore((s) => s.updateCharacter);
  const inventory = useInventory();
  const { entry, draft, setDraft, startEditing, stopEditing } = useEntryDraft(
    character.inventory,
    id,
    edit,
    blankItem,
    (i) => ({
      ...i,
      damageComponents: damageParts(i),
    }),
  );

  const remove = () => {
    if (entry)
      updateCharacter((doc) => removeItem(doc, entry.id), {
        log: { message: `Удалён предмет: ${entry.name}`, type: 'inventory' },
      });
    onClose();
  };

  const [magicExpanded, setMagicExpanded] = useState(false);

  if (draft) {
    const set = (patch: Partial<InventoryItem>) => setDraft({ ...draft, ...patch });
    const setBonus = (patch: Partial<ItemBonuses>) => set({ bonuses: { ...draft.bonuses, ...patch } });
    const showMagic = magicExpanded || isMagicItem(draft);
    const floorEntry = Object.entries(draft.bonuses?.abilityFloors ?? {}).find(([, v]) => v > 0);
    const save = () => {
      const parts = (draft.damageComponents ?? []).filter((p) => p.damage.trim());
      const weapon = draft.type === 'weapon';
      const cleanedBonuses = cleanBonuses(draft.bonuses);
      const cleanedCharges =
        draft.charges && draft.charges.max > 0
          ? {
              max: Math.max(1, Math.trunc(draft.charges.max)),
              current: Math.max(0, Math.min(Math.trunc(draft.charges.max), Math.trunc(draft.charges.current))),
              recharge: draft.charges.recharge ?? 'dawn',
              rechargeDice: draft.charges.rechargeDice?.trim() || undefined,
            }
          : undefined;
      const saved: InventoryItem = {
        ...draft,
        name: draft.name.trim(),
        // A thrown weapon may be a counted stack (eight javelins); other weapons are one each.
        quantity: isStackable(draft)
          ? Math.max(0, draft.quantity ?? 1)
          : weapon && draft.thrown && draft.quantity !== undefined
            ? Math.max(0, draft.quantity)
            : undefined,
        shield: draft.type === 'armor' ? draft.shield || undefined : undefined,
        thrown: weapon ? draft.thrown || undefined : undefined,
        ammunitionType: weapon && draft.weaponClass === 'ranged' && !draft.thrown ? draft.ammunitionType?.trim() || undefined : undefined,
        damageComponents: weapon ? parts : undefined,
        damage: weapon ? parts[0]?.damage : undefined,
        damageType: weapon ? parts[0]?.type : undefined,
        weaponClass: weapon ? (draft.weaponClass ?? 'melee') : undefined,
        magicBonus: draft.magicBonus || undefined,
        rarity: draft.rarity || undefined,
        requiresAttunement: draft.requiresAttunement || undefined,
        attuned: draft.requiresAttunement ? draft.attuned || undefined : undefined,
        bonuses: cleanedBonuses,
        charges: cleanedCharges,
      };
      updateCharacter(
        (doc) => withBuild(saveItem(doc, saved)),
        entry ? undefined : { log: { message: `Получен предмет: ${saved.name}`, type: 'inventory' } },
      );
      if (entry && !edit) stopEditing();
      else onClose();
    };
    return (
      <EntryForm
        open={open}
        onClose={onClose}
        what="предмет"
        onDelete={remove}
        isNew={!entry}
        name={draft.name}
        eyebrow={entry ? 'Предмет · правка' : 'Новый предмет'}
        canSave={!!draft.name.trim()}
        onSave={save}
        onCancel={entry && !edit ? stopEditing : onClose}
      >
        <EntryNameField kind="item" draft={draft} set={set} />
        <div className="flex items-end gap-5">
          <FormSection label="Тип">
            <Segmented
              label="Тип"
              value={draft.type}
              onChange={(type) =>
                set({ type, quantity: isStackable({ type }) ? (draft.quantity ?? 1) : undefined })
              }
              options={TYPE_OPTIONS.map((t) => ({ value: t, label: ITEM_TYPE_LABEL[t] }))}
            />
          </FormSection>
          <Field label="Категория" className="min-w-0 flex-1">
            {(props) => (
              <Input
                {...props}
                value={itemClassName(draft.itemClass)}
                placeholder="Зелья, инструменты…"
                onChange={(e) => set({ itemClass: e.target.value || undefined })}
              />
            )}
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-4">
          {isStackable(draft) && (
            <Field label="Количество">
              {({ id }) => (
                <NumberField
                  id={id}
                  min={0}
                  value={draft.quantity ?? 1}
                  onChange={(quantity) => set({ quantity })}
                  className="w-full"
                />
              )}
            </Field>
          )}
          <Field label="Вес, фнт">
            {({ id }) => (
              <NumberField
                id={id}
                min={0}
                step={0.5}
                value={draft.weight}
                onChange={(weight) => set({ weight })}
                className="w-full"
              />
            )}
          </Field>
          <Field label="Цена, зм">
            {({ id }) => (
              <NumberField
                id={id}
                min={0}
                value={draft.cost}
                onChange={(cost) => set({ cost })}
                className="w-full"
              />
            )}
          </Field>
        </div>

        {draft.type === 'armor' && (
          <div className="flex flex-wrap items-end gap-5">
            <Switch
              className="pb-2"
              checked={!!draft.shield}
              onChange={(shield) => set({ shield })}
              label="Щит (+2 к КБ)"
            />
            {!isShield(draft) && (
              <>
                <Field label="Базовый КБ">
                  {({ id }) => (
                    <NumberField
                      id={id}
                      min={0}
                      value={draft.baseAC ?? 10}
                      onChange={(baseAC) => set({ baseAC })}
                      className="w-32"
                    />
                  )}
                </Field>
                <Switch
                  className="pb-2"
                  checked={!!draft.dexModifier}
                  onChange={(dexModifier) => set({ dexModifier })}
                  label="Плюс ловкость"
                />
                {draft.dexModifier && (
                  <>
                    <Switch
                      className="pb-2"
                      checked={draft.maxDexModifier != null}
                      onChange={(capped) => set({ maxDexModifier: capped ? 2 : null })}
                      label="Предел ловкости"
                    />
                    {draft.maxDexModifier != null && (
                      <NumberField
                        label="Максимум ловкости"
                        min={0}
                        value={draft.maxDexModifier}
                        onChange={(maxDexModifier) => set({ maxDexModifier })}
                        className="w-28"
                      />
                    )}
                  </>
                )}
              </>
            )}
          </div>
        )}
        {draft.type === 'armor' && !isShield(draft) && (
          <FormSection label="КБ конечностей" aside={<span className="text-xs text-ink-faint">0 — не закрыта: 10 + ЛВК</span>}>
            <div className="grid grid-cols-3 gap-x-4 gap-y-3">
              {LIMB_IDS.map((limb) => (
                <Field key={limb} label={LIMB_NAMES[limb]}>
                  {({ id }) => (
                    <NumberField
                      id={id}
                      min={0}
                      value={draft.limbACs?.[limb] ?? 0}
                      onChange={(value) => set({ limbACs: { ...NO_LIMB_ARMOR, ...draft.limbACs, [limb]: value } })}
                      className="w-full"
                    />
                  )}
                </Field>
              ))}
            </div>
          </FormSection>
        )}

        {draft.type === 'weapon' && (
          <>
            <FormSection label="Дальность">
              <Segmented<WeaponClass>
                label="Дальность"
                value={draft.weaponClass ?? 'melee'}
                onChange={(weaponClass) => set({ weaponClass })}
                options={[
                  { value: 'melee', label: 'ближний бой' },
                  { value: 'ranged', label: 'дальний бой' },
                ]}
              />
            </FormSection>
            <div className="flex flex-wrap items-end gap-5">
              <Switch
                className="pb-2"
                checked={!!draft.thrown}
                onChange={(thrown) => set({ thrown })}
                label="Метательное"
              />
              {draft.thrown && (
                <Field label="Сколько штук" hint="Если их несколько: каждый бросок тратит одно">
                  {({ id }) => (
                    <NumberField
                      id={id}
                      min={0}
                      value={draft.quantity ?? 1}
                      onChange={(quantity) => set({ quantity })}
                      className="w-32"
                    />
                  )}
                </Field>
              )}
              {draft.weaponClass === 'ranged' && !draft.thrown && (
                <Field label="Боеприпасы" className="min-w-0 flex-1">
                  {(props) => (
                    <Input
                      {...props}
                      value={draft.ammunitionType ?? ''}
                      placeholder="Стрелы, болты…"
                      onChange={(e) => set({ ammunitionType: e.target.value || undefined })}
                    />
                  )}
                </Field>
              )}
            </div>
            <DamageEditor
              required
              value={draft.damageComponents ?? []}
              onChange={(damageComponents) => set({ damageComponents })}
            />
          </>
        )}

        <div className="space-y-3 rounded border border-line/50 bg-inset/30 p-3">
          <div className="flex items-center justify-between gap-3">
            <Switch
              checked={showMagic}
              onChange={(on) => {
                setMagicExpanded(on);
                if (!on) {
                  set({
                    magicBonus: undefined,
                    rarity: undefined,
                    requiresAttunement: undefined,
                    attuned: undefined,
                    bonuses: undefined,
                    charges: undefined,
                  });
                }
              }}
              label="Магический предмет (+1 / +2 / +3, настройка, бонусы)"
            />
          </div>
          {showMagic && (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-end gap-4">
                <FormSection label="Зачарование">
                  <Segmented
                    label="Зачарование"
                    value={String(draft.magicBonus ?? 0)}
                    onChange={(v) => set({ magicBonus: Number(v) || undefined })}
                    options={MAGIC_BONUS_OPTIONS.map((n) => ({ value: String(n), label: n === 0 ? 'нет' : `+${n}` }))}
                  />
                </FormSection>
                <Field label="Редкость" className="min-w-[10rem] flex-1">
                  {({ id }) => (
                    <Select
                      id={id}
                      value={draft.rarity ?? ''}
                      onChange={(val) => set({ rarity: (val as ItemRarity) || undefined })}
                      options={[
                        { value: '', label: 'Без редкости' },
                        ...ITEM_RARITY_ORDER.map((r) => ({ value: r, label: ITEM_RARITY_LABELS[r] })),
                      ]}
                    />
                  )}
                </Field>
                <Switch
                  className="pb-2"
                  checked={!!draft.requiresAttunement}
                  onChange={(requiresAttunement) => set({ requiresAttunement })}
                  label="Требует настройки"
                />
              </div>

              <div className="grid grid-cols-4 gap-3">
                <Field label="Бонус КБ">
                  {({ id }) => (
                    <NumberField
                      id={id}
                      signed
                      value={draft.bonuses?.ac ?? 0}
                      onChange={(ac) => setBonus({ ac: ac || undefined })}
                      className="w-full"
                    />
                  )}
                </Field>
                <Field label="Спасброски">
                  {({ id }) => (
                    <NumberField
                      id={id}
                      signed
                      value={draft.bonuses?.saves ?? 0}
                      onChange={(saves) => setBonus({ saves: saves || undefined })}
                      className="w-full"
                    />
                  )}
                </Field>
                <Field label="Проверки">
                  {({ id }) => (
                    <NumberField
                      id={id}
                      signed
                      value={draft.bonuses?.checks ?? 0}
                      onChange={(checks) => setBonus({ checks: checks || undefined })}
                      className="w-full"
                    />
                  )}
                </Field>
                <Field label="Скорость, фт">
                  {({ id }) => (
                    <NumberField
                      id={id}
                      signed
                      step={5}
                      value={draft.bonuses?.speed ?? 0}
                      onChange={(speed) => setBonus({ speed: speed || undefined })}
                      className="w-full"
                    />
                  )}
                </Field>
                <Field label="Атака закл.">
                  {({ id }) => (
                    <NumberField
                      id={id}
                      signed
                      value={draft.bonuses?.spellAttack ?? 0}
                      onChange={(spellAttack) => setBonus({ spellAttack: spellAttack || undefined })}
                      className="w-full"
                    />
                  )}
                </Field>
                <Field label="СЛ закл.">
                  {({ id }) => (
                    <NumberField
                      id={id}
                      signed
                      value={draft.bonuses?.spellDC ?? 0}
                      onChange={(spellDC) => setBonus({ spellDC: spellDC || undefined })}
                      className="w-full"
                    />
                  )}
                </Field>
                <Field label="Инициатива">
                  {({ id }) => (
                    <NumberField
                      id={id}
                      signed
                      value={draft.bonuses?.initiative ?? 0}
                      onChange={(initiative) => setBonus({ initiative: initiative || undefined })}
                      className="w-full"
                    />
                  )}
                </Field>
                <Field label="Тёмное зрение">
                  {({ id }) => (
                    <NumberField
                      id={id}
                      min={0}
                      max={300}
                      step={30}
                      value={draft.bonuses?.darkvision ?? 0}
                      onChange={(darkvision) => setBonus({ darkvision: darkvision || undefined })}
                      className="w-full"
                    />
                  )}
                </Field>
              </div>

              {draft.type === 'weapon' && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Доп. урон (кости)" hint="Напр., 2d6 для Огненного языка">
                    {(props) => (
                      <Input
                        {...props}
                        value={draft.bonuses?.extraDamage?.damage ?? ''}
                        placeholder="2d6"
                        onChange={(e) =>
                          setBonus({
                            extraDamage: e.target.value
                              ? { damage: e.target.value, type: draft.bonuses?.extraDamage?.type ?? 'Огонь' }
                              : undefined,
                          })
                        }
                      />
                    )}
                  </Field>
                  <Field label="Тип доп. урона">
                    {(props) => (
                      <Input
                        {...props}
                        value={draft.bonuses?.extraDamage?.type ?? ''}
                        placeholder="Огонь, Холод, Излучение…"
                        onChange={(e) =>
                          setBonus({
                            extraDamage: { damage: draft.bonuses?.extraDamage?.damage ?? '', type: e.target.value },
                          })
                        }
                      />
                    )}
                  </Field>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <Field label="Сопротивления" hint="Через запятую: Огонь, Холод">
                  {(props) => (
                    <Input
                      {...props}
                      value={(draft.bonuses?.resistances ?? []).join(', ')}
                      placeholder="Огонь, Яд…"
                      onChange={(e) =>
                        setBonus({
                          resistances: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  )}
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Порог хар-ки">
                    {({ id }) => (
                      <Select
                        id={id}
                        value={floorEntry?.[0] ?? ''}
                        onChange={(attr) => {
                          setBonus({ abilityFloors: attr ? { [attr]: floorEntry?.[1] ?? 19 } : undefined });
                        }}
                        options={[
                          { value: '', label: 'Нет' },
                          ...ATTRIBUTES_LIST.map((a) => ({ value: a.id, label: a.name })),
                        ]}
                      />
                    )}
                  </Field>
                  {floorEntry && (
                    <Field label="Минимум">
                      {({ id }) => (
                        <NumberField
                          id={id}
                          min={0}
                          max={30}
                          value={floorEntry[1]}
                          onChange={(val) => {
                            setBonus({ abilityFloors: val > 0 ? { [floorEntry[0]]: val } : undefined });
                          }}
                          className="w-full"
                        />
                      )}
                    </Field>
                  )}
                </div>
              </div>

              <div className="space-y-2 border-t border-line/40 pt-2">
                <Switch
                  checked={!!draft.charges}
                  onChange={(on) =>
                    set({
                      charges: on ? { current: 3, max: 3, recharge: 'dawn', rechargeDice: '1d3' } : undefined,
                    })
                  }
                  label="Есть заряды"
                />
                {draft.charges && (
                  <div className="grid grid-cols-3 gap-3">
                    <Field label="Макс. зарядов">
                      {({ id }) => (
                        <NumberField
                          id={id}
                          min={1}
                          value={draft.charges!.max}
                          onChange={(max) =>
                            set({
                              charges: {
                                ...draft.charges!,
                                max,
                                current: Math.min(draft.charges!.current, max),
                              },
                            })
                          }
                          className="w-full"
                        />
                      )}
                    </Field>
                    <Field label="Восстановление">
                      {({ id }) => (
                        <Select
                          id={id}
                          value={draft.charges!.recharge ?? 'dawn'}
                          onChange={(val) =>
                            set({ charges: { ...draft.charges!, recharge: val as ItemRecharge } })
                          }
                          options={(Object.keys(RECHARGE_LABELS) as ItemRecharge[]).map((k) => ({
                            value: k,
                            label: RECHARGE_LABELS[k],
                          }))}
                        />
                      )}
                    </Field>
                    <Field label="Кости восст." hint="Пусто = до максимума">
                      {(props) => (
                        <Input
                          {...props}
                          value={draft.charges!.rechargeDice ?? ''}
                          placeholder="1d6+1"
                          onChange={(e) =>
                            set({ charges: { ...draft.charges!, rechargeDice: e.target.value || undefined } })
                          }
                        />
                      )}
                    </Field>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <Field label="Описание">
          {({ id }) => (
            <MarkdownField
              id={id}
              value={draft.description}
              onChange={(description) => set({ description })}
              rows={4}
            />
          )}
        </Field>
      </EntryForm>
    );
  }

  if (!entry) return null;
  const stackable = isStackable(entry) || isWeaponStack(entry);
  const quantity = itemQuantity(entry);
  const parts = entry.type === 'weapon' ? damageParts(entry) : [];
  const toggleEquip = () => inventory.toggleEquip(entry);
  const toggleAttune = () => inventory.toggleAttune(entry);
  const changeQuantity = (delta: number) => inventory.changeQuantity(entry, delta);
  const changeCharges = (delta: number) => inventory.changeCharges(entry, delta);
  const attunedTotal = attunedCount(character);

  const facts = [
    ...(entry.type === 'armor'
      ? [{ label: isShield(entry) ? 'Щит' : 'Класс брони', value: armorValue(entry) }]
      : []),
    ...(parts.length > 0 ? [{ label: 'Урон', value: <DamageFigures parts={parts} /> }] : []),
    ...(entry.magicBonus ? [{ label: 'Зачарование', value: entry.magicBonus > 0 ? `+${entry.magicBonus}` : `${entry.magicBonus}` }] : []),
  ];

  const bonusSummary: (readonly [string, string])[] = [];
  if (entry.bonuses?.ac) bonusSummary.push(['Бонус к КБ', `${entry.bonuses.ac > 0 ? '+' : ''}${entry.bonuses.ac}`]);
  if (entry.bonuses?.saves) bonusSummary.push(['Спасброски', `${entry.bonuses.saves > 0 ? '+' : ''}${entry.bonuses.saves}`]);
  if (entry.bonuses?.checks) bonusSummary.push(['Проверки', `${entry.bonuses.checks > 0 ? '+' : ''}${entry.bonuses.checks}`]);
  if (entry.bonuses?.spellAttack) bonusSummary.push(['Атака заклинаний', `${entry.bonuses.spellAttack > 0 ? '+' : ''}${entry.bonuses.spellAttack}`]);
  if (entry.bonuses?.spellDC) bonusSummary.push(['СЛ заклинаний', `${entry.bonuses.spellDC > 0 ? '+' : ''}${entry.bonuses.spellDC}`]);
  if (entry.bonuses?.speed) bonusSummary.push(['Скорость', `${entry.bonuses.speed > 0 ? '+' : ''}${entry.bonuses.speed} фт`]);
  if (entry.bonuses?.initiative) bonusSummary.push(['Инициатива', `${entry.bonuses.initiative > 0 ? '+' : ''}${entry.bonuses.initiative}`]);
  if (entry.bonuses?.darkvision) bonusSummary.push(['Тёмное зрение', `${entry.bonuses.darkvision} фт`]);
  if (entry.bonuses?.extraDamage?.damage) {
    bonusSummary.push(['Доп. урон', `${entry.bonuses.extraDamage.damage} ${entry.bonuses.extraDamage.type}`.trim()]);
  }
  if (entry.bonuses?.resistances?.length) bonusSummary.push(['Сопротивление', entry.bonuses.resistances.join(', ')]);
  if (entry.bonuses?.abilityFloors) {
    for (const [attr, floor] of Object.entries(entry.bonuses.abilityFloors)) {
      const label = ATTRIBUTES_LIST.find((a) => a.id === attr)?.name ?? attr;
      bonusSummary.push([label, `не ниже ${floor}`]);
    }
  }

  return (
    <EntryView
      icon={<EntryBadge kind="item" entry={entry} />}
      open={open}
      onClose={onClose}
      what="предмет"
      onDelete={remove}
      name={entry.name}
      eyebrow={[
        itemKindLabel(entry),
        entry.rarity && ITEM_RARITY_LABELS[entry.rarity],
        entry.equipped && 'надето',
        entry.attuned ? 'настроен' : entry.requiresAttunement ? 'требует настройки' : false,
      ]
        .filter(Boolean)
        .join(' · ')}
      onEdit={startEditing}
      primary={
        (isEquippable(entry) || entry.requiresAttunement) && (
          <div className="flex flex-wrap items-center gap-2">
            {isEquippable(entry) && (
              <Button variant="primary" onClick={toggleEquip} data-autofocus>
                {entry.equipped ? 'Снять' : 'Надеть'}
              </Button>
            )}
            {entry.requiresAttunement && (
              <Button variant={entry.attuned ? 'secondary' : 'ghost'} onClick={toggleAttune}>
                {entry.attuned
                  ? 'Снять настройку'
                  : `Настроиться (${attunedTotal}/${MAX_ATTUNEMENT_SLOTS})`}
              </Button>
            )}
          </div>
        )
      }
    >
      {entry.charges && (
        <div className="ui-resource-count">
          <IconButton
            label="Потратить заряд"
            size={40}
            disabled={entry.charges.current <= 0}
            onClick={() => changeCharges(-1)}
          >
            <IconMinus width={18} height={18} />
          </IconButton>
          <span className="ui-display ui-numeric">
            {entry.charges.current}/{entry.charges.max}
          </span>
          <IconButton
            label="Восстановить заряд"
            size={40}
            disabled={entry.charges.current >= entry.charges.max}
            onClick={() => changeCharges(1)}
          >
            <IconPlus width={18} height={18} />
          </IconButton>
        </div>
      )}
      {stackable && (
        <div className="ui-resource-count">
          <IconButton
            label="Потратить один"
            size={40}
            disabled={quantity <= 0}
            onClick={() => changeQuantity(-1)}
          >
            <IconMinus width={18} height={18} />
          </IconButton>
          <span className="ui-display ui-numeric">{quantity}</span>
          <IconButton label="Добавить один" size={40} onClick={() => changeQuantity(1)}>
            <IconPlus width={18} height={18} />
          </IconButton>
        </div>
      )}
      {facts.length > 0 && <KeyFacts facts={facts} />}
      <MinorFacts
        facts={[
          ...bonusSummary,
          entry.charges &&
            ([
              'Заряды',
              `${RECHARGE_LABELS[entry.charges.recharge ?? 'dawn']}${entry.charges.rechargeDice ? ` (${entry.charges.rechargeDice})` : ''}`,
            ] as const),
          entry.type === 'weapon' &&
            (['Дальность', entry.weaponClass === 'ranged' ? 'дальний бой' : 'ближний бой'] as const),
          entry.thrown && (['Метательное', isWeaponStack(entry) ? 'бросок тратит одно' : 'да'] as const),
          !!entry.ammunitionType && (['Боеприпасы', entry.ammunitionType] as const),
          entry.weight > 0 &&
            ([
              'Вес',
              `${entry.weight} фнт${stackable && quantity > 1 ? ` · всего ${Math.round(entry.weight * quantity * 100) / 100}` : ''}`,
            ] as const),
          entry.cost > 0 && (['Цена', `${entry.cost} зм`] as const),
        ]}
      />
      {entry.description.trim() && (
        <>
          <CardRule />
          <Prose>{entry.description}</Prose>
        </>
      )}
    </EntryView>
  );
};
