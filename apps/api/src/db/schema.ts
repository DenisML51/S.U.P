import { sql } from 'drizzle-orm';
import type {
  CharacterSummary,
  MapCell,
  MapFogConfig,
  MapGrid,
  MapLight,
  MapTriggerAction,
  MapWall,
  MarkData,
  NpcCocStats,
  NpcDndAttack,
  TableCheck,
  TableDie,
  TokenCrop,
} from '@itd/schema';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Stored lower-cased; uniqueness is case-insensitive by construction. */
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    displayName: text('display_name').notNull(),
    /**
     * Per-user change counter. Every character write increments it while holding the user row lock,
     * so change sequence numbers are committed in order and a sync cursor never skips a change.
     */
    changeCounter: bigint('change_counter', { mode: 'bigint' }).notNull().default(sql`0`),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_email_key').on(t.email)],
);

/**
 * Who has the app open: a user is online while one of their realtime sockets is (renewed on every
 * ping, so a crashed API process lets it lapse). Kept apart from `users`, whose row is the lock of
 * character writes.
 */
export const userPresence = pgTable('user_presence', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  onlineUntil: timestamp('online_until', { withTimezone: true }).notNull(),
});

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** All tokens issued by rotation from one login share a family; reuse revokes the family. */
    familyId: uuid('family_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason', { enum: ['rotated', 'logout', 'reuse', 'password_change'] }),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('refresh_tokens_token_hash_key').on(t.tokenHash),
    index('refresh_tokens_user_id_idx').on(t.userId),
    index('refresh_tokens_family_id_idx').on(t.familyId),
  ],
);

export const characters = pgTable(
  'characters',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    revision: integer('revision').notNull(),
    changeSeq: bigint('change_seq', { mode: 'bigint' }).notNull(),
    /** Denormalised from `data` for listings that should not load whole documents. */
    name: text('name').notNull(),
    level: integer('level').notNull(),
    data: jsonb('data').notNull(),
    /** Derived from `data` on every write (see `summarizeCharacter`): what party views read instead of whole sheets. */
    summary: jsonb('summary').$type<CharacterSummary>(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** Soft delete: the row stays as a tombstone so other devices learn about the deletion. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.id] }), index('characters_user_change_seq_idx').on(t.userId, t.changeSeq)],
);

export const characterRevisions = pgTable(
  'character_revisions',
  {
    userId: uuid('user_id').notNull(),
    characterId: text('character_id').notNull(),
    revision: integer('revision').notNull(),
    name: text('name').notNull(),
    level: integer('level').notNull(),
    data: jsonb('data').notNull(),
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.characterId, t.revision] }),
    foreignKey({
      name: 'character_revisions_character_fk',
      columns: [t.userId, t.characterId],
      foreignColumns: [characters.userId, characters.id],
    }).onDelete('cascade'),
  ],
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/**
 * Uploaded images (character art). Stored in Postgres so one backup covers everything; served by id
 * with immutable caching. Unreferenced assets are collected by `AssetsService.collectGarbage`.
 */
export const assets = pgTable(
  'assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    contentType: text('content_type').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    size: integer('size').notNull(),
    bytes: bytea('bytes').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('assets_user_id_idx').on(t.userId)],
);

// ---------------------------------------------------------------------------------------------
// Parties
// ---------------------------------------------------------------------------------------------

/**
 * A master's table. Every change to a party, its heroes, NPCs or fight runs while holding this row's
 * lock, so concurrent clicks from several devices apply one after another.
 */
export const parties = pgTable(
  'parties',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    masterId: uuid('master_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    /** The party's chronicle, Markdown. */
    lore: text('lore').notNull().default(''),
    /** The master's own notes for the sessions, Markdown: never sent to players. */
    masterNotes: text('master_notes').notNull().default(''),
    setting: text('setting').notNull(),
    /** `dnd2024`, `coc7` or `custom`; `null`: any rules (tables made before the choice). */
    rules: text('rules'),
    coverAssetId: uuid('cover_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    inviteCode: text('invite_code').notNull(),
    /** The running session's start; `null` between sessions, when the table is closed to players. */
    sessionStartedAt: timestamp('session_started_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('parties_invite_code_key').on(t.inviteCode), index('parties_master_id_idx').on(t.masterId)],
);

export const partyMembers = pgTable(
  'party_members',
  {
    partyId: uuid('party_id')
      .notNull()
      .references(() => parties.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['master', 'player'] }).notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.partyId, t.userId] }), index('party_members_user_id_idx').on(t.userId)],
);

/** A member's character at the table. A character sits at one table at a time. */
export const partyHeroes = pgTable(
  'party_heroes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    partyId: uuid('party_id').notNull(),
    userId: uuid('user_id').notNull(),
    characterId: text('character_id').notNull(),
    /** A master's hero kept from the players until the master shows it. */
    hidden: boolean('hidden').notNull().default(false),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('party_heroes_character_key').on(t.userId, t.characterId),
    index('party_heroes_party_id_idx').on(t.partyId),
    // Leaving the table takes the member's heroes with them; so does deleting the character for good.
    foreignKey({
      name: 'party_heroes_member_fk',
      columns: [t.partyId, t.userId],
      foreignColumns: [partyMembers.partyId, partyMembers.userId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'party_heroes_character_fk',
      columns: [t.userId, t.characterId],
      foreignColumns: [characters.userId, characters.id],
    }).onDelete('cascade'),
  ],
);

export const partyNpcs = pgTable(
  'party_npcs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    partyId: uuid('party_id')
      .notNull()
      .references(() => parties.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    portraitAssetId: uuid('portrait_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    maxHp: integer('max_hp').notNull(),
    currentHp: integer('current_hp').notNull(),
    armorClass: integer('armor_class').notNull(),
    initiativeBonus: integer('initiative_bonus').notNull(),
    disposition: text('disposition', { enum: ['hostile', 'friendly'] }).notNull().default('hostile'),
    /** Call of Cthulhu numbers (armour, build, attacks…); `null` for other NPCs. */
    coc: jsonb('coc').$type<NpcCocStats>(),
    /** Conditions on it (`poisoned`, `prone`…), as on a hero's sheet. */
    conditions: jsonb('conditions').$type<string[]>().notNull().default([]),
    /** D&D attacks: to hit and damage. */
    attacks: jsonb('attacks').$type<NpcDndAttack[]>().notNull().default([]),
    /** The master's notes on it (tactics, what it knows). */
    notes: text('notes').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [index('party_npcs_party_id_idx').on(t.partyId)],
);

/**
 * A party's map: a picture with a grid. Its size is the picture's, copied here so the grid can be
 * checked without reading the image. A picture deleted by its owner leaves the map without one.
 */
export const partyMaps = pgTable(
  'party_maps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    partyId: uuid('party_id')
      .notNull()
      .references(() => parties.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** The smaller line of the location title (the region, a date). */
    subtitle: text('subtitle').notNull().default(''),
    imageAssetId: uuid('image_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    grid: jsonb('grid').$type<MapGrid>().notNull(),
    /** Where heroes moved onto the map stand first; `null`: the middle. */
    entry: jsonb('entry').$type<MapCell>(),
    /** Fog-of-war settings (enabled, wall/door colors, ambient light). */
    fog: jsonb('fog')
      .$type<MapFogConfig>()
      .notNull()
      .default({
        enabled: false,
        wallColor: '#d4a94e',
        doorColor: '#4fa3c7',
        ambientLight: 'dark',
        darkRadiusFeet: 10,
        dimRadiusFeet: 60,
        brightRadiusFeet: 0,
      }),
    /** Master-only line-of-sight walls and doors. */
    walls: jsonb('walls').$type<MapWall[]>().notNull().default([]),
    /** Master-only light sources. */
    lights: jsonb('lights').$type<MapLight[]>().notNull().default([]),
    /** Map-level manually brushed explored fog bitmask (applied before & after heroes arrive). */
    fogExplored: bytea('fog_explored'),
    /** Place in the master's shelf of maps. */
    position: integer('position').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('party_maps_party_id_idx').on(t.partyId, t.position)],
);

/**
 * A token standing on a party's map: a hero, an NPC, or a prop without a profile. Unique indexes on
 * `hero_id` and `npc_id` enforce "one creature, one map" at the database level; deleting a map,
 * removing a hero from the party or deleting an NPC lifts the token automatically.
 */
export const mapTokens = pgTable(
  'map_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    mapId: uuid('map_id')
      .notNull()
      .references(() => partyMaps.id, { onDelete: 'cascade' }),
    partyId: uuid('party_id')
      .notNull()
      .references(() => parties.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['hero', 'npc', 'prop'] }).notNull(),
    heroId: uuid('hero_id').references(() => partyHeroes.id, { onDelete: 'cascade' }),
    npcId: uuid('npc_id').references(() => partyNpcs.id, { onDelete: 'cascade' }),
    x: integer('x').notNull(),
    y: integer('y').notNull(),
    size: integer('size').notNull().default(1),
    hidden: boolean('hidden').notNull().default(false),
    imageAssetId: uuid('image_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    crop: jsonb('crop').$type<TokenCrop>(),
    label: text('label').notNull().default(''),
    icon: text('icon'),
    createdAt: createdAt(),
  },
  (t) => [
    index('map_tokens_party_map_idx').on(t.partyId, t.mapId),
    uniqueIndex('map_tokens_hero_key').on(t.heroId),
    uniqueIndex('map_tokens_npc_key').on(t.npcId),
    check('map_tokens_size_range', sql`${t.size} BETWEEN 1 AND 4`),
    check(
      'map_tokens_kind_ref',
      sql`(${t.kind} = 'hero' AND ${t.heroId} IS NOT NULL AND ${t.npcId} IS NULL) OR (${t.kind} = 'npc' AND ${t.npcId} IS NOT NULL AND ${t.heroId} IS NULL) OR (${t.kind} = 'prop' AND ${t.heroId} IS NULL AND ${t.npcId} IS NULL)`,
    ),
  ],
);

/** Persistent master marks on a map: icons, text labels, freehand pencil drawings and area shapes, with optional Markdown notes. */
export const mapMarks = pgTable(
  'map_marks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    mapId: uuid('map_id')
      .notNull()
      .references(() => partyMaps.id, { onDelete: 'cascade' }),
    partyId: uuid('party_id')
      .notNull()
      .references(() => parties.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['icon', 'label', 'drawing', 'shape'] }).notNull(),
    x: integer('x').notNull(),
    y: integer('y').notNull(),
    data: jsonb('data').$type<MarkData>().notNull(),
    note: text('note').notNull().default(''),
    hidden: boolean('hidden').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index('map_marks_party_map_idx').on(t.partyId, t.mapId)],
);

/** Master-only rectangular trigger regions on a map that fire when a player's hero steps into them. */
export const mapTriggers = pgTable(
  'map_triggers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    mapId: uuid('map_id')
      .notNull()
      .references(() => partyMaps.id, { onDelete: 'cascade' }),
    partyId: uuid('party_id')
      .notNull()
      .references(() => parties.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    x: integer('x').notNull(),
    y: integer('y').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    actions: jsonb('actions').$type<MapTriggerAction[]>().notNull().default([]),
    repeat: boolean('repeat').notNull().default(false),
    firedFor: uuid('fired_for').array().notNull().default(sql`'{}'::uuid[]`),
    createdAt: createdAt(),
  },
  (t) => [
    index('map_triggers_party_map_idx').on(t.partyId, t.mapId),
    check('map_triggers_dims_positive', sql`${t.width} >= 1 AND ${t.height} >= 1`),
  ],
);

/** Explored fog-of-war cells per hero on a map (bitmask packed in bytea). */
export const mapExplored = pgTable(
  'map_explored',
  {
    mapId: uuid('map_id')
      .notNull()
      .references(() => partyMaps.id, { onDelete: 'cascade' }),
    heroId: uuid('hero_id')
      .notNull()
      .references(() => partyHeroes.id, { onDelete: 'cascade' }),
    cells: bytea('cells').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.mapId, t.heroId] }), index('map_explored_map_id_idx').on(t.mapId)],
);

/** The party's fight, while one goes on. */
export const partyCombats = pgTable('party_combats', {
  partyId: uuid('party_id')
    .primaryKey()
    .references(() => parties.id, { onDelete: 'cascade' }),
  phase: text('phase', { enum: ['initiative', 'active'] }).notNull(),
  round: integer('round').notNull().default(0),
  currentCombatantId: uuid('current_combatant_id').references((): AnyPgColumn => partyCombatants.id, {
    onDelete: 'set null',
  }),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  /**
   * The rules the fight goes by, fixed when it starts (`PartyDto.combatRules`; `d20` for `null`), so a
   * hero seated mid-fight does not change them. `null`: a fight started before they were kept.
   */
  rules: text('rules'),
  /** Map the fight is bound to, if any. */
  mapId: uuid('map_id').references(() => partyMaps.id, { onDelete: 'set null' }),
});

/** One side of the fight: a party hero or an NPC, gone with them. */
export const partyCombatants = pgTable(
  'party_combatants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    partyId: uuid('party_id')
      .notNull()
      .references(() => partyCombats.partyId, { onDelete: 'cascade' }),
    heroId: uuid('hero_id').references(() => partyHeroes.id, { onDelete: 'cascade' }),
    npcId: uuid('npc_id').references(() => partyNpcs.id, { onDelete: 'cascade' }),
    initiative: integer('initiative'),
    /** Feet spent walking in the current turn (reset on turn change). */
    moved: integer('moved').notNull().default(0),
    /** Whether the combatant used Dash on the current turn (doubles speed budget). */
    dashed: boolean('dashed').notNull().default(false),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('party_combatants_party_id_idx').on(t.partyId),
    uniqueIndex('party_combatants_hero_key').on(t.heroId),
    uniqueIndex('party_combatants_npc_key').on(t.npcId),
    check('party_combatants_one_side', sql`(${t.heroId} IS NULL) <> (${t.npcId} IS NULL)`),
  ],
);

/** Table talk: to everyone (`recipient_id` null) or private between the master and one player. */
export const partyMessages = pgTable(
  'party_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    partyId: uuid('party_id')
      .notNull()
      .references(() => parties.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    recipientId: uuid('recipient_id').references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('party_messages_party_created_idx').on(t.partyId, t.createdAt, t.id)],
);

/**
 * Dice thrown at a party's table, for its log: a hero's throw (`hero_id`, its name kept as it was)
 * or the master's own. `audience` null: everyone at the table may read it; otherwise only these users.
 */
export const partyRolls = pgTable(
  'party_rolls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    partyId: uuid('party_id')
      .notNull()
      .references(() => parties.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    heroId: uuid('hero_id').references(() => partyHeroes.id, { onDelete: 'set null' }),
    heroName: text('hero_name'),
    audience: uuid('audience').array(),
    dice: jsonb('dice').$type<TableDie[]>().notNull(),
    label: text('label').notNull().default(''),
    check: jsonb('check').$type<TableCheck>(),
    createdAt: createdAt(),
  },
  (t) => [index('party_rolls_party_created_idx').on(t.partyId, t.createdAt, t.id)],
);

export type UserRow = typeof users.$inferSelect;
export type RefreshTokenRow = typeof refreshTokens.$inferSelect;
export type CharacterRow = typeof characters.$inferSelect;
export type PartyRow = typeof parties.$inferSelect;
export type PartyNpcRow = typeof partyNpcs.$inferSelect;
export type PartyMapRow = typeof partyMaps.$inferSelect;
export type MapTokenRow = typeof mapTokens.$inferSelect;
export type MapMarkRow = typeof mapMarks.$inferSelect;
export type MapTriggerRow = typeof mapTriggers.$inferSelect;
