import React, { useEffect, useState } from 'react';
import { MAP_LIMITS, mapCells } from '@itd/schema';
import { Switch } from '../../ui/forms';
import type { GridSettings } from './MapBoard';

/**
 * The grid of a map: cell size (or cells across), offset, the lines' look and the feet a cell
 * stands for. `onChange` gets the whole grid on every edit; the caller decides when to save.
 */
export function GridSettingsForm<G extends GridSettings>({
  grid,
  size,
  onChange,
  className,
}: {
  grid: G;
  size: { width: number; height: number };
  onChange: (grid: G) => void;
  className?: string;
}) {
  const { columns, rows } = mapCells(size, grid);
  const set = (patch: Partial<GridSettings>) => onChange({ ...grid, ...patch });
  return (
    <div className={`grid grid-cols-1 gap-y-2.5 text-sm ${className ?? ''}`}>
      <GridNumber label="Клетка, px" value={grid.cell} min={MAP_LIMITS.minCell} max={MAP_LIMITS.maxCell} onChange={(cell) => set({ cell })} />
      <GridNumber
        label="Клеток по ширине"
        value={columns}
        min={1}
        max={MAP_LIMITS.maxCells}
        onChange={(n) =>
          set({ cell: Math.min(MAP_LIMITS.maxCell, Math.max(MAP_LIMITS.minCell, Math.floor((size.width - grid.offsetX) / n))) })
        }
      />
      <GridNumber label="Смещение X" value={grid.offsetX} min={0} max={grid.cell - 1} onChange={(offsetX) => set({ offsetX })} />
      <GridNumber label="Смещение Y" value={grid.offsetY} min={0} max={grid.cell - 1} onChange={(offsetY) => set({ offsetY })} />
      <GridNumber label="Толщина линий" value={grid.thickness} min={1} max={8} onChange={(thickness) => set({ thickness })} />
      <GridNumber
        label="Непрозрачность, %"
        value={Math.round(grid.opacity * 100)}
        min={0}
        max={100}
        onChange={(n) => set({ opacity: n / 100 })}
      />
      <label className="flex items-center justify-between gap-3">
        <span className="text-ink-muted">Цвет линий</span>
        <input type="color" className="h-8 w-12 cursor-pointer bg-transparent" value={grid.color} onChange={(e) => set({ color: e.target.value })} />
      </label>
      <GridNumber label="Футов в клетке" value={grid.feetPerCell} min={1} max={100} onChange={(feetPerCell) => set({ feetPerCell })} />
      <Switch checked={grid.visible} onChange={(visible) => set({ visible })} label="Показывать сетку" />
      <span className="text-xs text-ink-faint">
        {columns} × {rows} клеток · картинка {size.width}×{size.height} px
      </span>
    </div>
  );
}

/** A whole number that is taken on every valid keystroke and settles back on blur if left invalid. */
const GridNumber: React.FC<{ label: string; value: number; min: number; max: number; onChange: (n: number) => void }> = ({
  label,
  value,
  min,
  max,
  onChange,
}) => {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <label className="flex items-center justify-between gap-3">
      <span className="text-ink-muted">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        className="ui-input w-20 text-right"
        value={text}
        min={min}
        max={max}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value !== '' && Number.isInteger(n) && n >= min && n <= max) onChange(n);
        }}
        onBlur={() => setText(String(value))}
      />
    </label>
  );
};

/** The size of a picture file, read in the browser before it is sent. */
export function readImageSize(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
      URL.revokeObjectURL(url);
    };
    image.onerror = () => {
      reject(new Error('Не удалось прочитать картинку'));
      URL.revokeObjectURL(url);
    };
    image.src = url;
  });
}

/** Why a picture cannot be a map, or `null` if it can. */
export const mapPictureProblem = (size: { width: number; height: number }): string | null =>
  Math.max(size.width, size.height) > MAP_LIMITS.maxSide
    ? `Картинка ${size.width}×${size.height} px больше предела ${MAP_LIMITS.maxSide} px по длинной стороне. Разделите карту на части или уменьшите её.`
    : null;
