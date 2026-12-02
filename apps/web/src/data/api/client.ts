import type {
  CreateMapRequest,
  CreateMarkRequest,
  CreateTriggerRequest,
  FogBrushRequest,
  MapMarkDto,
  MapTokenDto,
  MapTriggerDto,
  MoveTokenRequest,
  PartyMapDto,
  PingMapRequest,
  PlaceTokenRequest,
  ShowMapTitleRequest,
  TransferTokensRequest,
  UpdateMapRequest,
  UpdateMarkRequest,
  UpdateTokenRequest,
  UpdateTriggerRequest,
  AddCombatantsRequest,
  AdjustHeroHpRequest,
  AuthResponse,
  ChangePasswordRequest,
  CharacterRecordDto,
  CharacterRevisionDto,
  CharacterRevisionSummaryDto,
  CreateNpcRequest,
  CreatePartyRequest,
  DeletedCharacterDto,
  ErrorCode,
  ErrorResponse,
  InvitePreviewDto,
  LoginRequest,
  PartyDto,
  PartyListItemDto,
  PartyMessageDto,
  TableRollCallRequest,
  TableRollRequest,
  TableRollsDto,
  PartyMessagesDto,
  RegisterRequest,
  StartCombatRequest,
  SyncResponse,
  UpdateNpcRequest,
  UpdatePartyRequest,
  UserDto,
} from '@itd/schema';
import { randomId } from '@itd/schema';

export const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';

/** Identifies this browser tab to the server, so the tab can ignore notifications about its own writes. */
export const CLIENT_SESSION_ID = randomId();

/** The server answered with an error. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly body: ErrorResponse & Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The server could not be reached at all (offline, DNS, server down). */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super('Нет соединения с сервером', { cause });
    this.name = 'NetworkError';
  }
}

export const isUnauthorized = (error: unknown): boolean => error instanceof ApiError && error.status === 401;

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** JSON body. */
  body?: unknown;
  /** Binary body sent as is, with its own content type (uploads). */
  file?: Blob;
  /** Attach the access token and refresh it once on 401. */
  authenticated?: boolean;
}

/**
 * Supplies the access token and renews it. Implemented by the session module; kept as an interface
 * so the transport does not depend on how sessions are stored.
 */
export interface TokenProvider {
  getAccessToken(): string | null;
  /** Obtains a new access token; resolves to null when the session is gone. */
  refreshAccessToken(): Promise<string | null>;
}

export class ApiClient {
  private tokens: TokenProvider | null = null;

  setTokenProvider(tokens: TokenProvider): void {
    this.tokens = tokens;
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { authenticated = true } = options;
    const response = await this.send(path, options, authenticated ? this.tokens?.getAccessToken() : null);

    if (response.status === 401 && authenticated && this.tokens) {
      const token = await this.tokens.refreshAccessToken();
      if (token) return this.parse<T>(await this.send(path, options, token));
    }
    return this.parse<T>(response);
  }

  private async send(path: string, options: RequestOptions, token: string | null | undefined): Promise<Response> {
    const headers: Record<string, string> = {
      'x-itd-client': 'web',
      'x-client-session': CLIENT_SESSION_ID,
    };
    if (options.file) headers['content-type'] = options.file.type || 'application/octet-stream';
    else if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;

    try {
      return await fetch(`${API_BASE}${path}`, {
        method: options.method ?? 'GET',
        headers,
        body: options.file ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
        credentials: 'same-origin',
      });
    } catch (error) {
      throw new NetworkError(error);
    }
  }

  private async parse<T>(response: Response): Promise<T> {
    if (response.status === 204) return undefined as T;
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const error = (body ?? {}) as ErrorResponse & Record<string, unknown>;
      // A gateway error (proxy up, API down) is a connectivity problem, not an answer.
      if (response.status >= 502 && response.status <= 504 && !error.error) throw new NetworkError(response.statusText);
      throw new ApiError(response.status, error.error ?? 'internal_error', error.message ?? response.statusText, error);
    }
    return body as T;
  }
}

export const apiClient = new ApiClient();

const encode = encodeURIComponent;

/** Typed endpoints of the API. */
export interface UploadedAsset {
  id: string;
  url: string;
  width: number;
  height: number;
}

/** URL of an uploaded image; immutable, so browsers keep it cached for offline use. */
export const assetUrl = (id: string): string => `${API_BASE}/assets/${encodeURIComponent(id)}`;

export const api = {
  auth: {
    config: () => apiClient.request<{ registrationEnabled: boolean }>('/auth/config', { authenticated: false }),
    register: (body: RegisterRequest) =>
      apiClient.request<AuthResponse>('/auth/register', { method: 'POST', body, authenticated: false }),
    login: (body: LoginRequest) =>
      apiClient.request<AuthResponse>('/auth/login', { method: 'POST', body, authenticated: false }),
    refresh: () => apiClient.request<AuthResponse>('/auth/refresh', { method: 'POST', authenticated: false }),
    logout: () => apiClient.request<void>('/auth/logout', { method: 'POST', authenticated: false }),
  },
  account: {
    me: () => apiClient.request<UserDto>('/me'),
    update: (displayName: string) => apiClient.request<UserDto>('/me', { method: 'PATCH', body: { displayName } }),
    changePassword: (body: ChangePasswordRequest) =>
      apiClient.request<AuthResponse>('/me/password', { method: 'POST', body }),
  },
  assets: {
    /** `map`: kept at its size (up to 4096 px, larger is refused); art is shrunk to fit. */
    upload: (file: Blob, purpose: 'art' | 'map' = 'art') =>
      apiClient.request<UploadedAsset>(purpose === 'map' ? '/assets?purpose=map' : '/assets', { method: 'POST', file }),
  },
  characters: {
    pull: (since: string) => apiClient.request<SyncResponse>(`/characters?since=${encode(since)}`),
    get: (id: string) => apiClient.request<CharacterRecordDto>(`/characters/${encode(id)}`),
    put: (id: string, baseRevision: number | null, data: unknown) =>
      apiClient.request<CharacterRecordDto>(`/characters/${encode(id)}`, { method: 'PUT', body: { baseRevision, data } }),
    remove: (id: string, baseRevision: number) =>
      apiClient.request<CharacterRecordDto>(`/characters/${encode(id)}?baseRevision=${baseRevision}`, {
        method: 'DELETE',
      }),
    restore: (id: string) =>
      apiClient.request<CharacterRecordDto>(`/characters/${encode(id)}/restore`, { method: 'POST' }),
    deleted: () => apiClient.request<DeletedCharacterDto[]>('/characters/deleted'),
    revisions: (id: string) =>
      apiClient.request<CharacterRevisionSummaryDto[]>(`/characters/${encode(id)}/revisions`),
    revision: (id: string, revision: number) =>
      apiClient.request<CharacterRevisionDto>(`/characters/${encode(id)}/revisions/${revision}`),
  },
  parties: {
    list: () => apiClient.request<PartyListItemDto[]>('/parties'),
    get: (id: string) => apiClient.request<PartyDto>(`/parties/${encode(id)}`),
    create: (body: CreatePartyRequest) => apiClient.request<{ id: string }>('/parties', { method: 'POST', body }),
    update: (id: string, body: UpdatePartyRequest) =>
      apiClient.request<void>(`/parties/${encode(id)}`, { method: 'PATCH', body }),
    remove: (id: string) => apiClient.request<void>(`/parties/${encode(id)}`, { method: 'DELETE' }),
    startSession: (id: string) => apiClient.request<void>(`/parties/${encode(id)}/session`, { method: 'POST' }),
    endSession: (id: string) => apiClient.request<void>(`/parties/${encode(id)}/session`, { method: 'DELETE' }),
    regenerateInvite: (id: string) => apiClient.request<void>(`/parties/${encode(id)}/invite`, { method: 'POST' }),
    removeMember: (id: string, userId: string) =>
      apiClient.request<void>(`/parties/${encode(id)}/members/${encode(userId)}`, { method: 'DELETE' }),
    addHero: (id: string, characterId: string) =>
      apiClient.request<{ id: string }>(`/parties/${encode(id)}/heroes`, { method: 'POST', body: { characterId } }),
    setHeroHidden: (id: string, heroId: string, hidden: boolean) =>
      apiClient.request<void>(`/parties/${encode(id)}/heroes/${encode(heroId)}`, { method: 'PATCH', body: { hidden } }),
    adjustHeroHp: (id: string, heroId: string, body: AdjustHeroHpRequest) =>
      apiClient.request<void>(`/parties/${encode(id)}/heroes/${encode(heroId)}/hp`, { method: 'PATCH', body }),
    removeHero: (id: string, heroId: string) =>
      apiClient.request<void>(`/parties/${encode(id)}/heroes/${encode(heroId)}`, { method: 'DELETE' }),
    createNpc: (id: string, body: CreateNpcRequest) =>
      apiClient.request<{ id: string }>(`/parties/${encode(id)}/npcs`, { method: 'POST', body }),
    updateNpc: (id: string, npcId: string, body: UpdateNpcRequest) =>
      apiClient.request<void>(`/parties/${encode(id)}/npcs/${encode(npcId)}`, { method: 'PATCH', body }),
    removeNpc: (id: string, npcId: string) =>
      apiClient.request<void>(`/parties/${encode(id)}/npcs/${encode(npcId)}`, { method: 'DELETE' }),
  },
  messages: {
    list: (id: string, before?: string) =>
      apiClient.request<PartyMessagesDto>(`/parties/${encode(id)}/messages${before ? `?before=${encode(before)}` : ''}`),
    send: (id: string, body: string, recipientId: string | null) =>
      apiClient.request<PartyMessageDto>(`/parties/${encode(id)}/messages`, { method: 'POST', body: { body, recipientId } }),
  },
  maps: {
    list: (partyId: string) => apiClient.request<PartyMapDto[]>(`/parties/${encode(partyId)}/maps`),
    create: (partyId: string, body: CreateMapRequest) =>
      apiClient.request<PartyMapDto>(`/parties/${encode(partyId)}/maps`, { method: 'POST', body }),
    update: (partyId: string, mapId: string, body: UpdateMapRequest) =>
      apiClient.request<PartyMapDto>(`/parties/${encode(partyId)}/maps/${encode(mapId)}`, { method: 'PATCH', body }),
    duplicate: (partyId: string, mapId: string) =>
      apiClient.request<PartyMapDto>(`/parties/${encode(partyId)}/maps/${encode(mapId)}/duplicate`, { method: 'POST' }),
    remove: (partyId: string, mapId: string) =>
      apiClient.request<void>(`/parties/${encode(partyId)}/maps/${encode(mapId)}`, { method: 'DELETE' }),
    reorder: (partyId: string, ids: string[]) =>
      apiClient.request<void>(`/parties/${encode(partyId)}/maps/order`, { method: 'PUT', body: { ids } }),
    placeToken: (partyId: string, mapId: string, body: PlaceTokenRequest) =>
      apiClient.request<MapTokenDto>(`/parties/${encode(partyId)}/maps/${encode(mapId)}/tokens`, { method: 'POST', body }),
    updateToken: (partyId: string, tokenId: string, body: UpdateTokenRequest) =>
      apiClient.request<MapTokenDto>(`/parties/${encode(partyId)}/tokens/${encode(tokenId)}`, { method: 'PATCH', body }),
    moveToken: (partyId: string, tokenId: string, body: MoveTokenRequest) =>
      apiClient.request<MapTokenDto>(`/parties/${encode(partyId)}/tokens/${encode(tokenId)}/position`, { method: 'PUT', body }),
    transferTokens: (partyId: string, body: TransferTokensRequest) =>
      apiClient.request<MapTokenDto[]>(`/parties/${encode(partyId)}/tokens/transfer`, { method: 'POST', body }),
    removeToken: (partyId: string, tokenId: string) =>
      apiClient.request<void>(`/parties/${encode(partyId)}/tokens/${encode(tokenId)}`, { method: 'DELETE' }),
    createMark: (partyId: string, mapId: string, body: CreateMarkRequest) =>
      apiClient.request<MapMarkDto>(`/parties/${encode(partyId)}/maps/${encode(mapId)}/marks`, { method: 'POST', body }),
    updateMark: (partyId: string, markId: string, body: UpdateMarkRequest) =>
      apiClient.request<MapMarkDto>(`/parties/${encode(partyId)}/marks/${encode(markId)}`, { method: 'PATCH', body }),
    removeMark: (partyId: string, markId: string) =>
      apiClient.request<void>(`/parties/${encode(partyId)}/marks/${encode(markId)}`, { method: 'DELETE' }),
    ping: (partyId: string, mapId: string, body: PingMapRequest) =>
      apiClient.request<void>(`/parties/${encode(partyId)}/maps/${encode(mapId)}/ping`, { method: 'POST', body }),
    showTitle: (partyId: string, mapId: string, body: ShowMapTitleRequest = {}) =>
      apiClient.request<void>(`/parties/${encode(partyId)}/maps/${encode(mapId)}/title`, { method: 'POST', body }),
    createTrigger: (partyId: string, mapId: string, body: CreateTriggerRequest) =>
      apiClient.request<MapTriggerDto>(`/parties/${encode(partyId)}/maps/${encode(mapId)}/triggers`, { method: 'POST', body }),
    updateTrigger: (partyId: string, triggerId: string, body: UpdateTriggerRequest) =>
      apiClient.request<MapTriggerDto>(`/parties/${encode(partyId)}/triggers/${encode(triggerId)}`, { method: 'PATCH', body }),
    removeTrigger: (partyId: string, triggerId: string) =>
      apiClient.request<void>(`/parties/${encode(partyId)}/triggers/${encode(triggerId)}`, { method: 'DELETE' }),
    brushFog: (partyId: string, mapId: string, body: FogBrushRequest) =>
      apiClient.request<void>(`/parties/${encode(partyId)}/maps/${encode(mapId)}/fog/brush`, { method: 'POST', body }),
    resetFog: (partyId: string, mapId: string) =>
      apiClient.request<void>(`/parties/${encode(partyId)}/maps/${encode(mapId)}/fog/reset`, { method: 'POST' }),
  },
  rolls: {
    list: (id: string) => apiClient.request<TableRollsDto>(`/parties/${encode(id)}/rolls`),
    send: (id: string, body: TableRollRequest) =>
      apiClient.request<void>(`/parties/${encode(id)}/rolls`, { method: 'POST', body }),
    call: (id: string, body: TableRollCallRequest) =>
      apiClient.request<void>(`/parties/${encode(id)}/roll-calls`, { method: 'POST', body }),
  },
  invites: {
    preview: (code: string) => apiClient.request<InvitePreviewDto>(`/invites/${encode(code)}`),
    accept: (code: string) => apiClient.request<{ partyId: string }>(`/invites/${encode(code)}/accept`, { method: 'POST' }),
  },
  combat: {
    start: (id: string, body: StartCombatRequest) =>
      apiClient.request<void>(`/parties/${encode(id)}/combat`, { method: 'POST', body }),
    end: (id: string) => apiClient.request<void>(`/parties/${encode(id)}/combat`, { method: 'DELETE' }),
    add: (id: string, body: AddCombatantsRequest) =>
      apiClient.request<void>(`/parties/${encode(id)}/combat/combatants`, { method: 'POST', body }),
    remove: (id: string, combatantId: string) =>
      apiClient.request<void>(`/parties/${encode(id)}/combat/combatants/${encode(combatantId)}`, { method: 'DELETE' }),
    setInitiative: (id: string, combatantId: string, value: number) =>
      apiClient.request<void>(`/parties/${encode(id)}/combat/combatants/${encode(combatantId)}/initiative`, {
        method: 'PUT',
        body: { value },
      }),
    rollNpcs: (id: string) => apiClient.request<void>(`/parties/${encode(id)}/combat/roll-npcs`, { method: 'POST' }),
    begin: (id: string) => apiClient.request<void>(`/parties/${encode(id)}/combat/begin`, { method: 'POST' }),
    next: (id: string, from: string | null) =>
      apiClient.request<void>(`/parties/${encode(id)}/combat/next`, { method: 'POST', body: { from } }),
    previous: (id: string, from: string | null) =>
      apiClient.request<void>(`/parties/${encode(id)}/combat/previous`, { method: 'POST', body: { from } }),
    dash: (id: string) => apiClient.request<void>(`/parties/${encode(id)}/combat/dash`, { method: 'POST' }),
  },
};
