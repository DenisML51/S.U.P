import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import type { CharacterPreview, PartyListItemDto } from '@itd/schema';
import { useCharacterStore } from '../../store/useCharacterStore';
import { useNavStore } from '../../store/useNavStore';
import { CharacterArt, fullArtSrc } from '../../ui/CharacterArt';
import { IconCombat, IconCreate, IconExit, IconImport, IconTable } from '../../ui/icons';
import { useAtLeast } from '../../ui/useBreakpoint';
import { Button, IconButton, cx } from '../../ui/primitives';
import { SettingScope } from '../../ui/theme/SettingScope';
import { SETTING_INFO, settingOf } from '../../ui/theme/settings';
import {
  HomeHeader,
  HeroVitals,
  HomeAtmosphere,
  InviteCodeField,
  PartyPicture,
  heroOrigin,
  partyRole,
  partyState,
  plural,
  useHomeItems,
  usePartyEntry,
} from './homeParts';
import { rememberLastHero } from './lastHero';
import { rememberLastParty } from './lastParty';
import { TakeHeroDialog } from './TakeHeroDialog';
import { usePartyStore } from '../../store/usePartyStore';
import { takeInviteCode } from '../../useBrowserHistory';
import { useHasSoloDraft } from '../create/useDraftState';
import { pageTone, readArt, type Rgb } from './artTone';
import { figureMask } from './figureMask';

const EASE = [0.22, 1, 0.36, 1] as const;

/** Enters from one side, `delay` seconds after the page. */
const enter = (from: { x?: number; y?: number }, delay = 0) => ({
  initial: { opacity: 0, ...from },
  animate: { opacity: 1, x: 0, y: 0, transition: { duration: 0.6, ease: EASE, delay } },
  exit: { opacity: 0, ...from, transition: { duration: 0.25 } },
});

/**
 * The first screen after signing in. The hero takes the page: their art stands large on the right,
 * the whole height of the screen. On the left a narrow column reads like a menu: the hero last
 * played, ready to go on, then the latest party as a featured card with a seamless entry into the
 * full party showcase. The page wears the service theme and never changes with the cursor; each
 * hero and table wears its own world inside its picture.
 */
export const HomeScreen: React.FC<{ onOpenSettings: () => void }> = ({ onOpenSettings }) => {
  const go = useNavStore((s) => s.go);
  const startCreation = useNavStore((s) => s.startCreation);
  const resumable = useHasSoloDraft();
  const loadCharacter = useCharacterStore((s) => s.loadCharacter);
  const importFromJSON = useCharacterStore((s) => s.importFromJSON);
  const fileInput = useRef<HTMLInputElement>(null);
  const { heroes, parties, lastHero: hero, lastParty } = useHomeItems();
  const entry = usePartyEntry();
  const preview = usePartyStore((s) => s.preview);
  const [takingHero, setTakingHero] = useState(false);

  // Came by an invitation link: the invitation opens as if its code were typed.
  useEffect(() => {
    const code = takeInviteCode();
    if (code) void preview(code).then((found) => found && entry.showInvite({ code, preview: found }));
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The colour where the hero's art meets the page; the dark around the hero takes a little of it.
  const [tone, setTone] = useState<Rgb | null>(null);

  const play = (id: string) => {
    rememberLastHero(id);
    void loadCharacter(id);
  };
  /** Hero select opens on the hero shown here, even when it is only the newest one, not yet played. */
  const allHeroes = () => {
    if (hero) rememberLastHero(hero.id);
    go({ screen: 'heroes' });
  };
  /** Party select opens on the party shown here. */
  const allParties = () => {
    if (lastParty) rememberLastParty(lastParty.id);
    go({ screen: 'parties' });
  };
  const create = () => startCreation();
  /** A hero brought from a file (an export from here) opens on its sheet, as from hero select. */
  const onImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) await importFromJSON(file).catch(() => {});
  };
  const newParty = () => go({ screen: 'party-form' });
  // Below the tablet width the tables section leaves the page for the dedicated party showcase.
  const phone = !useAtLeast('tablet');

  const takingParty = takingHero && lastParty && lastParty.myHeroes.length > 0 ? lastParty : null;
  const lastPartyHeroes = useMemo(
    () =>
      lastParty
        ? lastParty.myCharacterIds.flatMap((id) => {
            const found = heroes.find((h) => h.id === id);
            return found ? [found] : [];
          })
        : [],
    [heroes, lastParty],
  );

  return (
    <SettingScope
      setting="service"
      className="ui-hub relative h-screen overflow-clip bg-bg max-lg:h-dvh"
      style={tone ? ({ '--hub-tone': `rgb(${tone.join(' ')})` } as React.CSSProperties) : undefined}
    >
      <HomeAtmosphere />
      <div className="ui-hub-lift pointer-events-none absolute inset-0" aria-hidden />

      {/* ---------------------------------------------------------------- The art, behind everything */}
      {/* The art's area is the right 58% on a wide screen; on a narrow one it keeps at least 44rem and
          runs on under the menu, so the hero is not shrunk while there is height to spare. */}
      {hero && (
        <motion.div className="absolute inset-y-0 left-[max(0px,min(42%,calc(100%-44rem)))] right-0" {...enter({ x: 40 }, 0.1)}>
          <HeroFigure key={hero.id} hero={hero} onTone={setTone} />
        </motion.div>
      )}

      {/* On a phone the hero's name stands over the art: the dark rises from below to hold it. */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-bg via-bg/75 to-transparent sm:hidden"
        aria-hidden
      />

      <div className="relative z-10 flex h-full flex-col">
        <HomeHeader
          onOpenSettings={onOpenSettings}
          extra={
            phone && (
              <Button
                variant="secondary"
                size="sm"
                icon={<IconTable width={16} height={16} />}
                onClick={allParties}
              >
                Партии
                {!!parties?.length && <span className="text-ink-faint">{parties.length}</span>}
              </Button>
            )
          }
        />

        {/* The menu keeps its own width rather than the art's share of the screen: on a narrow window
            it no longer squeezes, and the art simply runs on underneath it. */}
        <main className="flex min-h-0 w-full max-w-[46rem] flex-1 flex-col pb-[clamp(1.5rem,4.5vh,3rem)] pl-24 pr-6 pt-[clamp(1rem,3.5vh,2.5rem)] max-lg:px-8 max-sm:px-4">
          {/* ---------------------------------------------------------------- The hero */}
          {/* On a phone the hero stands at the foot of the art, as on a cover. */}
          <motion.section className="max-sm:mt-auto" {...enter({ x: -24 }, 0.15)}>
            {hero ? (
              <>
                <HeroTitle hero={hero} />
                <div className="mt-[clamp(1.25rem,2.6vh,1.75rem)] flex items-center gap-3">
                  <Button
                    variant="primary"
                    size="lg"
                    className="min-w-[200px] max-sm:min-w-0 max-sm:flex-1"
                    onClick={() => play(hero.id)}
                  >
                    Лист
                  </Button>
                  <Button variant="secondary" size="lg" onClick={allHeroes}>
                    Все герои
                    <span className="text-ink-faint">{heroes.length}</span>
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="text-[11px] uppercase tracking-[0.26em] text-ink-faint">Одиночная игра</div>
                <div className="ui-display mt-2 text-[3rem] leading-tight text-ink">Первый герой</div>
                <AddCard
                  className="mt-6"
                  title={resumable ? 'Продолжить создание' : 'Создать героя'}
                  hint="Выберите мир и соберите героя: лист, бой и кубики — всё здесь"
                  onClick={create}
                />
                {/* A hero kept in a file can come in instead of being made anew. */}
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-3"
                  icon={<IconImport width={16} height={16} />}
                  onClick={() => fileInput.current?.click()}
                >
                  Импорт из файла
                </Button>
                <input ref={fileInput} type="file" accept=".json,application/json" className="hidden" onChange={onImport} />
              </>
            )}
          </motion.section>

          {/* ---------------------------------------------------------------- Latest party */}
          {!phone && (
            <motion.section
              className="ui-hub-smoke mt-[clamp(1.5rem,5vh,3rem)] flex min-h-0 flex-1 flex-col"
              {...enter({ x: -24 }, 0.22)}
            >
              <div className="ui-hub-rule mb-6" aria-hidden />

              <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
                <div>
                  <div className="whitespace-nowrap text-[11px] uppercase tracking-[0.26em] text-ink-faint">
                    {lastParty ? 'Последняя партия' : 'Игра с мастером'}
                  </div>
                  <div className="mt-1 flex items-baseline gap-2 text-[1.6rem] font-semibold leading-tight text-ink">
                    Партии
                    {!!parties?.length && <span className="text-base font-normal text-ink-faint">{parties.length}</span>}
                  </div>
                </div>
              </div>

              {lastParty ? (
                <div className="mt-4 flex flex-col gap-4">
                  <FeaturedPartyCard
                    party={lastParty}
                    seatedHeroes={lastPartyHeroes}
                    onOpen={() => entry.enter(lastParty)}
                    onTakeHero={() => setTakingHero(true)}
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      variant="secondary"
                      size="md"
                      icon={<IconTable width={16} height={16} />}
                      onClick={allParties}
                    >
                      Все партии
                      {!!parties?.length && <span className="text-ink-faint">{parties.length}</span>}
                    </Button>
                    <Button
                      variant="ghost"
                      size="md"
                      icon={<IconCreate width={15} height={15} />}
                      onClick={newParty}
                    >
                      Собрать партию
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="pt-5">
                  {parties && (
                    <AddCard
                      title="Собрать партию"
                      hint="Станьте мастером своего стола — или сядьте за чужой по коду, который даст мастер"
                      onClick={newParty}
                    />
                  )}
                </div>
              )}

              <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 pt-5">
                <span className="shrink-0 text-sm text-ink-muted">Код приглашения</span>
                <InviteCodeField onFound={entry.showInvite} className="min-w-[13rem] flex-1" />
              </div>
            </motion.section>
          )}
        </main>
      </div>

      <TakeHeroDialog party={takingParty} onClose={() => setTakingHero(false)} />
      {entry.dialogs}
    </SettingScope>
  );
};

// ------------------------------------------------------------------------------------------------

/** The hero's world, name, origin, level and health, in the hero's own look. */
const HeroTitle: React.FC<{ hero: CharacterPreview }> = ({ hero }) => {
  const setting = settingOf(hero);
  return (
    <SettingScope setting={setting}>
      <div className="text-[11px] uppercase tracking-[0.24em] text-frame-bright/80">{SETTING_INFO[setting].label}</div>
      <div className="ui-display ui-hub-name ui-hero-name mt-2 leading-[1.02] text-ink">{hero.name}</div>
      <div className="mt-2 text-ink-muted">{heroOrigin(hero)}</div>
      <HeroVitals hero={hero} className="mt-4" />
    </SettingScope>
  );
};

/** The single featured (latest) party on the home hub, wearing its own world inside the card. */
const FeaturedPartyCard: React.FC<{
  party: PartyListItemDto;
  seatedHeroes: CharacterPreview[];
  onOpen: () => void;
  onTakeHero: () => void;
}> = ({ party, seatedHeroes, onOpen, onTakeHero }) => (
  <SettingScope setting={party.setting} className="flex items-center gap-2">
    <button type="button" onClick={onOpen} className="ui-featured-party min-w-0 flex-1">
      <div className="ui-featured-party__cover relative overflow-hidden">
        <PartyPicture party={party} className="absolute inset-0 h-full w-full" />
        {seatedHeroes.length > 0 && (
          <span
            className="pointer-events-none absolute bottom-1.5 right-1.5 z-10 flex items-center -space-x-1.5"
            title={seatedHeroes.map((h) => h.name).join(', ')}
          >
            {seatedHeroes.slice(0, 3).map((hero) => (
              <span
                key={hero.id}
                className="ui-party-hero-pip relative h-7 w-7 overflow-hidden rounded-full bg-bg-deep shadow-md"
              >
                <CharacterArt source={hero} kind="portrait" className="h-full w-full" />
              </span>
            ))}
          </span>
        )}
      </div>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-[10px] uppercase tracking-[0.22em] text-frame-bright/85">
            {SETTING_INFO[party.setting].label}
          </span>
          <PartyState party={party} />
        </span>
        <span className="ui-display ui-title mt-0.5 block truncate text-[1.45rem] leading-tight text-ink">
          {party.name}
        </span>
        <span className="mt-0.5 block truncate text-xs text-ink-muted">
          {partyRole(party)} · {party.memberCount}{' '}
          {plural(party.memberCount, 'участник', 'участника', 'участников')}
        </span>
      </span>
      <span className="ui-featured-party__go shrink-0 text-lg text-ink-muted" aria-hidden>
        →
      </span>
    </button>
    {party.role === 'player' && !party.inSession && party.myHeroes.length > 0 && (
      <IconButton label="Забрать героя" className="shrink-0" onClick={onTakeHero}>
        <IconExit width={18} height={18} />
      </IconButton>
    )}
  </SettingScope>
);

/** Something to make while there is none yet: a quiet dashed card that opens its making. */
const AddCard: React.FC<{ title: string; hint: string; onClick: () => void; className?: string }> = ({
  title,
  hint,
  onClick,
  className,
}) => (
  <button type="button" onClick={onClick} className={cx('ui-add-card group', className)}>
    <span className="ui-add-card__plus">
      <IconCreate width={20} height={20} />
    </span>
    <span className="min-w-0">
      <span className="block font-semibold text-ink">{title}</span>
      <span className="mt-0.5 block text-sm leading-snug text-ink-muted">{hint}</span>
    </span>
  </button>
);

/** The state as a dot (crossed swords in a fight; a table in play breathes) and its name. */
const PartyState: React.FC<{ party: PartyListItemDto }> = ({ party }) => (
  <span
    className={cx(
      'flex shrink-0 items-center gap-1.5 text-[11px]',
      party.inCombat ? 'text-danger' : party.inSession ? 'text-success' : 'text-ink-faint',
    )}
    title={partyState(party)}
  >
    {party.inCombat ? (
      <IconCombat width={13} height={13} />
    ) : (
      <span className={cx('ui-party-dot', party.inSession && 'ui-party-dot--live')} />
    )}
    <span className="max-sm:hidden">{partyState(party)}</span>
  </span>
);

/** Wider than this, a picture is a portrait (a face) rather than a figure: shown smaller and whole. */
const PORTRAIT_RATIO = 0.8;

/**
 * The hero's art standing in its area at its own proportions: as large as fits, never cropped, so a
 * head near an edge of the picture stays in it. Its edges fade out as an ellipse, so a bright or busy
 * background never shows as a box, and a blurred glow of the same picture behind it lets its colours
 * spill softly into the dark.
 */
const HeroFigure: React.FC<{ hero: CharacterPreview; onTone: (tone: Rgb | null) => void }> = ({ hero, onTone }) => {
  const src = fullArtSrc(hero);
  const [ratio, setRatio] = useState(2 / 3);
  const [brightTop, setBrightTop] = useState(false);
  const mask = useMemo(() => figureMask(brightTop), [brightTop]);
  const portrait = ratio > PORTRAIT_RATIO;
  useEffect(() => {
    if (!src) onTone(null);
  }, [src, onTone]);
  return (
    // On a phone the art fills the width and stands from just under the header, over the hero's name.
    <div className="ui-art-fit flex h-full items-end justify-center max-sm:items-start max-sm:pt-12">
      <div
        className="ui-art-fit__box ui-hero-figure relative"
        style={{ '--art-ratio': ratio, '--art-scale': portrait ? 0.72 : 1 } as React.CSSProperties}
      >
        <span className="ui-hero-figure__halo" aria-hidden />
        {src && (
          <img
            src={src}
            alt=""
            aria-hidden
            draggable={false}
            className="ui-hero-figure__glow absolute inset-0 h-full w-full object-cover"
          />
        )}
        <span className="ui-hero-figure__art absolute inset-0" style={{ maskImage: mask, WebkitMaskImage: mask }}>
          {/* Without a picture the hub's right side stays empty. */}
          {src && (
            <img
              src={src}
              alt={hero.name}
              draggable={false}
              className="h-full w-full object-cover"
              onLoad={(event) => {
                const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
                if (width && height) setRatio(Math.min(1.25, Math.max(0.5, width / height)));
                const reading = readArt(event.currentTarget);
                setBrightTop(reading?.brightTop ?? false);
                onTone(reading && pageTone(reading.edge));
              }}
            />
          )}
        </span>
      </div>
    </div>
  );
};
