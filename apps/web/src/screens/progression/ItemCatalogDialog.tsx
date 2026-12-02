import React, { useMemo, useState } from 'react';
import { ITEM_RARITY_LABELS, ITEM_RARITY_ORDER, saveItem } from '@itd/game-logic';
import { DND_MAGIC_ITEMS, instantiateMagicItem, type MagicItemPreset } from '@itd/game-logic/dnd';
import type { ItemRarity } from '@itd/schema';
import { toast } from 'react-hot-toast';
import { compareText, t } from '../../i18n';
import { useCharacterStore } from '../../store/useCharacterStore';
import { Dialog } from '../../ui/Dialog';
import { Segmented } from '../../ui/forms';
import { Button, Input } from '../../ui/primitives';
import { withBuild } from '../sheet/useInventory';

type RarityFilter = 'all' | ItemRarity;

const RARITY_FILTERS: { value: RarityFilter; label: string }[] = [
  { value: 'all', label: 'Все' },
  ...ITEM_RARITY_ORDER.filter((r) => r !== 'artifact').map((r) => ({ value: r, label: ITEM_RARITY_LABELS[r] })),
];

/**
 * D&D 2024 magic items catalog (+1/+2/+3 weapons & armor, wondrous protection, ability belts,
 * spellcasting foci, charged wands/staves, potions) loaded on demand inside the progression chunk.
 */
export const ItemCatalogDialog: React.FC<{ open: boolean; onClose: () => void; onOwn: () => void }> = ({
  open,
  onClose,
  onOwn,
}) => {
  const updateCharacter = useCharacterStore((s) => s.updateCharacter);
  const [query, setQuery] = useState('');
  const [rarity, setRarity] = useState<RarityFilter>('all');

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return DND_MAGIC_ITEMS.filter((item) => rarity === 'all' || item.rarity === rarity)
      .filter(
        (item) =>
          !q ||
          t(item.name).toLowerCase().includes(q) ||
          t(item.itemClass).toLowerCase().includes(q) ||
          t(item.description).toLowerCase().includes(q),
      )
      .sort((a, b) => compareText(a.name, b.name));
  }, [query, rarity]);

  const add = (preset: MagicItemPreset) => {
    const entry = instantiateMagicItem(preset);
    updateCharacter((doc) => withBuild(saveItem(doc, entry)), {
      log: { message: `Получен магический предмет: ${entry.name}`, type: 'inventory' },
    });
    toast.success(`Добавлено: ${entry.name}`);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      width="lg"
      eyebrow="D&D 2024 · сокровищница"
      title="Магические предметы"
      footerStart={
        <Button variant="ghost" onClick={onOwn}>
          Свой предмет
        </Button>
      }
      footer={
        <Button variant="primary" onClick={onClose}>
          Готово
        </Button>
      }
    >
      <div className="space-y-3">
        <Input
          aria-label="Поиск"
          placeholder="Поиск: меч +1, плащ защиты, пояс, жезл…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          data-autofocus
        />
        <Segmented
          label="Редкость"
          value={rarity}
          onChange={setRarity}
          options={RARITY_FILTERS}
          className="ui-segmented--compact w-full"
        />
        <ul className="max-h-[50vh] divide-y divide-line/40 overflow-y-auto pr-1">
          {items.map((preset) => (
            <li key={preset.id} className="flex items-start gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-ink">{preset.name}</span>
                  <span className="rounded border border-frame/50 bg-frame/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-frame-bright">
                    {ITEM_RARITY_LABELS[preset.rarity]}
                  </span>
                  {preset.requiresAttunement && (
                    <span className="text-[11px] text-ink-faint">настройка</span>
                  )}
                </div>
                <p className="mt-0.5 line-clamp-2 text-xs text-ink-muted">{preset.description}</p>
              </div>
              <Button size="row" variant="secondary" onClick={() => add(preset)}>
                Добавить
              </Button>
            </li>
          ))}
          {items.length === 0 && <li className="py-6 text-center text-sm text-ink-faint">Ничего не найдено</li>}
        </ul>
      </div>
    </Dialog>
  );
};
