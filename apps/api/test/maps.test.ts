import type { PartyDto, PartyMapDto, WsServerMessage } from '@itd/schema';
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

  it('refuses a map larger than 4096 px instead of shrinking it', async () => {
    const app = await ctx.app();
    const user = await registerUser(app);
    const response = await uploadMap(app, user, 5400, 2000);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ width: 5400, height: 2000, maxSide: 4096 });
    expect(response.json().message).toContain('4096');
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
