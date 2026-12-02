import type { MapCell, PartyMessageDto, TableRollCallDto, TableRollDto, WsClientMessage, WsServerMessage } from '@itd/schema';
import { API_BASE, CLIENT_SESSION_ID } from '../api/client';

const PING_INTERVAL_MS = 25_000;
const PONG_TIMEOUT_MS = 10_000;
const MIN_RECONNECT_MS = 1_000;
const MAX_RECONNECT_MS = 30_000;

export interface RealtimeHandlers {
  /** Another device (or tab) changed characters: time to pull. */
  onCharactersChanged: () => void;
  /** (Re)connected: changes may have been missed while disconnected. */
  onConnected: () => void;
  /** A party the user sits at changed, or the user left it. */
  onPartyChanged: (partyId: string) => void;
  /** A party's maps changed. */
  onPartyMaps: (partyId: string) => void;
  /** A token stepped across a map. */
  onMapToken: (event: { partyId: string; mapId: string; tokenId: string; x: number; y: number; path: MapCell[] }) => void;
  /** Someone pinged a spot on a map. */
  onMapPing: (event: { partyId: string; mapId: string; x: number; y: number; by: string }) => void;
  /** Location title broadcast on a map. */
  onMapTitle: (event: { partyId: string; mapId: string; title: string; subtitle: string }) => void;
  /** Narrative text from a map trigger for this player. */
  onMapTriggerText: (event: { partyId: string; mapId: string; triggerName: string; title: string; body: string }) => void;
  /** Master confirmation prompt for a map trigger transfer. */
  onMapTriggerTransfer: (event: {
    partyId: string;
    id: string;
    mapId: string;
    targetMapId: string;
    targetMapName: string;
    triggerName: string;
    tokenId: string;
    heroId: string;
    heroName: string;
  }) => void;
  /** Someone wrote at a party's table, to everyone or to this user. */
  onPartyMessage: (partyId: string, message: PartyMessageDto) => void;
  onPartyRoll: (partyId: string, roll: TableRollDto) => void;
  onPartyRollCall: (partyId: string, call: TableRollCallDto) => void;
}

const socketUrl = (): string => {
  const base = new URL(API_BASE, window.location.href);
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  base.pathname = `${base.pathname.replace(/\/$/, '')}/ws`;
  return base.toString();
};

/**
 * Keeps a WebSocket open to receive change notifications. Reconnects with exponential backoff and
 * jitter; authenticates with a fresh access token on every connect.
 */
export class RealtimeClient {
  private socket: WebSocket | null = null;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private pongTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private attempt = 0;
  private stopped = true;
  private onVisibility = () => {
    if (this.stopped || document.visibilityState !== 'visible') return;
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.reconnectNow();
    } else {
      this.sendPing(this.socket);
    }
  };

  constructor(
    private readonly getToken: () => Promise<string | null>,
    private readonly handlers: RealtimeHandlers,
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    clearTimeout(this.reconnectTimer);
    clearInterval(this.pingTimer);
    clearTimeout(this.pongTimer);
    this.socket?.close(1000, 'client stopped');
    this.socket = null;
  }

  private sendPing(socket: WebSocket): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    clearTimeout(this.pongTimer);
    this.pongTimer = setTimeout(() => {
      if (this.socket === socket && socket.readyState === WebSocket.OPEN) {
        socket.close(4000, 'pong timeout');
      }
    }, PONG_TIMEOUT_MS);
    socket.send(JSON.stringify({ type: 'ping' } satisfies WsClientMessage));
  }

  /** Reconnect right away, e.g. when the browser reports it is back online. */
  reconnectNow(): void {
    // A socket still opening is about to do just that; a second one would leave the first behind.
    const state = this.socket?.readyState;
    if (this.stopped || state === WebSocket.OPEN || state === WebSocket.CONNECTING) return;
    clearTimeout(this.reconnectTimer);
    this.attempt = 0;
    this.connect();
  }

  private connect(): void {
    if (this.stopped) return;
    const socket = new WebSocket(socketUrl());
    this.socket = socket;

    const send = (message: WsClientMessage) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    };

    socket.onopen = async () => {
      const token = await this.getToken();
      // Replaced or stopped while the token was fetched: this socket has no future.
      if (this.socket !== socket) return socket.close(1000, 'replaced');
      if (!token) return socket.close(1000, 'no session');
      send({ type: 'auth', token });
      clearInterval(this.pingTimer);
      clearTimeout(this.pongTimer);
      this.pingTimer = setInterval(() => this.sendPing(socket), PING_INTERVAL_MS);
    };

    socket.onmessage = (event: MessageEvent<string>) => {
      clearTimeout(this.pongTimer);
      let message: WsServerMessage;
      try {
        message = JSON.parse(event.data) as WsServerMessage;
      } catch {
        return;
      }
      if (message.type === 'ready') {
        this.attempt = 0;
        this.handlers.onConnected();
      } else if (message.type === 'characters.changed' && message.originSessionId !== CLIENT_SESSION_ID) {
        this.handlers.onCharactersChanged();
      } else if (message.type === 'party.changed') {
        this.handlers.onPartyChanged(message.partyId);
      } else if (message.type === 'party.maps') {
        this.handlers.onPartyMaps(message.partyId);
      } else if (message.type === 'map.token') {
        this.handlers.onMapToken(message);
      } else if (message.type === 'map.ping') {
        this.handlers.onMapPing(message);
      } else if (message.type === 'map.title') {
        this.handlers.onMapTitle(message);
      } else if (message.type === 'map.triggerText') {
        this.handlers.onMapTriggerText(message);
      } else if (message.type === 'map.triggerTransfer') {
        this.handlers.onMapTriggerTransfer(message);
      } else if (message.type === 'party.message') {
        this.handlers.onPartyMessage(message.partyId, message.message);
      } else if (message.type === 'party.roll') {
        this.handlers.onPartyRoll(message.partyId, message.roll);
      } else if (message.type === 'party.rollCall') {
        this.handlers.onPartyRollCall(message.partyId, message.call);
      }
    };

    socket.onclose = () => {
      // Only the current socket's end matters: a replaced one must not stop the pings or reconnect.
      if (this.socket !== socket) return;
      clearInterval(this.pingTimer);
      clearTimeout(this.pongTimer);
      this.socket = null;
      this.scheduleReconnect();
    };
    // Errors are followed by `close`; reconnection is handled there.
    socket.onerror = () => {};
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    const ceiling = Math.min(MAX_RECONNECT_MS, MIN_RECONNECT_MS * 2 ** this.attempt);
    const delay = ceiling / 2 + Math.random() * (ceiling / 2);
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }
}
