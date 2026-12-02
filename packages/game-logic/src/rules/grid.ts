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
