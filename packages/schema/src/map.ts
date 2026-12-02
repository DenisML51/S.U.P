import { z } from 'zod';
import { AssetIdSchema } from './character';

/**
 * Table maps: pictures a master lays a square grid over and stands tokens on. A map belongs to a
 * party and lives on the server like the rest of the table. Contracts of the map API.
 */

export const MAP_LIMITS = {
  /** Maps one party keeps. */
  perParty: 20,
  /** Longest side of a map picture, px. A larger one is refused, not shrunk: the master splits or shrinks it. */
  maxSide: 4096,
  minCell: 16,
  maxCell: 512,
  name: 80,
  subtitle: 120,
  /** Most cells along a side (a 4096 px map in 16 px cells). */
  maxCells: 256,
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

export const UpdateMapRequestSchema = z
  .object({
    name: mapName,
    subtitle: mapSubtitle,
    /** A new picture keeps the grid (and the walls, later): a redrawn map of the same place. */
    imageAssetId: AssetIdSchema,
    grid: MapGridSchema,
    /** Where heroes moved onto the map stand first; `null`: the middle of the map. */
    entry: MapCellSchema.nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Нечего менять');
export type UpdateMapRequest = z.input<typeof UpdateMapRequestSchema>;

/** The master's order of the maps in the shelf: every map of the party, once. */
export const ReorderMapsRequestSchema = z.object({ ids: z.array(z.uuid()).max(MAP_LIMITS.perParty) });
export type ReorderMapsRequest = z.input<typeof ReorderMapsRequestSchema>;

export const PartyMapParamsSchema = z.object({ id: z.uuid(), mapId: z.uuid() });

/** Upload purpose of an image (`POST /api/assets?purpose=map`): a map keeps its size, up to the limit. */
export const AssetUploadQuerySchema = z.object({ purpose: z.enum(['art', 'map']).default('art') });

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
  createdAt: string;
  updatedAt: string;
}
