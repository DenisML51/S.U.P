import { z } from 'zod';
import { AssetIdSchema, EntityIdSchema, RULESETS, SettingSchema, type Setting } from './character';

/**
 * Parties: a master's table that players join with an invite code. Contracts of the party API and
 * the character summary the server keeps for party views (members never load each other's sheets).
 */

/** A classic table: the master and four players. */
export const PARTY_LIMITS = {
  /** Master included. */
  members: 5,
  /** Heroes a player brings; the master may run several of their own. */
  playerHeroes: 1,
  masterHeroes: 4,
  npcs: 100,
  /** Parties one account can run as master. */
  mastered: 50,
} as const;

// ---------------------------------------------------------------------------------------------
// Character summary
// ---------------------------------------------------------------------------------------------

/** What a party needs to know about a hero; derived from the sheet whenever it is saved. */
export interface CharacterSummary {
  setting?: Setting;
  race: string;
  subrace?: string;
  class: string;
  subclass: string;
  level: number;
  /** Asset id of the portrait (or the full art when there is no portrait). */
  portrait?: string;
  currentHP: number;
  maxHP: number;
  tempHP: number;
  armorClass: number;
  /** Initiative modifier (D&D), or DEX for an investigator (Call of Cthulhu acts in DEX order). */
  initiative: number;
  conditions: string[];
  /** The spell or ability the hero keeps concentration on. */
  concentration?: string;
  /** Death saving throws while the hero lies at 0 hit points. */
  deathSaves?: { successes: number; failures: number };
  /** Exhaustion level (D&D 2024), when there is any. */
  exhaustion?: number;
  /** An investigator's numbers (Call of Cthulhu). */
  coc?: InvestigatorVitals;
}

/** What the table knows of an investigator beyond hit points. */
export interface InvestigatorVitals {
  sanity: number;
  maxSanity: number;
  magicPoints: number;
  luck: number;
  dex: number;
  dodge: number;
}

// ---------------------------------------------------------------------------------------------
// Invite codes
// ---------------------------------------------------------------------------------------------

/** No 0/O, 1/I/L: a code read aloud or from a screenshot is typed right the first time. */
export const INVITE_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const INVITE_CODE_LENGTH = 8;

/** Accepts any case and separators ("k7mq-2xpa", "K7MQ 2XPA"); yields the bare code. */
export const InviteCodeSchema = z
  .string()
  .max(32)
  .transform((value) => value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
  .pipe(
    z
      .string()
      .length(INVITE_CODE_LENGTH, 'Код состоит из 8 символов')
      .regex(new RegExp(`^[${INVITE_CODE_ALPHABET}]+$`), 'В коде есть недопустимые символы'),
  );

/** "K7MQ2XPA" → "K7MQ-2XPA". */
export const formatInviteCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`;

// ---------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------

const PartyNameSchema = z
  .string()
  .trim()
  .min(1, 'Назовите партию')
  .max(80, 'Название не длиннее 80 символов');
const DescriptionSchema = z.string().trim().max(2000, 'Описание не длиннее 2000 символов');
/** The party's chronicle: the long story in Markdown, read by everyone at the table. */
const LoreSchema = z.string().trim().max(50_000, 'Летопись не длиннее 50 000 символов');

/**
 * The rules a table plays by: a rules system, or the table's own (heroes without a preset build).
 * `null` on a table: any rules (tables made before the choice existed).
 */
export const PARTY_RULES = [...RULESETS, 'custom'] as const;
export const PartyRulesSchema = z.enum(PARTY_RULES);
export type PartyRules = z.infer<typeof PartyRulesSchema>;

/** The rules a hero is played by, in a table's terms. */
export const heroRules = (character: { build?: { ruleset: string } }): PartyRules =>
  (character.build?.ruleset as PartyRules | undefined) ?? 'custom';

export const CreatePartyRequestSchema = z.object({
  name: PartyNameSchema,
  description: DescriptionSchema.default(''),
  lore: LoreSchema.default(''),
  setting: SettingSchema,
  rules: PartyRulesSchema.nullable().default(null),
  coverAssetId: AssetIdSchema.nullable().default(null),
});
export type CreatePartyRequest = z.input<typeof CreatePartyRequestSchema>;

export const UpdatePartyRequestSchema = z
  .object({
    name: PartyNameSchema,
    description: DescriptionSchema,
    lore: LoreSchema,
    /** The master's own notes: only the master sends and gets them. */
    masterNotes: z.string().trim().max(50_000, 'Заметки не длиннее 50 000 символов'),
    setting: SettingSchema,
    rules: PartyRulesSchema.nullable(),
    coverAssetId: AssetIdSchema.nullable(),
  })
  .partial();
export type UpdatePartyRequest = z.input<typeof UpdatePartyRequestSchema>;

export const PartyParamsSchema = z.object({ id: z.uuid() });
export const PartyMemberParamsSchema = z.object({ id: z.uuid(), userId: z.uuid() });
export const PartyHeroParamsSchema = z.object({ id: z.uuid(), heroId: z.uuid() });
export const PartyNpcParamsSchema = z.object({ id: z.uuid(), npcId: z.uuid() });
export const CombatantParamsSchema = z.object({ id: z.uuid(), combatantId: z.uuid() });
export const InviteParamsSchema = z.object({ code: InviteCodeSchema });

export const AddPartyHeroRequestSchema = z.object({ characterId: EntityIdSchema });
export type AddPartyHeroRequest = z.input<typeof AddPartyHeroRequestSchema>;

/** The master shows one of their own heroes to the players, or hides it again. */
export const UpdatePartyHeroRequestSchema = z.object({ hidden: z.boolean() });
export type UpdatePartyHeroRequest = z.input<typeof UpdatePartyHeroRequestSchema>;

/** The master deals damage to or heals a seated hero directly from the map or combat tracker. */
export const AdjustHeroHpRequestSchema = z
  .object({
    delta: z.number().int().min(-9999).max(9999).optional(),
    currentHP: z.number().int().min(0).max(9999).optional(),
  })
  .refine((v) => v.delta !== undefined || v.currentHP !== undefined, 'Укажите изменение хитов');
export type AdjustHeroHpRequest = z.input<typeof AdjustHeroHpRequestSchema>;

const hp = z.number().int().min(-9999).max(9999);

/** Which side an NPC stands on: against the heroes, or with them. */
export const NPC_DISPOSITIONS = ['hostile', 'friendly'] as const;
export const NpcDispositionSchema = z.enum(NPC_DISPOSITIONS);
export type NpcDisposition = z.infer<typeof NpcDispositionSchema>;

/** One attack of a Call of Cthulhu NPC: what it fights with, its skill and its damage. */
export const NpcAttackSchema = z.object({
  name: z.string().trim().min(1, 'Назовите атаку').max(60),
  /** Skill, %. */
  skill: z.number().int().min(0).max(200),
  damage: z.string().trim().max(30, 'Урон не длиннее 30 символов').default(''),
});
export type NpcAttack = z.infer<typeof NpcAttackSchema>;

/** One attack of a D&D NPC: its bonus to hit and its damage (`1d6 + 2 колющий`). */
export const NpcDndAttackSchema = z.object({
  name: z.string().trim().min(1, 'Назовите атаку').max(60),
  hitBonus: z.number().int().min(-20).max(40),
  damage: z.string().trim().max(60, 'Урон не длиннее 60 символов').default(''),
});
export type NpcDndAttack = z.infer<typeof NpcDndAttackSchema>;

/** Dice like `1D4`, `+1D6`, `−1`, `0/1D6`: digits, D, +, −, / and spaces. */
const diceText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[0-9DdКк+\-−/ ]*$/, 'Только кубики и числа: 1D4, +1D6, 0/1D6');

/**
 * What a Call of Cthulhu NPC fights with beyond hit points and DEX (DEX itself is `initiativeBonus`).
 * `null` on other tables.
 */
export const NpcCocSchema = z.object({
  /** Armour points taken off every hit. */
  armor: z.number().int().min(0).max(20).default(0),
  build: z.number().int().min(-2).max(20).default(0),
  /** `+1D4`, `−1`, `0`. */
  damageBonus: diceText(12).default(''),
  attacks: z.array(NpcAttackSchema).max(8).default([]),
  /** Sanity lost on seeing it: `0/1D6`. */
  sanityLoss: diceText(20).default(''),
  /** A firearm drawn and ready: +50 to its place in the DEX order. */
  firearmReady: z.boolean().default(false),
});
export type NpcCocStats = z.infer<typeof NpcCocSchema>;

/** The NPC's highest attack skill: who acts first when DEX is the same. */
export const npcCombatSkill = (coc: Pick<NpcCocStats, 'attacks'> | null | undefined): number =>
  Math.max(0, ...(coc?.attacks ?? []).map((attack) => attack.skill));

/** Call of Cthulhu order: DEX, +50 with a firearm ready. */
export const npcDexOrder = (dex: number, coc: Pick<NpcCocStats, 'firearmReady'> | null | undefined): number =>
  dex + (coc?.firearmReady ? 50 : 0);

/** Lowest hit points an NPC may have: an investigator's foes stop at 0, others may go below. */
export const npcMinHP = (coc: boolean): number => (coc ? 0 : -9999);

const NpcFieldsSchema = z.object({
  name: z.string().trim().min(1, 'Назовите НПС').max(80),
  portraitAssetId: AssetIdSchema.nullable(),
  maxHP: z.number().int().min(1).max(9999),
  currentHP: hp,
  armorClass: z.number().int().min(0).max(99),
  /** Initiative modifier; at a Call of Cthulhu table the NPC's DEX (everyone acts in DEX order). */
  initiativeBonus: z.number().int().min(-20).max(200),
  disposition: NpcDispositionSchema,
  coc: NpcCocSchema.nullable(),
  /** Condition ids (`poisoned`, `prone`), as on a hero's sheet. */
  conditions: z.array(z.string().trim().min(1).max(40)).max(20),
  attacks: z.array(NpcDndAttackSchema).max(8),
  notes: z.string().trim().max(5_000, 'Заметки не длиннее 5 000 символов'),
});

/** Most copies of one NPC made at once ("гоблин ×6"). */
export const NPC_COPIES_MAX = 20;

/**
 * A quick NPC; it starts unhurt unless current hit points are given. `count` makes that many
 * copies, each its own NPC with its own hit points, numbered after the name ("Гоблин 1", "Гоблин 2").
 */
export const CreateNpcRequestSchema = NpcFieldsSchema.partial({ currentHP: true }).extend({
  portraitAssetId: AssetIdSchema.nullable().default(null),
  disposition: NpcDispositionSchema.default('hostile'),
  coc: NpcCocSchema.nullable().default(null),
  conditions: NpcFieldsSchema.shape.conditions.default([]),
  attacks: NpcFieldsSchema.shape.attacks.default([]),
  notes: NpcFieldsSchema.shape.notes.default(''),
  count: z.number().int().min(1).max(NPC_COPIES_MAX).default(1),
});
export type CreateNpcRequest = z.input<typeof CreateNpcRequestSchema>;

export const UpdateNpcRequestSchema = NpcFieldsSchema.partial();
export type UpdateNpcRequest = z.input<typeof UpdateNpcRequestSchema>;

const ParticipantsSchema = z.object({
  heroIds: z
    .array(z.uuid())
    .max(PARTY_LIMITS.members * PARTY_LIMITS.masterHeroes)
    .default([]),
  npcIds: z.array(z.uuid()).max(PARTY_LIMITS.npcs).default([]),
});

/** Who enters the fight; everyone rolls initiative before the first round. */
export const StartCombatRequestSchema = ParticipantsSchema.extend({
  /** Map the fight takes place on, if any. */
  mapId: z.uuid().nullable().optional(),
}).refine(
  (value) => value.heroIds.length + value.npcIds.length > 0,
  'В бою должен быть хотя бы один участник',
);
export type StartCombatRequest = z.input<typeof StartCombatRequestSchema>;

export const AddCombatantsRequestSchema = ParticipantsSchema;
export type AddCombatantsRequest = z.input<typeof AddCombatantsRequestSchema>;

/** Up to 200: a Call of Cthulhu order is DEX, +50 with a firearm ready. */
export const InitiativeRequestSchema = z.object({ value: z.number().int().min(-50).max(200) });

/** `from` is the turn the caller saw: a second click (or a click from another device) is not a second turn. */
export const NextTurnRequestSchema = z.object({ from: z.uuid().nullable() });

// ---------------------------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------------------------

export type PartyRole = 'master' | 'player';

export interface PartyListItemDto {
  id: string;
  name: string;
  description: string;
  setting: Setting;
  rules: PartyRules | null;
  coverAssetId: string | null;
  role: PartyRole;
  masterName: string;
  memberCount: number;
  heroCount: number;
  inCombat: boolean;
  /** A session is running: players can sit down at the table. */
  inSession: boolean;
  /** The viewer's characters in the party. */
  myCharacterIds: string[];
  /** The same heroes as seats at the table, so a player can take one away while the table is closed. */
  myHeroes: { id: string; characterId: string }[];
  updatedAt: string;
}

export interface PartyMemberDto {
  userId: string;
  displayName: string;
  role: PartyRole;
  joinedAt: string;
  /** Has the app open right now (a live connection). */
  online: boolean;
}

/** Hit points and armour: shown to the master and to the hero's owner only. */
export interface HeroVitalsDto {
  currentHP: number;
  maxHP: number;
  tempHP: number;
  armorClass: number;
  initiative: number;
  conditions: string[];
  concentration?: string;
  deathSaves?: { successes: number; failures: number };
  exhaustion?: number;
  coc?: InvestigatorVitals;
}

export interface PartyHeroDto {
  id: string;
  ownerId: string;
  characterId: string;
  name: string;
  setting?: Setting;
  race: string;
  subrace?: string;
  class: string;
  subclass: string;
  level: number;
  portrait?: string;
  /** The rules the hero was made by (`custom`: without a preset build). */
  rules: PartyRules;
  vitals: HeroVitalsDto | null;
  /**
   * A master's hero the players do not see yet (only the master gets hidden heroes; a fight shows
   * whoever is in it). Players' heroes are never hidden.
   */
  hidden: boolean;
}

/** Quick NPCs are the master's notes: never sent to players. */
export interface PartyNpcDto {
  id: string;
  name: string;
  portraitAssetId: string | null;
  currentHP: number;
  maxHP: number;
  armorClass: number;
  initiativeBonus: number;
  disposition: NpcDisposition;
  /** Call of Cthulhu numbers; `null` for other NPCs. */
  coc: NpcCocStats | null;
  conditions: string[];
  /** D&D attacks (an investigator's foes keep theirs in `coc`). */
  attacks: NpcDndAttack[];
  notes: string;
}

export interface CombatantDto {
  id: string;
  kind: 'hero' | 'npc';
  /** Id of the party hero or the NPC. */
  refId: string;
  name: string;
  portrait: string | null;
  setting?: Setting;
  /** An NPC against the heroes; heroes and friendly NPCs are `false`. Everyone at the table sees the sides. */
  hostile: boolean;
  /** `null` until rolled. */
  initiative: number | null;
  /** The viewer acts for it: rolls its initiative, ends its turn. */
  controlled: boolean;
  /** Hit points, armour and what weighs on it, when the viewer may see them. */
  vitals: CombatantVitalsDto | null;
  /** Feet moved during the current turn (resets when the turn advances). */
  moved: number;
  /** Whether the combatant took the Dash action this turn (doubles movement budget). */
  dashed?: boolean;
}

export interface CombatantVitalsDto {
  currentHP: number;
  maxHP: number;
  tempHP: number;
  armorClass: number;
  conditions: string[];
  concentration?: string;
  deathSaves?: { successes: number; failures: number };
}

export type CombatPhase = 'initiative' | 'active';

export interface CombatDto {
  phase: CombatPhase;
  round: number;
  currentCombatantId: string | null;
  /** Map the fight is bound to, if started on a map. */
  mapId: string | null;
  /** In turn order: highest initiative first, those still to roll at the end. */
  combatants: CombatantDto[];
  startedAt: string;
}

/** A party as one member sees it. */
export interface PartyDto {
  id: string;
  name: string;
  description: string;
  /** Markdown. */
  lore: string;
  setting: Setting;
  rules: PartyRules | null;
  /**
   * The rules a fight goes by: the table's own, or at a table of any rules (`rules: null`) Call of
   * Cthulhu when every seated hero is an investigator (NPCs then act in DEX order too). `null`: d20.
   */
  combatRules: PartyRules | null;
  coverAssetId: string | null;
  role: PartyRole;
  masterId: string;
  /** Only the master sees the code. */
  inviteCode: string | null;
  members: PartyMemberDto[];
  heroes: PartyHeroDto[];
  /** `null` for players. */
  npcs: PartyNpcDto[] | null;
  /** The master's own notes; `null` for players. */
  masterNotes: string | null;
  combat: CombatDto | null;
  /** When the running session began; `null` between sessions (only the master sees the table then). */
  sessionStartedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvitePreviewDto {
  partyId: string;
  name: string;
  description: string;
  setting: Setting;
  rules: PartyRules | null;
  coverAssetId: string | null;
  masterName: string;
  memberCount: number;
  /** A session is running; the code opens the table only then. */
  inSession: boolean;
  /** The viewer is already at this table. */
  member: boolean;
}

// ---------------------------------------------------------------------------------------------
// Table talk
// ---------------------------------------------------------------------------------------------

export const PARTY_MESSAGES = {
  /** Characters in one message; keeps a realtime notification well under Postgres' NOTIFY limit. */
  length: 2000,
  /** Messages a party keeps; older ones are dropped as new ones come. */
  kept: 500,
  page: 50,
} as const;

/**
 * A message to the whole table, or a private one: the master writes to one player, a player can
 * write only to the master.
 */
export const SendMessageRequestSchema = z.object({
  body: z.string().trim().min(1, 'Пустое сообщение').max(PARTY_MESSAGES.length, 'Сообщение слишком длинное'),
  recipientId: z.uuid().nullable().default(null),
});
export type SendMessageRequest = z.input<typeof SendMessageRequestSchema>;

// ---------------------------------------------------------------------------------------------
// Dice at the table
// ---------------------------------------------------------------------------------------------

/** A die of a throw shown at the table: its size and the face it landed on, nothing more. */
export const TableDieSchema = z
  .object({
    sides: z.number().int().min(2).max(100),
    value: z.number().int().min(0).max(100),
    /** What the die shows when it is not its own number (a percentile tens die: "00", "70"). */
    label: z.string().trim().max(3).optional(),
    /** Thrown but not counted (the other die of advantage, a tens die not kept). */
    dropped: z.boolean().optional(),
  })
  // No face beyond the die's own (a tens die of a d100 shows 00–90).
  .refine((die) => die.value <= die.sides || (die.sides === 10 && die.value % 10 === 0 && die.value <= 90), {
    message: 'На кубике нет такой грани',
    path: ['value'],
  });
export type TableDie = z.infer<typeof TableDieSchema>;

/** Dice of one throw the table may see at most. */
export const TABLE_ROLL_DICE = 20;

/**
 * What a throw was, for the table's centre panel: its name, its formula and total, and the number
 * it had to reach — a difficulty to meet or beat, or (`under`, a percentile skill) a value to roll
 * at or under.
 */
export const TableCheckSchema = z.object({
  /** What was checked ("Скрытность"); empty: the throw goes by its formula. */
  title: z.string().trim().max(60).default(''),
  formula: z.string().trim().max(40),
  bonus: z.number().int().min(-999).max(999),
  total: z.number().int().min(-999).max(9999),
  target: z.number().int().min(1).max(100).optional(),
  under: z.boolean().optional(),
  /** The master's call this throw answers (`TableRollCallDto.id`). */
  callId: z.uuid().optional(),
});
export type TableCheck = z.infer<typeof TableCheckSchema>;

/** What the master calls for: a skill, an ability check, a saving throw, or a bare d20. */
export const RollCallKindSchema = z.enum(['skill', 'ability', 'save', 'plain']);
export type RollCallKind = z.infer<typeof RollCallKindSchema>;

/**
 * The master calls on some heroes for a d20: each of their players gets a plate with their own
 * bonuses and throws it themselves; the throw comes back to the table as theirs.
 */
export const TableRollCallRequestSchema = z.object({
  heroIds: z.array(z.uuid()).min(1).max(32),
  kind: RollCallKindSchema,
  /** A skill id (`skill`) or an attribute id (`ability`, `save`). */
  key: z.string().trim().max(40).optional(),
  /** What it is called at the table; empty: the skill's or ability's name. */
  title: z.string().trim().max(60).default(''),
  /** The difficulty, when the master tells it. */
  target: z.number().int().min(1).max(40).optional(),
  mode: z.enum(['normal', 'advantage', 'disadvantage']).default('normal'),
});
export type TableRollCallRequest = z.input<typeof TableRollCallRequestSchema>;

export interface TableRollCallDto {
  id: string;
  /** The party hero called on, and the player's own character behind it. */
  heroId: string;
  characterId: string;
  heroName: string;
  kind: RollCallKind;
  key: string | null;
  title: string;
  target: number | null;
  mode: 'normal' | 'advantage' | 'disadvantage';
  masterName: string;
  createdAt: string;
}

/**
 * A throw shown at the table, never stored. A hero's (`characterId`, by its owner or the master)
 * lands on its portrait for everyone; the master's own (`characterId` null) lands over the screens
 * of the whole table, or only of the owners of `heroIds`.
 */
export const TableRollRequestSchema = z
  .object({
    characterId: z.string().trim().min(1).max(200).nullable(),
    dice: z.array(TableDieSchema).min(1).max(TABLE_ROLL_DICE),
    /** The master's throw for some heroes only (party hero ids); everyone when absent. */
    heroIds: z.array(z.uuid()).min(1).max(32).optional(),
    /** What was thrown, for the table's dice log ("Внимание: 21 — трудный успех"); the dice on screen go without it. */
    label: z.string().trim().max(120).default(''),
    check: TableCheckSchema.optional(),
  })
  .refine((roll) => !(roll.characterId && roll.heroIds), { message: 'Бросок героя виден всем', path: ['heroIds'] });
export type TableRollRequest = z.input<typeof TableRollRequestSchema>;

export interface TableRollDto {
  /** Tells two throws apart, so the same dice thrown twice show twice. */
  id: string;
  /** A hero's throw (shown on its portrait), or the master's own (shown over the screen). */
  kind: 'hero' | 'master';
  /** The party hero who threw; `null` for the master's own throw, or a hero no longer at the table. */
  heroId: string | null;
  /** The hero's name as it was when it threw; `null` for the master's own throw. */
  heroName: string | null;
  authorId: string;
  authorName: string;
  dice: TableDie[];
  label: string;
  /** What the throw was, when the thrower said: for the centre panel. */
  check: TableCheck | null;
  /** The master's throw meant for some players only: their names. `null`: for everyone. */
  audienceNames: string[] | null;
  createdAt: string;
}

/** The dice log of a table: the latest throws the viewer may see, oldest first. */
export interface TableRollsDto {
  items: TableRollDto[];
}

/** Throws a table's dice log keeps. */
export const TABLE_ROLLS_KEPT = 200;

/** How long a throw stays on the table's screens, in ms. */
export const TABLE_ROLL_SHOWN_MS = 5000;

/** Older messages than the one given (by id), newest page first when absent. */
export const MessagesQuerySchema = z.object({
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(PARTY_MESSAGES.page),
});

export interface PartyMessageDto {
  id: string;
  authorId: string;
  authorName: string;
  /** Set for a private message. */
  recipientId: string | null;
  recipientName: string | null;
  body: string;
  createdAt: string;
}

export interface PartyMessagesDto {
  /** Oldest first. */
  items: PartyMessageDto[];
  /** There are older messages to load. */
  hasMore: boolean;
}
