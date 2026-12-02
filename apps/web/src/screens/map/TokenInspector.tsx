import React, { useEffect, useRef, useState } from 'react';
import { CONDITIONS } from '@itd/game-logic';
import { MAP_LIMITS, npcMinHP, type MapLight, type MapTokenDto, type PartyDto, type TokenCrop } from '@itd/schema';
import { api } from '../../data/api/client';
import { reportMapError, useMapStore } from '../../store/useMapStore';
import { usePartyStore } from '../../store/usePartyStore';
import { GameIcon, type GameIconId } from '../../ui/GameIcon';
import { IconTrash } from '../../ui/icons';
import { Segmented, Switch } from '../../ui/forms';
import { Button, Field, IconButton, Input, Meter, SectionTitle } from '../../ui/primitives';

const PROP_ICONS: { id: GameIconId; label: string }[] = [
  { id: 'open-treasure-chest', label: 'Сундук' },
  { id: 'campfire', label: 'Костёр' },
  { id: 'lantern', label: 'Фонарь' },
  { id: 'torch', label: 'Факел' },
  { id: 'key', label: 'Ключ' },
  { id: 'crown', label: 'Алтарь' },
  { id: 'death-skull', label: 'Череп' },
  { id: 'compass', label: 'Метка' },
];

const DEFAULT_CROP: TokenCrop = { x: 0, y: 0, zoom: 1 };

/** Compact HP meter + damage/heal controls used in both `TokenInspector` and `MapCombatSidebar`. */
export const QuickHpControl: React.FC<{
  currentHP: number;
  maxHP: number;
  tempHP?: number;
  armorClass?: number;
  onDelta: (delta: number) => void;
}> = ({ currentHP, maxHP, tempHP = 0, armorClass, onDelta }) => {
  const [raw, setRaw] = useState('');

  const apply = (sign: -1 | 1) => {
    const cleaned = raw.trim().replace(/^[+-]/, '');
    const n = Number(cleaned);
    if (!Number.isFinite(n) || n <= 0) return;
    onDelta(sign * Math.round(n));
    setRaw('');
  };

  return (
    <div className="flex flex-col gap-2 rounded border border-line/60 bg-bg/50 p-2.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium tabular-nums text-ink">
          ХП: {currentHP}/{maxHP}
          {tempHP > 0 && <span className="ml-1 text-accent">+{tempHP}</span>}
        </span>
        {armorClass !== undefined && <span className="tabular-nums text-ink-faint">КД {armorClass}</span>}
      </div>
      <Meter value={Math.max(0, currentHP)} max={Math.max(1, maxHP)} extra={tempHP} tone="hp" height={6} label="Хиты" />
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = raw.trim();
          if (!trimmed) return;
          apply(trimmed.startsWith('+') ? 1 : -1);
        }}
      >
        <Input
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          placeholder="Урон"
          inputMode="numeric"
          className="min-w-0 flex-1 py-1 text-xs"
          aria-label="Изменить хиты"
        />
        <Button size="sm" variant="danger" onClick={() => apply(-1)} title="Нанести урон">
          −
        </Button>
        <Button size="sm" variant="secondary" onClick={() => apply(1)} title="Вылечить">
          +
        </Button>
      </form>
      <div className="flex flex-wrap gap-1">
        {[-1, -5, -10, 5].map((d) => (
          <Button
            key={d}
            size="sm"
            variant="ghost"
            className="px-2 py-0.5 text-[11px] tabular-nums"
            onClick={() => onDelta(d)}
          >
            {d > 0 ? `+${d}` : d}
          </Button>
        ))}
      </div>
    </div>
  );
};

/**
 * Inspector for a selected token in the master's map editor: quick HP damage/heal for heroes &
 * NPCs, size (1×1..4×4), master-only hidden flag, prop label/icon, custom image + circular framing
 * (offset & zoom), and removal.
 */
export const TokenInspector: React.FC<{
  party: PartyDto;
  token: MapTokenDto;
  attachedLight?: MapLight | null;
  onSetAttachedLight?: (light: { brightFeet: number; dimFeet: number; color: string } | null) => void;
  onRemoved: () => void;
}> = ({ party, token, attachedLight = null, onSetAttachedLight, onRemoved }) => {
  const updateToken = useMapStore((s) => s.updateToken);
  const removeToken = useMapStore((s) => s.removeToken);
  const updateNpc = usePartyStore((s) => s.updateNpc);
  const adjustHeroHp = usePartyStore((s) => s.adjustHeroHp);
  const [label, setLabel] = useState(token.label);
  const [crop, setCrop] = useState<TokenCrop>(token.crop ?? DEFAULT_CROP);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => setLabel(token.label), [token.id, token.label]);
  useEffect(() => setCrop(token.crop ?? DEFAULT_CROP), [token.id, token.crop]);

  const hero = token.kind === 'hero' ? party.heroes.find((h) => h.id === token.heroId) : undefined;
  const npc = token.kind === 'npc' ? (party.npcs ?? []).find((n) => n.id === token.npcId) : undefined;
  const title = hero?.name ?? npc?.name ?? (token.label || 'Предмет');

  const kindLabel = token.kind === 'hero' ? 'Герой' : token.kind === 'npc' ? 'НПС' : 'Предмет';
  const coc = party.rules === 'coc7';

  const commitCrop = (next: TokenCrop) => {
    setCrop(next);
    void updateToken(party.id, token.id, { crop: next });
  };

  const onImage = async (file: File) => {
    try {
      const uploaded = await api.assets.upload(file, 'art');
      await updateToken(party.id, token.id, { imageAssetId: uploaded.id, crop: DEFAULT_CROP });
    } catch (error) {
      reportMapError(error);
    }
  };

  return (
    <section className="flex flex-col gap-3 rounded border border-line/70 bg-inset/50 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-ink">{title}</div>
          <div className="text-[11px] uppercase tracking-[0.16em] text-ink-faint">
            {kindLabel} · клетка {token.x + 1}:{token.y + 1}
          </div>
        </div>
        <IconButton
          label="Убрать фишку с карты"
          size={30}
          className="text-danger hover:text-danger"
          onClick={async () => {
            if (await removeToken(party.id, token.id)) onRemoved();
          }}
        >
          <IconTrash width={16} height={16} />
        </IconButton>
      </div>

      {hero?.vitals && (
        <QuickHpControl
          currentHP={hero.vitals.currentHP}
          maxHP={hero.vitals.maxHP}
          tempHP={hero.vitals.tempHP}
          armorClass={hero.vitals.armorClass}
          onDelta={(delta) => void adjustHeroHp(party.id, hero.id, { delta })}
        />
      )}

      {npc && (
        <>
          <QuickHpControl
            currentHP={npc.currentHP}
            maxHP={npc.maxHP}
            armorClass={npc.armorClass}
            onDelta={(delta) => {
              const floor = npcMinHP(coc || Boolean(npc.coc));
              const nextHP = Math.max(floor, Math.min(npc.maxHP, npc.currentHP + delta));
              if (nextHP !== npc.currentHP) void updateNpc(party.id, npc.id, { currentHP: nextHP });
            }}
          />
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] uppercase tracking-[0.16em] text-ink-faint">Состояния</span>
            <div className="flex flex-wrap gap-1">
              {CONDITIONS.map((cond) => {
                const active = npc.conditions.includes(cond.id);
                return (
                  <button
                    key={cond.id}
                    type="button"
                    onClick={() => {
                      const next = active
                        ? npc.conditions.filter((x) => x !== cond.id)
                        : [...npc.conditions, cond.id];
                      void updateNpc(party.id, npc.id, { conditions: next });
                    }}
                    className={`rounded border px-1.5 py-0.5 text-[10px] transition ${
                      active
                        ? 'border-frame-bright bg-frame/25 text-ink'
                        : 'border-line/50 bg-bg/40 text-ink-faint hover:border-frame/60 hover:text-ink'
                    }`}
                  >
                    {cond.name}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      {onSetAttachedLight && (
        <div className="flex flex-col gap-1.5 border-t border-line/50 pt-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] uppercase tracking-[0.16em] text-ink-faint">Свет на фишке</span>
            {attachedLight && (
              <Button size="sm" variant="ghost" onClick={() => onSetAttachedLight(null)}>
                Убрать
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {[
              { label: 'Факел 20/20', brightFeet: 20, dimFeet: 20, color: '#f5d08a' },
              { label: 'Фонарь 30/30', brightFeet: 30, dimFeet: 30, color: '#f5d08a' },
              { label: 'Свет 20/20', brightFeet: 20, dimFeet: 20, color: '#7cc8ff' },
            ].map((preset) => {
              const active =
                attachedLight &&
                attachedLight.brightFeet === preset.brightFeet &&
                attachedLight.dimFeet === preset.dimFeet &&
                attachedLight.color.toLowerCase() === preset.color.toLowerCase();
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() =>
                    onSetAttachedLight(active ? null : { brightFeet: preset.brightFeet, dimFeet: preset.dimFeet, color: preset.color })
                  }
                  className={`rounded border px-2 py-0.5 text-[11px] transition ${
                    active
                      ? 'border-frame-bright bg-frame/25 text-ink'
                      : 'border-line/60 bg-bg/40 text-ink-muted hover:border-frame/60 hover:text-ink'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] uppercase tracking-[0.16em] text-ink-faint">Размер</span>
        <Segmented
          label="Размер фишки"
          value={String(token.size)}
          onChange={(v) => void updateToken(party.id, token.id, { size: Number(v) })}
          options={[
            { value: '1', label: '1×1' },
            { value: '2', label: '2×2' },
            { value: '3', label: '3×3' },
            { value: '4', label: '4×4' },
          ]}
        />
      </div>

      <Switch
        checked={token.hidden}
        onChange={(hidden) => void updateToken(party.id, token.id, { hidden })}
        label="Видно только мастеру"
      />

      {token.kind === 'prop' && (
        <>
          <Field label="Название">
            {(props) => (
              <Input
                {...props}
                value={label}
                maxLength={MAP_LIMITS.tokenLabel}
                onChange={(e) => setLabel(e.target.value)}
                onBlur={() => {
                  const trimmed = label.trim();
                  if (!trimmed) setLabel(token.label);
                  else if (trimmed !== token.label) void updateToken(party.id, token.id, { label: trimmed });
                }}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              />
            )}
          </Field>
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] uppercase tracking-[0.16em] text-ink-faint">Иконка</span>
            <div className="flex flex-wrap gap-1.5">
              {PROP_ICONS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.label}
                  onClick={() => void updateToken(party.id, token.id, { icon: item.id })}
                  className={`grid h-8 w-8 place-items-center rounded border transition ${
                    token.icon === item.id
                      ? 'border-frame-bright bg-frame/25 text-ink'
                      : 'border-line/70 bg-surface/60 text-ink-muted hover:border-frame/70 hover:text-ink'
                  }`}
                >
                  <GameIcon name={item.id} kind="item" size={16} />
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      <div className="flex flex-col gap-2 border-t border-line/50 pt-2">
        <SectionTitle>Картинка фишки</SectionTitle>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => fileRef.current?.click()}>
            {token.imageAssetId ? 'Заменить…' : 'Своя картинка…'}
          </Button>
          {token.imageAssetId && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void updateToken(party.id, token.id, { imageAssetId: null, crop: null })}
            >
              По умолчанию
            </Button>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void onImage(file);
          }}
        />
        <div className="grid grid-cols-3 gap-2 text-xs text-ink-muted">
          <label className="flex flex-col gap-1">
            <span>Сдвиг X ({crop.x}%)</span>
            <input
              type="range"
              min={-50}
              max={50}
              step={2}
              value={crop.x}
              onChange={(e) => setCrop({ ...crop, x: Number(e.target.value) })}
              onPointerUp={() => commitCrop(crop)}
              className="ui-range w-full"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span>Сдвиг Y ({crop.y}%)</span>
            <input
              type="range"
              min={-50}
              max={50}
              step={2}
              value={crop.y}
              onChange={(e) => setCrop({ ...crop, y: Number(e.target.value) })}
              onPointerUp={() => commitCrop(crop)}
              className="ui-range w-full"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span>Зум ({crop.zoom.toFixed(1)}×)</span>
            <input
              type="range"
              min={1}
              max={3}
              step={0.1}
              value={crop.zoom}
              onChange={(e) => setCrop({ ...crop, zoom: Number(e.target.value) })}
              onPointerUp={() => commitCrop(crop)}
              className="ui-range w-full"
            />
          </label>
        </div>
      </div>
    </section>
  );
};
