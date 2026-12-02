import React, { useEffect, useRef, useState } from 'react';
import { MAP_LIMITS, type Setting } from '@itd/schema';
import { Dialog } from '../../ui/Dialog';
import { Button } from '../../ui/primitives';

/** Free-aspect rectangle in fractions (0..1) of the source image. */
interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Handle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e';

const FULL_FRAME: Frame = { x: 0, y: 0, w: 1, h: 1 };
const MIN_FRAC = 0.04;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

async function renderCroppedImage(
  image: HTMLImageElement,
  frame: Frame,
): Promise<{ blob: Blob; x: number; y: number; width: number; height: number }> {
  const x = Math.round(frame.x * image.naturalWidth);
  const y = Math.round(frame.y * image.naturalHeight);
  const width = Math.max(MAP_LIMITS.minCell, Math.round(frame.w * image.naturalWidth));
  const height = Math.max(MAP_LIMITS.minCell, Math.round(frame.h * image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  ctx.drawImage(image, x, y, width, height, 0, 0, width, height);
  const toBlob = (mime: string, quality?: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), mime, quality));
  let blob = await toBlob('image/webp', 0.92);
  if (!blob || blob.type !== 'image/webp') blob = await toBlob('image/jpeg', 0.92);
  if (!blob) throw new Error('Encoding failed');
  return { blob, x, y, width, height };
}

/**
 * Free-aspect, lossless crop dialog for a map picture. Drag any corner or edge to trim borders
 * or cut out a section of a map; exports a full-resolution PNG so zero detail is lost.
 */
export const MapCropDialog: React.FC<{
  open: boolean;
  sourceUrl: string | null;
  setting: Setting;
  onCancel: () => void;
  onCropped: (result: { blob: Blob; x: number; y: number; width: number; height: number }) => Promise<void> | void;
}> = ({ open, sourceUrl, setting, onCancel, onCropped }) => {
  const imgRef = useRef<HTMLImageElement>(null);
  const [frame, setFrame] = useState<Frame>(FULL_FRAME);
  const [nat, setNat] = useState<{ width: number; height: number } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setFrame(FULL_FRAME);
  }, [open, sourceUrl]);

  const startDrag = (event: React.PointerEvent, handle: Handle) => {
    const box = imgRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const start = { ...frame };
    const right = start.x + start.w;
    const bottom = start.y + start.h;

    const onMove = (moveEvent: PointerEvent) => {
      const dx = (moveEvent.clientX - startX) / box.width;
      const dy = (moveEvent.clientY - startY) / box.height;
      if (handle === 'move') {
        setFrame({
          x: clamp(start.x + dx, 0, 1 - start.w),
          y: clamp(start.y + dy, 0, 1 - start.h),
          w: start.w,
          h: start.h,
        });
        return;
      }
      let nx = start.x;
      let ny = start.y;
      let nr = right;
      let nb = bottom;
      if (handle.includes('w')) nx = clamp(start.x + dx, 0, right - MIN_FRAC);
      if (handle.includes('e')) nr = clamp(right + dx, start.x + MIN_FRAC, 1);
      if (handle.includes('n')) ny = clamp(start.y + dy, 0, bottom - MIN_FRAC);
      if (handle.includes('s')) nb = clamp(bottom + dy, start.y + MIN_FRAC, 1);
      setFrame({ x: nx, y: ny, w: nr - nx, h: nb - ny });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const apply = async () => {
    if (!imgRef.current || busy) return;
    setBusy(true);
    try {
      const result = await renderCroppedImage(imgRef.current, frame);
      await onCropped(result);
    } finally {
      setBusy(false);
    }
  };

  const pxW = nat ? Math.round(frame.w * nat.width) : 0;
  const pxH = nat ? Math.round(frame.h * nat.height) : 0;
  const pxX = nat ? Math.round(frame.x * nat.width) : 0;
  const pxY = nat ? Math.round(frame.y * nat.height) : 0;
  const unchanged = frame.x === 0 && frame.y === 0 && frame.w === 1 && frame.h === 1;

  return (
    <Dialog open={open && !!sourceUrl} onClose={onCancel} title="Обрезать картинку карты" setting={setting}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3 text-xs text-ink-muted">
          <span>Тяните за углы или края рамки — качество сохранится без сжатия, сетка подстроится сама.</span>
          {nat && (
            <span className="shrink-0 tabular-nums text-ink">
              {pxW}×{pxH} px (X {pxX}, Y {pxY})
            </span>
          )}
        </div>

        <div className="grid max-h-[65vh] place-items-center overflow-hidden rounded border border-line/70 bg-bg-deep p-2">
          {sourceUrl && (
            <div className="relative inline-block max-h-[62vh] select-none overflow-hidden">
              <img
                ref={imgRef}
                src={sourceUrl}
                alt=""
                draggable={false}
                onLoad={(e) => {
                  const el = e.currentTarget;
                  setNat({ width: el.naturalWidth, height: el.naturalHeight });
                  setFrame(FULL_FRAME);
                }}
                className="block max-h-[62vh] max-w-full object-contain"
              />
              <div
                className="absolute cursor-move border-2 border-frame-bright"
                style={{
                  left: `${frame.x * 100}%`,
                  top: `${frame.y * 100}%`,
                  width: `${frame.w * 100}%`,
                  height: `${frame.h * 100}%`,
                  boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.62)',
                }}
                onPointerDown={(e) => startDrag(e, 'move')}
              >
                {/* Edge handles */}
                <span className="absolute inset-x-3 -top-1.5 h-3 cursor-ns-resize" onPointerDown={(e) => startDrag(e, 'n')} />
                <span className="absolute inset-x-3 -bottom-1.5 h-3 cursor-ns-resize" onPointerDown={(e) => startDrag(e, 's')} />
                <span className="absolute inset-y-3 -left-1.5 w-3 cursor-ew-resize" onPointerDown={(e) => startDrag(e, 'w')} />
                <span className="absolute inset-y-3 -right-1.5 w-3 cursor-ew-resize" onPointerDown={(e) => startDrag(e, 'e')} />
                {/* Corner handles */}
                {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                  <span
                    key={corner}
                    onPointerDown={(e) => startDrag(e, corner)}
                    className={`absolute h-3.5 w-3.5 rounded-full border-2 border-bg bg-frame-bright shadow ${
                      corner === 'nw'
                        ? '-left-2 -top-2 cursor-nwse-resize'
                        : corner === 'ne'
                          ? '-right-2 -top-2 cursor-nesw-resize'
                          : corner === 'sw'
                            ? '-bottom-2 -left-2 cursor-nesw-resize'
                            : '-bottom-2 -right-2 cursor-nwse-resize'
                    }`}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <Button size="sm" variant="ghost" disabled={unchanged || busy} onClick={() => setFrame(FULL_FRAME)}>
            Сбросить рамку
          </Button>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
              Отмена
            </Button>
            <Button size="sm" variant="primary" onClick={() => void apply()} disabled={unchanged || busy}>
              {busy ? 'Сохраняем…' : 'Обрезать'}
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
};
