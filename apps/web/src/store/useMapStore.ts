import type {
  CreateMapRequest,
  CreateMarkRequest,
  MapCell,
  MapMarkDto,
  MapTokenDto,
  PartyMapDto,
  PlaceTokenRequest,
  UpdateMapRequest,
  UpdateMarkRequest,
  UpdateTokenRequest,
} from '@itd/schema';
import { toast } from 'react-hot-toast';
import { useEffect } from 'react';
import { create } from 'zustand';
import { ApiError, NetworkError, api } from '../data/api/client';
import type { Workspace } from '../data/workspace';

export interface LiveMapPing {
  id: string;
  x: number;
  y: number;
  by: string;
}

interface UndoEntry {
  label: string;
  undo: () => Promise<void>;
}

const MAX_UNDO = 50;
const PING_TTL_MS = 2600;

/**
 * A party's maps, tokens, marks and ephemeral pings, cached from the server and kept fresh by
 * `party.maps`, `map.token` and `map.ping` notifications. Token moves apply optimistically and
 * roll back on refusal; the master gets a ~50-step Ctrl+Z undo stack per party.
 */
interface MapState {
  maps: Record<string, PartyMapDto[]>;
  pings: Record<string, LiveMapPing[]>;
  undoDepth: Record<string, number>;
  failed: Record<string, true>;

  refresh(partyId: string): Promise<void>;
  watch(partyId: string): () => void;
  create(partyId: string, input: CreateMapRequest): Promise<PartyMapDto | null>;
  update(partyId: string, mapId: string, input: UpdateMapRequest): Promise<PartyMapDto | null>;
  duplicate(partyId: string, mapId: string): Promise<PartyMapDto | null>;
  remove(partyId: string, mapId: string): Promise<boolean>;
  reorder(partyId: string, ids: string[]): Promise<boolean>;

  placeToken(partyId: string, mapId: string, input: PlaceTokenRequest, undoable?: boolean): Promise<MapTokenDto | null>;
  updateToken(partyId: string, tokenId: string, input: UpdateTokenRequest, undoable?: boolean): Promise<MapTokenDto | null>;
  moveToken(
    partyId: string,
    mapId: string,
    tokenId: string,
    to: MapCell,
    path: MapCell[],
    undoable?: boolean,
  ): Promise<boolean>;
  transferTokens(partyId: string, tokenIds: string[], targetMapId: string): Promise<MapTokenDto[] | null>;
  removeToken(partyId: string, tokenId: string, undoable?: boolean): Promise<boolean>;

  createMark(partyId: string, mapId: string, input: CreateMarkRequest, undoable?: boolean): Promise<MapMarkDto | null>;
  updateMark(partyId: string, markId: string, input: UpdateMarkRequest, undoable?: boolean): Promise<MapMarkDto | null>;
  removeMark(partyId: string, markId: string, undoable?: boolean): Promise<boolean>;
  ping(partyId: string, mapId: string, at: { x: number; y: number }): Promise<void>;

  undo(partyId: string): Promise<void>;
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

function upsertToken(maps: PartyMapDto[], token: MapTokenDto): PartyMapDto[] {
  return maps.map((map) => {
    const others = map.tokens.filter((t) => t.id !== token.id);
    return map.id === token.mapId
      ? { ...map, tokens: [...others, token] }
      : others.length === map.tokens.length
        ? map
        : { ...map, tokens: others };
  });
}

function upsertMark(maps: PartyMapDto[], mark: MapMarkDto): PartyMapDto[] {
  return maps.map((map) => {
    if (map.id !== mark.mapId) return map;
    const exists = map.marks.some((m) => m.id === mark.id);
    return {
      ...map,
      marks: exists ? map.marks.map((m) => (m.id === mark.id ? mark : m)) : [...map.marks, mark],
    };
  });
}

function findToken(maps: PartyMapDto[] | undefined, tokenId: string): MapTokenDto | undefined {
  for (const map of maps ?? []) {
    const found = map.tokens.find((t) => t.id === tokenId);
    if (found) return found;
  }
  return undefined;
}

function findMark(maps: PartyMapDto[] | undefined, markId: string): MapMarkDto | undefined {
  for (const map of maps ?? []) {
    const found = map.marks.find((m) => m.id === markId);
    if (found) return found;
  }
  return undefined;
}

export const useMapStore = create<MapState>((set, get) => {
  const watchers = new Map<string, number>();
  const undoStacks = new Map<string, UndoEntry[]>();
  let detach: (() => void) | null = null;
  let pingSeq = 0;

  const pushUndo = (partyId: string, entry: UndoEntry) => {
    const stack = undoStacks.get(partyId) ?? [];
    stack.push(entry);
    if (stack.length > MAX_UNDO) stack.shift();
    undoStacks.set(partyId, stack);
    set((s) => ({ undoDepth: { ...s.undoDepth, [partyId]: stack.length } }));
  };

  const showPing = (mapId: string, x: number, y: number, by: string) => {
    const id = `ping-${Date.now()}-${(pingSeq += 1)}`;
    set((s) => ({ pings: { ...s.pings, [mapId]: [...(s.pings[mapId] ?? []), { id, x, y, by }] } }));
    window.setTimeout(() => {
      set((s) => {
        const list = s.pings[mapId];
        if (!list) return s;
        return { pings: { ...s.pings, [mapId]: list.filter((p) => p.id !== id) } };
      });
    }, PING_TTL_MS);
  };

  const put = (partyId: string, map: PartyMapDto) =>
    set((s) => {
      const list = s.maps[partyId] ?? [];
      const next = list.some((m) => m.id === map.id) ? list.map((m) => (m.id === map.id ? map : m)) : [...list, map];
      return { maps: { ...s.maps, [partyId]: byPosition(next) } };
    });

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
    pings: {},
    undoDepth: {},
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

    placeToken: (partyId, mapId, input, undoable = true) =>
      run(partyId, async () => {
        const token = await api.maps.placeToken(partyId, mapId, input);
        set((s) => ({ maps: { ...s.maps, [partyId]: upsertToken(s.maps[partyId] ?? [], token) } }));
        if (undoable) {
          pushUndo(partyId, {
            label: 'добавление фишки',
            undo: async () => {
              await get().removeToken(partyId, token.id, false);
            },
          });
        }
        return token;
      }),

    updateToken: (partyId, tokenId, input, undoable = true) =>
      run(partyId, async () => {
        const before = findToken(get().maps[partyId], tokenId);
        const token = await api.maps.updateToken(partyId, tokenId, input);
        set((s) => ({ maps: { ...s.maps, [partyId]: upsertToken(s.maps[partyId] ?? [], token) } }));
        if (undoable && before) {
          pushUndo(partyId, {
            label: 'правка фишки',
            undo: async () => {
              await get().updateToken(
                partyId,
                tokenId,
                {
                  x: before.x,
                  y: before.y,
                  size: before.size,
                  hidden: before.hidden,
                  label: before.label,
                  icon: before.icon,
                  imageAssetId: before.imageAssetId,
                  crop: before.crop,
                },
                false,
              );
            },
          });
        }
        return token;
      }),

    moveToken: async (partyId, mapId, tokenId, to, path, undoable = false) => {
      const prev = get().maps[partyId];
      const before = findToken(prev, tokenId);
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
        if (undoable && before && (before.x !== to.x || before.y !== to.y)) {
          pushUndo(partyId, {
            label: 'перемещение фишки',
            undo: async () => {
              await get().moveToken(partyId, mapId, tokenId, { x: before.x, y: before.y }, [to, { x: before.x, y: before.y }], false);
            },
          });
        }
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

    removeToken: async (partyId, tokenId, undoable = true) => {
      const before = findToken(get().maps[partyId], tokenId);
      return (
        (await run(partyId, async () => {
          await api.maps.removeToken(partyId, tokenId);
          set((s) => ({
            maps: {
              ...s.maps,
              [partyId]: (s.maps[partyId] ?? []).map((m) => ({ ...m, tokens: m.tokens.filter((t) => t.id !== tokenId) })),
            },
          }));
          if (undoable && before) {
            pushUndo(partyId, {
              label: 'удаление фишки',
              undo: async () => {
                await get().placeToken(
                  partyId,
                  before.mapId,
                  before.kind === 'hero'
                    ? { kind: 'hero', heroId: before.heroId!, x: before.x, y: before.y, size: before.size, hidden: before.hidden, imageAssetId: before.imageAssetId, crop: before.crop }
                    : before.kind === 'npc'
                      ? { kind: 'npc', npcId: before.npcId!, x: before.x, y: before.y, size: before.size, hidden: before.hidden, imageAssetId: before.imageAssetId, crop: before.crop }
                      : { kind: 'prop', label: before.label || 'Предмет', icon: before.icon, x: before.x, y: before.y, size: before.size, hidden: before.hidden, imageAssetId: before.imageAssetId, crop: before.crop },
                  false,
                );
              },
            });
          }
          return true;
        })) ?? false
      );
    },

    createMark: (partyId, mapId, input, undoable = true) =>
      run(partyId, async () => {
        const mark = await api.maps.createMark(partyId, mapId, input);
        set((s) => ({ maps: { ...s.maps, [partyId]: upsertMark(s.maps[partyId] ?? [], mark) } }));
        if (undoable) {
          pushUndo(partyId, {
            label: 'добавление пометки',
            undo: async () => {
              await get().removeMark(partyId, mark.id, false);
            },
          });
        }
        return mark;
      }),

    updateMark: (partyId, markId, input, undoable = true) =>
      run(partyId, async () => {
        const before = findMark(get().maps[partyId], markId);
        const mark = await api.maps.updateMark(partyId, markId, input);
        set((s) => ({ maps: { ...s.maps, [partyId]: upsertMark(s.maps[partyId] ?? [], mark) } }));
        if (undoable && before) {
          pushUndo(partyId, {
            label: 'правка пометки',
            undo: async () => {
              await get().updateMark(
                partyId,
                markId,
                { x: before.x, y: before.y, data: before.data, note: before.note, hidden: before.hidden },
                false,
              );
            },
          });
        }
        return mark;
      }),

    removeMark: async (partyId, markId, undoable = true) => {
      const before = findMark(get().maps[partyId], markId);
      return (
        (await run(partyId, async () => {
          await api.maps.removeMark(partyId, markId);
          set((s) => ({
            maps: {
              ...s.maps,
              [partyId]: (s.maps[partyId] ?? []).map((m) => ({ ...m, marks: m.marks.filter((mk) => mk.id !== markId) })),
            },
          }));
          if (undoable && before) {
            pushUndo(partyId, {
              label: 'удаление пометки',
              undo: async () => {
                await get().createMark(
                  partyId,
                  before.mapId,
                  { kind: before.kind, x: before.x, y: before.y, data: before.data, note: before.note, hidden: before.hidden } as CreateMarkRequest,
                  false,
                );
              },
            });
          }
          return true;
        })) ?? false
      );
    },

    async ping(partyId, mapId, at) {
      try {
        await api.maps.ping(partyId, mapId, at);
      } catch (error) {
        reportMapError(error);
      }
    },

    async undo(partyId) {
      const stack = undoStacks.get(partyId);
      const entry = stack?.pop();
      if (!entry) return;
      set((s) => ({ undoDepth: { ...s.undoDepth, [partyId]: stack!.length } }));
      await entry.undo();
      toast(`Отменено: ${entry.label}`);
    },

    attach(workspace) {
      detach?.();
      detach = null;
      watchers.clear();
      undoStacks.clear();
      set({ maps: {}, pings: {}, undoDepth: {}, failed: {} });
      if (!workspace) return;
      detach = workspace.onPartyEvent((event) => {
        if (event.type === 'maps' && watchers.has(event.partyId)) void get().refresh(event.partyId);
        if (event.type === 'mapPing' && watchers.has(event.partyId)) showPing(event.mapId, event.x, event.y, event.by);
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

const NO_PINGS: LiveMapPing[] = [];
export const useMapPings = (mapId: string | undefined): LiveMapPing[] =>
  useMapStore((s) => (mapId ? (s.pings[mapId] ?? NO_PINGS) : NO_PINGS));
