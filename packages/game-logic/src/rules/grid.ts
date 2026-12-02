import type { Character } from '@itd/schema';
import { speedOf } from './movement';

/**
 * The square grid of a table map: cells, footprints of tokens and distances. Pure functions over
 * cell coordinates (column `x`, row `y`, counted from the map's top left cell), shared by the
 * client (drawing paths and rulers) and the server (checking a move).
 */

export interface Cell {
  x: number;
  y: number;
}

/** A token's square on the grid: its top left cell and its side in cells (1 to 4). */
export interface Footprint extends Cell {
  size: number;
}

/** Feet a cell stands for unless the map says otherwise. */
export const DEFAULT_FEET_PER_CELL = 5;

/** Largest token side in cells (a gargantuan creature). */
export const MAX_TOKEN_SIZE = 4;

export const sameCell = (a: Cell, b: Cell): boolean => a.x === b.x && a.y === b.y;

/**
 * Steps between two cells under the PHB 2024 rule: a diagonal step costs as much as a straight one
 * (5-5-5), so the distance is the larger of the two offsets.
 */
export const cellSteps = (from: Cell, to: Cell): number => Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));

/** Feet between two cells. */
export const cellDistance = (from: Cell, to: Cell, feetPerCell = DEFAULT_FEET_PER_CELL): number =>
  cellSteps(from, to) * feetPerCell;

/** Feet walked along a path of cells, each step to a neighbouring cell. */
export function pathFeet(path: readonly Cell[], feetPerCell = DEFAULT_FEET_PER_CELL): number {
  let steps = 0;
  for (let i = 1; i < path.length; i++) steps += cellSteps(path[i - 1]!, path[i]!);
  return steps * feetPerCell;
}

/**
 * The cells of a straight walk from one cell to another, both ends included: diagonal first while
 * both offsets remain, then straight — the path a token dragged across the grid is shown taking.
 */
export function straightPath(from: Cell, to: Cell): Cell[] {
  const path: Cell[] = [{ ...from }];
  let { x, y } = from;
  while (x !== to.x || y !== to.y) {
    x += Math.sign(to.x - x);
    y += Math.sign(to.y - y);
    path.push({ x, y });
  }
  return path;
}

/** Every cell a token covers. */
export function footprintCells(token: Footprint): Cell[] {
  const cells: Cell[] = [];
  for (let dy = 0; dy < token.size; dy++) for (let dx = 0; dx < token.size; dx++) cells.push({ x: token.x + dx, y: token.y + dy });
  return cells;
}

/** Whether two tokens share at least one cell. */
export const footprintsOverlap = (a: Footprint, b: Footprint): boolean =>
  a.x < b.x + b.size && b.x < a.x + a.size && a.y < b.y + b.size && b.y < a.y + a.size;

/** Whether the token lies wholly within a grid of `columns` × `rows` cells. */
export const footprintInside = (token: Footprint, columns: number, rows: number): boolean =>
  token.x >= 0 && token.y >= 0 && token.x + token.size <= columns && token.y + token.size <= rows;

/**
 * Whether a token may stand at `place`: within the grid and on no other token's cells. `others`
 * are the tokens already on the map (the moving one left out).
 */
export const canStand = (place: Footprint, others: readonly Footprint[], columns: number, rows: number): boolean =>
  footprintInside(place, columns, rows) && !others.some((other) => footprintsOverlap(place, other));

/** Cells a creature crosses with a speed in feet. */
export const cellsForSpeed = (feet: number, feetPerCell = DEFAULT_FEET_PER_CELL): number =>
  feetPerCell > 0 ? Math.floor(Math.max(0, feet) / feetPerCell) : 0;

/**
 * Movement budget for one turn in feet on a given grid. In Call of Cthulhu, 1 MOV = 1 cell
 * (adjusted by `movPerCell`); in D&D 2024 and custom sheets, `speedOf(character)` is used directly.
 */
export function turnSpeedFeet(
  character: Pick<Character, 'speed' | 'build' | 'conditions' | 'exhaustion' | 'inventory' | 'traits' | 'abilities'>,
  grid: { feetPerCell: number; movPerCell?: number },
): number {
  if (character.build?.ruleset === 'coc7') {
    const mov = Math.max(0, character.speed || 8);
    const cells = Math.floor(mov / Math.max(1, grid.movPerCell ?? 1));
    return cells * grid.feetPerCell;
  }
  return speedOf(character as Character);
}

/** Parses an attack or spell range string into feet (e.g. "30 фт", "60/120", "Касание" → 5, "На себя" → 0). */
export function parseRangeFeet(text: string | undefined): number | null {
  if (!text) return null;
  const lower = text.toLowerCase().trim();
  if (!lower) return null;
  if (lower.includes('на себя') || lower === 'self') return 0;
  if (lower.includes('касание') || lower.includes('рукопаш') || lower === 'touch' || lower === 'melee') return 5;
  const match = lower.match(/(\d+)/);
  return match ? Number(match[1]) : null;
}

export interface GridShapeArea {
  shape: 'circle' | 'cone' | 'line' | 'square';
  x: number;
  y: number;
  dx: number;
  dy: number;
  strokeWidth?: number;
}

/** Returns IDs of tokens whose centre falls inside the given area template (circle, cone, line or square). */
export function tokensInShape<T extends Footprint & { id: string }>(
  tokens: readonly T[],
  area: GridShapeArea,
  grid: { cell: number; offsetX: number; offsetY: number },
): string[] {
  const len = Math.hypot(area.dx, area.dy);
  if (len < 1) return [];
  const coneAngle = Math.atan2(area.dy, area.dx);
  const coneHalf = Math.atan(0.5); // 53° D&D cone
  const lineTol = Math.max(grid.cell * 0.45, (area.strokeWidth ?? 4) / 2);

  const hit: string[] = [];
  for (const token of tokens) {
    const cx = grid.offsetX + (token.x + token.size / 2) * grid.cell;
    const cy = grid.offsetY + (token.y + token.size / 2) * grid.cell;
    const rPad = (token.size * grid.cell) * 0.25;

    if (area.shape === 'circle') {
      if (Math.hypot(cx - area.x, cy - area.y) <= len + rPad) hit.push(token.id);
    } else if (area.shape === 'square') {
      const minX = Math.min(area.x, area.x + area.dx);
      const maxX = Math.max(area.x, area.x + area.dx);
      const minY = Math.min(area.y, area.y + area.dy);
      const maxY = Math.max(area.y, area.y + area.dy);
      if (cx >= minX && cx <= maxX && cy >= minY && cy <= maxY) hit.push(token.id);
    } else if (area.shape === 'line') {
      const t = Math.max(0, Math.min(1, ((cx - area.x) * area.dx + (cy - area.y) * area.dy) / (len * len)));
      const px = area.x + t * area.dx;
      const py = area.y + t * area.dy;
      if (Math.hypot(cx - px, cy - py) <= lineTol + rPad) hit.push(token.id);
    } else if (area.shape === 'cone') {
      const vx = cx - area.x;
      const vy = cy - area.y;
      const dist = Math.hypot(vx, vy);
      if (dist <= len + rPad) {
        let diff = Math.atan2(vy, vx) - coneAngle;
        while (diff > Math.PI) diff -= 2 * Math.PI;
        while (diff < -Math.PI) diff += 2 * Math.PI;
        if (Math.abs(diff) <= coneHalf + 0.08) hit.push(token.id);
      }
    }
  }
  return hit;
}
