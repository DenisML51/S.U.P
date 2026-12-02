import React from 'react';
import { ICONS as CATALOG_ICONS, type GameIconId as CatalogIconId } from './gameIconCatalog';
import { cx } from './primitives';

type IconSvg = React.FC<React.SVGProps<SVGSVGElement>>;

/**
 * Wraps a genuine 512x512 RPG illustration from game-icons.net in a fine-line copperplate
 * engraving treatment (translucent fill + crisp etched contour), matching the Fable HUD aesthetic.
 */
const etched = (sourceId: CatalogIconId): IconSvg => {
  const Source = CATALOG_ICONS[sourceId];
  const EtchedIcon: IconSvg = ({ className, ...props }) => (
    <Source {...props} className={cx('ui-etched-icon', className)} />
  );
  return EtchedIcon;
};

export const FABLE_ICONS = {
  // --- Weapons & Martial ---
  'fb:sword': etched('broadsword'),
  'fb:flourish': etched('sword-clash'),
  'fb:sword-brandish': etched('sword-brandish'),
  'fb:rune-sword': etched('rune-sword'),
  'fb:dagger': etched('cloak-dagger'),
  'fb:bow': etched('bow-arrow'),
  'fb:arrow': etched('high-shot'),
  'fb:axe': etched('battle-axe'),
  'fb:hammer': etched('warhammer'),
  'fb:shield': etched('dragon-shield'),
  'fb:healing-shield': etched('healing-shield'),
  'fb:staff': etched('wizard-staff'),
  'fb:wand': etched('crystal-wand'),
  'fb:fencing': etched('sword-spin'),

  // --- Magic & Elements ---
  'fb:flame': etched('flame'),
  'fb:fire-ray': etched('fire-ray'),
  'fb:fire-bowl': etched('fire-bowl'),
  'fb:lightning': etched('lightning-storm'),
  'fb:frost': etched('ice-spell-cast'),
  'fb:arcane': etched('magic-palm'),
  'fb:bolt-cast': etched('bolt-spell-cast'),
  'fb:wind': etched('whirlwind'),
  'fb:sun': etched('sun-spear'),
  'fb:moon': etched('moon-orbit'),
  'fb:star': etched('star-swirl'),
  'fb:heal': etched('heart-wings'),
  'fb:soul': etched('soul'),
  'fb:skull': etched('death-skull'),
  'fb:reaper': etched('grim-reaper'),
  'fb:eye': etched('all-seeing-eye'),
  'fb:third-eye': etched('third-eye'),
  'fb:pentagram': etched('pentagram-rose'),

  // --- Albion, Nature & Traits ---
  'fb:feather': etched('feather'),
  'fb:wing': etched('feathered-wing'),
  'fb:fairy': etched('fairy'),
  'fb:unicorn': etched('unicorn'),
  'fb:chicken': etched('owl'),
  'fb:raven': etched('raven'),
  'fb:fox': etched('fox-head'),
  'fb:wolf': etched('wolf-howl'),
  'fb:deer': etched('deer'),
  'fb:leaf': etched('oak-leaf'),
  'fb:rose': etched('rose'),
  'fb:mushroom': etched('mushroom'),
  'fb:crown': etched('laurel-crown'),
  'fb:jester': etched('jester-hat'),
  'fb:mask': etched('hooded-figure'),
  'fb:lute': etched('lyre'),
  'fb:harp': etched('harp'),
  'fb:campfire': etched('campfire'),
  'fb:heart': etched('crowned-heart'),
  'fb:hourglass': etched('hourglass'),

  // --- Relics & Items ---
  'fb:potion': etched('health-potion'),
  'fb:magic-potion': etched('magic-potion'),
  'fb:flask': etched('bubbling-flask'),
  'fb:grail': etched('holy-grail'),
  'fb:chalice': etched('chalice-drops'),
  'fb:scroll': etched('scroll-unfurled'),
  'fb:book': etched('spell-book'),
  'fb:book-aura': etched('book-aura'),
  'fb:lantern': etched('lantern'),
  'fb:key': etched('key'),
  'fb:ring': etched('gems'),
  'fb:coin': etched('two-coins'),
  'fb:chest': etched('open-treasure-chest'),
} as const satisfies Record<string, IconSvg>;

export type FableIconId = keyof typeof FABLE_ICONS;

export const FABLE_ICON_GROUPS: { label: string; icons: { id: FableIconId; label: string }[] }[] = [
  {
    label: 'Оружие и бой',
    icons: [
      { id: 'fb:sword', label: 'Меч' },
      { id: 'fb:flourish', label: 'Скрещённые клинки' },
      { id: 'fb:sword-brandish', label: 'Взмах мечом' },
      { id: 'fb:rune-sword', label: 'Рунный клинок' },
      { id: 'fb:fencing', label: 'Вихрь клинков' },
      { id: 'fb:dagger', label: 'Плащ и кинжал' },
      { id: 'fb:bow', label: 'Лук' },
      { id: 'fb:arrow', label: 'Меткий выстрел' },
      { id: 'fb:axe', label: 'Боевой топор' },
      { id: 'fb:hammer', label: 'Боевой молот' },
      { id: 'fb:shield', label: 'Драконий щит' },
      { id: 'fb:healing-shield', label: 'Охранный щит' },
      { id: 'fb:staff', label: 'Посох мага' },
      { id: 'fb:wand', label: 'Хрустальный жезл' },
    ],
  },
  {
    label: 'Магия и стихии',
    icons: [
      { id: 'fb:flame', label: 'Пламя' },
      { id: 'fb:fire-ray', label: 'Огненный луч' },
      { id: 'fb:fire-bowl', label: 'Чаша огня' },
      { id: 'fb:lightning', label: 'Гроза' },
      { id: 'fb:frost', label: 'Ледяные чары' },
      { id: 'fb:arcane', label: 'Длань чар' },
      { id: 'fb:bolt-cast', label: 'Сотворение разряда' },
      { id: 'fb:wind', label: 'Вихрь' },
      { id: 'fb:sun', label: 'Солнечное копьё' },
      { id: 'fb:moon', label: 'Лунная орбита' },
      { id: 'fb:star', label: 'Звёздный вихрь' },
      { id: 'fb:heal', label: 'Крылатое сердце' },
      { id: 'fb:soul', label: 'Душа' },
      { id: 'fb:skull', label: 'Череп' },
      { id: 'fb:reaper', label: 'Жнец' },
      { id: 'fb:eye', label: 'Всевидящее око' },
      { id: 'fb:third-eye', label: 'Третий глаз' },
      { id: 'fb:pentagram', label: 'Роза и пентаграмма' },
    ],
  },
  {
    label: 'Альбион и природа',
    icons: [
      { id: 'fb:feather', label: 'Перо' },
      { id: 'fb:wing', label: 'Крыло' },
      { id: 'fb:fairy', label: 'Фея' },
      { id: 'fb:unicorn', label: 'Единорог' },
      { id: 'fb:chicken', label: 'Сова' },
      { id: 'fb:raven', label: 'Ворон' },
      { id: 'fb:fox', label: 'Лис' },
      { id: 'fb:wolf', label: 'Вой волка' },
      { id: 'fb:deer', label: 'Олень' },
      { id: 'fb:leaf', label: 'Дубовый лист' },
      { id: 'fb:rose', label: 'Роза' },
      { id: 'fb:mushroom', label: 'Гриб' },
      { id: 'fb:crown', label: 'Лавровый венец' },
      { id: 'fb:jester', label: 'Колпак шута' },
      { id: 'fb:mask', label: 'Капюшон' },
      { id: 'fb:lute', label: 'Лира' },
      { id: 'fb:harp', label: 'Арфа' },
      { id: 'fb:campfire', label: 'Костёр' },
      { id: 'fb:heart', label: 'Коронованное сердце' },
      { id: 'fb:hourglass', label: 'Песочные часы' },
    ],
  },
  {
    label: 'Реликвии и снадобья',
    icons: [
      { id: 'fb:potion', label: 'Зелье здоровья' },
      { id: 'fb:magic-potion', label: 'Зелье маны' },
      { id: 'fb:flask', label: 'Колба алхимика' },
      { id: 'fb:grail', label: 'Грааль' },
      { id: 'fb:chalice', label: 'Чаша' },
      { id: 'fb:scroll', label: 'Свиток' },
      { id: 'fb:book', label: 'Книга заклинаний' },
      { id: 'fb:book-aura', label: 'Сияющий гримуар' },
      { id: 'fb:lantern', label: 'Фонарь' },
      { id: 'fb:key', label: 'Ключ' },
      { id: 'fb:ring', label: 'Самоцветы' },
      { id: 'fb:coin', label: 'Монеты' },
      { id: 'fb:chest', label: 'Сундук сокровищ' },
    ],
  },
];
