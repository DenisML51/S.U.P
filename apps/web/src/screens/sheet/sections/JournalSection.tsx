import React, { useEffect, useMemo, useState } from 'react';
import { migrateCharacter, type Character, type CharacterRevisionSummaryDto, type HistoryEntry, type HistoryEntryType } from '@itd/schema';
import { toast } from 'react-hot-toast';
import { api } from '../../../data/api/client';
import { useCharacterStore } from '../../../store/useCharacterStore';
import { Dialog } from '../../../ui/Dialog';
import { Ledger, LedgerGroup } from '../../../ui/Ledger';
import { Button, cx } from '../../../ui/primitives';
import { foldRepeats } from '../parts/history';
import { locale } from '../../../i18n';

type Filter = 'all' | HistoryEntryType;

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Всё' },
  { id: 'health', label: 'Здоровье' },
  { id: 'sanity', label: 'Рассудок' },
  { id: 'resource', label: 'Ресурсы' },
  { id: 'inventory', label: 'Вещи' },
  { id: 'exp', label: 'Опыт' },
  { id: 'other', label: 'Броски и прочее' },
];

const TONE: Record<HistoryEntryType, string> = {
  health: 'var(--c-hp)',
  sanity: 'var(--c-sanity)',
  resource: 'var(--c-accent)',
  inventory: 'var(--c-warning)',
  exp: 'var(--c-xp)',
  other: 'var(--c-paper-muted)',
};

const dayKey = (timestamp: number) => new Date(timestamp).toDateString();

const dayTitle = (timestamp: number) => {
  const day = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (day.toDateString() === today.toDateString()) return 'Сегодня';
  if (day.toDateString() === yesterday.toDateString()) return 'Вчера';
  return day.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: day.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
};

/** Entries grouped by day, newest first, with repeats folded. */
const byDay = (entries: HistoryEntry[]) => {
  const groups: { key: string; title: string; entries: HistoryEntry[] }[] = [];
  for (const entry of [...entries].sort((a, b) => b.timestamp - a.timestamp)) {
    const key = dayKey(entry.timestamp);
    const last = groups[groups.length - 1];
    if (last?.key === key) last.entries.push(entry);
    else groups.push({ key, title: dayTitle(entry.timestamp), entries: [entry] });
  }
  return groups.map((group) => ({ ...group, lines: foldRepeats(group.entries) }));
};

/** The hero's chronicle: every roll, wound and find, as it happened at the table. */
export const JournalSection: React.FC<{ character: Character }> = ({ character }) => {
  const [filter, setFilter] = useState<Filter>('all');
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const undo = useCharacterStore((s) => s.undo);
  const undoIds = useCharacterStore((s) => s.undoable);
  const undoable = useMemo(() => new Set(undoIds), [undoIds]);
  const entries = character.history.filter((e) => filter === 'all' || e.type === filter);
  const groups = byDay(entries);

  return (
    <div className="mx-auto flex w-full max-w-[780px] flex-col gap-3">
      <nav className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Тип записей">
        {FILTERS.map((option) => (
          <button
            key={option.id}
            type="button"
            onClick={() => setFilter(option.id)}
            aria-current={filter === option.id}
            className={cx(
              'border-b pb-0.5 text-sm transition-colors',
              filter === option.id ? 'border-frame-bright text-ink' : 'border-transparent text-ink-faint hover:text-ink-muted',
            )}
          >
            {option.label}
          </button>
        ))}
      </nav>
      <Ledger
        log
        scroll={false}
        title="Журнал"
        aside={
          <span className="flex items-center gap-3">
            <span>{`записей: ${entries.length}`}</span>
            <Button size="row" variant="ghost" onClick={() => setRevisionsOpen(true)}>
              Снимки
            </Button>
          </span>
        }
      >
        {groups.map((group) => (
          <React.Fragment key={group.key}>
            <LedgerGroup>{group.title}</LedgerGroup>
            {group.lines.map(({ entry, last, count }) => (
              <li key={entry.id} className="ui-ledger__row group flex items-baseline gap-4 py-2 text-sm">
                <span className="w-11 shrink-0 tabular-nums opacity-60">
                  {new Date(entry.timestamp).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
                </span>
                <span className="mt-[0.45em] h-1.5 w-1.5 shrink-0 rotate-45" style={{ background: `rgb(${TONE[entry.type]})` }} aria-hidden />
                <span className="min-w-0 flex-1">
                  {entry.message}
                  {count > 1 && <span className="ml-2 tabular-nums opacity-60">×{count}</span>}
                </span>
                {undoable.has(last.id) && (
                  <button
                    type="button"
                    onClick={() => undo(last.id)}
                    title="Отменить эту запись и всё, что было после неё"
                    className="shrink-0 text-xs opacity-0 transition-opacity hover:underline focus-visible:opacity-100 group-hover:opacity-70"
                  >
                    отменить до сюда
                  </button>
                )}
              </li>
            ))}
          </React.Fragment>
        ))}
        {groups.length === 0 && <li className="py-6 text-sm opacity-60">Записей пока нет: броски, раны и находки появятся здесь сами.</li>}
      </Ledger>
      <RevisionsDialog open={revisionsOpen} characterId={character.id} onClose={() => setRevisionsOpen(false)} />
    </div>
  );
};

const RevisionsDialog: React.FC<{ open: boolean; characterId: string; onClose: () => void }> = ({
  open,
  characterId,
  onClose,
}) => {
  const updateCharacter = useCharacterStore((s) => s.updateCharacter);
  const [items, setItems] = useState<CharacterRevisionSummaryDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyRev, setBusyRev] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setItems(null);
    setError(null);
    api.characters
      .revisions(characterId)
      .then((list) => {
        if (!cancelled) setItems(list);
      })
      .catch(() => {
        if (!cancelled) setError('Не удалось загрузить снимки с сервера.');
      });
    return () => {
      cancelled = true;
    };
  }, [open, characterId]);

  const restore = async (rev: number) => {
    setBusyRev(rev);
    try {
      const full = await api.characters.revision(characterId, rev);
      const snapshot = migrateCharacter(full.data);
      await updateCharacter(
        () => ({ ...snapshot, id: characterId }),
        { log: { message: `Восстановлен снимок #${rev}`, type: 'other' } },
      );
      toast.success(`Лист откачен к снимку #${rev}`);
      onClose();
    } catch {
      toast.error('Не удалось восстановить снимок');
    } finally {
      setBusyRev(null);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      width="md"
      eyebrow="Точки восстановления"
      title="Снимки персонажа"
      footer={
        <Button variant="primary" onClick={onClose}>
          Закрыть
        </Button>
      }
    >
      <p className="mb-3 text-xs text-ink-faint">
        Сервер сохраняет снимки листа при изменениях (до 50 последних). Откат можно отменить обычной кнопкой «Отменить».
      </p>
      {error && <p className="py-4 text-sm text-danger">{error}</p>}
      {!error && !items && <p className="animate-pulse py-4 text-sm text-ink-faint">Загружаем снимки…</p>}
      {!error && items && items.length === 0 && (
        <p className="py-4 text-sm text-ink-faint">Снимков пока нет — они появятся после синхронизации правок.</p>
      )}
      {!error && items && items.length > 0 && (
        <ul className="max-h-[45vh] divide-y divide-line/40 overflow-y-auto pr-1">
          {items.map((rev) => (
            <li key={rev.revision} className="flex items-center justify-between gap-3 py-2 text-sm">
              <div>
                <span className="font-medium text-ink">Версия #{rev.revision}</span>
                <span className="ml-2 text-xs text-ink-muted">ур. {rev.level}</span>
                <span className="ml-2 text-xs tabular-nums text-ink-faint">
                  {new Date(rev.savedAt).toLocaleString(locale, {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
              <Button
                size="row"
                variant="secondary"
                disabled={busyRev !== null}
                onClick={() => void restore(rev.revision)}
              >
                {busyRev === rev.revision ? 'Откат…' : 'Восстановить'}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
};
