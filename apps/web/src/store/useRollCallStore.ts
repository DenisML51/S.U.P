import type { Character, TableRollCallDto } from '@itd/schema';
import { create } from 'zustand';
import type { Workspace } from '../data/workspace';

/** A call of the master's waiting for this player's throw. */
export interface PendingCall extends TableRollCallDto {
  partyId: string;
  /** True when the player clicked "Не сейчас" — docked as an icon on the right edge until clicked. */
  deferred?: boolean;
}

/**
 * The master's calls for a throw, as they reach this player: one plate each, in the order they
 * came, until the player throws (or defers it to the side dock).
 */
interface RollCallState {
  calls: PendingCall[];
  defer(call: Pick<PendingCall, 'id' | 'heroId'>): void;
  reopen(call: Pick<PendingCall, 'id' | 'heroId'>): void;
  dismiss(call: Pick<PendingCall, 'id' | 'heroId'>): void;
  attach(workspace: Workspace | null): void;
}

let detach: (() => void) | null = null;
let current: Workspace | null = null;

/** The player's own hero behind a call, read from this device's copy. */
export const calledHero = async (characterId: string): Promise<Character | null> =>
  (await current?.repository.get(characterId)) ?? null;

const sameCall = (a: Pick<PendingCall, 'id' | 'heroId'>, b: Pick<PendingCall, 'id' | 'heroId'>) =>
  a.id === b.id && a.heroId === b.heroId;

export const useRollCallStore = create<RollCallState>((set, get) => ({
  calls: [],
  defer: (target) =>
    set({
      calls: get().calls.map((c) => (sameCall(c, target) ? { ...c, deferred: true } : c)),
    }),
  reopen: (target) => {
    const picked = get().calls.find((c) => sameCall(c, target));
    if (!picked) return;
    set({
      calls: [{ ...picked, deferred: false }, ...get().calls.filter((c) => !sameCall(c, target))],
    });
  },
  dismiss: (target) => set({ calls: get().calls.filter((c) => !sameCall(c, target)) }),
  attach: (workspace) => {
    detach?.();
    detach = null;
    current = workspace;
    set({ calls: [] });
    if (!workspace) return;
    detach = workspace.onPartyEvent((event) => {
      if (event.type !== 'rollCall') return;
      // The same call for the same hero twice (a reconnect) is one plate.
      const calls = get().calls.filter((c) => !(c.id === event.call.id && c.heroId === event.call.heroId));
      set({ calls: [...calls, { ...event.call, partyId: event.partyId }] });
    });
  },
}));
