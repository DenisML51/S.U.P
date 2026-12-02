import { randomUUID } from 'node:crypto';
import { canStand, cellSteps, footprintInside, straightPath, turnSpeedFeet } from '@itd/game-logic';
import {
  DEFAULT_MAP_GRID,
  DrawingMarkDataSchema,
  IconMarkDataSchema,
  LabelMarkDataSchema,
  MAP_LIMITS,
  ShapeMarkDataSchema,
  mapCells,
  migrateCharacter,
  type CreateMapRequestSchema,
  type CreateMarkRequestSchema,
  type CreateTriggerRequestSchema,
  type MapCell,
  type MapGrid,
  type MapMarkDto,
  type MapTokenDto,
  type MapTokenNpcView,
  type MapTriggerDto,
  type MoveTokenRequestSchema,
  type PartyMapDto,
  type PingMapRequestSchema,
  type PlaceTokenRequestSchema,
  type ShowMapTitleRequestSchema,
  type TableRollCallDto,
  type TransferTokensRequestSchema,
  type UpdateMapRequestSchema,
  type UpdateMarkRequestSchema,
  type UpdateTokenRequestSchema,
  type UpdateTriggerRequestSchema,
  type WsServerMessage,
} from '@itd/schema';
import { and, asc, count, eq, inArray, max } from 'drizzle-orm';
import type { z } from 'zod';
import type { Database, Transaction } from '../../db/client';
import {
  assets,
  characters,
  mapMarks,
  mapTokens,
  mapTriggers,
  parties,
  partyCombatants,
  partyCombats,
  partyHeroes,
  partyMaps,
  partyMembers,
  partyNpcs,
  users,
  type MapMarkRow,
  type MapTokenRow,
  type MapTriggerRow,
  type PartyMapRow,
} from '../../db/schema';
import { conflictError, forbidden, notFound, validationError } from '../../lib/errors';
import { partyNotFound, type PartyAccess } from '../parties/partyAccess';

type CreateMap = z.output<typeof CreateMapRequestSchema>;
type UpdateMap = z.output<typeof UpdateMapRequestSchema>;
type PlaceToken = z.output<typeof PlaceTokenRequestSchema>;
type UpdateToken = z.output<typeof UpdateTokenRequestSchema>;
type MoveToken = z.output<typeof MoveTokenRequestSchema>;
type TransferTokens = z.output<typeof TransferTokensRequestSchema>;
type CreateMark = z.output<typeof CreateMarkRequestSchema>;
type UpdateMark = z.output<typeof UpdateMarkRequestSchema>;
type PingMap = z.output<typeof PingMapRequestSchema>;
type ShowMapTitle = z.output<typeof ShowMapTitleRequestSchema>;
type CreateTrigger = z.output<typeof CreateTriggerRequestSchema>;
type UpdateTrigger = z.output<typeof UpdateTriggerRequestSchema>;

const MAPS_EVENT = { event: 'party.maps' } as const;
const mapNotFound = () => notFound('Карта не найдена');
const tokenNotFound = () => notFound('Фишка не найдена');
const markNotFound = () => notFound('Пометка не найдена');
const triggerNotFound = () => notFound('Триггер не найден');

const MARK_DATA_SCHEMAS = {
  icon: IconMarkDataSchema,
  label: LabelMarkDataSchema,
  drawing: DrawingMarkDataSchema,
  shape: ShapeMarkDataSchema,
} as const;

export function markDto(row: MapMarkRow): MapMarkDto {
  return {
    id: row.id,
    mapId: row.mapId,
    kind: row.kind,
    x: row.x,
    y: row.y,
    data: row.data,
    note: row.note,
    hidden: row.hidden,
  };
}

export function tokenDto(row: MapTokenRow, npc?: MapTokenNpcView): MapTokenDto {
  return {
    id: row.id,
    mapId: row.mapId,
    kind: row.kind,
    heroId: row.heroId,
    npcId: row.npcId,
    x: row.x,
    y: row.y,
    size: row.size,
    hidden: row.hidden,
    imageAssetId: row.imageAssetId,
    crop: row.crop ?? null,
    label: row.label,
    icon: row.icon ?? null,
    ...(npc ? { npc } : {}),
  };
}

export function triggerDto(row: MapTriggerRow): MapTriggerDto {
  return {
    id: row.id,
    mapId: row.mapId,
    name: row.name,
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    actions: row.actions,
    repeat: row.repeat,
    firedFor: row.firedFor,
    createdAt: row.createdAt.toISOString(),
  };
}

export function mapDto(
  row: PartyMapRow,
  tokens: MapTokenDto[] = [],
  marks: MapMarkDto[] = [],
  triggers: MapTriggerDto[] = [],
): PartyMapDto {
  return {
    id: row.id,
    name: row.name,
    subtitle: row.subtitle,
    imageAssetId: row.imageAssetId,
    width: row.width,
    height: row.height,
    grid: row.grid,
    entry: row.entry ?? null,
    position: row.position,
    tokens,
    marks,
    triggers,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The master's own picture, no larger than a map may be; its size becomes the map's. */
async function mapPicture(tx: Transaction, userId: string, assetId: string) {
  const [asset] = await tx
    .select({ width: assets.width, height: assets.height })
    .from(assets)
    .where(and(eq(assets.id, assetId), eq(assets.userId, userId)));
  if (!asset) throw validationError('Изображение не найдено');
  if (Math.max(asset.width, asset.height) > MAP_LIMITS.maxSide)
    throw validationError(`Карта не больше ${MAP_LIMITS.maxSide} px по длинной стороне`);
  return asset;
}

/** Checks that an uploaded image asset belongs to the acting user. */
async function assertOwnAsset(tx: Transaction, userId: string, assetId: string) {
  const [asset] = await tx
    .select({ id: assets.id })
    .from(assets)
    .where(and(eq(assets.id, assetId), eq(assets.userId, userId)));
  if (!asset) throw validationError('Изображение не найдено');
}

/** The grid must leave at least one whole cell on the picture. */
function assertGridFits(size: { width: number; height: number }, grid: MapGrid) {
  const { columns, rows } = mapCells(size, grid);
  if (columns < 1 || rows < 1) throw validationError('Сетка не помещается на карту: уменьшите клетку или смещение');
}

/** An entry cell outside the grid (after the grid or the picture changed) is dropped, not refused. */
function entryWithin(entry: MapCell | null, size: { width: number; height: number }, grid: MapGrid): MapCell | null {
  if (!entry) return null;
  const { columns, rows } = mapCells(size, grid);
  return entry.x < columns && entry.y < rows ? entry : null;
}

function clampToGrid(x: number, y: number, size: number, columns: number, rows: number) {
  const fitSize = Math.max(1, Math.min(size, columns, rows));
  return {
    x: Math.max(0, Math.min(columns - fitSize, x)),
    y: Math.max(0, Math.min(rows - fitSize, y)),
    size: fitSize,
  };
}

/**
 * A party's maps and the tokens standing on them. The master makes, arranges and edits them,
 * between sessions too (a map is prepared before the game); players see only the map their own
 * hero stands on, only while a session is running, and without hidden tokens.
 */
export class MapsService {
  constructor(
    private readonly db: Database,
    private readonly access: PartyAccess,
  ) {}

  async list(userId: string, partyId: string): Promise<PartyMapDto[]> {
    const [seat] = await this.db
      .select({ role: partyMembers.role, sessionStartedAt: parties.sessionStartedAt })
      .from(partyMembers)
      .innerJoin(parties, eq(parties.id, partyMembers.partyId))
      .where(and(eq(partyMembers.partyId, partyId), eq(partyMembers.userId, userId)));
    if (!seat) throw partyNotFound();
    if (seat.role !== 'master' && !seat.sessionStartedAt) return [];

    const [mapRows, tokenRows, markRows, npcRows] = await Promise.all([
      this.db
        .select()
        .from(partyMaps)
        .where(eq(partyMaps.partyId, partyId))
        .orderBy(asc(partyMaps.position), asc(partyMaps.createdAt)),
      this.db
        .select()
        .from(mapTokens)
        .where(eq(mapTokens.partyId, partyId))
        .orderBy(asc(mapTokens.createdAt)),
      this.db
        .select()
        .from(mapMarks)
        .where(eq(mapMarks.partyId, partyId))
        .orderBy(asc(mapMarks.createdAt)),
      this.db
        .select({
          id: partyNpcs.id,
          name: partyNpcs.name,
          disposition: partyNpcs.disposition,
          portraitAssetId: partyNpcs.portraitAssetId,
          currentHp: partyNpcs.currentHp,
          conditions: partyNpcs.conditions,
        })
        .from(partyNpcs)
        .where(eq(partyNpcs.partyId, partyId)),
    ]);

    const npcViewById = new Map<string, MapTokenNpcView>(
      npcRows.map((n) => [
        n.id,
        {
          name: n.name,
          disposition: n.disposition,
          portraitAssetId: n.portraitAssetId,
          down: n.currentHp <= 0,
          conditions: n.conditions,
        },
      ]),
    );

    if (seat.role === 'master') {
      const triggerRows = await this.db
        .select()
        .from(mapTriggers)
        .where(eq(mapTriggers.partyId, partyId))
        .orderBy(asc(mapTriggers.createdAt));
      const tokensByMap = new Map<string, MapTokenDto[]>();
      for (const row of tokenRows) {
        const list = tokensByMap.get(row.mapId) ?? [];
        list.push(tokenDto(row, row.npcId ? npcViewById.get(row.npcId) : undefined));
        tokensByMap.set(row.mapId, list);
      }
      const marksByMap = new Map<string, MapMarkDto[]>();
      for (const row of markRows) {
        const list = marksByMap.get(row.mapId) ?? [];
        list.push(markDto(row));
        marksByMap.set(row.mapId, list);
      }
      const triggersByMap = new Map<string, MapTriggerDto[]>();
      for (const row of triggerRows) {
        const list = triggersByMap.get(row.mapId) ?? [];
        list.push(triggerDto(row));
        triggersByMap.set(row.mapId, list);
      }
      return mapRows.map((row) =>
        mapDto(row, tokensByMap.get(row.id) ?? [], marksByMap.get(row.id) ?? [], triggersByMap.get(row.id) ?? []),
      );
    }

    // Player view: only the map(s) where the player's own visible hero stands, with hidden tokens & marks omitted.
    const heroes = await this.db
      .select({ id: partyHeroes.id, userId: partyHeroes.userId, hidden: partyHeroes.hidden })
      .from(partyHeroes)
      .where(eq(partyHeroes.partyId, partyId));
    const hiddenHeroIds = new Set(heroes.filter((h) => h.hidden).map((h) => h.id));
    const myHeroIds = new Set(heroes.filter((h) => h.userId === userId).map((h) => h.id));

    const visibleTokens = tokenRows.filter((row) => !row.hidden && !(row.heroId && hiddenHeroIds.has(row.heroId)));
    const myMapIds = new Set(
      visibleTokens.filter((row) => row.kind === 'hero' && row.heroId && myHeroIds.has(row.heroId)).map((row) => row.mapId),
    );
    if (myMapIds.size === 0) return [];

    const tokensByMap = new Map<string, MapTokenDto[]>();
    for (const row of visibleTokens) {
      if (!myMapIds.has(row.mapId)) continue;
      const list = tokensByMap.get(row.mapId) ?? [];
      list.push(tokenDto(row, row.npcId ? npcViewById.get(row.npcId) : undefined));
      tokensByMap.set(row.mapId, list);
    }
    const marksByMap = new Map<string, MapMarkDto[]>();
    for (const row of markRows) {
      if (row.hidden || !myMapIds.has(row.mapId)) continue;
      const list = marksByMap.get(row.mapId) ?? [];
      list.push(markDto(row));
      marksByMap.set(row.mapId, list);
    }
    return mapRows
      .filter((row) => myMapIds.has(row.id))
      .map((row) => mapDto(row, tokensByMap.get(row.id) ?? [], marksByMap.get(row.id) ?? []));
  }

  create(userId: string, partyId: string, input: CreateMap): Promise<PartyMapDto> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const [stats] = await tx
          .select({ total: count(), last: max(partyMaps.position) })
          .from(partyMaps)
          .where(eq(partyMaps.partyId, partyId));
        if ((stats?.total ?? 0) >= MAP_LIMITS.perParty) throw conflictError(`Не больше ${MAP_LIMITS.perParty} карт`);
        const size = await mapPicture(tx, userId, input.imageAssetId);
        const grid = input.grid ?? DEFAULT_MAP_GRID;
        assertGridFits(size, grid);
        const [row] = await tx
          .insert(partyMaps)
          .values({
            partyId,
            name: input.name,
            subtitle: input.subtitle,
            imageAssetId: input.imageAssetId,
            width: size.width,
            height: size.height,
            grid,
            position: (stats?.last ?? -1) + 1,
          })
          .returning();
        return mapDto(row!, []);
      },
      MAPS_EVENT,
    );
  }

  update(userId: string, partyId: string, mapId: string, input: UpdateMap): Promise<PartyMapDto> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const where = and(eq(partyMaps.id, mapId), eq(partyMaps.partyId, partyId));
        const [row] = await tx.select().from(partyMaps).where(where);
        if (!row) throw mapNotFound();
        const size = input.imageAssetId ? await mapPicture(tx, userId, input.imageAssetId) : row;
        const grid = input.grid ?? row.grid;
        if (input.grid || input.imageAssetId) assertGridFits(size, grid);
        const entry = entryWithin(input.entry !== undefined ? input.entry : (row.entry ?? null), size, grid);
        const [updated] = await tx
          .update(partyMaps)
          .set({
            name: input.name,
            subtitle: input.subtitle,
            imageAssetId: input.imageAssetId,
            width: size.width,
            height: size.height,
            grid,
            entry,
            updatedAt: new Date(),
          })
          .where(where)
          .returning();

        const [existingTokens, existingMarks] = await Promise.all([
          tx.select().from(mapTokens).where(eq(mapTokens.mapId, mapId)).orderBy(asc(mapTokens.createdAt)),
          tx.select().from(mapMarks).where(eq(mapMarks.mapId, mapId)).orderBy(asc(mapMarks.createdAt)),
        ]);

        // If the grid shrank, keep every token inside it.
        const { columns, rows } = mapCells(size, grid);
        const tokens: MapTokenDto[] = [];
        for (const t of existingTokens) {
          const clamped = clampToGrid(t.x, t.y, t.size, columns, rows);
          if (clamped.x !== t.x || clamped.y !== t.y || clamped.size !== t.size) {
            const [saved] = await tx.update(mapTokens).set(clamped).where(eq(mapTokens.id, t.id)).returning();
            tokens.push(tokenDto(saved!));
          } else {
            tokens.push(tokenDto(t));
          }
        }
        return mapDto(updated!, tokens, existingMarks.map(markDto));
      },
      MAPS_EVENT,
    );
  }

  /** A copy of a map (the same picture, grid and prop tokens) right after it in the shelf. */
  duplicate(userId: string, partyId: string, mapId: string): Promise<PartyMapDto> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const rows = await tx
          .select()
          .from(partyMaps)
          .where(eq(partyMaps.partyId, partyId))
          .orderBy(asc(partyMaps.position), asc(partyMaps.createdAt));
        const source = rows.find((row) => row.id === mapId);
        if (!source) throw mapNotFound();
        if (rows.length >= MAP_LIMITS.perParty) throw conflictError(`Не больше ${MAP_LIMITS.perParty} карт`);
        for (const row of rows)
          if (row.position > source.position)
            await tx.update(partyMaps).set({ position: row.position + 1 }).where(eq(partyMaps.id, row.id));
        const suffix = ' (копия)';
        const [copy] = await tx
          .insert(partyMaps)
          .values({
            partyId,
            name: `${source.name.slice(0, MAP_LIMITS.name - suffix.length)}${suffix}`,
            subtitle: source.subtitle,
            imageAssetId: source.imageAssetId,
            width: source.width,
            height: source.height,
            grid: source.grid,
            entry: source.entry,
            position: source.position + 1,
          })
          .returning();
        // Copy props onto the duplicate; heroes and NPCs stand on one map at a time.
        const sourceProps = await tx
          .select()
          .from(mapTokens)
          .where(and(eq(mapTokens.mapId, mapId), eq(mapTokens.kind, 'prop')))
          .orderBy(asc(mapTokens.createdAt));
        const copiedTokens: MapTokenDto[] = [];
        for (const prop of sourceProps) {
          const [inserted] = await tx
            .insert(mapTokens)
            .values({
              mapId: copy!.id,
              partyId,
              kind: 'prop',
              x: prop.x,
              y: prop.y,
              size: prop.size,
              hidden: prop.hidden,
              imageAssetId: prop.imageAssetId,
              crop: prop.crop,
              label: prop.label,
              icon: prop.icon,
            })
            .returning();
          copiedTokens.push(tokenDto(inserted!));
        }
        const sourceMarks = await tx
          .select()
          .from(mapMarks)
          .where(eq(mapMarks.mapId, mapId))
          .orderBy(asc(mapMarks.createdAt));
        const copiedMarks: MapMarkDto[] = [];
        for (const mark of sourceMarks) {
          const [inserted] = await tx
            .insert(mapMarks)
            .values({
              mapId: copy!.id,
              partyId,
              kind: mark.kind,
              x: mark.x,
              y: mark.y,
              data: mark.data,
              note: mark.note,
              hidden: mark.hidden,
            })
            .returning();
          copiedMarks.push(markDto(inserted!));
        }
        const sourceTriggers = await tx
          .select()
          .from(mapTriggers)
          .where(eq(mapTriggers.mapId, mapId))
          .orderBy(asc(mapTriggers.createdAt));
        const copiedTriggers: MapTriggerDto[] = [];
        for (const trig of sourceTriggers) {
          const [inserted] = await tx
            .insert(mapTriggers)
            .values({
              mapId: copy!.id,
              partyId,
              name: trig.name,
              x: trig.x,
              y: trig.y,
              width: trig.width,
              height: trig.height,
              actions: trig.actions,
              repeat: trig.repeat,
              firedFor: [],
            })
            .returning();
          copiedTriggers.push(triggerDto(inserted!));
        }
        return mapDto(copy!, copiedTokens, copiedMarks, copiedTriggers);
      },
      MAPS_EVENT,
    );
  }

  remove(userId: string, partyId: string, mapId: string): Promise<void> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const removed = await tx
          .delete(partyMaps)
          .where(and(eq(partyMaps.id, mapId), eq(partyMaps.partyId, partyId)))
          .returning({ id: partyMaps.id });
        if (removed.length === 0) throw mapNotFound();
      },
      MAPS_EVENT,
    );
  }

  /** Puts the maps in the master's order; the list must name every map of the party once. */
  reorder(userId: string, partyId: string, ids: string[]): Promise<void> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const rows = await tx.select({ id: partyMaps.id }).from(partyMaps).where(eq(partyMaps.partyId, partyId));
        const known = new Set(rows.map((row) => row.id));
        if (ids.length !== known.size || new Set(ids).size !== ids.length || !ids.every((id) => known.has(id)))
          throw validationError('Порядок должен назвать каждую карту по одному разу');
        for (const [position, id] of ids.entries())
          await tx.update(partyMaps).set({ position }).where(eq(partyMaps.id, id));
      },
      MAPS_EVENT,
    );
  }

  // -------------------------------------------------------------------------------------------
  // Tokens
  // -------------------------------------------------------------------------------------------

  /** Places a hero, NPC or prop on a map; a hero or NPC already standing elsewhere moves here. */
  placeToken(userId: string, partyId: string, mapId: string, input: PlaceToken): Promise<MapTokenDto> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const [map] = await tx
          .select()
          .from(partyMaps)
          .where(and(eq(partyMaps.id, mapId), eq(partyMaps.partyId, partyId)));
        if (!map) throw mapNotFound();

        const { columns, rows } = mapCells(map, map.grid);
        if (!footprintInside({ x: input.x, y: input.y, size: input.size }, columns, rows))
          throw validationError('Фишка выходит за пределы сетки');

        if (input.imageAssetId) await assertOwnAsset(tx, userId, input.imageAssetId);

        if (input.kind === 'hero' && input.heroId) {
          const [hero] = await tx
            .select({ id: partyHeroes.id })
            .from(partyHeroes)
            .where(and(eq(partyHeroes.id, input.heroId), eq(partyHeroes.partyId, partyId)));
          if (!hero) throw validationError('Герой не состоит в этой партии');

          const [existing] = await tx.select().from(mapTokens).where(eq(mapTokens.heroId, input.heroId));
          if (existing) {
            const clamped = clampToGrid(input.x, input.y, existing.size, columns, rows);
            const [moved] = await tx
              .update(mapTokens)
              .set({ mapId, x: clamped.x, y: clamped.y, size: clamped.size })
              .where(eq(mapTokens.id, existing.id))
              .returning();
            return tokenDto(moved!);
          }
        } else if (input.kind === 'npc' && input.npcId) {
          const [npc] = await tx
            .select({ id: partyNpcs.id })
            .from(partyNpcs)
            .where(and(eq(partyNpcs.id, input.npcId), eq(partyNpcs.partyId, partyId)));
          if (!npc) throw validationError('НПС не относится к этой партии');

          const [existing] = await tx.select().from(mapTokens).where(eq(mapTokens.npcId, input.npcId));
          if (existing) {
            const clamped = clampToGrid(input.x, input.y, existing.size, columns, rows);
            const [moved] = await tx
              .update(mapTokens)
              .set({ mapId, x: clamped.x, y: clamped.y, size: clamped.size })
              .where(eq(mapTokens.id, existing.id))
              .returning();
            return tokenDto(moved!);
          }
        }

        const [stats] = await tx.select({ total: count() }).from(mapTokens).where(eq(mapTokens.mapId, mapId));
        if ((stats?.total ?? 0) >= MAP_LIMITS.tokensPerMap)
          throw conflictError(`На карте не больше ${MAP_LIMITS.tokensPerMap} фишек`);

        const [row] = await tx
          .insert(mapTokens)
          .values({
            mapId,
            partyId,
            kind: input.kind,
            heroId: input.kind === 'hero' ? input.heroId! : null,
            npcId: input.kind === 'npc' ? input.npcId! : null,
            x: input.x,
            y: input.y,
            size: input.size,
            hidden: input.hidden,
            imageAssetId: input.imageAssetId ?? null,
            crop: input.crop ?? null,
            label: input.label,
            icon: input.icon ?? null,
          })
          .returning();
        return tokenDto(row!);
      },
      MAPS_EVENT,
    );
  }

  /** Master edits a token's size, visibility, custom image/crop, prop label/icon or cell. */
  updateToken(userId: string, partyId: string, tokenId: string, input: UpdateToken): Promise<MapTokenDto> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const [token] = await tx
          .select()
          .from(mapTokens)
          .where(and(eq(mapTokens.id, tokenId), eq(mapTokens.partyId, partyId)));
        if (!token) throw tokenNotFound();

        const [map] = await tx.select().from(partyMaps).where(eq(partyMaps.id, token.mapId));
        if (!map) throw mapNotFound();
        if (input.imageAssetId) await assertOwnAsset(tx, userId, input.imageAssetId);

        const { columns, rows } = mapCells(map, map.grid);
        const nextSize = input.size ?? token.size;
        if (nextSize > columns || nextSize > rows) throw validationError('Фишка больше сетки этой карты');
        const nextX = input.x !== undefined ? input.x : Math.min(token.x, columns - nextSize);
        const nextY = input.y !== undefined ? input.y : Math.min(token.y, rows - nextSize);
        if (!footprintInside({ x: nextX, y: nextY, size: nextSize }, columns, rows))
          throw validationError('Фишка выходит за пределы сетки');

        if (token.kind === 'prop' && input.label !== undefined && !input.label)
          throw validationError('Назовите предмет');

        const [updated] = await tx
          .update(mapTokens)
          .set({
            x: nextX,
            y: nextY,
            size: nextSize,
            hidden: input.hidden,
            label: input.label,
            icon: input.icon,
            imageAssetId: input.imageAssetId,
            crop: input.crop,
          })
          .where(eq(mapTokens.id, tokenId))
          .returning();
        return tokenDto(updated!);
      },
      MAPS_EVENT,
    );
  }

  /**
   * Moves a token across its map and broadcasts a compact `map.token` event for the step animation.
   * The master may move any token anywhere on the grid (even onto another); a player may move only
   * their own visible hero, onto free cells, and during a fight only on their own turn.
   */
  async moveToken(userId: string, partyId: string, tokenId: string, input: MoveToken): Promise<MapTokenDto> {
    const { dto, audience, allMembers, path, combatUpdated, mapsChanged, transferred, triggerEvents } = await this.access.change(
      userId,
      partyId,
      'member',
      async ({ tx, role, members }) => {
        const [token] = await tx
          .select()
          .from(mapTokens)
          .where(and(eq(mapTokens.id, tokenId), eq(mapTokens.partyId, partyId)));
        if (!token) throw tokenNotFound();

        const [map] = await tx.select().from(partyMaps).where(eq(partyMaps.id, token.mapId));
        if (!map) throw mapNotFound();
        const { columns, rows } = mapCells(map, map.grid);

        if (!footprintInside({ x: input.x, y: input.y, size: token.size }, columns, rows))
          throw validationError('Фишка выходит за пределы сетки');

        let heroRow: { userId: string; characterId: string; hidden: boolean } | undefined;
        if (token.heroId) {
          const [hero] = await tx
            .select({ userId: partyHeroes.userId, characterId: partyHeroes.characterId, hidden: partyHeroes.hidden })
            .from(partyHeroes)
            .where(eq(partyHeroes.id, token.heroId));
          heroRow = hero;
        }
        const isSecret = token.hidden || Boolean(heroRow?.hidden);
        let combatUpdated = false;

        if (role !== 'master') {
          if (token.kind !== 'hero' || isSecret || !heroRow || heroRow.userId !== userId)
            throw forbidden('Можно двигать только своего героя');

          const [combat] = await tx.select().from(partyCombats).where(eq(partyCombats.partyId, partyId));
          if (combat) {
            if (combat.phase !== 'active' || !combat.currentCombatantId)
              throw forbidden('В бою можно двигаться только в свой ход');
            const [current] = await tx
              .select({ id: partyCombatants.id, heroId: partyCombatants.heroId, moved: partyCombatants.moved })
              .from(partyCombatants)
              .where(eq(partyCombatants.id, combat.currentCombatantId));
            if (!current || current.heroId !== token.heroId) throw forbidden('В бою можно двигаться только в свой ход');

            // Deduct walked feet from the hero's turn speed (D&D feet or CoC MOV).
            const stepFeet = cellSteps({ x: token.x, y: token.y }, { x: input.x, y: input.y }) * map.grid.feetPerCell;
            if (stepFeet > 0) {
              const [sheetRow] = await tx
                .select({ data: characters.data })
                .from(characters)
                .where(and(eq(characters.userId, heroRow.userId), eq(characters.id, heroRow.characterId)));
              const maxFeet = sheetRow ? turnSpeedFeet(migrateCharacter(sheetRow.data), map.grid) : 30;
              if (current.moved + stepFeet > maxFeet) {
                throw conflictError(`Недостаточно скорости в этом ходу (осталось ${Math.max(0, maxFeet - current.moved)} фт)`);
              }
              await tx
                .update(partyCombatants)
                .set({ moved: current.moved + stepFeet })
                .where(eq(partyCombatants.id, current.id));
              combatUpdated = true;
            }
          }

          // Visible tokens on the same map block the cell; hidden tokens stay invisible to players.
          const [siblings, heroes] = await Promise.all([
            tx.select().from(mapTokens).where(eq(mapTokens.mapId, token.mapId)),
            tx.select({ id: partyHeroes.id, hidden: partyHeroes.hidden }).from(partyHeroes).where(eq(partyHeroes.partyId, partyId)),
          ]);
          const hiddenHeroes = new Set(heroes.filter((h) => h.hidden).map((h) => h.id));
          const others = siblings
            .filter((s) => s.id !== token.id && !s.hidden && !(s.heroId && hiddenHeroes.has(s.heroId)))
            .map((s) => ({ x: s.x, y: s.y, size: s.size }));
          if (!canStand({ x: input.x, y: input.y, size: token.size }, others, columns, rows))
            throw conflictError('Клетка занята');
        }

        let [updated] = await tx
          .update(mapTokens)
          .set({ x: input.x, y: input.y })
          .where(eq(mapTokens.id, tokenId))
          .returning();

        const walk =
          input.path && input.path.length > 0
            ? input.path
            : straightPath({ x: token.x, y: token.y }, { x: input.x, y: input.y });
        const notify = isSecret
          ? members.filter((m) => m.role === 'master').map((m) => m.userId)
          : members.map((m) => m.userId);

        const triggerEvents: { audience: string[]; event: WsServerMessage }[] = [];
        let mapsChanged = false;
        let transferred = false;

        // Triggers fire ONLY when a player walks their own hero into a trigger region (never on master moves).
        if (role !== 'master' && token.kind === 'hero' && token.heroId && heroRow) {
          const heroId = token.heroId;
          const triggers = await tx
            .select()
            .from(mapTriggers)
            .where(eq(mapTriggers.mapId, token.mapId))
            .orderBy(asc(mapTriggers.createdAt));

          const hit = triggers.filter(
            (trig) =>
              input.x < trig.x + trig.width &&
              input.x + token.size > trig.x &&
              input.y < trig.y + trig.height &&
              input.y + token.size > trig.y &&
              (trig.repeat || !trig.firedFor.includes(heroId)),
          );

          if (hit.length > 0) {
            const [heroChar] = await tx
              .select({ name: characters.name })
              .from(characters)
              .where(and(eq(characters.userId, heroRow.userId), eq(characters.id, heroRow.characterId)));
            const heroName = heroChar?.name ?? '';
            const masterMember = members.find((m) => m.role === 'master');
            const [masterUser] = masterMember
              ? await tx.select({ displayName: users.displayName }).from(users).where(eq(users.id, masterMember.userId))
              : [];
            const masterName = masterUser?.displayName ?? '';

            for (const trig of hit) {
              if (!trig.repeat) {
                await tx
                  .update(mapTriggers)
                  .set({ firedFor: [...trig.firedFor, heroId] })
                  .where(eq(mapTriggers.id, trig.id));
                mapsChanged = true;
              }
              for (const action of trig.actions) {
                if (action.kind === 'title') {
                  triggerEvents.push({
                    audience: [heroRow.userId],
                    event: {
                      type: 'map.title',
                      partyId,
                      mapId: token.mapId,
                      title: action.title,
                      subtitle: action.subtitle,
                    },
                  });
                } else if (action.kind === 'text') {
                  triggerEvents.push({
                    audience: [heroRow.userId],
                    event: {
                      type: 'map.triggerText',
                      partyId,
                      mapId: token.mapId,
                      triggerName: trig.name,
                      title: action.title || trig.name,
                      body: action.body,
                    },
                  });
                } else if (action.kind === 'roll') {
                  const call: TableRollCallDto = {
                    id: randomUUID(),
                    heroId,
                    characterId: heroRow.characterId,
                    heroName,
                    kind: action.rollKind,
                    key: action.key,
                    title: action.title || trig.name,
                    target: action.target,
                    mode: action.mode,
                    masterName,
                    createdAt: new Date().toISOString(),
                  };
                  triggerEvents.push({
                    audience: [heroRow.userId],
                    event: { type: 'party.rollCall', partyId, call },
                  });
                } else if (action.kind === 'transfer' && !transferred) {
                  const [targetMap] = await tx
                    .select()
                    .from(partyMaps)
                    .where(and(eq(partyMaps.id, action.targetMapId), eq(partyMaps.partyId, partyId)));
                  if (!targetMap) continue;
                  if (action.confirm) {
                    if (masterMember) {
                      triggerEvents.push({
                        audience: [masterMember.userId],
                        event: {
                          type: 'map.triggerTransfer',
                          partyId,
                          id: randomUUID(),
                          mapId: token.mapId,
                          targetMapId: targetMap.id,
                          targetMapName: targetMap.name,
                          triggerName: trig.name,
                          tokenId: token.id,
                          heroId,
                          heroName,
                        },
                      });
                    }
                  } else {
                    const { columns: tCols, rows: tRows } = mapCells(targetMap, targetMap.grid);
                    const anchor = targetMap.entry ?? { x: Math.floor(tCols / 2), y: Math.floor(tRows / 2) };
                    const placed = clampToGrid(anchor.x, anchor.y, token.size, tCols, tRows);
                    const [movedRow] = await tx
                      .update(mapTokens)
                      .set({ mapId: targetMap.id, x: placed.x, y: placed.y, size: placed.size })
                      .where(eq(mapTokens.id, token.id))
                      .returning();
                    updated = movedRow!;
                    transferred = true;
                    mapsChanged = true;
                  }
                }
              }
            }
          }
        }

        return {
          dto: tokenDto(updated!),
          audience: notify,
          allMembers: members.map((m) => m.userId),
          path: walk,
          combatUpdated,
          mapsChanged,
          transferred,
          triggerEvents,
        };
      },
      { event: 'none' },
    );

    if (transferred) {
      this.access.publish(allMembers, { type: 'party.maps', partyId });
    } else {
      this.access.publish(audience, {
        type: 'map.token',
        partyId,
        mapId: dto.mapId,
        tokenId: dto.id,
        x: dto.x,
        y: dto.y,
        path,
      });
      if (mapsChanged) {
        this.access.publish(allMembers, { type: 'party.maps', partyId });
      }
    }
    if (combatUpdated) this.access.announce(partyId, audience);
    for (const item of triggerEvents) {
      this.access.publish(item.audience, item.event);
    }
    return dto;
  }

  /** Moves one token or a selected group onto another map, landing on its entry (or middle) with relative positions kept. */
  transferTokens(userId: string, partyId: string, input: TransferTokens): Promise<MapTokenDto[]> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const [target] = await tx
          .select()
          .from(partyMaps)
          .where(and(eq(partyMaps.id, input.targetMapId), eq(partyMaps.partyId, partyId)));
        if (!target) throw mapNotFound();

        const rows = await tx
          .select()
          .from(mapTokens)
          .where(and(eq(mapTokens.partyId, partyId), inArray(mapTokens.id, input.tokenIds)));
        if (rows.length === 0) throw tokenNotFound();

        const { columns, rows: mapRows } = mapCells(target, target.grid);
        const anchor = target.entry ?? { x: Math.floor(columns / 2), y: Math.floor(mapRows / 2) };
        const minX = Math.min(...rows.map((r) => r.x));
        const minY = Math.min(...rows.map((r) => r.y));

        const moved: MapTokenDto[] = [];
        for (const row of rows) {
          const placed = clampToGrid(anchor.x + (row.x - minX), anchor.y + (row.y - minY), row.size, columns, mapRows);
          const [updated] = await tx
            .update(mapTokens)
            .set({ mapId: target.id, x: placed.x, y: placed.y, size: placed.size })
            .where(eq(mapTokens.id, row.id))
            .returning();
          moved.push(tokenDto(updated!));
        }
        return moved;
      },
      MAPS_EVENT,
    );
  }

  removeToken(userId: string, partyId: string, tokenId: string): Promise<void> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const removed = await tx
          .delete(mapTokens)
          .where(and(eq(mapTokens.id, tokenId), eq(mapTokens.partyId, partyId)))
          .returning({ id: mapTokens.id });
        if (removed.length === 0) throw tokenNotFound();
      },
      MAPS_EVENT,
    );
  }

  // -------------------------------------------------------------------------------------------
  // Marks & Pings (M3)
  // -------------------------------------------------------------------------------------------

  createMark(userId: string, partyId: string, mapId: string, input: CreateMark): Promise<MapMarkDto> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const [map] = await tx
          .select({ id: partyMaps.id })
          .from(partyMaps)
          .where(and(eq(partyMaps.id, mapId), eq(partyMaps.partyId, partyId)));
        if (!map) throw mapNotFound();

        const [stats] = await tx.select({ total: count() }).from(mapMarks).where(eq(mapMarks.mapId, mapId));
        if ((stats?.total ?? 0) >= MAP_LIMITS.marksPerMap)
          throw conflictError(`На карте не больше ${MAP_LIMITS.marksPerMap} пометок`);

        const [row] = await tx
          .insert(mapMarks)
          .values({
            mapId,
            partyId,
            kind: input.kind,
            x: Math.round(input.x),
            y: Math.round(input.y),
            data: input.data,
            note: input.note,
            hidden: input.hidden,
          })
          .returning();
        return markDto(row!);
      },
      MAPS_EVENT,
    );
  }

  updateMark(userId: string, partyId: string, markId: string, input: UpdateMark): Promise<MapMarkDto> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const [mark] = await tx
          .select()
          .from(mapMarks)
          .where(and(eq(mapMarks.id, markId), eq(mapMarks.partyId, partyId)));
        if (!mark) throw markNotFound();

        let nextData = mark.data;
        if (input.data !== undefined) {
          const parsed = MARK_DATA_SCHEMAS[mark.kind].safeParse(input.data);
          if (!parsed.success) throw validationError('Некорректные данные пометки');
          nextData = parsed.data;
        }

        const [updated] = await tx
          .update(mapMarks)
          .set({
            x: input.x !== undefined ? Math.round(input.x) : mark.x,
            y: input.y !== undefined ? Math.round(input.y) : mark.y,
            data: nextData,
            note: input.note,
            hidden: input.hidden,
          })
          .where(eq(mapMarks.id, markId))
          .returning();
        return markDto(updated!);
      },
      MAPS_EVENT,
    );
  }

  removeMark(userId: string, partyId: string, markId: string): Promise<void> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const removed = await tx
          .delete(mapMarks)
          .where(and(eq(mapMarks.id, markId), eq(mapMarks.partyId, partyId)))
          .returning({ id: mapMarks.id });
        if (removed.length === 0) throw markNotFound();
      },
      MAPS_EVENT,
    );
  }

  /** Ephemeral "look here" ping on a map; players may ping only the map their hero stands on. */
  async ping(userId: string, partyId: string, mapId: string, input: PingMap): Promise<void> {
    const [seat] = await this.db
      .select({ role: partyMembers.role, sessionStartedAt: parties.sessionStartedAt, displayName: users.displayName })
      .from(partyMembers)
      .innerJoin(parties, eq(parties.id, partyMembers.partyId))
      .innerJoin(users, eq(users.id, partyMembers.userId))
      .where(and(eq(partyMembers.partyId, partyId), eq(partyMembers.userId, userId)));
    if (!seat) throw partyNotFound();
    if (seat.role !== 'master' && !seat.sessionStartedAt) throw forbidden('Сессия не идёт');

    const [map] = await this.db
      .select({ id: partyMaps.id })
      .from(partyMaps)
      .where(and(eq(partyMaps.id, mapId), eq(partyMaps.partyId, partyId)));
    if (!map) throw mapNotFound();

    if (seat.role !== 'master') {
      const [heroOnMap] = await this.db
        .select({ id: mapTokens.id })
        .from(mapTokens)
        .innerJoin(partyHeroes, eq(partyHeroes.id, mapTokens.heroId))
        .where(
          and(
            eq(mapTokens.mapId, mapId),
            eq(mapTokens.kind, 'hero'),
            eq(mapTokens.hidden, false),
            eq(partyHeroes.userId, userId),
            eq(partyHeroes.hidden, false),
          ),
        );
      if (!heroOnMap) throw forbidden('Вы не на этой карте');
    }

    const members = await this.db
      .select({ userId: partyMembers.userId })
      .from(partyMembers)
      .where(eq(partyMembers.partyId, partyId));
    this.access.publish(
      members.map((m) => m.userId),
      {
        type: 'map.ping',
        partyId,
        mapId,
        x: Math.round(input.x),
        y: Math.round(input.y),
        by: seat.role === 'master' ? 'Мастер' : seat.displayName,
      },
    );
  }

  // -------------------------------------------------------------------------------------------
  // Titles & Triggers (M5)
  // -------------------------------------------------------------------------------------------

  /** Broadcasts the location title to everyone currently watching this map (master + players with a hero on it). */
  async showTitle(userId: string, partyId: string, mapId: string, input: ShowMapTitle): Promise<void> {
    const [seat] = await this.db
      .select({ role: partyMembers.role, sessionStartedAt: parties.sessionStartedAt })
      .from(partyMembers)
      .innerJoin(parties, eq(parties.id, partyMembers.partyId))
      .where(and(eq(partyMembers.partyId, partyId), eq(partyMembers.userId, userId)));
    if (!seat) throw partyNotFound();
    if (seat.role !== 'master') throw forbidden('Только мастер может показывать титр');

    const [map] = await this.db
      .select({ id: partyMaps.id, name: partyMaps.name, subtitle: partyMaps.subtitle })
      .from(partyMaps)
      .where(and(eq(partyMaps.id, mapId), eq(partyMaps.partyId, partyId)));
    if (!map) throw mapNotFound();

    const audience = new Set<string>([userId]);
    if (seat.sessionStartedAt) {
      const playersOnMap = await this.db
        .select({ userId: partyHeroes.userId })
        .from(mapTokens)
        .innerJoin(partyHeroes, eq(partyHeroes.id, mapTokens.heroId))
        .where(
          and(
            eq(mapTokens.mapId, mapId),
            eq(mapTokens.kind, 'hero'),
            eq(mapTokens.hidden, false),
            eq(partyHeroes.hidden, false),
          ),
        );
      for (const row of playersOnMap) audience.add(row.userId);
    }

    this.access.publish([...audience], {
      type: 'map.title',
      partyId,
      mapId,
      title: input.title ?? map.name,
      subtitle: input.subtitle ?? map.subtitle,
    });
  }

  createTrigger(userId: string, partyId: string, mapId: string, input: CreateTrigger): Promise<MapTriggerDto> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const [map] = await tx
          .select({ id: partyMaps.id })
          .from(partyMaps)
          .where(and(eq(partyMaps.id, mapId), eq(partyMaps.partyId, partyId)));
        if (!map) throw mapNotFound();

        const [stats] = await tx.select({ total: count() }).from(mapTriggers).where(eq(mapTriggers.mapId, mapId));
        if ((stats?.total ?? 0) >= MAP_LIMITS.triggersPerMap)
          throw conflictError(`На карте не больше ${MAP_LIMITS.triggersPerMap} триггеров`);

        const [row] = await tx
          .insert(mapTriggers)
          .values({
            mapId,
            partyId,
            name: input.name,
            x: input.x,
            y: input.y,
            width: input.width,
            height: input.height,
            actions: input.actions,
            repeat: input.repeat,
            firedFor: [],
          })
          .returning();
        return triggerDto(row!);
      },
      MAPS_EVENT,
    );
  }

  updateTrigger(userId: string, partyId: string, triggerId: string, input: UpdateTrigger): Promise<MapTriggerDto> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const [existing] = await tx
          .select()
          .from(mapTriggers)
          .where(and(eq(mapTriggers.id, triggerId), eq(mapTriggers.partyId, partyId)));
        if (!existing) throw triggerNotFound();

        const [updated] = await tx
          .update(mapTriggers)
          .set({
            name: input.name,
            x: input.x,
            y: input.y,
            width: input.width,
            height: input.height,
            actions: input.actions,
            repeat: input.repeat,
            ...(input.resetFired ? { firedFor: [] } : {}),
          })
          .where(eq(mapTriggers.id, triggerId))
          .returning();
        return triggerDto(updated!);
      },
      MAPS_EVENT,
    );
  }

  removeTrigger(userId: string, partyId: string, triggerId: string): Promise<void> {
    return this.access.change(
      userId,
      partyId,
      'master',
      async ({ tx }) => {
        const removed = await tx
          .delete(mapTriggers)
          .where(and(eq(mapTriggers.id, triggerId), eq(mapTriggers.partyId, partyId)))
          .returning({ id: mapTriggers.id });
        if (removed.length === 0) throw triggerNotFound();
      },
      MAPS_EVENT,
    );
  }
}
