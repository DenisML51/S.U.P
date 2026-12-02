import { randomUUID } from 'node:crypto';
import {
  bitmaskSize,
  canStand,
  cellSteps,
  computeVisionLayers,
  encodeBitmask,
  footprintInside,
  heroDarkvisionFeet,
  isCellSet,
  mergeBitmasks,
  pathBlockedByWalls,
  pathFeet,
  sameCell,
  setCell,
  straightPath,
  turnSpeedFeet,
} from '@itd/game-logic';
import {
  DEFAULT_MAP_FOG,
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
  type DrawingMarkData,
  type FogBrushRequestSchema,
  type MapCell,
  type MapExploredOverlayDto,
  type MapGrid,
  type MapLight,
  type MapMarkDto,
  type MapTokenDto,
  type MapTokenNpcView,
  type MapTriggerDto,
  type MapVisionDto,
  type MapWall,
  type MoveTokenRequestSchema,
  type PartyMapDto,
  type PingMapRequestSchema,
  type PlaceTokenRequestSchema,
  type ShapeMarkData,
  type ShowMapTitleRequestSchema,
  type TableRollCallDto,
  type TransferTokensRequestSchema,
  type UpdateMapRequestSchema,
  type UpdateMarkRequestSchema,
  type UpdateTokenRequestSchema,
  type UpdateTriggerRequestSchema,
  type WsServerMessage,
} from '@itd/schema';
import { and, asc, count, eq, inArray, max, or } from 'drizzle-orm';
import type { z } from 'zod';
import type { Database, Transaction } from '../../db/client';
import {
  assets,
  characters,
  mapExplored,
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
type FogBrush = z.output<typeof FogBrushRequestSchema>;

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

export function tokenDto(row: MapTokenRow, npc?: MapTokenNpcView, vision?: MapVisionDto): MapTokenDto {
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
    ...(vision ? { vision } : {}),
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
  options: {
    isMaster?: boolean;
    vision?: MapVisionDto;
    exploredOverlay?: MapExploredOverlayDto;
    blockingWalls?: MapWall[];
  } = {},
): PartyMapDto {
  const isMaster = options.isMaster ?? true;
  return {
    id: row.id,
    name: row.name,
    subtitle: row.subtitle,
    imageAssetId: row.imageAssetId,
    width: row.width,
    height: row.height,
    grid: { ...DEFAULT_MAP_GRID, ...row.grid },
    entry: row.entry ?? null,
    position: row.position,
    tokens,
    marks,
    triggers: isMaster ? triggers : [],
    fog: { ...DEFAULT_MAP_FOG, ...(row.fog ?? {}) },
    walls: isMaster ? (row.walls ?? []) : [],
    ...(!isMaster && options.blockingWalls && options.blockingWalls.length > 0
      ? { blockingWalls: options.blockingWalls }
      : {}),
    lights: isMaster ? (row.lights ?? []) : [],
    ...(options.vision ? { vision: options.vision } : {}),
    ...(isMaster && options.exploredOverlay ? { exploredOverlay: options.exploredOverlay } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Returns blocking wall/closed-door segments safe to share with a player for client-side movement
 * preview: when fog is enabled, only segments touching or adjacent to known (visible/explored) cells.
 */
function playerBlockingWalls(
  walls: readonly MapWall[] | null | undefined,
  grid: MapGrid,
  columns: number,
  rows: number,
  knownMask: Uint8Array | null,
): MapWall[] {
  const solid = (walls ?? []).filter((w) => w.kind === 'wall' || !w.open);
  if (solid.length === 0 || !knownMask) return solid;
  const pointNearKnown = (px: number, py: number): boolean => {
    const cx = Math.floor((px - grid.offsetX) / grid.cell);
    const cy = Math.floor((py - grid.offsetY) / grid.cell);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx >= 0 && ny >= 0 && nx < columns && ny < rows && isCellSet(knownMask, nx, ny, columns)) return true;
      }
    }
    return false;
  };
  return solid.filter(
    (w) =>
      pointNearKnown(w.x1, w.y1) ||
      pointNearKnown(w.x2, w.y2) ||
      pointNearKnown((w.x1 + w.x2) / 2, (w.y1 + w.y2) / 2),
  );
}

function footprintVisible(x: number, y: number, size: number, mask: Uint8Array, columns: number, rows: number): boolean {
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      const cx = x + dx;
      const cy = y + dy;
      if (cx >= 0 && cy >= 0 && cx < columns && cy < rows && isCellSet(mask, cx, cy, columns)) return true;
    }
  }
  return false;
}

function intersectBitmasks(a: Uint8Array, b: Uint8Array): Uint8Array {
  const len = Math.min(a.length, b.length);
  const out = new Uint8Array(Math.max(a.length, b.length));
  for (let i = 0; i < len; i++) {
    out[i] = (a[i] ?? 0) & (b[i] ?? 0);
  }
  return out;
}

/** Resolves lights attached to tokens (`tokenId`) to their token's current center position. */
function resolveLights(
  lights: readonly MapLight[],
  tokens: readonly Pick<MapTokenRow, 'id' | 'x' | 'y' | 'size'>[],
  grid: MapGrid,
): MapLight[] {
  if (lights.length === 0) return [];
  const byId = new Map(tokens.map((t) => [t.id, t]));
  const out: MapLight[] = [];
  for (const l of lights) {
    if (l.tokenId) {
      const tok = byId.get(l.tokenId);
      if (!tok) continue;
      out.push({
        ...l,
        x: grid.offsetX + (tok.x + tok.size / 2) * grid.cell,
        y: grid.offsetY + (tok.y + tok.size / 2) * grid.cell,
      });
    } else {
      out.push(l);
    }
  }
  return out;
}

function markVisibleInFog(
  m: MapMarkRow,
  grid: MapGrid,
  columns: number,
  rows: number,
  visible: Uint8Array,
  explored: Uint8Array,
  darkness: Uint8Array,
): boolean {
  const pointOk = (px: number, py: number): boolean => {
    const cx = Math.floor((px - grid.offsetX) / grid.cell);
    const cy = Math.floor((py - grid.offsetY) / grid.cell);
    if (cx < 0 || cy < 0 || cx >= columns || cy >= rows) return false;
    if (isCellSet(visible, cx, cy, columns)) return true;
    if (isCellSet(darkness, cx, cy, columns)) return false;
    return isCellSet(explored, cx, cy, columns);
  };
  if (m.kind === 'drawing') {
    const pts = (m.data as DrawingMarkData).points ?? [];
    return pts.some((p) => pointOk(p.x, p.y));
  }
  if (m.kind === 'shape') {
    const d = m.data as ShapeMarkData;
    const samples: [number, number][] = [
      [m.x, m.y],
      [m.x + d.dx, m.y + d.dy],
      [m.x + d.dx / 2, m.y + d.dy / 2],
    ];
    if (d.shape === 'square') {
      samples.push([m.x + d.dx, m.y], [m.x, m.y + d.dy]);
    }
    return samples.some(([px, py]) => pointOk(px, py));
  }
  return pointOk(m.x, m.y);
}

/** Validates a client-supplied walk path; falls back to `straightPath` if endpoints or adjacency don't match. */
function validateWalkPath(from: MapCell, to: MapCell, inputPath?: readonly MapCell[]): MapCell[] {
  if (!inputPath || inputPath.length === 0) return straightPath(from, to);
  if (!sameCell(inputPath[0]!, from) || !sameCell(inputPath[inputPath.length - 1]!, to)) {
    return straightPath(from, to);
  }
  for (let i = 1; i < inputPath.length; i++) {
    if (cellSteps(inputPath[i - 1]!, inputPath[i]!) !== 1) {
      return straightPath(from, to);
    }
  }
  return [...inputPath];
}

async function loadNpcView(tx: Transaction, npcId: string | null): Promise<MapTokenNpcView | undefined> {
  if (!npcId) return undefined;
  const [n] = await tx
    .select({
      name: partyNpcs.name,
      disposition: partyNpcs.disposition,
      portraitAssetId: partyNpcs.portraitAssetId,
      currentHp: partyNpcs.currentHp,
      conditions: partyNpcs.conditions,
    })
    .from(partyNpcs)
    .where(eq(partyNpcs.id, npcId));
  if (!n) return undefined;
  return {
    name: n.name,
    disposition: n.disposition,
    portraitAssetId: n.portraitAssetId,
    down: n.currentHp <= 0,
    conditions: n.conditions,
  };
}

async function loadNpcViews(tx: Transaction, npcIds: readonly string[]): Promise<Map<string, MapTokenNpcView>> {
  const unique = [...new Set(npcIds)];
  if (unique.length === 0) return new Map();
  const rows = await tx
    .select({
      id: partyNpcs.id,
      name: partyNpcs.name,
      disposition: partyNpcs.disposition,
      portraitAssetId: partyNpcs.portraitAssetId,
      currentHp: partyNpcs.currentHp,
      conditions: partyNpcs.conditions,
    })
    .from(partyNpcs)
    .where(inArray(partyNpcs.id, unique));
  return new Map(
    rows.map((n) => [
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
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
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
      const mapIds = mapRows.map((m) => m.id);
      const [triggerRows, allExploredRows] = await Promise.all([
        this.db
          .select()
          .from(mapTriggers)
          .where(eq(mapTriggers.partyId, partyId))
          .orderBy(asc(mapTriggers.createdAt)),
        mapIds.length > 0
          ? this.db.select().from(mapExplored).where(inArray(mapExplored.mapId, mapIds))
          : Promise.resolve([]),
      ]);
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
      const exploredByMap = new Map<string, Uint8Array[]>();
      for (const e of allExploredRows) {
        const list = exploredByMap.get(e.mapId) ?? [];
        list.push(new Uint8Array(e.cells));
        exploredByMap.set(e.mapId, list);
      }
      return mapRows.map((row) => {
        let exploredOverlay: MapExploredOverlayDto | undefined;
        if (row.fog?.enabled || row.fogExplored) {
          const { columns, rows: mapRowsCount } = mapCells(row, row.grid);
          const byteLen = bitmaskSize(columns, mapRowsCount);
          let combined: Uint8Array = new Uint8Array(byteLen);
          if (row.fogExplored) {
            const raw = new Uint8Array(row.fogExplored);
            const buf = new Uint8Array(byteLen);
            buf.set(raw.subarray(0, byteLen));
            combined = mergeBitmasks(combined, buf);
          }
          for (const mask of exploredByMap.get(row.id) ?? []) {
            const buf = new Uint8Array(byteLen);
            buf.set(mask.subarray(0, byteLen));
            combined = mergeBitmasks(combined, buf);
          }
          exploredOverlay = {
            explored: encodeBitmask(combined),
            columns,
            rows: mapRowsCount,
          };
        }
        return mapDto(
          row,
          tokensByMap.get(row.id) ?? [],
          marksByMap.get(row.id) ?? [],
          triggersByMap.get(row.id) ?? [],
          { isMaster: true, exploredOverlay },
        );
      });
    }

    // Player view: only the map(s) where the player's own visible hero stands, with hidden tokens & marks omitted.
    const heroes = await this.db
      .select({
        id: partyHeroes.id,
        userId: partyHeroes.userId,
        characterId: partyHeroes.characterId,
        hidden: partyHeroes.hidden,
      })
      .from(partyHeroes)
      .where(eq(partyHeroes.partyId, partyId));
    const hiddenHeroIds = new Set(heroes.filter((h) => h.hidden).map((h) => h.id));
    const myHeroes = heroes.filter((h) => h.userId === userId);
    const myHeroIds = new Set(myHeroes.map((h) => h.id));

    const visibleTokens = tokenRows.filter((row) => !row.hidden && !(row.heroId && hiddenHeroIds.has(row.heroId)));
    const myHeroTokens = visibleTokens.filter((row) => row.kind === 'hero' && row.heroId && myHeroIds.has(row.heroId));
    const myMapIds = new Set(myHeroTokens.map((row) => row.mapId));
    if (myMapIds.size === 0) return [];

    const playerMaps = mapRows.filter((row) => myMapIds.has(row.id));
    const needsFog = playerMaps.some((m) => m.fog?.enabled);

    // Load darkvision & explored memory only when at least one visible map has fog enabled.
    const darkvisionByHero = new Map<string, number>();
    const exploredByKey = new Map<string, Uint8Array>();
    if (needsFog) {
      const myCharIds = myHeroes.map((h) => h.characterId);
      const [charRows, exploredRows] = await Promise.all([
        myCharIds.length > 0
          ? this.db
              .select({ id: characters.id, data: characters.data })
              .from(characters)
              .where(and(eq(characters.userId, userId), inArray(characters.id, myCharIds)))
          : Promise.resolve([]),
        this.db
          .select()
          .from(mapExplored)
          .where(and(inArray(mapExplored.mapId, [...myMapIds]), inArray(mapExplored.heroId, [...myHeroIds]))),
      ]);
      const charById = new Map(charRows.map((c) => [c.id, c.data]));
      for (const h of myHeroes) {
        const raw = charById.get(h.characterId);
        darkvisionByHero.set(h.id, raw ? heroDarkvisionFeet(migrateCharacter(raw)) : 0);
      }
      for (const e of exploredRows) {
        exploredByKey.set(`${e.mapId}:${e.heroId}`, new Uint8Array(e.cells));
      }
    }

    const result: PartyMapDto[] = [];
    for (const row of playerMaps) {
      const mapTokensRaw = visibleTokens.filter((t) => t.mapId === row.id);
      const mapMarksRaw = markRows.filter((m) => !m.hidden && m.mapId === row.id);

      if (!row.fog?.enabled) {
        const { columns, rows: mapRowsCount } = mapCells(row, row.grid);
        result.push(
          mapDto(
            row,
            mapTokensRaw.map((t) => tokenDto(t, t.npcId ? npcViewById.get(t.npcId) : undefined)),
            mapMarksRaw.map(markDto),
            [],
            { isMaster: false, blockingWalls: playerBlockingWalls(row.walls, row.grid, columns, mapRowsCount, null) },
          ),
        );
        continue;
      }

      const { columns, rows: mapRowsCount } = mapCells(row, row.grid);
      const byteLen = bitmaskSize(columns, mapRowsCount);
      let combinedVisible: Uint8Array = new Uint8Array(byteLen);
      let combinedBright: Uint8Array = new Uint8Array(byteLen);
      let combinedDarkness: Uint8Array = new Uint8Array(byteLen);
      let combinedExplored: Uint8Array = new Uint8Array(byteLen);
      const myTokensHere = myHeroTokens.filter((t) => t.mapId === row.id && t.heroId);

      const fogCfg = { ...DEFAULT_MAP_FOG, ...(row.fog ?? {}) };
      const ambientRadiusFeet =
        fogCfg.ambientLight === 'dark'
          ? fogCfg.darkRadiusFeet
          : fogCfg.ambientLight === 'dim'
            ? fogCfg.dimRadiusFeet
            : fogCfg.brightRadiusFeet;
      const allMapTokens = tokenRows.filter((t) => t.mapId === row.id);
      const resolvedLights = resolveLights(row.lights ?? [], allMapTokens, row.grid);
      const mapBrushMask = row.fogExplored ? new Uint8Array(row.fogExplored) : null;

      for (const hTok of myTokensHere) {
        const heroId = hTok.heroId!;
        const dv = darkvisionByHero.get(heroId) ?? 0;
        const layers = computeVisionLayers(
          { x: hTok.x, y: hTok.y },
          hTok.size,
          row.grid,
          columns,
          mapRowsCount,
          row.walls ?? [],
          resolvedLights,
          fogCfg.ambientLight,
          dv,
          ambientRadiusFeet,
        );
        combinedVisible = mergeBitmasks(combinedVisible, layers.visible);
        combinedBright = mergeBitmasks(combinedBright, layers.bright);
        combinedDarkness = mergeBitmasks(combinedDarkness, layers.darkness);

        const prevRaw = exploredByKey.get(`${row.id}:${heroId}`);
        const prev = new Uint8Array(byteLen);
        if (prevRaw) {
          prev.set(prevRaw.subarray(0, byteLen));
        } else if (mapBrushMask) {
          prev.set(mapBrushMask.subarray(0, byteLen));
        }
        const nextExplored = mergeBitmasks(prev, layers.visible);
        combinedExplored = mergeBitmasks(combinedExplored, nextExplored);

        if (!prevRaw || !bytesEqual(prev, nextExplored)) {
          await this.db
            .insert(mapExplored)
            .values({ mapId: row.id, heroId, cells: Buffer.from(nextExplored), updatedAt: new Date() })
            .onConflictDoUpdate({
              target: [mapExplored.mapId, mapExplored.heroId],
              set: { cells: Buffer.from(nextExplored), updatedAt: new Date() },
            });
        }
      }

      // Never leak magical darkness zones in unexplored areas.
      const knownArea = mergeBitmasks(combinedVisible, combinedExplored);
      const safeDarkness = intersectBitmasks(combinedDarkness, knownArea);

      // Honest server-side filtering: players only receive tokens inside their current line of sight (plus their own hero).
      const filteredTokens = mapTokensRaw
        .filter(
          (t) =>
            (t.kind === 'hero' && t.heroId && myHeroIds.has(t.heroId)) ||
            footprintVisible(t.x, t.y, t.size, combinedVisible, columns, mapRowsCount),
        )
        .map((t) => tokenDto(t, t.npcId ? npcViewById.get(t.npcId) : undefined));

      // Marks are visible if any of their points are in a visible cell, or explored outside magical darkness.
      const filteredMarks = mapMarksRaw
        .filter((m) => markVisibleInFog(m, row.grid, columns, mapRowsCount, combinedVisible, combinedExplored, safeDarkness))
        .map(markDto);

      result.push(
        mapDto(row, filteredTokens, filteredMarks, [], {
          isMaster: false,
          blockingWalls: playerBlockingWalls(row.walls, row.grid, columns, mapRowsCount, knownArea),
          vision: {
            visible: encodeBitmask(combinedVisible),
            explored: encodeBitmask(combinedExplored),
            bright: encodeBitmask(combinedBright),
            darkness: encodeBitmask(safeDarkness),
            columns,
            rows: mapRowsCount,
          },
        }),
      );
    }

    return result;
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
        const prevDims = mapCells(row, row.grid);
        const nextDims = mapCells(size, grid);
        const gridResized = prevDims.columns !== nextDims.columns || prevDims.rows !== nextDims.rows;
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
            fog: input.fog,
            ...(gridResized ? { fogExplored: null } : {}),
            walls: input.walls,
            lights: input.lights,
            updatedAt: new Date(),
          })
          .where(where)
          .returning();
        if (gridResized) {
          await tx.delete(mapExplored).where(eq(mapExplored.mapId, mapId));
        }

        const [existingTokens, existingMarks, existingTriggers] = await Promise.all([
          tx.select().from(mapTokens).where(eq(mapTokens.mapId, mapId)).orderBy(asc(mapTokens.createdAt)),
          tx.select().from(mapMarks).where(eq(mapMarks.mapId, mapId)).orderBy(asc(mapMarks.createdAt)),
          tx.select().from(mapTriggers).where(eq(mapTriggers.mapId, mapId)).orderBy(asc(mapTriggers.createdAt)),
        ]);

        // If the grid shrank, keep every token inside it.
        const { columns, rows } = mapCells(size, grid);
        const npcViews = await loadNpcViews(
          tx,
          existingTokens.flatMap((t) => (t.npcId ? [t.npcId] : [])),
        );
        const tokens: MapTokenDto[] = [];
        for (const t of existingTokens) {
          const clamped = clampToGrid(t.x, t.y, t.size, columns, rows);
          const npc = t.npcId ? npcViews.get(t.npcId) : undefined;
          if (clamped.x !== t.x || clamped.y !== t.y || clamped.size !== t.size) {
            const [saved] = await tx.update(mapTokens).set(clamped).where(eq(mapTokens.id, t.id)).returning();
            tokens.push(tokenDto(saved!, npc));
          } else {
            tokens.push(tokenDto(t, npc));
          }
        }
        return mapDto(updated!, tokens, existingMarks.map(markDto), existingTriggers.map(triggerDto));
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
            fog: source.fog,
            walls: source.walls,
            // Detach lights from original map tokens so duplicated maps never hold stale tokenId references.
            lights: (source.lights ?? []).map((l) => (l.tokenId ? { ...l, tokenId: null } : l)),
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
            return tokenDto(moved!, await loadNpcView(tx, moved!.npcId));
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
        return tokenDto(row!, await loadNpcView(tx, row!.npcId));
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
        return tokenDto(updated!, await loadNpcView(tx, updated!.npcId));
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
    const { dto, audience, allMembers, mapsAudience, path, combatUpdated, mapsChanged, transferred, triggerEvents } = await this.access.change(
      userId,
      partyId,
      'member',
      async ({ tx, role, members, party }) => {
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

        const fromCell: MapCell = { x: token.x, y: token.y };
        const toCell: MapCell = { x: input.x, y: input.y };
        const walk = validateWalkPath(fromCell, toCell, input.path);
        const movedCell = !sameCell(fromCell, toCell);

        const [siblings, heroes] = await Promise.all([
          tx.select().from(mapTokens).where(eq(mapTokens.mapId, token.mapId)),
          tx
            .select({
              id: partyHeroes.id,
              userId: partyHeroes.userId,
              characterId: partyHeroes.characterId,
              hidden: partyHeroes.hidden,
            })
            .from(partyHeroes)
            .where(eq(partyHeroes.partyId, partyId)),
        ]);
        const heroById = new Map(heroes.map((h) => [h.id, h]));
        const hiddenHeroes = new Set(heroes.filter((h) => h.hidden).map((h) => h.id));
        const heroRow = token.heroId ? heroById.get(token.heroId) : undefined;
        const isSecret = token.hidden || Boolean(heroRow?.hidden);
        let combatUpdated = false;

        const fogCfg = { ...DEFAULT_MAP_FOG, ...(map.fog ?? {}) };
        const ambientRadiusFeet =
          fogCfg.ambientLight === 'dark'
            ? fogCfg.darkRadiusFeet
            : fogCfg.ambientLight === 'dim'
              ? fogCfg.dimRadiusFeet
              : fogCfg.brightRadiusFeet;

        // Preload darkvision for players on this map using the (user_id, id) composite PK index.
        const darkvisionByHero = new Map<string, number>();
        if (fogCfg.enabled) {
          const heroTokensOnMap = siblings.filter((s) => s.kind === 'hero' && s.heroId && !s.hidden && !hiddenHeroes.has(s.heroId));
          const heroPairs = heroTokensOnMap
            .map((t) => heroById.get(t.heroId!))
            .filter((h): h is NonNullable<typeof h> => Boolean(h));
          if (heroPairs.length > 0) {
            const charRows = await tx
              .select({ id: characters.id, userId: characters.userId, data: characters.data })
              .from(characters)
              .where(or(...heroPairs.map((h) => and(eq(characters.userId, h.userId), eq(characters.id, h.characterId)))));
            const charByKey = new Map(charRows.map((c) => [`${c.userId}:${c.id}`, c.data]));
            for (const h of heroPairs) {
              const raw = charByKey.get(`${h.userId}:${h.characterId}`);
              if (raw) darkvisionByHero.set(h.id, heroDarkvisionFeet(migrateCharacter(raw)));
            }
          }
        }

        const resolvedLightsBefore = fogCfg.enabled ? resolveLights(map.lights ?? [], siblings, map.grid) : [];

        if (role !== 'master') {
          if (token.kind !== 'hero' || isSecret || !heroRow || heroRow.userId !== userId)
            throw forbidden('Можно двигать только своего героя');

          const [combat] = await tx.select().from(partyCombats).where(eq(partyCombats.partyId, partyId));
          if (combat && (!combat.mapId || combat.mapId === token.mapId)) {
            const [myCombatant] = await tx
              .select({
                id: partyCombatants.id,
                heroId: partyCombatants.heroId,
                moved: partyCombatants.moved,
                dashed: partyCombatants.dashed,
              })
              .from(partyCombatants)
              .where(and(eq(partyCombatants.partyId, partyId), eq(partyCombatants.heroId, token.heroId!)));
            if (myCombatant) {
              if (combat.phase !== 'active' || combat.currentCombatantId !== myCombatant.id) {
                throw forbidden('В бою можно двигаться только в свой ход');
              }
              if (map.grid.trackSpeed !== false) {
                const stepFeet = pathFeet(walk, map.grid.feetPerCell);
                if (stepFeet > 0) {
                  const [sheetRow] = await tx
                    .select({ data: characters.data })
                    .from(characters)
                    .where(and(eq(characters.userId, heroRow.userId), eq(characters.id, heroRow.characterId)));
                  const baseFeet = sheetRow ? turnSpeedFeet(migrateCharacter(sheetRow.data), map.grid) : 30;
                  const maxFeet = myCombatant.dashed ? baseFeet * 2 : baseFeet;
                  if (myCombatant.moved + stepFeet > maxFeet) {
                    throw conflictError(
                      `Недостаточно скорости в этом ходу (осталось ${Math.max(0, maxFeet - myCombatant.moved)} фт)`,
                    );
                  }
                  await tx
                    .update(partyCombatants)
                    .set({ moved: myCombatant.moved + stepFeet })
                    .where(eq(partyCombatants.id, myCombatant.id));
                  combatUpdated = true;
                }
              }
            }
          }

          // Visible tokens on the same map block the cell; hidden tokens and unseen tokens in fog stay unprobed.
          let preVisible: Uint8Array | null = null;
          if (fogCfg.enabled) {
            const byteLen = bitmaskSize(columns, rows);
            let combined: Uint8Array = new Uint8Array(byteLen);
            const myHeroIds = new Set(heroes.filter((h) => h.userId === userId && !h.hidden).map((h) => h.id));
            const myToks = siblings.filter((s) => s.kind === 'hero' && s.heroId && myHeroIds.has(s.heroId) && !s.hidden);
            for (const hTok of myToks) {
              const layers = computeVisionLayers(
                { x: hTok.x, y: hTok.y },
                hTok.size,
                map.grid,
                columns,
                rows,
                map.walls ?? [],
                resolvedLightsBefore,
                fogCfg.ambientLight,
                darkvisionByHero.get(hTok.heroId!) ?? 0,
                ambientRadiusFeet,
              );
              combined = mergeBitmasks(combined, layers.visible);
            }
            preVisible = combined;
          }

          const others = siblings
            .filter(
              (s) =>
                s.id !== token.id &&
                !s.hidden &&
                !(s.heroId && hiddenHeroes.has(s.heroId)) &&
                (!preVisible ||
                  (s.kind === 'hero' && s.heroId && heroById.get(s.heroId)?.userId === userId) ||
                  footprintVisible(s.x, s.y, s.size, preVisible, columns, rows)),
            )
            .map((s) => ({ x: s.x, y: s.y, size: s.size }));
          if (!canStand({ x: input.x, y: input.y, size: token.size }, others, columns, rows))
            throw conflictError('Клетка занята');

          // Walls and closed doors block player movement (master moves unrestricted).
          if (map.walls.length > 0 && pathBlockedByWalls(walk, token.size, map.grid, map.walls)) {
            throw conflictError('Путь преграждает стена или закрытая дверь');
          }
        }

        let [updated] = await tx
          .update(mapTokens)
          .set({ x: input.x, y: input.y })
          .where(eq(mapTokens.id, tokenId))
          .returning();

        const triggerEvents: { audience: string[]; event: WsServerMessage }[] = [];
        const hasAttachedLight = (map.lights ?? []).some((l) => l.tokenId === token.id);
        let mapsChanged = Boolean(fogCfg.enabled) && (!isSecret || hasAttachedLight);
        const broadcastAllForMaps = hasAttachedLight;
        let transferred = false;

        // Triggers fire ONLY when a player walks their own hero into a trigger region (never on master moves or 0-step).
        if (role !== 'master' && movedCell && token.kind === 'hero' && token.heroId && heroRow) {
          const heroId = token.heroId;
          const triggers = await tx
            .select()
            .from(mapTriggers)
            .where(eq(mapTriggers.mapId, token.mapId))
            .orderBy(asc(mapTriggers.createdAt));

          const walkedSteps = walk.slice(1);
          const hit = triggers.filter(
            (trig) =>
              (trig.repeat || !trig.firedFor.includes(heroId)) &&
              walkedSteps.some(
                (step) =>
                  step.x < trig.x + trig.width &&
                  step.x + token.size > trig.x &&
                  step.y < trig.y + trig.height &&
                  step.y + token.size > trig.y,
              ),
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

        // Compute updated tokens list on this map for post-move light & vision calculations.
        const updatedSiblings = siblings.map((s) => (s.id === token.id ? updated! : s));
        const resolvedLightsAfter = fogCfg.enabled ? resolveLights(map.lights ?? [], updatedSiblings, map.grid) : [];

        // Return immediate vision in moveToken response for the moving player so fog opens without a 2nd GET.
        let playerVision: MapVisionDto | undefined;
        if (role !== 'master' && fogCfg.enabled && !transferred) {
          const byteLen = bitmaskSize(columns, rows);
          let combinedVisible: Uint8Array = new Uint8Array(byteLen);
          let combinedBright: Uint8Array = new Uint8Array(byteLen);
          let combinedDarkness: Uint8Array = new Uint8Array(byteLen);
          let combinedExplored: Uint8Array = new Uint8Array(byteLen);
          const myHeroIds = new Set(heroes.filter((h) => h.userId === userId && !h.hidden).map((h) => h.id));
          const myToks = updatedSiblings.filter((s) => s.kind === 'hero' && s.heroId && myHeroIds.has(s.heroId) && !s.hidden);
          const existingExplored =
            myHeroIds.size > 0
              ? await tx
                  .select()
                  .from(mapExplored)
                  .where(and(eq(mapExplored.mapId, map.id), inArray(mapExplored.heroId, [...myHeroIds])))
              : [];
          const exploredByHero = new Map(existingExplored.map((e) => [e.heroId, new Uint8Array(e.cells)]));
          const mapBrushMask = map.fogExplored ? new Uint8Array(map.fogExplored) : null;

          for (const hTok of myToks) {
            const hId = hTok.heroId!;
            const layers = computeVisionLayers(
              { x: hTok.x, y: hTok.y },
              hTok.size,
              map.grid,
              columns,
              rows,
              map.walls ?? [],
              resolvedLightsAfter,
              fogCfg.ambientLight,
              darkvisionByHero.get(hId) ?? 0,
              ambientRadiusFeet,
            );
            combinedVisible = mergeBitmasks(combinedVisible, layers.visible);
            combinedBright = mergeBitmasks(combinedBright, layers.bright);
            combinedDarkness = mergeBitmasks(combinedDarkness, layers.darkness);

            const prevRaw = exploredByHero.get(hId);
            const prev = new Uint8Array(byteLen);
            if (prevRaw) prev.set(prevRaw.subarray(0, byteLen));
            else if (mapBrushMask) prev.set(mapBrushMask.subarray(0, byteLen));
            const nextExplored = mergeBitmasks(prev, layers.visible);
            combinedExplored = mergeBitmasks(combinedExplored, nextExplored);
            if (!prevRaw || !bytesEqual(prev, nextExplored)) {
              await tx
                .insert(mapExplored)
                .values({ mapId: map.id, heroId: hId, cells: Buffer.from(nextExplored), updatedAt: new Date() })
                .onConflictDoUpdate({
                  target: [mapExplored.mapId, mapExplored.heroId],
                  set: { cells: Buffer.from(nextExplored), updatedAt: new Date() },
                });
            }
          }
          const knownArea = mergeBitmasks(combinedVisible, combinedExplored);
          const safeDarkness = intersectBitmasks(combinedDarkness, knownArea);
          playerVision = {
            visible: encodeBitmask(combinedVisible),
            explored: encodeBitmask(combinedExplored),
            bright: encodeBitmask(combinedBright),
            darkness: encodeBitmask(safeDarkness),
            columns,
            rows,
          };
        }

        // Filter `map.token` audience by session, map presence, secrecy and fog visibility.
        const notify: string[] = [];
        const masterIds = members.filter((m) => m.role === 'master').map((m) => m.userId);
        notify.push(...masterIds);

        if (!isSecret && party.sessionStartedAt) {
          const heroTokensByUser = new Map<string, MapTokenRow[]>();
          for (const s of updatedSiblings) {
            if (s.kind !== 'hero' || !s.heroId || s.hidden || hiddenHeroes.has(s.heroId)) continue;
            const owner = heroById.get(s.heroId)?.userId;
            if (!owner) continue;
            const list = heroTokensByUser.get(owner) ?? [];
            list.push(s);
            heroTokensByUser.set(owner, list);
          }

          for (const member of members) {
            if (member.role === 'master') continue;
            const viewerTokens = heroTokensByUser.get(member.userId);
            if (!viewerTokens || viewerTokens.length === 0) continue;

            if (!fogCfg.enabled) {
              notify.push(member.userId);
              continue;
            }
            if (heroRow && heroRow.userId === member.userId) {
              notify.push(member.userId);
              continue;
            }
            // Check if viewer sees either the start or destination cell of the moving token.
            let seesMove = false;
            for (const vTok of viewerTokens) {
              const layers = computeVisionLayers(
                { x: vTok.x, y: vTok.y },
                vTok.size,
                map.grid,
                columns,
                rows,
                map.walls ?? [],
                resolvedLightsAfter,
                fogCfg.ambientLight,
                darkvisionByHero.get(vTok.heroId!) ?? 0,
                ambientRadiusFeet,
              );
              if (
                footprintVisible(fromCell.x, fromCell.y, token.size, layers.visible, columns, rows) ||
                footprintVisible(toCell.x, toCell.y, token.size, layers.visible, columns, rows)
              ) {
                seesMove = true;
                break;
              }
            }
            if (seesMove) notify.push(member.userId);
          }
        }

        const npcView = await loadNpcView(tx, updated!.npcId);
        return {
          dto: tokenDto(updated!, npcView, playerVision),
          audience: notify,
          allMembers: members.map((m) => m.userId),
          mapsAudience: broadcastAllForMaps ? members.map((m) => m.userId) : notify,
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
      if (mapsChanged && mapsAudience.length > 0) {
        this.access.publish(mapsAudience, { type: 'party.maps', partyId });
      }
    }
    if (combatUpdated) this.access.announce(partyId, allMembers);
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

        const npcViews = await loadNpcViews(
          tx,
          rows.flatMap((r) => (r.npcId ? [r.npcId] : [])),
        );
        const moved: MapTokenDto[] = [];
        for (const row of rows) {
          const placed = clampToGrid(anchor.x + (row.x - minX), anchor.y + (row.y - minY), row.size, columns, mapRows);
          const [updated] = await tx
            .update(mapTokens)
            .set({ mapId: target.id, x: placed.x, y: placed.y, size: placed.size })
            .where(eq(mapTokens.id, row.id))
            .returning();
          moved.push(tokenDto(updated!, row.npcId ? npcViews.get(row.npcId) : undefined));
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
      .select({ userId: partyMembers.userId, role: partyMembers.role })
      .from(partyMembers)
      .where(eq(partyMembers.partyId, partyId));
    const audience = new Set<string>(members.filter((m) => m.role === 'master').map((m) => m.userId));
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
      type: 'map.ping',
      partyId,
      mapId,
      x: Math.round(input.x),
      y: Math.round(input.y),
      by: seat.role === 'master' ? 'Мастер' : seat.displayName,
    });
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

  // -------------------------------------------------------------------------------------------
  // Fog of War (M6)
  // -------------------------------------------------------------------------------------------

  /** Master brush to manually reveal or re-hide explored fog cells for heroes on a map. */
  brushFog(userId: string, partyId: string, mapId: string, input: FogBrush): Promise<void> {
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
        const byteLen = bitmaskSize(columns, rows);

        const [heroTokens, existingRows] = await Promise.all([
          tx
            .select({ heroId: mapTokens.heroId })
            .from(mapTokens)
            .where(and(eq(mapTokens.mapId, mapId), eq(mapTokens.kind, 'hero'))),
          tx.select().from(mapExplored).where(eq(mapExplored.mapId, mapId)),
        ]);

        const heroIds = new Set<string>();
        for (const t of heroTokens) if (t.heroId) heroIds.add(t.heroId);
        for (const r of existingRows) heroIds.add(r.heroId);
        const existingByHero = new Map(existingRows.map((r) => [r.heroId, new Uint8Array(r.cells)]));
        const val = input.mode === 'reveal';

        // Update map-level manual brush mask so pre-placement brush works and persists for newly arriving heroes.
        const mapMask = new Uint8Array(byteLen);
        if (map.fogExplored) {
          const rawMap = new Uint8Array(map.fogExplored);
          mapMask.set(rawMap.subarray(0, byteLen));
        }
        for (const c of input.cells) {
          if (c.x >= 0 && c.y >= 0 && c.x < columns && c.y < rows) {
            setCell(mapMask, c.x, c.y, columns, val);
          }
        }
        await tx
          .update(partyMaps)
          .set({ fogExplored: Buffer.from(mapMask), updatedAt: new Date() })
          .where(eq(partyMaps.id, mapId));

        for (const heroId of heroIds) {
          const prev = new Uint8Array(byteLen);
          const raw = existingByHero.get(heroId);
          if (raw) prev.set(raw.subarray(0, byteLen));
          else if (map.fogExplored) prev.set(new Uint8Array(map.fogExplored).subarray(0, byteLen));
          for (const c of input.cells) {
            if (c.x >= 0 && c.y >= 0 && c.x < columns && c.y < rows) {
              setCell(prev, c.x, c.y, columns, val);
            }
          }
          await tx
            .insert(mapExplored)
            .values({ mapId, heroId, cells: Buffer.from(prev), updatedAt: new Date() })
            .onConflictDoUpdate({
              target: [mapExplored.mapId, mapExplored.heroId],
              set: { cells: Buffer.from(prev), updatedAt: new Date() },
            });
        }
      },
      MAPS_EVENT,
    );
  }

  /** Clears all explored fog memory on a map so players start fresh. */
  resetFog(userId: string, partyId: string, mapId: string): Promise<void> {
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
        await tx.update(partyMaps).set({ fogExplored: null, updatedAt: new Date() }).where(eq(partyMaps.id, mapId));
        await tx.delete(mapExplored).where(eq(mapExplored.mapId, mapId));
      },
      MAPS_EVENT,
    );
  }
}
