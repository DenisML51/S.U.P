import {
  CreateMapRequestSchema,
  CreateMarkRequestSchema,
  CreateTriggerRequestSchema,
  FogBrushRequestSchema,
  MoveTokenRequestSchema,
  PartyMapParamsSchema,
  PartyMarkParamsSchema,
  PartyParamsSchema,
  PartyTokenParamsSchema,
  PartyTriggerParamsSchema,
  PingMapRequestSchema,
  PlaceTokenRequestSchema,
  ReorderMapsRequestSchema,
  ShowMapTitleRequestSchema,
  TransferTokensRequestSchema,
  UpdateMapRequestSchema,
  UpdateMarkRequestSchema,
  UpdateTokenRequestSchema,
  UpdateTriggerRequestSchema,
} from '@itd/schema';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { AuthService } from '../auth/auth.service';
import { authenticate } from '../auth/authenticate';
import type { MapsService } from './maps.service';

interface MapRoutesOptions {
  auth: AuthService;
  maps: MapsService;
}

/**
 * Maps and tokens of a party. Map & token structure edits announce `party.maps`; token steps
 * announce `map.token` so other devices animate the walk without fetching the whole list.
 */
export const mapRoutes: FastifyPluginAsyncZod<MapRoutesOptions> = async (app, { auth, maps }) => {
  app.addHook('preHandler', authenticate(auth));

  app.get('/parties/:id/maps', { schema: { params: PartyParamsSchema } }, async (request) =>
    maps.list(request.userId, request.params.id),
  );

  app.post(
    '/parties/:id/maps',
    { schema: { params: PartyParamsSchema, body: CreateMapRequestSchema } },
    async (request, reply) => reply.status(201).send(await maps.create(request.userId, request.params.id, request.body)),
  );

  app.put(
    '/parties/:id/maps/order',
    { schema: { params: PartyParamsSchema, body: ReorderMapsRequestSchema } },
    async (request, reply) => {
      await maps.reorder(request.userId, request.params.id, request.body.ids);
      return reply.status(204).send();
    },
  );

  app.patch(
    '/parties/:id/maps/:mapId',
    { schema: { params: PartyMapParamsSchema, body: UpdateMapRequestSchema } },
    async (request) => maps.update(request.userId, request.params.id, request.params.mapId, request.body),
  );

  app.post('/parties/:id/maps/:mapId/duplicate', { schema: { params: PartyMapParamsSchema } }, async (request, reply) =>
    reply.status(201).send(await maps.duplicate(request.userId, request.params.id, request.params.mapId)),
  );

  app.delete('/parties/:id/maps/:mapId', { schema: { params: PartyMapParamsSchema } }, async (request, reply) => {
    await maps.remove(request.userId, request.params.id, request.params.mapId);
    return reply.status(204).send();
  });

  // Tokens
  app.post(
    '/parties/:id/maps/:mapId/tokens',
    { schema: { params: PartyMapParamsSchema, body: PlaceTokenRequestSchema } },
    async (request, reply) =>
      reply.status(201).send(await maps.placeToken(request.userId, request.params.id, request.params.mapId, request.body)),
  );

  app.post(
    '/parties/:id/tokens/transfer',
    { schema: { params: PartyParamsSchema, body: TransferTokensRequestSchema } },
    async (request) => maps.transferTokens(request.userId, request.params.id, request.body),
  );

  app.put(
    '/parties/:id/tokens/:tokenId/position',
    { schema: { params: PartyTokenParamsSchema, body: MoveTokenRequestSchema } },
    async (request) => maps.moveToken(request.userId, request.params.id, request.params.tokenId, request.body),
  );

  app.patch(
    '/parties/:id/tokens/:tokenId',
    { schema: { params: PartyTokenParamsSchema, body: UpdateTokenRequestSchema } },
    async (request) => maps.updateToken(request.userId, request.params.id, request.params.tokenId, request.body),
  );

  app.delete('/parties/:id/tokens/:tokenId', { schema: { params: PartyTokenParamsSchema } }, async (request, reply) => {
    await maps.removeToken(request.userId, request.params.id, request.params.tokenId);
    return reply.status(204).send();
  });

  // Marks & pings
  app.post(
    '/parties/:id/maps/:mapId/marks',
    { schema: { params: PartyMapParamsSchema, body: CreateMarkRequestSchema } },
    async (request, reply) =>
      reply.status(201).send(await maps.createMark(request.userId, request.params.id, request.params.mapId, request.body)),
  );

  app.patch(
    '/parties/:id/marks/:markId',
    { schema: { params: PartyMarkParamsSchema, body: UpdateMarkRequestSchema } },
    async (request) => maps.updateMark(request.userId, request.params.id, request.params.markId, request.body),
  );

  app.delete('/parties/:id/marks/:markId', { schema: { params: PartyMarkParamsSchema } }, async (request, reply) => {
    await maps.removeMark(request.userId, request.params.id, request.params.markId);
    return reply.status(204).send();
  });

  app.post(
    '/parties/:id/maps/:mapId/ping',
    { schema: { params: PartyMapParamsSchema, body: PingMapRequestSchema } },
    async (request, reply) => {
      await maps.ping(request.userId, request.params.id, request.params.mapId, request.body);
      return reply.status(204).send();
    },
  );

  // Titles & triggers (M5)
  app.post(
    '/parties/:id/maps/:mapId/title',
    { schema: { params: PartyMapParamsSchema, body: ShowMapTitleRequestSchema } },
    async (request, reply) => {
      await maps.showTitle(request.userId, request.params.id, request.params.mapId, request.body);
      return reply.status(204).send();
    },
  );

  app.post(
    '/parties/:id/maps/:mapId/triggers',
    { schema: { params: PartyMapParamsSchema, body: CreateTriggerRequestSchema } },
    async (request, reply) =>
      reply.status(201).send(await maps.createTrigger(request.userId, request.params.id, request.params.mapId, request.body)),
  );

  app.patch(
    '/parties/:id/triggers/:triggerId',
    { schema: { params: PartyTriggerParamsSchema, body: UpdateTriggerRequestSchema } },
    async (request) => maps.updateTrigger(request.userId, request.params.id, request.params.triggerId, request.body),
  );

  app.delete('/parties/:id/triggers/:triggerId', { schema: { params: PartyTriggerParamsSchema } }, async (request, reply) => {
    await maps.removeTrigger(request.userId, request.params.id, request.params.triggerId);
    return reply.status(204).send();
  });

  // Fog of war (M6)
  app.post(
    '/parties/:id/maps/:mapId/fog/brush',
    { schema: { params: PartyMapParamsSchema, body: FogBrushRequestSchema } },
    async (request, reply) => {
      await maps.brushFog(request.userId, request.params.id, request.params.mapId, request.body);
      return reply.status(204).send();
    },
  );

  app.post(
    '/parties/:id/maps/:mapId/fog/reset',
    { schema: { params: PartyMapParamsSchema } },
    async (request, reply) => {
      await maps.resetFog(request.userId, request.params.id, request.params.mapId);
      return reply.status(204).send();
    },
  );
};
