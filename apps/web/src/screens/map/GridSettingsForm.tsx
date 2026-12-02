import React, { useEffect, useState } from 'react';
import { MAP_LIMITS, mapCells } from '@itd/schema';
import { Switch } from '../../ui/forms';
import { Button } from '../../ui/primitives';
import type { GridSettings } from './MapBoard';

const CELL_PRESETS = [50, 70, 100, 140] as const;
const THICKNESS_OPTIONS = [1, 2, 3, 4, 6] as const;
const FEET_PRESETS = [5, 10, 15, 30] as const;
const COLOR_SWATCHES = [
  { hex: '#000000', label: 'Чёрный' },
  { hex: '#ffffff', label: 'Белый' },
  { hex: '#d6b87c', label: 'Золото' },
  { hex: '#c96f3b', label: 'Медь' },
  { hex: '#5ec8ff', label: 'Лёд' },
  { hex: '#d14949', label: 'Кармин' },
] as const;

const mod = (n: number, m: number) => ((n % m) + m) % m;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/**
 * Tactile grid editor: interactive on-map alignment caliper, cell size slider with presets and
 * fine steppers, D-pad & sliders for offset, color swatches, visual line thickness buttons,
 * opacity slider and feet-per-cell pills.
 */
export function GridSettingsForm<G extends GridSettings>({
  grid,
  size,
  onChange,
  aligning,
  onToggleAlign,
  className,
}: {
  grid: G;
  size: { width: number; height: number };
  onChange: (grid: G) => void;
  aligning?: boolean;
  onToggleAlign?: () => void;
  className?: string;
}) {
  const { columns, rows } = mapCells(size, grid);
  const maxCell = Math.min(MAP_LIMITS.maxCell, size.width, size.height);
  const set = (patch: Partial<GridSettings>) => {
    const nextCell = patch.cell !== undefined ? clamp(Math.round(patch.cell), MAP_LIMITS.minCell, maxCell) : grid.cell;
    const nextOffsetX =
      patch.offsetX !== undefined ? mod(Math.round(patch.offsetX), nextCell) : Math.min(grid.offsetX, nextCell - 1);
    const nextOffsetY =
      patch.offsetY !== undefined ? mod(Math.round(patch.offsetY), nextCell) : Math.min(grid.offsetY, nextCell - 1);
    onChange({
      ...grid,
      ...patch,
      cell: nextCell,
      offsetX: nextOffsetX,
      offsetY: nextOffsetY,
    });
  };

  const setColumns = (n: number) => {
    const cols = clamp(Math.round(n), 1, MAP_LIMITS.maxCells);
    set({ cell: Math.floor((size.width - grid.offsetX) / cols) });
  };

  const setRows = (n: number) => {
    const r = clamp(Math.round(n), 1, MAP_LIMITS.maxCells);
    set({ cell: Math.floor((size.height - grid.offsetY) / r) });
  };

  const nudgeOffset = (dx: number, dy: number) => set({ offsetX: grid.offsetX + dx, offsetY: grid.offsetY + dy });

  return (
    <div className={`flex flex-col gap-4 text-sm ${className ?? ''}`}>
      <div className="flex items-center justify-between gap-2">
        <Switch checked={grid.visible} onChange={(visible) => set({ visible })} label="Показывать сетку" />
        <span className="text-[11px] tabular-nums text-ink-faint">
          {columns}×{rows}
        </span>
      </div>

      {onToggleAlign && (
        <div className="flex flex-col gap-1.5">
          <Button size="sm" variant={aligning ? 'primary' : 'secondary'} onClick={onToggleAlign}>
            {aligning ? 'Готово · завершить подгонку' : 'Подогнать сетку по карте'}
          </Button>
          <p className="text-[11px] text-ink-faint">
            {aligning
              ? 'Тяните рамку 3×3 для сдвига, уголок — для размера. Стрелки: ±1 px.'
              : 'Интерактивная рамка 3×3 прямо поверх карты — совмещает линии за пару секунд.'}
          </p>
        </div>
      )}

      {/* Cell size */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs uppercase tracking-[0.14em] text-ink-faint">Размер клетки</span>
          <div className="flex items-center gap-1">
            <StepButton label="Уменьшить клетку" onClick={() => set({ cell: grid.cell - 1 })}>
              −
            </StepButton>
            <InlineNumber
              value={grid.cell}
              min={MAP_LIMITS.minCell}
              max={maxCell}
              suffix="px"
              onChange={(cell) => set({ cell })}
            />
            <StepButton label="Увеличить клетку" onClick={() => set({ cell: grid.cell + 1 })}>
              +
            </StepButton>
          </div>
        </div>
        <input
          type="range"
          min={MAP_LIMITS.minCell}
          max={maxCell}
          step={1}
          value={Math.min(grid.cell, maxCell)}
          onChange={(e) => set({ cell: Number(e.target.value) })}
          className="ui-range w-full"
          aria-label="Размер клетки в пикселях"
        />
        <div className="flex flex-wrap items-center gap-1">
          {CELL_PRESETS.filter((p) => p <= maxCell).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => set({ cell: preset })}
              className={`rounded border px-2 py-0.5 text-xs tabular-nums transition ${
                grid.cell === preset
                  ? 'border-frame-bright bg-frame/25 text-ink'
                  : 'border-line/60 bg-inset/50 text-ink-muted hover:border-frame/60 hover:text-ink'
              }`}
            >
              {preset} px
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 pt-0.5">
          <div className="flex items-center justify-between rounded border border-line/50 bg-inset/40 px-2 py-1">
            <span className="text-[11px] text-ink-faint">Ширина</span>
            <InlineNumber value={columns} min={1} max={MAP_LIMITS.maxCells} onChange={setColumns} />
          </div>
          <div className="flex items-center justify-between rounded border border-line/50 bg-inset/40 px-2 py-1">
            <span className="text-[11px] text-ink-faint">Высота</span>
            <InlineNumber value={rows} min={1} max={MAP_LIMITS.maxCells} onChange={setRows} />
          </div>
        </div>
      </div>

      {/* Offset X / Y with tactile D-pad + sliders */}
      <div className="flex flex-col gap-2 border-t border-line/50 pt-3">
        <div className="flex items-center justify-between">
          <span className="text-xs uppercase tracking-[0.14em] text-ink-faint">Сдвиг сетки</span>
          <span className="text-[11px] tabular-nums text-ink-muted">
            X {grid.offsetX} · Y {grid.offsetY} px
          </span>
        </div>
        <div className="flex items-center gap-3">
          <div className="ui-grid-dpad" role="group" aria-label="Сдвинуть сетку на 1 пиксель">
            <span />
            <StepButton label="Сдвинуть вверх" onClick={() => nudgeOffset(0, -1)}>
              ↑
            </StepButton>
            <span />
            <StepButton label="Сдвинуть влево" onClick={() => nudgeOffset(-1, 0)}>
              ←
            </StepButton>
            <StepButton
              label="Сбросить сдвиг"
              onClick={() => set({ offsetX: 0, offsetY: 0 })}
              disabled={grid.offsetX === 0 && grid.offsetY === 0}
            >
              ·
            </StepButton>
            <StepButton label="Сдвинуть вправо" onClick={() => nudgeOffset(1, 0)}>
              →
            </StepButton>
            <span />
            <StepButton label="Сдвинуть вниз" onClick={() => nudgeOffset(0, 1)}>
              ↓
            </StepButton>
            <span />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <label className="flex flex-col gap-0.5 text-[11px] text-ink-faint">
              <span className="flex justify-between">
                <span>По X</span>
                <span className="tabular-nums text-ink-muted">{grid.offsetX} px</span>
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(0, grid.cell - 1)}
                step={1}
                value={grid.offsetX}
                onChange={(e) => set({ offsetX: Number(e.target.value) })}
                className="ui-range w-full"
              />
            </label>
            <label className="flex flex-col gap-0.5 text-[11px] text-ink-faint">
              <span className="flex justify-between">
                <span>По Y</span>
                <span className="tabular-nums text-ink-muted">{grid.offsetY} px</span>
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(0, grid.cell - 1)}
                step={1}
                value={grid.offsetY}
                onChange={(e) => set({ offsetY: Number(e.target.value) })}
                className="ui-range w-full"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Line appearance: swatches, visual thickness, opacity slider */}
      <div className="flex flex-col gap-2.5 border-t border-line/50 pt-3">
        <span className="text-xs uppercase tracking-[0.14em] text-ink-faint">Линии</span>
        <div className="flex items-center gap-1.5">
          {COLOR_SWATCHES.map((swatch) => {
            const active = grid.color.toLowerCase() === swatch.hex;
            return (
              <button
                key={swatch.hex}
                type="button"
                title={swatch.label}
                aria-label={swatch.label}
                onClick={() => set({ color: swatch.hex })}
                className={`h-6 w-6 rounded-full border transition ${
                  active ? 'scale-110 border-frame-bright ring-2 ring-frame-bright/40' : 'border-line/80 hover:scale-105'
                }`}
                style={{ backgroundColor: swatch.hex }}
              />
            );
          })}
          <label
            className="ml-auto flex cursor-pointer items-center gap-1.5 rounded border border-line/60 bg-inset/50 px-2 py-0.5 text-xs text-ink-muted hover:border-frame/70"
            title="Свой цвет линий"
          >
            <span className="h-3.5 w-3.5 rounded-full border border-line/80" style={{ backgroundColor: grid.color }} />
            <span className="tabular-nums">{grid.color.toUpperCase()}</span>
            <input
              type="color"
              className="sr-only"
              value={grid.color}
              onChange={(e) => set({ color: e.target.value })}
            />
          </label>
        </div>

        <div className="flex items-center gap-1">
          {THICKNESS_OPTIONS.map((w) => (
            <button
              key={w}
              type="button"
              title={`Толщина ${w} px`}
              aria-label={`Толщина ${w} px`}
              onClick={() => set({ thickness: w })}
              className={`flex h-7 flex-1 items-center justify-center rounded border transition ${
                grid.thickness === w
                  ? 'border-frame-bright bg-frame/25 text-ink'
                  : 'border-line/60 bg-inset/50 text-ink-muted hover:border-frame/60'
              }`}
            >
              <span className="w-5 rounded-full bg-current" style={{ height: Math.min(w, 5) }} />
            </button>
          ))}
        </div>

        <label className="flex flex-col gap-1 text-[11px] text-ink-faint">
          <span className="flex justify-between">
            <span>Непрозрачность</span>
            <span className="tabular-nums text-ink-muted">{Math.round(grid.opacity * 100)}%</span>
          </span>
          <input
            type="range"
            min={5}
            max={100}
            step={5}
            value={Math.round(grid.opacity * 100)}
            onChange={(e) => set({ opacity: Number(e.target.value) / 100 })}
            className="ui-range w-full"
          />
        </label>
      </div>

      {/* Distance scale */}
      <div className="flex flex-col gap-2 border-t border-line/50 pt-3">
        <div className="flex items-center justify-between">
          <span className="text-xs uppercase tracking-[0.14em] text-ink-faint">Масштаб клетки</span>
          <InlineNumber
            value={grid.feetPerCell}
            min={1}
            max={100}
            suffix="фт"
            onChange={(feetPerCell) => set({ feetPerCell })}
          />
        </div>
        <div className="flex gap-1">
          {FEET_PRESETS.map((ft) => (
            <button
              key={ft}
              type="button"
              onClick={() => set({ feetPerCell: ft })}
              className={`flex-1 rounded border py-1 text-xs tabular-nums transition ${
                grid.feetPerCell === ft
                  ? 'border-frame-bright bg-frame/25 text-ink'
                  : 'border-line/60 bg-inset/50 text-ink-muted hover:border-frame/60 hover:text-ink'
              }`}
            >
              {ft} фт
            </button>
          ))}
        </div>
      </div>

      {/* Combat speed tracking toggle */}
      <div className="flex flex-col gap-1 border-t border-line/50 pt-3">
        <Switch
          checked={grid.trackSpeed !== false}
          onChange={(trackSpeed) => set({ trackSpeed })}
          label="Учитывать скорость в бою"
        />
        <p className="text-[11px] text-ink-faint">
          Если выключить, игроки ходят по этой карте без ограничения скорости и подсчёта шагов даже в бою.
        </p>
      </div>

      <span className="text-[11px] text-ink-faint">
        Картинка {size.width}×{size.height} px · {columns} × {rows} клеток
      </span>
    </div>
  );
}

const StepButton: React.FC<{
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}> = ({ label, onClick, disabled, children }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    disabled={disabled}
    onClick={onClick}
    className="grid h-6 w-6 place-items-center rounded border border-line/60 bg-inset/60 text-xs text-ink transition hover:border-frame-bright disabled:opacity-35"
  >
    {children}
  </button>
);

/** Compact inline number pill that still lets you type an exact number if you want. */
const InlineNumber: React.FC<{
  value: number;
  min: number;
  max: number;
  suffix?: string;
  onChange: (n: number) => void;
}> = ({ value, min, max, suffix, onChange }) => {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <span className="inline-flex items-center gap-1">
      <input
        type="number"
        inputMode="numeric"
        className="w-12 rounded border border-line/60 bg-inset/60 px-1.5 py-0.5 text-right text-xs tabular-nums text-ink focus:border-frame-bright focus:outline-none"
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
      {suffix && <span className="text-[11px] text-ink-faint">{suffix}</span>}
    </span>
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
