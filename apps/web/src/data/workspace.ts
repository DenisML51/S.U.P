import type { MapCell, PartyMessageDto, TableRollCallDto, TableRollDto } from '@itd/schema';
import { api } from './api/client';
import { CharacterRepository } from './local/characterRepository';
import { openCharacterDatabase } from './local/database';
import { RealtimeClient } from './sync/realtimeClient';
import { SyncEngine } from './sync/syncEngine';
import type { SessionManager } from './session/sessionManager';

/** What the server pushes about parties: a change to fetch (`partyId` null: reconnected), or a message. */
export type PartyEvent =
  | { type: 'changed'; partyId: string | null }
  /** The party's maps changed: fetch them again. */
  | { type: 'maps'; partyId: string }
  /** A token stepped across a map. */
  | { type: 'mapToken'; partyId: string; mapId: string; tokenId: string; x: number; y: number; path: MapCell[] }
  /** Someone pinged a spot on a map. */
  | { type: 'mapPing'; partyId: string; mapId: string; x: number; y: number; by: string }
  /** Location title broadcast on a map. */
  | { type: 'mapTitle'; partyId: string; mapId: string; title: string; subtitle: string }
  /** Narrative text from a map trigger for this player. */
  | { type: 'mapTriggerText'; partyId: string; mapId: string; triggerName: string; title: string; body: string }
  /** Master confirmation prompt for a map trigger transfer. */
  | {
      type: 'mapTriggerTransfer';
      partyId: string;
      id: string;
      mapId: string;
      targetMapId: string;
      targetMapName: string;
      triggerName: string;
      tokenId: string;
      heroId: string;
      heroName: string;
    }
  | { type: 'message'; partyId: string; message: PartyMessageDto }
  | { type: 'roll'; partyId: string; roll: TableRollDto }
  | { type: 'rollCall'; partyId: string; call: TableRollCallDto };

/**
 * Everything bound to one signed-in account on this device: its local database, the sync engine and
 * the realtime connection. Created on sign-in, disposed on sign-out.
 */
export interface Workspace {
  userId: string;
  repository: CharacterRepository;
  sync: SyncEngine;
  /** Party events pushed by the server. Parties live on the server only; this keeps their views fresh. */
  onPartyEvent(listener: (event: PartyEvent) => void): () => void;
  /** Starts background sync. `online: false` keeps working locally until the server is reachable. */
  start(online: boolean): void;
  dispose(): void;
}

export function createWorkspace(userId: string, session: SessionManager): Workspace {
  const repository = new CharacterRepository(openCharacterDatabase(userId), `itd-characters-${userId}`);
  const sync = new SyncEngine(repository, api.characters, `itd-sync-${userId}`);
  const partyListeners = new Set<(event: PartyEvent) => void>();
  const emitParty = (event: PartyEvent) => partyListeners.forEach((listener) => listener(event));
  const realtime = new RealtimeClient(() => session.ensureAccessToken(), {
    onCharactersChanged: () => void sync.sync(),
    onConnected: () => {
      void sync.sync();
      emitParty({ type: 'changed', partyId: null });
    },
    onPartyChanged: (partyId) => emitParty({ type: 'changed', partyId }),
    onPartyMaps: (partyId) => emitParty({ type: 'maps', partyId }),
    onMapToken: (event) => emitParty({ ...event, type: 'mapToken' }),
    onMapPing: (event) => emitParty({ ...event, type: 'mapPing' }),
    onMapTitle: (event) => emitParty({ ...event, type: 'mapTitle' }),
    onMapTriggerText: (event) => emitParty({ ...event, type: 'mapTriggerText' }),
    onMapTriggerTransfer: (event) => emitParty({ ...event, type: 'mapTriggerTransfer' }),
    onPartyMessage: (partyId, message) => emitParty({ type: 'message', partyId, message }),
    onPartyRoll: (partyId, roll) => emitParty({ type: 'roll', partyId, roll }),
    onPartyRollCall: (partyId, call) => emitParty({ type: 'rollCall', partyId, call }),
  });

  const unsubscribe = repository.subscribe((change) => {
    if (change.source === 'local') sync.schedulePush();
  });
  const onOnline = () => {
    realtime.reconnectNow();
    void sync.sync();
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') void sync.sync();
  };

  return {
    userId,
    repository,
    sync,
    onPartyEvent(listener) {
      partyListeners.add(listener);
      return () => partyListeners.delete(listener);
    },
    start(online) {
      window.addEventListener('online', onOnline);
      document.addEventListener('visibilitychange', onVisible);
      realtime.start();
      if (online) void sync.sync();
    },
    dispose() {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      unsubscribe();
      partyListeners.clear();
      realtime.stop();
      sync.stop();
      repository.close();
    },
  };
}
