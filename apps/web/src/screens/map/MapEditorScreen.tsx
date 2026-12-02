import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { create } from 'zustand';
import { tokensInShape } from '@itd/game-logic';
import {
  MAP_LIMITS,
  mapCells,
  type MapCell,
  type MapGrid,
  type NpcDisposition,
  type PartyDto,
  type PartyMapDto,
} from '@itd/schema';
import { api, assetUrl } from '../../data/api/client';
import { useChatStore } from '../../store/useChatStore';
import { useNavStore } from '../../store/useNavStore';
import { useParty } from '../../store/usePartyStore';
import {
  reportMapError,
  useMapPings,
  useMapStore,
  usePartyMaps,
  usePendingTriggerTransfers,
} from '../../store/useMapStore';
import { useSessionStore } from '../../store/useSessionStore';
import { ConfirmDialog } from '../../ui/Dialog';
import { GameIcon } from '../../ui/GameIcon';
import { IconPrev, IconSettings } from '../../ui/icons';
import { Button, Field, IconButton, Input, SectionTitle, Tabs, cx } from '../../ui/primitives';
import { SettingBackdrop } from '../../ui/SettingBackdrop';
import { SettingScope, useDocumentSetting } from '../../ui/theme/SettingScope';
import { ChatPanel } from '../party/ChatPanel';
import { DiceLog } from '../party/DiceLog';
import { LoreDialog } from '../party/LoreDialog';
import { MassDamageDialog } from '../party/MassDamageDialog';
import { MasterDiceDialog } from '../party/MasterDiceDialog';
import { MasterNotesDialog } from '../party/MasterNotesDialog';
import { NpcDialog } from '../party/NpcDialog';
import { RollCallDialog } from '../party/RollCallDialog';
import { StartCombatDialog } from '../party/StartCombatDialog';
import { GridSettingsForm, mapPictureProblem, readImageSize } from './GridSettingsForm';
import { LocationTitle } from './LocationTitle';
import { MapBoard, type BoardFogTool, type BoardMarkTool, type BoardPlacementPreview } from './MapBoard';
import { MapCombatSidebar } from './MapCombatSidebar';
import { MapCropDialog } from './MapCropDialog';
import { MapFogPanel, type LightDraft } from './MapFogPanel';
import { DEFAULT_MARK_DRAFT, MapMarksPanel, type MarkToolDraft } from './MapMarksPanel';
import { MapRosterPanel } from './MapRosterPanel';
import { MapShelf } from './MapShelf';
import { MapTriggersPanel } from './MapTriggersPanel';
import { TokenInspector } from './TokenInspector';
import { toBoardMark } from './markView';
import { shelfSummary, toBoardTokens, type RosterDragPayload } from './tokenView';

/** Edits of the grid are sent once the hand rests, not on every keystroke. */
const SAVE_DELAY = 450;

const fileTitle = (file: File) =>
  file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, MAP_LIMITS.name) || 'Новая карта';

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
 * The master's maps of a party: the shelf of maps on the left, the open map with tokens on the
 * board, and the right panel with two tabs — Roster & Token inspector, and Map & Grid settings.
 */
export const MapEditorScreen: React.FC<{ partyId: string; onOpenSettings: () => void }> = ({
  partyId,
  onOpenSettings,
}) => {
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

const Editor: React.FC<{ party: PartyDto; onBack: () => void; onOpenSettings: () => void }> = ({
  party,
  onBack,
  onOpenSettings,
}) => {
  const maps = usePartyMaps(party.id);
  const pendingTransfers = usePendingTriggerTransfers(party.id);
  const unreadChat = useChatStore((s) => s.unread[party.id] ?? 0);
  const failed = useMapStore((s) => s.failed[party.id]);
  const undoDepth = useMapStore((s) => s.undoDepth[party.id] ?? 0);
  const redoDepth = useMapStore((s) => s.redoDepth[party.id] ?? 0);
  const userId = useSessionStore((s) => s.user?.id);
  const store = useMapStore.getState();

  const [openId, setOpenId] = useState<string | null>(null);
  const [leftTab, setLeftTab] = useState<'maps' | 'combat' | 'chat'>('maps');
  const [panelTab, setPanelTab] = useState<'tokens' | 'marks' | 'triggers' | 'fog' | 'map'>('tokens');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pickedHeroes, setPickedHeroes] = useState<string[]>([]);
  const [pendingPlacement, setPendingPlacement] = useState<RosterDragPayload | null>(null);
  const [selectBox, setSelectBox] = useState(false);
  const [dropMapId, setDropMapId] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ tokenId: string; nonce: number } | null>(null);
  const [focusPoint, setFocusPoint] = useState<{ x: number; y: number; nonce: number } | null>(null);
  const [title, setTitle] = useState<{ map: PartyMapDto; nonce: number } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [npcDialog, setNpcDialog] = useState<{ disposition: NpcDisposition } | null>(null);
  const [activeMarkToolId, setActiveMarkToolId] = useState<string | null>(null);
  const [markDraft, setMarkDraft] = useState<MarkToolDraft>(DEFAULT_MARK_DRAFT);
  const [selectedMarkId, setSelectedMarkId] = useState<string | null>(null);
  const [liveShape, setLiveShape] = useState<{ shape: 'circle' | 'cone' | 'line' | 'square'; x: number; y: number; dx: number; dy: number } | null>(null);
  const [selectedTriggerId, setSelectedTriggerId] = useState<string | null>(null);
  const [triggerDraw, setTriggerDraw] = useState(false);
  const [fogTool, setFogTool] = useState<BoardFogTool | null>(null);
  const [highlightedWallId, setHighlightedWallId] = useState<string | null>(null);
  const [wallSnap, setWallSnap] = useState(true);
  const [brushSize, setBrushSize] = useState(1);
  const [lightDraft, setLightDraft] = useState<LightDraft>({ brightFeet: 20, dimFeet: 20, color: '#f5d08a' });
  const [startCombatOpen, setStartCombatOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [loreOpen, setLoreOpen] = useState(false);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  // Keep latest walls/lights in refs so rapid clicks never clobber an in-flight async update.
  const latestWallsRef = useRef(maps?.[0]?.walls ?? []);
  const latestLightsRef = useRef(maps?.[0]?.lights ?? []);
  const [massDamageNpcs, setMassDamageNpcs] = useState<string[] | null>(null);
  const [followTurn, setFollowTurn] = useState(false);
  const newFile = useRef<HTMLInputElement>(null);
  const shiftHeldRef = useRef(false);

  const open = maps?.find((m) => m.id === openId) ?? maps?.[0] ?? null;
  const openRef = useRef(open);
  openRef.current = open;
  const combatRef = useRef(party.combat);
  combatRef.current = party.combat;

  useEffect(() => {
    latestWallsRef.current = open?.walls ?? [];
  }, [open?.id, open?.walls]);
  useEffect(() => {
    latestLightsRef.current = open?.lights ?? [];
  }, [open?.id, open?.lights]);

  // Track Shift for multi-placement of prop presets.
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => { if (e.key === 'Shift') shiftHeldRef.current = true; };
    const onUp = (e: KeyboardEvent) => { if (e.key === 'Shift') shiftHeldRef.current = false; };
    const onBlur = () => { shiftHeldRef.current = false; };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Automatically switch left sidebar to "Бой" when a new combat starts.
  const prevInCombat = useRef(Boolean(party.combat));
  useEffect(() => {
    const nowInCombat = Boolean(party.combat);
    if (nowInCombat && !prevInCombat.current) setLeftTab('combat');
    prevInCombat.current = nowInCombat;
  }, [party.combat]);

  // Optional camera follow on active combat turn (react only to turn change).
  const activeCombatantId = party.combat?.phase === 'active' ? party.combat.currentCombatantId : null;
  useEffect(() => {
    const combat = combatRef.current;
    const currentOpen = openRef.current;
    if (!followTurn || !activeCombatantId || !combat || !currentOpen) return;
    const combatant = combat.combatants.find((c) => c.id === activeCombatantId);
    if (!combatant) return;
    const tok = currentOpen.tokens.find((t) =>
      combatant.kind === 'hero' ? t.kind === 'hero' && t.heroId === combatant.refId : t.kind === 'npc' && t.npcId === combatant.refId,
    );
    if (tok) setFocus({ tokenId: tok.id, nonce: Date.now() });
  }, [followTurn, activeCombatantId]);

  // Clear tools, alignment, picking, selection when switching maps.
  useEffect(() => {
    setSelectedIds([]);
    setSelectedMarkId(null);
    setSelectedTriggerId(null);
    setTriggerDraw(false);
    setFogTool(null);
    setActiveMarkToolId(null);
    setPendingPlacement(null);
    setSelectBox(false);
    setLiveShape(null);
    useGridDraft.getState().setAligning(null);
    useGridDraft.getState().setPicking(null);
  }, [open?.id]);

  // Master Ctrl+Z undo & Ctrl+Shift+Z / Ctrl+Y redo (~50 steps).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && target.closest('input, textarea, select, [contenteditable]')) return;
      if ((event.ctrlKey || event.metaKey) && event.code === 'KeyZ') {
        event.preventDefault();
        if (event.shiftKey) void store.redo(party.id);
        else void store.undo(party.id);
      } else if ((event.ctrlKey || event.metaKey) && event.code === 'KeyY') {
        event.preventDefault();
        void store.redo(party.id);
      }
      if (event.key === 'Escape' && activeMarkToolId) setActiveMarkToolId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeMarkToolId, party.id, store]);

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

  const moveMapOrder = (map: PartyMapDto, by: -1 | 1) => {
    if (!maps) return;
    const ids = maps.map((m) => m.id);
    const from = ids.indexOf(map.id);
    const to = from + by;
    if (to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to]!, ids[from]!];
    void store.reorder(party.id, ids);
  };

  const placeAt = useCallback(
    async (payload: RosterDragPayload, cell?: MapCell) => {
      if (!open || payload.kind === 'heroes') return;
      const { columns, rows } = mapCells(open, open.grid);
      const size = payload.kind === 'prop' ? Math.min(payload.size ?? 1, columns, rows) : 1;
      const anchor = cell ?? open.entry ?? { x: Math.floor(columns / 2), y: Math.floor(rows / 2) };
      const x = Math.max(0, Math.min(columns - size, anchor.x));
      const y = Math.max(0, Math.min(rows - size, anchor.y));
      const created = await store.placeToken(
        party.id,
        open.id,
        payload.kind === 'hero'
          ? { kind: 'hero', heroId: payload.heroId, x, y }
          : payload.kind === 'npc'
            ? { kind: 'npc', npcId: payload.npcId, x, y }
            : { kind: 'prop', label: payload.label, icon: payload.icon, size, x, y },
      );
      if (created) {
        setSelectedIds([created.id]);
        setFocus({ tokenId: created.id, nonce: Date.now() });
      }
    },
    [open, party.id, store],
  );

  const moveHeroesToMap = useCallback(
    async (heroIds: string[], targetMapId: string, cell?: MapCell) => {
      if (!maps || heroIds.length === 0) return;
      const target = maps.find((m) => m.id === targetMapId);
      if (!target) return;
      const { columns, rows } = mapCells(target, target.grid);
      const anchor = cell ?? target.entry ?? { x: Math.floor(columns / 2), y: Math.floor(rows / 2) };

      const toTransfer: string[] = [];
      const toPlace: string[] = [];
      const toMoveHere: string[] = [];
      for (const hid of heroIds) {
        const found = maps.flatMap((m) => m.tokens.map((t) => ({ mapId: m.id, token: t }))).find(
          (entry) => entry.token.kind === 'hero' && entry.token.heroId === hid,
        );
        if (!found) {
          toPlace.push(hid);
        } else if (found.mapId === targetMapId) {
          if (cell) toMoveHere.push(found.token.id);
        } else {
          toTransfer.push(found.token.id);
        }
      }

      if (toTransfer.length > 0) {
        const transferred = await store.transferTokens(party.id, toTransfer, targetMapId);
        // When dropped onto a specific cell (or gathering the whole party), place them cleanly around anchor without stacking.
        if (cell && transferred) {
          for (let i = 0; i < transferred.length; i++) {
            const x = Math.max(0, Math.min(columns - 1, anchor.x + (i % 3)));
            const y = Math.max(0, Math.min(rows - 1, anchor.y + Math.floor(i / 3)));
            await store.moveToken(party.id, targetMapId, transferred[i]!.id, { x, y }, [{ x, y }]);
          }
        }
      }
      const baseOffset = cell ? toTransfer.length : 0;
      for (let i = 0; i < toMoveHere.length; i++) {
        const offset = baseOffset + i;
        const x = Math.max(0, Math.min(columns - 1, anchor.x + (offset % 3)));
        const y = Math.max(0, Math.min(rows - 1, anchor.y + Math.floor(offset / 3)));
        await store.moveToken(party.id, targetMapId, toMoveHere[i]!, { x, y }, [{ x, y }]);
      }
      for (let i = 0; i < toPlace.length; i++) {
        const offset = baseOffset + toMoveHere.length + i;
        const x = Math.max(0, Math.min(columns - 1, anchor.x + (offset % 3)));
        const y = Math.max(0, Math.min(rows - 1, anchor.y + Math.floor(offset / 3)));
        await store.placeToken(party.id, targetMapId, { kind: 'hero', heroId: toPlace[i]!, x, y });
      }

      const movedCount = toTransfer.length + toPlace.length + toMoveHere.length;
      if (movedCount > 0 && !cell) {
        toast.success(
          movedCount === 1
            ? `Фишка перенесена на «${target.name}»`
            : `Перенесено героев: ${movedCount} → «${target.name}»`,
        );
      }
    },
    [maps, party.id, store],
  );

  const onDropItem = useCallback(
    (raw: string, cell: MapCell) => {
      try {
        const payload = JSON.parse(raw) as RosterDragPayload;
        if (payload.kind === 'heroes') {
          if (open) {
            void moveHeroesToMap(payload.heroIds, open.id, cell);
            setPickedHeroes([]);
          }
          return;
        }
        void placeAt(payload, cell);
      } catch {
        // Ignore unrelated drags.
      }
    },
    [moveHeroesToMap, open, placeAt],
  );

  const onDropOnShelf = useCallback(
    (raw: string, targetMapId: string) => {
      try {
        const payload = JSON.parse(raw) as RosterDragPayload;
        if (payload.kind === 'heroes') {
          void moveHeroesToMap(payload.heroIds, targetMapId);
          setPickedHeroes([]);
          return;
        }
        if (payload.kind === 'hero') {
          void moveHeroesToMap([payload.heroId], targetMapId);
          setPickedHeroes((prev) => prev.filter((id) => id !== payload.heroId));
          return;
        }
        if (payload.kind === 'npc' && maps) {
          const target = maps.find((m) => m.id === targetMapId);
          if (!target) return;
          const existing = maps
            .flatMap((m) => m.tokens.map((t) => ({ mapId: m.id, token: t })))
            .find((e) => e.token.kind === 'npc' && e.token.npcId === payload.npcId);
          if (existing && existing.mapId !== targetMapId) {
            void store.transferTokens(party.id, [existing.token.id], targetMapId).then(() => {
              toast.success(`Фишка перенесена на «${target.name}»`);
            });
          } else if (!existing) {
            const { columns, rows } = mapCells(target, target.grid);
            const anchor = target.entry ?? { x: Math.floor(columns / 2), y: Math.floor(rows / 2) };
            void store.placeToken(party.id, targetMapId, {
              kind: 'npc',
              npcId: payload.npcId,
              x: Math.max(0, Math.min(columns - 1, anchor.x)),
              y: Math.max(0, Math.min(rows - 1, anchor.y)),
            });
          }
        }
      } catch {
        // Ignore unrelated drags.
      }
    },
    [maps, moveHeroesToMap, party.id, store],
  );

  const onTransfer = useCallback(
    async (tokenIds: string[], targetMapId: string) => {
      if (!open || targetMapId === open.id || tokenIds.length === 0) return;
      const moved = await store.transferTokens(party.id, tokenIds, targetMapId);
      if (moved && moved.length > 0) {
        const target = maps?.find((m) => m.id === targetMapId);
        toast.success(
          moved.length === 1
            ? `Фишка перенесена на «${target?.name ?? 'карту'}»`
            : `Перенесено фишек: ${moved.length} → «${target?.name ?? 'карту'}»`,
        );
        setSelectedIds([]);
      }
    },
    [maps, open, party.id, store],
  );

  const selectedTokens = useMemo(
    () => (open ? open.tokens.filter((t) => selectedIds.includes(t.id)) : []),
    [open, selectedIds],
  );
  const selectedMark = useMemo(
    () => (open && selectedMarkId ? (open.marks.find((m) => m.id === selectedMarkId) ?? null) : null),
    [open, selectedMarkId],
  );

  // Tokens caught inside the live-drawn or selected shape template (for AoE highlighting & MassDamageDialog).
  const hitTokenIds = useMemo(() => {
    if (!open) return [];
    const creatures = open.tokens.filter((t) => t.kind !== 'prop');
    if (liveShape && Math.hypot(liveShape.dx, liveShape.dy) >= 8) {
      return tokensInShape(
        creatures,
        {
          shape: liveShape.shape,
          x: liveShape.x,
          y: liveShape.y,
          dx: liveShape.dx,
          dy: liveShape.dy,
          strokeWidth: markDraft.strokeWidth,
        },
        open.grid,
      );
    }
    if (!selectedMark || selectedMark.kind !== 'shape' || !('shape' in selectedMark.data)) return [];
    return tokensInShape(
      creatures,
      {
        shape: selectedMark.data.shape,
        x: selectedMark.x,
        y: selectedMark.y,
        dx: selectedMark.data.dx,
        dy: selectedMark.data.dy,
        strokeWidth: selectedMark.data.strokeWidth,
      },
      open.grid,
    );
  }, [open, liveShape, markDraft.strokeWidth, selectedMark]);

  const hitCombatNpcIds = useMemo(() => {
    if (!open || !party.combat || hitTokenIds.length === 0) return [];
    const inFight = new Set(party.combat.combatants.filter((c) => c.kind === 'npc').map((c) => c.refId));
    return open.tokens
      .filter((t) => hitTokenIds.includes(t.id) && t.kind === 'npc' && t.npcId && inFight.has(t.npcId))
      .map((t) => t.npcId!);
  }, [open, party.combat, hitTokenIds]);

  const placementPreview = useMemo<BoardPlacementPreview | null>(() => {
    if (!pendingPlacement || pendingPlacement.kind === 'heroes') return null;
    if (pendingPlacement.kind === 'hero') {
      const hero = party.heroes.find((h) => h.id === pendingPlacement.heroId);
      if (!hero) return null;
      return {
        name: hero.name,
        side: 'hero',
        size: 1,
        image: hero.portrait ? assetUrl(hero.portrait) : undefined,
      };
    }
    if (pendingPlacement.kind === 'npc') {
      const npc = (party.npcs ?? []).find((n) => n.id === pendingPlacement.npcId);
      if (!npc) return null;
      return {
        name: npc.name,
        side: npc.disposition === 'friendly' ? 'ally' : 'enemy',
        size: 1,
        image: npc.portraitAssetId ? assetUrl(npc.portraitAssetId) : undefined,
      };
    }
    return {
      name: pendingPlacement.label,
      side: 'prop',
      size: pendingPlacement.size ?? 1,
      icon: pendingPlacement.icon,
    };
  }, [party.heroes, party.npcs, pendingPlacement]);

  const activeMarkTool: BoardMarkTool | null = activeMarkToolId
    ? {
        kind: markDraft.kind,
        shape: markDraft.shape,
        icon: markDraft.icon,
        label: markDraft.label,
        size: markDraft.size,
        color: markDraft.color,
        strokeWidth: markDraft.strokeWidth,
        opacity: markDraft.opacity,
      }
    : null;

  return (
    <SettingScope setting={party.setting} className="flex h-screen flex-col overflow-hidden bg-bg">
      <header className="flex shrink-0 items-center gap-3 border-b border-line/70 bg-bg/80 px-4 py-2">
        <Button variant="ghost" size="sm" icon={<IconPrev width={16} height={16} />} onClick={onBack}>
          К столу
        </Button>
        <h1 className="ui-display truncate text-lg">Карты · {party.name}</h1>
        <span className="flex-1" />
        {undoDepth > 0 && (
          <Button size="sm" variant="ghost" onClick={() => void store.undo(party.id)} title="Отменить (Ctrl+Z)">
            Отменить ({undoDepth})
          </Button>
        )}
        {redoDepth > 0 && (
          <Button size="sm" variant="ghost" onClick={() => void store.redo(party.id)} title="Повторить (Ctrl+Shift+Z)">
            Повторить ({redoDepth})
          </Button>
        )}
        {open && (
          <>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setLeftOpen((v) => !v)}
              title={leftOpen ? 'Свернуть левую панель' : 'Показать левую панель'}
            >
              {leftOpen ? '◧' : '◨'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setNotesOpen(true)}
              title="Заметки мастера (видны только вам)"
            >
              Заметки
            </Button>
            {party.lore && (
              <Button size="sm" variant="ghost" onClick={() => setLoreOpen(true)} title="Летопись партии">
                Летопись
              </Button>
            )}
            {party.sessionStartedAt && !party.combat && (
              <Button size="sm" variant="primary" onClick={() => setStartCombatOpen(true)}>
                Начать бой
              </Button>
            )}
            {party.combat && (
              <Button
                size="sm"
                variant={followTurn ? 'primary' : 'ghost'}
                onClick={() => setFollowTurn((v) => !v)}
                title="Камера следует за тем, чей ход"
              >
                За ходом
              </Button>
            )}
            <Button
              size="sm"
              variant={selectBox ? 'primary' : 'ghost'}
              onClick={() => {
                setActiveMarkToolId(null);
                setSelectBox((v) => !v);
              }}
              title="Выделение группы фишек рамкой (также Ctrl+перетаскивание и Shift+клик)"
            >
              Рамка{selectedIds.length > 1 ? ` (${selectedIds.length})` : ''}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                void store.showTitle(party.id, open.id);
                setTitle({ map: open, nonce: Date.now() });
              }}
            >
              Показать титр
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setRightOpen((v) => !v)}
              title={rightOpen ? 'Свернуть правую панель' : 'Показать правую панель'}
            >
              {rightOpen ? '◨' : '◧'}
            </Button>
          </>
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
          {leftOpen && (
          <div
            className={`flex shrink-0 flex-col border-r border-line/70 bg-surface/90 ${
              leftTab === 'chat' ? 'w-[18rem]' : 'w-[15.5rem]'
            }`}
          >
            <div className="border-b border-line/60 px-2.5 pt-2.5">
              <Tabs
                label="Левая панель карты"
                value={leftTab}
                onChange={(v) => setLeftTab(v as 'maps' | 'combat' | 'chat')}
                items={[
                  { id: 'maps', label: 'Карты', count: maps.length },
                  {
                    id: 'combat',
                    label: party.combat ? 'Бой ●' : 'Бой',
                    count: party.combat ? party.combat.combatants.length : undefined,
                  },
                  {
                    id: 'chat',
                    label: 'Чат',
                    count: unreadChat > 0 ? unreadChat : undefined,
                  },
                ]}
              />
            </div>
            {leftTab === 'maps' ? (
              <MapShelf
                className="min-h-0 flex-1 !w-full !border-r-0"
                maps={maps.map((m) => ({
                  id: m.id,
                  name: m.name,
                  inCombat: party.combat?.mapId === m.id,
                  thumb: m.imageAssetId ? (
                    <img src={assetUrl(m.imageAssetId)} alt="" loading="lazy" />
                  ) : (
                    <span className="ui-shelf__missing">нет картинки</span>
                  ),
                  ...shelfSummary(m, party),
                }))}
                openId={open!.id}
                dropId={dropMapId}
                onOpen={setOpenId}
                onDragHover={setDropMapId}
                onDropPayload={onDropOnShelf}
                onAdd={maps.length < MAP_LIMITS.perParty ? () => newFile.current?.click() : undefined}
              />
            ) : leftTab === 'combat' ? (
              (() => {
                const combatMap =
                  (party.combat?.mapId ? maps.find((m) => m.id === party.combat!.mapId) : null) ?? open!;
                return (
              <MapCombatSidebar
                party={party}
                trackSpeed={combatMap.grid.trackSpeed !== false}
                onToggleTrackSpeed={(trackSpeed) => {
                  useGridDraft.getState().setDraft(combatMap.id, null);
                  void store.update(party.id, combatMap.id, { grid: { ...combatMap.grid, trackSpeed } });
                }}
                onStartCombat={() => setStartCombatOpen(true)}
                onMassDamage={() => setMassDamageNpcs([])}
                onFocusCombatant={(combatant) => {
                  for (const m of maps) {
                    const tok = m.tokens.find((t) =>
                      combatant.kind === 'hero'
                        ? t.kind === 'hero' && t.heroId === combatant.refId
                        : t.kind === 'npc' && t.npcId === combatant.refId,
                    );
                    if (tok) {
                      if (m.id !== open!.id) setOpenId(m.id);
                      setSelectedIds([tok.id]);
                      setFocus({ tokenId: tok.id, nonce: Date.now() });
                      break;
                    }
                  }
                }}
              />
                );
              })()
            ) : (
              <MapTableSidebar party={party} userId={userId} />
            )}
          </div>
          )}
          <MapCanvas
            key={open!.id}
            party={party}
            map={open!}
            userId={userId}
            selectedIds={selectedIds}
            onSelectionChange={setSelectedIds}
            selectBox={selectBox}
            focus={focus}
            focusPoint={focusPoint}
            onDragOverMap={setDropMapId}
            onTransfer={(ids, targetId) => void onTransfer(ids, targetId)}
            onMoveGroup={async (moves) => {
              if (!open) return;
              for (const m of moves) {
                await store.moveToken(party.id, open.id, m.id, m.to, m.path, true);
              }
            }}
            onDeleteSelected={() => {
              if (!open) return;
              if (panelTab === 'marks' && selectedMarkId) {
                void store.removeMark(party.id, selectedMarkId).then((ok) => {
                  if (ok) setSelectedMarkId(null);
                });
                return;
              }
              if (panelTab === 'triggers' && selectedTriggerId) {
                void store.removeTrigger(party.id, selectedTriggerId).then((ok) => {
                  if (ok) setSelectedTriggerId(null);
                });
                return;
              }
              if (selectedIds.length > 0) {
                const ids = [...selectedIds];
                setSelectedIds([]);
                for (const id of ids) void store.removeToken(party.id, id);
              }
            }}
            onDropItem={onDropItem}
            placement={placementPreview}
            onPlaceAt={(cell) => {
              if (!pendingPlacement) return;
              const payload = pendingPlacement;
              if (!(payload.kind === 'prop' && shiftHeldRef.current)) {
                setPendingPlacement(null);
              }
              void placeAt(payload, cell);
            }}
            onCancelPlacement={() => setPendingPlacement(null)}
            markTool={activeMarkTool}
            onCancelMarkTool={() => setActiveMarkToolId(null)}
            selectedTriggerId={selectedTriggerId}
            triggerDraw={triggerDraw}
            onTriggerClick={(id) => {
              setSelectedTriggerId(id);
              setPanelTab('triggers');
            }}
            onMoveTrigger={(triggerId, to) => {
              void store.updateTrigger(party.id, triggerId, { x: to.x, y: to.y });
            }}
            onTriggerDrawComplete={async (rect) => {
              setTriggerDraw(false);
              const created = await store.createTrigger(party.id, open!.id, {
                name: `Триггер ${open!.triggers.length + 1}`,
                ...rect,
                actions: [],
                repeat: false,
              });
              if (created) {
                setSelectedTriggerId(created.id);
                setPanelTab('triggers');
              }
            }}
            onCancelTriggerDraw={() => setTriggerDraw(false)}
            fogTool={fogTool}
            exploredOverlay={panelTab === 'fog' || Boolean(fogTool) ? (open!.exploredOverlay ?? null) : null}
            highlightedWallId={highlightedWallId}
            onWallComplete={(wall) => {
              if (!open) return;
              const next = [
                ...latestWallsRef.current,
                { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, ...wall, open: wall.kind === 'door' ? false : undefined },
              ];
              latestWallsRef.current = next;
              void store.update(party.id, open.id, { walls: next });
            }}
            onToggleDoor={(wallId) => {
              if (!open) return;
              const next = latestWallsRef.current.map((w) => (w.id === wallId ? { ...w, open: !w.open } : w));
              latestWallsRef.current = next;
              void store.update(party.id, open.id, { walls: next });
            }}
            onRemoveWall={(wallId) => {
              if (!open) return;
              const next = latestWallsRef.current.filter((w) => w.id !== wallId);
              latestWallsRef.current = next;
              void store.update(party.id, open.id, { walls: next });
            }}
            onPlaceLight={(at) => {
              if (!open) return;
              const next = [
                ...latestLightsRef.current,
                {
                  id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                  kind: 'light' as const,
                  x: at.x,
                  y: at.y,
                  brightFeet: lightDraft.brightFeet,
                  dimFeet: lightDraft.dimFeet,
                  color: lightDraft.color,
                },
              ];
              latestLightsRef.current = next;
              void store.update(party.id, open.id, { lights: next });
            }}
            onMoveLight={(lightId, to) => {
              if (!open) return;
              const next = latestLightsRef.current.map((l) => (l.id === lightId ? { ...l, x: to.x, y: to.y } : l));
              latestLightsRef.current = next;
              void store.update(party.id, open.id, { lights: next });
            }}
            onPlaceDarkness={(zone) => {
              if (!open) return;
              const next = [
                ...latestLightsRef.current,
                {
                  id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                  kind: 'darkness' as const,
                  x: zone.x,
                  y: zone.y,
                  brightFeet: zone.radiusFeet,
                  dimFeet: 0,
                  color: '#8a7be0',
                },
              ];
              latestLightsRef.current = next;
              void store.update(party.id, open.id, { lights: next });
            }}
            onRemoveLight={(lightId) => {
              if (!open) return;
              const next = latestLightsRef.current.filter((l) => l.id !== lightId);
              latestLightsRef.current = next;
              void store.update(party.id, open.id, { lights: next });
            }}
            onBrushFog={(cells, mode) => {
              if (!open) return;
              void store.brushFog(party.id, open.id, { cells, mode });
            }}
            onCancelFogTool={() => setFogTool(null)}
            selectedMarkId={selectedMarkId}
            highlightedIds={hitTokenIds}
            onMarkClick={(mark) => {
              setSelectedMarkId(mark.id);
              setPanelTab('marks');
            }}
            onPlaceMarkAt={async (at) => {
              const created =
                markDraft.kind === 'icon'
                  ? await store.createMark(party.id, open!.id, {
                      kind: 'icon',
                      x: at.x,
                      y: at.y,
                      data: { icon: markDraft.icon, color: markDraft.color, size: markDraft.size },
                      hidden: markDraft.hidden,
                    })
                  : await store.createMark(party.id, open!.id, {
                      kind: 'label',
                      x: at.x,
                      y: at.y,
                      data: { text: markDraft.label.trim() || 'Пометка', color: markDraft.color, size: markDraft.size },
                      hidden: markDraft.hidden,
                    });
              if (created) setSelectedMarkId(created.id);
            }}
            onDrawComplete={async (points) => {
              const first = points[0]!;
              const created = await store.createMark(party.id, open!.id, {
                kind: 'drawing',
                x: first.x,
                y: first.y,
                data: { points, color: markDraft.color, strokeWidth: markDraft.strokeWidth },
                hidden: markDraft.hidden,
              });
              if (created) setSelectedMarkId(created.id);
            }}
            onShapeComplete={async (shape) => {
              const created = await store.createMark(party.id, open!.id, {
                kind: 'shape',
                x: shape.x,
                y: shape.y,
                data: {
                  shape: shape.shape,
                  dx: shape.dx,
                  dy: shape.dy,
                  color: markDraft.color,
                  opacity: markDraft.opacity,
                  strokeWidth: markDraft.strokeWidth,
                },
                hidden: markDraft.hidden,
              });
              if (created) setSelectedMarkId(created.id);
            }}
            onLiveShapeChange={setLiveShape}
          />
          {rightOpen && (
          <aside className="ui-scroll flex w-[21rem] shrink-0 flex-col gap-4 overflow-y-auto border-l border-line/70 bg-surface/90 px-4 py-4">
            <Tabs
              label="Панель карты"
              value={panelTab}
              onChange={(v) => {
                setPanelTab(v as 'tokens' | 'marks' | 'triggers' | 'fog' | 'map');
                setSelectBox(false);
                setPendingPlacement(null);
                if (v !== 'marks') setActiveMarkToolId(null);
                if (v !== 'triggers') setTriggerDraw(false);
                if (v !== 'fog') setFogTool(null);
                if (v !== 'map') {
                  useGridDraft.getState().setAligning(null);
                  useGridDraft.getState().setPicking(null);
                }
              }}
              items={[
                {
                  id: 'tokens',
                  title: 'Фишки',
                  label: <GameIcon name="crossed-swords" kind="item" size={18} />,
                },
                {
                  id: 'marks',
                  title: 'Пометки',
                  label: <GameIcon name="feather" kind="item" size={18} />,
                },
                {
                  id: 'triggers',
                  title: 'Триггеры',
                  label: <GameIcon name="power-lightning" kind="item" size={18} />,
                },
                {
                  id: 'fog',
                  title: 'Туман войны',
                  label: <GameIcon name="all-seeing-eye" kind="item" size={18} />,
                },
                {
                  id: 'map',
                  title: 'Карта',
                  label: <GameIcon name="compass" kind="item" size={18} />,
                },
              ]}
            />
            {panelTab === 'tokens' ? (
              <div className="flex flex-col gap-4">
                {selectedTokens.length === 1 && (
                  <TokenInspector
                    party={party}
                    token={selectedTokens[0]!}
                    attachedLight={open!.lights.find((l) => l.tokenId === selectedTokens[0]!.id) ?? null}
                    onSetAttachedLight={(preset) => {
                      const tok = selectedTokens[0]!;
                      const rest = open!.lights.filter((l) => l.tokenId !== tok.id);
                      if (!preset) {
                        void store.update(party.id, open!.id, { lights: rest });
                        return;
                      }
                      const cx = Math.round(open!.grid.offsetX + (tok.x + tok.size / 2) * open!.grid.cell);
                      const cy = Math.round(open!.grid.offsetY + (tok.y + tok.size / 2) * open!.grid.cell);
                      void store.update(party.id, open!.id, {
                        lights: [
                          ...rest,
                          {
                            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                            kind: 'light',
                            x: cx,
                            y: cy,
                            brightFeet: preset.brightFeet,
                            dimFeet: preset.dimFeet,
                            color: preset.color,
                            tokenId: tok.id,
                          },
                        ],
                      });
                    }}
                    onRemoved={() => setSelectedIds([])}
                  />
                )}
                {selectedTokens.length > 1 && (
                  <section className="flex flex-col gap-2 rounded border border-line/70 bg-inset/50 p-3">
                    <div className="text-xs font-medium text-ink">Выделено фишек: {selectedTokens.length}</div>
                    <p className="text-xs text-ink-faint">
                      Перетащите любую выделенную фишку по карте или на миниатюру другой карты слева. Клавиша Delete удаляет выделенные.
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          const anyVisible = selectedTokens.some((t) => !t.hidden);
                          for (const t of selectedTokens) void store.updateToken(party.id, t.id, { hidden: anyVisible });
                        }}
                      >
                        {selectedTokens.some((t) => !t.hidden) ? 'Скрыть все' : 'Показать все'}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => {
                          const ids = selectedTokens.map((t) => t.id);
                          setSelectedIds([]);
                          for (const id of ids) void store.removeToken(party.id, id);
                        }}
                      >
                        Убрать с карты
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>
                        Снять выделение
                      </Button>
                    </div>
                  </section>
                )}
                <MapRosterPanel
                  party={party}
                  maps={maps}
                  openMap={open!}
                  pickedHeroes={pickedHeroes}
                  onPickedHeroesChange={setPickedHeroes}
                  onGatherParty={() => {
                    if (!open || party.heroes.length === 0) return;
                    const { columns, rows } = mapCells(open, open.grid);
                    const anchor = open.entry ?? { x: Math.floor(columns / 2), y: Math.floor(rows / 2) };
                    void moveHeroesToMap(
                      party.heroes.map((h) => h.id),
                      open.id,
                      anchor,
                    ).then(() => toast.success(`Весь отряд собран на «${open.name}»`));
                  }}
                  onPlace={(payload) => {
                    setActiveMarkToolId(null);
                    setSelectBox(false);
                    setPendingPlacement(payload);
                  }}
                  onRemoveToken={(tokenId) => {
                    void store.removeToken(party.id, tokenId);
                    setSelectedIds((prev) => prev.filter((id) => id !== tokenId));
                  }}
                  onToggleHidden={(tokenId, hidden) => void store.updateToken(party.id, tokenId, { hidden })}
                  onFocusToken={(mapId, tokenId) => {
                    if (mapId !== open!.id) setOpenId(mapId);
                    setSelectedIds([tokenId]);
                    setFocus({ tokenId, nonce: Date.now() });
                  }}
                  onCreateNpc={(disposition) => setNpcDialog({ disposition })}
                />
              </div>
            ) : panelTab === 'marks' ? (
              <MapMarksPanel
                partyId={party.id}
                marks={open!.marks}
                activeToolId={activeMarkToolId}
                draft={markDraft}
                selectedMark={selectedMark}
                hitCount={hitTokenIds.length}
                onMassDamage={hitCombatNpcIds.length > 0 ? () => setMassDamageNpcs(hitCombatNpcIds) : undefined}
                onSelectTool={(toolId, next) => {
                  setSelectBox(false);
                  setPendingPlacement(null);
                  setActiveMarkToolId(toolId);
                  if (next) setMarkDraft((d) => ({ ...d, ...next }));
                }}
                onDraftChange={(patch) => setMarkDraft((d) => ({ ...d, ...patch }))}
                onSelectMark={setSelectedMarkId}
                onFocusMark={(mark) => setFocusPoint({ x: mark.x, y: mark.y, nonce: Date.now() })}
              />
            ) : panelTab === 'triggers' ? (
              <MapTriggersPanel
                partyId={party.id}
                maps={maps}
                openMap={open!}
                drawing={triggerDraw}
                onToggleDrawing={() => {
                  setSelectBox(false);
                  setActiveMarkToolId(null);
                  setPendingPlacement(null);
                  setTriggerDraw((v) => !v);
                }}
                selectedId={selectedTriggerId}
                onSelect={setSelectedTriggerId}
              />
            ) : panelTab === 'fog' ? (
              <MapFogPanel
                openMap={open!}
                setting={party.setting}
                activeTool={fogTool}
                snap={wallSnap}
                brushSize={brushSize}
                lightDraft={lightDraft}
                onSelectTool={(tool) => {
                  setSelectBox(false);
                  setActiveMarkToolId(null);
                  setPendingPlacement(null);
                  setTriggerDraw(false);
                  setFogTool(tool);
                }}
                onSnapChange={setWallSnap}
                onBrushSizeChange={setBrushSize}
                onLightDraftChange={(patch) => setLightDraft((d) => ({ ...d, ...patch }))}
                onFogChange={(patch) => void store.update(party.id, open!.id, { fog: { ...open!.fog, ...patch } })}
                onToggleDoor={(wallId) => {
                  const next = open!.walls.map((w) => (w.id === wallId ? { ...w, open: !w.open } : w));
                  void store.update(party.id, open!.id, { walls: next });
                }}
                onHoverWall={setHighlightedWallId}
                onRemoveWall={(wallId) =>
                  void store.update(party.id, open!.id, { walls: open!.walls.filter((w) => w.id !== wallId) })
                }
                onRemoveLight={(lightId) =>
                  void store.update(party.id, open!.id, { lights: open!.lights.filter((l) => l.id !== lightId) })
                }
                onClearWalls={() => void store.update(party.id, open!.id, { walls: [] })}
                onClearLights={() => void store.update(party.id, open!.id, { lights: [] })}
                onResetFog={() => {
                  void store.resetFog(party.id, open!.id).then((ok) => {
                    if (ok) toast.success('Исследованный туман сброшен');
                  });
                }}
              />
            ) : (
              <MapSettings
                key={`settings-${open!.id}`}
                partyId={party.id}
                setting={party.setting}
                map={open!}
                index={maps.indexOf(open!)}
                total={maps.length}
                onMove={(by) => moveMapOrder(open!, by)}
                onDuplicate={async () => {
                  const copy = await store.duplicate(party.id, open!.id);
                  if (copy) setOpenId(copy.id);
                }}
                onDelete={() => setConfirmDelete(true)}
              />
            )}
          </aside>
          )}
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
      {npcDialog && (
        <NpcDialog
          open
          partyId={party.id}
          setting={party.setting}
          coc={party.rules === 'coc7'}
          disposition={npcDialog.disposition}
          onClose={() => setNpcDialog(null)}
        />
      )}
      {startCombatOpen && open && (
        <StartCombatDialog
          open
          party={party}
          map={open}
          onClose={() => setStartCombatOpen(false)}
        />
      )}
      {massDamageNpcs && (
        <MassDamageDialog
          open
          party={party}
          initialNpcIds={massDamageNpcs.length > 0 ? massDamageNpcs : undefined}
          onClose={() => setMassDamageNpcs(null)}
        />
      )}
      {pendingTransfers.length > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex flex-col items-center gap-2 px-4">
          {pendingTransfers.map((req) => (
            <div
              key={req.id}
              className="pointer-events-auto flex max-w-xl items-center gap-3 rounded-lg border border-frame-bright bg-surface/95 px-4 py-2.5 shadow-xl backdrop-blur"
            >
              <div className="min-w-0 flex-1 text-xs text-ink">
                <strong>{req.heroName}</strong> вошёл в триггер «{req.triggerName}» → перенести на{' '}
                <strong>«{req.targetMapName}»</strong>?
              </div>
              <Button
                size="sm"
                variant="primary"
                onClick={async () => {
                  store.dismissPendingTransfer(party.id, req.id);
                  await store.transferTokens(party.id, [req.tokenId], req.targetMapId);
                  toast.success(`Фишка перенесена на «${req.targetMapName}»`);
                }}
              >
                Перенести
              </Button>
              <Button size="sm" variant="ghost" onClick={() => store.dismissPendingTransfer(party.id, req.id)}>
                Отклонить
              </Button>
            </div>
          ))}
        </div>
      )}
      {title && (
        <LocationTitle
          key={title.nonce}
          setting={party.setting}
          title={title.map.name}
          subtitle={title.map.subtitle || undefined}
          onEnd={() => setTitle(null)}
        />
      )}
      <MasterNotesDialog open={notesOpen} party={party} onClose={() => setNotesOpen(false)} />
      <LoreDialog open={loreOpen} party={party} onClose={() => setLoreOpen(false)} />
    </SettingScope>
  );
};

const MapTableSidebar: React.FC<{ party: PartyDto; userId: string | undefined }> = ({ party, userId }) => {
  const [tab, setTab] = useState<'chat' | 'dice' | 'seats'>('chat');
  const [diceOpen, setDiceOpen] = useState(false);
  const [callRollOpen, setCallRollOpen] = useState(false);
  const unread = useChatStore((s) => s.unread[party.id] ?? 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col px-2.5 pb-2.5 pt-2">
      <Tabs
        label="Стол"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'chat', label: 'Чат', count: unread > 0 ? unread : undefined },
          { id: 'dice', label: 'Кубы' },
          { id: 'seats', label: 'За столом', count: party.members.length },
        ]}
      />
      <div className="mt-2.5 flex min-h-0 flex-1 flex-col">
        {tab === 'chat' ? (
          <ChatPanel party={party} userId={userId} />
        ) : tab === 'dice' ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant="secondary" className="flex-1" onClick={() => setDiceOpen(true)}>
                Кубы
              </Button>
              {party.sessionStartedAt && (
                <Button size="sm" variant="ghost" className="flex-1" onClick={() => setCallRollOpen(true)}>
                  Попросить бросок
                </Button>
              )}
            </div>
            <DiceLog party={party} userId={userId} />
          </div>
        ) : (
          <div className="ui-scroll -mr-1 min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
            {party.members.map((member) => (
              <div key={member.userId} className="ui-party-row flex items-center gap-2.5 px-1.5 py-1.5">
                <span
                  className={cx(
                    'ui-display relative grid h-8 w-8 shrink-0 place-items-center rounded-full bg-inset text-xs',
                    member.online ? 'text-frame-bright' : 'text-ink-faint',
                  )}
                  title={member.online ? 'В сети' : 'Не в сети'}
                >
                  {member.displayName.charAt(0).toUpperCase()}
                  <span
                    aria-hidden
                    className={cx(
                      'absolute -bottom-px -right-px h-2.5 w-2.5 rounded-full border-2 border-bg-deep',
                      member.online ? 'bg-success shadow-[0_0_6px_rgb(var(--c-success)/0.8)]' : 'bg-ink-faint/50',
                    )}
                  />
                </span>
                <span className={cx('min-w-0 flex-1', !member.online && 'opacity-60')}>
                  <span className="sr-only">{member.online ? 'В сети: ' : 'Не в сети: '}</span>
                  <span className="block truncate text-xs text-ink">
                    {member.displayName}
                    {member.userId === userId && <span className="text-ink-faint"> · вы</span>}
                  </span>
                  <span className="block truncate text-[11px] text-ink-faint">
                    {member.role === 'master'
                      ? 'мастер'
                      : party.heroes
                          .filter((hero) => hero.ownerId === member.userId)
                          .map((hero) => hero.name)
                          .join(', ') || 'без героя'}
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
      {diceOpen && <MasterDiceDialog open party={party} onClose={() => setDiceOpen(false)} />}
      {callRollOpen && <RollCallDialog open party={party} onClose={() => setCallRollOpen(false)} />}
    </div>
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
const MapCanvas: React.FC<{
  party: PartyDto;
  map: PartyMapDto;
  userId: string | undefined;
  selectedIds: string[];
  onSelectionChange: (ids: string[]) => void;
  selectBox: boolean;
  focus: { tokenId: string; nonce: number } | null;
  focusPoint?: { x: number; y: number; nonce: number } | null;
  onDragOverMap: (mapId: string | null) => void;
  onTransfer: (tokenIds: string[], mapId: string) => void;
  onMoveGroup?: (moves: { id: string; to: MapCell; path: MapCell[] }[]) => void;
  onDeleteSelected?: () => void;
  onDropItem: (payload: string, cell: MapCell) => void;
  placement: BoardPlacementPreview | null;
  onPlaceAt: (cell: MapCell) => void;
  onCancelPlacement: () => void;
  markTool: BoardMarkTool | null;
  onCancelMarkTool: () => void;
  selectedTriggerId: string | null;
  triggerDraw: boolean;
  onTriggerClick: (id: string) => void;
  onMoveTrigger?: (triggerId: string, to: MapCell) => void;
  onTriggerDrawComplete: (rect: { x: number; y: number; width: number; height: number }) => void;
  onCancelTriggerDraw: () => void;
  fogTool: BoardFogTool | null;
  exploredOverlay?: PartyMapDto['exploredOverlay'] | null;
  highlightedWallId?: string | null;
  onWallComplete: (wall: { x1: number; y1: number; x2: number; y2: number; kind: 'wall' | 'door' }) => void;
  onToggleDoor: (wallId: string) => void;
  onRemoveWall: (wallId: string) => void;
  onPlaceLight: (at: { x: number; y: number }) => void;
  onMoveLight?: (lightId: string, to: { x: number; y: number }) => void;
  onPlaceDarkness: (zone: { x: number; y: number; radiusFeet: number }) => void;
  onRemoveLight: (lightId: string) => void;
  onBrushFog: (cells: MapCell[], mode: 'reveal' | 'hide') => void;
  onCancelFogTool: () => void;
  selectedMarkId: string | null;
  highlightedIds: readonly string[];
  onMarkClick: (mark: { id: string }) => void;
  onPlaceMarkAt: (at: { x: number; y: number }) => void;
  onDrawComplete: (points: { x: number; y: number }[]) => void;
  onShapeComplete: (shape: { shape: 'circle' | 'cone' | 'line' | 'square'; x: number; y: number; dx: number; dy: number }) => void;
  onLiveShapeChange?: (shape: { shape: 'circle' | 'cone' | 'line' | 'square'; x: number; y: number; dx: number; dy: number } | null) => void;
}> = ({
  party,
  map,
  userId,
  selectedIds,
  onSelectionChange,
  selectBox,
  focus,
  focusPoint,
  onDragOverMap,
  onTransfer,
  onMoveGroup,
  onDeleteSelected,
  onDropItem,
  placement,
  onPlaceAt,
  onCancelPlacement,
  markTool,
  onCancelMarkTool,
  selectedTriggerId,
  triggerDraw,
  onTriggerClick,
  onMoveTrigger,
  onTriggerDrawComplete,
  onCancelTriggerDraw,
  fogTool,
  exploredOverlay,
  highlightedWallId,
  onWallComplete,
  onToggleDoor,
  onRemoveWall,
  onPlaceLight,
  onMoveLight,
  onPlaceDarkness,
  onRemoveLight,
  onBrushFog,
  onCancelFogTool,
  selectedMarkId,
  highlightedIds,
  onMarkClick,
  onPlaceMarkAt,
  onDrawComplete,
  onShapeComplete,
  onLiveShapeChange,
}) => {
  const draft = useGridDraft((s) => s.drafts[map.id]);
  const picking = useGridDraft((s) => s.picking === map.id);
  const setPicking = useGridDraft((s) => s.setPicking);
  const aligning = useGridDraft((s) => s.aligning === map.id);
  const setAligning = useGridDraft((s) => s.setAligning);
  const setDraft = useGridDraft((s) => s.setDraft);
  const update = useMapStore((s) => s.update);
  const moveToken = useMapStore((s) => s.moveToken);
  const updateMark = useMapStore((s) => s.updateMark);
  const removeMark = useMapStore((s) => s.removeMark);
  const ping = useMapStore((s) => s.ping);
  const pings = useMapPings(map.id);
  const grid = draft ?? map.grid;
  const entry = map.entry;
  const alignTimer = useRef<number | undefined>(undefined);

  const marks = useMemo(() => map.marks.map(toBoardMark), [map.marks]);

  const onAlignChange = useCallback(
    (patch: Partial<MapGrid>) => {
      const current = useGridDraft.getState().drafts[map.id] ?? map.grid;
      const next: MapGrid = { ...current, ...patch, visible: true };
      setDraft(map.id, next);
      window.clearTimeout(alignTimer.current);
      alignTimer.current = window.setTimeout(async () => {
        await update(party.id, map.id, { grid: next });
        setDraft(map.id, null);
      }, SAVE_DELAY);
    },
    [map.grid, map.id, party.id, setDraft, update],
  );

  const onAlignDone = useCallback(() => {
    setAligning(null);
    window.clearTimeout(alignTimer.current);
    const waiting = useGridDraft.getState().drafts[map.id];
    if (waiting) void update(party.id, map.id, { grid: waiting }).finally(() => setDraft(map.id, null));
  }, [map.id, party.id, setAligning, setDraft, update]);

  useEffect(() => () => window.clearTimeout(alignTimer.current), []);

  const tokens = useMemo(
    () => toBoardTokens(map.tokens, party, 'master', userId),
    [map.tokens, party, userId],
  );

  return (
    <div className="relative min-w-0 flex-1 overflow-hidden" data-picking={picking ? '' : undefined}>
      <SettingBackdrop setting={party.setting} strength={0.85} frame={false} />
      <MapBoard
        className="relative z-[1]"
        width={map.width}
        height={map.height}
        grid={grid}
        background={
          map.imageAssetId ? (
            <img
              src={assetUrl(map.imageAssetId)}
              width={map.width}
              height={map.height}
              alt=""
              draggable={false}
              className="block max-w-none"
            />
          ) : (
            <div
              style={{ width: map.width, height: map.height }}
              className="grid place-items-center bg-inset text-3xl text-ink-faint"
            >
              Картинка карты удалена — загрузите новую
            </div>
          )
        }
        tokens={tokens}
        marks={marks}
        pings={pings}
        viewer="master"
        selectedIds={selectedIds}
        onSelectionChange={onSelectionChange}
        selectBox={selectBox}
        focus={focus}
        focusPoint={focusPoint}
        showHelp
        onMove={(tokenId, to, path) => void moveToken(party.id, map.id, tokenId, to, path, true)}
        onMoveGroup={onMoveGroup}
        onDeleteSelected={onDeleteSelected}
        onTransfer={onTransfer}
        onDragOverMap={onDragOverMap}
        onDropItem={onDropItem}
        placement={placement}
        onPlaceAt={onPlaceAt}
        onCancelPlacement={onCancelPlacement}
        onPing={(at) => void ping(party.id, map.id, at)}
        markTool={markTool}
        onCancelMarkTool={onCancelMarkTool}
        triggers={map.triggers.map((t) => ({
          id: t.id,
          name: t.name,
          x: t.x,
          y: t.y,
          width: t.width,
          height: t.height,
          repeat: t.repeat,
          firedCount: t.firedFor.length,
        }))}
        selectedTriggerId={selectedTriggerId}
        triggerDraw={triggerDraw}
        onTriggerClick={onTriggerClick}
        onMoveTrigger={onMoveTrigger}
        onTriggerDrawComplete={onTriggerDrawComplete}
        onCancelTriggerDraw={onCancelTriggerDraw}
        fog={map.fog}
        walls={map.walls}
        lights={map.lights}
        exploredOverlay={exploredOverlay}
        highlightedWallId={highlightedWallId}
        fogTool={fogTool}
        onWallComplete={onWallComplete}
        onToggleDoor={onToggleDoor}
        onRemoveWall={onRemoveWall}
        onPlaceLight={onPlaceLight}
        onMoveLight={onMoveLight}
        onPlaceDarkness={onPlaceDarkness}
        onRemoveLight={onRemoveLight}
        onBrushFog={onBrushFog}
        onCancelFogTool={onCancelFogTool}
        selectedMarkId={selectedMarkId}
        highlightedIds={highlightedIds}
        onMarkClick={onMarkClick}
        onRemoveMark={(markId) => void removeMark(party.id, markId)}
        onMoveMark={(markId, to) => void updateMark(party.id, markId, to)}
        onPlaceMarkAt={onPlaceMarkAt}
        onDrawComplete={onDrawComplete}
        onShapeComplete={onShapeComplete}
        onLiveShapeChange={onLiveShapeChange}
        alignGrid={aligning ? { onChange: onAlignChange, onDone: onAlignDone } : null}
        onCellClick={
          picking
            ? (cell) => {
                setPicking(null);
                void update(party.id, map.id, { entry: cell });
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
      {aligning && (
        <div className="ui-board__banner flex items-center gap-3">
          <span>
            Подгонка сетки: {grid.cell} px · сдвиг {grid.offsetX}, {grid.offsetY} · тяните рамку или уголок · стрелки ±1 px
          </span>
          <Button size="sm" variant="primary" onClick={onAlignDone} className="pointer-events-auto">
            Готово
          </Button>
        </div>
      )}
    </div>
  );
};

/** Grid drafts being sent, entry picking and interactive alignment; shared by the board and the panel. */
const useGridDraft = create<{
  drafts: Record<string, MapGrid>;
  picking: string | null;
  aligning: string | null;
  setDraft(mapId: string, grid: MapGrid | null): void;
  setPicking(mapId: string | null): void;
  setAligning(mapId: string | null): void;
}>((set) => ({
  drafts: {},
  picking: null,
  aligning: null,
  setDraft: (mapId, grid) =>
    set((s) => {
      const drafts = { ...s.drafts };
      if (grid) drafts[mapId] = grid;
      else delete drafts[mapId];
      return { drafts };
    }),
  setPicking: (picking) => set({ picking, ...(picking ? { aligning: null } : {}) }),
  setAligning: (aligning) => set({ aligning, ...(aligning ? { picking: null } : {}) }),
}));

const MapSettings: React.FC<{
  partyId: string;
  setting: PartyDto['setting'];
  map: PartyMapDto;
  index: number;
  total: number;
  onMove: (by: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}> = ({ partyId, setting, map, index, total, onMove, onDuplicate, onDelete }) => {
  const update = useMapStore((s) => s.update);
  const draft = useGridDraft((s) => s.drafts[map.id]);
  const setDraft = useGridDraft((s) => s.setDraft);
  const picking = useGridDraft((s) => s.picking === map.id);
  const setPicking = useGridDraft((s) => s.setPicking);
  const aligning = useGridDraft((s) => s.aligning === map.id);
  const setAligning = useGridDraft((s) => s.setAligning);
  const [name, setName] = useState(map.name);
  const [subtitle, setSubtitle] = useState(map.subtitle);
  const [cropping, setCropping] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const replaceFile = useRef<HTMLInputElement>(null);

  useEffect(() => setName(map.name), [map.name]);
  useEffect(() => setSubtitle(map.subtitle), [map.subtitle]);

  const saveGrid = useCallback(
    (grid: MapGrid) => {
      const current = useGridDraft.getState().drafts[map.id] ?? map.grid;
      const toggledFlag =
        grid.trackSpeed !== current.trackSpeed || grid.visible !== current.visible;
      setDraft(map.id, grid);
      window.clearTimeout(timer.current);
      if (toggledFlag) {
        void update(partyId, map.id, { grid }).finally(() => setDraft(map.id, null));
        return;
      }
      timer.current = window.setTimeout(async () => {
        await update(partyId, map.id, { grid });
        setDraft(map.id, null);
      }, SAVE_DELAY);
    },
    [map.grid, map.id, partyId, setDraft, update],
  );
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
    <div className="flex flex-col gap-6">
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
        <GridSettingsForm
          grid={draft ?? map.grid}
          size={map}
          onChange={saveGrid}
          aligning={aligning}
          onToggleAlign={() => setAligning(aligning ? null : map.id)}
        />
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
          {map.imageAssetId && (
            <Button size="sm" onClick={() => setCropping(true)}>
              Обрезать картинку…
            </Button>
          )}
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
      <MapCropDialog
        open={cropping}
        sourceUrl={map.imageAssetId ? assetUrl(map.imageAssetId) : null}
        setting={setting}
        onCancel={() => setCropping(false)}
        onCropped={async ({ blob, x, y, width: cropW, height: cropH }) => {
          const pending = toast.loading('Сохраняем обрезанную карту…');
          try {
            const uploaded = await api.assets.upload(blob, 'map');
            const g = draft ?? map.grid;
            const mod = (n: number, m: number) => ((n % m) + m) % m;
            const clampVal = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
            const nextGrid: MapGrid = {
              ...g,
              offsetX: mod(g.offsetX - x, g.cell),
              offsetY: mod(g.offsetY - y, g.cell),
            };
            const cellShiftX = Math.floor((x - g.offsetX + nextGrid.offsetX) / g.cell);
            const cellShiftY = Math.floor((y - g.offsetY + nextGrid.offsetY) / g.cell);
            const nextDims = mapCells({ width: cropW, height: cropH }, nextGrid);

            const nextWalls = map.walls
              .map((w) => ({
                ...w,
                x1: clampVal(Math.round(w.x1 - x), 0, cropW),
                y1: clampVal(Math.round(w.y1 - y), 0, cropH),
                x2: clampVal(Math.round(w.x2 - x), 0, cropW),
                y2: clampVal(Math.round(w.y2 - y), 0, cropH),
              }))
              .filter((w) => Math.hypot(w.x2 - w.x1, w.y2 - w.y1) >= 4);

            const nextLights = map.lights.map((l) => ({
              ...l,
              x: clampVal(Math.round(l.x - x), 0, cropW),
              y: clampVal(Math.round(l.y - y), 0, cropH),
            }));

            const nextEntry = map.entry
              ? (() => {
                  const ex = map.entry.x - cellShiftX;
                  const ey = map.entry.y - cellShiftY;
                  return ex >= 0 && ey >= 0 && ex < nextDims.columns && ey < nextDims.rows ? { x: ex, y: ey } : null;
                })()
              : null;

            await update(partyId, map.id, {
              imageAssetId: uploaded.id,
              grid: nextGrid,
              entry: nextEntry,
              walls: nextWalls,
              lights: nextLights,
            });

            // Shift existing tokens, marks and triggers to match the cropped frame.
            const mapStore = useMapStore.getState();
            for (const tok of map.tokens) {
              const fitSize = Math.max(1, Math.min(tok.size, nextDims.columns, nextDims.rows));
              const tx = clampVal(tok.x - cellShiftX, 0, Math.max(0, nextDims.columns - fitSize));
              const ty = clampVal(tok.y - cellShiftY, 0, Math.max(0, nextDims.rows - fitSize));
              if (tx !== tok.x || ty !== tok.y) {
                await mapStore.updateToken(partyId, tok.id, { x: tx, y: ty }, false);
              }
            }
            for (const mk of map.marks) {
              const mx = clampVal(Math.round(mk.x - x), 0, cropW);
              const my = clampVal(Math.round(mk.y - y), 0, cropH);
              const nextData =
                mk.kind === 'drawing' && 'points' in mk.data
                  ? {
                      ...mk.data,
                      points: mk.data.points.map((p) => ({
                        x: clampVal(Math.round(p.x - x), 0, cropW),
                        y: clampVal(Math.round(p.y - y), 0, cropH),
                      })),
                    }
                  : undefined;
              await mapStore.updateMark(partyId, mk.id, { x: mx, y: my, ...(nextData ? { data: nextData } : {}) }, false);
            }
            for (const trig of map.triggers) {
              const tx = clampVal(trig.x - cellShiftX, 0, Math.max(0, nextDims.columns - 1));
              const ty = clampVal(trig.y - cellShiftY, 0, Math.max(0, nextDims.rows - 1));
              const tw = Math.max(1, Math.min(trig.width, nextDims.columns - tx));
              const th = Math.max(1, Math.min(trig.height, nextDims.rows - ty));
              if (tx !== trig.x || ty !== trig.y || tw !== trig.width || th !== trig.height) {
                await mapStore.updateTrigger(partyId, trig.id, { x: tx, y: ty, width: tw, height: th }, false);
              }
            }
            setCropping(false);
          } catch (error) {
            reportMapError(error);
          } finally {
            toast.dismiss(pending);
          }
        }}
      />
    </div>
  );
};
