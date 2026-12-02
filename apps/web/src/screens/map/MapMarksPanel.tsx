import React, { useEffect, useState } from 'react';
import { MAP_LIMITS, type MapMarkDto, type ShapeKind } from '@itd/schema';
import { useMapStore } from '../../store/useMapStore';
import { GameIcon, ICON_GROUPS, type GameIconId } from '../../ui/GameIcon';
import { IconTrash } from '../../ui/icons';
import { MarkdownField, Switch } from '../../ui/forms';
import { Button, Field, IconButton, Input, SectionTitle } from '../../ui/primitives';
import { t } from '../../i18n';
import type { BoardMarkTool } from './MapBoard';

const MARK_COLORS = ['#e6c278', '#f4ead5', '#d14949', '#5ec8ff', '#62c47d', '#c57ef2'] as const;

export interface MarkToolDraft extends BoardMarkTool {
  icon: GameIconId;
  label: string;
  size: number;
  hidden: boolean;
}

export const DEFAULT_MARK_DRAFT: MarkToolDraft = {
  kind: 'icon',
  shape: 'circle',
  icon: 'campfire',
  label: 'Секрет',
  color: '#e6c278',
  size: 1,
  strokeWidth: 4,
  opacity: 0.32,
  hidden: false,
};

const TOOLS: { id: string; label: string; kind: MarkToolDraft['kind']; shape?: ShapeKind }[] = [
  { id: 'icon', label: 'Иконка', kind: 'icon' },
  { id: 'label', label: 'Подпись', kind: 'label' },
  { id: 'drawing', label: 'Карандаш', kind: 'drawing' },
  { id: 'circle', label: 'Круг', kind: 'shape', shape: 'circle' },
  { id: 'cone', label: 'Конус', kind: 'shape', shape: 'cone' },
  { id: 'line', label: 'Линия', kind: 'shape', shape: 'line' },
  { id: 'square', label: 'Квадрат', kind: 'shape', shape: 'square' },
];

/**
 * Master's Marks tab in the map editor: pick a placement/drawing tool (icons from `gameIconCatalog`,
 * labels, freehand pencil, area shapes), inspect/edit a selected mark (including Markdown notes and
 * master-only visibility), or browse existing marks on the map.
 */
export const MapMarksPanel: React.FC<{
  partyId: string;
  marks: MapMarkDto[];
  activeToolId: string | null;
  draft: MarkToolDraft;
  selectedMark: MapMarkDto | null;
  /** Number of creatures caught inside the selected shape mark, and handler to open MassDamageDialog. */
  hitCount?: number;
  onMassDamage?: () => void;
  onSelectTool: (toolId: string | null, nextDraft?: Partial<MarkToolDraft>) => void;
  onDraftChange: (patch: Partial<MarkToolDraft>) => void;
  onSelectMark: (markId: string | null) => void;
  onFocusMark?: (mark: MapMarkDto) => void;
}> = ({
  partyId,
  marks,
  activeToolId,
  draft,
  selectedMark,
  hitCount = 0,
  onMassDamage,
  onSelectTool,
  onDraftChange,
  onSelectMark,
  onFocusMark,
}) => {
  const [iconQuery, setIconQuery] = useState('');
  const needle = iconQuery.trim().toLowerCase();
  const icons = ICON_GROUPS.flatMap((g) => g.icons).filter(
    (icon) => !needle || t(icon.label).toLowerCase().includes(needle) || icon.id.includes(needle),
  );

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <SectionTitle>Инструмент</SectionTitle>
          {activeToolId && (
            <Button size="sm" variant="ghost" onClick={() => onSelectTool(null)}>
              Сбросить
            </Button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {TOOLS.map((tool) => {
            const active = activeToolId === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() =>
                  active
                    ? onSelectTool(null)
                    : onSelectTool(tool.id, { kind: tool.kind, shape: tool.shape ?? draft.shape })
                }
                className={`rounded border px-2.5 py-1.5 text-left text-xs transition ${
                  active
                    ? 'border-frame-bright bg-frame/25 font-medium text-ink'
                    : 'border-line/60 bg-inset/50 text-ink-muted hover:border-frame/60 hover:text-ink'
                }`}
              >
                {tool.label}
              </button>
            );
          })}
        </div>
      </section>

      {activeToolId && (
        <section className="flex flex-col gap-3 rounded border border-line/70 bg-inset/45 p-3">
          <div className="flex items-center gap-1.5">
            {MARK_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => onDraftChange({ color: hex })}
                className={`h-6 w-6 rounded-full border transition ${
                  draft.color.toLowerCase() === hex
                    ? 'scale-110 border-frame-bright ring-2 ring-frame-bright/40'
                    : 'border-line/80 hover:scale-105'
                }`}
                style={{ backgroundColor: hex }}
                aria-label={hex}
              />
            ))}
            <input
              type="color"
              value={draft.color}
              onChange={(e) => onDraftChange({ color: e.target.value })}
              className="ml-auto h-6 w-8 cursor-pointer bg-transparent"
              title="Свой цвет"
            />
          </div>

          {draft.kind === 'icon' && (
            <div className="flex flex-col gap-2">
              <Input
                value={iconQuery}
                placeholder="Поиск иконки…"
                onChange={(e) => setIconQuery(e.target.value)}
              />
              <div className="ui-scroll grid max-h-36 grid-cols-6 gap-1 overflow-y-auto pr-1">
                {icons.slice(0, 48).map((icon) => (
                  <button
                    key={icon.id}
                    type="button"
                    title={icon.label}
                    onClick={() => onDraftChange({ icon: icon.id })}
                    className={`grid h-8 w-8 place-items-center rounded border transition ${
                      draft.icon === icon.id
                        ? 'border-frame-bright bg-frame/25 text-ink'
                        : 'border-line/50 bg-surface/60 text-ink-muted hover:border-frame/60 hover:text-ink'
                    }`}
                  >
                    <GameIcon name={icon.id} kind="item" size={16} />
                  </button>
                ))}
              </div>
            </div>
          )}

          {draft.kind === 'label' && (
            <Field label="Текст подписи">
              {(props) => (
                <Input
                  {...props}
                  value={draft.label}
                  maxLength={MAP_LIMITS.markText}
                  onChange={(e) => onDraftChange({ label: e.target.value })}
                />
              )}
            </Field>
          )}

          {(draft.kind === 'icon' || draft.kind === 'label') && (
            <label className="flex flex-col gap-1 text-xs text-ink-muted">
              <span>Масштаб ({draft.size.toFixed(1)}×)</span>
              <input
                type="range"
                min={0.6}
                max={2.5}
                step={0.1}
                value={draft.size}
                onChange={(e) => onDraftChange({ size: Number(e.target.value) })}
                className="ui-range w-full"
              />
            </label>
          )}

          {(draft.kind === 'drawing' || draft.kind === 'shape') && (
            <label className="flex flex-col gap-1 text-xs text-ink-muted">
              <span>Толщина линии ({draft.strokeWidth} px)</span>
              <input
                type="range"
                min={1}
                max={16}
                step={1}
                value={draft.strokeWidth}
                onChange={(e) => onDraftChange({ strokeWidth: Number(e.target.value) })}
                className="ui-range w-full"
              />
            </label>
          )}

          {draft.kind === 'shape' && (
            <label className="flex flex-col gap-1 text-xs text-ink-muted">
              <span>Заливка ({Math.round(draft.opacity * 100)}%)</span>
              <input
                type="range"
                min={10}
                max={80}
                step={5}
                value={Math.round(draft.opacity * 100)}
                onChange={(e) => onDraftChange({ opacity: Number(e.target.value) / 100 })}
                className="ui-range w-full"
              />
            </label>
          )}

          <Switch
            checked={draft.hidden}
            onChange={(hidden) => onDraftChange({ hidden })}
            label="Видно только мастеру"
          />

          <p className="text-[11px] text-ink-faint">
            {draft.kind === 'icon' || draft.kind === 'label'
              ? 'Кликните в любое место на карте, чтобы поставить пометку.'
              : 'Зажмите ЛКМ и проведите по карте.'}
          </p>
        </section>
      )}

      {selectedMark && (
        <MarkInspector
          partyId={partyId}
          mark={selectedMark}
          hitCount={selectedMark.kind === 'shape' ? hitCount : 0}
          onMassDamage={selectedMark.kind === 'shape' ? onMassDamage : undefined}
          onRemoved={() => onSelectMark(null)}
        />
      )}

      <section className="flex flex-col gap-1.5 border-t border-line/50 pt-3">
        <SectionTitle>На карте ({marks.length})</SectionTitle>
        {marks.length === 0 ? (
          <p className="text-xs text-ink-faint">Пометок пока нет. Alt+клик ставит пинг всем на карте.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {marks.map((mark) => {
              const label =
                mark.kind === 'label' && 'text' in mark.data
                  ? mark.data.text
                  : mark.kind === 'icon'
                    ? 'Иконка'
                    : mark.kind === 'drawing'
                      ? 'Рисунок'
                      : 'Фигура';
              return (
                <li key={mark.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectMark(mark.id);
                      onFocusMark?.(mark);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-left text-xs transition ${
                      selectedMark?.id === mark.id
                        ? 'border-frame-bright bg-frame/20 text-ink'
                        : 'border-line/50 bg-inset/40 text-ink-muted hover:border-frame/60 hover:text-ink'
                    }`}
                  >
                    <span className="truncate">{label}</span>
                    <span className="flex items-center gap-1.5 text-[10px] text-ink-faint">
                      {mark.note && <span>заметка</span>}
                      {mark.hidden && <span>скрыто</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};

const MarkInspector: React.FC<{
  partyId: string;
  mark: MapMarkDto;
  hitCount: number;
  onMassDamage?: () => void;
  onRemoved: () => void;
}> = ({ partyId, mark, hitCount, onMassDamage, onRemoved }) => {
  const updateMark = useMapStore((s) => s.updateMark);
  const removeMark = useMapStore((s) => s.removeMark);
  const [note, setNote] = useState(mark.note);
  const [text, setText] = useState(mark.kind === 'label' && 'text' in mark.data ? mark.data.text : '');

  useEffect(() => {
    setNote(mark.note);
    setText(mark.kind === 'label' && 'text' in mark.data ? mark.data.text : '');
  }, [mark.id, mark.note, mark.kind, mark.data]);

  return (
    <section className="flex flex-col gap-3 rounded border border-line/70 bg-inset/50 p-3">
      <div className="flex items-center justify-between gap-2">
        <SectionTitle>Выбранная пометка</SectionTitle>
        <IconButton
          label="Удалить пометку"
          size={30}
          className="text-danger hover:text-danger"
          onClick={async () => {
            if (await removeMark(partyId, mark.id)) onRemoved();
          }}
        >
          <IconTrash width={16} height={16} />
        </IconButton>
      </div>

      {mark.kind === 'label' && 'text' in mark.data && (
        <Field label="Подпись">
          {(props) => (
            <Input
              {...props}
              value={text}
              maxLength={MAP_LIMITS.markText}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => {
                const trimmed = text.trim();
                if (trimmed && trimmed !== ('text' in mark.data ? mark.data.text : '')) {
                  void updateMark(partyId, mark.id, { data: { ...mark.data, text: trimmed } });
                }
              }}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
          )}
        </Field>
      )}

      {mark.kind === 'shape' && (
        <div className="flex items-center justify-between gap-2 rounded border border-line/60 bg-surface/60 px-2.5 py-2 text-xs">
          <span className="text-ink-muted">Задето в области: {hitCount}</span>
          {onMassDamage && (
            <Button size="sm" variant="danger" onClick={onMassDamage}>
              Массовый урон
            </Button>
          )}
        </div>
      )}

      <Switch
        checked={mark.hidden}
        onChange={(hidden) => void updateMark(partyId, mark.id, { hidden })}
        label="Видно только мастеру"
      />

      {/* Style editing for existing marks (color, scale/stroke/opacity) */}
      <div className="flex flex-col gap-2 border-t border-line/50 pt-2">
        <div className="flex items-center gap-1.5">
          {MARK_COLORS.map((hex) => (
            <button
              key={hex}
              type="button"
              onClick={() => void updateMark(partyId, mark.id, { data: { ...mark.data, color: hex } })}
              className={`h-5 w-5 rounded-full border transition ${
                'color' in mark.data && mark.data.color.toLowerCase() === hex
                  ? 'scale-110 border-frame-bright ring-2 ring-frame-bright/40'
                  : 'border-line/80 hover:scale-105'
              }`}
              style={{ backgroundColor: hex }}
              aria-label={hex}
            />
          ))}
          {'color' in mark.data && (
            <input
              type="color"
              value={mark.data.color}
              onChange={(e) => void updateMark(partyId, mark.id, { data: { ...mark.data, color: e.target.value } })}
              className="ml-auto h-5 w-7 cursor-pointer bg-transparent"
              title="Свой цвет"
            />
          )}
        </div>
        {(mark.kind === 'icon' || mark.kind === 'label') && 'size' in mark.data && (
          <label className="flex flex-col gap-1 text-xs text-ink-muted">
            <span>Масштаб ({mark.data.size.toFixed(1)}×)</span>
            <input
              type="range"
              min={0.6}
              max={2.5}
              step={0.1}
              value={mark.data.size}
              onChange={(e) => void updateMark(partyId, mark.id, { data: { ...mark.data, size: Number(e.target.value) } })}
              className="ui-range w-full"
            />
          </label>
        )}
        {(mark.kind === 'drawing' || mark.kind === 'shape') && 'strokeWidth' in mark.data && (
          <label className="flex flex-col gap-1 text-xs text-ink-muted">
            <span>Толщина ({mark.data.strokeWidth} px)</span>
            <input
              type="range"
              min={1}
              max={16}
              step={1}
              value={mark.data.strokeWidth}
              onChange={(e) =>
                void updateMark(partyId, mark.id, { data: { ...mark.data, strokeWidth: Number(e.target.value) } })
              }
              className="ui-range w-full"
            />
          </label>
        )}
        {mark.kind === 'shape' && 'opacity' in mark.data && (
          <label className="flex flex-col gap-1 text-xs text-ink-muted">
            <span>Заливка ({Math.round(mark.data.opacity * 100)}%)</span>
            <input
              type="range"
              min={10}
              max={80}
              step={5}
              value={Math.round(mark.data.opacity * 100)}
              onChange={(e) =>
                void updateMark(partyId, mark.id, { data: { ...mark.data, opacity: Number(e.target.value) / 100 } })
              }
              className="ui-range w-full"
            />
          </label>
        )}
      </div>

      <Field label="Заметка по клику">
        {(props) => (
          <MarkdownField
            {...props}
            value={note}
            rows={3}
            placeholder="Описание, ловушка, подсказка игрокам…"
            onChange={(v) => setNote(v.slice(0, MAP_LIMITS.markNote))}
          />
        )}
      </Field>
      {note !== mark.note && (
        <Button
          size="sm"
          variant="primary"
          className="self-end"
          onClick={() => void updateMark(partyId, mark.id, { note })}
        >
          Сохранить заметку
        </Button>
      )}
    </section>
  );
};
