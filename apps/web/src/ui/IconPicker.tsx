import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  FABLE_ICON_GROUPS,
  GameIcon,
  ICON_COLORS,
  ICON_GROUPS,
  isFableIcon,
  resolveIcon,
  tileStyle,
  type IconKind,
} from './GameIcon';
import { cx } from './primitives';
import { t } from '../i18n';

type IconPackId = 'classic' | 'fable';

const ICON_PACKS: { id: IconPackId; label: string; groups: { label: string; icons: { id: string; label: string }[] }[] }[] = [
  { id: 'classic', label: 'Классика', groups: ICON_GROUPS },
  { id: 'fable', label: 'Второй пак', groups: FABLE_ICON_GROUPS },
];

/**
 * An entry's name with its icon beside it, as the combat bar shows it. A click on the icon opens
 * the picker under the row: colour, pack tabs, search and the pictures by group.
 */
export const IconNameField: React.FC<{
  kind: IconKind;
  iconName?: string;
  color?: string;
  onChange: (patch: { iconName?: string; color?: string }) => void;
  /** The name field itself. */
  children: React.ReactNode;
}> = ({ kind, iconName, color, onChange, children }) => {
  const [open, setOpen] = useState(false);
  const [pack, setPack] = useState<IconPackId>(() => (isFableIcon(iconName) ? 'fable' : 'classic'));
  const [query, setQuery] = useState('');
  const current = resolveIcon(iconName, kind);
  const needle = query.trim().toLowerCase();
  const activePack = ICON_PACKS.find((p) => p.id === pack) ?? ICON_PACKS[0]!;
  const groups = activePack.groups
    .map((group) => ({
      ...group,
      icons: needle ? group.icons.filter((icon) => t(icon.label).toLowerCase().includes(needle)) : group.icons,
    }))
    .filter((group) => group.icons.length > 0);

  return (
    <div>
      <div className="flex items-end gap-3">
        <button
          type="button"
          onClick={() => {
            if (!open) setPack(isFableIcon(iconName) ? 'fable' : 'classic');
            setOpen((v) => !v);
          }}
          aria-expanded={open}
          title="Иконка и цвет"
          className="ui-hud-slot ui-hud-slot--large ui-hud-slot--tile shrink-0"
          style={tileStyle(color)}
          data-kind={kind}
          data-active={open || undefined}
        >
          <GameIcon name={iconName} kind={kind} size={40} className="ui-hud-slot__icon" />
        </button>
        <div className="min-w-0 flex-1">{children}</div>
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            className="overflow-hidden"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="ui-icon-picker mt-3">
              <div className="flex flex-wrap items-center gap-3">
                <div role="radiogroup" aria-label="Цвет" className="flex items-center gap-1.5">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!color}
                    title="Цвет сеттинга"
                    onClick={() => onChange({ iconName, color: undefined })}
                    className={cx('ui-swatch ui-swatch--auto', !color && 'ui-swatch--selected')}
                  />
                  {ICON_COLORS.map((swatch) => (
                    <button
                      key={swatch.value}
                      type="button"
                      role="radio"
                      aria-checked={color === swatch.value}
                      title={swatch.label}
                      onClick={() => onChange({ iconName, color: swatch.value })}
                      className={cx('ui-swatch', color === swatch.value && 'ui-swatch--selected')}
                      style={{ background: swatch.value }}
                    />
                  ))}
                </div>
                <input
                  className="ui-input ml-auto h-8 w-48 py-0 text-sm"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  // Enter would submit the whole entry form.
                  onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
                  placeholder="Найти: меч, огонь…"
                  aria-label="Найти иконку"
                />
              </div>

              {/* Icon pack switcher tabs */}
              <div role="tablist" aria-label="Наборы иконок" className="mt-2.5 flex items-center gap-1 border-b border-line/60 pb-2">
                {ICON_PACKS.map((p) => {
                  const active = p.id === activePack.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setPack(p.id)}
                      className={cx(
                        'rounded-md px-2.5 py-1 text-xs transition',
                        active
                          ? 'border border-frame/70 bg-accent/20 text-frame-bright'
                          : 'border border-transparent text-ink-muted hover:text-ink',
                      )}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              <div className="ui-scroll mt-3 max-h-[15rem] space-y-3 overflow-y-auto pr-1">
                {groups.map((group) => (
                  <section key={group.label}>
                    <h4 className="mb-1.5 text-[11px] uppercase tracking-[0.16em] text-ink-faint">
                      {group.label}
                    </h4>
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(2.6rem,1fr))] gap-1.5">
                      {group.icons.map((icon) => (
                        <button
                          key={icon.id}
                          type="button"
                          title={icon.label}
                          aria-label={icon.label}
                          aria-pressed={current === icon.id}
                          onClick={() => onChange({ iconName: icon.id, color })}
                          className="ui-hud-slot ui-hud-slot--small"
                          data-active={current === icon.id || undefined}
                        >
                          <GameIcon name={icon.id} kind={kind} size={24} className="ui-hud-slot__icon" />
                        </button>
                      ))}
                    </div>
                  </section>
                ))}
                {groups.length === 0 && (
                  <p className="py-4 text-center text-sm text-ink-faint">Ничего не нашлось</p>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
