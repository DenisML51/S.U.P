import { z } from 'zod';
import { AssetIdSchema } from './character';
import { RollCallKindSchema } from './party';

/**
 * Table maps: pictures a master lays a square grid over and stands tokens on. A map belongs to a
 * party and lives on the server like the rest of the table. Contracts of the map API.
 */

export const MAP_LIMITS = {
  /** Maps one party keeps. */
  perParty: 20,
  /** Longest side of a map picture, px (8K). A larger one is refused, not shrunk: the master splits or shrinks it. */
  maxSide: 8192,
  minCell: 16,
  maxCell: 512,
  name: 80,
  subtitle: 120,
  /** Most cells along a side (an 8192 px map in 16 px cells). */
  maxCells: 512,
  /** Largest token side in cells (gargantuan). */
  maxTokenSize: 4,
  tokenLabel: 60,
  tokensPerMap: 200,
  marksPerMap: 300,
  markText: 120,
  markNote: 4000,
  drawingPoints: 400,
  triggersPerMap: 50,
  triggerName: 80,
  triggerActions: 10,
  triggerText: 2000,
  wallsPerMap: 500,
  lightsPerMap: 100,
  brushCellsMax: 2000,
} as const;

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Цвет в виде #rrggbb');

/** How the grid lies over the picture, in px of the picture. */
export const MapGridSchema = z.object({
  cell: z.number().int().min(MAP_LIMITS.minCell).max(MAP_LIMITS.maxCell),
  /** Where the first full cell starts: lines up the grid with one drawn on the picture. */
  offsetX: z.number().int().min(0).max(MAP_LIMITS.maxCell - 1),
  offsetY: z.number().int().min(0).max(MAP_LIMITS.maxCell - 1),
  color: hexColor,
  opacity: z.number().min(0).max(1),
  thickness: z.number().int().min(1).max(8),
  visible: z.boolean(),
  /** Feet a cell stands for (distances are always in feet). */
  feetPerCell: z.number().int().min(1).max(100),
  /** Call of Cthulhu: MOV points a cell costs (1 MOV = 1 cell unless the master says otherwise). */
  movPerCell: z.number().int().min(1).max(10),
  /** When false, players move without combat speed/step limits on this map (master toggle). */
  trackSpeed: z.boolean().default(true),
});
export type MapGrid = z.infer<typeof MapGridSchema>;

export const DEFAULT_MAP_GRID: MapGrid = {
  cell: 70,
  offsetX: 0,
  offsetY: 0,
  color: '#000000',
  opacity: 0.35,
  thickness: 1,
  visible: true,
  feetPerCell: 5,
  movPerCell: 1,
  trackSpeed: true,
};

export const MapCellSchema = z.object({
  x: z.number().int().min(0).max(MAP_LIMITS.maxCells - 1),
  y: z.number().int().min(0).max(MAP_LIMITS.maxCells - 1),
});
export type MapCell = z.infer<typeof MapCellSchema>;

/** Whole cells of the grid across and down the picture. */
export function mapCells(size: { width: number; height: number }, grid: Pick<MapGrid, 'cell' | 'offsetX' | 'offsetY'>) {
  return {
    columns: Math.max(0, Math.floor((size.width - grid.offsetX) / grid.cell)),
    rows: Math.max(0, Math.floor((size.height - grid.offsetY) / grid.cell)),
  };
}

const mapName = z.string().trim().min(1, 'Назовите карту').max(MAP_LIMITS.name);
const mapSubtitle = z.string().trim().max(MAP_LIMITS.subtitle);

export const CreateMapRequestSchema = z.object({
  name: mapName,
  subtitle: mapSubtitle.default(''),
  imageAssetId: AssetIdSchema,
  grid: MapGridSchema.optional(),
});
export type CreateMapRequest = z.input<typeof CreateMapRequestSchema>;

export const MapFogConfigSchema = z.object({
  enabled: z.boolean().default(false),
  wallColor: hexColor.default('#d4a94e'),
  doorColor: hexColor.default('#4fa3c7'),
  ambientLight: z.enum(['bright', 'dim', 'dark']).default('dark'),
  /** Base vision radius per hero in feet for each lighting mode (`0` in dim/bright = unlimited up to walls). */
  darkRadiusFeet: z.number().int().min(0).max(500).default(10),
  dimRadiusFeet: z.number().int().min(0).max(500).default(60),
  brightRadiusFeet: z.number().int().min(0).max(500).default(0),
});
export type MapFogConfig = z.infer<typeof MapFogConfigSchema>;

export const DEFAULT_MAP_FOG: MapFogConfig = {
  enabled: false,
  wallColor: '#d4a94e',
  doorColor: '#4fa3c7',
  ambientLight: 'dark',
  darkRadiusFeet: 10,
  dimRadiusFeet: 60,
  brightRadiusFeet: 0,
};

export const MapWallSchema = z.object({
  id: z.string().min(1).max(64),
  x1: z.number().min(0).max(MAP_LIMITS.maxSide),
  y1: z.number().min(0).max(MAP_LIMITS.maxSide),
  x2: z.number().min(0).max(MAP_LIMITS.maxSide),
  y2: z.number().min(0).max(MAP_LIMITS.maxSide),
  kind: z.enum(['wall', 'door']),
  open: z.boolean().optional(),
  color: hexColor.optional(),
});
export type MapWall = z.infer<typeof MapWallSchema>;

export const MapLightSchema = z.object({
  id: z.string().min(1).max(64),
  /** `'light'` illuminates; `'darkness'` creates a magical darkness circle (ignores explored memory & lights). */
  kind: z.enum(['light', 'darkness']).default('light'),
  x: z.number().min(0).max(MAP_LIMITS.maxSide),
  y: z.number().min(0).max(MAP_LIMITS.maxSide),
  brightFeet: z.number().min(0).max(300),
  dimFeet: z.number().min(0).max(300),
  color: hexColor.default('#f5d08a'),
  label: z.string().trim().max(60).optional(),
  /** Optional token this light is attached to (e.g. a torch or Light spell carried by a hero). */
  tokenId: z.uuid().nullable().optional(),
});
export type MapLight = z.infer<typeof MapLightSchema>;

export const FogBrushRequestSchema = z.object({
  cells: z.array(MapCellSchema).min(1).max(MAP_LIMITS.brushCellsMax),
  mode: z.enum(['reveal', 'hide']),
});
export type FogBrushRequest = z.input<typeof FogBrushRequestSchema>;

export interface MapVisionDto {
  /** Base64 bitmask of cells currently in line of sight. */
  visible: string;
  /** Base64 bitmask of cells ever seen (or revealed by master brush). */
  explored: string;
  /** Base64 bitmask of visible cells that are brightly lit (others are dim/dark). */
  bright?: string;
  /** Base64 bitmask of cells inside a master-placed magical darkness zone (ignores explored). */
  darkness?: string;
  columns: number;
  rows: number;
}

export const UpdateMapRequestSchema = z
  .object({
    name: mapName,
    subtitle: mapSubtitle,
    /** A new picture keeps the grid (and the walls): a redrawn map of the same place. */
    imageAssetId: AssetIdSchema,
    grid: MapGridSchema,
    /** Where heroes moved onto the map stand first; `null`: the middle of the map. */
    entry: MapCellSchema.nullable(),
    fog: MapFogConfigSchema,
    walls: z.array(MapWallSchema).max(MAP_LIMITS.wallsPerMap),
    lights: z.array(MapLightSchema).max(MAP_LIMITS.lightsPerMap),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Нечего менять');
export type UpdateMapRequest = z.input<typeof UpdateMapRequestSchema>;

/** The master's order of the maps in the shelf: every map of the party, once. */
export const ReorderMapsRequestSchema = z.object({ ids: z.array(z.uuid()).max(MAP_LIMITS.perParty) });
export type ReorderMapsRequest = z.input<typeof ReorderMapsRequestSchema>;

export const PartyMapParamsSchema = z.object({ id: z.uuid(), mapId: z.uuid() });
export const PartyTokenParamsSchema = z.object({ id: z.uuid(), tokenId: z.uuid() });
export const PartyMarkParamsSchema = z.object({ id: z.uuid(), markId: z.uuid() });
export const PartyTriggerParamsSchema = z.object({ id: z.uuid(), triggerId: z.uuid() });

/** Upload purpose of an image (`POST /api/assets?purpose=map`): a map keeps its size, up to the limit. */
export const AssetUploadQuerySchema = z.object({ purpose: z.enum(['art', 'map']).default('art') });

export const TokenKindSchema = z.enum(['hero', 'npc', 'prop']);
export type TokenKind = z.infer<typeof TokenKindSchema>;

/** Framing of a token's picture inside its circle: offset in % of the disc and zoom (1 = cover). */
export const TokenCropSchema = z.object({
  x: z.number().min(-100).max(100),
  y: z.number().min(-100).max(100),
  zoom: z.number().min(0.5).max(4),
});
export type TokenCrop = z.infer<typeof TokenCropSchema>;

const tokenSize = z.number().int().min(1).max(MAP_LIMITS.maxTokenSize);
const tokenLabel = z.string().trim().max(MAP_LIMITS.tokenLabel);
const tokenIcon = z.string().trim().min(1).max(40).nullable();

/** Placing a hero, an NPC or a prop onto a map. A hero or NPC already on another map moves here. */
export const PlaceTokenRequestSchema = z
  .object({
    kind: TokenKindSchema,
    heroId: z.uuid().optional(),
    npcId: z.uuid().optional(),
    x: MapCellSchema.shape.x,
    y: MapCellSchema.shape.y,
    size: tokenSize.default(1),
    hidden: z.boolean().default(false),
    label: tokenLabel.default(''),
    icon: tokenIcon.optional(),
    imageAssetId: AssetIdSchema.nullable().optional(),
    crop: TokenCropSchema.nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'hero' && (!value.heroId || value.npcId))
      ctx.addIssue({ code: 'custom', path: ['heroId'], message: 'Укажите героя партии' });
    if (value.kind === 'npc' && (!value.npcId || value.heroId))
      ctx.addIssue({ code: 'custom', path: ['npcId'], message: 'Укажите НПС партии' });
    if (value.kind === 'prop') {
      if (value.heroId || value.npcId)
        ctx.addIssue({ code: 'custom', path: ['kind'], message: 'Фишка-предмет не привязана к существу' });
      if (!value.label) ctx.addIssue({ code: 'custom', path: ['label'], message: 'Назовите предмет' });
    }
  });
export type PlaceTokenRequest = z.input<typeof PlaceTokenRequestSchema>;

/** Master edits to a token's properties (size, visibility, custom image/crop, prop label/icon). */
export const UpdateTokenRequestSchema = z
  .object({
    x: MapCellSchema.shape.x,
    y: MapCellSchema.shape.y,
    size: tokenSize,
    hidden: z.boolean(),
    label: tokenLabel,
    icon: tokenIcon,
    imageAssetId: AssetIdSchema.nullable(),
    crop: TokenCropSchema.nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Нечего менять');
export type UpdateTokenRequest = z.input<typeof UpdateTokenRequestSchema>;

/** Walking a token to a cell on its map; `path` is sent to other viewers for the step animation. */
export const MoveTokenRequestSchema = z.object({
  x: MapCellSchema.shape.x,
  y: MapCellSchema.shape.y,
  path: z.array(MapCellSchema).min(1).max(64).optional(),
});
export type MoveTokenRequest = z.input<typeof MoveTokenRequestSchema>;

/** Moving one token or a selected group to another map, keeping their relative positions. */
export const TransferTokensRequestSchema = z.object({
  tokenIds: z.array(z.uuid()).min(1).max(50),
  targetMapId: z.uuid(),
});
export type TransferTokensRequest = z.input<typeof TransferTokensRequestSchema>;

// ---------------------------------------------------------------------------------------------
// Marks & Pings (M3)
// ---------------------------------------------------------------------------------------------

export const MarkKindSchema = z.enum(['icon', 'label', 'drawing', 'shape']);
export type MarkKind = z.infer<typeof MarkKindSchema>;

export const ShapeKindSchema = z.enum(['circle', 'cone', 'line', 'square']);
export type ShapeKind = z.infer<typeof ShapeKindSchema>;

const mapCoord = z.number().min(0).max(MAP_LIMITS.maxSide);
export const MapPointSchema = z.object({ x: mapCoord, y: mapCoord });
export type MapPoint = z.infer<typeof MapPointSchema>;

export const IconMarkDataSchema = z.object({
  icon: z.string().trim().min(1).max(40),
  color: hexColor.default('#e6c278'),
  size: z.number().min(0.5).max(3).default(1),
});
export const LabelMarkDataSchema = z.object({
  text: z.string().trim().min(1, 'Введите подпись').max(MAP_LIMITS.markText),
  color: hexColor.default('#f4ead5'),
  size: z.number().min(0.6).max(3).default(1),
});
export const DrawingMarkDataSchema = z.object({
  points: z.array(MapPointSchema).min(2).max(MAP_LIMITS.drawingPoints),
  color: hexColor.default('#e6c278'),
  strokeWidth: z.number().min(1).max(24).default(4),
});
export const ShapeMarkDataSchema = z.object({
  shape: ShapeKindSchema,
  dx: z.number().min(-MAP_LIMITS.maxSide).max(MAP_LIMITS.maxSide),
  dy: z.number().min(-MAP_LIMITS.maxSide).max(MAP_LIMITS.maxSide),
  color: hexColor.default('#d14949'),
  opacity: z.number().min(0.05).max(0.9).default(0.32),
  strokeWidth: z.number().min(1).max(16).default(3),
});

export type IconMarkData = z.infer<typeof IconMarkDataSchema>;
export type LabelMarkData = z.infer<typeof LabelMarkDataSchema>;
export type DrawingMarkData = z.infer<typeof DrawingMarkDataSchema>;
export type ShapeMarkData = z.infer<typeof ShapeMarkDataSchema>;
export type MarkData = IconMarkData | LabelMarkData | DrawingMarkData | ShapeMarkData;

const markNote = z.string().max(MAP_LIMITS.markNote).default('');

export const CreateMarkRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('icon'), x: mapCoord, y: mapCoord, data: IconMarkDataSchema, note: markNote, hidden: z.boolean().default(false) }),
  z.object({ kind: z.literal('label'), x: mapCoord, y: mapCoord, data: LabelMarkDataSchema, note: markNote, hidden: z.boolean().default(false) }),
  z.object({ kind: z.literal('drawing'), x: mapCoord, y: mapCoord, data: DrawingMarkDataSchema, note: markNote, hidden: z.boolean().default(false) }),
  z.object({ kind: z.literal('shape'), x: mapCoord, y: mapCoord, data: ShapeMarkDataSchema, note: markNote, hidden: z.boolean().default(false) }),
]);
export type CreateMarkRequest = z.input<typeof CreateMarkRequestSchema>;

export const UpdateMarkRequestSchema = z
  .object({
    x: mapCoord,
    y: mapCoord,
    data: z.union([IconMarkDataSchema, LabelMarkDataSchema, DrawingMarkDataSchema, ShapeMarkDataSchema]),
    note: z.string().max(MAP_LIMITS.markNote),
    hidden: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Нечего менять');
export type UpdateMarkRequest = z.input<typeof UpdateMarkRequestSchema>;

export const PingMapRequestSchema = z.object({ x: mapCoord, y: mapCoord });
export type PingMapRequest = z.input<typeof PingMapRequestSchema>;

export const ShowMapTitleRequestSchema = z.object({
  title: z.string().trim().min(1).max(MAP_LIMITS.name).optional(),
  subtitle: z.string().trim().max(MAP_LIMITS.subtitle).optional(),
});
export type ShowMapTitleRequest = z.input<typeof ShowMapTitleRequestSchema>;

export const MapTriggerActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('title'),
    title: z.string().trim().min(1, 'Введите заголовок титра').max(MAP_LIMITS.name),
    subtitle: z.string().trim().max(MAP_LIMITS.subtitle).default(''),
  }),
  z.object({
    kind: z.literal('text'),
    title: z.string().trim().max(MAP_LIMITS.name).default(''),
    body: z.string().trim().min(1, 'Введите текст').max(MAP_LIMITS.triggerText),
  }),
  z.object({
    kind: z.literal('roll'),
    rollKind: RollCallKindSchema.default('skill'),
    key: z.string().trim().max(MAP_LIMITS.name).nullable().default(null),
    title: z.string().trim().max(MAP_LIMITS.name).default(''),
    target: z.number().int().min(1).max(100).nullable().default(null),
    mode: z.enum(['normal', 'advantage', 'disadvantage']).default('normal'),
  }),
  z.object({
    kind: z.literal('transfer'),
    targetMapId: z.string().uuid('Выберите карту'),
    confirm: z.boolean().default(false),
  }),
]);
export type MapTriggerAction = z.infer<typeof MapTriggerActionSchema>;

const triggerDim = z.number().int().min(1).max(MAP_LIMITS.maxCells);
const triggerCoord = z.number().int().min(0).max(MAP_LIMITS.maxCells - 1);

export const CreateTriggerRequestSchema = z.object({
  name: z.string().trim().min(1, 'Назовите триггер').max(MAP_LIMITS.triggerName),
  x: triggerCoord,
  y: triggerCoord,
  width: triggerDim,
  height: triggerDim,
  actions: z.array(MapTriggerActionSchema).max(MAP_LIMITS.triggerActions).default([]),
  repeat: z.boolean().default(false),
});
export type CreateTriggerRequest = z.input<typeof CreateTriggerRequestSchema>;

export const UpdateTriggerRequestSchema = z
  .object({
    name: z.string().trim().min(1, 'Назовите триггер').max(MAP_LIMITS.triggerName),
    x: triggerCoord,
    y: triggerCoord,
    width: triggerDim,
    height: triggerDim,
    actions: z.array(MapTriggerActionSchema).max(MAP_LIMITS.triggerActions),
    repeat: z.boolean(),
    resetFired: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Нечего менять');
export type UpdateTriggerRequest = z.input<typeof UpdateTriggerRequestSchema>;

export interface MapTriggerDto {
  id: string;
  mapId: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  actions: MapTriggerAction[];
  repeat: boolean;
  firedFor: string[];
  createdAt: string;
}

export interface MapMarkDto {
  id: string;
  mapId: string;
  kind: MarkKind;
  x: number;
  y: number;
  data: MarkData;
  note: string;
  hidden: boolean;
}

/** Safe public face of an NPC standing on a map (no HP numbers, AC or master notes). */
export interface MapTokenNpcView {
  name: string;
  disposition: 'hostile' | 'friendly';
  portraitAssetId: string | null;
  down: boolean;
  conditions: string[];
}

export interface MapTokenDto {
  id: string;
  mapId: string;
  kind: TokenKind;
  heroId: string | null;
  npcId: string | null;
  x: number;
  y: number;
  size: number;
  hidden: boolean;
  imageAssetId: string | null;
  crop: TokenCrop | null;
  label: string;
  icon: string | null;
  /** Attached on list/mutations for NPC tokens so viewers keep name, side, portrait, skull and conditions without HP. */
  npc?: MapTokenNpcView;
  /** Returned by `moveToken` when fog of war is enabled so the player's fog updates immediately without waiting for a second GET. */
  vision?: MapVisionDto;
}

export interface MapExploredOverlayDto {
  /** Base64 bitmask of cells revealed by brush or explored by any hero (master-only). */
  explored: string;
  columns: number;
  rows: number;
}

export interface PartyMapDto {
  id: string;
  name: string;
  subtitle: string;
  /** `null` when the picture is gone (its owner deleted it); the map keeps its grid. */
  imageAssetId: string | null;
  width: number;
  height: number;
  grid: MapGrid;
  entry: MapCell | null;
  position: number;
  tokens: MapTokenDto[];
  marks: MapMarkDto[];
  /** Master-only trigger regions on this map; always empty for players. */
  triggers: MapTriggerDto[];
  fog: MapFogConfig;
  /** Master-only wall and door segments; always empty for players. */
  walls: MapWall[];
  /**
   * Player-safe blocking wall/closed-door segments touching explored/visible cells (or all blocking
   * segments when fog is disabled), used solely to validate movement previews client-side.
   */
  blockingWalls?: MapWall[];
  /** Master-only light sources; always empty for players. */
  lights: MapLight[];
  /** Present for players when fog of war is enabled on this map. */
  vision?: MapVisionDto;
  /** Master-only overlay of manually brushed / explored cells when fog is enabled. */
  exploredOverlay?: MapExploredOverlayDto;
  createdAt: string;
  updatedAt: string;
}
