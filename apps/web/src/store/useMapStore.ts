import type {
  CreateMapRequest,
  MapCell,
  MapTokenDto,
  PartyMapDto,
  PlaceTokenRequest,
  UpdateMapRequest,
  UpdateTokenRequest,
} from '@itd/schema';
import { toast } from 'react-hot-toast';
import { useEffect } from 'react';
import { create } from 'zustand';
import { ApiError, NetworkError, api } from '../data/api/client';
import type { Workspace } from '../data/workspace';

/**
 * A party's maps and their tokens, cached from the server and kept fresh by `party.maps` and
 * `map.token` notifications. Token moves apply optimistically and roll back if the server refuses.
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

  placeToken(partyId: string, mapId: string, input: PlaceTokenRequest): Promise<MapTokenDto | null>;
  updateToken(partyId: string, tokenId: string, input: UpdateTokenRequest): Promise<MapTokenDto | null>;
  moveToken(partyId: string, mapId: string, tokenId: string, to: MapCell, path: MapCell[]): Promise<boolean>;
  transferTokens(partyId: string, tokenIds: string[], targetMapId: string): Promise<MapTokenDto[] | null>;
  removeToken(partyId: string, tokenId: string): Promise<boolean>;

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

/** Places or updates a token in the party's map list, removing any older copy on another map. */
function upsertToken(maps: PartyMapDto[], token: MapTokenDto): PartyMapDto[] {
  return maps.map((map) => {
    const others = map.tokens.filter((t) => t.id !== token.id);
    return map.id === token.mapId ? { ...map, tokens: [...others, token] } : others.length === map.tokens.length ? map : { ...map, tokens: others };
  });
}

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

    placeToken: (partyId, mapId, input) =>
      run(partyId, async () => {
        const token = await api.maps.placeToken(partyId, mapId, input);
        set((s) => ({ maps: { ...s.maps, [partyId]: upsertToken(s.maps[partyId] ?? [], token) } }));
        return token;
      }),

    updateToken: (partyId, tokenId, input) =>
      run(partyId, async () => {
        const token = await api.maps.updateToken(partyId, tokenId, input);
        set((s) => ({ maps: { ...s.maps, [partyId]: upsertToken(s.maps[partyId] ?? [], token) } }));
        return token;
      }),

    moveToken: async (partyId, mapId, tokenId, to, path) => {
      const prev = get().maps[partyId];
      // Optimistic move: the token steps at once and rolls back if the server refuses.
      set((s) => {
        const list = s.maps[partyId];
        if (!list) return s;
        return {
          maps: {
            ...s.maps,
            [partyId]: list.map((m) =>
              m.id !== mapId ? m : { ...m, tokens: m.tokens.map((t) => (t.id === tokenId ? { ...t, x: to.x, y: to.y } : t)) },
            ),
          },
        };
      });
      try {
        const updated = await api.maps.moveToken(partyId, tokenId, { x: to.x, y: to.y, path });
        set((s) => ({ maps: { ...s.maps, [partyId]: upsertToken(s.maps[partyId] ?? [], updated) } }));
        return true;
      } catch (error) {
        if (prev) set((s) => ({ maps: { ...s.maps, [partyId]: prev } }));
        reportMapError(error);
        void get().refresh(partyId);
        return false;
      }
    },

    transferTokens: (partyId, tokenIds, targetMapId) =>
      run(partyId, async () => {
        const moved = await api.maps.transferTokens(partyId, { tokenIds, targetMapId });
        set((s) => {
          let list = s.maps[partyId] ?? [];
          for (const token of moved) list = upsertToken(list, token);
          return { maps: { ...s.maps, [partyId]: list } };
        });
        return moved;
      }),

    removeToken: async (partyId, tokenId) =>
      (await run(partyId, async () => {
        await api.maps.removeToken(partyId, tokenId);
        set((s) => ({
          maps: {
            ...s.maps,
            [partyId]: (s.maps[partyId] ?? []).map((m) => ({ ...m, tokens: m.tokens.filter((t) => t.id !== tokenId) })),
          },
        }));
        return true;
      })) ?? false,

    attach(workspace) {
      detach?.();
      detach = null;
      watchers.clear();
      set({ maps: {}, failed: {} });
      if (!workspace) return;
      detach = workspace.onPartyEvent((event) => {
        if (event.type === 'maps' && watchers.has(event.partyId)) void get().refresh(event.partyId);
        if (event.type === 'mapToken' && watchers.has(event.partyId)) {
          set((s) => {
            const list = s.maps[event.partyId];
            if (!list) return s;
            let found = false;
            const next = list.map((m) => {
              if (m.id !== event.mapId) return m;
              return {
                ...m,
                tokens: m.tokens.map((t) => {
                  if (t.id !== event.tokenId) return t;
                  found = true;
                  return { ...t, x: event.x, y: event.y };
                }),
              };
            });
            if (!found) {
              void get().refresh(event.partyId);
              return s;
            }
            return { maps: { ...s.maps, [event.partyId]: next } };
          });
        }
        // Reconnected: anything may have been missed.
        if (event.type === 'changed' && event.partyId === null) for (const id of watchers.keys()) void get().refresh(id);
      });
    },
  };
});

/** A party's maps, kept fresh while the calling component is on screen. */
export function usePartyMaps(partyId: string | undefined, sessionKey?: string | null): PartyMapDto[] | undefined {
  const watch = useMapStore((s) => s.watch);
  useEffect(() => (partyId ? watch(partyId) : undefined), [partyId, sessionKey, watch]);
  return useMapStore((s) => (partyId ? s.maps[partyId] : undefined));
}
