import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  canStand,
  cellSteps,
  pathFeet,
  straightPath,
  type Cell,
  type Footprint,
} from '@itd/game-logic';
import { GameIcon, type GameIconId } from '../../ui/GameIcon';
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
}

export interface BoardToken extends Omit<MapTokenProps, 'cell' | 'viewer' | 'selected' | 'dragging' | 'carried' | 'onPointerDown'> {
  id: string;
  x: number;
  y: number;
  /** Whether the viewer may move it. */
  movable: boolean;
}

/** A mark set freely on the map (px of the image): an icon or a text. */
export interface BoardMark {
  id: string;
  kind: 'icon' | 'label';
  x: number;
  y: number;
  icon?: GameIconId;
  text?: string;
  hidden?: boolean;
}

export interface BoardPing {
  id: string;
  x: number;
  y: number;
  by: string;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3;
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
  | { kind: 'token'; id: string; from: Cell; grabX: number; grabY: number; px: number; py: number; target: Cell; overMap: string | null; cx: number; cy: number }
  | { kind: 'ruler'; from: Cell; to: Cell };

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
  onTransfer?: (tokenId: string, mapId: string) => void;
  onDragOverMap?: (mapId: string | null) => void;
  onPing?: (at: { x: number; y: number }) => void;
  /** Bumped to fly the camera to a token. */
  focus?: { tokenId: string; nonce: number } | null;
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
  onTransfer,
  onDragOverMap,
  onPing,
  focus,
  onCellClick,
  children,
  className,
}) => {
  const viewport = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, zoom: 0.6 });
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const columns = Math.max(1, Math.floor((width - grid.offsetX) / grid.cell));
  const rows = Math.max(1, Math.floor((height - grid.offsetY) / grid.cell));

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

  // The camera starts on the middle of the map.
  useLayoutEffect(() => {
    const rect = viewport.current?.getBoundingClientRect();
    if (!rect) return;
    const zoom = Math.max(MIN_ZOOM, Math.min(1, Math.min(rect.width / width, rect.height / height) * 1.1));
    setCamera({ zoom, x: (rect.width - width * zoom) / 2, y: (rect.height - height * zoom) / 2 });
  }, [width, height]);

  const centerOn = useCallback(
    (wx: number, wy: number) => {
      const rect = viewport.current?.getBoundingClientRect();
      if (!rect) return;
      setCamera((c) => ({ ...c, x: rect.width / 2 - wx * c.zoom, y: rect.height / 2 - wy * c.zoom }));
    },
    [],
  );

  useEffect(() => {
    if (!focus) return;
    const token = tokens.find((t) => t.id === focus.tokenId);
    if (token) centerOn(grid.offsetX + (token.x + token.size / 2) * grid.cell, grid.offsetY + (token.y + token.size / 2) * grid.cell);
    // Only a new request moves the camera, not every change of the tokens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  // Zoom to the cursor. A native listener: React's wheel listener is passive and cannot stop the page scrolling.
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const sx = event.clientX - rect.left;
      const sy = event.clientY - rect.top;
      setCamera((c) => {
        const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, c.zoom * Math.exp(-event.deltaY * 0.0015)));
        return { zoom, x: sx - ((sx - c.x) / c.zoom) * zoom, y: sy - ((sy - c.y) / c.zoom) * zoom };
      });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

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

  // WASD / QEZC: a step of the selected token, or the camera.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.closest('input, textarea, select, [contenteditable]') || event.ctrlKey || event.metaKey || event.altKey)) return;
      const step = WASD[event.code];
      if (event.code === 'Escape') setSelected(null);
      if (!step) return;
      event.preventDefault();
      if (selected) tryStep(selected, step[0], step[1]);
      else if (Math.abs(step[0]) + Math.abs(step[1]) === 1) setCamera((c) => ({ ...c, x: c.x - step[0] * 80, y: c.y - step[1] * 80 }));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, tryStep]);

  const onViewportDown = (event: React.PointerEvent) => {
    if (event.button !== 0 || gesture) return;
    const world = toWorld(event.clientX, event.clientY);
    if (event.altKey) {
      onPing?.(world);
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    if (event.shiftKey) {
      const from = cellAt(world.x, world.y);
      setGesture({ kind: 'ruler', from, to: from });
      return;
    }
    setGesture({ kind: 'pan', startX: event.clientX, startY: event.clientY, camX: camera.x, camY: camera.y, moved: false });
  };

  const onTokenDown = (token: BoardToken) => (event: React.PointerEvent) => {
    if (event.button !== 0 || event.altKey || event.shiftKey) return;
    event.stopPropagation();
    setSelected(token.id);
    if (!token.movable) return;
    viewport.current!.setPointerCapture(event.pointerId);
    const world = toWorld(event.clientX, event.clientY);
    const left = grid.offsetX + token.x * grid.cell;
    const top = grid.offsetY + token.y * grid.cell;
    setGesture({
      kind: 'token',
      id: token.id,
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

  const onPointerMove = (event: React.PointerEvent) => {
    if (!gesture) return;
    if (gesture.kind === 'pan') {
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      setCamera((c) => ({ ...c, x: gesture.camX + dx, y: gesture.camY + dy }));
      if (!gesture.moved && Math.hypot(dx, dy) > 4) setGesture({ ...gesture, moved: true });
      return;
    }
    const world = toWorld(event.clientX, event.clientY);
    if (gesture.kind === 'ruler') {
      setGesture({ ...gesture, to: cellAt(world.x, world.y) });
      return;
    }
    const px = world.x - gesture.grabX;
    const py = world.y - gesture.grabY;
    // The token's top left corner goes to the nearest node of the grid: the token lands where it is seen.
    const snapped = cellAt(px + grid.cell / 2, py + grid.cell / 2);
    const under = document.elementsFromPoint(event.clientX, event.clientY).find((el) => (el as HTMLElement).dataset?.mapDrop) as HTMLElement | undefined;
    const overMap = under?.dataset.mapDrop ?? null;
    if (overMap !== gesture.overMap) onDragOverMap?.(overMap);
    setGesture({ ...gesture, px, py, target: snapped, overMap, cx: event.clientX, cy: event.clientY });
  };

  const onPointerUp = () => {
    if (!gesture) return;
    if (gesture.kind === 'pan' && !gesture.moved) {
      setSelected(null);
      if (onCellClick) {
        const world = toWorld(gesture.startX, gesture.startY);
        const cell = cellAt(world.x, world.y);
        if (cell.x >= 0 && cell.y >= 0 && cell.x < columns && cell.y < rows) onCellClick(cell);
      }
    }
    if (gesture.kind === 'token') {
      onDragOverMap?.(null);
      const token = tokens.find((t) => t.id === gesture.id);
      if (gesture.overMap && onTransfer) onTransfer(gesture.id, gesture.overMap);
      else if (token && moveAllowed(gesture, token)) onMove(gesture.id, gesture.target, straightPath(gesture.from, gesture.target));
    }
    setGesture(null);
  };

  const moveAllowed = (g: Extract<Gesture, { kind: 'token' }>, token: BoardToken) => {
    if (g.target.x === g.from.x && g.target.y === g.from.y) return false;
    const left = speedLeft?.(token.id);
    if (left !== undefined && cellSteps(g.from, g.target) * grid.feetPerCell > left) return false;
    return canStand({ ...g.target, size: token.size }, viewer === 'master' ? [] : others(token.id), columns, rows);
  };

  const dragged = gesture?.kind === 'token' ? gesture : null;
  const draggedToken = dragged ? tokens.find((t) => t.id === dragged.id) : undefined;
  // Over the shelf the token is not walking the board: no path, no target cell.
  const path = dragged && !dragged.overMap ? straightPath(dragged.from, dragged.target) : null;
  const ok = dragged && draggedToken ? moveAllowed(dragged, draggedToken) || (dragged.target.x === dragged.from.x && dragged.target.y === dragged.from.y) : true;
  const feet = path ? pathFeet(path, grid.feetPerCell) : 0;
  const ruler = gesture?.kind === 'ruler' ? gesture : null;
  const center = (c: Cell, size = 1) => ({
    x: grid.offsetX + (c.x + size / 2) * grid.cell,
    y: grid.offsetY + (c.y + size / 2) * grid.cell,
  });

  return (
    <div
      ref={viewport}
      className={`ui-board ${className ?? ''}`}
      data-gesture={gesture?.kind}
      onPointerDown={onViewportDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div
        className="ui-board__world"
        style={{ width, height, transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})` }}
      >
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
        {children}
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
            {path && path.length > 1 && <span className="ui-board__feet">{feet} фт</span>}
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
        {marks
          .filter((mark) => viewer === 'master' || !mark.hidden)
          .map((mark) => (
            <div
              key={mark.id}
              className={`ui-mark ui-mark--${mark.kind}`}
              data-hidden={mark.hidden ? '' : undefined}
              style={{ left: mark.x, top: mark.y, '--mark-cell': `${grid.cell}px` } as React.CSSProperties}
            >
              {mark.kind === 'icon' ? <GameIcon name={mark.icon} kind="item" /> : mark.text}
            </div>
          ))}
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
                cell={grid.cell}
                viewer={viewer}
                selected={selected === id}
                dragging={isDragged}
                carried={isDragged && !!dragged?.overMap}
                className={movable ? 'ui-token--movable' : undefined}
                style={{ transform: `translate(${left}px, ${top}px)` }}
                onPointerDown={onTokenDown(token)}
              />
            );
          })}
        {pings.map((ping) => (
          <span key={ping.id} className="ui-ping" style={{ left: ping.x, top: ping.y, '--mark-cell': `${grid.cell}px` } as React.CSSProperties}>
            <i />
            <i />
            <b>{ping.by}</b>
          </span>
        ))}
      </div>
      {dragged?.overMap && draggedToken && (
        // Over the shelf the board clips the token: a small copy is carried under the hand instead.
        <div className="ui-board__carry" style={{ left: dragged.cx, top: dragged.cy }} aria-hidden>
          <MapToken {...draggedToken} size={1} cell={52} viewer={viewer} dragging />
        </div>
      )}
      <div className="ui-board__zoom" aria-hidden>
        {Math.round(camera.zoom * 100)}%
      </div>
    </div>
  );
};
