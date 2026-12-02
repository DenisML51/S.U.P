import { describe, expect, it } from 'vitest';
import {
  computeVisionLayers,
  computeVisibleCells,
  decodeBitmask,
  encodeBitmask,
  heroDarkvisionFeet,
  isCellSet,
  mergeBitmasks,
  pathBlockedByWalls,
  type VisionWall,
} from '../src/rules/vision';

const GRID = { cell: 100, offsetX: 0, offsetY: 0, feetPerCell: 5 };

describe('rules/vision', () => {
  it('blocks line of sight behind walls and closed doors, but not open doors', () => {
    const wall: VisionWall = { x1: 300, y1: 0, x2: 300, y2: 1000, kind: 'wall' };
    const vis = computeVisibleCells({ x: 1, y: 2 }, 1, GRID, 6, 5, [wall], [], 'bright', 0);
    expect(isCellSet(vis, 1, 2, 6)).toBe(true);
    expect(isCellSet(vis, 2, 2, 6)).toBe(true);
    expect(isCellSet(vis, 3, 2, 6)).toBe(false);
    expect(isCellSet(vis, 4, 2, 6)).toBe(false);

    const closedDoor: VisionWall = { x1: 300, y1: 0, x2: 300, y2: 1000, kind: 'door', open: false };
    const visClosed = computeVisibleCells({ x: 1, y: 2 }, 1, GRID, 6, 5, [closedDoor], [], 'bright', 0);
    expect(isCellSet(visClosed, 3, 2, 6)).toBe(false);

    const openDoor: VisionWall = { x1: 300, y1: 0, x2: 300, y2: 1000, kind: 'door', open: true };
    const visOpen = computeVisibleCells({ x: 1, y: 2 }, 1, GRID, 6, 5, [openDoor], [], 'bright', 0);
    expect(isCellSet(visOpen, 3, 2, 6)).toBe(true);
    expect(isCellSet(visOpen, 5, 2, 6)).toBe(true);
  });

  it('respects darkvision and light sources in darkness', () => {
    // Hero at (0, 0) in dark with 0 darkvision: only own/adjacent cell visible.
    const blind = computeVisibleCells({ x: 0, y: 0 }, 1, GRID, 10, 1, [], [], 'dark', 0);
    expect(isCellSet(blind, 0, 0, 10)).toBe(true);
    expect(isCellSet(blind, 1, 0, 10)).toBe(true);
    expect(isCellSet(blind, 4, 0, 10)).toBe(false);

    // Hero with 30 ft (6 cells) darkvision sees cell (5, 0) but not (8, 0).
    const dv = computeVisibleCells({ x: 0, y: 0 }, 1, GRID, 10, 1, [], [], 'dark', 30);
    expect(isCellSet(dv, 5, 0, 10)).toBe(true);
    expect(isCellSet(dv, 8, 0, 10)).toBe(false);

    // A torch at cell (8, 0) with 10 ft bright + 5 ft dim lights up (8, 0) and (9, 0).
    const lit = computeVisibleCells({ x: 0, y: 0 }, 1, GRID, 10, 1, [], [{ x: 850, y: 50, brightFeet: 10, dimFeet: 5 }], 'dark', 0);
    expect(isCellSet(lit, 8, 0, 10)).toBe(true);
    expect(isCellSet(lit, 4, 0, 10)).toBe(false);

    // Per-mode configurable vision radius works for dark, dim and bright modes.
    const dim20 = computeVisibleCells({ x: 0, y: 0 }, 1, GRID, 10, 1, [], [], 'dim', 0, 20);
    expect(isCellSet(dim20, 4, 0, 10)).toBe(true);
    expect(isCellSet(dim20, 6, 0, 10)).toBe(false);

    const bright15 = computeVisibleCells({ x: 0, y: 0 }, 1, GRID, 10, 1, [], [], 'bright', 0, 15);
    expect(isCellSet(bright15, 3, 0, 10)).toBe(true);
    expect(isCellSet(bright15, 5, 0, 10)).toBe(false);
  });

  it('suppresses light and darkvision inside a darkness zone and leaves only 1 cell around hero', () => {
    // Darkness circle centered at (250, 50) with 15 ft (300 px) radius covers cells 0..5.
    const zone = { kind: 'darkness' as const, x: 250, y: 50, brightFeet: 15, dimFeet: 0 };
    const layers = computeVisionLayers({ x: 2, y: 0 }, 1, GRID, 8, 1, [], [zone], 'bright', 120, 0);
    expect(isCellSet(layers.darkness, 2, 0, 8)).toBe(true);
    expect(isCellSet(layers.visible, 2, 0, 8)).toBe(true);
    expect(isCellSet(layers.visible, 3, 0, 8)).toBe(true); // 1 cell adjacent
    expect(isCellSet(layers.visible, 4, 0, 8)).toBe(false); // 2 cells away: pitch black!
    expect(isCellSet(layers.bright, 2, 0, 8)).toBe(false); // never bright inside darkness
  });

  it('detects wall collisions along a movement path', () => {
    const wall: VisionWall = { x1: 200, y1: 0, x2: 200, y2: 500, kind: 'wall' };
    expect(pathBlockedByWalls([{ x: 0, y: 1 }, { x: 1, y: 1 }], 1, GRID, [wall])).toBe(false);
    expect(pathBlockedByWalls([{ x: 1, y: 1 }, { x: 2, y: 1 }], 1, GRID, [wall])).toBe(true);
    const openDoor: VisionWall = { x1: 200, y1: 0, x2: 200, y2: 500, kind: 'door', open: true };
    expect(pathBlockedByWalls([{ x: 1, y: 1 }, { x: 2, y: 1 }], 1, GRID, [openDoor])).toBe(false);
  });

  it('extracts darkvision feet from senses and traits and round-trips bitmasks', () => {
    expect(heroDarkvisionFeet({ senses: 'Тёмное зрение 60 фт', traits: [] })).toBe(60);
    expect(heroDarkvisionFeet({ senses: '', traits: [{ id: '1', name: 'Darkvision', description: 'You see in dim light up to 120 ft' } as never] })).toBe(120);
    expect(heroDarkvisionFeet({ senses: '', traits: [] })).toBe(0);

    const a = computeVisibleCells({ x: 0, y: 0 }, 1, GRID, 4, 4, [], [], 'dark', 0);
    const b = computeVisibleCells({ x: 3, y: 3 }, 1, GRID, 4, 4, [], [], 'dark', 0);
    const merged = mergeBitmasks(a, b);
    const decoded = decodeBitmask(encodeBitmask(merged), merged.length);
    expect(isCellSet(decoded, 0, 0, 4)).toBe(true);
    expect(isCellSet(decoded, 3, 3, 4)).toBe(true);
    expect(isCellSet(decoded, 0, 3, 4)).toBe(false);
  });
});
