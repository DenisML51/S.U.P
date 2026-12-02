import React, { useEffect, useRef, useState } from 'react';
import { MAP_LIMITS, type MapTokenDto, type PartyDto, type TokenCrop } from '@itd/schema';
import { api } from '../../data/api/client';
import { reportMapError, useMapStore } from '../../store/useMapStore';
import { GameIcon, type GameIconId } from '../../ui/GameIcon';
import { IconTrash } from '../../ui/icons';
import { Segmented, Switch } from '../../ui/forms';
import { Button, Field, IconButton, Input, SectionTitle } from '../../ui/primitives';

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

/**
 * Inspector for a selected token in the master's map editor: size (1×1..4×4), master-only hidden
 * flag, prop label/icon, custom image + circular framing (offset & zoom), and removal.
 */
export const TokenInspector: React.FC<{
  party: PartyDto;
  token: MapTokenDto;
  onRemoved: () => void;
}> = ({ party, token, onRemoved }) => {
  const updateToken = useMapStore((s) => s.updateToken);
  const removeToken = useMapStore((s) => s.removeToken);
  const [label, setLabel] = useState(token.label);
  const [crop, setCrop] = useState<TokenCrop>(token.crop ?? DEFAULT_CROP);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => setLabel(token.label), [token.id, token.label]);
  useEffect(() => setCrop(token.crop ?? DEFAULT_CROP), [token.id, token.crop]);

  const title =
    token.kind === 'hero'
      ? (party.heroes.find((h) => h.id === token.heroId)?.name ?? 'Герой')
      : token.kind === 'npc'
        ? ((party.npcs ?? []).find((n) => n.id === token.npcId)?.name ?? 'НПС')
        : token.label || 'Предмет';

  const kindLabel = token.kind === 'hero' ? 'Герой' : token.kind === 'npc' ? 'НПС' : 'Предмет';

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
