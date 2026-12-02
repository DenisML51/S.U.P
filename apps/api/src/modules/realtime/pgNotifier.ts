import type { WsServerMessage } from '@itd/schema';
import type postgres from 'postgres';
import type { ChangeNotifier } from './hub';

const CHANNEL = 'itd_changes';
/** Postgres `pg_notify` hard payload limit is 8000 bytes; keep a safe UTF-8 margin. */
const MAX_NOTIFY_BYTES = 7900;

interface ChangeEvent {
  userIds: readonly string[];
  message: WsServerMessage;
}

function fitNotificationPayload(userIds: readonly string[], message: WsServerMessage): string {
  const serialize = (msg: WsServerMessage) => JSON.stringify({ userIds, message: msg } satisfies ChangeEvent);
  let payload = serialize(message);
  if (Buffer.byteLength(payload, 'utf8') <= MAX_NOTIFY_BYTES) return payload;

  // Trim long walk path on map.token to [start, end] so the step event always fits cleanly.
  if (message.type === 'map.token' && message.path.length > 2) {
    const slim: WsServerMessage = {
      ...message,
      path: [message.path[0]!, message.path[message.path.length - 1]!],
    };
    payload = serialize(slim);
    if (Buffer.byteLength(payload, 'utf8') <= MAX_NOTIFY_BYTES) return payload;
  }

  // Trim oversized trigger text body as a last resort rather than losing the event.
  if (message.type === 'map.triggerText' && message.body.length > 500) {
    const slim: WsServerMessage = { ...message, body: `${message.body.slice(0, 500)}…` };
    payload = serialize(slim);
    if (Buffer.byteLength(payload, 'utf8') <= MAX_NOTIFY_BYTES) return payload;
  }

  // Fallback for any other oversized party event: lightweight invalidation pointer.
  if ('partyId' in message && typeof message.partyId === 'string') {
    return serialize({ type: 'party.changed', partyId: message.partyId });
  }
  return payload;
}

/**
 * Publishes change notifications through Postgres NOTIFY, so every process connected to the
 * database (API replicas, the CLI) can announce changes and every API process can deliver them.
 */
export class PostgresChangeNotifier implements ChangeNotifier {
  private onError: (error: unknown) => void;

  constructor(
    private readonly sql: postgres.Sql,
    onError: (error: unknown) => void = () => {},
  ) {
    this.onError = onError;
  }

  setErrorHandler(onError: (error: unknown) => void): void {
    this.onError = onError;
  }

  publish(userIds: readonly string[], message: WsServerMessage): void {
    if (userIds.length === 0) return;
    const payload = fitNotificationPayload(userIds, message);
    this.sql`select pg_notify(${CHANNEL}, ${payload})`.catch((error) => this.onError(error));
  }

  /** Delivers notifications from the database to `target` until the returned function is called. */
  async forwardTo(target: ChangeNotifier): Promise<() => Promise<void>> {
    const { unlisten } = await this.sql.listen(CHANNEL, (payload) => {
      try {
        const event = JSON.parse(payload) as ChangeEvent;
        target.publish(event.userIds, event.message);
      } catch (error) {
        this.onError(error);
      }
    });
    return unlisten;
  }
}
