import type { Character } from '@itd/schema';
import { aggregateItemBonuses } from './magicItems';

export const DEFAULT_ATTRIBUTE_SCORE = 10;

type AttributeSource = Pick<Character, 'attributes' | 'attributeBonuses'> & Partial<Pick<Character, 'inventory'>>;

/** Standard modifier of an attribute score: 10–11 → +0, 12–13 → +1, 8–9 → −1. */
export const abilityModifier = (score: number): number => Math.floor((score - 10) / 2);

export const formatModifier = (value: number): string => (value >= 0 ? `+${value}` : `${value}`);

/**
 * Effective score of an attribute, including active magic item flat bonuses and ability floors
 * (e.g. Belt of Hill Giant Strength sets Strength to at least 21 without mutating the base score).
 */
export const attributeScore = (
  character: Pick<Character, 'attributes'> & Partial<Pick<Character, 'inventory'>>,
  attributeId: string,
): number => {
  const base = character.attributes[attributeId] ?? DEFAULT_ATTRIBUTE_SCORE;
  if (!character.inventory?.length) return base;
  const { abilities, abilityFloors } = aggregateItemBonuses(character.inventory);
  const raised = base + (abilities[attributeId] ?? 0);
  const floor = abilityFloors[attributeId] ?? 0;
  return Math.max(raised, floor);
};

/** Modifier of an attribute including the character's flat bonus to it. */
export const attributeModifier = (character: AttributeSource, attributeId: string): number =>
  abilityModifier(attributeScore(character, attributeId)) + (character.attributeBonuses[attributeId] ?? 0);

/** Half the proficiency bonus, rounded down, on a check without proficiency (Jack of All Trades). */
const halfProficiencyOf = (character: Pick<Character, 'proficiencyBonus'> & Partial<Pick<Character, 'halfProficiency'>>): number =>
  character.halfProficiency ? Math.floor(character.proficiencyBonus / 2) : 0;

/** Expertise doubles proficiency and therefore only counts on a proficient skill. */
export function skillModifier(
  character: AttributeSource & Pick<Character, 'skills' | 'proficiencyBonus'> & Partial<Pick<Character, 'halfProficiency'>>,
  skillId: string,
): number {
  const skill = character.skills.find((s) => s.id === skillId);
  if (!skill) return 0;
  const proficiency = skill.proficient ? character.proficiencyBonus * (skill.expertise ? 2 : 1) : halfProficiencyOf(character);
  const itemChecks = aggregateItemBonuses(character.inventory).checks;
  return attributeModifier(character, skill.attribute) + proficiency + (skill.bonus ?? 0) + itemChecks;
}

export function savingThrowModifier(
  character: AttributeSource & Pick<Character, 'savingThrowProficiencies' | 'proficiencyBonus'> & Partial<Pick<Character, 'saveBonuses'>>,
  attributeId: string,
): number {
  const proficient = character.savingThrowProficiencies.includes(attributeId);
  const itemSaves = aggregateItemBonuses(character.inventory).saves;
  // Features and active magic items (Cloak/Ring of Protection, Stone of Good Luck) add to saves.
  return (
    attributeModifier(character, attributeId) +
    (proficient ? character.proficiencyBonus : 0) +
    (character.saveBonuses?.[attributeId] ?? 0) +
    itemSaves
  );
}

export const initiativeModifier = (
  character: AttributeSource & Pick<Character, 'initiativeBonus'> & Partial<Pick<Character, 'halfProficiency' | 'proficiencyBonus'>>,
): number => {
  const itemBonuses = aggregateItemBonuses(character.inventory);
  return (
    attributeModifier(character, 'dexterity') +
    (character.initiativeBonus ?? 0) +
    itemBonuses.initiative +
    itemBonuses.checks +
    halfProficiencyOf({ proficiencyBonus: character.proficiencyBonus ?? 0, halfProficiency: character.halfProficiency })
  );
};

/** Passive value of a skill (passive Perception and the like): 10 plus the skill modifier. */
export const passiveScore = (
  character: AttributeSource & Pick<Character, 'skills' | 'proficiencyBonus'> & Partial<Pick<Character, 'halfProficiency'>>,
  skillId: string,
): number => 10 + skillModifier(character, skillId);
