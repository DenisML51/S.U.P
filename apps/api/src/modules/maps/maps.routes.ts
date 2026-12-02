import {
  CreateMapRequestSchema,
  PartyMapParamsSchema,
  PartyParamsSchema,
  ReorderMapsRequestSchema,
  UpdateMapRequestSchema,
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
 * Maps of a party. Changes answer with the map (or `204`) and announce `party.maps`; other devices
 * then fetch `GET /parties/:id/maps`.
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
};
