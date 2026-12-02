import type { CreateMapRequest, PartyMapDto, UpdateMapRequest } from '@itd/schema';
import { toast } from 'react-hot-toast';
import { useEffect } from 'react';
import { create } from 'zustand';
import { ApiError, NetworkError, api } from '../data/api/client';
import type { Workspace } from '../data/workspace';

/**
 * A party's maps, cached from the server and kept fresh by `party.maps` notifications. Edits go to
 * the server and the returned map replaces the cached one at once; other devices fetch the list
 * when the notification reaches them.
 */
interface MapState {
  /** Maps of the parties watched on screen, in the master's order. */
  maps: Record<string, PartyMapDto[]>;
  failed: Record<string, true>;

  refresh(partyId: string): Promise<void>;
  watch(partyId: string): () => void;
  create(partyId: string, input: CreateMapRequest): Promise<PartyMapDto | null>;
  update(partyId: string, mapId: string, input: UpdateMapRequest): Promise<PartyMapDto | null>;
  duplicate(partyId: string, mapId: string): Promise<PartyMapDto | null>;
  remove(partyId: string, mapId: string): Promise<boolean>;
  reorder(partyId: string, ids: string[]): Promise<boolean>;
  attach(workspace: Workspace | null): void;
}

export const reportMapError = (error: unknown) => {
  if (error instanceof NetworkError) toast.error('Нет связи с сервером — карты доступны только онлайн');
  else if (error instanceof ApiError) toast.error(error.message);
  else {
    console.error(error);
    toast.error('Что-то пошло не так');
  }
};

const byPosition = (maps: PartyMapDto[]) => [...maps].sort((a, b) => a.position - b.position);

export const useMapStore = create<MapState>((set, get) => {
  const watchers = new Map<string, number>();
  let detach: (() => void) | null = null;

  const put = (partyId: string, map: PartyMapDto) =>
    set((s) => {
      const list = s.maps[partyId] ?? [];
      const next = list.some((m) => m.id === map.id) ? list.map((m) => (m.id === map.id ? map : m)) : [...list, map];
      return { maps: { ...s.maps, [partyId]: byPosition(next) } };
    });

  /** Runs a change; a failure is reported and the list fetched again, so the screen shows the truth. */
  const run = async <T,>(partyId: string, change: () => Promise<T>): Promise<T | null> => {
    try {
      return await change();
    } catch (error) {
      reportMapError(error);
      void get().refresh(partyId);
      return null;
    }
  };

  return {
    maps: {},
    failed: {},

    async refresh(partyId) {
      try {
        const maps = await api.maps.list(partyId);
        set((s) => {
          const failed = { ...s.failed };
          delete failed[partyId];
          return { maps: { ...s.maps, [partyId]: byPosition(maps) }, failed };
        });
      } catch {
        if (!get().maps[partyId]) set((s) => ({ failed: { ...s.failed, [partyId]: true } }));
      }
    },

    watch(partyId) {
      watchers.set(partyId, (watchers.get(partyId) ?? 0) + 1);
      void get().refresh(partyId);
      return () => {
        const left = (watchers.get(partyId) ?? 1) - 1;
        if (left > 0) watchers.set(partyId, left);
        else watchers.delete(partyId);
      };
    },

    create: (partyId, input) =>
      run(partyId, async () => {
        const map = await api.maps.create(partyId, input);
        put(partyId, map);
        return map;
      }),

    update: (partyId, mapId, input) =>
      run(partyId, async () => {
        const map = await api.maps.update(partyId, mapId, input);
        put(partyId, map);
        return map;
      }),

    duplicate: (partyId, mapId) =>
      run(partyId, async () => {
        const map = await api.maps.duplicate(partyId, mapId);
        // Positions after the copy moved: take the whole list.
        await get().refresh(partyId);
        return map;
      }),

    remove: async (partyId, mapId) =>
      (await run(partyId, async () => {
        await api.maps.remove(partyId, mapId);
        set((s) => ({ maps: { ...s.maps, [partyId]: (s.maps[partyId] ?? []).filter((m) => m.id !== mapId) } }));
        return true;
      })) ?? false,

    reorder: async (partyId, ids) => {
      // Shown at once; the server's answer (or a failure's refresh) settles it.
      set((s) => {
        const list = s.maps[partyId] ?? [];
        const ordered = ids.flatMap((id, position) => {
          const map = list.find((m) => m.id === id);
          return map ? [{ ...map, position }] : [];
        });
        return { maps: { ...s.maps, [partyId]: ordered } };
      });
      return (await run(partyId, async () => (await api.maps.reorder(partyId, ids), true))) ?? false;
    },

    attach(workspace) {
      detach?.();
      detach = null;
      watchers.clear();
      set({ maps: {}, failed: {} });
      if (!workspace) return;
      detach = workspace.onPartyEvent((event) => {
        if (event.type === 'maps' && watchers.has(event.partyId)) void get().refresh(event.partyId);
        // Reconnected: anything may have been missed.
        if (event.type === 'changed' && event.partyId === null) for (const id of watchers.keys()) void get().refresh(id);
      });
    },
  };
});

/** A party's maps, kept fresh while the calling component is on screen. */
export function usePartyMaps(partyId: string): PartyMapDto[] | undefined {
  const watch = useMapStore((s) => s.watch);
  useEffect(() => watch(partyId), [partyId, watch]);
  return useMapStore((s) => s.maps[partyId]);
}
