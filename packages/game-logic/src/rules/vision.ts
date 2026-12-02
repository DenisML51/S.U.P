import type { Character } from '@itd/schema';
import type { Cell } from './grid';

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

/** Parses darkvision range in feet from a character's traits or senses (0 when none). */
export function heroDarkvisionFeet(
  character: Pick<Character, 'traits'> & { senses?: string; darkvision?: number },
): number {
  let best = typeof character.darkvision === 'number' && Number.isFinite(character.darkvision) ? character.darkvision : 0;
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
  return best;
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

/**
 * Computes visibility, bright-light and magical-darkness bitmasks for a hero token on a grid.
 * Inside a magical darkness zone (`kind: 'darkness'`), all light and darkvision are suppressed and
 * heroes can only barely see 1 cell around themselves; darkness zones also block sight through them.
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
  const solid = blockingWalls(walls);
  const ox = grid.offsetX + (origin.x + size / 2) * grid.cell;
  const oy = grid.offsetY + (origin.y + size / 2) * grid.cell;
  const pxPerFoot = grid.cell / Math.max(1, grid.feetPerCell);

  const darknessZones = lights
    .filter((l) => l.kind === 'darkness' && l.brightFeet > 0)
    .map((l) => ({ x: l.x, y: l.y, r: l.brightFeet * pxPerFoot }));

  const activeLights = lights
    .filter((l) => l.kind !== 'darkness')
    .map((l) => ({
      x: l.x,
      y: l.y,
      brightR: l.brightFeet * pxPerFoot,
      totalR: (l.brightFeet + l.dimFeet) * pxPerFoot,
    }))
    .filter((l) => l.totalR > 0);

  const heroInDarkness = darknessZones.some((z) => Math.hypot(ox - z.x, oy - z.y) <= z.r);
  const adjacentPx = (size / 2 + 1.05) * grid.cell;

  const unlimited = !heroInDarkness && ambientLight !== 'dark' && ambientRadiusFeet <= 0;
  const effectiveFeet =
    ambientLight === 'bright'
      ? ambientRadiusFeet
      : Math.max(ambientRadiusFeet, darkvisionFeet);
  const personalRadiusPx = heroInDarkness
    ? adjacentPx
    : unlimited
      ? Infinity
      : Math.max(grid.cell * 1.15, effectiveFeet * pxPerFoot);

  for (let y = 0; y < rows; y++) {
    const cy = grid.offsetY + (y + 0.5) * grid.cell;
    for (let x = 0; x < columns; x++) {
      const cx = grid.offsetX + (x + 0.5) * grid.cell;

      const cellInDarkness = darknessZones.some((z) => Math.hypot(cx - z.x, cy - z.y) <= z.r);
      if (cellInDarkness) setCell(darkness, x, y, columns, true);

      const isOwnCell = x >= origin.x && x < origin.x + size && y >= origin.y && y < origin.y + size;
      if (isOwnCell) {
        setCell(visible, x, y, columns, true);
        if (!cellInDarkness && (ambientLight === 'bright' || activeLights.some((l) => Math.hypot(cx - l.x, cy - l.y) <= l.brightR))) {
          setCell(bright, x, y, columns, true);
        }
        continue;
      }

      const distHero = Math.hypot(cx - ox, cy - oy);

      // Inside magical darkness: only 1 cell right around the hero is barely visible (never bright).
      if (cellInDarkness || heroInDarkness) {
        if (distHero <= adjacentPx && !isBlockedByWalls(ox, oy, cx, cy, solid)) {
          setCell(visible, x, y, columns, true);
        }
        continue;
      }

      // Darkness zones also block line of sight passing through them.
      if (darknessZones.some((z) => segmentIntersectsCircle(ox, oy, cx, cy, z.x, z.y, z.r))) {
        continue;
      }

      let litBright = ambientLight === 'bright';
      let litAny = unlimited || distHero <= personalRadiusPx;

      if (activeLights.length > 0) {
        for (const light of activeLights) {
          const d = Math.hypot(cx - light.x, cy - light.y);
          if (d <= light.totalR && !isBlockedByWalls(light.x, light.y, cx, cy, solid)) {
            litAny = true;
            if (d <= light.brightR) litBright = true;
          }
        }
      }

      if (!litAny) continue;
      if (!isBlockedByWalls(ox, oy, cx, cy, solid)) {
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
