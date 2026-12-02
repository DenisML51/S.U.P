import React, { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { create } from 'zustand';
import { MAP_LIMITS, type MapGrid, type PartyMapDto, type PartyDto } from '@itd/schema';
import { api, assetUrl } from '../../data/api/client';
import { useNavStore } from '../../store/useNavStore';
import { useParty } from '../../store/usePartyStore';
import { reportMapError, useMapStore, usePartyMaps } from '../../store/useMapStore';
import { ConfirmDialog } from '../../ui/Dialog';
import { GameIcon } from '../../ui/GameIcon';
import { IconPrev, IconSettings } from '../../ui/icons';
import { Button, Field, IconButton, Input, SectionTitle } from '../../ui/primitives';
import { SettingScope, useDocumentSetting } from '../../ui/theme/SettingScope';
import { GridSettingsForm, mapPictureProblem, readImageSize } from './GridSettingsForm';
import { LocationTitle } from './LocationTitle';
import { MapBoard } from './MapBoard';
import { MapShelf } from './MapShelf';

/** Edits of the grid are sent once the hand rests, not on every keystroke. */
const SAVE_DELAY = 450;

const fileTitle = (file: File) => file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, MAP_LIMITS.name) || 'Новая карта';

/** Picks an image file, checks it can be a map and uploads it; `null` if cancelled or refused. */
async function uploadMapPicture(file: File): Promise<{ id: string; width: number; height: number } | null> {
  let size: { width: number; height: number };
  try {
    size = await readImageSize(file);
  } catch {
    toast.error('Файл не похож на картинку');
    return null;
  }
  const problem = mapPictureProblem(size);
  if (problem) {
    toast.error(problem, { duration: 7000 });
    return null;
  }
  const pending = toast.loading('Загружаем карту…');
  try {
    return await api.assets.upload(file, 'map');
  } catch (error) {
    reportMapError(error);
    return null;
  } finally {
    toast.dismiss(pending);
  }
}

/**
 * The master's maps of a party: the shelf of maps on the left, the open map on the board, its
 * settings on the right — name and title, the grid, the entry point, the picture. Maps are
 * prepared between sessions too; players do not see this screen.
 */
export const MapEditorScreen: React.FC<{ partyId: string; onOpenSettings: () => void }> = ({ partyId, onOpenSettings }) => {
  const party = useParty(partyId);
  const go = useNavStore((s) => s.go);
  useDocumentSetting(party?.setting ?? 'service');
  const back = () => go({ screen: 'party', partyId });

  if (!party) {
    return (
      <SettingScope setting="service" className="grid h-screen place-items-center bg-bg">
        <span className="animate-pulse text-sm text-ink-faint">Открываем карты…</span>
      </SettingScope>
    );
  }
  if (party.role !== 'master') {
    return (
      <SettingScope setting={party.setting} className="grid h-screen place-items-center bg-bg">
        <div className="flex flex-col items-center gap-4">
          <p className="text-sm text-ink-muted">Карты стола готовит мастер.</p>
          <Button onClick={back}>К столу</Button>
        </div>
      </SettingScope>
    );
  }
  return <Editor party={party} onBack={back} onOpenSettings={onOpenSettings} />;
};

const Editor: React.FC<{ party: PartyDto; onBack: () => void; onOpenSettings: () => void }> = ({ party, onBack, onOpenSettings }) => {
  const maps = usePartyMaps(party.id);
  const failed = useMapStore((s) => s.failed[party.id]);
  // Actions of the store never change: no need to subscribe to it for them.
  const store = useMapStore.getState();
  const [openId, setOpenId] = useState<string | null>(null);
  const [title, setTitle] = useState<{ map: PartyMapDto; nonce: number } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const newFile = useRef<HTMLInputElement>(null);

  // The open map: the chosen one while it exists, else the first.
  const open = maps?.find((m) => m.id === openId) ?? maps?.[0] ?? null;

  const addMap = async (file: File) => {
    if ((maps?.length ?? 0) >= MAP_LIMITS.perParty) {
      toast.error(`Не больше ${MAP_LIMITS.perParty} карт`);
      return;
    }
    const picture = await uploadMapPicture(file);
    if (!picture) return;
    const map = await store.create(party.id, { name: fileTitle(file), imageAssetId: picture.id });
    if (map) setOpenId(map.id);
  };

  const move = (map: PartyMapDto, by: -1 | 1) => {
    if (!maps) return;
    const ids = maps.map((m) => m.id);
    const from = ids.indexOf(map.id);
    const to = from + by;
    if (to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to]!, ids[from]!];
    void store.reorder(party.id, ids);
  };

  return (
    <SettingScope setting={party.setting} className="flex h-screen flex-col overflow-hidden bg-bg">
      <header className="flex shrink-0 items-center gap-3 border-b border-line/70 bg-bg/80 px-4 py-2">
        <Button variant="ghost" size="sm" icon={<IconPrev width={16} height={16} />} onClick={onBack}>
          К столу
        </Button>
        <h1 className="ui-display truncate text-lg">Карты · {party.name}</h1>
        <span className="flex-1" />
        {open && (
          <Button size="sm" onClick={() => setTitle({ map: open, nonce: Date.now() })}>
            Показать титр
          </Button>
        )}
        <IconButton label="Настройки" onClick={onOpenSettings}>
          <IconSettings width={20} height={20} />
        </IconButton>
      </header>

      <input
        ref={newFile}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void addMap(file);
        }}
      />

      {!maps ? (
        <div className="grid flex-1 place-items-center text-sm text-ink-faint">
          {failed ? 'Не удалось загрузить карты — нет связи с сервером.' : <span className="animate-pulse">Загружаем карты…</span>}
        </div>
      ) : maps.length === 0 ? (
        <EmptyMaps onAdd={() => newFile.current?.click()} />
      ) : (
        <div className="flex min-h-0 flex-1">
          <MapShelf
            maps={maps.map((m) => ({
              id: m.id,
              name: m.name,
              thumb: m.imageAssetId ? <img src={assetUrl(m.imageAssetId)} alt="" loading="lazy" /> : <span className="ui-shelf__missing">нет картинки</span>,
              heroes: [],
              others: 0,
            }))}
            openId={open!.id}
            onOpen={setOpenId}
            onAdd={maps.length < MAP_LIMITS.perParty ? () => newFile.current?.click() : undefined}
          />
          <MapCanvas key={open!.id} partyId={party.id} map={open!} />
          <MapSettings
            key={`settings-${open!.id}`}
            partyId={party.id}
            map={open!}
            index={maps.indexOf(open!)}
            total={maps.length}
            onMove={(by) => move(open!, by)}
            onDuplicate={async () => {
              const copy = await store.duplicate(party.id, open!.id);
              if (copy) setOpenId(copy.id);
            }}
            onDelete={() => setConfirmDelete(true)}
          />
        </div>
      )}

      <ConfirmDialog
        open={confirmDelete && !!open}
        title="Удалить карту?"
        message={open ? `«${open.name}» исчезнет вместе с сеткой и пометками. Герои с неё будут сняты.` : ''}
        confirmLabel="Удалить"
        danger
        setting={party.setting}
        onConfirm={() => {
          setConfirmDelete(false);
          if (open) void store.remove(party.id, open.id);
        }}
        onCancel={() => setConfirmDelete(false)}
      />
      {title && (
        <LocationTitle
          key={title.nonce}
          setting={party.setting}
          title={title.map.name}
          subtitle={title.map.subtitle || undefined}
          onEnd={() => setTitle(null)}
        />
      )}
    </SettingScope>
  );
};

const EmptyMaps: React.FC<{ onAdd: () => void }> = ({ onAdd }) => (
  <div className="grid flex-1 place-items-center px-6">
    <div className="flex max-w-md flex-col items-center gap-4 text-center">
      <GameIcon name="compass" kind="item" size={56} className="text-frame-bright" />
      <SectionTitle>Карт пока нет</SectionTitle>
      <p className="text-sm text-ink-muted">
        Загрузите картинку карты — PNG, JPG или WebP, не больше {MAP_LIMITS.maxSide} px по длинной стороне. Сетку
        настроите здесь же. Большую карту разделите на части или уменьшите заранее.
      </p>
      <Button variant="primary" onClick={onAdd}>
        Загрузить карту…
      </Button>
    </div>
  </div>
);

/**
 * The board of the open map. The grid shown is the one being edited (the store's, or a draft while
 * it is sent); a click on a cell while choosing the entry sets it.
 */
const MapCanvas: React.FC<{ partyId: string; map: PartyMapDto }> = ({ partyId, map }) => {
  const draft = useGridDraft((s) => s.drafts[map.id]);
  const picking = useGridDraft((s) => s.picking === map.id);
  const setPicking = useGridDraft((s) => s.setPicking);
  const update = useMapStore((s) => s.update);
  const grid = draft ?? map.grid;
  const entry = map.entry;
  return (
    <div className="relative min-w-0 flex-1" data-picking={picking ? '' : undefined}>
      <MapBoard
        width={map.width}
        height={map.height}
        grid={grid}
        background={
          map.imageAssetId ? (
            <img src={assetUrl(map.imageAssetId)} width={map.width} height={map.height} alt="" draggable={false} className="block max-w-none" />
          ) : (
            <div style={{ width: map.width, height: map.height }} className="grid place-items-center bg-inset text-3xl text-ink-faint">
              Картинка карты удалена — загрузите новую
            </div>
          )
        }
        tokens={[]}
        viewer="master"
        onMove={() => {}}
        onCellClick={
          picking
            ? (cell) => {
                setPicking(null);
                void update(partyId, map.id, { entry: cell });
              }
            : undefined
        }
      >
        {entry && (
          <div
            className="ui-map-entry"
            style={{
              left: grid.offsetX + entry.x * grid.cell,
              top: grid.offsetY + entry.y * grid.cell,
              width: grid.cell,
              height: grid.cell,
            }}
            title="Точка входа"
          >
            <GameIcon name="footprint" kind="item" />
          </div>
        )}
      </MapBoard>
      {picking && <div className="ui-board__banner">Кликните клетку, где встанут перенесённые герои · Esc — отмена</div>}
    </div>
  );
};

/** Grid drafts being sent and the map whose entry is being chosen; shared by the board and the panel. */
const useGridDraft = create<{
  drafts: Record<string, MapGrid>;
  picking: string | null;
  setDraft(mapId: string, grid: MapGrid | null): void;
  setPicking(mapId: string | null): void;
}>((set) => ({
  drafts: {},
  picking: null,
  setDraft: (mapId, grid) =>
    set((s) => {
      const drafts = { ...s.drafts };
      if (grid) drafts[mapId] = grid;
      else delete drafts[mapId];
      return { drafts };
    }),
  setPicking: (picking) => set({ picking }),
}));

const MapSettings: React.FC<{
  partyId: string;
  map: PartyMapDto;
  index: number;
  total: number;
  onMove: (by: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}> = ({ partyId, map, index, total, onMove, onDuplicate, onDelete }) => {
  const update = useMapStore((s) => s.update);
  const draft = useGridDraft((s) => s.drafts[map.id]);
  const setDraft = useGridDraft((s) => s.setDraft);
  const picking = useGridDraft((s) => s.picking === map.id);
  const setPicking = useGridDraft((s) => s.setPicking);
  const [name, setName] = useState(map.name);
  const [subtitle, setSubtitle] = useState(map.subtitle);
  const timer = useRef<number | undefined>(undefined);
  const replaceFile = useRef<HTMLInputElement>(null);

  // Another device renamed the map: show it, unless this one is being typed in.
  useEffect(() => setName(map.name), [map.name]);
  useEffect(() => setSubtitle(map.subtitle), [map.subtitle]);

  const saveGrid = useCallback(
    (grid: MapGrid) => {
      setDraft(map.id, grid);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(async () => {
        await update(partyId, map.id, { grid });
        setDraft(map.id, null);
      }, SAVE_DELAY);
    },
    [map.id, partyId, setDraft, update],
  );
  // Leaving the map sends what is still waiting.
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      const waiting = useGridDraft.getState().drafts[map.id];
      if (waiting) void update(partyId, map.id, { grid: waiting }).finally(() => setDraft(map.id, null));
    },
    [map.id, partyId, setDraft, update],
  );

  useEffect(() => {
    if (!picking) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setPicking(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picking, setPicking]);

  const saveText = (field: 'name' | 'subtitle', value: string) => {
    const trimmed = value.trim();
    if (field === 'name' && !trimmed) return setName(map.name);
    if (trimmed !== map[field]) void update(partyId, map.id, { [field]: trimmed });
  };

  return (
    <aside className="ui-scroll flex w-[21rem] shrink-0 flex-col gap-6 overflow-y-auto border-l border-line/70 bg-surface/90 px-5 py-5">
      <section className="flex flex-col gap-3">
        <Field label="Название (титр)">
          {(props) => (
            <Input
              {...props}
              value={name}
              maxLength={MAP_LIMITS.name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => saveText('name', name)}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
          )}
        </Field>
        <Field label="Подзаголовок" hint="Строка под названием в титре: регион, дата, сектор">
          {(props) => (
            <Input
              {...props}
              value={subtitle}
              maxLength={MAP_LIMITS.subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              onBlur={() => saveText('subtitle', subtitle)}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
          )}
        </Field>
      </section>

      <section className="flex flex-col gap-3">
        <SectionTitle>Сетка</SectionTitle>
        <GridSettingsForm grid={draft ?? map.grid} size={map} onChange={saveGrid} />
      </section>

      <section className="flex flex-col gap-2">
        <SectionTitle>Точка входа</SectionTitle>
        <p className="text-xs text-ink-faint">
          {map.entry ? `Клетка ${map.entry.x + 1}:${map.entry.y + 1}.` : 'Не задана — герои встанут в центре.'} Сюда встают
          герои, которых мастер переносит на эту карту.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={picking ? 'primary' : 'secondary'} onClick={() => setPicking(picking ? null : map.id)}>
            {picking ? 'Отменить выбор' : 'Указать на карте'}
          </Button>
          {map.entry && (
            <Button size="sm" variant="ghost" onClick={() => void update(partyId, map.id, { entry: null })}>
              Сбросить
            </Button>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <SectionTitle>Карта</SectionTitle>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => replaceFile.current?.click()}>
            Заменить картинку…
          </Button>
          <Button size="sm" onClick={onDuplicate} disabled={total >= MAP_LIMITS.perParty}>
            Дублировать
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onMove(-1)} disabled={index === 0} aria-label="Выше в списке">
            ↑ Выше
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onMove(1)} disabled={index === total - 1} aria-label="Ниже в списке">
            ↓ Ниже
          </Button>
        </div>
        <p className="text-xs text-ink-faint">Новая картинка сохраняет сетку — удобно для перерисованной карты того же места.</p>
        <input
          ref={replaceFile}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            const picture = await uploadMapPicture(file);
            if (picture) void update(partyId, map.id, { imageAssetId: picture.id });
          }}
        />
        <Button size="sm" variant="danger" className="mt-2 self-start" onClick={onDelete}>
          Удалить карту
        </Button>
      </section>
    </aside>
  );
};
