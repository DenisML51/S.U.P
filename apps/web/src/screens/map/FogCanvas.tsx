import React, { useEffect, useRef } from 'react';
import { bitmaskSize, decodeBitmask, isCellSet } from '@itd/game-logic';
import type { MapFogConfig, MapVisionDto } from '@itd/schema';
import type { GridSettings } from './MapBoard';

/**
 * Player-side fog-of-war overlay drawn on a 1-px-per-cell canvas stretched over the map grid:
 * - Brightly lit visible cells: crystal clear (0 alpha)
 * - Dimly lit visible cells: moody twilight haze (сумерки) or deep dusk (темнота / тёмное зрение)
 * - Magical darkness zone: pitch black (ignores explored memory), barely visible only 1 cell around hero
 * - Explored memory: dark shroud
 * - Unexplored: pitch black
 */
export const FogCanvas: React.FC<{
  width: number;
  height: number;
  grid: GridSettings;
  vision: MapVisionDto;
  ambientLight: MapFogConfig['ambientLight'];
}> = ({ width, height, grid, vision, ambientLight }) => {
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
    const brt = vision.bright ? decodeBitmask(vision.bright, len) : null;
    const drk = vision.darkness ? decodeBitmask(vision.darkness, len) : null;
    const img = ctx.createImageData(columns, rows);
    const data = img.data;

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < columns; x++) {
        const off = (y * columns + x) * 4;
        const inDarkness = drk ? isCellSet(drk, x, y, columns) : false;
        const isVis = isCellSet(vis, x, y, columns);

        if (inDarkness) {
          // Magical darkness ignores explored memory: pitch black everywhere except barely 1 cell around hero.
          data[off] = 2;
          data[off + 1] = 3;
          data[off + 2] = 6;
          data[off + 3] = isVis ? 195 : 254;
        } else if (isVis) {
          const isBright = brt ? isCellSet(brt, x, y, columns) : ambientLight === 'bright';
          if (isBright) {
            data[off] = 0;
            data[off + 1] = 0;
            data[off + 2] = 0;
            data[off + 3] = 0;
          } else if (ambientLight === 'dark') {
            // Darkness mode without bright light: very dark, barely visible.
            data[off] = 4;
            data[off + 1] = 5;
            data[off + 2] = 10;
            data[off + 3] = 158;
          } else {
            // Twilight / dim light: noticeably dimmed.
            data[off] = 6;
            data[off + 1] = 8;
            data[off + 2] = 14;
            data[off + 3] = 98;
          }
        } else if (isCellSet(exp, x, y, columns)) {
          // Explored memory outside current sight: darker when ambient is dark.
          data[off] = 4;
          data[off + 1] = 6;
          data[off + 2] = 11;
          data[off + 3] = ambientLight === 'dark' ? 226 : 184;
        } else {
          data[off] = 3;
          data[off + 1] = 4;
          data[off + 2] = 8;
          data[off + 3] = 252;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [vision, ambientLight]);

  const gridW = vision.columns * grid.cell;
  const gridH = vision.rows * grid.cell;

  return (
    <div className="pointer-events-none absolute inset-0 z-[2]" aria-hidden>
      {/* Cover sub-cell outer margins outside the grid with opaque fog. */}
      {grid.offsetY > 0 && (
        <div className="absolute left-0 right-0 top-0 bg-[#030408]/[0.99]" style={{ height: grid.offsetY }} />
      )}
      {grid.offsetX > 0 && (
        <div className="absolute bottom-0 left-0 top-0 bg-[#030408]/[0.99]" style={{ width: grid.offsetX }} />
      )}
      {grid.offsetX + gridW < width && (
        <div
          className="absolute bottom-0 right-0 top-0 bg-[#030408]/[0.99]"
          style={{ left: grid.offsetX + gridW }}
        />
      )}
      {grid.offsetY + gridH < height && (
        <div
          className="absolute bottom-0 left-0 right-0 bg-[#030408]/[0.99]"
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
