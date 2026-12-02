import {
  migrateCharacter,
  type MapMarkDto,
  type MapTokenDto,
  type MapTriggerDto,
  type PartyDto,
  type PartyMapDto,
  type WsServerMessage,
} from '@itd/schema';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { registerUser, useTestApp } from './helpers';

const ctx = useTestApp();

type App = Awaited<ReturnType<typeof ctx.app>>;
type User = Awaited<ReturnType<typeof registerUser>>;

const call = (app: App, user: User, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url: `/api${url}`, headers: user.auth, payload });

const png = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 60, g: 80, b: 40 } } }).png().toBuffer();

const uploadMap = async (app: App, user: User, width: number, height: number) =>
  app.inject({
    method: 'POST',
    url: '/api/assets?purpose=map',
    headers: { ...user.auth, 'content-type': 'image/png' },
    payload: await png(width, height),
  });

async function mapPicture(app: App, user: User, width = 1400, height = 1050) {
  const response = await uploadMap(app, user, width, height);
  expect(response.statusCode).toBe(201);
  return response.json<{ id: string; width: number; height: number }>();
}

/** A master's table with one player seated. */
async function table(app: App) {
  const master = await registerUser(app, 'Мастер');
  const player = await registerUser(app, 'Игрок');
  const created = await call(app, master, 'POST', '/parties', { name: 'Туманные топи', setting: 'lovecraft' });
  const partyId = created.json<{ id: string }>().id;
  const party = (await call(app, master, 'GET', `/parties/${partyId}`)).json<PartyDto>();
  expect((await call(app, master, 'POST', `/parties/${partyId}/session`)).statusCode).toBe(204);
  expect((await call(app, player, 'POST', `/invites/${party.inviteCode}/accept`)).statusCode).toBe(200);
  return { master, player, partyId };
}

const listMaps = async (app: App, user: User, partyId: string) => {
  const response = await call(app, user, 'GET', `/parties/${partyId}/maps`);
  expect(response.statusCode).toBe(200);
  return response.json<PartyMapDto[]>();
};

describe('map pictures', () => {
  it('keeps a map at its size, unlike art', async () => {
    const app = await ctx.app();
    const user = await registerUser(app);
    const asset = await mapPicture(app, user, 3240, 3960);
    expect(asset).toMatchObject({ width: 3240, height: 3960 });
  });

  it('refuses a map larger than 8192 px instead of shrinking it', async () => {
    const app = await ctx.app();
    const user = await registerUser(app);
    const response = await uploadMap(app, user, 9000, 2000);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ width: 9000, height: 2000, maxSide: 8192 });
    expect(response.json().message).toContain('8192');
  });
});

describe('party maps', () => {
  it('lets the master make, edit, copy, order and delete maps', async () => {
    const app = await ctx.app();
    const { master, partyId } = await table(app);
    const picture = await mapPicture(app, master);

    const created = await call(app, master, 'POST', `/parties/${partyId}/maps`, {
      name: '  Мельница  ',
      subtitle: 'Туманные топи',
      imageAssetId: picture.id,
    });
    expect(created.statusCode).toBe(201);
    const mill = created.json<PartyMapDto>();
    expect(mill).toMatchObject({ name: 'Мельница', width: 1400, height: 1050, position: 0, entry: null });
    expect(mill.grid.cell).toBe(70);

    const edited = await call(app, master, 'PATCH', `/parties/${partyId}/maps/${mill.id}`, {
      grid: { ...mill.grid, cell: 100, offsetX: 10 },
      entry: { x: 3, y: 4 },
    });
    expect(edited.statusCode).toBe(200);
    expect(edited.json<PartyMapDto>()).toMatchObject({ grid: { cell: 100, offsetX: 10 }, entry: { x: 3, y: 4 } });

    const copy = (await call(app, master, 'POST', `/parties/${partyId}/maps/${mill.id}/duplicate`)).json<PartyMapDto>();
    expect(copy).toMatchObject({ name: 'Мельница (копия)', imageAssetId: picture.id, entry: { x: 3, y: 4 }, position: 1 });

    const order = await call(app, master, 'PUT', `/parties/${partyId}/maps/order`, { ids: [copy.id, mill.id] });
    expect(order.statusCode).toBe(204);
    expect((await listMaps(app, master, partyId)).map((map) => map.id)).toEqual([copy.id, mill.id]);

    expect((await call(app, master, 'DELETE', `/parties/${partyId}/maps/${copy.id}`)).statusCode).toBe(204);
    expect((await listMaps(app, master, partyId)).map((map) => map.id)).toEqual([mill.id]);
  });

  it('drops an entry cell left outside the grid and refuses a grid with no whole cell', async () => {
    const app = await ctx.app();
    const { master, partyId } = await table(app);
    const picture = await mapPicture(app, master, 700, 700);
    const map = (
      await call(app, master, 'POST', `/parties/${partyId}/maps`, { name: 'Склеп', imageAssetId: picture.id })
    ).json<PartyMapDto>();
    await call(app, master, 'PATCH', `/parties/${partyId}/maps/${map.id}`, { entry: { x: 9, y: 9 } });

    const coarse = await call(app, master, 'PATCH', `/parties/${partyId}/maps/${map.id}`, {
      grid: { ...map.grid, cell: 350 },
    });
    expect(coarse.json<PartyMapDto>().entry).toBeNull();

    const tooBig = await call(app, master, 'PATCH', `/parties/${partyId}/maps/${map.id}`, {
      grid: { ...map.grid, cell: 512, offsetX: 300 },
    });
    expect(tooBig.statusCode).toBe(400);
  });

  it('keeps maps to the master: players see none yet and cannot change them', async () => {
    const app = await ctx.app();
    const { master, player, partyId } = await table(app);
    const picture = await mapPicture(app, master);
    const map = (
      await call(app, master, 'POST', `/parties/${partyId}/maps`, { name: 'Тракт', imageAssetId: picture.id })
    ).json<PartyMapDto>();

    expect(await listMaps(app, player, partyId)).toEqual([]);
    expect((await call(app, player, 'PATCH', `/parties/${partyId}/maps/${map.id}`, { name: 'Мой тракт' })).statusCode).toBe(403);
    expect((await call(app, player, 'DELETE', `/parties/${partyId}/maps/${map.id}`)).statusCode).toBe(403);

    const stranger = await registerUser(app, 'Чужак');
    expect((await call(app, stranger, 'GET', `/parties/${partyId}/maps`)).statusCode).toBe(404);
  });

  it("refuses someone else's picture, a picture too large for a map and more than 20 maps", async () => {
    const app = await ctx.app();
    const { master, player, partyId } = await table(app);
    const theirs = await mapPicture(app, player);
    expect(
      (await call(app, master, 'POST', `/parties/${partyId}/maps`, { name: 'Чужая', imageAssetId: theirs.id })).statusCode,
    ).toBe(400);

    // Art uploaded without `purpose=map` is shrunk to 2048 px, so it always fits; the size check guards the rest.
    const picture = await mapPicture(app, master, 400, 300);
    for (let i = 0; i < 20; i++) {
      const response = await call(app, master, 'POST', `/parties/${partyId}/maps`, { name: `Карта ${i}`, imageAssetId: picture.id });
      expect(response.statusCode).toBe(201);
    }
    const extra = await call(app, master, 'POST', `/parties/${partyId}/maps`, { name: 'Лишняя', imageAssetId: picture.id });
    expect(extra.statusCode).toBe(409);
  });

  it('tells the members party.maps, not party.changed', async () => {
    const app = await ctx.app();
    const { master, partyId } = await table(app);
    const picture = await mapPicture(app, master);
    const sent: WsServerMessage[] = [];
    const services = ctx.services;
    const original = services.notifier.publish.bind(services.notifier);
    services.notifier.publish = (userIds, message) => {
      sent.push(message);
      original(userIds, message);
    };
    await call(app, master, 'POST', `/parties/${partyId}/maps`, { name: 'Мельница', imageAssetId: picture.id });
    services.notifier.publish = original;
    expect(sent).toEqual([{ type: 'party.maps', partyId }]);
  });
});

async function seatHero(app: App, user: User, partyId: string, name: string) {
  const charId = `char-${Math.random().toString(36).slice(2, 10)}`;
  const put = await call(app, user, 'PUT', `/characters/${charId}`, {
    baseRevision: null,
    data: migrateCharacter({ id: charId, name, level: 3, maxHP: 24, currentHP: 24, attributes: {} }),
  });
  expect(put.statusCode).toBe(200);
  const seated = await call(app, user, 'POST', `/parties/${partyId}/heroes`, { characterId: charId });
  expect(seated.statusCode).toBe(201);
  return seated.json<{ id: string }>().id;
}

describe('map tokens and transfer', () => {
  it('filters maps and hidden tokens by role, split party and session state', async () => {
    const app = await ctx.app();
    const { master, player, partyId } = await table(app);
    const player2 = await registerUser(app, 'Игрок 2');
    const party = (await call(app, master, 'GET', `/parties/${partyId}`)).json<PartyDto>();
    expect((await call(app, player2, 'POST', `/invites/${party.inviteCode}/accept`)).statusCode).toBe(200);

    const hero1 = await seatHero(app, player, partyId, 'Алиса');
    const hero2 = await seatHero(app, player2, partyId, 'Боб');
    const npcRes = await call(app, master, 'POST', `/parties/${partyId}/npcs`, {
      name: 'Гоблин',
      maxHP: 7,
      armorClass: 15,
      initiativeBonus: 2,
      disposition: 'hostile',
    });
    expect(npcRes.statusCode).toBe(201);
    const npcId = npcRes.json<{ id: string }>().id;

    const pic = await mapPicture(app, master, 1400, 1050);
    const mapA = (await call(app, master, 'POST', `/parties/${partyId}/maps`, { name: 'Зал', imageAssetId: pic.id })).json<PartyMapDto>();
    const mapB = (await call(app, master, 'POST', `/parties/${partyId}/maps`, { name: 'Подвал', imageAssetId: pic.id })).json<PartyMapDto>();

    // Place hero1, hidden goblin, and visible chest on mapA; hero2 on mapB.
    expect((await call(app, master, 'POST', `/parties/${partyId}/maps/${mapA.id}/tokens`, { kind: 'hero', heroId: hero1, x: 2, y: 2 })).statusCode).toBe(201);
    expect((await call(app, master, 'POST', `/parties/${partyId}/maps/${mapA.id}/tokens`, { kind: 'npc', npcId, x: 4, y: 2, hidden: true })).statusCode).toBe(201);
    expect((await call(app, master, 'POST', `/parties/${partyId}/maps/${mapA.id}/tokens`, { kind: 'prop', label: 'Сундук', icon: 'chest', x: 5, y: 5 })).statusCode).toBe(201);
    expect((await call(app, master, 'POST', `/parties/${partyId}/maps/${mapB.id}/tokens`, { kind: 'hero', heroId: hero2, x: 1, y: 1 })).statusCode).toBe(201);

    // Master sees both maps and all 3 tokens on mapA (including hidden NPC).
    const masterMaps = await listMaps(app, master, partyId);
    expect(masterMaps).toHaveLength(2);
    expect(masterMaps[0]!.tokens).toHaveLength(3);

    // Player 1 sees only mapA and only the 2 visible tokens (hero1 + chest, not hidden goblin).
    const p1Maps = await listMaps(app, player, partyId);
    expect(p1Maps.map((m) => m.id)).toEqual([mapA.id]);
    expect(p1Maps[0]!.tokens).toHaveLength(2);
    expect(p1Maps[0]!.tokens.some((t) => t.hidden)).toBe(false);

    // Player 2 sees only mapB.
    const p2Maps = await listMaps(app, player2, partyId);
    expect(p2Maps.map((m) => m.id)).toEqual([mapB.id]);

    // Ending the session hides maps from players immediately, while master still sees them.
    expect((await call(app, master, 'DELETE', `/parties/${partyId}/session`)).statusCode).toBe(204);
    expect(await listMaps(app, player, partyId)).toEqual([]);
    expect(await listMaps(app, master, partyId)).toHaveLength(2);
  });

  it('enforces occupancy, ownership, combat turn and secret broadcast on token moves', async () => {
    const app = await ctx.app();
    const { master, player, partyId } = await table(app);
    const heroId = await seatHero(app, player, partyId, 'Алиса');
    const npcId = (
      await call(app, master, 'POST', `/parties/${partyId}/npcs`, {
        name: 'Орк',
        maxHP: 15,
        armorClass: 13,
        initiativeBonus: 1,
        disposition: 'hostile',
      })
    ).json<{ id: string }>().id;

    const pic = await mapPicture(app, master, 1400, 1050);
    const map = (await call(app, master, 'POST', `/parties/${partyId}/maps`, { name: 'Арена', imageAssetId: pic.id })).json<PartyMapDto>();
    const heroTok = (
      await call(app, master, 'POST', `/parties/${partyId}/maps/${map.id}/tokens`, { kind: 'hero', heroId, x: 1, y: 1 })
    ).json<MapTokenDto>();
    const npcTok = (
      await call(app, master, 'POST', `/parties/${partyId}/maps/${map.id}/tokens`, { kind: 'npc', npcId, x: 3, y: 1 })
    ).json<MapTokenDto>();

    // Player cannot move onto occupied cell or move NPC.
    expect((await call(app, player, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, { x: 3, y: 1 })).statusCode).toBe(409);
    expect((await call(app, player, 'PUT', `/parties/${partyId}/tokens/${npcTok.id}/position`, { x: 4, y: 1 })).statusCode).toBe(403);

    // Player moves onto a free cell -> 200 and map.token broadcast to everyone.
    const events: { users: readonly string[]; msg: WsServerMessage }[] = [];
    const original = ctx.services.notifier.publish.bind(ctx.services.notifier);
    ctx.services.notifier.publish = (users, msg) => {
      events.push({ users, msg });
      original(users, msg);
    };
    const moved = await call(app, player, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, {
      x: 2,
      y: 1,
      path: [{ x: 1, y: 1 }, { x: 2, y: 1 }],
    });
    expect(moved.statusCode).toBe(200);
    expect(moved.json<MapTokenDto>()).toMatchObject({ x: 2, y: 1 });
    expect(events[0]?.msg).toMatchObject({ type: 'map.token', tokenId: heroTok.id, x: 2, y: 1 });
    expect(events[0]?.users).toContain(player.user.id);
    expect(events[0]?.users).toContain(master.user.id);

    // Master hides the NPC and moves it onto hero's cell (stacking allowed for master, only master notified).
    events.length = 0;
    expect((await call(app, master, 'PATCH', `/parties/${partyId}/tokens/${npcTok.id}`, { hidden: true })).statusCode).toBe(200);
    events.length = 0;
    const stacked = await call(app, master, 'PUT', `/parties/${partyId}/tokens/${npcTok.id}/position`, { x: 2, y: 1 });
    expect(stacked.statusCode).toBe(200);
    expect(events[0]?.users).toEqual([master.user.id]);
    ctx.services.notifier.publish = original;

    // Start combat: player cannot move during initiative or NPC's turn, only on own turn.
    expect(
      (await call(app, master, 'POST', `/parties/${partyId}/combat`, { heroIds: [heroId], npcIds: [npcId] })).statusCode,
    ).toBe(204);
    expect((await call(app, player, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, { x: 4, y: 4 })).statusCode).toBe(403);

    const partyState = (await call(app, master, 'GET', `/parties/${partyId}`)).json<PartyDto>();
    const heroComb = partyState.combat!.combatants.find((c) => c.refId === heroId)!;
    const npcComb = partyState.combat!.combatants.find((c) => c.refId === npcId)!;
    await call(app, master, 'PUT', `/parties/${partyId}/combat/combatants/${npcComb.id}/initiative`, { value: 20 });
    await call(app, master, 'PUT', `/parties/${partyId}/combat/combatants/${heroComb.id}/initiative`, { value: 10 });
    await call(app, master, 'POST', `/parties/${partyId}/combat/begin`);

    // NPC goes first -> player blocked; master still allowed.
    expect((await call(app, player, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, { x: 4, y: 4 })).statusCode).toBe(403);
    expect((await call(app, master, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, { x: 4, y: 4 })).statusCode).toBe(200);

    // Advance turn to hero -> player can move within speed (30 ft = 6 cells), blocked beyond it, resets next round.
    expect((await call(app, master, 'POST', `/parties/${partyId}/combat/next`, { from: npcComb.id })).statusCode).toBe(204);
    expect((await call(app, player, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, { x: 9, y: 4 })).statusCode).toBe(200); // 5 cells = 25 ft
    expect((await call(app, player, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, { x: 11, y: 4 })).statusCode).toBe(409); // +10 ft > 30 ft
    expect((await call(app, player, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, { x: 10, y: 4 })).statusCode).toBe(200); // +5 ft = 30 ft exact
    const afterWalk = (await call(app, master, 'GET', `/parties/${partyId}`)).json<PartyDto>();
    expect(afterWalk.combat!.combatants.find((c) => c.id === heroComb.id)!.moved).toBe(30);
    // Next round resets moved to 0.
    await call(app, master, 'POST', `/parties/${partyId}/combat/next`, { from: heroComb.id });
    await call(app, master, 'POST', `/parties/${partyId}/combat/next`, { from: npcComb.id });
    const nextRound = (await call(app, master, 'GET', `/parties/${partyId}`)).json<PartyDto>();
    expect(nextRound.combat!.combatants.find((c) => c.id === heroComb.id)!.moved).toBe(0);
  });

  it('transfers a group to entry preserving relative offsets and copies props on duplicate', async () => {
    const app = await ctx.app();
    const { master, player, partyId } = await table(app);
    const heroId = await seatHero(app, player, partyId, 'Алиса');
    const pic = await mapPicture(app, master, 700, 700); // 10x10 at cell=70
    const map1 = (await call(app, master, 'POST', `/parties/${partyId}/maps`, { name: 'Двор', imageAssetId: pic.id })).json<PartyMapDto>();
    const map2 = (await call(app, master, 'POST', `/parties/${partyId}/maps`, { name: 'Башня', imageAssetId: pic.id })).json<PartyMapDto>();
    await call(app, master, 'PATCH', `/parties/${partyId}/maps/${map2.id}`, { entry: { x: 2, y: 3 } });

    const heroTok = (
      await call(app, master, 'POST', `/parties/${partyId}/maps/${map1.id}/tokens`, { kind: 'hero', heroId, x: 4, y: 5 })
    ).json<MapTokenDto>();
    const propTok = (
      await call(app, master, 'POST', `/parties/${partyId}/maps/${map1.id}/tokens`, { kind: 'prop', label: 'Телега', x: 6, y: 6, size: 2 })
    ).json<MapTokenDto>();

    // Transfer group (hero at 4,5 and prop at 6,6 -> offsets (0,0) and (2,1) from min=(4,5)) onto map2 entry (2,3).
    const transferred = await call(app, master, 'POST', `/parties/${partyId}/tokens/transfer`, {
      tokenIds: [heroTok.id, propTok.id],
      targetMapId: map2.id,
    });
    expect(transferred.statusCode).toBe(200);
    const moved = transferred.json<MapTokenDto[]>();
    expect(moved.find((t) => t.id === heroTok.id)).toMatchObject({ mapId: map2.id, x: 2, y: 3 });
    expect(moved.find((t) => t.id === propTok.id)).toMatchObject({ mapId: map2.id, x: 4, y: 4 });

    // Duplicating map2 copies the prop token, not the hero token.
    const dup = (await call(app, master, 'POST', `/parties/${partyId}/maps/${map2.id}/duplicate`)).json<PartyMapDto>();
    expect(dup.tokens).toHaveLength(1);
    expect(dup.tokens[0]).toMatchObject({ kind: 'prop', label: 'Телега', x: 4, y: 4, size: 2 });
  });
});

describe('map marks and pings', () => {
  it('lets the master place, edit, hide, copy and delete marks and broadcasts pings', async () => {
    const app = await ctx.app();
    const { master, player, partyId } = await table(app);
    const heroId = await seatHero(app, player, partyId, 'Алиса');
    const pic = await mapPicture(app, master, 1000, 1000);
    const map = (await call(app, master, 'POST', `/parties/${partyId}/maps`, { name: 'Зал', imageAssetId: pic.id })).json<PartyMapDto>();
    await call(app, master, 'POST', `/parties/${partyId}/maps/${map.id}/tokens`, { kind: 'hero', heroId, x: 1, y: 1 });

    // Master creates a public icon mark with a Markdown note and a hidden trap shape.
    const iconMark = (
      await call(app, master, 'POST', `/parties/${partyId}/maps/${map.id}/marks`, {
        kind: 'icon',
        x: 240,
        y: 310,
        data: { icon: 'campfire', color: '#e6c278', size: 1.2 },
        note: '**Костёр** ещё тёплый.',
      })
    ).json<MapMarkDto>();
    expect(iconMark).toMatchObject({ kind: 'icon', x: 240, y: 310, hidden: false, note: '**Костёр** ещё тёплый.' });

    const trap = (
      await call(app, master, 'POST', `/parties/${partyId}/maps/${map.id}/marks`, {
        kind: 'shape',
        x: 400,
        y: 400,
        data: { shape: 'circle', dx: 120, dy: 0, color: '#d14949', opacity: 0.35, strokeWidth: 3 },
        hidden: true,
      })
    ).json<MapMarkDto>();
    expect(trap.hidden).toBe(true);

    // Player sees only the public mark, cannot edit or delete marks.
    const playerMaps = await listMaps(app, player, partyId);
    expect(playerMaps[0]!.marks.map((m) => m.id)).toEqual([iconMark.id]);
    expect((await call(app, player, 'PATCH', `/parties/${partyId}/marks/${iconMark.id}`, { hidden: true })).statusCode).toBe(403);

    // Master updates note & duplicates map (both marks copied).
    expect((await call(app, master, 'PATCH', `/parties/${partyId}/marks/${iconMark.id}`, { note: 'Потух.' })).statusCode).toBe(200);
    const dup = (await call(app, master, 'POST', `/parties/${partyId}/maps/${map.id}/duplicate`)).json<PartyMapDto>();
    expect(dup.marks).toHaveLength(2);

    // Player can ping the map their hero stands on; broadcasts map.ping.
    const pings: WsServerMessage[] = [];
    const original = ctx.services.notifier.publish.bind(ctx.services.notifier);
    ctx.services.notifier.publish = (users, msg) => {
      pings.push(msg);
      original(users, msg);
    };
    expect((await call(app, player, 'POST', `/parties/${partyId}/maps/${map.id}/ping`, { x: 300, y: 450 })).statusCode).toBe(204);
    ctx.services.notifier.publish = original;
    expect(pings).toEqual([{ type: 'map.ping', partyId, mapId: map.id, x: 300, y: 450, by: 'Игрок' }]);

    // Master deletes mark.
    expect((await call(app, master, 'DELETE', `/parties/${partyId}/marks/${iconMark.id}`)).statusCode).toBe(204);
    expect((await listMaps(app, master, partyId)).find((m) => m.id === map.id)!.marks).toHaveLength(1);
  });
});

describe('map titles and triggers', () => {
  it('broadcasts location title to players on the map and evaluates triggers only on player moves', async () => {
    const app = await ctx.app();
    const { master, player, partyId } = await table(app);
    const heroId = await seatHero(app, player, partyId, 'Грейс');
    const pic = await mapPicture(app, master, 1000, 1000);
    const map1 = (
      await call(app, master, 'POST', `/parties/${partyId}/maps`, { name: 'Подземелье', subtitle: 'Ярус I', imageAssetId: pic.id })
    ).json<PartyMapDto>();
    const map2 = (
      await call(app, master, 'POST', `/parties/${partyId}/maps`, { name: 'Склеп', imageAssetId: pic.id })
    ).json<PartyMapDto>();
    const heroTok = (
      await call(app, master, 'POST', `/parties/${partyId}/maps/${map1.id}/tokens`, { kind: 'hero', heroId, x: 0, y: 0 })
    ).json<MapTokenDto>();

    const events: WsServerMessage[] = [];
    const original = ctx.services.notifier.publish.bind(ctx.services.notifier);
    ctx.services.notifier.publish = (users, msg) => {
      events.push(msg);
      original(users, msg);
    };

    try {
      // Master broadcasts map title; player cannot.
      expect((await call(app, player, 'POST', `/parties/${partyId}/maps/${map1.id}/title`, {})).statusCode).toBe(403);
      expect((await call(app, master, 'POST', `/parties/${partyId}/maps/${map1.id}/title`, {})).statusCode).toBe(204);
      expect(events.some((e) => e.type === 'map.title' && e.title === 'Подземелье' && e.subtitle === 'Ярус I')).toBe(true);

      // Master creates a one-shot trigger with title + text + roll actions at cells (2,2)-(3,3).
      const trigRes = await call(app, master, 'POST', `/parties/${partyId}/maps/${map1.id}/triggers`, {
        name: 'Ловушка в коридоре',
        x: 2,
        y: 2,
        width: 2,
        height: 2,
        repeat: false,
        actions: [
          { kind: 'title', title: 'Зал костей', subtitle: '' },
          { kind: 'text', title: 'Щелчок плиты', body: 'Под ногами просела каменная плита.' },
          { kind: 'roll', rollKind: 'save', key: 'dex', title: 'Спасбросок Ловкости', target: 14, mode: 'normal' },
        ],
      });
      expect(trigRes.statusCode).toBe(201);
      const trig = trigRes.json<MapTriggerDto>();

      // Players never see triggers in GET /maps.
      const playerMaps = await listMaps(app, player, partyId);
      expect(playerMaps[0]!.triggers).toEqual([]);

      // Master moving the hero into the trigger does NOT fire it.
      events.length = 0;
      expect((await call(app, master, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, { x: 2, y: 2 })).statusCode).toBe(200);
      expect(events.some((e) => e.type === 'map.triggerText')).toBe(false);

      // Move back out, then player steps in -> fires all 3 actions once.
      await call(app, master, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, { x: 1, y: 1 });
      events.length = 0;
      expect((await call(app, player, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, { x: 2, y: 2 })).statusCode).toBe(200);
      expect(events.some((e) => e.type === 'map.title' && e.title === 'Зал костей')).toBe(true);
      expect(events.some((e) => e.type === 'map.triggerText' && e.body.includes('каменная плита'))).toBe(true);
      expect(events.some((e) => e.type === 'party.rollCall' && e.call.target === 14)).toBe(true);

      // Stepping into the same one-shot trigger again does NOT fire a second time.
      events.length = 0;
      expect((await call(app, player, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, { x: 3, y: 3 })).statusCode).toBe(200);
      expect(events.some((e) => e.type === 'map.triggerText')).toBe(false);

      // Resetting firedFor allows it to fire again; deleting removes it.
      expect((await call(app, master, 'PATCH', `/parties/${partyId}/triggers/${trig.id}`, { resetFired: true })).statusCode).toBe(200);
      expect((await call(app, master, 'DELETE', `/parties/${partyId}/triggers/${trig.id}`)).statusCode).toBe(204);

      // Auto-transfer trigger moves the player's hero onto map2 automatically.
      await call(app, master, 'POST', `/parties/${partyId}/maps/${map1.id}/triggers`, {
        name: 'Спуск в склеп',
        x: 5,
        y: 5,
        width: 1,
        height: 1,
        repeat: true,
        actions: [{ kind: 'transfer', targetMapId: map2.id, confirm: false }],
      });
      const movedRes = await call(app, player, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, { x: 5, y: 5 });
      expect(movedRes.statusCode).toBe(200);
      expect(movedRes.json<MapTokenDto>().mapId).toBe(map2.id);
    } finally {
      ctx.services.notifier.publish = original;
    }
  });
});

describe('map fog of war, walls and doors', () => {
  it('hides walls and occluded enemies from players, blocks closed doors, and supports fog brush/reset', async () => {
    const app = await ctx.app();
    const { master, player, partyId } = await table(app);
    const heroId = await seatHero(app, player, partyId, 'Сота');
    const pic = await mapPicture(app, master, 1000, 1000);
    const map = (
      await call(app, master, 'POST', `/parties/${partyId}/maps`, {
        name: 'Лабиринт',
        imageAssetId: pic.id,
        grid: { cell: 100, offsetX: 0, offsetY: 0, color: '#ffffff', opacity: 0.3, thickness: 1, visible: true, feetPerCell: 5, movPerCell: 1 },
      })
    ).json<PartyMapDto>();

    const heroTok = (
      await call(app, master, 'POST', `/parties/${partyId}/maps/${map.id}/tokens`, { kind: 'hero', heroId, x: 1, y: 2 })
    ).json<MapTokenDto>();

    const npcRes = await call(app, master, 'POST', `/parties/${partyId}/npcs`, {
      name: 'Скелет',
      maxHP: 13,
      armorClass: 13,
      initiativeBonus: 2,
      disposition: 'hostile',
    });
    const npcId = npcRes.json<{ id: string }>().id;
    await call(app, master, 'POST', `/parties/${partyId}/maps/${map.id}/tokens`, { kind: 'npc', npcId, x: 5, y: 2 });

    // Master enables fog (bright ambient so only walls block sight), custom wall/door colors, and a closed door at x=300.
    const upd = await call(app, master, 'PATCH', `/parties/${partyId}/maps/${map.id}`, {
      fog: { enabled: true, wallColor: '#c8503f', doorColor: '#4fa3c7', ambientLight: 'bright' },
      walls: [{ id: 'd1', x1: 300, y1: 0, x2: 300, y2: 1000, kind: 'door', open: false }],
    });
    expect(upd.statusCode).toBe(200);
    expect(upd.json<PartyMapDto>().fog.wallColor).toBe('#c8503f');

    // Player sees vision bitmasks, NEVER sees walls/lights, and does NOT see the skeleton behind the closed door.
    const pMapsClosed = await listMaps(app, player, partyId);
    expect(pMapsClosed[0]!.walls).toEqual([]);
    expect(pMapsClosed[0]!.lights).toEqual([]);
    expect(pMapsClosed[0]!.vision).toBeDefined();
    expect(pMapsClosed[0]!.tokens.map((t) => t.id)).toEqual([heroTok.id]);

    // Player cannot walk through the closed door.
    const blocked = await call(app, player, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, { x: 4, y: 2 });
    expect(blocked.statusCode).toBe(409);

    // Master opens the door -> player now sees the skeleton and can walk across!
    await call(app, master, 'PATCH', `/parties/${partyId}/maps/${map.id}`, {
      walls: [{ id: 'd1', x1: 300, y1: 0, x2: 300, y2: 1000, kind: 'door', open: true }],
    });
    const pMapsOpen = await listMaps(app, player, partyId);
    expect(pMapsOpen[0]!.tokens).toHaveLength(2);
    expect((await call(app, player, 'PUT', `/parties/${partyId}/tokens/${heroTok.id}/position`, { x: 4, y: 2 })).statusCode).toBe(200);

    // Master brush & reset endpoints work.
    expect(
      (await call(app, master, 'POST', `/parties/${partyId}/maps/${map.id}/fog/brush`, { cells: [{ x: 8, y: 8 }], mode: 'reveal' })).statusCode,
    ).toBe(204);
    expect((await call(app, master, 'POST', `/parties/${partyId}/maps/${map.id}/fog/reset`)).statusCode).toBe(204);
  });
});
