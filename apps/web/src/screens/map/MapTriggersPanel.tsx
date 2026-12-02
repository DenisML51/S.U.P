import React, { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { ATTRIBUTES_LIST, SKILLS_LIST } from '@itd/game-logic';
import {
  MAP_LIMITS,
  type MapTriggerAction,
  type MapTriggerDto,
  type PartyMapDto,
  type RollCallKind,
} from '@itd/schema';
import { useMapStore } from '../../store/useMapStore';
import { Segmented, Select, Switch } from '../../ui/forms';
import { IconAdvantage, IconDice, IconDisadvantage, IconTrash } from '../../ui/icons';
import { Button, Field, IconButton, Input, SectionTitle, TextArea } from '../../ui/primitives';

const ACTION_KIND_LABEL: Record<MapTriggerAction['kind'], string> = {
  title: 'Титр локации',
  text: 'Текст игроку',
  roll: 'Запрос броска',
  transfer: 'Перенос на карту',
};

const ROLL_KIND_OPTIONS: { value: RollCallKind; label: string }[] = [
  { value: 'save', label: 'Спасбросок' },
  { value: 'ability', label: 'Характеристика' },
  { value: 'skill', label: 'Навык' },
  { value: 'plain', label: 'Свободный' },
];

const ATTRIBUTE_OPTIONS = ATTRIBUTES_LIST.map((a) => ({ value: a.id, label: a.name }));
const SKILL_OPTIONS = SKILLS_LIST.map((s) => ({ value: s.id, label: s.name }));

/**
 * Master's Triggers tab: draw rectangular cell regions on the map and attach automatic actions
 * (location title, narrative text, roll call, or transfer to another map with optional master
 * confirmation). Triggers fire only when a player walks their hero into the region.
 */
export const MapTriggersPanel: React.FC<{
  partyId: string;
  maps: PartyMapDto[];
  openMap: PartyMapDto;
  drawing: boolean;
  onToggleDrawing: () => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}> = ({ partyId, maps, openMap, drawing, onToggleDrawing, selectedId, onSelect }) => {
  const updateTrigger = useMapStore((s) => s.updateTrigger);
  const removeTrigger = useMapStore((s) => s.removeTrigger);

  const selected = openMap.triggers.find((t) => t.id === selectedId) ?? null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <p className="text-xs text-ink-faint">
          Триггеры видны только мастеру и срабатывают, когда игрок сам заводит своего героя в область.
        </p>
        <Button
          size="sm"
          variant={drawing ? 'primary' : 'ghost'}
          onClick={onToggleDrawing}
          disabled={openMap.triggers.length >= MAP_LIMITS.triggersPerMap}
        >
          {drawing ? 'Протяните прямоугольник на карте… (отмена)' : 'Нарисовать область триггера'}
        </Button>
      </div>

      {selected && (
        <TriggerEditor
          key={selected.id}
          trigger={selected}
          maps={maps}
          onSave={async (patch) => {
            await updateTrigger(partyId, selected.id, patch);
          }}
          onResetFired={async () => {
            await updateTrigger(partyId, selected.id, { resetFired: true });
          }}
          onDelete={async () => {
            if (await removeTrigger(partyId, selected.id)) onSelect(null);
          }}
        />
      )}

      <section className="flex flex-col gap-2">
        <SectionTitle>Триггеры на карте ({openMap.triggers.length})</SectionTitle>
        {openMap.triggers.length === 0 ? (
          <p className="text-xs text-ink-faint">Пока нет ни одной области триггера.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {openMap.triggers.map((trig) => (
              <li
                key={trig.id}
                onClick={() => onSelect(trig.id)}
                className={`flex cursor-pointer items-center gap-2 rounded border px-2.5 py-1.5 transition ${
                  trig.id === selectedId
                    ? 'border-frame-bright bg-frame/20'
                    : 'border-line/60 bg-inset/50 hover:border-frame/70'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-ink">{trig.name}</div>
                  <div className="text-[11px] text-ink-faint">
                    {trig.width}×{trig.height} кл. · действий: {trig.actions.length}
                    {trig.repeat ? ' · повтор' : trig.firedFor.length > 0 ? ` · сработал (${trig.firedFor.length})` : ''}
                  </div>
                </div>
                <IconButton
                  size={26}
                  label="Удалить триггер"
                  className="shrink-0 text-ink-faint hover:text-danger"
                  onClick={(e) => {
                    e.stopPropagation();
                    void removeTrigger(partyId, trig.id).then((ok) => {
                      if (ok && selectedId === trig.id) onSelect(null);
                    });
                  }}
                >
                  <IconTrash width={14} height={14} />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};

const TriggerEditor: React.FC<{
  trigger: MapTriggerDto;
  maps: PartyMapDto[];
  onSave: (patch: {
    name: string;
    x: number;
    y: number;
    width: number;
    height: number;
    actions: MapTriggerAction[];
    repeat: boolean;
  }) => Promise<void>;
  onResetFired: () => Promise<void>;
  onDelete: () => Promise<void>;
}> = ({ trigger, maps, onSave, onResetFired, onDelete }) => {
  const [name, setName] = useState(trigger.name);
  const [x, setX] = useState(trigger.x);
  const [y, setY] = useState(trigger.y);
  const [width, setWidth] = useState(trigger.width);
  const [height, setHeight] = useState(trigger.height);
  const [repeat, setRepeat] = useState(trigger.repeat);
  const [actions, setActions] = useState<MapTriggerAction[]>(trigger.actions);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(trigger.name);
    setX(trigger.x);
    setY(trigger.y);
    setWidth(trigger.width);
    setHeight(trigger.height);
    setRepeat(trigger.repeat);
    setActions(trigger.actions);
  }, [trigger]);

  const otherMapId = maps.find((m) => m.id !== trigger.mapId)?.id ?? maps[0]?.id ?? '';
  const mapOptions = maps.map((m) => ({ value: m.id, label: m.name }));

  const addAction = (kind: MapTriggerAction['kind']) => {
    if (actions.length >= MAP_LIMITS.triggerActions) return;
    if (kind === 'title') {
      setActions([...actions, { kind: 'title', title: name || 'Новая область', subtitle: '' }]);
    } else if (kind === 'text') {
      setActions([...actions, { kind: 'text', title: name || 'Событие', body: '' }]);
    } else if (kind === 'roll') {
      setActions([
        ...actions,
        { kind: 'roll', rollKind: 'save', key: 'dexterity', title: '', target: 12, mode: 'normal' },
      ]);
    } else if (kind === 'transfer' && otherMapId) {
      setActions([...actions, { kind: 'transfer', targetMapId: otherMapId, confirm: false }]);
    }
  };

  const updateAction = (index: number, next: MapTriggerAction) => {
    setActions(actions.map((a, i) => (i === index ? next : a)));
  };

  const removeAction = (index: number) => {
    setActions(actions.filter((_, i) => i !== index));
  };

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error('Введите название триггера');
      return;
    }
    for (const a of actions) {
      if (a.kind === 'title' && !a.title.trim()) {
        toast.error('Заполните заголовок титра или удалите пустое действие');
        return;
      }
      if (a.kind === 'text' && !a.body.trim()) {
        toast.error('Заполните текст сообщения или удалите пустое действие');
        return;
      }
    }
    setSaving(true);
    try {
      await onSave({
        name: trimmed,
        x: Math.max(0, x),
        y: Math.max(0, y),
        width: Math.max(1, width),
        height: Math.max(1, height),
        repeat,
        actions,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="flex flex-col gap-3 rounded border border-frame-bright/50 bg-inset/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <SectionTitle>Настройки триггера</SectionTitle>
        <IconButton size={26} label="Удалить триггер" className="text-ink-faint hover:text-danger" onClick={() => void onDelete()}>
          <IconTrash width={14} height={14} />
        </IconButton>
      </div>

      <Field label="Название">
        {(props) => <Input {...props} value={name} maxLength={MAP_LIMITS.triggerName} onChange={(e) => setName(e.target.value)} />}
      </Field>

      <div className="grid grid-cols-4 gap-1.5">
        <Field label="X">
          {(props) => (
            <Input
              {...props}
              type="number"
              min={1}
              value={x + 1}
              onChange={(e) => setX(Math.max(0, (Number(e.target.value) || 1) - 1))}
            />
          )}
        </Field>
        <Field label="Y">
          {(props) => (
            <Input
              {...props}
              type="number"
              min={1}
              value={y + 1}
              onChange={(e) => setY(Math.max(0, (Number(e.target.value) || 1) - 1))}
            />
          )}
        </Field>
        <Field label="Шир.">
          {(props) => <Input {...props} type="number" min={1} value={width} onChange={(e) => setWidth(Math.max(1, Number(e.target.value) || 1))} />}
        </Field>
        <Field label="Выс.">
          {(props) => <Input {...props} type="number" min={1} value={height} onChange={(e) => setHeight(Math.max(1, Number(e.target.value) || 1))} />}
        </Field>
      </div>

      <Switch
        checked={repeat}
        onChange={setRepeat}
        label="Повторять срабатывание при каждом входе"
      />

      {!repeat && trigger.firedFor.length > 0 && (
        <div className="flex items-center justify-between gap-2 rounded bg-bg/50 px-2 py-1 text-xs text-ink-muted">
          <span>Уже сработал для героев: {trigger.firedFor.length}</span>
          <Button size="sm" variant="ghost" onClick={() => void onResetFired()}>
            Сбросить
          </Button>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <div className="text-xs font-medium text-ink">Действия ({actions.length})</div>
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="ghost" onClick={() => addAction('title')}>
            + Титр
          </Button>
          <Button size="sm" variant="ghost" onClick={() => addAction('text')}>
            + Текст
          </Button>
          <Button size="sm" variant="ghost" onClick={() => addAction('roll')}>
            + Бросок
          </Button>
          {maps.length > 1 && (
            <Button size="sm" variant="ghost" onClick={() => addAction('transfer')}>
              + Перенос
            </Button>
          )}
        </div>

        {actions.map((action, idx) => (
          <div key={idx} className="flex flex-col gap-2 rounded border border-line/60 bg-bg/50 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-frame-bright">
                {ACTION_KIND_LABEL[action.kind]}
              </span>
              <IconButton
                size={22}
                label="Удалить действие"
                className="text-ink-faint hover:text-danger"
                onClick={() => removeAction(idx)}
              >
                <IconTrash width={12} height={12} />
              </IconButton>
            </div>

            {action.kind === 'title' && (
              <>
                <Input
                  value={action.title}
                  placeholder="Заголовок титра"
                  maxLength={MAP_LIMITS.name}
                  onChange={(e) => updateAction(idx, { ...action, title: e.target.value })}
                />
                <Input
                  value={action.subtitle}
                  placeholder="Подзаголовок (необязательно)"
                  maxLength={MAP_LIMITS.subtitle}
                  onChange={(e) => updateAction(idx, { ...action, subtitle: e.target.value })}
                />
              </>
            )}

            {action.kind === 'text' && (
              <>
                <Input
                  value={action.title}
                  placeholder="Заголовок окна"
                  maxLength={MAP_LIMITS.name}
                  onChange={(e) => updateAction(idx, { ...action, title: e.target.value })}
                />
                <TextArea
                  rows={3}
                  placeholder="Описание для игрока (поддерживается Markdown)…"
                  maxLength={MAP_LIMITS.triggerText}
                  value={action.body}
                  onChange={(e) => updateAction(idx, { ...action, body: e.target.value })}
                />
              </>
            )}

            {action.kind === 'roll' && (
              <>
                <Select<RollCallKind>
                  value={action.rollKind}
                  options={ROLL_KIND_OPTIONS}
                  onChange={(rollKind) => {
                    const nextKey =
                      rollKind === 'plain'
                        ? null
                        : rollKind === 'skill'
                          ? (SKILLS_LIST.some((s) => s.id === action.key) ? action.key : 'perception')
                          : (ATTRIBUTES_LIST.some((a) => a.id === action.key) ? action.key : 'dexterity');
                    updateAction(idx, { ...action, rollKind, key: nextKey });
                  }}
                />
                {(action.rollKind === 'save' || action.rollKind === 'ability') && (
                  <Select
                    value={action.key ?? 'dexterity'}
                    options={ATTRIBUTE_OPTIONS}
                    placeholder="Выберите характеристику"
                    onChange={(key) => updateAction(idx, { ...action, key })}
                  />
                )}
                {action.rollKind === 'skill' && (
                  <Select
                    value={action.key ?? 'perception'}
                    options={SKILL_OPTIONS}
                    placeholder="Выберите навык"
                    onChange={(key) => updateAction(idx, { ...action, key })}
                  />
                )}
                <Segmented<'normal' | 'advantage' | 'disadvantage'>
                  label="Режим броска"
                  value={action.mode}
                  onChange={(mode) => updateAction(idx, { ...action, mode })}
                  options={[
                    { value: 'disadvantage', title: 'Помеха', label: <IconDisadvantage width={16} height={16} />, tone: 'danger' },
                    { value: 'normal', title: 'Обычный', label: <IconDice width={16} height={16} /> },
                    { value: 'advantage', title: 'Преимущество', label: <IconAdvantage width={16} height={16} />, tone: 'success' },
                  ]}
                />
                <div className="grid grid-cols-3 gap-1.5">
                  <div className="col-span-2">
                    <Input
                      value={action.title}
                      placeholder="Название проверки"
                      maxLength={MAP_LIMITS.name}
                      onChange={(e) => updateAction(idx, { ...action, title: e.target.value })}
                    />
                  </div>
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    value={action.target ?? ''}
                    placeholder="СЛ"
                    onChange={(e) =>
                      updateAction(idx, {
                        ...action,
                        target: e.target.value === '' ? null : Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                      })
                    }
                  />
                </div>
              </>
            )}

            {action.kind === 'transfer' && (
              <>
                <Select
                  value={action.targetMapId}
                  options={mapOptions}
                  placeholder="Выберите карту"
                  onChange={(targetMapId) => updateAction(idx, { ...action, targetMapId })}
                />
                <Switch
                  checked={action.confirm}
                  onChange={(confirm) => updateAction(idx, { ...action, confirm })}
                  label="С подтверждением мастера"
                />
              </>
            )}
          </div>
        ))}
      </div>

      <Button size="sm" variant="primary" disabled={saving || !name.trim()} onClick={() => void submit()}>
        {saving ? 'Сохраняем…' : 'Сохранить триггер'}
      </Button>
    </section>
  );
};
