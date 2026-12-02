import React, { useCallback, useMemo, useRef, useState } from 'react';
import { canStand, cellsForSpeed, footprintInside, type Cell } from '@itd/game-logic';
import type { Setting } from '@itd/schema';
import { SETTING_LIST } from '../ui/theme/settings';
import { SettingScope, useDocumentSetting } from '../ui/theme/SettingScope';
import { Segmented, Switch } from '../ui/forms';
import { Button, Panel, SectionTitle } from '../ui/primitives';
import { MapBoard, type BoardMark, type BoardPing, type BoardToken, type GridSettings } from '../screens/map/MapBoard';
import { MapShelf } from '../screens/map/MapShelf';
import { MapToken, type TokenViewer } from '../screens/map/MapToken';
import { LocationTitle } from '../screens/map/LocationTitle';
import { DungeonSketch, SKETCH } from './DungeonSketch';

/** The largest side of a map picture, px. A bigger one is refused, not shrunk. */
const MAX_MAP_SIDE = 4096;

interface KitMap {
  id: string;
  name: string;
  subtitle: string;
  width: number;
  height: number;
  /** An uploaded picture; without one the sketch is drawn. */
  image?: string;
  tone: string;
  grid: GridSettings;
  entry: Cell;
}

const GRID: GridSettings = {
  cell: SKETCH.cell,
  offsetX: 0,
  offsetY: 0,
  color: '#000000',
  opacity: 0.35,
  thickness: 1,
  visible: true,
  feetPerCell: 5,
};

const MAPS: KitMap[] = [
  // The sample map, if it is in public/dev-maps (not in git): 5400 × 6600 with 300 px cells, shrunk to 180 px cells.
  {
    id: 'mill',
    name: 'Мельница на Гнилом болоте',
    subtitle: 'Туманные топи',
    width: 3240,
    height: 3960,
    image: '/dev-maps/mill.webp',
    tone: '#4a4a2c',
    grid: { ...GRID, cell: 180, opacity: 0.2 },
    entry: { x: 2, y: 9 },
  },
  { id: 'crypt', name: 'Склеп под часовней', subtitle: 'Серые холмы', width: SKETCH.columns * SKETCH.cell, height: SKETCH.rows * SKETCH.cell, tone: '#3b342b', grid: GRID, entry: { x: 4, y: 4 } },
  { id: 'road', name: 'Тракт у Серых холмов', subtitle: 'Пограничье', width: 1800, height: 1260, tone: '#3d4a2c', grid: GRID, entry: { x: 12, y: 8 } },
  { id: 'tavern', name: 'Таверна «Ржавый гвоздь»', subtitle: 'Вельден, нижний город', width: 1400, height: 1050, tone: '#4a3220', grid: GRID, entry: { x: 9, y: 7 } },
];

const CONDITION = {
  concentration: { id: 'concentration', name: 'Концентрация', icon: 'brain' },
  poisoned: { id: 'poisoned', name: 'Отравлен', icon: 'poison-bottle' },
  prone: { id: 'prone', name: 'Сбит с ног', icon: 'falling' },
  frightened: { id: 'frightened', name: 'Испуган', icon: 'terror' },
} as const;

type KitToken = BoardToken & { map: string; hero?: boolean };

const TOKENS: KitToken[] = [
  { id: 'scout', map: 'mill', name: 'Разведчик', icon: 'archer', side: 'enemy', size: 1, x: 9, y: 4, movable: true, hp: { current: 16, max: 16 } },
  { id: 'hag', map: 'mill', name: 'Болотная карга', icon: 'witch-face', side: 'enemy', size: 1, x: 11, y: 7, movable: true, hidden: true, hp: { current: 52, max: 52 } },
  { id: 'troll', map: 'mill', name: 'Тролль', icon: 'giant', side: 'enemy', size: 2, x: 4, y: 15, movable: true, hp: { current: 84, max: 84 } },
  { id: 'wagon', map: 'mill', name: 'Фургон', icon: 'wheat', side: 'prop', size: 2, x: 1, y: 1, movable: true },
  { id: 'kyle', map: 'crypt', hero: true, name: 'Кайл Ворн', icon: 'hood', side: 'hero', size: 1, x: 5, y: 4, movable: true, current: true, hp: { current: 31, max: 38 }, conditions: [CONDITION.concentration] },
  { id: 'mira', map: 'crypt', hero: true, name: 'Мира Иль', icon: 'woman-elf-face', side: 'hero', size: 1, x: 4, y: 5, movable: true, hp: { current: 9, max: 24 }, conditions: [CONDITION.poisoned] },
  { id: 'tuck', map: 'crypt', hero: true, name: 'Брат Тук', icon: 'dwarf-face', side: 'hero', size: 1, x: 6, y: 6, movable: true, down: true, hp: { current: 0, max: 30 }, conditions: [CONDITION.prone] },
  { id: 'guard', map: 'crypt', name: 'Стражник', icon: 'visored-helm', side: 'ally', size: 1, x: 7, y: 3, movable: true, hp: { current: 11, max: 11 } },
  { id: 'gob1', map: 'crypt', name: 'Гоблин 1', icon: 'orc-head', side: 'enemy', size: 1, x: 15, y: 6, movable: true, copy: 1, hp: { current: 7, max: 7 } },
  { id: 'gob2', map: 'crypt', name: 'Гоблин 2', icon: 'orc-head', side: 'enemy', size: 1, x: 17, y: 4, movable: true, copy: 2, hp: { current: 3, max: 7 }, conditions: [CONDITION.frightened] },
  { id: 'gob3', map: 'crypt', name: 'Гоблин 3', icon: 'orc-head', side: 'enemy', size: 1, x: 18, y: 9, movable: true, copy: 3, hp: { current: 7, max: 7 } },
  { id: 'ogre', map: 'crypt', name: 'Огр', icon: 'giant', side: 'enemy', size: 2, x: 20, y: 6, movable: true, hp: { current: 59, max: 59 } },
  { id: 'cultist', map: 'crypt', name: 'Культист', icon: 'cultist', side: 'enemy', size: 1, x: 26, y: 4, movable: true, hidden: true, hp: { current: 9, max: 9 } },
  { id: 'chest', map: 'crypt', name: 'Сундук', icon: 'open-treasure-chest', side: 'prop', size: 1, x: 29, y: 3, movable: true },
  { id: 'wolf', map: 'road', name: 'Волк', icon: 'wolf-head', side: 'enemy', size: 1, x: 16, y: 6, movable: true, hp: { current: 11, max: 11 } },
  { id: 'cart', map: 'road', name: 'Телега', icon: 'wheat', side: 'prop', size: 2, x: 10, y: 9, movable: true },
  { id: 'keeper', map: 'tavern', name: 'Трактирщик', icon: 'beer-stein', side: 'ally', size: 1, x: 4, y: 3, movable: true, hp: { current: 4, max: 4 } },
];

const MARKS: Record<string, BoardMark[]> = {
  crypt: [
    { id: 'm1', kind: 'label', x: 13.4 * SKETCH.cell, y: 2.35 * SKETCH.cell, text: 'Зал Безмолвных' },
    { id: 'm2', kind: 'icon', x: 19 * SKETCH.cell, y: 15.2 * SKETCH.cell, icon: 'water-splash' },
    { id: 'm3', kind: 'icon', x: 11.5 * SKETCH.cell, y: 16.5 * SKETCH.cell, icon: 'trap-mask', hidden: true },
    { id: 'm4', kind: 'label', x: 25.2 * SKETCH.cell, y: 1.35 * SKETCH.cell, text: 'Ризница' },
  ],
  road: [{ id: 'r1', kind: 'label', x: 300, y: 200, text: 'На Вельден →' }],
  tavern: [],
  mill: [
    { id: 'w1', kind: 'label', x: 1700, y: 300, text: 'Старая мельница' },
    { id: 'w2', kind: 'icon', x: 3000, y: 2200, icon: 'trap-mask', hidden: true },
  ],
};

/** A plain field standing in for a map without its own picture: a ground colour and a hint. */
const Field: React.FC<{ map: KitMap }> = ({ map }) => (
  <div
    style={{
      width: map.width,
      height: map.height,
      background: `radial-gradient(60% 60% at 50% 45%, ${map.tone}, #111 95%)`,
    }}
    className="flex items-center justify-center"
  >
    <span className="text-3xl opacity-30">{map.name}: загрузите картинку карты</span>
  </div>
);

/**
 * `?maps=<setting>`: the table map — tokens of every side and state, the master's shelf of maps,
 * the board with its camera, grid settings, and the location title of each world. A working
 * prototype on local state; nothing is saved. Development only.
 */
export const MapKit: React.FC = () => {
  const [setting, setSetting] = useState<Setting>(
    () => (new URLSearchParams(window.location.search).get('maps') as Setting) || 'elden-ring',
  );
  useDocumentSetting(setting);
  const [viewer, setViewer] = useState<TokenViewer>('master');
  const [maps, setMaps] = useState(MAPS);
  const [openId, setOpenId] = useState('mill');
  const [tokens, setTokens] = useState(TOKENS);
  const [dropId, setDropId] = useState<string | null>(null);
  const [title, setTitle] = useState<{ title: string; subtitle?: string; nonce: number } | null>(null);
  const [pings, setPings] = useState<BoardPing[]>([]);
  const [focus, setFocus] = useState<{ tokenId: string; nonce: number } | null>(null);
  const [inCombat, setInCombat] = useState(false);
  const [moved, setMoved] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const map = maps.find((m) => m.id === openId)!;
  const choose = (next: Setting) => {
    setSetting(next);
    window.history.replaceState(null, '', `?maps=${next}`);
  };
  const updateGrid = (patch: Partial<GridSettings>) =>
    setMaps((all) => all.map((m) => (m.id === openId ? { ...m, grid: { ...m.grid, ...patch } } : m)));

  const showTitle = (m: KitMap) => setTitle({ title: m.name, subtitle: m.subtitle, nonce: Date.now() });

  const boardTokens = useMemo(
    () =>
      tokens
        .filter((t) => t.map === openId)
        // A player moves only their own hero (Кайл), and in a fight only on their turn.
        .map((t) => ({ ...t, movable: viewer === 'master' || (t.id === 'kyle' && (!inCombat || !!t.current)) })),
    [tokens, openId, viewer, inCombat],
  );

  const onMove = useCallback(
    (id: string, to: Cell, path: Cell[]) => {
      setTokens((all) => all.map((t) => (t.id === id ? { ...t, x: to.x, y: to.y } : t)));
      if (viewer === 'player' && inCombat) setMoved((feet) => feet + (path.length - 1) * map.grid.feetPerCell);
    },
    [viewer, inCombat, map.grid.feetPerCell],
  );

  const onTransfer = useCallback(
    (id: string, mapId: string) => {
      if (viewer !== 'master' || mapId === openId) return;
      const target = maps.find((m) => m.id === mapId)!;
      const columns = Math.floor((target.width - target.grid.offsetX) / target.grid.cell);
      const rows = Math.floor((target.height - target.grid.offsetY) / target.grid.cell);
      setTokens((all) => {
        const token = all.find((t) => t.id === id)!;
        const there = all.filter((t) => t.map === mapId).map((t) => ({ x: t.x, y: t.y, size: t.size }));
        // The nearest free cell round the entry, ring by ring.
        let place: Cell = target.entry;
        search: for (let r = 0; r < 12; r++)
          for (let dy = -r; dy <= r; dy++)
            for (let dx = -r; dx <= r; dx++) {
              const cell = { x: target.entry.x + dx, y: target.entry.y + dy };
              if (Math.max(Math.abs(dx), Math.abs(dy)) === r && canStand({ ...cell, size: token.size }, there, columns, rows)) {
                place = cell;
                break search;
              }
            }
        return all.map((t) => (t.id === id ? { ...t, map: mapId, ...place } : t));
      });
      setOpenId(mapId);
      showTitle(target);
      setFocus({ tokenId: id, nonce: Date.now() });
    },
    [viewer, openId, maps],
  );

  const onPing = (at: { x: number; y: number }) => {
    const ping = { id: String(Date.now()), ...at, by: viewer === 'master' ? 'Мастер' : 'Кайл' };
    setPings((all) => [...all, ping]);
    window.setTimeout(() => setPings((all) => all.filter((p) => p.id !== ping.id)), 2600);
  };

  const onFile = (file: File) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (Math.max(img.naturalWidth, img.naturalHeight) > MAX_MAP_SIDE) {
        URL.revokeObjectURL(url);
        setError(
          `Картинка ${img.naturalWidth}×${img.naturalHeight} px больше предела ${MAX_MAP_SIDE} px по длинной стороне. Разделите карту на части или уменьшите её.`,
        );
        return;
      }
      setError(null);
      setMaps((all) =>
        all.map((m) => (m.id === openId ? { ...m, image: url, width: img.naturalWidth, height: img.naturalHeight } : m)),
      );
    };
    img.src = url;
  };

  const speed = 30;
  const speedLeft = (id: string) => (viewer === 'player' && inCombat && id === 'kyle' ? speed - moved : undefined);
  const columns = Math.floor((map.width - map.grid.offsetX) / map.grid.cell);
  const rows = Math.floor((map.height - map.grid.offsetY) / map.grid.cell);

  const background = map.image ? (
    <img src={map.image} width={map.width} height={map.height} alt="" draggable={false} className="block max-w-none" />
  ) : map.id === 'crypt' ? (
    <DungeonSketch />
  ) : (
    <Field map={map} />
  );

  return (
    <SettingScope setting={setting} className="min-h-screen bg-bg">
      <header className="ui-service flex flex-wrap items-center gap-6 border-b border-line px-6 py-3">
        <span className="text-sm text-ink-muted">Витрина: карты стола</span>
        <Segmented
          label="Сеттинг"
          value={setting}
          onChange={choose}
          options={SETTING_LIST.map((s) => ({ value: s.id, label: s.label }))}
        />
        <Segmented
          label="Кто смотрит"
          value={viewer}
          onChange={(next) => {
            setViewer(next);
            setMoved(0);
          }}
          options={[
            { value: 'master', label: 'Мастер' },
            { value: 'player', label: 'Игрок (Кайл)' },
          ]}
        />
        <Switch
          checked={inCombat}
          onChange={(on) => {
            setInCombat(on);
            setMoved(0);
          }}
          label="Идёт бой"
          hint="Игрок ходит только в свой ход, скорость 30 фт"
        />
        <Button size="sm" onClick={() => showTitle(map)}>
          Показать название
        </Button>
      </header>

      <div className="ui-map-kit">
        {viewer === 'master' && (
          <MapShelf
            maps={maps.map((m) => ({
              id: m.id,
              name: m.name,
              thumb: m.image ? <img src={m.image} alt="" /> : m.id === 'crypt' ? <span className="ui-shelf__sketch" /> : <span style={{ background: m.tone }} className="block h-full w-full" />,
              heroes: tokens.filter((t) => t.map === m.id && t.hero).map((t) => ({ id: t.id, name: t.name })),
              others: tokens.filter((t) => t.map === m.id && !t.hero).length,
            }))}
            openId={openId}
            dropId={dropId}
            onOpen={setOpenId}
            onAdd={() => {}}
          />
        )}
        <div className="relative min-w-0 flex-1">
          <MapBoard
            key={openId}
            width={map.width}
            height={map.height}
            grid={map.grid}
            background={background}
            tokens={boardTokens}
            marks={MARKS[openId]}
            pings={pings}
            viewer={viewer}
            speedLeft={speedLeft}
            onMove={onMove}
            onTransfer={onTransfer}
            onDragOverMap={setDropId}
            onPing={onPing}
            focus={focus}
          />
          <div className="ui-board__hud">
            {viewer === 'player' && tokens.find((t) => t.id === 'kyle')?.map === openId && (
              <Button size="sm" onClick={() => setFocus({ tokenId: 'kyle', nonce: Date.now() })}>
                К моему герою
              </Button>
            )}
            {viewer === 'player' && inCombat && (
              <span className="ui-board__speed">
                Скорость: {Math.max(0, speed - moved)} / {speed} фт · {cellsForSpeed(speed - moved, map.grid.feetPerCell)} кл.
              </span>
            )}
          </div>
          <p className="ui-board__help">
            ЛКМ по пустому — двигать карту · колесо — зум · фишку тянуть мышью или WASD/QEZC после клика · Shift+тянуть —
            линейка · Alt+клик — пинг
            {viewer === 'master' && ' · фишку героя на карту слева — перенос'}
          </p>
        </div>
      </div>

      {viewer === 'master' && (
        <section className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-8 px-10 py-8">
          <div className="flex flex-col gap-4">
            <SectionTitle>Сетка карты «{map.name}»</SectionTitle>
            <Panel ornate={false} className="grid grid-cols-2 gap-x-6 gap-y-3 px-5 py-4 text-sm">
              <GridNumber label="Клетка, px" value={map.grid.cell} min={16} max={400} onChange={(cell) => updateGrid({ cell })} />
              <GridNumber
                label="Клеток по ширине"
                value={columns}
                min={1}
                max={200}
                onChange={(n) => updateGrid({ cell: Math.max(16, Math.round((map.width - map.grid.offsetX) / n)) })}
              />
              <GridNumber label="Смещение X, px" value={map.grid.offsetX} min={0} max={400} onChange={(offsetX) => updateGrid({ offsetX })} />
              <GridNumber label="Смещение Y, px" value={map.grid.offsetY} min={0} max={400} onChange={(offsetY) => updateGrid({ offsetY })} />
              <GridNumber label="Толщина линий" value={map.grid.thickness} min={1} max={6} onChange={(thickness) => updateGrid({ thickness })} />
              <GridNumber
                label="Прозрачность, %"
                value={Math.round(map.grid.opacity * 100)}
                min={0}
                max={100}
                onChange={(n) => updateGrid({ opacity: n / 100 })}
              />
              <label className="flex items-center justify-between gap-3">
                <span className="text-ink-muted">Цвет линий</span>
                <input type="color" value={map.grid.color} onChange={(e) => updateGrid({ color: e.target.value })} />
              </label>
              <GridNumber label="Футов в клетке" value={map.grid.feetPerCell} min={1} max={100} onChange={(feetPerCell) => updateGrid({ feetPerCell })} />
              <Switch checked={map.grid.visible} onChange={(visible) => updateGrid({ visible })} label="Показывать сетку" />
              <span className="text-ink-faint">
                {columns} × {rows} клеток · {map.width}×{map.height} px
              </span>
            </Panel>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" onClick={() => fileInput.current?.click()}>
                Загрузить картинку карты…
              </Button>
              <span className="text-xs text-ink-faint">PNG, JPG, WebP · не больше {MAX_MAP_SIDE} px по длинной стороне</span>
              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onFile(file);
                  e.target.value = '';
                }}
              />
            </div>
            {error && <p className="text-sm text-danger">{error}</p>}
            {!footprintInside({ x: 0, y: 0, size: 1 }, columns, rows) && <p className="text-sm text-danger">Сетка не помещается на карту.</p>}
          </div>
          <div className="flex flex-col gap-4">
            <SectionTitle>Титр локации — все миры</SectionTitle>
            <div className="flex flex-wrap gap-3">
              {SETTING_LIST.map((s) => (
                <Button
                  key={s.id}
                  size="sm"
                  onClick={() => {
                    choose(s.id);
                    showTitle(map);
                  }}
                >
                  {s.label}
                </Button>
              ))}
            </div>
            <p className="text-sm text-ink-muted">
              Титр показывается при переносе на карту (всем, кого перенесли), по кнопке мастера (всем на карте) и по
              триггер-области (тому, чей герой вошёл).
            </p>
          </div>
        </section>
      )}

      <section className="flex flex-col gap-6 px-10 pb-16 pt-4">
        <SectionTitle>Фишки во всех мирах</SectionTitle>
        <div className="grid grid-cols-4 gap-6">
          {SETTING_LIST.map((s) => (
            <SettingScope key={s.id} setting={s.id} className="ui-token-sheet">
              <span className="ui-token-sheet__name">{s.label}</span>
              <div className="ui-token-sheet__row">
                {TOKENS.slice(0, 9).map((t) => (
                  <div key={t.id} className="ui-token-sheet__cell" style={{ width: Math.max(1, t.size) * 56 + 40 }}>
                    <MapToken {...t} size={t.size} cell={56} viewer="master" label="always" />
                  </div>
                ))}
                <div className="ui-token-sheet__cell" style={{ width: 96 }}>
                  <MapToken name="Мира Иль" icon="woman-elf-face" side="hero" size={1} cell={56} viewer="master" selected />
                </div>
              </div>
            </SettingScope>
          ))}
        </div>
      </section>

      {title && (
        <LocationTitle key={title.nonce} setting={setting} title={title.title} subtitle={title.subtitle} onEnd={() => setTitle(null)} />
      )}
    </SettingScope>
  );
};

const GridNumber: React.FC<{ label: string; value: number; min: number; max: number; onChange: (n: number) => void }> = ({
  label,
  value,
  min,
  max,
  onChange,
}) => (
  <label className="flex items-center justify-between gap-3">
    <span className="text-ink-muted">{label}</span>
    <input
      type="number"
      className="ui-input w-24 text-right"
      value={value}
      min={min}
      max={max}
      onChange={(e) => {
        const n = Number(e.target.value);
        if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, Math.round(n))));
      }}
    />
  </label>
);
