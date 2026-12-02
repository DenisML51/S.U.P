import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { initiativeModifier, resetTurn, setSpentActions, spentActionsOf, turnSpeedFeet } from '@itd/game-logic';
import type { Character, PartyMapDto } from '@itd/schema';
import { useCharacterStore } from '../../store/useCharacterStore';
import { usePartyMaps } from '../../store/useMapStore';
import { usePartyStore, useTableOfCharacter } from '../../store/usePartyStore';
import { useNavStore } from '../../store/useNavStore';
import { useSessionStore } from '../../store/useSessionStore';
import { PlayerMapBackdrop } from '../map/PlayerMapBackdrop';
import { CombatChat } from '../party/CombatChat';
import { PartyCombatBar } from '../party/PartyCombatBar';
import { useTurnLock } from '../party/useTurnLock';
import { useFollowTurn } from '../party/useFollowTurn';
import { GameIcon } from '../../ui/GameIcon';
import { SettingBackdrop } from '../../ui/SettingBackdrop';
import { Button, IconButton } from '../../ui/primitives';
import { IconClose, IconDice, IconExit, IconHidden, IconHistory, IconHudCompact, IconHudFull, IconPrev, IconSettings, IconShown } from '../../ui/icons';
import { Drawer } from '../../ui/Drawer';
import { useToastOffset } from '../../ui/Toasts';
import { useAtLeast } from '../../ui/useBreakpoint';
import { SettingScope, useDocumentSetting } from '../../ui/theme/SettingScope';
import { settingOf } from '../../ui/theme/settings';
import { SheetDialogsProvider, useSheetDialogs } from '../sheet/dialogs/context';
import { SheetDialogHost } from '../sheet/dialogs/SheetDialogHost';
import { ConcentrationPrompt } from '../sheet/Concentration';
import { SlotPrompt } from '../sheet/SlotPrompt';
import { AmountPrompt } from '../sheet/AmountPrompt';
import { AmmoPrompt } from '../sheet/AmmoPrompt';
import { foldRepeats } from '../sheet/parts/history';
import { useRolls } from '../sheet/useRolls';
import { SyncStatus } from '../../ui/SyncStatus';
import { Hotbar } from './Hotbar';
import { ActionTokens, CombatStats, ExperienceBar, Portrait, ResourceStrip, VitalBars } from './HudParts';
import { CompactHud } from './CompactHud';

const HUD_MODE_KEY = 'itd.combat.hudMode';

function useHudCompact(): [boolean, () => void] {
  const [compact, setCompact] = useState<boolean>(() => {
    try {
      return localStorage.getItem(HUD_MODE_KEY) !== 'full';
    } catch {
      return true;
    }
  });
  const toggle = () =>
    setCompact((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(HUD_MODE_KEY, next ? 'compact' : 'full');
      } catch {
        // Ignore storage restrictions.
      }
      return next;
    });
  return [compact, toggle];
}

interface CombatState {
  inCombat: boolean;
  round: number;
  initiative: number | null;
}

const IDLE: CombatState = { inCombat: false, round: 0, initiative: null };
const storageKey = (id: string) => `itd.combat.${id}`;

/** The fight survives a page reload; it lives with the browser tab, not with the character. */
function useCombatState(characterId: string): [CombatState, (state: CombatState) => void] {
  const [state, setState] = useState<CombatState>(() => {
    try {
      return { ...IDLE, ...JSON.parse(sessionStorage.getItem(storageKey(characterId)) ?? '{}') };
    } catch {
      return IDLE;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey(characterId), JSON.stringify(state));
    } catch {
      // Not kept across reloads; the fight itself goes on.
    }
  }, [characterId, state]);
  return [state, setState];
}

const ENTER = { duration: 0.45, ease: [0.22, 1, 0.36, 1] } as const;

/** The last things that happened, newest at the bottom, older ones fading out. */
const CombatLog: React.FC<{ character: Character }> = ({ character }) => {
  const recent = foldRepeats([...character.history].sort((a, b) => a.timestamp - b.timestamp)).slice(-9);
  if (recent.length === 0) return null;
  return (
    <ol className="space-y-1.5 text-sm" aria-label="Последние события">
      {recent.map(({ entry, count }, index) => (
        <li
          key={entry.id}
          // The newest reads in full ink; older ones fade, never below what can still be read.
          className={index === recent.length - 1 ? 'text-ink' : 'text-ink-muted'}
          style={{ opacity: 0.6 + (0.4 * (index + 1)) / recent.length }}
        >
          {entry.message}
          {count > 1 && <span className="ml-2 tabular-nums opacity-60">×{count}</span>}
        </li>
      ))}
    </ol>
  );
};

const CombatHud: React.FC<{
  character: Character;
  hasMap: boolean;
  activeMap?: PartyMapDto | null;
  mapName?: string | null;
  compact: boolean;
  onToggleCompact: () => void;
  hudHidden: boolean;
  onToggleHudHidden: () => void;
  followTurn: boolean;
  onToggleFollowTurn: () => void;
  onFocusHero: () => void;
  onHoverRange: (feet: number | null) => void;
  onOpenSettings: () => void;
}> = ({
  character,
  hasMap,
  activeMap,
  mapName,
  compact,
  onToggleCompact,
  hudHidden,
  onToggleHudHidden,
  followTurn,
  onToggleFollowTurn,
  onFocusHero,
  onHoverRange,
  onOpenSettings,
}) => {
  const setViewMode = useCharacterStore((s) => s.setViewMode);
  const goToCharacterList = useCharacterStore((s) => s.goToCharacterList);
  const go = useNavStore((s) => s.go);
  const updateCharacter = useCharacterStore((s) => s.updateCharacter);
  const dashCombat = usePartyStore((s) => s.dashCombat);
  const dialogs = useSheetDialogs();
  const roll = useRolls();
  const [combat, setCombat] = useCombatState(character.id);
  const [soloDashed, setSoloDashed] = useState(false);
  const [showCompactLog, setShowCompactLog] = useState(false);
  const userId = useSessionStore((s) => s.user?.id);
  // A hero at a party's table fights the party's fight: the master starts it and the turns are shared.
  // Between sessions the hero fights on their own, as if they had no party.
  const { party } = useTableOfCharacter(character.id);
  const partyFight = party?.combat ?? null;
  const heroSeat = party?.heroes.find((hero) => hero.characterId === character.id);
  const myCombatant =
    partyFight && heroSeat
      ? partyFight.combatants.find((c) => c.kind === 'hero' && c.refId === heroSeat.id)
      : undefined;
  const partyInitiative = myCombatant?.initiative;
  const isMyMapTurn =
    Boolean(hasMap && activeMap && party && partyFight?.phase === 'active' && myCombatant) &&
    partyFight!.currentCombatantId === myCombatant!.id &&
    (!partyFight!.mapId || partyFight!.mapId === activeMap!.id);
  const baseSpeedFeet = activeMap ? turnSpeedFeet(character, activeMap.grid) : character.speed;
  const maxTurnFeet = myCombatant?.dashed ? baseSpeedFeet * 2 : baseSpeedFeet;
  const speedTracked = activeMap ? activeMap.grid.trackSpeed !== false : true;
  const remainingFeet = isMyMapTurn && speedTracked && myCombatant ? Math.max(0, maxTurnFeet - myCombatant.moved) : null;
  const inCombat = party ? partyFight !== null : combat.inCombat;
  useTurnLock(character.id);

  useFollowTurn(character.id);
  const locked = useCharacterStore((s) => s.turnLock) !== null;
  // Below the desktop width the HUD's floating panels go one under another.
  const desktop = useAtLeast('desktop');

  const start = () => {
    const initiative = roll.check('Инициатива', initiativeModifier(character), { test: { kind: 'initiative' } });
    updateCharacter((doc) => resetTurn(doc), { log: { message: 'Бой начался', type: 'other' } });
    setCombat({ inCombat: true, round: 1, initiative });
  };
  const nextTurn = () => {
    setSoloDashed(false);
    updateCharacter((doc) => resetTurn(doc));
    setCombat({ ...combat, round: combat.round + 1 });
  };
  const finish = () => {
    setSoloDashed(false);
    updateCharacter((doc) => resetTurn(doc), { log: { message: 'Бой окончен', type: 'other' } });
    setCombat(IDLE);
  };

  const dashed = Boolean(myCombatant?.dashed || (!party && soloDashed));
  const canDash = Boolean(
    !dashed && ((isMyMapTurn && speedTracked) || (!party && combat.inCombat)),
  );
  const performDash = () => {
    if (!canDash) return;
    if (isMyMapTurn && party) {
      void dashCombat(party.id);
    } else if (!party && combat.inCombat) {
      setSoloDashed(true);
    }
    updateCharacter((doc) => setSpentActions(doc, 'action', spentActionsOf(doc).action + 1), {
      log: { message: 'Рывок (скорость ×2)', type: 'other' },
    });
  };

  // The fight's state and its controls: the party's turn order at a table, the hero's own rounds alone.
  const fight = party ? (
    <PartyCombatBar
      party={party}
      characterId={character.id}
      onMyTurn={() =>
        updateCharacter((doc) => resetTurn(doc), { log: { message: 'Ваш ход', type: 'other' }, undoable: false })
      }
    />
  ) : (
    <AnimatePresence mode="wait" initial={false}>
      {combat.inCombat ? (
        <motion.div
          key="fight"
          className="flex flex-wrap items-center justify-center gap-3"
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2 }}
        >
          <span className="ui-display text-lg text-frame-bright">Раунд {combat.round}</span>
          <Button variant="primary" size="md" onClick={nextTurn}>
            Следующий ход
          </Button>
          <Button variant="ghost" size="sm" onClick={finish}>
            Выйти из боя
          </Button>
        </motion.div>
      ) : (
        <motion.div
          key="calm"
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2 }}
        >
          <Button variant="primary" size="md" onClick={start} icon={<IconDice width={18} height={18} />}>
            Начать бой · инициатива
          </Button>
        </motion.div>
      )}
    </AnimatePresence>
  );
  // The master runs the table: one click back to it from any of their heroes' fights.
  const toTable = party?.role === 'master' && (
    <IconButton
      label="Стол партии"
      size={desktop ? 36 : 40}
      onClick={() => {
        goToCharacterList();
        go({ screen: 'party', partyId: party.id });
      }}
    >
      <IconExit width={20} height={20} />
    </IconButton>
  );
  const stats = (
    <div className="flex flex-wrap items-stretch justify-center gap-3">
      <ResourceStrip character={character} />
      <CombatStats
        character={character}
        initiative={party ? (partyInitiative ?? null) : combat.inCombat ? combat.initiative : null}
        onInitiative={party ? undefined : start}
        dashed={dashed}
        canDash={canDash}
        remainingFeet={remainingFeet}
        onDash={performDash}
      />
    </div>
  );
  const hotbar = (
    <div className={locked ? 'ui-turn-locked' : undefined}>
      <Hotbar character={character} inCombat={inCombat} onHoverRange={hasMap ? onHoverRange : undefined} />
    </div>
  );

  const goTable = party
    ? () => {
        goToCharacterList();
        go({ screen: 'party', partyId: party.id });
      }
    : undefined;

  if (!desktop)
    return (
      <NarrowHud
        character={character}
        fight={fight}
        toTable={toTable}
        chat={party && <CombatChat party={party} userId={userId} />}
        stats={stats}
        hotbar={hotbar}
        onBack={goTable ?? (() => setViewMode('tabs'))}
        backLabel={goTable ? 'К столу' : 'К листу'}
        onSheet={() => setViewMode('tabs')}
        onDice={() => dialogs.open({ kind: 'dice' })}
        onOpenSettings={onOpenSettings}
      />
    );

  if (hasMap && hudHidden) {
    return (
      <div className="pointer-events-none absolute right-4 top-4 z-20 flex items-center gap-2">
        {isMyMapTurn && remainingFeet !== null && party && (
          <div className="pointer-events-auto flex items-center gap-1.5 rounded bg-bg-deep/90 px-2.5 py-1 text-xs text-ink ring-1 ring-frame/60 backdrop-blur-sm">
            <span className="tabular-nums font-semibold">
              {remainingFeet} / {maxTurnFeet} фт{myCombatant?.dashed ? ' · Рывок' : ''}
            </span>
            {!myCombatant?.dashed && (
              <Button size="sm" variant="primary" onClick={() => void dashCombat(party.id)}>
                Рывок ×2
              </Button>
            )}
          </div>
        )}
        <div className="pointer-events-auto flex items-center gap-1 rounded bg-bg-deep/85 p-1 ring-1 ring-line/70 backdrop-blur-sm">
          <IconButton label="К моему герою" onClick={onFocusHero}>
            <GameIcon name="compass" kind="item" size={18} />
          </IconButton>
          <IconButton label="Показать HUD" onClick={onToggleHudHidden}>
            <IconShown width={18} height={18} />
          </IconButton>
        </div>
      </div>
    );
  }

  return (
    <>
      <motion.header
        className="pointer-events-none relative z-10 flex h-16 items-center gap-4 px-6"
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={ENTER}
      >
        <div className="pointer-events-auto flex items-center gap-4">
          <Button
            variant="ghost"
            size="sm"
            icon={<IconPrev width={16} height={16} />}
            onClick={goTable ?? (() => setViewMode('tabs'))}
          >
            {goTable ? 'К столу' : 'Лист'}
          </Button>
          <button
            type="button"
            onClick={() => setViewMode('tabs')}
            title="Открыть лист персонажа"
            className="min-w-0 text-left transition hover:opacity-80"
          >
            <div className="ui-display truncate text-xl leading-tight text-ink">{character.name}</div>
            <div className="text-xs text-ink-faint">{character.level} уровень</div>
          </button>
        </div>
        <div className="pointer-events-auto absolute left-1/2 top-4 z-10 -translate-x-1/2">{fight}</div>
        <div className="pointer-events-auto ml-auto flex items-center gap-1">
          <SyncStatus className="mr-2" />
          {isMyMapTurn && remainingFeet !== null && party && (
            <div className="ui-board__speed mr-1 flex items-center gap-2 text-xs text-ink">
              <span className="tabular-nums font-semibold">
                Ход: {remainingFeet} / {maxTurnFeet} фт{myCombatant?.dashed ? ' · Рывок' : ''}
              </span>
              {!myCombatant?.dashed && (
                <button
                  type="button"
                  onClick={() => void dashCombat(party.id)}
                  className="rounded bg-accent px-2 py-0.5 text-[11px] font-semibold text-accent-ink transition hover:brightness-110"
                  title="Действие «Рывок»: удваивает скорость перемещения в этом ходу"
                >
                  Рывок ×2
                </button>
              )}
            </div>
          )}
          <IconButton
            label={compact ? 'Полный HUD' : 'Компактный HUD'}
            onClick={onToggleCompact}
          >
            {compact ? <IconHudFull width={20} height={20} /> : <IconHudCompact width={20} height={20} />}
          </IconButton>
          {hasMap && (
            <IconButton label="Свернуть HUD" onClick={onToggleHudHidden}>
              <IconHidden width={20} height={20} />
            </IconButton>
          )}
          {compact && (
            <IconButton
              label={showCompactLog ? 'Скрыть журнал боя' : 'Журнал боя'}
              onClick={() => setShowCompactLog((v) => !v)}
            >
              <IconHistory width={20} height={20} />
            </IconButton>
          )}
          {hasMap && inCombat && (
            <Button
              size="sm"
              variant={followTurn ? 'primary' : 'ghost'}
              onClick={onToggleFollowTurn}
              title="Камера следует за тем, чей ход"
            >
              За ходом
            </Button>
          )}
          {hasMap && (
            <IconButton label="К моему герою" onClick={onFocusHero}>
              <GameIcon name="compass" kind="item" size={20} />
            </IconButton>
          )}
          {toTable}
          <IconButton label="Кубики" onClick={() => dialogs.open({ kind: 'dice' })}>
            <IconDice width={20} height={20} />
          </IconButton>
          <IconButton label="Настройки" onClick={onOpenSettings}>
            <IconSettings width={20} height={20} />
          </IconButton>
        </div>
      </motion.header>

      {(!compact || showCompactLog) && (
        <motion.aside
          className="pointer-events-none absolute right-6 top-20 z-10 w-[22rem]"
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ ...ENTER, delay: 0.1 }}
        >
          <CombatLog character={character} />
        </motion.aside>
      )}

      {/* The table's talk, folded to its last lines, opens without leaving the fight. */}
      {party && (
        <motion.div
          className="pointer-events-auto absolute left-6 top-20 z-20 w-[24rem]"
          initial={{ opacity: 0, x: -16 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ ...ENTER, delay: 0.1 }}
        >
          <CombatChat party={party} userId={userId} />
        </motion.div>
      )}

      {compact ? (
        <CompactHud
          character={character}
          inCombat={inCombat}
          locked={locked}
          initiative={party ? (partyInitiative ?? null) : combat.inCombat ? combat.initiative : null}
          mapName={mapName}
          dashed={dashed}
          canDash={canDash}
          remainingFeet={remainingFeet}
          onDash={performDash}
          onInitiative={party ? undefined : start}
          onOpenSheet={() => setViewMode('tabs')}
          onHoverRange={hasMap ? onHoverRange : undefined}
        />
      ) : (
        <motion.div
          className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-center gap-4 px-6 pb-5"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...ENTER, delay: 0.05 }}
        >
          <div className="pointer-events-auto">
            <VitalBars character={character} />
          </div>
          {/* The turn's actions stand over the hero's face. */}
          <div className="pointer-events-auto flex flex-col items-center gap-2">
            <ActionTokens character={character} />
            <Portrait character={character} />
          </div>
          <div className="pointer-events-auto flex min-w-0 max-w-[76rem] flex-1 flex-col gap-2.5">
            {stats}
            {hotbar}
            <ExperienceBar character={character} />
          </div>
        </motion.div>
      )}
    </>
  );
};

/**
 * The fight on a phone or a tablet: the same pieces one under another, the page scrolling. A
 * header keeps the ways out and the tools; the fight's controls stand under it; the log of what
 * happened slides out as a drawer.
 */
const NarrowHud: React.FC<{
  character: Character;
  fight: React.ReactNode;
  toTable: React.ReactNode;
  chat: React.ReactNode;
  stats: React.ReactNode;
  hotbar: React.ReactNode;
  onBack: () => void;
  backLabel: string;
  onSheet: () => void;
  onDice: () => void;
  onOpenSettings: () => void;
}> = ({ character, fight, toTable, chat, stats, hotbar, onBack, backLabel, onSheet, onDice, onOpenSettings }) => {
  const [log, setLog] = useState(false);
  return (
    <motion.div
      className="ui-touch relative z-10 flex h-full flex-col"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={ENTER}
    >
      <header className="flex shrink-0 items-center gap-1 border-b border-line/70 bg-bg/60 px-4 py-1.5 backdrop-blur-sm">
        <IconButton label={backLabel} size={40} onClick={onBack} className="-ml-2 shrink-0">
          <IconPrev width={20} height={20} />
        </IconButton>
        <button
          type="button"
          onClick={onSheet}
          title="Открыть лист персонажа"
          className="min-w-0 flex-1 text-left transition hover:opacity-80"
        >
          <div className="ui-display truncate text-lg leading-tight text-ink">{character.name}</div>
          <div className="text-xs text-ink-faint">{character.level} уровень</div>
        </button>
        <IconButton label="Журнал боя" size={40} onClick={() => setLog(true)} className="shrink-0">
          <IconHistory width={20} height={20} />
        </IconButton>
        {toTable}
        <IconButton label="Кубики" size={40} onClick={onDice} className="shrink-0">
          <IconDice width={20} height={20} />
        </IconButton>
        <IconButton label="Настройки" size={40} onClick={onOpenSettings} className="-mr-2 shrink-0">
          <IconSettings width={20} height={20} />
        </IconButton>
      </header>

      <main className="ui-flow ui-scroll ui-scroll--bare min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-4">
        <div className="mx-auto flex w-full max-w-[46rem] flex-col gap-4">
          <div className="flex justify-center">{fight}</div>
          {chat}
          {/* The hero: sanity and health on either side of the face, the turn's actions over it. */}
          <VitalBars
            character={character}
            between={
              <div className="flex flex-col items-center gap-2">
                <ActionTokens character={character} />
                <Portrait character={character} />
              </div>
            }
          />
          {stats}
          {hotbar}
          <ExperienceBar character={character} />
        </div>
      </main>

      <Drawer open={log} onClose={() => setLog(false)} label="Журнал боя" side="right">
        <div className="flex shrink-0 items-center justify-between border-b border-line/70 px-4 py-2">
          <span className="ui-display text-lg text-ink">Журнал боя</span>
          <IconButton label="Свернуть" size={40} onClick={() => setLog(false)} className="-mr-2">
            <IconClose width={18} height={18} />
          </IconButton>
        </div>
        <div className="ui-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <CombatLog character={character} />
        </div>
        <div className="shrink-0 border-t border-line/70 px-4 py-2">
          <SyncStatus />
        </div>
      </Drawer>
    </motion.div>
  );
};

/**
 * Combat: the hero in the scene, what happened lately, and a bar of everything they can do this
 * turn. Laid out like a game HUD rather than a sheet: nothing to scroll, everything a click away.
 */
export const CombatScreen: React.FC<{ onOpenSettings: () => void }> = ({ onOpenSettings }) => {
  const character = useCharacterStore((s) => s.character);
  const userId = useSessionStore((s) => s.user?.id);
  const desktop = useAtLeast('desktop');
  const [focusNonce, setFocusNonce] = useState(0);
  const [rangeFeet, setRangeFeet] = useState<number | null>(null);
  const [followTurn, setFollowTurn] = useState(false);
  const [compact, toggleCompact] = useHudCompact();
  const [hudHidden, setHudHidden] = useState(false);
  // While the party's table is open (a session or a fight running) the fight is in the party's world,
  // whatever the hero's own setting; between sessions the hero is on their own, in their own world.
  const { party, listed, atTable } = useTableOfCharacter(character?.id);
  const setting = listed && atTable ? listed.setting : settingOf(character);
  useDocumentSetting(setting);

  // Watch the party's maps while a session is open; desktop shows the map the hero stands on.
  const maps = usePartyMaps(party?.sessionStartedAt ? party.id : undefined, party?.sessionStartedAt);
  const heroSeat = party?.heroes.find((h) => h.characterId === character?.id);
  const heroPlacement =
    desktop && party?.sessionStartedAt && heroSeat && maps
      ? (() => {
          for (const map of maps) {
            const token = map.tokens.find((t) => t.kind === 'hero' && t.heroId === heroSeat.id);
            if (token) return { map, token };
          }
          return null;
        })()
      : null;

  // Messages rise above the combat bar instead of covering it; a narrow screen has the bar in the
  // page's flow, not pinned to the bottom.
  useToastOffset(compact ? '11rem' : '22rem', desktop);
  if (!character) return null;

  return (
    <SheetDialogsProvider>
      <SettingScope setting={setting} className="relative h-screen overflow-clip bg-bg max-lg:h-dvh">
        {heroPlacement && party ? (
          <PlayerMapBackdrop
            party={party}
            character={character}
            map={heroPlacement.map}
            heroTokenId={heroPlacement.token.id}
            userId={userId}
            focusNonce={focusNonce}
            focusOffsetY={hudHidden ? 0 : compact ? -56 : -110}
            rangeFeet={rangeFeet}
            followTurn={followTurn}
            showHelp={hudHidden}
          />
        ) : (
          /* The setting's atmosphere (a world's own scenery) behind the bar, not the hero's art. */
          <SettingBackdrop setting={setting} strength={0.85} frame={false} />
        )}
        <CombatHud
          character={character}
          hasMap={heroPlacement !== null}
          activeMap={heroPlacement?.map ?? null}
          mapName={heroPlacement?.map.name ?? null}
          compact={compact}
          onToggleCompact={toggleCompact}
          hudHidden={hudHidden}
          onToggleHudHidden={() => setHudHidden((v) => !v)}
          followTurn={followTurn}
          onToggleFollowTurn={() => setFollowTurn((v) => !v)}
          onFocusHero={() => setFocusNonce(Date.now())}
          onHoverRange={setRangeFeet}
          onOpenSettings={onOpenSettings}
        />
        <SheetDialogHost />
        <SlotPrompt />
        <AmountPrompt />
        <AmmoPrompt />
        <ConcentrationPrompt />
      </SettingScope>
    </SheetDialogsProvider>
  );
};
