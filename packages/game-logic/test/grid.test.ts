import { describe, expect, it } from 'vitest';
import {
  canStand,
  cellDistance,
  cellSteps,
  cellsForSpeed,
  footprintCells,
  footprintInside,
  footprintsOverlap,
  pathFeet,
  straightPath,
} from '../src';

describe('grid distance (PHB 2024: every diagonal is 5 ft)', () => {
  it('counts the larger offset', () => {
    expect(cellSteps({ x: 0, y: 0 }, { x: 3, y: 0 })).toBe(3);
    expect(cellSteps({ x: 0, y: 0 }, { x: 3, y: 3 })).toBe(3);
    expect(cellSteps({ x: 2, y: 5 }, { x: 0, y: 1 })).toBe(4);
  });

  it('turns steps into feet with the map scale', () => {
    expect(cellDistance({ x: 0, y: 0 }, { x: 4, y: 2 })).toBe(20);
    expect(cellDistance({ x: 0, y: 0 }, { x: 4, y: 2 }, 10)).toBe(40);
  });

  it('sums a path step by step', () => {
    expect(pathFeet([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }])).toBe(15);
    expect(pathFeet([{ x: 0, y: 0 }])).toBe(0);
  });

  it('walks a straight path diagonal first', () => {
    expect(straightPath({ x: 0, y: 0 }, { x: 3, y: 1 })).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 3, y: 1 },
    ]);
    expect(straightPath({ x: 2, y: 2 }, { x: 2, y: 2 })).toEqual([{ x: 2, y: 2 }]);
  });

  it('turns a speed into whole cells', () => {
    expect(cellsForSpeed(30)).toBe(6);
    expect(cellsForSpeed(25, 10)).toBe(2);
    expect(cellsForSpeed(-5)).toBe(0);
  });
});

describe('token footprints', () => {
  it('lists the cells a large token covers', () => {
    expect(footprintCells({ x: 1, y: 1, size: 2 })).toEqual([
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 1, y: 2 },
      { x: 2, y: 2 },
    ]);
  });

  it('finds overlaps of squares of any size', () => {
    expect(footprintsOverlap({ x: 0, y: 0, size: 2 }, { x: 1, y: 1, size: 1 })).toBe(true);
    expect(footprintsOverlap({ x: 0, y: 0, size: 2 }, { x: 2, y: 0, size: 1 })).toBe(false);
    expect(footprintsOverlap({ x: 3, y: 3, size: 1 }, { x: 0, y: 0, size: 4 })).toBe(true);
  });

  it('keeps a token on the map and off other tokens', () => {
    expect(footprintInside({ x: 8, y: 0, size: 2 }, 10, 10)).toBe(true);
    expect(footprintInside({ x: 9, y: 0, size: 2 }, 10, 10)).toBe(false);
    const others = [{ x: 4, y: 4, size: 1 }];
    expect(canStand({ x: 3, y: 3, size: 2 }, others, 10, 10)).toBe(false);
    expect(canStand({ x: 5, y: 4, size: 1 }, others, 10, 10)).toBe(true);
    expect(canStand({ x: -1, y: 0, size: 1 }, others, 10, 10)).toBe(false);
  });
});
