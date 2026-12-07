import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import type { CharacterPreview, PartyListItemDto } from '@itd/schema';
import { assetUrl } from '../../data/api/client';
import { useCharacterStore } from '../../store/useCharacterStore';
import { useNavStore } from '../../store/useNavStore';
import { usePartyStore } from '../../store/usePartyStore';
import { RULES_TITLE } from '../../systems';
import { CharacterArt } from '../../ui/CharacterArt';
import { Dialog } from '../../ui/Dialog';
import {
  IconCombat,
  IconCreate,
  IconEdit,
  IconExit,
  IconLink,
  IconNext,
  IconPrev,
  IconSettings,
  IconTable,
} from '../../ui/icons';
import { SettingEmblem } from '../../ui/ornaments';
import { Button, IconButton, Meter, Panel, cx } from '../../ui/primitives';
import { SettingBackdrop } from '../../ui/SettingBackdrop';
import { SettingScope, useDocumentSetting } from '../../ui/theme/SettingScope';
import { SETTING_INFO, settingOf } from '../../ui/theme/settings';
import { useAtLeast } from '../../ui/useBreakpoint';
import {
  HomeAtmosphere,
  InviteCodeField,
  heroOrigin,
  heroRank,
  partyRole,
  partyState,
  plural,
  usePartyEntry,
} from '../home/homeParts';
import { rememberLastHero } from '../home/lastHero';
import { pickFeaturedParty, rememberLastParty } from '../home/lastParty';
import { TakeHeroDialog } from '../home/TakeHeroDialog';
import { SyncBadge } from './SyncBadge';
import { Wordmark } from './Wordmark';

const EASE = [0.22, 1, 0.36, 1] as const;
const EXPAND_DURATION = 0.66;
const DECK_SLIDE_DURATION = 0.54;
const MAX_VISIBLE_DECK = 4;

interface BoxRect {
  left: number;
  top: number;
  width: number;
  height: number;
  radius: number;
}

interface BackdropLayer {
  uid: number;
  party: PartyListItemDto;
  /** `null` when settled/initial (no card expansion); non-null when expanding from a clicked card. */
  from: BoxRect | null;
  /** Viewport size in px at the moment expansion began, for unit-matched px→px interpolation. */
  to?: { width: number; height: number };
}

interface PartySelectProps {
  onCreate: () => void;
  onHome: () => void;
  onOpenSettings: () => void;
}

/** Formats a 1-based slide index as two digits ("01", "02", ...). */
const padIndex = (n: number) => String(n).padStart(2, '0');

/** Long party names step down so they stay balanced over the hero artwork. */
const heroTitleSize = (name: string) =>
  name.length > 34
    ? 'text-[clamp(1.85rem,3.6vw,3rem)]'
    : name.length > 20
      ? 'text-[clamp(2.15rem,4.3vw,3.6rem)]'
      : 'text-[clamp(2.45rem,5vw,4.35rem)]';

/**
 * Full-screen party showcase inspired by cinematic "Cards Opening" layouts: the active party takes
 * the entire viewport in its own world's theme and typography, while the remaining tables sit in a
 * horizontal card deck on the right. Clicking any card (or stepping with the arrows) expands that
 * exact card seamlessly from its bounds into the fullscreen background while the remaining cards
 * glide horizontally along a deterministic rail.
 */
export const PartySelect: React.FC<PartySelectProps> = ({ onCreate, onHome, onOpenSettings }) => {
  const parties = usePartyStore((s) => s.list);
  const heroes = useCharacterStore((s) => s.charactersList);
  const loadCharacter = useCharacterStore((s) => s.loadCharacter);
  const go = useNavStore((s) => s.go);
  const entry = usePartyEntry();
  const reducedMotion = useReducedMotion();
  const desktop = useAtLeast('desktop');

  const heroesById = useMemo(() => new Map(heroes.map((hero) => [hero.id, hero])), [heroes]);
  const seatedHeroesOf = useCallback(
    (party: PartyListItemDto): CharacterPreview[] =>
      party.myCharacterIds.flatMap((id) => {
        const hero = heroesById.get(id);
        return hero ? [hero] : [];
      }),
    [heroesById],
  );
  const openSeatedHero = useCallback(
    (hero: CharacterPreview) => {
      rememberLastHero(hero.id);
      void loadCharacter(hero.id);
    },
    [loadCharacter],
  );

  const items = useMemo(() => parties ?? [], [parties]);

  // Initial focused party: last remembered (or active/newest), matching HomeScreen.
  const [activeId, setActiveId] = useState<string | null>(() => pickFeaturedParty(parties)?.id ?? null);

  const activeIndex = useMemo(() => {
    if (!items.length) return -1;
    const found = activeId ? items.findIndex((p) => p.id === activeId) : -1;
    if (found >= 0) return found;
    const featured = pickFeaturedParty(items);
    const fallback = featured ? items.findIndex((p) => p.id === featured.id) : 0;
    return fallback >= 0 ? fallback : 0;
  }, [items, activeId]);

  const activeParty = activeIndex >= 0 ? items[activeIndex] : undefined;

  // Persistent 1–2 layer backdrop stack: when a newly expanded layer finishes, the older layer
  // underneath is simply dropped while the expanded layer keeps its exact React key & DOM node,
  // eliminating any swap flash or double animation.
  const seqRef = useRef(1);
  const [layers, setLayers] = useState<BackdropLayer[]>(() =>
    activeParty ? [{ uid: 1, party: activeParty, from: null }] : [],
  );
  const cardRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Keep backdrop stack synced if the list loads after mount, metadata updates, or active party disappears.
  useEffect(() => {
    if (!activeParty) {
      setLayers([]);
      return;
    }
    setLayers((prev) => {
      if (prev.length === 0) {
        seqRef.current += 1;
        return [{ uid: seqRef.current, party: activeParty, from: null }];
      }
      const top = prev[prev.length - 1]!;
      if (top.party.id === activeParty.id) {
        if (top.party === activeParty) return prev;
        return [...prev.slice(0, -1), { ...top, party: activeParty }];
      }
      // Active party changed externally (e.g. previous active party was deleted).
      seqRef.current += 1;
      return [{ uid: seqRef.current, party: activeParty, from: null }];
    });
  }, [activeParty]);

  // Preload cover images so card-to-fullscreen expansion never waits on image decode.
  useEffect(() => {
    for (const party of items) {
      if (!party.coverAssetId) continue;
      const img = new Image();
      img.src = assetUrl(party.coverAssetId);
    }
  }, [items]);

  useDocumentSetting('service');

  const [inviteOpen, setInviteOpen] = useState(false);
  const [takingPartyId, setTakingPartyId] = useState<string | null>(null);
  const takingParty = useMemo(
    () => items.find((p) => p.id === takingPartyId && p.myHeroes.length > 0) ?? null,
    [items, takingPartyId],
  );

  /** Expands `target` into the fullscreen background from its visible card box if mounted. */
  const selectParty = useCallback(
    (target: PartyListItemDto, explicitElement?: HTMLElement | null) => {
      if (!activeParty || target.id === activeParty.id) return;
      rememberLastParty(target.id);
      setActiveId(target.id);

      if (reducedMotion) {
        seqRef.current += 1;
        setLayers([{ uid: seqRef.current, party: target, from: null }]);
        return;
      }

      const el = explicitElement ?? cardRefs.current[target.id] ?? null;
      let from: BoxRect | null = null;
      if (el) {
        const rect = el.getBoundingClientRect();
        const visible = rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < window.innerWidth;
        if (visible) {
          const radius = Number.parseFloat(window.getComputedStyle(el).borderRadius);
          from = {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
            radius: Number.isFinite(radius) ? radius : 18,
          };
        }
      }

      seqRef.current += 1;
      const nextLayer: BackdropLayer = {
        uid: seqRef.current,
        party: target,
        from,
        to: from ? { width: window.innerWidth, height: window.innerHeight } : undefined,
      };
      setLayers((prev) => {
        const underneath = prev.length > 0 ? prev[prev.length - 1]! : { uid: 0, party: activeParty, from: null };
        return [underneath, nextLayer];
      });
    },
    [activeParty, reducedMotion],
  );

  const settleLayer = useCallback((uid: number) => {
    setLayers((prev) => {
      if (prev.length <= 1) return prev;
      const top = prev[prev.length - 1]!;
      if (top.uid !== uid) return prev;
      return [top];
    });
  }, []);

  const step = useCallback(
    (delta: number) => {
      if (items.length <= 1 || activeIndex < 0) return;
      const nextIndex = (activeIndex + delta + items.length) % items.length;
      const target = items[nextIndex];
      if (target) selectParty(target);
    },
    [items, activeIndex, selectParty],
  );

  const openActive = useCallback(() => {
    if (!activeParty) return;
    rememberLastParty(activeParty.id);
    entry.enter(activeParty);
  }, [activeParty, entry]);

  // Keyboard navigation (click/key-driven only — no auto-scroll).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        inviteOpen ||
        takingPartyId !== null ||
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (event.key === 'Escape') onHome();
      else if (event.key === 'ArrowRight') step(1);
      else if (event.key === 'ArrowLeft') step(-1);
      else if (event.key === 'Enter' && activeParty) openActive();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeParty, inviteOpen, onHome, openActive, step, takingPartyId]);

  const panned = useRef(false);

  // Cyclic queue of the other parties: leftmost card is always the next one in line.
  const deckParties = useMemo(() => {
    if (items.length <= 1 || activeIndex < 0) return [];
    return Array.from({ length: items.length - 1 }, (_, i) => items[(activeIndex + 1 + i) % items.length]!);
  }, [items, activeIndex]);

  const visibleDeck = desktop ? deckParties.slice(0, MAX_VISIBLE_DECK) : deckParties;

  // Measure the desktop deck rail width so the trailing "Собрать партию" card never overflows
  // past the right edge on half-screen / narrower desktop windows (the header button stays visible).
  const deckStageRef = useRef<HTMLDivElement>(null);
  const [deckStageWidth, setDeckStageWidth] = useState(0);
  useEffect(() => {
    const node = deckStageRef.current;
    if (!node) return;
    const measure = () => setDeckStageWidth(node.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [desktop, activeParty?.id]);

  const showNewDeckCard = useMemo(() => {
    if (!desktop) return true;
    if (items.length <= 1) return true;
    if (visibleDeck.length >= MAX_VISIBLE_DECK) return false;
    if (deckStageWidth <= 0) return false;
    const cardW = Math.max(160, Math.min(208, window.innerWidth * 0.132));
    const needed = visibleDeck.length * cardW * 1.1 + cardW;
    return needed <= deckStageWidth - 8;
  }, [desktop, items.length, visibleDeck.length, deckStageWidth]);

  const activeSeatedHeroes = useMemo(
    () => (activeParty ? seatedHeroesOf(activeParty) : []),
    [activeParty, seatedHeroesOf],
  );

  const world = activeParty?.setting ?? 'service';
  const progress = items.length > 0 && activeIndex >= 0 ? (activeIndex + 1) / items.length : 0;
  const isExpanding = layers.length > 1;

  return (
    <SettingScope setting="service" className="ui-party-select relative h-screen overflow-clip bg-bg max-lg:h-dvh">
      {/* ---------------------------------------------------------------- Layer 0–1: Persistent Backdrop Stack */}
      <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden bg-bg-deep">
        <HomeAtmosphere />
        {layers.map((layer, idx) => {
          const isTop = idx === layers.length - 1;
          const receding = !isTop && isExpanding;
          return (
            <BackdropSlide
              key={layer.uid}
              layer={layer}
              isTop={isTop}
              receding={receding}
              reduced={!!reducedMotion}
              onSettled={settleLayer}
            />
          );
        })}
      </div>

      {/* ---------------------------------------------------------------- Layer 2: Directional Scrim & World Tint */}
      <SettingScope
        setting={world}
        className="ui-morph pointer-events-none absolute inset-0 z-[4]"
        aria-hidden
      >
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(100deg, rgb(var(--c-bg-deep) / 0.92) 0%, rgb(var(--c-bg-deep) / 0.72) 34%, rgb(var(--c-bg-deep) / 0.28) 64%, rgb(var(--c-bg-deep) / 0.18) 100%)',
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(to bottom, rgb(var(--c-bg-deep) / 0.62) 0%, transparent 22%, transparent 56%, rgb(var(--c-bg-deep) / 0.88) 100%)',
          }}
        />
        <div
          className="absolute inset-0 opacity-60 transition-opacity duration-700"
          style={{
            background:
              'radial-gradient(65% 55% at 15% 25%, rgb(var(--c-frame-bright) / 0.14), transparent 70%)',
          }}
        />
      </SettingScope>

      {/* ---------------------------------------------------------------- Layer 3: Foreground UI */}
      <div
        className="relative z-10 flex h-full flex-col"
        onPointerDownCapture={() => {
          panned.current = false;
        }}
      >
        {/* Top bar */}
        <motion.header
          className="flex items-center justify-between gap-4 px-24 pt-10 max-xl:px-12 max-lg:px-8 max-lg:pt-6 max-sm:px-4 max-sm:pt-3"
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE, delay: 0.08 } }}
          exit={{ opacity: 0, y: -10, transition: { duration: 0.2 } }}
        >
          <Wordmark onHome={onHome} />
          <div className="flex items-center gap-2.5 max-sm:gap-1.5">
            <SyncBadge />
            <Button
              variant="secondary"
              size="sm"
              icon={<IconLink width={15} height={15} />}
              onClick={() => setInviteOpen(true)}
            >
              <span className="max-sm:hidden">Войти по коду</span>
              <span className="sm:hidden">Код</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<IconCreate width={15} height={15} />}
              onClick={onCreate}
              className="max-sm:hidden"
            >
              Собрать партию
            </Button>
            <IconButton label="Настройки" onClick={onOpenSettings}>
              <IconSettings width={22} height={22} />
            </IconButton>
          </div>
        </motion.header>

        {/* Main stage */}
        {parties === null ? (
          <main className="grid flex-1 place-items-center">
            <span className="animate-pulse text-sm text-ink-faint">Собираем партии…</span>
          </main>
        ) : !activeParty ? (
          <EmptyPartyStage onCreate={onCreate} onInvite={() => setInviteOpen(true)} onHome={onHome} />
        ) : (
          <motion.main
            className="flex min-h-0 flex-1 flex-col justify-end gap-8 pb-10 pl-24 pr-0 pt-6 max-xl:pl-12 max-lg:px-8 max-lg:pb-7 max-sm:gap-5 max-sm:px-4 max-sm:pb-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:items-stretch lg:gap-8 lg:pb-12"
            onPanStart={() => {
              panned.current = true;
            }}
            onPanEnd={(_, info) => {
              if (Math.abs(info.offset.x) < 48 || Math.abs(info.offset.x) < Math.abs(info.offset.y)) return;
              step(info.offset.x < 0 ? 1 : -1);
            }}
            onClickCapture={(event) => {
              if (!panned.current) return;
              panned.current = false;
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            {/* ---------------------------------------- Left Hero Details (Masked Reveals) */}
            <section className="relative z-10 flex min-w-0 max-w-[36rem] flex-col justify-center lg:mb-10 lg:self-center">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={activeParty.id}
                  exit={{ opacity: 0, y: -10, transition: { duration: 0.14, ease: [0.4, 0, 1, 1] } }}
                >
                  <SettingScope setting={activeParty.setting} className="ui-morph">
                    {/* Accent bar */}
                    <RevealLine delay={0.03} reduced={!!reducedMotion}>
                      <span className="mb-4 block h-[3px] w-10 rounded-full bg-frame-bright max-sm:mb-3" aria-hidden />
                    </RevealLine>

                    {/* Eyebrow: world + rulebook + live status */}
                    <RevealLine delay={0.07} reduced={!!reducedMotion}>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        <span className="text-xs font-medium uppercase tracking-[0.26em] text-frame-bright/95">
                          {SETTING_INFO[activeParty.setting].label}
                        </span>
                        {activeParty.rules && (
                          <span
                            className="ui-tag ui-rulebook"
                            style={{ '--tag-tone': 'var(--c-frame-bright)' } as React.CSSProperties}
                          >
                            {RULES_TITLE[activeParty.rules]}
                          </span>
                        )}
                        <PartyStatusPill party={activeParty} />
                      </div>
                    </RevealLine>

                    {/* Hero Headline */}
                    <RevealLine delay={0.12} reduced={!!reducedMotion}>
                      <h1
                        className={cx(
                          'ui-display ui-title mt-3 line-clamp-3 leading-[1.02] text-ink max-sm:mt-2',
                          heroTitleSize(activeParty.name),
                        )}
                      >
                        {activeParty.name}
                      </h1>
                    </RevealLine>

                    {/* Description & table summary */}
                    <RevealLine delay={0.18} reduced={!!reducedMotion}>
                      <div className="mt-4 space-y-2.5 max-sm:mt-3">
                        {activeParty.description && (
                          <p className="line-clamp-3 max-w-[33rem] text-[0.95rem] leading-relaxed text-ink/85 max-sm:line-clamp-2 max-sm:text-sm">
                            {activeParty.description}
                          </p>
                        )}
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted">
                          <span>{partyRole(activeParty)}</span>
                          <span aria-hidden>·</span>
                          <span>
                            {activeParty.memberCount}{' '}
                            {plural(activeParty.memberCount, 'участник', 'участника', 'участников')}
                          </span>
                          <span aria-hidden>·</span>
                          <span>
                            {activeParty.heroCount}{' '}
                            {plural(activeParty.heroCount, 'герой', 'героя', 'героев')}
                          </span>
                        </p>
                      </div>
                    </RevealLine>

                    {/* Seated hero(es) compact medallion (shown on narrow or short viewports; desktop uses the collector's HeroCard on the upper-right) */}
                    {activeSeatedHeroes.length > 0 && (
                      <RevealLine delay={0.21} reduced={!!reducedMotion}>
                        <div className="ui-party-hero-compact">
                          <SeatedHeroPlaque
                            heroes={activeSeatedHeroes}
                            onOpenHero={openSeatedHero}
                          />
                        </div>
                      </RevealLine>
                    )}

                    {/* Action Row */}
                    <RevealLine delay={0.23} reduced={!!reducedMotion}>
                      <div className="mt-7 flex flex-wrap items-center gap-3 max-sm:mt-5">
                        <button
                          type="button"
                          onClick={openActive}
                          aria-label={activeParty.inCombat ? 'Войти в бой' : 'Открыть стол'}
                          className="ui-party-select__orb grid h-12 w-12 shrink-0 place-items-center rounded-full shadow-lg transition-transform duration-300 hover:scale-105 active:scale-95"
                        >
                          {activeParty.inCombat ? (
                            <IconCombat width={20} height={20} />
                          ) : (
                            <IconTable width={20} height={20} />
                          )}
                        </button>

                        <SettingScope setting="service" className="contents">
                          <Button
                            variant="primary"
                            size="lg"
                            className="min-w-[190px] max-sm:min-w-0 max-sm:flex-1"
                            onClick={openActive}
                          >
                            {activeParty.inCombat
                              ? 'Войти в бой'
                              : activeParty.inSession
                                ? 'Войти в сессию'
                                : 'Открыть стол'}
                          </Button>

                          {activeParty.role === 'master' && (
                            <IconButton
                              label="Настройки партии"
                              size={44}
                              className="border border-white/15 bg-white/5 backdrop-blur-md hover:bg-white/15"
                              onClick={() => go({ screen: 'party-form', partyId: activeParty.id })}
                            >
                              <IconEdit width={18} height={18} />
                            </IconButton>
                          )}

                          {activeParty.role === 'player' &&
                            !activeParty.inSession &&
                            activeParty.myHeroes.length > 0 && (
                              <Button
                                variant="secondary"
                                size="md"
                                icon={<IconExit width={16} height={16} />}
                                onClick={() => setTakingPartyId(activeParty.id)}
                              >
                                Забрать героя
                              </Button>
                            )}
                        </SettingScope>
                      </div>
                    </RevealLine>
                  </SettingScope>
                </motion.div>
              </AnimatePresence>
            </section>

            {/* ---------------------------------------- Right Column: Collectible Hero Card + Deck + Controls */}
            <section className="relative z-10 flex min-h-0 min-w-0 flex-col justify-end gap-6 max-sm:gap-4 lg:h-full lg:justify-between lg:pr-10">
              {/* Upper-right collectible HeroCard (HeroSelect style) when the user has a hero seated here */}
              <div className="ui-party-hero-showcase hidden justify-end pr-14 pt-2 max-xl:pr-2 lg:flex">
                <AnimatePresence mode="wait" initial={false}>
                  {activeSeatedHeroes.length > 0 && (
                    <motion.div
                      key={`${activeParty.id}-${activeSeatedHeroes[0]!.id}`}
                      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 18, scale: 0.94 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.95 }}
                      transition={{ duration: 0.42, ease: EASE }}
                    >
                      <SeatedHeroCollectorCard
                        heroes={activeSeatedHeroes}
                        onOpenHero={openSeatedHero}
                      />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="flex min-w-0 flex-col gap-6 max-sm:gap-4">
              {/* Deterministic rail on desktop (zero layout-reflow jumps); horizontal scroll strip on mobile/tablet */}
              {desktop ? (
                <div ref={deckStageRef} className="ui-party-deck-stage relative w-full overflow-visible">
                  <AnimatePresence initial={false}>
                    {visibleDeck.map((party, slotIndex) => (
                      <RailDeckCard
                        key={party.id}
                        party={party}
                        seatedHeroes={seatedHeroesOf(party)}
                        slotIndex={slotIndex}
                        reduced={!!reducedMotion}
                        registerRef={(el) => {
                          cardRefs.current[party.id] = el;
                        }}
                        onPick={(el) => selectParty(party, el)}
                      />
                    ))}
                  </AnimatePresence>
                  {showNewDeckCard && (
                    <RailNewPartyCard
                      slotIndex={visibleDeck.length}
                      reduced={!!reducedMotion}
                      onClick={onCreate}
                    />
                  )}
                </div>
              ) : (
                <div className="ui-party-deck-stage ui-party-deck-track flex items-stretch gap-3.5 overflow-x-auto pb-1">
                  {visibleDeck.map((party) => (
                    <DeckCardFace
                      key={party.id}
                      party={party}
                      seatedHeroes={seatedHeroesOf(party)}
                      registerRef={(el) => {
                        cardRefs.current[party.id] = el;
                      }}
                      onPick={(el) => selectParty(party, el)}
                    />
                  ))}
                  {showNewDeckCard && <NewPartyCardFace onClick={onCreate} />}
                </div>
              )}

              {/* Bottom Controls Row: < > arrows · progress bar · 01 counter */}
              <SettingScope
                setting={world}
                className="ui-morph flex items-center gap-5 pr-14 max-lg:pr-0 max-sm:gap-3"
              >
                <div className="flex shrink-0 items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => step(-1)}
                    disabled={items.length <= 1}
                    aria-label="Предыдущая партия"
                    className="ui-party-nav-btn grid h-11 w-11 place-items-center rounded-full border border-white/20 bg-white/[0.06] text-ink backdrop-blur-md transition-all hover:border-frame-bright/75 hover:bg-white/[0.14] disabled:pointer-events-none disabled:opacity-30 max-sm:h-10 max-sm:w-10"
                  >
                    <IconPrev width={18} height={18} />
                  </button>
                  <button
                    type="button"
                    onClick={() => step(1)}
                    disabled={items.length <= 1}
                    aria-label="Следующая партия"
                    className="ui-party-nav-btn grid h-11 w-11 place-items-center rounded-full border border-white/20 bg-white/[0.06] text-ink backdrop-blur-md transition-all hover:border-frame-bright/75 hover:bg-white/[0.14] disabled:pointer-events-none disabled:opacity-30 max-sm:h-10 max-sm:w-10"
                  >
                    <IconNext width={18} height={18} />
                  </button>
                </div>

                {/* Progress Track */}
                <div
                  className="relative h-[2px] flex-1 overflow-hidden rounded-full bg-white/15"
                  aria-hidden
                >
                  <motion.div
                    className="h-full w-full origin-left rounded-full bg-frame-bright"
                    initial={false}
                    animate={{ scaleX: progress }}
                    transition={{ duration: 0.5, ease: EASE }}
                  />
                </div>

                {/* Large Numeric Counter (01 / 05) */}
                <div className="flex shrink-0 items-baseline gap-1.5" aria-live="polite">
                  <div className="relative overflow-hidden py-0.5">
                    {/* Invisible twin sizes the clip box to any world's numeric font (e.g. wide Poiret One). */}
                    <span
                      className="ui-numeric invisible block select-none px-1 text-[2.45rem] font-semibold leading-[1.05] tracking-tight max-sm:text-[1.85rem]"
                      aria-hidden
                    >
                      {padIndex(activeIndex + 1)}
                    </span>
                    <AnimatePresence mode="popLayout" initial={false}>
                      <motion.span
                        key={activeIndex}
                        className="ui-numeric absolute inset-0 flex items-center justify-end px-1 text-[2.45rem] font-semibold leading-[1.05] tracking-tight text-ink max-sm:text-[1.85rem]"
                        initial={reducedMotion ? { opacity: 0 } : { y: '80%', opacity: 0 }}
                        animate={{ y: '0%', opacity: 1 }}
                        exit={reducedMotion ? { opacity: 0 } : { y: '-80%', opacity: 0 }}
                        transition={{ duration: 0.38, ease: EASE }}
                      >
                        {padIndex(activeIndex + 1)}
                      </motion.span>
                    </AnimatePresence>
                  </div>
                  <span className="ui-numeric text-xs font-medium text-ink-faint">
                    / {padIndex(items.length)}
                  </span>
                </div>
              </SettingScope>
              </div>
            </section>
          </motion.main>
        )}
      </div>

      {/* Invite code modal */}
      <Dialog
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        setting="service"
        width="sm"
        eyebrow="Присоединиться к столу"
        title="Код приглашения"
        footer={
          <Button variant="ghost" onClick={() => setInviteOpen(false)}>
            Закрыть
          </Button>
        }
      >
        <p className="mb-4 text-sm leading-relaxed text-ink-muted">
          Введите 8-значный код, который дал мастер, чтобы открыть приглашение в партию.
        </p>
        <InviteCodeField
          autoFocus
          onFound={(found) => {
            setInviteOpen(false);
            entry.showInvite(found);
          }}
        />
      </Dialog>

      <TakeHeroDialog party={takingParty} onClose={() => setTakingPartyId(null)} />
      {entry.dialogs}
    </SettingScope>
  );
};

// ------------------------------------------------------------------------------------------------
// Visual Subcomponents
// ------------------------------------------------------------------------------------------------

/**
 * One layer of the persistent backdrop stack.
 * - Initial mount (`from === null` and bottom layer): stays calmly at fullscreen with a single gentle zoom-settle.
 * - Card click (`from !== null`): expands seamlessly from the clicked card's exact screen box to `100vw × 100dvh`,
 *   then remains mounted in place as the new base layer (zero DOM swap or double animation).
 * - Receding underneath a newer expanding layer: dims and scales slightly for depth.
 */
const BackdropSlide: React.FC<{
  layer: BackdropLayer;
  isTop: boolean;
  receding: boolean;
  reduced: boolean;
  onSettled: (uid: number) => void;
}> = ({ layer, isTop, receding, reduced, onSettled }) => {
  const { uid, party, from, to } = layer;
  const [settled, setSettled] = useState(!from);
  const settledRef = useRef(!from);
  const finish = () => {
    if (!isTop || settledRef.current) return;
    settledRef.current = true;
    setSettled(true);
    onSettled(uid);
  };

  if (from && to && !reduced) {
    return (
      <motion.div
        className={cx(
          'pointer-events-none overflow-hidden bg-bg-deep',
          settled ? 'absolute inset-0' : 'fixed will-change-[left,top,width,height,border-radius]',
        )}
        style={{ zIndex: isTop ? 2 : 1 }}
        initial={{
          left: from.left,
          top: from.top,
          width: from.width,
          height: from.height,
          borderRadius: from.radius,
          boxShadow: '0 24px 56px -14px rgba(0, 0, 0, 0.85)',
          scale: 1,
          filter: 'brightness(1) saturate(1)',
        }}
        animate={
          settled
            ? {
                left: 0,
                top: 0,
                width: '100%',
                height: '100%',
                borderRadius: 0,
                boxShadow: '0 0 0 0 rgba(0, 0, 0, 0)',
                scale: receding ? 1.04 : 1,
                filter: receding ? 'brightness(0.6) saturate(0.88)' : 'brightness(1) saturate(1)',
              }
            : {
                left: 0,
                top: 0,
                width: to.width,
                height: to.height,
                borderRadius: 0,
                boxShadow: '0 0 0 0 rgba(0, 0, 0, 0)',
                scale: receding ? 1.04 : 1,
                filter: receding ? 'brightness(0.6) saturate(0.88)' : 'brightness(1) saturate(1)',
              }
        }
        transition={settled && !receding ? { duration: 0 } : { duration: EXPAND_DURATION, ease: EASE }}
        onAnimationComplete={finish}
      >
        <PartyArt party={party} hero />
        {/* Subtle bright rim around the expanding card that dissolves smoothly as it meets the screen edges. */}
        <motion.span
          className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-white/20"
          initial={{ opacity: 1 }}
          animate={{ opacity: 0 }}
          transition={{ duration: 0.42, ease: EASE }}
          aria-hidden
        />
      </motion.div>
    );
  }

  return (
    <motion.div
      className="pointer-events-none absolute inset-0 overflow-hidden bg-bg-deep"
      style={{ zIndex: isTop ? 2 : 1 }}
      initial={reduced ? { opacity: 1 } : { opacity: isTop && uid > 1 ? 0 : 1, scale: 1.03 }}
      animate={
        receding
          ? { opacity: 1, scale: 1.04, filter: 'brightness(0.6) saturate(0.88)' }
          : { opacity: 1, scale: 1, filter: 'brightness(1) saturate(1)' }
      }
      transition={{ duration: EXPAND_DURATION, ease: EASE }}
      onAnimationComplete={finish}
    >
      <PartyArt party={party} hero />
    </motion.div>
  );
};

/** Full-bleed cover artwork of a party, or its world's engraving & emblem when no cover is uploaded. */
const PartyArt: React.FC<{ party: PartyListItemDto; hero?: boolean }> = ({ party, hero }) => {
  const src = party.coverAssetId ? assetUrl(party.coverAssetId) : undefined;
  return (
    <SettingScope setting={party.setting} className="relative h-full w-full overflow-hidden bg-bg-deep">
      {src ? (
        <img
          src={src}
          alt=""
          draggable={false}
          className="h-full w-full object-cover"
        />
      ) : (
        <>
          <SettingBackdrop setting={party.setting} strength={hero ? 1 : 0.92} frame={false} />
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background: hero
                ? 'radial-gradient(60% 60% at 68% 44%, rgb(var(--c-frame-bright) / 0.18), transparent 72%)'
                : 'radial-gradient(80% 70% at 50% 35%, rgb(var(--c-frame-bright) / 0.16), transparent 75%)',
            }}
          />
          <span
            className={cx(
              'pointer-events-none absolute inset-0 grid place-items-center',
              hero && 'lg:translate-x-[14%] lg:-translate-y-[6%]',
            )}
          >
            <SettingEmblem
              size={hero ? 200 : 68}
              className={hero ? 'text-frame-bright/25' : 'text-frame-bright/45'}
            />
          </span>
        </>
      )}
    </SettingScope>
  );
};

/** Masked line reveal: text glides smoothly upward out of a horizontal clip mask. */
const RevealLine: React.FC<{ delay: number; reduced: boolean; children: React.ReactNode }> = ({
  delay,
  reduced,
  children,
}) => (
  <div className="overflow-hidden">
    <motion.div
      initial={reduced ? { opacity: 0 } : { y: '72%', opacity: 0 }}
      animate={{ y: '0%', opacity: 1 }}
      transition={{ duration: reduced ? 0.18 : 0.48, delay: reduced ? 0 : delay, ease: EASE }}
    >
      {children}
    </motion.div>
  </div>
);

/** Live table status badge in the hero eyebrow row. */
const PartyStatusPill: React.FC<{ party: PartyListItemDto }> = ({ party }) => (
  <span
    className={cx(
      'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium backdrop-blur-sm',
      party.inCombat
        ? 'border-danger/45 bg-danger/15 text-danger'
        : party.inSession
          ? 'border-success/45 bg-success/15 text-success'
          : 'border-white/15 bg-white/[0.06] text-ink-muted',
    )}
  >
    {party.inCombat ? (
      <IconCombat width={12} height={12} />
    ) : (
      <span className={cx('ui-party-dot', party.inSession && 'ui-party-dot--live')} />
    )}
    <span>{partyState(party)}</span>
  </span>
);

/** Pure percentage horizontal offset for slot `i` (100% card width + 10% gap), natively interpolated on GPU. */
const railX = (slotIndex: number) => `${slotIndex * 110}%`;

/** Desktop rail card: positioned purely via GPU `x` with calm easing (no spring overshoot or layout jump). */
const RailDeckCard: React.FC<{
  party: PartyListItemDto;
  seatedHeroes: CharacterPreview[];
  slotIndex: number;
  reduced: boolean;
  registerRef: (el: HTMLButtonElement | null) => void;
  onPick: (el: HTMLButtonElement) => void;
}> = ({ party, seatedHeroes, slotIndex, reduced, registerRef, onPick }) => (
  <motion.div
    className="absolute left-0 top-0"
    initial={reduced ? { opacity: 0, x: railX(slotIndex) } : { opacity: 0, x: `${(slotIndex + 0.4) * 110}%` }}
    animate={{ opacity: 1, x: railX(slotIndex) }}
    exit={reduced ? { opacity: 0 } : { opacity: 0, transition: { duration: 0.04 } }}
    transition={{ duration: reduced ? 0.15 : DECK_SLIDE_DURATION, ease: EASE }}
  >
    <DeckCardFace party={party} seatedHeroes={seatedHeroes} registerRef={registerRef} onPick={onPick} />
  </motion.div>
);

const RailNewPartyCard: React.FC<{
  slotIndex: number;
  reduced: boolean;
  onClick: () => void;
}> = ({ slotIndex, reduced, onClick }) => (
  <motion.div
    className="absolute left-0 top-0"
    initial={false}
    animate={{ opacity: 1, x: railX(slotIndex) }}
    transition={{ duration: reduced ? 0.15 : DECK_SLIDE_DURATION, ease: EASE }}
  >
    <NewPartyCardFace onClick={onClick} />
  </motion.div>
);

/** Visual face of a party deck card (shared by desktop rail and mobile scroll strip). */
const DeckCardFace: React.FC<{
  party: PartyListItemDto;
  seatedHeroes: CharacterPreview[];
  registerRef: (el: HTMLButtonElement | null) => void;
  onPick: (el: HTMLButtonElement) => void;
}> = ({ party, seatedHeroes, registerRef, onPick }) => (
  <button
    ref={registerRef}
    type="button"
    onClick={(event) => onPick(event.currentTarget)}
    aria-label={`Выбрать партию: ${party.name}`}
    className="ui-party-deck-card group relative block shrink-0 overflow-hidden rounded-[18px] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-frame-bright"
  >
    <SettingScope setting={party.setting} className="relative flex h-full w-full flex-col">
      <div className="ui-party-deck-card__media absolute inset-0">
        <PartyArt party={party} />
      </div>

      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'linear-gradient(to top, rgb(var(--c-bg-deep) / 0.94) 0%, rgb(var(--c-bg-deep) / 0.56) 38%, transparent 70%)',
        }}
      />

      {/* Seated hero portrait badge(s) in top-left */}
      {seatedHeroes.length > 0 && (
        <div
          className="pointer-events-none absolute left-3 top-3 z-10 flex items-center -space-x-2"
          title={seatedHeroes.map((h) => h.name).join(', ')}
        >
          {seatedHeroes.slice(0, 3).map((hero) => (
            <span
              key={hero.id}
              className="ui-party-hero-pip relative h-8 w-8 overflow-hidden rounded-full bg-bg-deep shadow-md"
            >
              <CharacterArt source={hero} kind="portrait" className="h-full w-full" />
            </span>
          ))}
        </div>
      )}

      {(party.inCombat || party.inSession) && (
        <span
          className={cx(
            'absolute right-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium backdrop-blur-md',
            party.inCombat
              ? 'border-danger/50 bg-bg-deep/70 text-danger'
              : 'border-success/50 bg-bg-deep/70 text-success',
          )}
        >
          {party.inCombat ? (
            <IconCombat width={11} height={11} />
          ) : (
            <span className="ui-party-dot ui-party-dot--live" />
          )}
          <span>{party.inCombat ? 'Бой' : 'Идёт'}</span>
        </span>
      )}

      <div className="relative z-10 mt-auto p-4 max-sm:p-3">
        <span className="mb-2 block h-[2px] w-5 rounded-full bg-frame-bright/90 transition-all duration-300 group-hover:w-8" />
        <span className="block truncate text-[10px] uppercase tracking-[0.22em] text-frame-bright/85">
          {SETTING_INFO[party.setting].label}
        </span>
        <span className="ui-display ui-title mt-1 line-clamp-2 block text-[1.2rem] leading-[1.08] text-ink max-sm:text-[1.05rem]">
          {party.name}
        </span>
        <span className="mt-1.5 block truncate text-[11px] text-ink-muted">
          {partyRole(party)} · {party.memberCount}
        </span>
      </div>
    </SettingScope>
  </button>
);

/** Trailing glass card to start a new party right from the deck. */
const NewPartyCardFace: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label="Собрать новую партию"
    className="ui-party-deck-card ui-party-deck-card--new group relative flex shrink-0 flex-col items-center justify-center gap-3 overflow-hidden rounded-[18px] border border-dashed border-white/20 bg-white/[0.04] p-5 text-center backdrop-blur-md transition-colors hover:border-frame-bright/65 hover:bg-white/[0.09]"
  >
    <span className="grid h-12 w-12 place-items-center rounded-full border border-white/20 bg-white/[0.06] text-frame-bright transition-transform duration-300 group-hover:rotate-90 group-hover:border-frame-bright">
      <IconCreate width={22} height={22} />
    </span>
    <span className="ui-display text-lg leading-tight text-ink">Собрать партию</span>
    <span className="text-xs leading-snug text-ink-muted">Новый стол и свой мир</span>
  </button>
);

/**
 * Miniature collectible hero card in the style of `HeroSelect`: stands gracefully in the upper-right
 * quadrant of `PartySelect` wearing the hero's own world (`SettingScope`), full vertical art, subtle
 * resting tilt that straightens on hover, and a fanned mini-stack when the user runs multiple heroes.
 */
const SeatedHeroCollectorCard: React.FC<{
  heroes: CharacterPreview[];
  onOpenHero: (hero: CharacterPreview) => void;
}> = ({ heroes, onOpenHero }) => {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const safeIdx = selectedIdx < heroes.length ? selectedIdx : 0;
  const hero = heroes[safeIdx]!;
  const extras = heroes.filter((_, i) => i !== safeIdx).slice(0, 2);
  const setting = settingOf(hero);
  const rank = heroRank(hero);
  const origin = heroOrigin(hero);

  return (
    <div className="relative flex flex-col items-end gap-2">
      <div className="relative">
        {/* Fanned backing card(s) when the user has multiple heroes at this table */}
        {extras.map((extra, idx) => (
          <button
            key={extra.id}
            type="button"
            onClick={() => setSelectedIdx(heroes.findIndex((h) => h.id === extra.id))}
            title={extra.name}
            aria-label={`Показать героя: ${extra.name}`}
            className="ui-party-hero-card-back absolute inset-0 overflow-hidden rounded-[16px] border border-white/15 bg-bg-deep shadow-xl transition-transform duration-300 hover:brightness-110"
            style={{
              transform: `translate(${-(idx + 1) * 14}px, ${(idx + 1) * 6}px) rotate(${-(idx + 1) * 4.5}deg) scale(${0.95 - idx * 0.04})`,
              zIndex: 2 - idx,
            }}
          >
            <CharacterArt source={extra} kind="full" className="h-full w-full opacity-55" />
          </button>
        ))}

        {/* Primary collectible HeroCard */}
        <SettingScope
          setting={setting}
          className="ui-hero-card ui-party-hero-card-wrap relative z-10"
          data-focused
        >
          <Panel
            as="button"
            interactive
            active
            onClick={() => onOpenHero(hero)}
            aria-label={`Открыть лист: ${hero.name}`}
            className="ui-party-hero-card ui-morph group relative flex h-full w-full flex-col overflow-hidden p-0 text-left"
          >
            <CharacterArt source={hero} kind="full" className="absolute inset-0 h-full w-full transition-transform duration-500 group-hover:scale-105" />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-bg-deep from-10% via-bg-deep/65 via-38% to-transparent to-72%" />
            <div className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-bg-deep/70 to-transparent" />

            {/* Top ribbon: role & rank */}
            <div className="relative z-10 flex items-center justify-between gap-2 px-3 pt-2.5">
              <span className="rounded-full border border-frame-bright/45 bg-bg-deep/65 px-2 py-0.5 text-[9px] font-medium uppercase tracking-[0.18em] text-frame-bright backdrop-blur-sm">
                Ваш герой
              </span>
              <span className="ui-numeric rounded-full bg-bg-deep/70 px-2 py-0.5 text-[11px] font-semibold text-frame-bright backdrop-blur-sm">
                {rank.label} {rank.value}
              </span>
            </div>

            {/* Bottom hero identity + vitals */}
            <div className="relative z-10 mt-auto space-y-1.5 p-3.5">
              <div className="text-[9px] uppercase tracking-[0.22em] text-frame-bright/85">
                {SETTING_INFO[setting].label}
              </div>
              <div className="ui-display ui-hero-name line-clamp-2 text-[1.25rem] leading-[1.06] text-ink">
                {hero.name}
              </div>
              {origin && <div className="truncate text-[11px] text-ink-muted">{origin}</div>}
              <div className="flex items-center gap-2 pt-1">
                <Meter value={hero.currentHP} max={hero.maxHP} tone="hp" height={4} className="flex-1" label="Здоровье" />
                <span className="ui-numeric text-[10px] text-ink-muted">
                  {hero.currentHP}/{hero.maxHP}
                </span>
              </div>
              <div className="flex items-center justify-between pt-0.5 text-[10px] font-medium uppercase tracking-[0.16em] text-frame-bright/80 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                <span>Лист</span>
                <span aria-hidden>→</span>
              </div>
            </div>
          </Panel>
        </SettingScope>
      </div>
    </div>
  );
};

/**
 * Portrait medallion of the hero(es) the signed-in user brought to the active table.
 * Single hero: framed portrait, name, origin/rank, and micro HP meter; clicking opens the hero sheet.
 * Multiple heroes (master's own): overlapping portrait stack with quick buttons.
 */
const SeatedHeroPlaque: React.FC<{
  heroes: CharacterPreview[];
  onOpenHero: (hero: CharacterPreview) => void;
}> = ({ heroes, onOpenHero }) => {
  if (heroes.length === 1) {
    const hero = heroes[0]!;
    const rank = heroRank(hero);
    const origin = heroOrigin(hero);
    return (
      <button
        type="button"
        onClick={() => onOpenHero(hero)}
        aria-label={`Открыть лист: ${hero.name}`}
        className="ui-party-hero-plaque group mt-5 inline-flex max-w-full items-center gap-3.5 rounded-2xl border border-frame/35 bg-bg-deep/55 py-2 pl-2 pr-4 text-left backdrop-blur-md transition-all hover:border-frame-bright/70 hover:bg-bg-deep/75"
      >
        <span className="ui-party-hero-pip relative h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-inset shadow-md">
          <CharacterArt source={hero} kind="portrait" className="h-full w-full" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[10px] uppercase tracking-[0.22em] text-frame-bright/85">
            Ваш герой за столом
          </span>
          <span className="mt-0.5 flex items-baseline gap-2">
            <span className="truncate font-semibold text-ink group-hover:text-frame-bright">{hero.name}</span>
            <span className="ui-numeric shrink-0 text-xs text-ink-muted">
              {rank.label} {rank.value}
            </span>
          </span>
          <span className="mt-1 flex items-center gap-2.5">
            {origin && <span className="truncate text-[11px] text-ink-muted">{origin}</span>}
            <span className="flex shrink-0 items-center gap-1.5">
              <Meter value={hero.currentHP} max={hero.maxHP} tone="hp" height={4} className="w-16" label="Здоровье" />
              <span className="ui-numeric text-[10px] text-ink-faint">
                {hero.currentHP}/{hero.maxHP}
              </span>
            </span>
          </span>
        </span>
      </button>
    );
  }

  return (
    <div className="ui-party-hero-plaque mt-5 inline-flex max-w-full items-center gap-3 rounded-2xl border border-frame/35 bg-bg-deep/55 py-2 pl-2.5 pr-4 backdrop-blur-md">
      <div className="flex shrink-0 items-center -space-x-2.5">
        {heroes.slice(0, 4).map((hero) => (
          <button
            key={hero.id}
            type="button"
            onClick={() => onOpenHero(hero)}
            title={`Открыть лист: ${hero.name}`}
            aria-label={`Открыть лист: ${hero.name}`}
            className="ui-party-hero-pip relative h-10 w-10 overflow-hidden rounded-full bg-inset shadow-md transition-transform hover:z-10 hover:scale-110"
          >
            <CharacterArt source={hero} kind="portrait" className="h-full w-full" />
          </button>
        ))}
      </div>
      <div className="min-w-0">
        <div className="text-[10px] uppercase tracking-[0.22em] text-frame-bright/85">Ваши герои за столом</div>
        <div className="mt-0.5 truncate text-xs text-ink">{heroes.map((h) => h.name).join(' · ')}</div>
      </div>
    </div>
  );
};

/** Empty state if the user opens PartySelect while having no parties yet. */
const EmptyPartyStage: React.FC<{
  onCreate: () => void;
  onInvite: () => void;
  onHome: () => void;
}> = ({ onCreate, onInvite, onHome }) => (
  <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-6 text-center">
    <span className="mb-4 h-[3px] w-10 rounded-full bg-frame-bright/70" aria-hidden />
    <div className="text-xs uppercase tracking-[0.26em] text-ink-faint">Игра с мастером</div>
    <h1 className="ui-display mt-2 text-[clamp(2rem,4vw,3.2rem)] leading-tight text-ink">
      Пока нет ни одной партии
    </h1>
    <p className="mt-3 max-w-md text-sm leading-relaxed text-ink-muted">
      Соберите собственный стол и пригласите игроков, или присоединитесь к чужой кампании по коду приглашения.
    </p>
    <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
      <Button variant="primary" size="lg" icon={<IconCreate width={18} height={18} />} onClick={onCreate}>
        Собрать партию
      </Button>
      <Button variant="secondary" size="lg" icon={<IconLink width={17} height={17} />} onClick={onInvite}>
        Войти по коду
      </Button>
      <Button variant="ghost" size="md" onClick={onHome}>
        На главную
      </Button>
    </div>
  </main>
);
