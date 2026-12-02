import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { turnSpeedFeet } from '@itd/game-logic';
import type { Character, MapMarkDto, PartyDto, PartyMapDto } from '@itd/schema';
import { assetUrl } from '../../data/api/client';
import { useMapPings, useMapStore, useMapTitle, useTriggerTexts } from '../../store/useMapStore';
import { Dialog } from '../../ui/Dialog';
import { Prose } from '../../ui/Prose';
import { Button } from '../../ui/primitives';
import { FogCanvas } from './FogCanvas';
import { LocationTitle } from './LocationTitle';
import { MapBoard } from './MapBoard';
import { MarkNoteDialog, toBoardMark } from './markView';
import { toBoardToken } from './tokenView';

/**
 * The live table map behind the player's combat HUD. Replaces `SettingBackdrop` while a session is
 * running and the hero stands on a map. Switching maps fades smoothly, shows the location title and
 * centres the camera on the hero. Enforces speed left in combat, highlights hovered attack/spell
 * range and optionally follows the active turn.
 */
export const PlayerMapBackdrop: React.FC<{
  party: PartyDto;
  character: Character;
  map: PartyMapDto;
  heroTokenId: string;
  userId: string | undefined;
  /** Bumped when the player clicks "К моему герою". */
  focusNonce: number;
  /** Hovered attack/spell range in feet from the hotbar. */
  rangeFeet: number | null;
  /** Whether the camera follows whichever token has the active turn in combat. */
  followTurn: boolean;
}> = ({ party, character, map, heroTokenId, userId, focusNonce, rangeFeet, followTurn }) => {
  const moveToken = useMapStore((s) => s.moveToken);
  const ping = useMapStore((s) => s.ping);
  const clearTitle = useMapStore((s) => s.clearTitle);
  const dismissTriggerText = useMapStore((s) => s.dismissTriggerText);
  const pings = useMapPings(map.id);
  const liveTitle = useMapTitle(party.id);
  const triggerTexts = useTriggerTexts(party.id);
  const activeText = triggerTexts[0] ?? null;
  const viewer = party.role === 'master' ? 'master' : 'player';

  const [title, setTitle] = useState<{ title: string; subtitle?: string; nonce: number } | null>(null);
  const [focus, setFocus] = useState<{ tokenId: string; nonce: number } | null>(null);
  const [openNote, setOpenNote] = useState<MapMarkDto | null>(null);
  const prevMapId = useRef<string | null>(null);

  // Moving onto another map shows its title and centres on the hero; never re-centre on steps.
  const mapRef = useRef(map);
  mapRef.current = map;
  useEffect(() => {
    const switched = prevMapId.current !== null && prevMapId.current !== map.id;
    prevMapId.current = map.id;
    setFocus({ tokenId: heroTokenId, nonce: Date.now() });
    if (switched) setTitle({ title: mapRef.current.name, subtitle: mapRef.current.subtitle || undefined, nonce: Date.now() });
  }, [map.id, heroTokenId]);

  // Master's "Показать титр" broadcast or a trigger's title action.
  useEffect(() => {
    if (!liveTitle) return;
    setTitle({ title: liveTitle.title, subtitle: liveTitle.subtitle || undefined, nonce: liveTitle.nonce });
    clearTitle(party.id);
  }, [liveTitle, clearTitle, party.id]);

  // Manual "К моему герою" button.
  useEffect(() => {
    if (focusNonce > 0) setFocus({ tokenId: heroTokenId, nonce: focusNonce });
  }, [focusNonce, heroTokenId]);

  // Optional camera follow on active combat turn.
  const activeCombatantId = party.combat?.phase === 'active' ? party.combat.currentCombatantId : null;
  useEffect(() => {
    if (!followTurn || !activeCombatantId || !party.combat) return;
    const combatant = party.combat.combatants.find((c) => c.id === activeCombatantId);
    if (!combatant) return;
    const tok = mapRef.current.tokens.find((t) =>
      combatant.kind === 'hero' ? t.kind === 'hero' && t.heroId === combatant.refId : t.kind === 'npc' && t.npcId === combatant.refId,
    );
    if (tok) setFocus({ tokenId: tok.id, nonce: Date.now() });
  }, [followTurn, activeCombatantId, party.combat]);

  const tokens = useMemo(
    () =>
      map.tokens.flatMap((t) => {
        const view = toBoardToken(t, party, viewer, userId);
        return view ? [view] : [];
      }),
    [map.tokens, party, viewer, userId],
  );

  const marks = useMemo(() => map.marks.map(toBoardMark), [map.marks]);
  const heroToken = map.tokens.find((t) => t.id === heroTokenId);

  // Turn speed budget for the player's hero during combat (master moves without limit).
  const heroSeat = party.heroes.find((h) => h.characterId === character.id);
  const heroCombatant =
    party.combat?.phase === 'active' && heroSeat
      ? party.combat.combatants.find((c) => c.kind === 'hero' && c.refId === heroSeat.id)
      : undefined;
  const maxFeet = turnSpeedFeet(character, map.grid);
  const speedLeft =
    viewer === 'player' && heroCombatant && party.combat?.currentCombatantId === heroCombatant.id
      ? (tokenId: string) => (tokenId === heroTokenId ? Math.max(0, maxFeet - heroCombatant.moved) : undefined)
      : undefined;

  return (
    <div className="absolute inset-0 z-0">
      <AnimatePresence mode="wait">
        <motion.div
          key={map.id}
          className="h-full w-full"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.4 }}
        >
          <MapBoard
            width={map.width}
            height={map.height}
            grid={map.grid}
            background={
              map.imageAssetId ? (
                <img
                  src={assetUrl(map.imageAssetId)}
                  width={map.width}
                  height={map.height}
                  alt=""
                  draggable={false}
                  className="block max-w-none"
                />
              ) : (
                <div
                  style={{ width: map.width, height: map.height }}
                  className="grid place-items-center bg-inset text-2xl text-ink-faint"
                >
                  Нет картинки карты
                </div>
              )
            }
            tokens={tokens}
            marks={marks}
            pings={pings}
            viewer={viewer}
            speedLeft={speedLeft}
            rangeRing={
              rangeFeet && heroToken
                ? { x: heroToken.x, y: heroToken.y, size: heroToken.size, feet: rangeFeet }
                : null
            }
            focus={focus}
            onMove={(tokenId, to, path) => void moveToken(party.id, map.id, tokenId, to, path)}
            onPing={(at) => void ping(party.id, map.id, at)}
            onMarkClick={(clicked) => {
              const found = map.marks.find((m) => m.id === clicked.id);
              if (found?.note) setOpenNote(found);
            }}
          >
            {map.fog.enabled && map.vision && (
              <FogCanvas
                width={map.width}
                height={map.height}
                grid={map.grid}
                vision={map.vision}
                ambientLight={map.fog.ambientLight}
              />
            )}
          </MapBoard>
        </motion.div>
      </AnimatePresence>
      <MarkNoteDialog mark={openNote} setting={party.setting} onClose={() => setOpenNote(null)} />
      {activeText && (
        <Dialog
          open
          onClose={() => dismissTriggerText(party.id, activeText.id)}
          title={activeText.title}
          setting={party.setting}
        >
          <div className="flex flex-col gap-4">
            <Prose className="text-ink">{activeText.body}</Prose>
            <div className="flex justify-end">
              <Button size="sm" onClick={() => dismissTriggerText(party.id, activeText.id)}>
                Понятно
              </Button>
            </div>
          </div>
        </Dialog>
      )}
      {title && (
        <LocationTitle
          key={title.nonce}
          setting={party.setting}
          title={title.title}
          subtitle={title.subtitle}
          onEnd={() => setTitle(null)}
        />
      )}
    </div>
  );
};
