import React, { useEffect, useRef, useState } from 'react';
import type { MapFogConfig, PartyMapDto, Setting } from '@itd/schema';
import { ConfirmDialog } from '../../ui/Dialog';
import { NumberField, Segmented, Switch } from '../../ui/forms';
import { IconTrash } from '../../ui/icons';
import { Button, Field, IconButton, Input, SectionTitle } from '../../ui/primitives';
import type { BoardFogTool } from './MapBoard';

const WALL_SWATCHES = ['#d4a94e', '#c8503f', '#4fa3c7', '#7fb069', '#8a7be0', '#e6dcc4'];
const LIGHT_SWATCHES = ['#f5d08a', '#e07b39', '#4fa3c7', '#8a7be0', '#7fb069'];

export interface LightDraft {
  brightFeet: number;
  dimFeet: number;
  color: string;
}

/**
 * Master's Fog of War tab: toggle fog, pick ambient light, customize wall & door boundary colors
 * (walls and boundaries are shown ONLY to the master), draw walls/doors, place light sources,
 * paint explored fog manually or reset explored memory.
 */
export const MapFogPanel: React.FC<{
  openMap: PartyMapDto;
  setting: Setting;
  activeTool: BoardFogTool | null;
  snap: boolean;
  brushSize: number;
  lightDraft: LightDraft;
  onSelectTool: (tool: BoardFogTool | null) => void;
  onSnapChange: (snap: boolean) => void;
  onBrushSizeChange: (size: number) => void;
  onLightDraftChange: (patch: Partial<LightDraft>) => void;
  onFogChange: (patch: Partial<MapFogConfig>) => void;
  onToggleDoor: (wallId: string) => void;
  onHoverWall?: (wallId: string | null) => void;
  onRemoveWall: (wallId: string) => void;
  onRemoveLight?: (lightId: string) => void;
  onClearWalls: () => void;
  onClearLights: () => void;
  onResetFog: () => void;
}> = ({
  openMap,
  setting,
  activeTool,
  snap,
  brushSize,
  lightDraft,
  onSelectTool,
  onSnapChange,
  onBrushSizeChange,
  onLightDraftChange,
  onFogChange,
  onToggleDoor,
  onHoverWall,
  onRemoveWall,
  onRemoveLight,
  onClearWalls,
  onClearLights,
  onResetFog,
}) => {
  const [confirmAction, setConfirmAction] = useState<'reset-fog' | 'clear-walls' | 'clear-lights' | null>(null);
  const { fog, walls, lights } = openMap;
  const [localWallColor, setLocalWallColor] = useState(fog.wallColor);
  const [localDoorColor, setLocalDoorColor] = useState(fog.doorColor);
  const colorTimer = useRef<number | undefined>(undefined);

  useEffect(() => setLocalWallColor(fog.wallColor), [fog.wallColor]);
  useEffect(() => setLocalDoorColor(fog.doorColor), [fog.doorColor]);
  useEffect(() => () => window.clearTimeout(colorTimer.current), []);

  const scheduleFogColor = (patch: Partial<MapFogConfig>) => {
    window.clearTimeout(colorTimer.current);
    colorTimer.current = window.setTimeout(() => onFogChange(patch), 150);
  };
  const doors = walls.filter((w) => w.kind === 'door');
  const solidWalls = walls.length - doors.length;

  const toggleTool = (kind: BoardFogTool['kind']) => {
    if (activeTool?.kind === kind) {
      onSelectTool(null);
    } else {
      onSelectTool({ kind, snap, brushSize });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-ink-faint">
        Стены, двери и источники света видны только мастеру. Игроки видят лишь открытый туман и существ в прямой видимости.
      </p>

      <Switch
        checked={fog.enabled}
        onChange={(enabled) => onFogChange({ enabled })}
        label="Включить туман войны"
      />

      <div className="flex flex-col gap-2">
        <span className="ui-label">Освещение карты</span>
        <Segmented<MapFogConfig['ambientLight']>
          label="Освещение карты"
          value={fog.ambientLight}
          onChange={(ambientLight) => onFogChange({ ambientLight })}
          options={[
            { value: 'dark', label: 'Темнота' },
            { value: 'dim', label: 'Сумерки' },
            { value: 'bright', label: 'Светло' },
          ]}
        />
        {fog.ambientLight === 'dark' && (
          <Field
            label="Видимость в темноте, фт"
            hint="Базовая дальность обзора героя (тёмное зрение из листа может видеть дальше)"
          >
            {(props) => (
              <NumberField
                id={props.id}
                value={fog.darkRadiusFeet ?? 10}
                min={0}
                max={500}
                step={5}
                onChange={(darkRadiusFeet) => onFogChange({ darkRadiusFeet })}
              />
            )}
          </Field>
        )}
        {fog.ambientLight === 'dim' && (
          <Field
            label="Видимость в сумерках, фт"
            hint="0 — без ограничения дальности (только до стен)"
          >
            {(props) => (
              <NumberField
                id={props.id}
                value={fog.dimRadiusFeet ?? 60}
                min={0}
                max={500}
                step={5}
                onChange={(dimRadiusFeet) => onFogChange({ dimRadiusFeet })}
              />
            )}
          </Field>
        )}
        {fog.ambientLight === 'bright' && (
          <Field
            label="Видимость при свете, фт"
            hint="0 — без ограничения дальности (только до стен)"
          >
            {(props) => (
              <NumberField
                id={props.id}
                value={fog.brightRadiusFeet ?? 0}
                min={0}
                max={500}
                step={5}
                onChange={(brightRadiusFeet) => onFogChange({ brightRadiusFeet })}
              />
            )}
          </Field>
        )}
      </div>

      {/* Master wall & door boundary colors */}
      <section className="flex flex-col gap-2.5 rounded border border-line/70 bg-inset/50 p-3">
        <SectionTitle>Цвета стен и границ</SectionTitle>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span>Стены</span>
            <input
              type="color"
              value={localWallColor}
              onChange={(e) => {
                setLocalWallColor(e.target.value);
                scheduleFogColor({ wallColor: e.target.value });
              }}
              className="h-6 w-8 cursor-pointer rounded border border-line bg-transparent"
              aria-label="Цвет стен"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {WALL_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => onFogChange({ wallColor: hex })}
                className={`h-5 w-5 rounded-full border-2 transition ${
                  fog.wallColor.toLowerCase() === hex ? 'scale-110 border-ink' : 'border-transparent'
                }`}
                style={{ backgroundColor: hex }}
                aria-label={hex}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span>Двери и проходы</span>
            <input
              type="color"
              value={localDoorColor}
              onChange={(e) => {
                setLocalDoorColor(e.target.value);
                scheduleFogColor({ doorColor: e.target.value });
              }}
              className="h-6 w-8 cursor-pointer rounded border border-line bg-transparent"
              aria-label="Цвет дверей"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {WALL_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => onFogChange({ doorColor: hex })}
                className={`h-5 w-5 rounded-full border-2 transition ${
                  fog.doorColor.toLowerCase() === hex ? 'scale-110 border-ink' : 'border-transparent'
                }`}
                style={{ backgroundColor: hex }}
                aria-label={hex}
              />
            ))}
          </div>
        </div>
      </section>

      {/* Drawing & brush tools */}
      <section className="flex flex-col gap-2.5">
        <SectionTitle>Инструменты</SectionTitle>
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            size="sm"
            variant={activeTool?.kind === 'wall' ? 'primary' : 'ghost'}
            onClick={() => toggleTool('wall')}
          >
            Стена
          </Button>
          <Button
            size="sm"
            variant={activeTool?.kind === 'door' ? 'primary' : 'ghost'}
            onClick={() => toggleTool('door')}
          >
            Дверь
          </Button>
          <Button
            size="sm"
            variant={activeTool?.kind === 'light' ? 'primary' : 'ghost'}
            onClick={() => toggleTool('light')}
          >
            Свет
          </Button>
          <Button
            size="sm"
            variant={activeTool?.kind === 'darkness' ? 'primary' : 'ghost'}
            onClick={() => toggleTool('darkness')}
          >
            Область тьмы
          </Button>
          <Button
            size="sm"
            variant={activeTool?.kind === 'brush-reveal' ? 'primary' : 'ghost'}
            onClick={() => toggleTool('brush-reveal')}
          >
            Открыть кистью
          </Button>
          <Button
            size="sm"
            variant={activeTool?.kind === 'brush-hide' ? 'primary' : 'ghost'}
            onClick={() => toggleTool('brush-hide')}
          >
            Скрыть кистью
          </Button>
        </div>

        {activeTool?.kind === 'darkness' && (
          <p className="text-xs text-ink-faint">
            Потяните от центра на карте, чтобы задать круг полной тьмы. Внутри него исследование не учитывается и видно лишь на 1 клетку вокруг героя.
          </p>
        )}

        {(activeTool?.kind === 'wall' || activeTool?.kind === 'door') && (
          <Switch
            checked={snap}
            onChange={(next) => {
              onSnapChange(next);
              onSelectTool({ ...activeTool, snap: next });
            }}
            label="Прилипание к сетке"
          />
        )}

        {activeTool?.kind === 'light' && (
          <div className="flex flex-col gap-2 rounded border border-line/70 bg-inset/50 p-2.5">
            <div className="grid grid-cols-2 gap-1.5">
              <Field label="Яркий, фт">
                {(props) => (
                  <Input
                    {...props}
                    type="number"
                    min={0}
                    max={300}
                    step={5}
                    value={lightDraft.brightFeet}
                    onChange={(e) => onLightDraftChange({ brightFeet: Math.max(0, Number(e.target.value) || 0) })}
                  />
                )}
              </Field>
              <Field label="Тусклый, фт">
                {(props) => (
                  <Input
                    {...props}
                    type="number"
                    min={0}
                    max={300}
                    step={5}
                    value={lightDraft.dimFeet}
                    onChange={(e) => onLightDraftChange({ dimFeet: Math.max(0, Number(e.target.value) || 0) })}
                  />
                )}
              </Field>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {LIGHT_SWATCHES.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => onLightDraftChange({ color: hex })}
                  className={`h-5 w-5 rounded-full border-2 transition ${
                    lightDraft.color.toLowerCase() === hex ? 'scale-110 border-ink' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: hex }}
                  aria-label={hex}
                />
              ))}
            </div>
          </div>
        )}

        {(activeTool?.kind === 'brush-reveal' || activeTool?.kind === 'brush-hide') && (
          <Segmented<'1' | '2' | '3'>
            label="Размер кисти"
            value={String(brushSize) as '1' | '2' | '3'}
            onChange={(v) => {
              const n = Number(v);
              onBrushSizeChange(n);
              onSelectTool({ ...activeTool, brushSize: n });
            }}
            options={[
              { value: '1', label: '1×1' },
              { value: '2', label: '3×3' },
              { value: '3', label: '5×5' },
            ]}
          />
        )}
      </section>

      {/* Summary & quick actions */}
      <section className="flex flex-col gap-2">
        <SectionTitle>На карте</SectionTitle>
        <div className="text-xs text-ink-faint">
          Стен: {solidWalls} · Дверей: {doors.length} · Света: {lights.length}
        </div>
        {doors.length > 0 && (
          <ul className="flex flex-col gap-1">
            {doors.map((door, idx) => (
              <li
                key={door.id}
                onMouseEnter={() => onHoverWall?.(door.id)}
                onMouseLeave={() => onHoverWall?.(null)}
                className="flex items-center justify-between gap-2 rounded border border-line/60 bg-inset/50 px-2.5 py-1 text-xs hover:border-frame-bright/70"
              >
                <span className="text-ink">
                  Дверь {idx + 1} · {door.open ? 'открыта' : 'закрыта'}
                </span>
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="ghost" onClick={() => onToggleDoor(door.id)}>
                    {door.open ? 'Закрыть' : 'Открыть'}
                  </Button>
                  <IconButton
                    size={24}
                    label="Удалить дверь"
                    className="text-ink-faint hover:text-danger"
                    onClick={() => onRemoveWall(door.id)}
                  >
                    <IconTrash width={13} height={13} />
                  </IconButton>
                </div>
              </li>
            ))}
          </ul>
        )}
        {lights.length > 0 && onRemoveLight && (
          <ul className="flex flex-col gap-1">
            {lights.map((light, idx) => (
              <li
                key={light.id}
                className="flex items-center justify-between gap-2 rounded border border-line/60 bg-inset/50 px-2.5 py-1 text-xs"
              >
                <span className="flex min-w-0 items-center gap-1.5 text-ink">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full border border-line/80"
                    style={{ backgroundColor: light.kind === 'darkness' ? '#8a7be0' : light.color }}
                  />
                  <span className="truncate">
                    {light.kind === 'darkness'
                      ? `Тьма ${idx + 1} (${light.brightFeet} фт)`
                      : `${light.tokenId ? 'На фишке' : `Свет ${idx + 1}`} (${light.brightFeet}/${light.dimFeet} фт)`}
                  </span>
                </span>
                <IconButton
                  size={24}
                  label="Удалить источник"
                  className="shrink-0 text-ink-faint hover:text-danger"
                  onClick={() => onRemoveLight(light.id)}
                >
                  <IconTrash width={13} height={13} />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-1.5 pt-1">
          <Button size="sm" variant="ghost" onClick={() => setConfirmAction('reset-fog')}>
            Сбросить исследованное
          </Button>
          {walls.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setConfirmAction('clear-walls')}>
              Очистить стены
            </Button>
          )}
          {lights.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setConfirmAction('clear-lights')}>
              Убрать свет
            </Button>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={confirmAction !== null}
        title={
          confirmAction === 'reset-fog'
            ? 'Сбросить исследованный туман?'
            : confirmAction === 'clear-walls'
              ? 'Очистить все стены и двери?'
              : 'Убрать все источники света?'
        }
        message={
          confirmAction === 'reset-fog'
            ? 'Вся память исследованных областей на этой карте будет стёрта — игроки начнут с чистого тумана.'
            : confirmAction === 'clear-walls'
              ? `С карты будут удалены все стены (${solidWalls}) и двери (${doors.length}).`
              : `С карты будут удалены все источники света и области тьмы (${lights.length}).`
        }
        confirmLabel="Подтвердить"
        danger
        setting={setting}
        onConfirm={() => {
          const action = confirmAction;
          setConfirmAction(null);
          if (action === 'reset-fog') onResetFog();
          else if (action === 'clear-walls') onClearWalls();
          else if (action === 'clear-lights') onClearLights();
        }}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
};
