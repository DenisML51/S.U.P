import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { PartyDto, PartyMapDto } from '@itd/schema';
import { assetUrl } from '../../data/api/client';
import { useMapStore } from '../../store/useMapStore';
import { LocationTitle } from './LocationTitle';
import { MapBoard } from './MapBoard';
import { toBoardToken } from './tokenView';

/**
 * The live table map behind the player's combat HUD. Replaces `SettingBackdrop` while a session is
 * running and the hero stands on a map. Switching maps fades smoothly, shows the location title and
 * centres the camera on the hero.
 */
export const PlayerMapBackdrop: React.FC<{
  party: PartyDto;
  map: PartyMapDto;
  heroTokenId: string;
  userId: string | undefined;
  /** Bumped when the player clicks "К моему герою". */
  focusNonce: number;
}> = ({ party, map, heroTokenId, userId, focusNonce }) => {
  const moveToken = useMapStore((s) => s.moveToken);
  const viewer = party.role === 'master' ? 'master' : 'player';

  const [title, setTitle] = useState<{ map: PartyMapDto; nonce: number } | null>(null);
  const [focus, setFocus] = useState<{ tokenId: string; nonce: number } | null>(null);
  const prevMapId = useRef<string | null>(null);

  // Moving onto another map (or landing on a map while the screen is open) shows its title and centres on the hero.
  // Never re-centre when a token simply steps on the same map.
  const mapRef = useRef(map);
  mapRef.current = map;
  useEffect(() => {
    const switched = prevMapId.current !== null && prevMapId.current !== map.id;
    prevMapId.current = map.id;
    setFocus({ tokenId: heroTokenId, nonce: Date.now() });
    if (switched) setTitle({ map: mapRef.current, nonce: Date.now() });
  }, [map.id, heroTokenId]);

  // Manual "К моему герою" button.
  useEffect(() => {
    if (focusNonce > 0) setFocus({ tokenId: heroTokenId, nonce: focusNonce });
  }, [focusNonce, heroTokenId]);

  const tokens = useMemo(
    () =>
      map.tokens.flatMap((t) => {
        const view = toBoardToken(t, party, viewer, userId);
        return view ? [view] : [];
      }),
    [map.tokens, party, viewer, userId],
  );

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
            viewer={viewer}
            focus={focus}
            onMove={(tokenId, to, path) => void moveToken(party.id, map.id, tokenId, to, path)}
          />
        </motion.div>
      </AnimatePresence>
      {title && (
        <LocationTitle
          key={title.nonce}
          setting={party.setting}
          title={title.map.name}
          subtitle={title.map.subtitle || undefined}
          onEnd={() => setTitle(null)}
        />
      )}
    </div>
  );
};
