import type { DndBuild } from '@itd/schema';
import { describe, expect, it } from 'vitest';
import {
  DND_MAGIC_ITEMS,
  applyBuild,
  instantiateMagicItem,
} from '../src/dnd';
import {
  MAX_ATTUNEMENT_SLOTS,
  armorClassBreakdown,
  armorClassOf,
  attributeModifier,
  attributeScore,
  attunedCount,
  changeItemCharges,
  damageAfterDefences,
  equipItem,
  heroDarkvisionFeet,
  initiativeModifier,
  isShield,
  longRest,
  parseDiceFormula,
  savingThrowModifier,
  shortRest,
  skillModifier,
  speedOf,
  toggleAttuneItem,
  weaponAttack,
} from '../src';
import { makeCharacter } from './helpers';

const preset = (id: string) => {
  const found = DND_MAGIC_ITEMS.find((p) => p.id === id);
  if (!found) throw new Error(`missing preset ${id}`);
  return instantiateMagicItem(found);
};

describe('Magic items & D&D 2024 rules', () => {
  it('applies +1/+2/+3 enchantment bonuses to weapon attacks without being clobbered by rebuild', () => {
    const sword = preset('longsword-2');
    const build: DndBuild = {
      ruleset: 'dnd2024',
      species: 'human',
      background: 'soldier',
      classes: [{ class: 'fighter', levels: [1, 2, 3, 4, 5] }],
      abilityMethod: 'manual',
      baseAttributes: { strength: 16, dexterity: 12, constitution: 14, intelligence: 10, wisdom: 10, charisma: 10 },
      backgroundBonuses: {},
      choices: { 'class:fighter.weapon-mastery/mastery': ['longsword'] },
      hitPoints: [
        { level: 2, method: 'average', value: 6, class: 'fighter' },
        { level: 3, method: 'average', value: 6, class: 'fighter' },
        { level: 4, method: 'average', value: 6, class: 'fighter' },
        { level: 5, method: 'average', value: 6, class: 'fighter' },
      ],
    };
    const hero = makeCharacter({
      level: 5,
      proficiencyBonus: 3,
      attributes: { strength: 16, dexterity: 12, constitution: 14, intelligence: 10, wisdom: 10, charisma: 10 },
      inventory: [sword],
      build,
    });
    const equipped = equipItem(hero, sword.id);
    const { character: rebuilt } = applyBuild(equipped, build);
    const atk = rebuilt.attacks.find((a) => a.weaponId === sword.id)!;
    // STR (+3) + Prof (+3) + Magic (+2) = +8
    expect(atk.hitBonus).toBe(8);
    // 1d8 + 3 (STR) + 2 (Magic) = 1d8+5
    expect(atk.damage).toBe('1d8+5');
    // Weapon Mastery metadata attached
    expect(atk.mastery).toBe('Ослабляющее');
    expect(atk.masteryDescription).toBeTruthy();
  });

  it('applies extra elemental damage (Flame Tongue) only when attuned', () => {
    const flame = preset('flame-tongue');
    const hero = makeCharacter({
      proficiencyBonus: 2,
      attributes: { strength: 16, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10 },
      inventory: [flame],
    });
    const unattuned = equipItem(hero, flame.id);
    expect(weaponAttack(unattuned.inventory[0]!, unattuned).damageComponents).toHaveLength(1);

    const { character: attuned } = toggleAttuneItem(unattuned, flame.id);
    const atk = weaponAttack(attuned.inventory[0]!, attuned);
    expect(atk.damageComponents).toHaveLength(2);
    expect(atk.damageComponents![1]).toMatchObject({ damage: '2d6', type: 'Огонь', extra: true });
  });

  it('enforces the 3-slot attunement limit and activates Cloak of Protection & Belt of Hill Giant Strength', () => {
    const cloak = preset('cloak-of-protection');
    const belt = preset('belt-of-hill-giant-strength');
    const ring = preset('ring-of-protection');
    const amulet = preset('amulet-of-health');

    let hero = makeCharacter({
      attributes: { strength: 10, dexterity: 14, constitution: 12, intelligence: 10, wisdom: 10, charisma: 10 },
      proficiencyBonus: 2,
      savingThrowProficiencies: ['strength'],
      skills: [{ id: 'athletics', name: 'Атлетика', attribute: 'strength', proficient: true, expertise: false }],
      inventory: [cloak, belt, ring, amulet],
    });

    expect(attributeScore(hero, 'strength')).toBe(10);
    expect(armorClassOf(hero)).toBe(12);

    hero = toggleAttuneItem(hero, cloak.id).character;
    hero = toggleAttuneItem(hero, belt.id).character;
    hero = toggleAttuneItem(hero, ring.id).character;
    expect(attunedCount(hero)).toBe(MAX_ATTUNEMENT_SLOTS);

    // 4th attunement is rejected
    const fourth = toggleAttuneItem(hero, amulet.id);
    expect(fourth.error).toBeTruthy();
    expect(attunedCount(fourth.character)).toBe(MAX_ATTUNEMENT_SLOTS);

    // Belt raises STR floor to 21 (+5 mod), Cloak + Ring give +2 AC and +2 saves
    expect(attributeScore(hero, 'strength')).toBe(21);
    expect(attributeModifier(hero, 'strength')).toBe(5);
    expect(skillModifier(hero, 'athletics')).toBe(7); // +5 STR + 2 prof
    expect(savingThrowModifier(hero, 'strength')).toBe(9); // +5 STR + 2 prof + 2 magic
    expect(armorClassOf(hero)).toBe(14); // 10 + 2 DEX + 2 magic
    expect(armorClassBreakdown(hero).parts.some((p) => p.label === 'магия' && p.value === 2)).toBe(true);
  });

  it('applies +1/+2/+3 to armor and shields and recognises custom shields via shield flag', () => {
    const plate2 = preset('plate-2');
    const shield3 = { ...preset('shield-3'), name: 'Эгида света +3' };
    expect(isShield(shield3)).toBe(true);

    let hero = makeCharacter({ inventory: [plate2, shield3] });
    hero = equipItem(hero, plate2.id);
    hero = equipItem(hero, shield3.id);
    // Plate 18+2 = 20, Shield 2+3 = 5 => 25 AC
    expect(armorClassOf(hero)).toBe(25);
  });

  it('applies Stone of Good Luck, Boots of Striding, Goggles of Night, Frost Brand resistance and spellcasting foci', () => {
    const stone = preset('stone-of-good-luck');
    const boots = preset('boots-of-striding');
    const goggles = preset('goggles-of-night');
    const rod = preset('rod-of-the-pact-keeper-1');

    const build: DndBuild = {
      ruleset: 'dnd2024',
      species: 'human',
      background: 'sage',
      classes: [{ class: 'warlock', levels: [1] }],
      abilityMethod: 'manual',
      baseAttributes: { strength: 10, dexterity: 14, constitution: 12, intelligence: 10, wisdom: 10, charisma: 16 },
      backgroundBonuses: {},
      choices: {},
      hitPoints: [],
    };
    let hero = makeCharacter({
      speed: 30,
      attributes: { strength: 10, dexterity: 14, constitution: 12, intelligence: 10, wisdom: 10, charisma: 16 },
      inventory: [stone, boots, goggles, rod],
      build,
    });
    hero = toggleAttuneItem(hero, stone.id).character;
    hero = toggleAttuneItem(hero, boots.id).character;
    hero = equipItem(hero, goggles.id);
    hero = toggleAttuneItem(hero, rod.id).character;

    expect(speedOf(hero)).toBe(40); // 30 + 10 boots
    expect(initiativeModifier(hero)).toBe(3); // +2 DEX + 1 Stone of Good Luck checks
    expect(heroDarkvisionFeet(hero)).toBe(60);

    const { character: rebuilt } = applyBuild(hero, build);
    expect(rebuilt.casters?.[0]?.saveDC).toBe(14); // 8 + 2 + 3 + 1 rod
    expect(rebuilt.casters?.[0]?.attackBonus).toBe(6); // 2 + 3 + 1 rod

    // Resistance from Frost Brand
    const frost = preset('frost-brand');
    let frostHero = makeCharacter({ inventory: [frost] });
    frostHero = equipItem(frostHero, frost.id);
    frostHero = toggleAttuneItem(frostHero, frost.id).character;
    expect(damageAfterDefences(frostHero, 10, 'Огонь')).toEqual({ amount: 5, defence: 'resistance' });
  });

  it('tracks magic item charges and recharges them on rest + restores Human Heroic Inspiration on long rest', () => {
    const wand = preset('wand-of-fireballs');
    const shortItem = {
      ...preset('bag-of-holding'),
      id: 'item_short',
      name: 'Короткий жезл',
      charges: { current: 0, max: 2, recharge: 'short' as const },
    };
    let hero = makeCharacter({
      inventory: [wand, shortItem],
      build: {
        ruleset: 'dnd2024',
        species: 'human',
        background: 'soldier',
        classes: [{ class: 'fighter', levels: [1] }],
        abilityMethod: 'manual',
        baseAttributes: { strength: 16, dexterity: 12, constitution: 14, intelligence: 10, wisdom: 10, charisma: 10 },
        backgroundBonuses: {},
        choices: {},
        hitPoints: [],
      },
    });
    hero = changeItemCharges(hero, wand.id, -5);
    expect(hero.inventory.find((i) => i.id === wand.id)?.charges?.current).toBe(2);

    const sr = shortRest(hero, { random: () => 0.5 });
    expect(sr.character.inventory.find((i) => i.id === shortItem.id)?.charges?.current).toBe(2);
    expect(sr.character.inventory.find((i) => i.id === wand.id)?.charges?.current).toBe(2);

    // Long rest recharges dawn items (1d6+1 with random=0.5 -> 4+1 = 5 -> capped at 7) and grants Human Heroic Inspiration
    const lr = longRest(sr.character, () => 0.5);
    expect(lr.character.inventory.find((i) => i.id === wand.id)?.charges?.current).toBe(7);
    expect(lr.character.heroicInspiration).toBe(true);
  });

  it('caps spoofed darkvision at 300ft and parses English/Russian compound dice formulas', () => {
    expect(heroDarkvisionFeet({ traits: [], darkvision: 999999 })).toBe(300);
    expect(heroDarkvisionFeet({ traits: [], darkvision: -50 })).toBe(0);
    const parsed = parseDiceFormula('1d8 slashing and 2d6 fire');
    expect(parsed.dice).toHaveLength(2);
  });
});
