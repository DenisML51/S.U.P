import React, { useEffect, useRef } from 'react';
import { bitmaskSize, decodeBitmask, isCellSet } from '@itd/game-logic';
import type { MapVisionDto } from '@itd/schema';
import type { GridSettings } from './MapBoard';

/**
 * Player-side fog-of-war overlay drawn on a tiny 1-px-per-cell canvas stretched over the map grid.
 * Unexplored cells are opaque dark shroud, previously explored cells are dim memory, and currently
 * visible cells are completely clear.
 */
export const FogCanvas: React.FC<{
  width: number;
  height: number;
  grid: GridSettings;
  vision: MapVisionDto;
}> = ({ width, height, grid, vision }) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const { columns, rows } = vision;
    canvas.width = columns;
    canvas.height = rows;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const len = bitmaskSize(columns, rows);
    const vis = decodeBitmask(vision.visible, len);
    const exp = decodeBitmask(vision.explored, len);
    const img = ctx.createImageData(columns, rows);
    const data = img.data;

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < columns; x++) {
        const off = (y * columns + x) * 4;
        if (isCellSet(vis, x, y, columns)) {
          data[off] = 0;
          data[off + 1] = 0;
          data[off + 2] = 0;
          data[off + 3] = 0;
        } else if (isCellSet(exp, x, y, columns)) {
          data[off] = 6;
          data[off + 1] = 8;
          data[off + 2] = 13;
          data[off + 3] = 160;
        } else {
          data[off] = 6;
          data[off + 1] = 8;
          data[off + 2] = 13;
          data[off + 3] = 248;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [vision]);

  const gridW = vision.columns * grid.cell;
  const gridH = vision.rows * grid.cell;

  return (
    <div className="pointer-events-none absolute inset-0 z-[3]" aria-hidden>
      {/* Cover sub-cell outer margins outside the grid with opaque fog. */}
      {grid.offsetY > 0 && (
        <div className="absolute left-0 right-0 top-0 bg-[#06080d]/[0.97]" style={{ height: grid.offsetY }} />
      )}
      {grid.offsetX > 0 && (
        <div className="absolute bottom-0 left-0 top-0 bg-[#06080d]/[0.97]" style={{ width: grid.offsetX }} />
      )}
      {grid.offsetX + gridW < width && (
        <div
          className="absolute bottom-0 right-0 top-0 bg-[#06080d]/[0.97]"
          style={{ left: grid.offsetX + gridW }}
        />
      )}
      {grid.offsetY + gridH < height && (
        <div
          className="absolute bottom-0 left-0 right-0 bg-[#06080d]/[0.97]"
          style={{ top: grid.offsetY + gridH }}
        />
      )}
      <canvas
        ref={ref}
        style={{
          position: 'absolute',
          left: grid.offsetX,
          top: grid.offsetY,
          width: gridW,
          height: gridH,
          imageRendering: 'auto',
        }}
      />
    </div>
  );
};
