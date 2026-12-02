import type { Character } from '@itd/schema';
import type { Cell } from './grid';
import { aggregateItemBonuses } from './magicItems';

/** Upper safety cap for darkvision parsed from sheets (prevents spoofed unlimited vision). */
export const MAX_DARKVISION_FEET = 300;

export interface VisionGrid {
  cell: number;
  offsetX: number;
  offsetY: number;
  feetPerCell: number;
}

export interface VisionWall {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: 'wall' | 'door';
  open?: boolean;
}

export interface VisionLight {
  kind?: 'light' | 'darkness';
  x: number;
  y: number;
  brightFeet: number;
  dimFeet: number;
}

export type AmbientLight = 'bright' | 'dim' | 'dark';

/** True when segments AB and CD properly cross each other (used for line-of-sight and wall blocking). */
export function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const rX = bx - ax;
  const rY = by - ay;
  const sX = dx - cx;
  const sY = dy - cy;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-9) return false;
  const qpx = cx - ax;
  const qpy = cy - ay;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  return t > 1e-6 && t < 1 - 1e-6 && u > -1e-6 && u < 1 + 1e-6;
}

function blockingWalls(walls: readonly VisionWall[]): VisionWall[] {
  return walls.filter((w) => w.kind === 'wall' || !w.open);
}

/** True when the straight line between two map-pixel points crosses any wall or closed door. */
export function isBlockedByWalls(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  walls: readonly VisionWall[],
): boolean {
  for (const w of walls) {
    if (w.kind === 'door' && w.open) continue;
    if (segmentsIntersect(ax, ay, bx, by, w.x1, w.y1, w.x2, w.y2)) return true;
  }
  return false;
}

/** True when any consecutive step of a cell path crosses a wall or closed door (checks full footprint for size > 1). */
export function pathBlockedByWalls(
  path: readonly Cell[],
  size: number,
  grid: Pick<VisionGrid, 'cell' | 'offsetX' | 'offsetY'>,
  walls: readonly VisionWall[],
): boolean {
  const solid = blockingWalls(walls);
  if (solid.length === 0 || path.length < 2) return false;
  const s = Math.max(1, Math.floor(size));
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    for (let dy = 0; dy < s; dy++) {
      for (let dx = 0; dx < s; dx++) {
        const ax = grid.offsetX + (a.x + dx + 0.5) * grid.cell;
        const ay = grid.offsetY + (a.y + dy + 0.5) * grid.cell;
        const bx = grid.offsetX + (b.x + dx + 0.5) * grid.cell;
        const by = grid.offsetY + (b.y + dy + 0.5) * grid.cell;
        if (isBlockedByWalls(ax, ay, bx, by, solid)) return true;
        // For multi-cell tokens, ensure the destination footprint itself does not straddle a wall.
        if (dx + 1 < s) {
          const nx = grid.offsetX + (b.x + dx + 1.5) * grid.cell;
          if (isBlockedByWalls(bx, by, nx, by, solid)) return true;
        }
        if (dy + 1 < s) {
          const ny = grid.offsetY + (b.y + dy + 1.5) * grid.cell;
          if (isBlockedByWalls(bx, by, bx, ny, solid)) return true;
        }
      }
    }
  }
  return false;
}

/** Parses darkvision range in feet from a character's traits, senses, or active magic items (0..300). */
export function heroDarkvisionFeet(
  character: Pick<Character, 'traits'> & Partial<Pick<Character, 'inventory'>> & { senses?: string; darkvision?: number },
): number {
  let best =
    typeof character.darkvision === 'number' && Number.isFinite(character.darkvision) && character.darkvision > 0
      ? character.darkvision
      : 0;
  const itemDv = aggregateItemBonuses(character.inventory).darkvision;
  if (itemDv > best) best = itemDv;
  const texts: string[] = [];
  if (typeof character.senses === 'string') texts.push(character.senses);
  for (const tr of character.traits ?? []) {
    texts.push(`${tr.name} ${tr.description ?? ''}`);
  }
  const rx = /(?:т[её]мн\S*\s+зрен\S*|darkvision|сумеречн\S*\s+зрен\S*)[^\d]{0,60}(\d{1,3})/gi;
  for (const text of texts) {
    let m: RegExpExecArray | null;
    while ((m = rx.exec(text)) !== null) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > best) best = val;
    }
  }
  return Math.max(0, Math.min(MAX_DARKVISION_FEET, best));
}

export function bitmaskSize(columns: number, rows: number): number {
  return Math.ceil((columns * rows) / 8);
}

export function isCellSet(mask: Uint8Array, x: number, y: number, columns: number): boolean {
  const idx = y * columns + x;
  const byte = idx >> 3;
  if (byte < 0 || byte >= mask.length) return false;
  return (mask[byte]! & (1 << (idx & 7))) !== 0;
}

export function setCell(mask: Uint8Array, x: number, y: number, columns: number, value = true): void {
  const idx = y * columns + x;
  const byte = idx >> 3;
  if (byte < 0 || byte >= mask.length) return;
  if (value) mask[byte]! |= 1 << (idx & 7);
  else mask[byte]! &= ~(1 << (idx & 7));
}

export function mergeBitmasks(a: Uint8Array, b: Uint8Array): Uint8Array {
  const len = Math.max(a.length, b.length);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = (a[i] ?? 0) | (b[i] ?? 0);
  }
  return out;
}

/** Base64 encoding that works identically in Node and browsers without extra deps. */
export function encodeBitmask(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

export function decodeBitmask(b64: string, expectedLength?: number): Uint8Array {
  let raw: Uint8Array;
  if (typeof Buffer !== 'undefined') {
    raw = new Uint8Array(Buffer.from(b64, 'base64'));
  } else {
    const bin = atob(b64);
    raw = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i);
  }
  if (expectedLength === undefined || raw.length === expectedLength) return raw;
  const out = new Uint8Array(expectedLength);
  out.set(raw.subarray(0, expectedLength));
  return out;
}

function segmentIntersectsCircle(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  r: number,
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(cx - ax, cy - ay) < r;
  const t = Math.max(0, Math.min(1, ((cx - ax) * dx + (cy - ay) * dy) / lenSq));
  const px = ax + t * dx;
  const py = ay + t * dy;
  return Math.hypot(px - cx, py - cy) < r - 1e-3;
}

export interface VisionLayers {
  visible: Uint8Array;
  bright: Uint8Array;
  darkness: Uint8Array;
}

interface BoxedWall {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function toBoxedWalls(walls: readonly VisionWall[]): BoxedWall[] {
  const out: BoxedWall[] = [];
  for (const w of walls) {
    if (w.kind === 'door' && w.open) continue;
    out.push({
      x1: w.x1,
      y1: w.y1,
      x2: w.x2,
      y2: w.y2,
      minX: w.x1 < w.x2 ? w.x1 : w.x2,
      maxX: w.x1 > w.x2 ? w.x1 : w.x2,
      minY: w.y1 < w.y2 ? w.y1 : w.y2,
      maxY: w.y1 > w.y2 ? w.y1 : w.y2,
    });
  }
  return out;
}

function isBlockedByBoxedWalls(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  walls: readonly BoxedWall[],
): boolean {
  const minX = ax < bx ? ax : bx;
  const maxX = ax > bx ? ax : bx;
  const minY = ay < by ? ay : by;
  const maxY = ay > by ? ay : by;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i]!;
    if (maxX < w.minX || minX > w.maxX || maxY < w.minY || minY > w.maxY) continue;
    if (segmentsIntersect(ax, ay, bx, by, w.x1, w.y1, w.x2, w.y2)) return true;
  }
  return false;
}

/**
 * Computes visibility, bright-light and magical-darkness bitmasks for a hero token on a grid.
 * Uses AABB wall pre-filtering, squared distances, per-light wall subsets, and bounding-box cell
 * culling for fast execution on large maps.
 */
export function computeVisionLayers(
  origin: Cell,
  size: number,
  grid: VisionGrid,
  columns: number,
  rows: number,
  walls: readonly VisionWall[],
  lights: readonly VisionLight[],
  ambientLight: AmbientLight,
  darkvisionFeet: number,
  ambientRadiusFeet = ambientLight === 'dark' ? 0 : ambientLight === 'dim' ? 60 : 0,
): VisionLayers {
  const byteLen = bitmaskSize(columns, rows);
  const visible = new Uint8Array(byteLen);
  const bright = new Uint8Array(byteLen);
  const darkness = new Uint8Array(byteLen);
  const solid = toBoxedWalls(walls);
  const ox = grid.offsetX + (origin.x + size / 2) * grid.cell;
  const oy = grid.offsetY + (origin.y + size / 2) * grid.cell;
  const pxPerFoot = grid.cell / Math.max(1, grid.feetPerCell);
  const clampedDarkvision = Math.max(0, Math.min(MAX_DARKVISION_FEET, darkvisionFeet));

  const darknessZones = lights
    .filter((l) => l.kind === 'darkness' && l.brightFeet > 0)
    .map((l) => {
      const r = l.brightFeet * pxPerFoot;
      return { x: l.x, y: l.y, r, rSq: r * r };
    });

  const activeLights = lights
    .filter((l) => l.kind !== 'darkness')
    .map((l) => {
      const brightR = l.brightFeet * pxPerFoot;
      const totalR = (l.brightFeet + l.dimFeet) * pxPerFoot;
      // Pre-filter walls that can intersect any ray inside this light's radius.
      const lxMin = l.x - totalR;
      const lxMax = l.x + totalR;
      const lyMin = l.y - totalR;
      const lyMax = l.y + totalR;
      const nearWalls = solid.filter((w) => !(w.maxX < lxMin || w.minX > lxMax || w.maxY < lyMin || w.minY > lyMax));
      return {
        x: l.x,
        y: l.y,
        brightR,
        brightRSq: brightR * brightR,
        totalR,
        totalRSq: totalR * totalR,
        walls: nearWalls,
      };
    })
    .filter((l) => l.totalR > 0);

  const heroInDarkness = darknessZones.some((z) => {
    const dx = ox - z.x;
    const dy = oy - z.y;
    return dx * dx + dy * dy <= z.rSq;
  });
  const adjacentPx = (size / 2 + 1.05) * grid.cell;
  const adjacentPxSq = adjacentPx * adjacentPx;

  const unlimited = !heroInDarkness && ambientLight !== 'dark' && ambientRadiusFeet <= 0;
  const effectiveFeet =
    ambientLight === 'bright'
      ? ambientRadiusFeet
      : Math.max(ambientRadiusFeet, clampedDarkvision);
  const personalRadiusPx = heroInDarkness
    ? adjacentPx
    : unlimited
      ? Infinity
      : Math.max(grid.cell * 1.15, effectiveFeet * pxPerFoot);
  const personalRadiusPxSq = personalRadiusPx === Infinity ? Infinity : personalRadiusPx * personalRadiusPx;

  // Compute tight cell bounding box when vision is finite (skipping unreachable map corners).
  let minXCell = 0;
  let maxXCell = columns - 1;
  let minYCell = 0;
  let maxYCell = rows - 1;
  if (!unlimited) {
    let pxMinX = ox - personalRadiusPx;
    let pxMaxX = ox + personalRadiusPx;
    let pxMinY = oy - personalRadiusPx;
    let pxMaxY = oy + personalRadiusPx;
    for (const z of darknessZones) {
      if (z.x - z.r < pxMinX) pxMinX = z.x - z.r;
      if (z.x + z.r > pxMaxX) pxMaxX = z.x + z.r;
      if (z.y - z.r < pxMinY) pxMinY = z.y - z.r;
      if (z.y + z.r > pxMaxY) pxMaxY = z.y + z.r;
    }
    if (!heroInDarkness) {
      for (const l of activeLights) {
        if (l.x - l.totalR < pxMinX) pxMinX = l.x - l.totalR;
        if (l.x + l.totalR > pxMaxX) pxMaxX = l.x + l.totalR;
        if (l.y - l.totalR < pxMinY) pxMinY = l.y - l.totalR;
        if (l.y + l.totalR > pxMaxY) pxMaxY = l.y + l.totalR;
      }
    }
    minXCell = Math.max(0, Math.min(origin.x, Math.floor((pxMinX - grid.offsetX) / grid.cell)));
    maxXCell = Math.min(columns - 1, Math.max(origin.x + size - 1, Math.ceil((pxMaxX - grid.offsetX) / grid.cell)));
    minYCell = Math.max(0, Math.min(origin.y, Math.floor((pxMinY - grid.offsetY) / grid.cell)));
    maxYCell = Math.min(rows - 1, Math.max(origin.y + size - 1, Math.ceil((pxMaxY - grid.offsetY) / grid.cell)));
  }

  const hasDarkness = darknessZones.length > 0;
  const hasLights = activeLights.length > 0;

  for (let y = minYCell; y <= maxYCell; y++) {
    const cy = grid.offsetY + (y + 0.5) * grid.cell;
    for (let x = minXCell; x <= maxXCell; x++) {
      const cx = grid.offsetX + (x + 0.5) * grid.cell;

      let cellInDarkness = false;
      if (hasDarkness) {
        for (let i = 0; i < darknessZones.length; i++) {
          const z = darknessZones[i]!;
          const dx = cx - z.x;
          const dy = cy - z.y;
          if (dx * dx + dy * dy <= z.rSq) {
            cellInDarkness = true;
            break;
          }
        }
        if (cellInDarkness) setCell(darkness, x, y, columns, true);
      }

      const isOwnCell = x >= origin.x && x < origin.x + size && y >= origin.y && y < origin.y + size;
      if (isOwnCell) {
        setCell(visible, x, y, columns, true);
        if (
          !cellInDarkness &&
          (ambientLight === 'bright' ||
            activeLights.some((l) => {
              const dx = cx - l.x;
              const dy = cy - l.y;
              return dx * dx + dy * dy <= l.brightRSq;
            }))
        ) {
          setCell(bright, x, y, columns, true);
        }
        continue;
      }

      const hdx = cx - ox;
      const hdy = cy - oy;
      const distHeroSq = hdx * hdx + hdy * hdy;

      // Inside magical darkness: only 1 cell right around the hero is barely visible (never bright).
      if (cellInDarkness || heroInDarkness) {
        if (distHeroSq <= adjacentPxSq && !isBlockedByBoxedWalls(ox, oy, cx, cy, solid)) {
          setCell(visible, x, y, columns, true);
        }
        continue;
      }

      let litBright = ambientLight === 'bright';
      let litAny = unlimited || distHeroSq <= personalRadiusPxSq;

      if (hasLights && (!litAny || !litBright)) {
        for (let i = 0; i < activeLights.length; i++) {
          const light = activeLights[i]!;
          const ldx = cx - light.x;
          const ldy = cy - light.y;
          const dSq = ldx * ldx + ldy * ldy;
          if (dSq <= light.totalRSq && !isBlockedByBoxedWalls(light.x, light.y, cx, cy, light.walls)) {
            litAny = true;
            if (dSq <= light.brightRSq) {
              litBright = true;
              break;
            }
          }
        }
      }

      if (!litAny) continue;

      // Darkness zones also block line of sight passing through them.
      if (hasDarkness && darknessZones.some((z) => segmentIntersectsCircle(ox, oy, cx, cy, z.x, z.y, z.r))) {
        continue;
      }

      if (!isBlockedByBoxedWalls(ox, oy, cx, cy, solid)) {
        setCell(visible, x, y, columns, true);
        if (litBright) setCell(bright, x, y, columns, true);
      }
    }
  }
  return { visible, bright, darkness };
}

/**
 * Computes the bitmask of cells currently visible from a hero token on a grid.
 */
export function computeVisibleCells(
  origin: Cell,
  size: number,
  grid: VisionGrid,
  columns: number,
  rows: number,
  walls: readonly VisionWall[],
  lights: readonly VisionLight[],
  ambientLight: AmbientLight,
  darkvisionFeet: number,
  ambientRadiusFeet = ambientLight === 'dark' ? 0 : ambientLight === 'dim' ? 60 : 0,
): Uint8Array {
  return computeVisionLayers(
    origin,
    size,
    grid,
    columns,
    rows,
    walls,
    lights,
    ambientLight,
    darkvisionFeet,
    ambientRadiusFeet,
  ).visible;
}
