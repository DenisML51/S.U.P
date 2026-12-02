import {
  DEFAULT_MAP_GRID,
  MAP_LIMITS,
  mapCells,
  type CreateMapRequestSchema,
  type MapCell,
  type MapGrid,
  type PartyMapDto,
  type UpdateMapRequestSchema,
} from '@itd/schema';
import { and, asc, count, eq, max } from 'drizzle-orm';
import type { z } from 'zod';
import type { Database, Transaction } from '../../db/client';
import { assets, partyMaps, partyMembers, type PartyMapRow } from '../../db/schema';
import { conflictError, notFound, validationError } from '../../lib/errors';
import { partyNotFound, type PartyAccess } from '../parties/partyAccess';

type CreateMap = z.output<typeof CreateMapRequestSchema>;
type UpdateMap = z.output<typeof UpdateMapRequestSchema>;

const MAPS_EVENT = { event: 'party.maps' } as const;
const mapNotFound = () => notFound('Карта не найдена');

export function mapDto(row: PartyMapRow): PartyMapDto {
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

/**
 * A party's maps. The master makes, arranges and edits them, between sessions too (a map is
 * prepared before the game). Changes lock the party row like every change to a table and tell the
 * members `party.maps`.
 */
export class MapsService {
  constructor(
    private readonly db: Database,
    private readonly access: PartyAccess,
  ) {}

  /**
   * The maps a member may see. The master sees all of them; a player sees none until their hero
   * stands on one (tokens come with the next stage), and only while a session runs.
   */
  async list(userId: string, partyId: string): Promise<PartyMapDto[]> {
    const [seat] = await this.db
      .select({ role: partyMembers.role })
      .from(partyMembers)
      .where(and(eq(partyMembers.partyId, partyId), eq(partyMembers.userId, userId)));
    if (!seat) throw partyNotFound();
    if (seat.role !== 'master') return [];
    const rows = await this.db
      .select()
      .from(partyMaps)
      .where(eq(partyMaps.partyId, partyId))
      .orderBy(asc(partyMaps.position), asc(partyMaps.createdAt));
    return rows.map(mapDto);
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
        return mapDto(row!);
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
        return mapDto(updated!);
      },
      MAPS_EVENT,
    );
  }

  /** A copy of a map (the same picture and grid) right after it in the shelf. */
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
        // The copy takes the next place; the maps after it move one down.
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
        return mapDto(copy!);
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
}
