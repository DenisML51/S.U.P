import React from 'react';
import type { MapMarkDto, Setting } from '@itd/schema';
import { Dialog } from '../../ui/Dialog';
import { GameIcon, type GameIconId } from '../../ui/GameIcon';
import { Prose } from '../../ui/Prose';
import { Button } from '../../ui/primitives';
import type { BoardMark } from './MapBoard';

/** Converts a server `MapMarkDto` into a `BoardMark` for `MapBoard`. */
export function toBoardMark(mark: MapMarkDto): BoardMark {
  if (mark.kind === 'icon' && 'icon' in mark.data) {
    return {
      id: mark.id,
      kind: 'icon',
      x: mark.x,
      y: mark.y,
      icon: mark.data.icon as GameIconId,
      color: mark.data.color,
      size: mark.data.size,
      note: mark.note,
      hidden: mark.hidden,
    };
  }
  if (mark.kind === 'label' && 'text' in mark.data) {
    return {
      id: mark.id,
      kind: 'label',
      x: mark.x,
      y: mark.y,
      text: mark.data.text,
      color: mark.data.color,
      size: mark.data.size,
      note: mark.note,
      hidden: mark.hidden,
    };
  }
  if (mark.kind === 'drawing' && 'points' in mark.data) {
    return {
      id: mark.id,
      kind: 'drawing',
      x: mark.x,
      y: mark.y,
      points: mark.data.points,
      color: mark.data.color,
      strokeWidth: mark.data.strokeWidth,
      note: mark.note,
      hidden: mark.hidden,
    };
  }
  const shapeData = mark.data as { shape: 'circle' | 'cone' | 'line' | 'square'; dx: number; dy: number; color: string; opacity: number; strokeWidth: number };
  return {
    id: mark.id,
    kind: 'shape',
    x: mark.x,
    y: mark.y,
    shape: shapeData.shape,
    dx: shapeData.dx,
    dy: shapeData.dy,
    color: shapeData.color,
    opacity: shapeData.opacity,
    strokeWidth: shapeData.strokeWidth,
    note: mark.note,
    hidden: mark.hidden,
  };
}

/** 53-degree D&D cone polygon vertices from apex `(x, y)` toward `(x + dx, y + dy)`. */
export function conePoints(x: number, y: number, dx: number, dy: number): string {
  const len = Math.hypot(dx, dy);
  if (len < 1) return `${x},${y}`;
  const angle = Math.atan2(dy, dx);
  const half = Math.atan(0.5);
  const side = len / Math.cos(half);
  const p1x = x + Math.cos(angle - half) * side;
  const p1y = y + Math.sin(angle - half) * side;
  const p2x = x + Math.cos(angle + half) * side;
  const p2y = y + Math.sin(angle + half) * side;
  return `${x},${y} ${p1x.toFixed(1)},${p1y.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)}`;
}

/** Markdown note modal opened when clicking a mark that carries a note. */
export const MarkNoteDialog: React.FC<{
  mark: MapMarkDto | null;
  setting: Setting;
  onClose: () => void;
}> = ({ mark, setting, onClose }) => {
  if (!mark) return null;
  const title =
    mark.kind === 'label' && 'text' in mark.data
      ? mark.data.text
      : mark.kind === 'icon'
        ? 'Заметка на карте'
        : 'Заметка области';
  return (
    <Dialog open onClose={onClose} title={title} setting={setting}>
      <div className="flex flex-col gap-4">
        {mark.kind === 'icon' && 'icon' in mark.data && (
          <div className="flex items-center gap-2 text-frame-bright">
            <GameIcon name={mark.data.icon as GameIconId} kind="item" size={24} />
          </div>
        )}
        <Prose className="text-ink">{mark.note}</Prose>
        <div className="flex justify-end">
          <Button size="sm" onClick={onClose}>
            Закрыть
          </Button>
        </div>
      </div>
    </Dialog>
  );
};
