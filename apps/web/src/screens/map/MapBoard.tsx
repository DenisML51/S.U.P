import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  bitmaskSize,
  canStand,
  cellSteps,
  decodeBitmask,
  isCellSet,
  pathBlockedByWalls,
  pathFeet,
  straightPath,
  type Cell,
  type Footprint,
} from '@itd/game-logic';
import type { MapExploredOverlayDto, MapFogConfig, MapLight, MapWall } from '@itd/schema';
import { GameIcon, type GameIconId } from '../../ui/GameIcon';
import { Corners } from '../../ui/ornaments';
import { conePoints } from './markView';
import { MapToken, type MapTokenProps, type TokenViewer } from './MapToken';

/** How the grid is laid over the picture. Sizes in px of the image. */
export interface GridSettings {
  cell: number;
  offsetX: number;
  offsetY: number;
  color: string;
  opacity: number;
  thickness: number;
  visible: boolean;
  feetPerCell: number;
  trackSpeed?: boolean;
}

export interface BoardToken extends Omit<MapTokenProps, 'cell' | 'viewer' | 'selected' | 'dragging' | 'carried' | 'onPointerDown'> {
  id: string;
  x: number;
  y: number;
  /** Whether the viewer may move it. */
  movable: boolean;
}

/** A mark set freely on the map (px of the image): an icon, a label, a pencil drawing or an area shape. */
export interface BoardMark {
  id: string;
  kind: 'icon' | 'label' | 'drawing' | 'shape';
  x: number;
  y: number;
  icon?: GameIconId;
  text?: string;
  color?: string;
  size?: number;
  points?: { x: number; y: number }[];
  strokeWidth?: number;
  shape?: 'circle' | 'cone' | 'line' | 'square';
  dx?: number;
  dy?: number;
  opacity?: number;
  note?: string;
  hidden?: boolean;
}

/** Active master mark-placement or drawing tool on `MapBoard`. */
export interface BoardMarkTool {
  kind: 'icon' | 'label' | 'drawing' | 'shape';
  shape?: 'circle' | 'cone' | 'line' | 'square';
  icon?: GameIconId;
  label?: string;
  size?: number;
  color: string;
  strokeWidth: number;
  opacity: number;
}

/** Ghost token preview attached to the master's cursor before left-clicking to place it. */
export interface BoardPlacementPreview {
  name: string;
  side: 'hero' | 'ally' | 'enemy' | 'prop';
  size: number;
  image?: string;
  icon?: GameIconId;
}

export interface BoardPing {
  id: string;
  x: number;
  y: number;
  by: string;
}

/** Master-only rectangular trigger region drawn over grid cells. */
export interface BoardTrigger {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  repeat: boolean;
  firedCount: number;
}

/** Active master fog-of-war tool on `MapBoard`. */
export interface BoardFogTool {
  kind: 'wall' | 'door' | 'light' | 'darkness' | 'brush-reveal' | 'brush-hide';
  snap?: boolean;
  brushSize?: number;
}

const MIN_ZOOM = 0.15;
const MAX_ZOOM_FLOOR = 6;
const MAX_ZOOM_CEIL = 12;
const WASD: Record<string, [number, number]> = {
  KeyW: [0, -1],
  KeyS: [0, 1],
  KeyA: [-1, 0],
  KeyD: [1, 0],
  KeyQ: [-1, -1],
  KeyE: [1, -1],
  KeyZ: [-1, 1],
  KeyC: [1, 1],
};

interface Camera {
  x: number;
  y: number;
  zoom: number;
}

type Gesture =
  | { kind: 'pan'; startX: number; startY: number; camX: number; camY: number; moved: boolean }
  | { kind: 'marquee'; startX: number; startY: number; curX: number; curY: number }
  | { kind: 'caliper-move'; startWorldX: number; startWorldY: number; startOffsetX: number; startOffsetY: number; startCaliper: Cell }
  | { kind: 'caliper-scale'; anchorX: number; anchorY: number; span: number }
  | { kind: 'draw'; points: { x: number; y: number }[] }
  | { kind: 'shape'; shape: 'circle' | 'cone' | 'line' | 'square'; x: number; y: number; dx: number; dy: number }
  | { kind: 'trigger-draw'; start: Cell; cur: Cell }
  | { kind: 'trigger-drag'; id: string; startX: number; startY: number; origX: number; origY: number; x: number; y: number; moved: boolean }
  | { kind: 'light-drag'; id: string; startX: number; startY: number; origX: number; origY: number; x: number; y: number; moved: boolean }
  | { kind: 'wall-draw'; wallKind: 'wall' | 'door'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'darkness-draw'; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'fog-brush'; mode: 'reveal' | 'hide'; cells: Map<string, Cell> }
  | { kind: 'mark-drag'; id: string; startX: number; startY: number; origX: number; origY: number; x: number; y: number; moved: boolean }
  | {
      kind: 'token';
      id: string;
      /** Tokens carried if dropped onto another map in the shelf (either the selected group or just `id`). */
      group: string[];
      from: Cell;
      grabX: number;
      grabY: number;
      px: number;
      py: number;
      target: Cell;
      overMap: string | null;
      cx: number;
      cy: number;
    }
  | { kind: 'ruler'; from: Cell; to: Cell };

const MasterFogOverlay: React.FC<{
  grid: GridSettings;
  overlay: MapExploredOverlayDto;
}> = ({ grid, overlay }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const { columns, rows } = overlay;
    canvas.width = columns;
    canvas.height = rows;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const len = bitmaskSize(columns, rows);
    const exp = decodeBitmask(overlay.explored, len);
    const img = ctx.createImageData(columns, rows);
    const data = img.data;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < columns; x++) {
        const off = (y * columns + x) * 4;
        if (isCellSet(exp, x, y, columns)) {
          // Opened / explored cells: subtle emerald tint so master sees what players know.
          data[off] = 110;
          data[off + 1] = 205;
          data[off + 2] = 140;
          data[off + 3] = 56;
        } else {
          // Still shrouded in fog: light dark veil.
          data[off] = 6;
          data[off + 1] = 10;
          data[off + 2] = 18;
          data[off + 3] = 110;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [overlay]);

  return (
    <canvas
      ref={ref}
      className="pointer-events-none absolute z-[2]"
      style={{
        left: grid.offsetX,
        top: grid.offsetY,
        width: overlay.columns * grid.cell,
        height: overlay.rows * grid.cell,
        imageRendering: 'pixelated',
      }}
      aria-hidden
    />
  );
};

const mod = (n: number, m: number) => ((n % m) + m) % m;

/**
 * The map as a board: the picture with its grid, tokens and marks on it, moved with the hand and
 * zoomed to the cursor. Each viewer has a camera of their own. Tokens stand on cells only; one
 * being dragged shows its path and the feet walked (every diagonal is 5 ft) and comes back if its
 * cell is taken. Dropped onto a map's picture in the shelf (`data-map-drop`), it goes to that map.
 *
 * WASD/QEZC step the selected token one cell; with nothing selected they move the camera.
 * Alt+click sets a ping, Shift+drag measures.
 */
export const MapBoard: React.FC<{
  width: number;
  height: number;
  grid: GridSettings;
  /** The picture: an image URL or anything drawn at `width` × `height`. */
  background: React.ReactNode;
  tokens: BoardToken[];
  marks?: BoardMark[];
  pings?: BoardPing[];
  viewer: TokenViewer;
  /** Speed left this turn, ft: a longer walk is refused (`undefined`: no limit). */
  speedLeft?: (tokenId: string) => number | undefined;
  onMove: (tokenId: string, to: Cell, path: Cell[]) => void;
  onMoveGroup?: (moves: { id: string; to: Cell; path: Cell[] }[]) => void;
  onDeleteSelected?: () => void;
  onTransfer?: (tokenIds: string[], mapId: string) => void;
  onDragOverMap?: (mapId: string | null) => void;
  onPing?: (at: { x: number; y: number }) => void;
  /** Controlled selection of tokens (multi-select for group transfer and inspection). */
  selectedIds?: string[];
  onSelectionChange?: (ids: string[]) => void;
  /** When true, dragging empty space draws a selection box instead of panning (Ctrl+drag always boxes for master). */
  selectBox?: boolean;
  /** External drag-and-drop from the master's roster panel onto a grid cell. */
  onDropItem?: (payload: string, cell: Cell) => void;
  /** Cursor-attached ghost token waiting for a left click on the board to place. */
  placement?: BoardPlacementPreview | null;
  onPlaceAt?: (cell: Cell) => void;
  onCancelPlacement?: () => void;
  /** Interactive 3×3 on-map grid caliper: drag to shift offset, drag corner to resize cell. */
  alignGrid?: { onChange: (patch: Partial<GridSettings>) => void; onDone: () => void } | null;
  /** Active mark tool for placing icons/labels or drawing freehand/shapes. */
  markTool?: BoardMarkTool | null;
  onCancelMarkTool?: () => void;
  /** Master-only trigger regions and cell-rectangle drawing mode. */
  triggers?: BoardTrigger[];
  selectedTriggerId?: string | null;
  onTriggerClick?: (triggerId: string) => void;
  onMoveTrigger?: (triggerId: string, to: Cell) => void;
  triggerDraw?: boolean;
  onTriggerDrawComplete?: (rect: { x: number; y: number; width: number; height: number }) => void;
  onCancelTriggerDraw?: () => void;
  /** Master-only fog walls, doors, lights and fog editing tools. */
  fog?: MapFogConfig;
  walls?: MapWall[];
  /** Player-safe blocking wall/closed-door segments used only for movement path validation. */
  blockingWalls?: MapWall[];
  lights?: MapLight[];
  exploredOverlay?: MapExploredOverlayDto | null;
  highlightedWallId?: string | null;
  fogTool?: BoardFogTool | null;
  onWallComplete?: (wall: { x1: number; y1: number; x2: number; y2: number; kind: 'wall' | 'door' }) => void;
  onToggleDoor?: (wallId: string) => void;
  onRemoveWall?: (wallId: string) => void;
  onPlaceLight?: (at: { x: number; y: number }) => void;
  onMoveLight?: (lightId: string, to: { x: number; y: number }) => void;
  onPlaceDarkness?: (zone: { x: number; y: number; radiusFeet: number }) => void;
  onRemoveLight?: (lightId: string) => void;
  onBrushFog?: (cells: Cell[], mode: 'reveal' | 'hide') => void;
  onCancelFogTool?: () => void;
  selectedMarkId?: string | null;
  onMarkClick?: (mark: BoardMark) => void;
  onRemoveMark?: (markId: string) => void;
  onMoveMark?: (markId: string, to: { x: number; y: number }) => void;
  onPlaceMarkAt?: (at: { x: number; y: number }) => void;
  onDrawComplete?: (points: { x: number; y: number }[]) => void;
  onShapeComplete?: (shape: { shape: 'circle' | 'cone' | 'line' | 'square'; x: number; y: number; dx: number; dy: number }) => void;
  onLiveShapeChange?: (shape: { shape: 'circle' | 'cone' | 'line' | 'square'; x: number; y: number; dx: number; dy: number } | null) => void;
  /** Token IDs highlighted as caught inside a selected area template. */
  highlightedIds?: readonly string[];
  /** Weapon or spell reach/range ring drawn around a token while hovering a hotbar slot. */
  rangeRing?: { x: number; y: number; size: number; feet: number } | null;
  /** Bumped to fly the camera to a token. */
  focus?: { tokenId: string; nonce: number } | null;
  /** Bumped to fly the camera to an arbitrary world point (e.g. a mark from the list). */
  focusPoint?: { x: number; y: number; nonce: number } | null;
  /** Vertical screen offset in px when focusing (e.g. to account for bottom combat HUD). */
  focusOffsetY?: number;
  /** Show compact hotkey help bar at bottom-left. */
  showHelp?: boolean;
  /** A click on the map (not a drag): the cell under it, if it is on the grid. */
  onCellClick?: (cell: Cell) => void;
  /** Drawn in the map's own pixels over the picture and grid (an entry mark, an editor's guides). */
  children?: React.ReactNode;
  className?: string;
}> = ({
  width,
  height,
  grid,
  background,
  tokens,
  marks = [],
  pings = [],
  viewer,
  speedLeft,
  onMove,
  onMoveGroup,
  onDeleteSelected,
  onTransfer,
  onDragOverMap,
  onPing,
  selectedIds,
  onSelectionChange,
  selectBox = false,
  onDropItem,
  placement = null,
  onPlaceAt,
  onCancelPlacement,
  alignGrid = null,
  markTool = null,
  onCancelMarkTool,
  triggers = [],
  selectedTriggerId = null,
  onTriggerClick,
  onMoveTrigger,
  triggerDraw = false,
  onTriggerDrawComplete,
  onCancelTriggerDraw,
  fog,
  walls = [],
  blockingWalls = [],
  lights = [],
  exploredOverlay = null,
  highlightedWallId = null,
  fogTool = null,
  onWallComplete,
  onToggleDoor,
  onRemoveWall,
  onPlaceLight,
  onMoveLight,
  onPlaceDarkness,
  onRemoveLight,
  onBrushFog,
  onCancelFogTool,
  selectedMarkId = null,
  onMarkClick,
  onRemoveMark: _onRemoveMark,
  onMoveMark,
  onPlaceMarkAt,
  onDrawComplete,
  onShapeComplete,
  onLiveShapeChange,
  highlightedIds = [],
  rangeRing = null,
  focus,
  focusPoint,
  focusOffsetY = 0,
  showHelp = false,
  onCellClick,
  children,
  className,
}) => {
  const viewport = useRef<HTMLDivElement>(null);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number } | null>(null);
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, zoom: 0.6 });
  const [zooming, setZooming] = useState(false);
  const zoomTimer = useRef<number | undefined>(undefined);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const maxZoom = Math.max(MAX_ZOOM_FLOOR, Math.min(MAX_ZOOM_CEIL, Math.ceil(280 / Math.max(16, grid.cell))));
  const [internalSelected, setInternalSelected] = useState<string[]>([]);
  const [selectedWallId, setSelectedWallId] = useState<string | null>(null);
  const [selectedLightId, setSelectedLightId] = useState<string | null>(null);
  const [dropCell, setDropCell] = useState<Cell | null>(null);
  const [hoverWorld, setHoverWorld] = useState<{ x: number; y: number } | null>(null);
  const [caliperCell, setCaliperCell] = useState<Cell>({ x: 0, y: 0 });
  const [wallChain, setWallChain] = useState<{ x: number; y: number } | null>(null);
  const spaceHeldRef = useRef(false);
  const [spaceHeld, setSpaceHeld] = useState(false);

  const markZooming = useCallback(() => {
    setZooming(true);
    window.clearTimeout(zoomTimer.current);
    zoomTimer.current = window.setTimeout(() => setZooming(false), 160);
  }, []);

  // Keep viewport dimensions tracked outside JSX render (avoids layout thrash on every frame).
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const sync = () => setViewportSize({ width: el.clientWidth, height: el.clientHeight });
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Delete selected solid wall or light with Delete / Backspace (never accidental silent right-click).
  useEffect(() => {
    if (viewer !== 'master' || (!selectedWallId && !selectedLightId)) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace' && e.key !== 'Escape') return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest('input, textarea, select, [contenteditable]')) return;
      if (e.key === 'Escape') {
        setSelectedWallId(null);
        setSelectedLightId(null);
        return;
      }
      e.preventDefault();
      if (selectedWallId && onRemoveWall) {
        onRemoveWall(selectedWallId);
        setSelectedWallId(null);
      } else if (selectedLightId && onRemoveLight) {
        onRemoveLight(selectedLightId);
        setSelectedLightId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewer, selectedWallId, selectedLightId, onRemoveWall, onRemoveLight]);

  // Clear wall polyline chain whenever wall tool is turned off.
  useEffect(() => {
    if (fogTool?.kind !== 'wall') setWallChain(null);
  }, [fogTool?.kind]);

  // Track Spacebar for Space+drag panning even while tools are active.
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest('input, textarea, select, [contenteditable]')) return;
      if (!spaceHeldRef.current) {
        spaceHeldRef.current = true;
        setSpaceHeld(true);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      spaceHeldRef.current = false;
      setSpaceHeld(false);
    };
    const onBlur = () => {
      spaceHeldRef.current = false;
      setSpaceHeld(false);
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);
  const selectedList = selectedIds ?? internalSelected;
  const setSelectedList = useCallback(
    (next: string[]) => {
      if (selectedIds === undefined) setInternalSelected(next);
      onSelectionChange?.(next);
    },
    [selectedIds, onSelectionChange],
  );
  const primarySelected = selectedList.length === 1 ? selectedList[0]! : null;
  const columns = Math.max(1, Math.floor((width - grid.offsetX) / grid.cell));
  const rows = Math.max(1, Math.floor((height - grid.offsetY) / grid.cell));

  // Keep the map within comfortable bounds: zoom cannot go below 70% of fit, and panning has at
  // most 35% of viewport margin on each side (+70% total across both sides) so the map never gets
  // lost in empty space.
  const clampCamera = useCallback(
    (cam: Camera, rect: { width: number; height: number }): Camera => {
      const fitZoom = Math.min(rect.width / width, rect.height / height);
      const minZoom = Math.max(MIN_ZOOM * 0.5, Math.min(maxZoom, fitZoom * 0.7));
      const zoom = Math.max(minZoom, Math.min(maxZoom, cam.zoom));
      const mapW = width * zoom;
      const mapH = height * zoom;
      const marginX = rect.width * 0.35;
      const marginY = rect.height * 0.35;
      const minX = Math.min(rect.width - mapW - marginX, marginX);
      const maxX = Math.max(rect.width - mapW - marginX, marginX);
      const minY = Math.min(rect.height - mapH - marginY, marginY);
      const maxY = Math.max(rect.height - mapH - marginY, marginY);
      return {
        zoom,
        x: Math.max(minX, Math.min(maxX, cam.x)),
        y: Math.max(minY, Math.min(maxY, cam.y)),
      };
    },
    [width, height, maxZoom],
  );

  const toWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = viewport.current!.getBoundingClientRect();
      return { x: (clientX - rect.left - camera.x) / camera.zoom, y: (clientY - rect.top - camera.y) / camera.zoom };
    },
    [camera],
  );
  const cellAt = useCallback(
    (wx: number, wy: number): Cell => ({
      x: Math.floor((wx - grid.offsetX) / grid.cell),
      y: Math.floor((wy - grid.offsetY) / grid.cell),
    }),
    [grid.offsetX, grid.offsetY, grid.cell],
  );
  const others = useCallback(
    (id: string): Footprint[] => tokens.filter((t) => t.id !== id).map((t) => ({ x: t.x, y: t.y, size: t.size })),
    [tokens],
  );

  // Stretch the map to fill the viewport cleanly on open (no black margins).
  useLayoutEffect(() => {
    const rect = viewport.current?.getBoundingClientRect();
    if (!rect) return;
    const zoom = Math.max(MIN_ZOOM, Math.min(maxZoom, Math.max(rect.width / width, rect.height / height)));
    setCamera(clampCamera({ zoom, x: (rect.width - width * zoom) / 2, y: (rect.height - height * zoom) / 2 }, rect));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height]);

  const centerOn = useCallback(
    (wx: number, wy: number) => {
      const rect = viewport.current?.getBoundingClientRect();
      if (!rect) return;
      setCamera((c) =>
        clampCamera({ ...c, x: rect.width / 2 - wx * c.zoom, y: rect.height / 2 + focusOffsetY - wy * c.zoom }, rect),
      );
    },
    [clampCamera, focusOffsetY],
  );

  const zoomBy = useCallback(
    (factor: number) => {
      const rect = viewport.current?.getBoundingClientRect();
      if (!rect) return;
      markZooming();
      const sx = rect.width / 2;
      const sy = rect.height / 2 + focusOffsetY;
      setCamera((c) => {
        const fitZoom = Math.min(rect.width / width, rect.height / height);
        const minZoom = Math.max(MIN_ZOOM * 0.5, Math.min(maxZoom, fitZoom * 0.7));
        const zoom = Math.min(maxZoom, Math.max(minZoom, c.zoom * factor));
        return clampCamera(
          { zoom, x: sx - ((sx - c.x) / c.zoom) * zoom, y: sy - ((sy - c.y) / c.zoom) * zoom },
          rect,
        );
      });
    },
    [clampCamera, focusOffsetY, height, markZooming, maxZoom, width],
  );

  const zoomReset = useCallback(() => {
    const rect = viewport.current?.getBoundingClientRect();
    if (!rect) return;
    markZooming();
    const sx = rect.width / 2;
    const sy = rect.height / 2 + focusOffsetY;
    setCamera((c) => {
      const zoom = Math.min(maxZoom, Math.max(MIN_ZOOM, 1));
      return clampCamera(
        { zoom, x: sx - ((sx - c.x) / c.zoom) * zoom, y: sy - ((sy - c.y) / c.zoom) * zoom },
        rect,
      );
    });
  }, [clampCamera, focusOffsetY, markZooming, maxZoom]);

  useEffect(() => {
    if (!focus) return;
    const token = tokens.find((t) => t.id === focus.tokenId);
    if (token) centerOn(grid.offsetX + (token.x + token.size / 2) * grid.cell, grid.offsetY + (token.y + token.size / 2) * grid.cell);
    // Only a new request moves the camera, not every change of the tokens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  useEffect(() => {
    if (!focusPoint) return;
    centerOn(focusPoint.x, focusPoint.y);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusPoint?.nonce]);

  // Zoom to the cursor. A native listener: React's wheel listener is passive and cannot stop the page scrolling.
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const sx = event.clientX - rect.left;
      const sy = event.clientY - rect.top;
      setZooming(true);
      window.clearTimeout(zoomTimer.current);
      zoomTimer.current = window.setTimeout(() => setZooming(false), 140);
      setCamera((c) => {
        const fitZoom = Math.min(rect.width / width, rect.height / height);
        const minZoom = Math.max(MIN_ZOOM * 0.5, Math.min(maxZoom, fitZoom * 0.7));
        const zoom = Math.min(maxZoom, Math.max(minZoom, c.zoom * Math.exp(-event.deltaY * 0.0015)));
        return clampCamera(
          { zoom, x: sx - ((sx - c.x) / c.zoom) * zoom, y: sy - ((sy - c.y) / c.zoom) * zoom },
          rect,
        );
      });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', onWheel);
      window.clearTimeout(zoomTimer.current);
    };
  }, [clampCamera, height, maxZoom, width]);

  const tryStep = useCallback(
    (id: string, dx: number, dy: number) => {
      const token = tokens.find((t) => t.id === id);
      if (!token || !token.movable) return;
      const to = { x: token.x + dx, y: token.y + dy };
      const left = speedLeft?.(id);
      if (left !== undefined && left < grid.feetPerCell) return;
      if (!canStand({ ...to, size: token.size }, viewer === 'master' ? [] : others(id), columns, rows)) return;
      onMove(id, to, [{ x: token.x, y: token.y }, to]);
    },
    [tokens, speedLeft, grid.feetPerCell, viewer, others, columns, rows, onMove],
  );

  // Place the 3×3 caliper in the middle of the current viewport when alignment mode opens.
  const aligningActive = Boolean(alignGrid);
  const caliperSpan = Math.max(1, Math.min(3, columns, rows));
  useEffect(() => {
    if (!aligningActive) return;
    const rect = viewport.current?.getBoundingClientRect();
    if (!rect) return;
    const centerWx = (rect.width / 2 - camera.x) / camera.zoom;
    const centerWy = (rect.height / 2 - camera.y) / camera.zoom;
    const cx = Math.floor((centerWx - grid.offsetX) / grid.cell) - Math.floor(caliperSpan / 2);
    const cy = Math.floor((centerWy - grid.offsetY) / grid.cell) - Math.floor(caliperSpan / 2);
    setCaliperCell({
      x: Math.max(0, Math.min(Math.max(0, columns - caliperSpan), cx)),
      y: Math.max(0, Math.min(Math.max(0, rows - caliperSpan), cy)),
    });
    // Only position when alignment mode turns on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aligningActive]);

  // Arrow keys & +/- nudge the grid while aligning; Enter/Escape exits alignment mode.
  useEffect(() => {
    if (!alignGrid) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && target.closest('input, textarea, select, [contenteditable]')) return;
      const step = event.shiftKey ? 5 : 1;
      if (event.key === 'Escape' || event.key === 'Enter') {
        event.preventDefault();
        alignGrid.onDone();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        alignGrid.onChange({ offsetX: mod(grid.offsetX - step, grid.cell) });
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        alignGrid.onChange({ offsetX: mod(grid.offsetX + step, grid.cell) });
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        alignGrid.onChange({ offsetY: mod(grid.offsetY - step, grid.cell) });
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        alignGrid.onChange({ offsetY: mod(grid.offsetY + step, grid.cell) });
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        const maxCell = Math.min(512, width, height);
        alignGrid.onChange({ cell: Math.min(maxCell, grid.cell + step) });
      } else if (event.key === '-') {
        event.preventDefault();
        alignGrid.onChange({ cell: Math.max(16, grid.cell - step) });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [alignGrid, grid.cell, grid.offsetX, grid.offsetY, height, width]);

  // WASD / QEZC: a step of the selected token, or the camera. Disabled while aligning the grid.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.closest('input, textarea, select, [contenteditable]') || event.ctrlKey || event.metaKey || event.altKey)) return;
      if (event.code === 'Escape') {
        if (wallChain) {
          setWallChain(null);
          return;
        }
        setSelectedList([]);
        if (placement) onCancelPlacement?.();
        if (markTool) onCancelMarkTool?.();
        if (triggerDraw) onCancelTriggerDraw?.();
        if (fogTool) onCancelFogTool?.();
        return;
      }
      if ((event.code === 'Delete' || event.code === 'Backspace') && viewer === 'master' && !alignGrid) {
        if (onDeleteSelected) {
          event.preventDefault();
          onDeleteSelected();
        }
        return;
      }
      if (alignGrid) return;
      const step = WASD[event.code];
      if (!step) return;
      event.preventDefault();
      if (primarySelected) tryStep(primarySelected, step[0], step[1]);
      else if (Math.abs(step[0]) + Math.abs(step[1]) === 1) {
        const rect = viewport.current?.getBoundingClientRect();
        setCamera((c) => {
          const next = { ...c, x: c.x - step[0] * 80, y: c.y - step[1] * 80 };
          return rect ? clampCamera(next, rect) : next;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    alignGrid,
    clampCamera,
    fogTool,
    markTool,
    onCancelFogTool,
    onCancelMarkTool,
    onCancelPlacement,
    onCancelTriggerDraw,
    onDeleteSelected,
    placement,
    primarySelected,
    setSelectedList,
    triggerDraw,
    tryStep,
    viewer,
    wallChain,
  ]);

  const snapWallPoint = (wx: number, wy: number, snap: boolean) => {
    const cx = Math.max(0, Math.min(width, wx));
    const cy = Math.max(0, Math.min(height, wy));
    // First snap to any nearby existing wall/door vertex so rooms seal cleanly without light leaks.
    const vertexThreshold = Math.max(10, 14 / Math.max(0.25, camera.zoom));
    let bestPt: { x: number; y: number } | null = null;
    let bestDist = vertexThreshold;
    for (const w of walls) {
      const d1 = Math.hypot(cx - w.x1, cy - w.y1);
      if (d1 < bestDist) {
        bestDist = d1;
        bestPt = { x: w.x1, y: w.y1 };
      }
      const d2 = Math.hypot(cx - w.x2, cy - w.y2);
      if (d2 < bestDist) {
        bestDist = d2;
        bestPt = { x: w.x2, y: w.y2 };
      }
    }
    if (bestPt) return bestPt;
    if (!snap) return { x: Math.round(cx), y: Math.round(cy) };
    const step = grid.cell / 2;
    return {
      x: Math.max(0, Math.min(width, Math.round((cx - grid.offsetX) / step) * step + grid.offsetX)),
      y: Math.max(0, Math.min(height, Math.round((cy - grid.offsetY) / step) * step + grid.offsetY)),
    };
  };

  const addBrushStamp = (bucket: Map<string, Cell>, centerCell: Cell, radius: number) => {
    const r = Math.max(0, radius - 1);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const cx = centerCell.x + dx;
        const cy = centerCell.y + dy;
        if (cx >= 0 && cy >= 0 && cx < columns && cy < rows) {
          bucket.set(`${cx},${cy}`, { x: cx, y: cy });
        }
      }
    }
  };

  const masterToolActive = Boolean(placement || markTool || triggerDraw || fogTool || alignGrid);

  const onViewportDown = (event: React.PointerEvent) => {
    if (gesture) return;
    // Middle mouse button or Space+drag always pans, even while tools are active.
    if (event.button === 1 || (event.button === 0 && spaceHeldRef.current)) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      setGesture({ kind: 'pan', startX: event.clientX, startY: event.clientY, camX: camera.x, camY: camera.y, moved: true });
      return;
    }
    if (event.button !== 0) return;
    const world = toWorld(event.clientX, event.clientY);
    if (event.altKey) {
      onPing?.(world);
      return;
    }
    if (viewer === 'master' && placement) {
      const raw = cellAt(world.x, world.y);
      const cell: Cell = {
        x: Math.max(0, Math.min(Math.max(0, columns - placement.size), raw.x)),
        y: Math.max(0, Math.min(Math.max(0, rows - placement.size), raw.y)),
      };
      onPlaceAt?.(cell);
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    if (event.shiftKey) {
      const from = cellAt(world.x, world.y);
      setGesture({ kind: 'ruler', from, to: from });
      return;
    }
    if (viewer === 'master' && fogTool) {
      if (fogTool.kind === 'wall') {
        const pt = snapWallPoint(world.x, world.y, fogTool.snap !== false);
        if (wallChain) {
          if (Math.hypot(pt.x - wallChain.x, pt.y - wallChain.y) >= 8) {
            onWallComplete?.({
              kind: 'wall',
              x1: Math.round(wallChain.x),
              y1: Math.round(wallChain.y),
              x2: Math.round(pt.x),
              y2: Math.round(pt.y),
            });
            setWallChain(pt);
          }
          return;
        }
        setGesture({ kind: 'wall-draw', wallKind: 'wall', x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y });
        return;
      }
      if (fogTool.kind === 'door') {
        const pt = snapWallPoint(world.x, world.y, fogTool.snap !== false);
        setGesture({ kind: 'wall-draw', wallKind: 'door', x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y });
        return;
      }
      if (fogTool.kind === 'light') {
        onPlaceLight?.({
          x: Math.round(Math.max(0, Math.min(width, world.x))),
          y: Math.round(Math.max(0, Math.min(height, world.y))),
        });
        return;
      }
      if (fogTool.kind === 'darkness') {
        const cx = Math.round(Math.max(0, Math.min(width, world.x)));
        const cy = Math.round(Math.max(0, Math.min(height, world.y)));
        setGesture({ kind: 'darkness-draw', cx, cy, rx: cx, ry: cy });
        return;
      }
      if (fogTool.kind === 'brush-reveal' || fogTool.kind === 'brush-hide') {
        const cells = new Map<string, Cell>();
        addBrushStamp(cells, cellAt(world.x, world.y), fogTool.brushSize ?? 1);
        setGesture({ kind: 'fog-brush', mode: fogTool.kind === 'brush-reveal' ? 'reveal' : 'hide', cells });
        return;
      }
    }
    if (viewer === 'master' && triggerDraw) {
      const raw = cellAt(world.x, world.y);
      const start: Cell = {
        x: Math.max(0, Math.min(columns - 1, raw.x)),
        y: Math.max(0, Math.min(rows - 1, raw.y)),
      };
      setGesture({ kind: 'trigger-draw', start, cur: start });
      return;
    }
    if (viewer === 'master' && markTool) {
      const wx = Math.max(0, Math.min(width, world.x));
      const wy = Math.max(0, Math.min(height, world.y));
      if (markTool.kind === 'icon' || markTool.kind === 'label') {
        onPlaceMarkAt?.({ x: Math.round(wx), y: Math.round(wy) });
        return;
      }
      if (markTool.kind === 'drawing') {
        setGesture({ kind: 'draw', points: [{ x: Math.round(wx), y: Math.round(wy) }] });
        return;
      }
      if (markTool.kind === 'shape') {
        const nextShape = { shape: markTool.shape ?? 'circle', x: Math.round(wx), y: Math.round(wy), dx: 0, dy: 0 };
        setGesture({ kind: 'shape', ...nextShape });
        onLiveShapeChange?.(nextShape);
        return;
      }
    }
    if (viewer === 'master' && (selectBox || event.ctrlKey || event.metaKey)) {
      setGesture({ kind: 'marquee', startX: world.x, startY: world.y, curX: world.x, curY: world.y });
      return;
    }
    setGesture({ kind: 'pan', startX: event.clientX, startY: event.clientY, camX: camera.x, camY: camera.y, moved: false });
  };

  const onTokenDown = (token: BoardToken) => (event: React.PointerEvent) => {
    if (event.button === 1 || spaceHeldRef.current) return;
    if (event.button !== 0 || event.altKey) return;
    // Let player Shift+drag ruler start from any token, and let master tools act through tokens.
    if (viewer === 'player' && event.shiftKey) return;
    if (viewer === 'master' && masterToolActive) return;
    // Let player pan the map when dragging from an unmovable token.
    if (viewer === 'player' && !token.movable) return;
    event.stopPropagation();
    if (event.shiftKey && viewer === 'master') {
      const next = selectedList.includes(token.id)
        ? selectedList.filter((id) => id !== token.id)
        : [...selectedList, token.id];
      setSelectedList(next);
      return;
    }
    const group = selectedList.includes(token.id) && selectedList.length > 1 ? selectedList : [token.id];
    if (!selectedList.includes(token.id)) setSelectedList([token.id]);
    if (!token.movable) return;
    viewport.current!.setPointerCapture(event.pointerId);
    const world = toWorld(event.clientX, event.clientY);
    const left = grid.offsetX + token.x * grid.cell;
    const top = grid.offsetY + token.y * grid.cell;
    setGesture({
      kind: 'token',
      id: token.id,
      group,
      from: { x: token.x, y: token.y },
      grabX: world.x - left,
      grabY: world.y - top,
      px: left,
      py: top,
      target: { x: token.x, y: token.y },
      overMap: null,
      cx: event.clientX,
      cy: event.clientY,
    });
  };

  const onMarkDown = (mark: BoardMark) => (event: React.PointerEvent) => {
    if (event.button === 1 || spaceHeldRef.current) return;
    if (event.button !== 0 || event.altKey || masterToolActive) return;
    if (viewer === 'player' && event.shiftKey) return;
    event.stopPropagation();
    if (viewer === 'master' && (mark.kind === 'icon' || mark.kind === 'label') && onMoveMark) {
      viewport.current!.setPointerCapture(event.pointerId);
      const world = toWorld(event.clientX, event.clientY);
      setGesture({
        kind: 'mark-drag',
        id: mark.id,
        startX: world.x,
        startY: world.y,
        origX: mark.x,
        origY: mark.y,
        x: mark.x,
        y: mark.y,
        moved: false,
      });
    } else {
      onMarkClick?.(mark);
    }
  };

  const onCaliperMoveDown = (event: React.PointerEvent) => {
    if (event.button !== 0 || !alignGrid) return;
    event.stopPropagation();
    viewport.current!.setPointerCapture(event.pointerId);
    const world = toWorld(event.clientX, event.clientY);
    setGesture({
      kind: 'caliper-move',
      startWorldX: world.x,
      startWorldY: world.y,
      startOffsetX: grid.offsetX,
      startOffsetY: grid.offsetY,
      startCaliper: caliperCell,
    });
  };

  const onCaliperScaleDown = (event: React.PointerEvent) => {
    if (event.button !== 0 || !alignGrid) return;
    event.stopPropagation();
    viewport.current!.setPointerCapture(event.pointerId);
    setGesture({
      kind: 'caliper-scale',
      anchorX: grid.offsetX + caliperCell.x * grid.cell,
      anchorY: grid.offsetY + caliperCell.y * grid.cell,
      span: caliperSpan,
    });
  };

  const needsHoverPreview =
    viewer === 'master' &&
    (Boolean(placement) || markTool?.kind === 'icon' || markTool?.kind === 'label' || Boolean(wallChain));

  const onPointerMove = (event: React.PointerEvent) => {
    if (needsHoverPreview && !gesture) {
      setHoverWorld(toWorld(event.clientX, event.clientY));
    }
    if (!gesture) return;
    if (gesture.kind === 'pan') {
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      const rect = viewport.current?.getBoundingClientRect();
      setCamera((c) => {
        const next = { ...c, x: gesture.camX + dx, y: gesture.camY + dy };
        return rect ? clampCamera(next, rect) : next;
      });
      if (!gesture.moved && Math.hypot(dx, dy) > 4) setGesture({ ...gesture, moved: true });
      return;
    }
    const world = toWorld(event.clientX, event.clientY);
    if (gesture.kind === 'caliper-move') {
      if (!alignGrid) return;
      const totalX = gesture.startOffsetX + Math.round(world.x - gesture.startWorldX);
      const totalY = gesture.startOffsetY + Math.round(world.y - gesture.startWorldY);
      const offsetX = mod(totalX, grid.cell);
      const offsetY = mod(totalY, grid.cell);
      const shiftX = Math.floor(totalX / grid.cell);
      const shiftY = Math.floor(totalY / grid.cell);
      setCaliperCell({
        x: Math.max(0, Math.min(Math.max(0, columns - caliperSpan), gesture.startCaliper.x + shiftX)),
        y: Math.max(0, Math.min(Math.max(0, rows - caliperSpan), gesture.startCaliper.y + shiftY)),
      });
      alignGrid.onChange({ offsetX, offsetY });
      return;
    }
    if (gesture.kind === 'caliper-scale') {
      if (!alignGrid) return;
      const maxCell = Math.min(512, width, height);
      const rawSpan = Math.max(world.x - gesture.anchorX, world.y - gesture.anchorY);
      const cell = Math.max(16, Math.min(maxCell, Math.round(rawSpan / gesture.span)));
      const offsetX = mod(Math.round(gesture.anchorX), cell);
      const offsetY = mod(Math.round(gesture.anchorY), cell);
      setCaliperCell({
        x: Math.max(0, Math.round((gesture.anchorX - offsetX) / cell)),
        y: Math.max(0, Math.round((gesture.anchorY - offsetY) / cell)),
      });
      alignGrid.onChange({ cell, offsetX, offsetY });
      return;
    }
    if (gesture.kind === 'draw') {
      const wx = Math.round(Math.max(0, Math.min(width, world.x)));
      const wy = Math.round(Math.max(0, Math.min(height, world.y)));
      const last = gesture.points[gesture.points.length - 1]!;
      if (Math.hypot(wx - last.x, wy - last.y) >= 6 && gesture.points.length < 400) {
        setGesture({ ...gesture, points: [...gesture.points, { x: wx, y: wy }] });
      }
      return;
    }
    if (gesture.kind === 'shape') {
      const wx = Math.round(Math.max(0, Math.min(width, world.x)));
      const wy = Math.round(Math.max(0, Math.min(height, world.y)));
      const nextShape = { shape: gesture.shape, x: gesture.x, y: gesture.y, dx: wx - gesture.x, dy: wy - gesture.y };
      setGesture({ ...gesture, dx: nextShape.dx, dy: nextShape.dy });
      onLiveShapeChange?.(nextShape);
      return;
    }
    if (gesture.kind === 'trigger-draw') {
      const raw = cellAt(world.x, world.y);
      setGesture({
        ...gesture,
        cur: {
          x: Math.max(0, Math.min(columns - 1, raw.x)),
          y: Math.max(0, Math.min(rows - 1, raw.y)),
        },
      });
      return;
    }
    if (gesture.kind === 'trigger-drag') {
      const dxCells = Math.round((world.x - gesture.startX) / grid.cell);
      const dyCells = Math.round((world.y - gesture.startY) / grid.cell);
      const trig = triggers.find((t) => t.id === gesture.id);
      const maxX = Math.max(0, columns - (trig?.width ?? 1));
      const maxY = Math.max(0, rows - (trig?.height ?? 1));
      const nx = Math.max(0, Math.min(maxX, gesture.origX + dxCells));
      const ny = Math.max(0, Math.min(maxY, gesture.origY + dyCells));
      setGesture({ ...gesture, x: nx, y: ny, moved: gesture.moved || nx !== gesture.origX || ny !== gesture.origY });
      return;
    }
    if (gesture.kind === 'light-drag') {
      const dx = world.x - gesture.startX;
      const dy = world.y - gesture.startY;
      const x = Math.round(Math.max(0, Math.min(width, gesture.origX + dx)));
      const y = Math.round(Math.max(0, Math.min(height, gesture.origY + dy)));
      setGesture({ ...gesture, x, y, moved: gesture.moved || Math.hypot(dx, dy) > 4 });
      return;
    }
    if (gesture.kind === 'wall-draw') {
      const pt = snapWallPoint(world.x, world.y, fogTool?.snap !== false);
      setGesture({ ...gesture, x2: pt.x, y2: pt.y });
      return;
    }
    if (gesture.kind === 'darkness-draw') {
      const rx = Math.round(Math.max(0, Math.min(width, world.x)));
      const ry = Math.round(Math.max(0, Math.min(height, world.y)));
      setGesture({ ...gesture, rx, ry });
      return;
    }
    if (gesture.kind === 'fog-brush') {
      const next = new Map(gesture.cells);
      addBrushStamp(next, cellAt(world.x, world.y), fogTool?.brushSize ?? 1);
      if (next.size !== gesture.cells.size) setGesture({ ...gesture, cells: next });
      return;
    }
    if (gesture.kind === 'mark-drag') {
      const dx = world.x - gesture.startX;
      const dy = world.y - gesture.startY;
      const x = Math.round(Math.max(0, Math.min(width, gesture.origX + dx)));
      const y = Math.round(Math.max(0, Math.min(height, gesture.origY + dy)));
      setGesture({ ...gesture, x, y, moved: gesture.moved || Math.hypot(dx, dy) > 4 });
      return;
    }
    if (gesture.kind === 'marquee') {
      setGesture({ ...gesture, curX: world.x, curY: world.y });
      return;
    }
    if (gesture.kind === 'ruler') {
      setGesture({ ...gesture, to: cellAt(world.x, world.y) });
      return;
    }
    const px = world.x - gesture.grabX;
    const py = world.y - gesture.grabY;
    // The token's top left corner goes to the nearest node of the grid: the token lands where it is seen.
    const snapped = cellAt(px + grid.cell / 2, py + grid.cell / 2);
    // Only probe DOM drop targets when the pointer nears or leaves the board edge (avoids per-frame layout hit-tests).
    const rect = viewport.current?.getBoundingClientRect();
    const nearEdge =
      !rect ||
      event.clientX < rect.left + 8 ||
      event.clientX > rect.right - 8 ||
      event.clientY < rect.top + 8 ||
      event.clientY > rect.bottom - 8;
    const under =
      nearEdge && viewer === 'master'
        ? (document.elementsFromPoint(event.clientX, event.clientY).find((el) => (el as HTMLElement).dataset?.mapDrop) as
            | HTMLElement
            | undefined)
        : undefined;
    const overMap = under?.dataset.mapDrop ?? null;
    if (overMap !== gesture.overMap) onDragOverMap?.(overMap);
    setGesture({ ...gesture, px, py, target: snapped, overMap, cx: event.clientX, cy: event.clientY });
  };

  const onPointerUp = () => {
    if (!gesture) return;
    if (gesture.kind === 'pan' && !gesture.moved) {
      setSelectedList([]);
      setSelectedWallId(null);
      setSelectedLightId(null);
      if (onCellClick) {
        const world = toWorld(gesture.startX, gesture.startY);
        const cell = cellAt(world.x, world.y);
        if (cell.x >= 0 && cell.y >= 0 && cell.x < columns && cell.y < rows) onCellClick(cell);
      }
    }
    if (gesture.kind === 'draw') {
      if (gesture.points.length >= 2) onDrawComplete?.(gesture.points);
    }
    if (gesture.kind === 'shape') {
      onLiveShapeChange?.(null);
      if (Math.hypot(gesture.dx, gesture.dy) >= 8) {
        onShapeComplete?.({ shape: gesture.shape, x: gesture.x, y: gesture.y, dx: gesture.dx, dy: gesture.dy });
      }
    }
    if (gesture.kind === 'trigger-draw') {
      const x = Math.min(gesture.start.x, gesture.cur.x);
      const y = Math.min(gesture.start.y, gesture.cur.y);
      const w = Math.abs(gesture.cur.x - gesture.start.x) + 1;
      const h = Math.abs(gesture.cur.y - gesture.start.y) + 1;
      onTriggerDrawComplete?.({ x, y, width: w, height: h });
    }
    if (gesture.kind === 'trigger-drag') {
      if (gesture.moved) onMoveTrigger?.(gesture.id, { x: gesture.x, y: gesture.y });
      else onTriggerClick?.(gesture.id);
    }
    if (gesture.kind === 'light-drag') {
      if (gesture.moved) onMoveLight?.(gesture.id, { x: gesture.x, y: gesture.y });
    }
    if (gesture.kind === 'wall-draw') {
      if (Math.hypot(gesture.x2 - gesture.x1, gesture.y2 - gesture.y1) >= 8) {
        onWallComplete?.({
          kind: gesture.wallKind,
          x1: Math.round(gesture.x1),
          y1: Math.round(gesture.y1),
          x2: Math.round(gesture.x2),
          y2: Math.round(gesture.y2),
        });
        if (gesture.wallKind === 'wall') setWallChain({ x: gesture.x2, y: gesture.y2 });
      } else if (gesture.wallKind === 'wall') {
        // Click without drag starts a continuous wall polyline from this point.
        setWallChain({ x: gesture.x1, y: gesture.y1 });
      }
    }
    if (gesture.kind === 'darkness-draw') {
      const radiusPx = Math.hypot(gesture.rx - gesture.cx, gesture.ry - gesture.cy);
      if (radiusPx >= grid.cell * 0.4) {
        const radiusFeet = Math.max(
          grid.feetPerCell,
          Math.min(300, Math.round((radiusPx / grid.cell) * grid.feetPerCell)),
        );
        onPlaceDarkness?.({ x: gesture.cx, y: gesture.cy, radiusFeet });
      }
    }
    if (gesture.kind === 'fog-brush') {
      if (gesture.cells.size > 0) onBrushFog?.([...gesture.cells.values()], gesture.mode);
    }
    if (gesture.kind === 'mark-drag') {
      const mark = marks.find((m) => m.id === gesture.id);
      if (gesture.moved) onMoveMark?.(gesture.id, { x: gesture.x, y: gesture.y });
      else if (mark) onMarkClick?.(mark);
    }
    if (gesture.kind === 'marquee') {
      const x1 = Math.min(gesture.startX, gesture.curX);
      const y1 = Math.min(gesture.startY, gesture.curY);
      const x2 = Math.max(gesture.startX, gesture.curX);
      const y2 = Math.max(gesture.startY, gesture.curY);
      const picked = tokens
        .filter((t) => {
          const cx = grid.offsetX + (t.x + t.size / 2) * grid.cell;
          const cy = grid.offsetY + (t.y + t.size / 2) * grid.cell;
          return cx >= x1 && cx <= x2 && cy >= y1 && cy <= y2;
        })
        .map((t) => t.id);
      setSelectedList(picked);
    }
    if (gesture.kind === 'token') {
      onDragOverMap?.(null);
      const token = tokens.find((t) => t.id === gesture.id);
      if (gesture.overMap && onTransfer) {
        onTransfer(gesture.group, gesture.overMap);
      } else if (token && moveAllowed(gesture, token)) {
        const dx = gesture.target.x - gesture.from.x;
        const dy = gesture.target.y - gesture.from.y;
        if (viewer === 'master' && gesture.group.length > 1 && onMoveGroup) {
          const moves: { id: string; to: Cell; path: Cell[] }[] = [];
          for (const gid of gesture.group) {
            const gt = tokens.find((t) => t.id === gid);
            if (!gt) continue;
            const nx = Math.max(0, Math.min(columns - gt.size, gt.x + dx));
            const ny = Math.max(0, Math.min(rows - gt.size, gt.y + dy));
            if (nx !== gt.x || ny !== gt.y) {
              moves.push({ id: gt.id, to: { x: nx, y: ny }, path: straightPath({ x: gt.x, y: gt.y }, { x: nx, y: ny }) });
            }
          }
          if (moves.length > 0) onMoveGroup(moves);
        } else {
          onMove(gesture.id, gesture.target, straightPath(gesture.from, gesture.target));
        }
      }
    }
    setGesture(null);
  };

  const moveAllowed = (g: Extract<Gesture, { kind: 'token' }>, token: BoardToken) => {
    if (g.target.x === g.from.x && g.target.y === g.from.y) return false;
    const left = speedLeft?.(token.id);
    const walk = straightPath(g.from, g.target);
    if (left !== undefined && pathFeet(walk, grid.feetPerCell) > left) return false;
    if (viewer !== 'master' && blockingWalls.length > 0 && pathBlockedByWalls(walk, token.size, grid, blockingWalls)) {
      return false;
    }
    return canStand({ ...g.target, size: token.size }, viewer === 'master' ? [] : others(token.id), columns, rows);
  };

  const dragged = gesture?.kind === 'token' ? gesture : null;
  const draggedToken = dragged ? tokens.find((t) => t.id === dragged.id) : undefined;
  const draggedSpeedLeft = draggedToken ? speedLeft?.(draggedToken.id) : undefined;
  // Over the shelf the token is not walking the board: no path, no target cell.
  const path = dragged && !dragged.overMap ? straightPath(dragged.from, dragged.target) : null;
  const ok = dragged && draggedToken ? moveAllowed(dragged, draggedToken) || (dragged.target.x === dragged.from.x && dragged.target.y === dragged.from.y) : true;
  const feet = path ? pathFeet(path, grid.feetPerCell) : 0;
  const ruler = gesture?.kind === 'ruler' ? gesture : null;
  const marquee = gesture?.kind === 'marquee' ? gesture : null;
  const liveDraw = gesture?.kind === 'draw' ? gesture : null;
  const liveShape = gesture?.kind === 'shape' ? gesture : null;
  const liveTrigger = gesture?.kind === 'trigger-draw' ? gesture : null;
  const draggedTrigger = gesture?.kind === 'trigger-drag' ? gesture : null;
  const draggedLight = gesture?.kind === 'light-drag' ? gesture : null;
  const liveWall = gesture?.kind === 'wall-draw' ? gesture : null;
  const liveChainPt =
    wallChain && hoverWorld && fogTool?.kind === 'wall'
      ? snapWallPoint(hoverWorld.x, hoverWorld.y, fogTool.snap !== false)
      : null;
  const liveDarkness = gesture?.kind === 'darkness-draw' ? gesture : null;
  const liveBrush = gesture?.kind === 'fog-brush' ? gesture : null;
  const wallColor = fog?.wallColor ?? '#d4a94e';
  const doorColor = fog?.doorColor ?? '#4fa3c7';
  const draggedMark = gesture?.kind === 'mark-drag' ? gesture : null;
  const visibleMarks = marks.filter((mark) => viewer === 'master' || !mark.hidden);
  const vectorMarks = visibleMarks.filter((m) => m.kind === 'drawing' || m.kind === 'shape');
  const pinMarks = visibleMarks.filter((m) => m.kind === 'icon' || m.kind === 'label');
  const center = (c: Cell, size = 1) => ({
    x: grid.offsetX + (c.x + size / 2) * grid.cell,
    y: grid.offsetY + (c.y + size / 2) * grid.cell,
  });

  // Format live AoE dimensions in feet while dragging a shape.
  const liveShapeLabel = (() => {
    if (!liveShape) return null;
    const pxPerFt = grid.cell / Math.max(1, grid.feetPerCell);
    const lenFt = Math.round(Math.hypot(liveShape.dx, liveShape.dy) / pxPerFt);
    if (liveShape.shape === 'circle') return `R ${lenFt} фт (Ø ${lenFt * 2} фт)`;
    if (liveShape.shape === 'cone') return `Конус ${lenFt} фт`;
    if (liveShape.shape === 'line') return `Линия ${lenFt} фт`;
    const wFt = Math.round(Math.abs(liveShape.dx) / pxPerFt);
    const hFt = Math.round(Math.abs(liveShape.dy) / pxPerFt);
    return `${wFt} × ${hFt} фт`;
  })();

  const onDragOver = (event: React.DragEvent) => {
    if (!onDropItem) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    const world = toWorld(event.clientX, event.clientY);
    const cell = cellAt(world.x, world.y);
    if (cell.x >= 0 && cell.y >= 0 && cell.x < columns && cell.y < rows) setDropCell(cell);
    else setDropCell(null);
  };

  const onDrop = (event: React.DragEvent) => {
    if (!onDropItem) return;
    event.preventDefault();
    const cell = dropCell;
    setDropCell(null);
    const payload = event.dataTransfer.getData('application/x-itd-token');
    if (payload && cell) onDropItem(payload, cell);
  };

  const ghostCell =
    viewer === 'master' && placement && hoverWorld
      ? {
          x: Math.max(0, Math.min(Math.max(0, columns - placement.size), cellAt(hoverWorld.x, hoverWorld.y).x)),
          y: Math.max(0, Math.min(Math.max(0, rows - placement.size), cellAt(hoverWorld.x, hoverWorld.y).y)),
        }
      : null;

  return (
    <div
      ref={viewport}
      className={`ui-board ${className ?? ''}`}
      data-gesture={gesture?.kind}
      data-zooming={zooming ? '' : undefined}
      data-aligning={alignGrid ? '' : undefined}
      data-placing={needsHoverPreview || triggerDraw || Boolean(fogTool) ? '' : undefined}
      onPointerDown={onViewportDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => setHoverWorld(null)}
      onDragOver={onDragOver}
      onDragLeave={() => setDropCell(null)}
      onDrop={onDrop}
      onContextMenu={(event) => {
        event.preventDefault();
        if (wallChain) setWallChain(null);
        else if (placement) onCancelPlacement?.();
        else if (fogTool) onCancelFogTool?.();
        else if (triggerDraw) onCancelTriggerDraw?.();
        else if (markTool) onCancelMarkTool?.();
      }}
      style={spaceHeld ? { cursor: gesture?.kind === 'pan' ? 'grabbing' : 'grab' } : undefined}
    >
      <div
        className="ui-board__world"
        style={{ width, height, transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})` }}
      >
        <div className="ui-board__frame" aria-hidden>
          <Corners />
        </div>
        <div className="ui-board__picture">{background}</div>
        {grid.visible && (
          <div
            className="ui-board__grid"
            style={{
              left: grid.offsetX,
              top: grid.offsetY,
              width: columns * grid.cell,
              height: rows * grid.cell,
              opacity: grid.opacity,
              backgroundImage: `linear-gradient(to right, ${grid.color} ${grid.thickness}px, transparent ${grid.thickness}px), linear-gradient(to bottom, ${grid.color} ${grid.thickness}px, transparent ${grid.thickness}px)`,
              backgroundSize: `${grid.cell}px ${grid.cell}px`,
              boxShadow: `inset -${grid.thickness}px -${grid.thickness}px 0 ${grid.color}`,
            }}
          />
        )}
        {viewer === 'master' && exploredOverlay && <MasterFogOverlay grid={grid} overlay={exploredOverlay} />}
        {rangeRing && rangeRing.feet > 0 && (
          <svg className="ui-board__range" width={width} height={height} aria-hidden>
            <circle
              cx={grid.offsetX + (rangeRing.x + rangeRing.size / 2) * grid.cell}
              cy={grid.offsetY + (rangeRing.y + rangeRing.size / 2) * grid.cell}
              r={(rangeRing.feet / Math.max(1, grid.feetPerCell) + rangeRing.size / 2) * grid.cell}
            />
          </svg>
        )}
        {children}
        {viewer === 'master' &&
          triggers.map((trig) => {
            const isDragging = draggedTrigger?.id === trig.id;
            const tx = isDragging ? draggedTrigger.x : trig.x;
            const ty = isDragging ? draggedTrigger.y : trig.y;
            return (
              <div
                key={trig.id}
                className="ui-trigger"
                data-selected={trig.id === selectedTriggerId ? '' : undefined}
                style={{
                  left: grid.offsetX + tx * grid.cell,
                  top: grid.offsetY + ty * grid.cell,
                  width: trig.width * grid.cell,
                  height: trig.height * grid.cell,
                }}
                onPointerDown={(event) => {
                  if (event.button === 1 || spaceHeldRef.current) return;
                  if (event.button !== 0 || masterToolActive || selectBox) return;
                  event.stopPropagation();
                  if (onMoveTrigger) {
                    viewport.current!.setPointerCapture(event.pointerId);
                    const world = toWorld(event.clientX, event.clientY);
                    setGesture({
                      kind: 'trigger-drag',
                      id: trig.id,
                      startX: world.x,
                      startY: world.y,
                      origX: trig.x,
                      origY: trig.y,
                      x: trig.x,
                      y: trig.y,
                      moved: false,
                    });
                  } else {
                    onTriggerClick?.(trig.id);
                  }
                }}
                title={`${trig.name} · перетащите, чтобы сдвинуть`}
              >
                <span className="ui-trigger__label">{trig.name}</span>
              </div>
            );
          })}
        {liveTrigger && (
          <div
            className="ui-trigger ui-trigger--draft"
            style={{
              left: grid.offsetX + Math.min(liveTrigger.start.x, liveTrigger.cur.x) * grid.cell,
              top: grid.offsetY + Math.min(liveTrigger.start.y, liveTrigger.cur.y) * grid.cell,
              width: (Math.abs(liveTrigger.cur.x - liveTrigger.start.x) + 1) * grid.cell,
              height: (Math.abs(liveTrigger.cur.y - liveTrigger.start.y) + 1) * grid.cell,
            }}
          />
        )}
        {/* Master-only walls, doors, lights, darkness zones and fog brush strokes (never shown to players). */}
        {viewer === 'master' && (walls.length > 0 || lights.length > 0 || liveWall || liveChainPt || liveDarkness || liveBrush) && (
          <svg className="pointer-events-none absolute inset-0 z-[5]" width={width} height={height}>
            {lights.map((light) => {
              const pxPerFt = grid.cell / Math.max(1, grid.feetPerCell);
              const brightR = light.brightFeet * pxPerFt;
              const attachedTok = light.tokenId ? tokens.find((t) => t.id === light.tokenId) : undefined;
              const isDragging = draggedLight?.id === light.id;
              const lx = isDragging
                ? draggedLight.x
                : attachedTok
                  ? grid.offsetX + (attachedTok.x + attachedTok.size / 2) * grid.cell
                  : light.x;
              const ly = isDragging
                ? draggedLight.y
                : attachedTok
                  ? grid.offsetY + (attachedTok.y + attachedTok.size / 2) * grid.cell
                  : light.y;
              const canDragLight = !light.tokenId && Boolean(onMoveLight) && !masterToolActive && !selectBox;
              const onLightDown = (e: React.PointerEvent) => {
                if (e.button === 1 || spaceHeldRef.current) return;
                if (e.button !== 0 || !canDragLight) return;
                e.stopPropagation();
                viewport.current!.setPointerCapture(e.pointerId);
                const world = toWorld(e.clientX, e.clientY);
                setGesture({
                  kind: 'light-drag',
                  id: light.id,
                  startX: world.x,
                  startY: world.y,
                  origX: light.x,
                  origY: light.y,
                  x: light.x,
                  y: light.y,
                  moved: false,
                });
              };
              if (light.kind === 'darkness') {
                return (
                  <g key={light.id}>
                    <circle
                      cx={lx}
                      cy={ly}
                      r={brightR}
                      fill="#07050f"
                      fillOpacity={0.58}
                      stroke="#8a7be0"
                      strokeOpacity={0.85}
                      strokeDasharray="8 6"
                      strokeWidth={2.5}
                    />
                    <circle
                      cx={lx}
                      cy={ly}
                      r={10}
                      fill="#231c3d"
                      stroke="#8a7be0"
                      strokeWidth={2}
                      style={{ pointerEvents: canDragLight ? 'auto' : 'none', cursor: canDragLight ? 'grab' : 'default' }}
                      onPointerDown={onLightDown}
                    >
                      <title>Область тьмы ({light.brightFeet} фт){canDragLight ? ' · перетащите для сдвига' : ''}</title>
                    </circle>
                  </g>
                );
              }
              const totalR = (light.brightFeet + light.dimFeet) * pxPerFt;
              return (
                <g key={light.id}>
                  {totalR > 0 && (
                    <circle
                      cx={lx}
                      cy={ly}
                      r={totalR}
                      fill={light.color}
                      fillOpacity={0.08}
                      stroke={light.color}
                      strokeOpacity={0.45}
                      strokeDasharray="6 4"
                      strokeWidth={2}
                    />
                  )}
                  {brightR > 0 && (
                    <circle
                      cx={lx}
                      cy={ly}
                      r={brightR}
                      fill={light.color}
                      fillOpacity={0.14}
                      stroke={light.color}
                      strokeOpacity={0.75}
                      strokeWidth={2}
                    />
                  )}
                  {!attachedTok && (
                    <circle
                      cx={lx}
                      cy={ly}
                      r={selectedLightId === light.id ? 12 : 10}
                      fill={light.color}
                      stroke={selectedLightId === light.id ? '#ffffff' : '#0b0d12'}
                      strokeWidth={selectedLightId === light.id ? 3 : 2}
                      style={{ pointerEvents: canDragLight ? 'auto' : 'none', cursor: canDragLight ? 'grab' : 'default' }}
                      onPointerDown={(e) => {
                        if (e.button === 0 && !masterToolActive && !selectBox) {
                          setSelectedLightId(light.id);
                          setSelectedWallId(null);
                        }
                        onLightDown(e);
                      }}
                    >
                      <title>Источник света ({light.brightFeet}/{light.dimFeet} фт){canDragLight ? ' · перетащите для сдвига · Del — удалить' : ''}</title>
                    </circle>
                  )}
                </g>
              );
            })}
            {walls.map((w) => {
              const stroke = w.color ?? (w.kind === 'door' ? doorColor : wallColor);
              const isOpen = w.kind === 'door' && Boolean(w.open);
              const isHighlighted = highlightedWallId === w.id || selectedWallId === w.id;
              const wallInteractive = !masterToolActive && !selectBox;
              return (
                <g key={w.id}>
                  <line
                    x1={w.x1}
                    y1={w.y1}
                    x2={w.x2}
                    y2={w.y2}
                    stroke={isHighlighted ? '#ffffff' : stroke}
                    strokeWidth={isHighlighted ? 9 : w.kind === 'door' ? 6 : 5}
                    strokeLinecap="round"
                    strokeDasharray={isOpen ? '8 8' : undefined}
                    strokeOpacity={isHighlighted ? 1 : isOpen ? 0.45 : 0.95}
                  />
                  {/* Wider invisible hit-line so clicking doors or selecting walls for deletion is effortless. */}
                  <line
                    x1={w.x1}
                    y1={w.y1}
                    x2={w.x2}
                    y2={w.y2}
                    stroke="transparent"
                    strokeWidth={18}
                    strokeLinecap="round"
                    style={{
                      pointerEvents: wallInteractive ? 'stroke' : 'none',
                      cursor: wallInteractive ? 'pointer' : 'default',
                    }}
                    onPointerDown={(e) => {
                      if (e.button === 1 || spaceHeldRef.current) return;
                      if (e.button === 0 && wallInteractive) {
                        e.stopPropagation();
                        if (w.kind === 'door' && onToggleDoor) {
                          onToggleDoor(w.id);
                        } else {
                          setSelectedWallId((prev) => (prev === w.id ? null : w.id));
                          setSelectedLightId(null);
                        }
                      }
                    }}
                  >
                    <title>
                      {w.kind === 'door'
                        ? isOpen
                          ? 'Открытая дверь · ЛКМ — закрыть'
                          : 'Закрытая дверь · ЛКМ — открыть'
                        : 'Стена · ЛКМ — выбрать, Del — удалить'}
                    </title>
                  </line>
                </g>
              );
            })}
            {liveWall && (
              <line
                x1={liveWall.x1}
                y1={liveWall.y1}
                x2={liveWall.x2}
                y2={liveWall.y2}
                stroke={liveWall.wallKind === 'door' ? doorColor : wallColor}
                strokeWidth={5}
                strokeLinecap="round"
                strokeDasharray="6 6"
              />
            )}
            {wallChain && liveChainPt && (
              <g>
                <line
                  x1={wallChain.x}
                  y1={wallChain.y}
                  x2={liveChainPt.x}
                  y2={liveChainPt.y}
                  stroke={wallColor}
                  strokeWidth={5}
                  strokeLinecap="round"
                  strokeDasharray="6 6"
                  strokeOpacity={0.85}
                />
                <circle cx={wallChain.x} cy={wallChain.y} r={5} fill={wallColor} />
                <circle cx={liveChainPt.x} cy={liveChainPt.y} r={5} fill={wallColor} fillOpacity={0.7} />
              </g>
            )}
            {liveDarkness && (
              <circle
                cx={liveDarkness.cx}
                cy={liveDarkness.cy}
                r={Math.hypot(liveDarkness.rx - liveDarkness.cx, liveDarkness.ry - liveDarkness.cy)}
                fill="#07050f"
                fillOpacity={0.5}
                stroke="#8a7be0"
                strokeWidth={2.5}
                strokeDasharray="8 6"
              />
            )}
            {liveBrush &&
              [...liveBrush.cells.values()].map((c) => (
                <rect
                  key={`${c.x},${c.y}`}
                  x={grid.offsetX + c.x * grid.cell}
                  y={grid.offsetY + c.y * grid.cell}
                  width={grid.cell}
                  height={grid.cell}
                  fill={liveBrush.mode === 'reveal' ? '#7fb069' : '#d14949'}
                  fillOpacity={0.32}
                />
              ))}
          </svg>
        )}
        {path && path.length > 1 && (
          <svg className="ui-board__path" data-ok={ok ? '' : undefined} width={width} height={height}>
            <polyline points={path.map((c) => center(c, draggedToken?.size)).map((p) => `${p.x},${p.y}`).join(' ')} />
            {path.slice(1).map((c, i) => {
              const p = center(c, draggedToken?.size);
              return <circle key={i} cx={p.x} cy={p.y} r={grid.cell * 0.09} />;
            })}
          </svg>
        )}
        {dragged && !dragged.overMap && draggedToken && (
          <div
            className="ui-board__target"
            data-ok={ok ? '' : undefined}
            style={{
              left: grid.offsetX + dragged.target.x * grid.cell,
              top: grid.offsetY + dragged.target.y * grid.cell,
              width: draggedToken.size * grid.cell,
              height: draggedToken.size * grid.cell,
            }}
          >
            {path && path.length > 1 && (
              <span className="ui-board__feet">
                {draggedSpeedLeft !== undefined ? `${feet} / ${draggedSpeedLeft} фт` : `${feet} фт`}
              </span>
            )}
          </div>
        )}
        {ruler && (
          <svg className="ui-board__ruler" width={width} height={height}>
            <line x1={center(ruler.from).x} y1={center(ruler.from).y} x2={center(ruler.to).x} y2={center(ruler.to).y} />
            <circle cx={center(ruler.from).x} cy={center(ruler.from).y} r={grid.cell * 0.12} />
            <circle cx={center(ruler.to).x} cy={center(ruler.to).y} r={grid.cell * 0.12} />
            <text x={center(ruler.to).x + grid.cell * 0.3} y={center(ruler.to).y - grid.cell * 0.3} style={{ fontSize: grid.cell * 0.36 }}>
              {cellSteps(ruler.from, ruler.to) * grid.feetPerCell} фт
            </text>
          </svg>
        )}
        {(vectorMarks.length > 0 || liveDraw || liveShape) && (
          <svg className="ui-board__vectors" width={width} height={height}>
            {vectorMarks.map((mark) => {
              const selected = mark.id === selectedMarkId;
              const stroke = mark.color ?? '#e6c278';
              const strokeW = mark.strokeWidth ?? 3;
              const fillOpacity = mark.opacity ?? 0.32;
              const clickable = !masterToolActive && (viewer === 'master' || Boolean(mark.note));
              const common = {
                className: 'ui-vector-mark',
                'data-hidden': mark.hidden ? '' : undefined,
                'data-selected': selected ? '' : undefined,
                onPointerDown: (event: React.PointerEvent) => {
                  if (event.button === 1 || spaceHeldRef.current) return;
                  if (viewer === 'player' && event.shiftKey) return;
                  if (!clickable || event.button !== 0) return;
                  event.stopPropagation();
                },
                onClick: (event: React.MouseEvent) => {
                  if (!clickable) return;
                  event.stopPropagation();
                  onMarkClick?.(mark);
                },
                style: { cursor: clickable ? 'pointer' : 'inherit' },
              };
              if (mark.kind === 'drawing' && mark.points && mark.points.length >= 2) {
                return (
                  <polyline
                    key={mark.id}
                    {...common}
                    points={mark.points.map((p) => `${p.x},${p.y}`).join(' ')}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={strokeW}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                );
              }
              if (mark.kind === 'shape' && mark.shape) {
                const dx = mark.dx ?? 0;
                const dy = mark.dy ?? 0;
                if (mark.shape === 'circle') {
                  return (
                    <circle
                      key={mark.id}
                      {...common}
                      cx={mark.x}
                      cy={mark.y}
                      r={Math.hypot(dx, dy)}
                      fill={stroke}
                      fillOpacity={fillOpacity}
                      stroke={stroke}
                      strokeWidth={strokeW}
                    />
                  );
                }
                if (mark.shape === 'square') {
                  return (
                    <rect
                      key={mark.id}
                      {...common}
                      x={Math.min(mark.x, mark.x + dx)}
                      y={Math.min(mark.y, mark.y + dy)}
                      width={Math.abs(dx)}
                      height={Math.abs(dy)}
                      fill={stroke}
                      fillOpacity={fillOpacity}
                      stroke={stroke}
                      strokeWidth={strokeW}
                    />
                  );
                }
                if (mark.shape === 'line') {
                  return (
                    <line
                      key={mark.id}
                      {...common}
                      x1={mark.x}
                      y1={mark.y}
                      x2={mark.x + dx}
                      y2={mark.y + dy}
                      stroke={stroke}
                      strokeWidth={Math.max(strokeW, 4)}
                      strokeLinecap="round"
                    />
                  );
                }
                return (
                  <polygon
                    key={mark.id}
                    {...common}
                    points={conePoints(mark.x, mark.y, dx, dy)}
                    fill={stroke}
                    fillOpacity={fillOpacity}
                    stroke={stroke}
                    strokeWidth={strokeW}
                  />
                );
              }
              return null;
            })}
            {liveDraw && liveDraw.points.length >= 2 && markTool && (
              <polyline
                points={liveDraw.points.map((p) => `${p.x},${p.y}`).join(' ')}
                fill="none"
                stroke={markTool.color}
                strokeWidth={markTool.strokeWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.85}
              />
            )}
            {liveShape && markTool && (
              liveShape.shape === 'circle' ? (
                <circle
                  cx={liveShape.x}
                  cy={liveShape.y}
                  r={Math.hypot(liveShape.dx, liveShape.dy)}
                  fill={markTool.color}
                  fillOpacity={markTool.opacity}
                  stroke={markTool.color}
                  strokeWidth={markTool.strokeWidth}
                />
              ) : liveShape.shape === 'square' ? (
                <rect
                  x={Math.min(liveShape.x, liveShape.x + liveShape.dx)}
                  y={Math.min(liveShape.y, liveShape.y + liveShape.dy)}
                  width={Math.abs(liveShape.dx)}
                  height={Math.abs(liveShape.dy)}
                  fill={markTool.color}
                  fillOpacity={markTool.opacity}
                  stroke={markTool.color}
                  strokeWidth={markTool.strokeWidth}
                />
              ) : liveShape.shape === 'line' ? (
                <line
                  x1={liveShape.x}
                  y1={liveShape.y}
                  x2={liveShape.x + liveShape.dx}
                  y2={liveShape.y + liveShape.dy}
                  stroke={markTool.color}
                  strokeWidth={Math.max(markTool.strokeWidth, 4)}
                  strokeLinecap="round"
                />
              ) : (
                <polygon
                  points={conePoints(liveShape.x, liveShape.y, liveShape.dx, liveShape.dy)}
                  fill={markTool.color}
                  fillOpacity={markTool.opacity}
                  stroke={markTool.color}
                  strokeWidth={markTool.strokeWidth}
                />
              )
            )}
            {liveShape && liveShapeLabel && Math.hypot(liveShape.dx, liveShape.dy) >= 8 && (
              <text
                x={liveShape.x + liveShape.dx + grid.cell * 0.25}
                y={liveShape.y + liveShape.dy - grid.cell * 0.25}
                fill="#ffffff"
                stroke="rgba(0,0,0,0.85)"
                strokeWidth={5}
                paintOrder="stroke"
                style={{ fontSize: Math.max(16, grid.cell * 0.34), fontWeight: 700, pointerEvents: 'none' }}
              >
                {liveShapeLabel}
              </text>
            )}
          </svg>
        )}
        {pinMarks.map((mark) => {
          const isMoving = draggedMark?.id === mark.id;
          const mx = isMoving ? draggedMark.x : mark.x;
          const my = isMoving ? draggedMark.y : mark.y;
          const scale = mark.size ?? 1;
          const clickable = Boolean(onMarkClick && (viewer === 'master' || mark.note));
          return (
            <div
              key={mark.id}
              className={`ui-mark ui-mark--${mark.kind}${clickable ? ' ui-mark--interactive' : ''}`}
              data-hidden={mark.hidden ? '' : undefined}
              data-selected={mark.id === selectedMarkId ? '' : undefined}
              style={
                {
                  left: mx,
                  top: my,
                  color: mark.color,
                  '--mark-cell': `${grid.cell * scale}px`,
                } as React.CSSProperties
              }
              onPointerDown={onMarkDown(mark)}
              title={mark.note ? 'Нажмите, чтобы открыть заметку' : undefined}
            >
              {mark.kind === 'icon' ? <GameIcon name={mark.icon} kind="item" /> : mark.text}
              {mark.note && <span className="ui-mark__note-dot" aria-hidden />}
            </div>
          );
        })}
        {dropCell && (
          <div
            className="ui-board__target"
            data-ok=""
            style={{
              left: grid.offsetX + dropCell.x * grid.cell,
              top: grid.offsetY + dropCell.y * grid.cell,
              width: grid.cell,
              height: grid.cell,
            }}
          />
        )}
        {ghostCell && placement && (
          <div
            className="ui-board__target"
            data-ok=""
            style={{
              left: grid.offsetX + ghostCell.x * grid.cell,
              top: grid.offsetY + ghostCell.y * grid.cell,
              width: placement.size * grid.cell,
              height: placement.size * grid.cell,
            }}
          />
        )}
        {marquee && (
          <div
            className="ui-board__marquee"
            style={{
              left: Math.min(marquee.startX, marquee.curX),
              top: Math.min(marquee.startY, marquee.curY),
              width: Math.abs(marquee.curX - marquee.startX),
              height: Math.abs(marquee.curY - marquee.startY),
            }}
          />
        )}
      </div>
      {/* Tokens, caliper and pings live in a 1:1 layer (no parent CSS scale), so portraits and UI stay razor-sharp at any zoom. */}
      <div
        className="ui-board__tokens"
        style={{ transform: `translate(${camera.x}px, ${camera.y}px)` }}
      >
        {tokens
          .filter((token) => viewer === 'master' || !token.hidden)
          .map((token) => {
            const isDragged = dragged?.id === token.id;
            const left = isDragged ? dragged.px : grid.offsetX + token.x * grid.cell;
            const top = isDragged ? dragged.py : grid.offsetY + token.y * grid.cell;
            const { id, x: _x, y: _y, movable, ...face } = token;
            return (
              <MapToken
                key={id}
                {...face}
                cell={grid.cell * camera.zoom}
                viewer={viewer}
                selected={selectedList.includes(id)}
                dragging={isDragged}
                carried={isDragged && !!dragged?.overMap}
                className={
                  [movable && 'ui-map-token--movable', highlightedIds.includes(id) && 'ui-map-token--hit'].filter(Boolean).join(' ') || undefined
                }
                style={{ transform: `translate(${left * camera.zoom}px, ${top * camera.zoom}px)` }}
                onPointerDown={onTokenDown(token)}
              />
            );
          })}
        {ghostCell && placement && (
          <MapToken
            name={placement.name}
            side={placement.side}
            size={placement.size}
            image={placement.image}
            icon={placement.icon}
            cell={grid.cell * camera.zoom}
            viewer="master"
            className="ui-map-token--ghost"
            style={{
              transform: `translate(${(grid.offsetX + ghostCell.x * grid.cell) * camera.zoom}px, ${(grid.offsetY + ghostCell.y * grid.cell) * camera.zoom}px)`,
            }}
          />
        )}
        {viewer === 'master' &&
          markTool &&
          (markTool.kind === 'icon' || markTool.kind === 'label') &&
          hoverWorld && (
            <div
              className={`ui-mark ui-mark--${markTool.kind} ui-mark--ghost`}
              style={
                {
                  left: Math.max(0, Math.min(width, hoverWorld.x)) * camera.zoom,
                  top: Math.max(0, Math.min(height, hoverWorld.y)) * camera.zoom,
                  color: markTool.color,
                  '--mark-cell': `${grid.cell * (markTool.size ?? 1) * camera.zoom}px`,
                } as React.CSSProperties
              }
              aria-hidden
            >
              {markTool.kind === 'icon' ? (
                <GameIcon name={markTool.icon ?? 'warning'} kind="item" />
              ) : (
                markTool.label?.trim() || 'Пометка'
              )}
            </div>
          )}
        {pings.map((ping) => (
          <span
            key={ping.id}
            className="ui-ping"
            style={
              {
                left: ping.x * camera.zoom,
                top: ping.y * camera.zoom,
                '--mark-cell': `${Math.max(44, Math.min(96, grid.cell * camera.zoom))}px`,
              } as React.CSSProperties
            }
          >
            <i />
            <i />
            <b>{ping.by}</b>
          </span>
        ))}
        {alignGrid && (
          <div
            className="ui-caliper"
            style={{
              left: (grid.offsetX + caliperCell.x * grid.cell) * camera.zoom,
              top: (grid.offsetY + caliperCell.y * grid.cell) * camera.zoom,
              width: caliperSpan * grid.cell * camera.zoom,
              height: caliperSpan * grid.cell * camera.zoom,
              backgroundSize: `${grid.cell * camera.zoom}px ${grid.cell * camera.zoom}px`,
            }}
            onPointerDown={onCaliperMoveDown}
            title="Перетащите, чтобы сдвинуть сетку"
          >
            <span className="ui-caliper__anchor" aria-hidden />
            <span className="ui-caliper__badge">
              {caliperSpan}×{caliperSpan} · {grid.cell} px
            </span>
            <button
              type="button"
              className="ui-caliper__handle"
              style={{ transform: 'translate(50%, 50%)' }}
              onPointerDown={onCaliperScaleDown}
              aria-label="Изменить размер клетки"
              title="Потяните, чтобы подогнать размер клетки"
            />
          </div>
        )}
      </div>
      {dragged?.overMap && draggedToken && (
        // Over the shelf the board clips the token: a small copy is carried under the hand instead.
        <div className="ui-board__carry" style={{ left: dragged.cx, top: dragged.cy }} aria-hidden>
          <MapToken {...draggedToken} size={1} cell={52} viewer={viewer} dragging />
          {dragged.group.length > 1 && <span className="ui-board__carry-count">×{dragged.group.length}</span>}
        </div>
      )}
      {/* Floating delete chip for a selected solid wall or light source (master-only). */}
      {viewer === 'master' && (selectedWallId || selectedLightId) && (
        <div
          className="absolute bottom-14 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded border border-frame-bright/70 bg-surface/95 px-3 py-1.5 text-xs text-ink shadow-lg"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span>{selectedWallId ? 'Выбрана стена' : 'Выбран источник света'}</span>
          <button
            type="button"
            className="rounded bg-danger/85 px-2 py-0.5 font-medium text-white hover:bg-danger"
            onClick={() => {
              if (selectedWallId && onRemoveWall) {
                onRemoveWall(selectedWallId);
                setSelectedWallId(null);
              } else if (selectedLightId && onRemoveLight) {
                onRemoveLight(selectedLightId);
                setSelectedLightId(null);
              }
            }}
          >
            Удалить (Del)
          </button>
          <button
            type="button"
            className="text-ink-faint hover:text-ink"
            onClick={() => {
              setSelectedWallId(null);
              setSelectedLightId(null);
            }}
          >
            Отмена
          </button>
        </div>
      )}
      {/* Off-screen ping direction indicators so players notice pings outside their current viewport. */}
      {viewportSize && pings.length > 0 && (() => {
        const rect = viewportSize;
        const pad = 28;
        return pings.map((ping) => {
          const sx = camera.x + ping.x * camera.zoom;
          const sy = camera.y + ping.y * camera.zoom;
          if (sx >= 0 && sx <= rect.width && sy >= 0 && sy <= rect.height) return null;
          const cx = rect.width / 2;
          const cy = rect.height / 2;
          const angle = Math.atan2(sy - cy, sx - cx);
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);
          const tx = cos !== 0 ? ((cos > 0 ? rect.width - pad : pad) - cx) / cos : Infinity;
          const ty = sin !== 0 ? ((sin > 0 ? rect.height - pad : pad) - cy) / sin : Infinity;
          const t = Math.min(Math.abs(tx), Math.abs(ty));
          const ex = Math.max(pad, Math.min(rect.width - pad, cx + cos * t));
          const ey = Math.max(pad, Math.min(rect.height - pad, cy + sin * t));
          const deg = Math.round((angle * 180) / Math.PI);
          return (
            <div key={`off-${ping.id}`} className="ui-ping-arrow" style={{ left: ex, top: ey }} aria-hidden>
              <span style={{ display: 'inline-block', transform: `rotate(${deg}deg)` }}>➤</span>
              <span>{ping.by}</span>
            </div>
          );
        });
      })()}
      {showHelp && (
        <div className="ui-board__help" aria-hidden>
          Shift+тянуть — линейка · Alt+клик — пинг · WASD/QEZC — шаг/камера · Space/СКМ — панорама
        </div>
      )}
      <div className="ui-board__zoom" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" onClick={() => zoomBy(1 / 1.25)} title="Отдалить" aria-label="Отдалить">
          −
        </button>
        <button type="button" onClick={zoomReset} title="Сбросить масштаб к 100%" aria-label="Масштаб 100%">
          {Math.round(camera.zoom * 100)}%
        </button>
        <button type="button" onClick={() => zoomBy(1.25)} title="Приблизить" aria-label="Приблизить">
          +
        </button>
      </div>
    </div>
  );
};
