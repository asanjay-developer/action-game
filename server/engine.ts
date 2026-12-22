import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  DEFAULT_SETTINGS,
  INCREMENT_OPTIONS,
  MAX_HUMANS,
  MIN_HUMANS,
  OVERSEAS_LIMIT,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  SQUAD_MAX,
  SQUAD_MIN,
  STARTING_PURSE_LAKH,
  TIMER_OPTIONS,
  minSquadReserveLakh,
} from '../shared/constants';
import { formatMoney } from '../shared/format';
import { LOT_GROUP_ORDER, PLAYER_BY_ID, PLAYERS, isOverseasPlayer } from '../shared/players';
import {
  countDomesticInSquad,
  countOverseasInSquad,
  minimumSquadSupplyAvailable,
} from '../shared/rules';
import { TEAM_BY_ID, TEAM_IDS, isTeamId } from '../shared/teams';
import type {
  ErrorCode,
  FeedEntry,
  HumanView,
  LotResult,
  Player,
  PlayerSession,
  RoomPhase,
  RoomPreview,
  RoomSettings,
  StatePayload,
  TeamId,
  TeamOwnerType,
  TeamView,
} from '../shared/types';

const DEFAULT_ALLOWED_TIMERS: readonly number[] = [...TIMER_OPTIONS];
const NAME_MAX = 18;
const MAX_FEED = 90;
const HOST_TRANSFER_DELAY_MS = 6_000;

export class GameError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'GameError';
  }
}

export interface HumanInternal {
  id: string;
  token: string;
  name: string;
  teamId: TeamId;
  socketId: string | null;
  connected: boolean;
  joinedAt: number;
}

interface TeamInternal {
  id: TeamId;
  ownerType: TeamOwnerType;
  ownerId: string | null;
  purseLakh: number;
  spentLakh: number;
  playerIds: string[];
}

interface LotInternal {
  nonce: number;
  playerId: string;
  index: number;
  total: number;
  basePriceLakh: number;
  currentBidLakh: number | null;
  leaderTeamId: TeamId | null;
  openedAt: number;
  endsAt: number;
  result: LotResult | null;
}

export interface Room {
  code: string;
  hostId: string;
  settings: RoomSettings;
  phase: RoomPhase;
  humans: Map<string, HumanInternal>;
  teams: Record<TeamId, TeamInternal>;
  order: string[];
  lotIndex: number;
  lotSeq: number;
  lot: LotInternal | null;
  results: LotResult[];
  feed: FeedEntry[];
  feedSeq: number;
  cpuValuations: Map<TeamId, number>;
  startedAt: number | null;
  finishedAt: number | null;
  createdAt: number;
  lastActivityAt: number;
  timers: {
    lot: NodeJS.Timeout | null;
    cpu: NodeJS.Timeout | null;
    advance: NodeJS.Timeout | null;
    hostTransfer: NodeJS.Timeout | null;
  };
}

export interface EngineCallbacks {
  onState: (room: Room) => void;
  onClosed: (room: Room, payload: { reason: 'expired' | 'closed'; message: string }) => void;
}

export interface EngineOptions {
  /** Delay between the hammer falling and the next lot. */
  resultDelayMs?: number;
  /** Bid-clock choices accepted by the server. Production uses the shared options. */
  allowedBidSeconds?: readonly number[];
  /** CPU delay window when opening a fresh lot. */
  cpuOpenDelayMs?: readonly [number, number];
  /** CPU delay window after somebody else bids. */
  cpuRespondDelayMs?: readonly [number, number];
  /** CPU never leaves less than this much time on the clock. */
  cpuSafetyMs?: number;
  lobbyIdleTtlMs?: number;
  activeIdleTtlMs?: number;
  hardTtlMs?: number;
  rng?: () => number;
}

function normalizeCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, ROOM_CODE_LENGTH);
}

function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new GameError('BAD_REQUEST', 'Enter your name to continue.');
  }
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) {
    throw new GameError('BAD_REQUEST', 'Enter your name to continue.');
  }
  const length = Array.from(cleaned).length;
  if (length > NAME_MAX) {
    throw new GameError('BAD_REQUEST', `Keep your name to ${NAME_MAX} characters or fewer.`);
  }
  return cleaned;
}

function requireTeamId(raw: unknown): TeamId {
  if (!isTeamId(raw)) {
    throw new GameError('INVALID_TEAM', 'Pick one of the ten IPL 2025 franchises.');
  }
  return raw;
}



function freshTeam(id: TeamId): TeamInternal {
  return {
    id,
    ownerType: 'open',
    ownerId: null,
    purseLakh: STARTING_PURSE_LAKH,
    spentLakh: 0,
    playerIds: [],
  };
}

function freshTeams(): Record<TeamId, TeamInternal> {
  return Object.fromEntries(TEAM_IDS.map((id) => [id, freshTeam(id)])) as Record<TeamId, TeamInternal>;
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildAuctionOrder(rng: () => number): string[] {
  const order: string[] = [];
  for (const group of LOT_GROUP_ORDER) {
    const groupPlayers = PLAYERS.filter((player) => player.group === group);
    for (const player of shuffle(groupPlayers, rng)) {
      order.push(player.id);
    }
  }
  return order;
}

function tokensMatch(expected: string, actual: unknown): boolean {
  if (typeof actual !== 'string') return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

export class AuctionEngine {
  private readonly rooms = new Map<string, Room>();
  private readonly rng: () => number;
  private readonly allowedBidSeconds: readonly number[];
  private readonly resultDelayMs: number;
  private readonly cpuOpenDelayMs: readonly [number, number];
  private readonly cpuRespondDelayMs: readonly [number, number];
  private readonly cpuSafetyMs: number;
  private readonly lobbyIdleTtlMs: number;
  private readonly activeIdleTtlMs: number;
  private readonly hardTtlMs: number;
  private readonly sweepTimer: NodeJS.Timeout;

  constructor(
    private readonly callbacks: EngineCallbacks,
    options: EngineOptions = {},
  ) {
    this.rng = options.rng ?? Math.random;
    this.allowedBidSeconds = options.allowedBidSeconds ?? DEFAULT_ALLOWED_TIMERS;
    this.resultDelayMs = options.resultDelayMs ?? 3_600;
    this.cpuOpenDelayMs = options.cpuOpenDelayMs ?? [700, 1_300];
    this.cpuRespondDelayMs = options.cpuRespondDelayMs ?? [450, 950];
    this.cpuSafetyMs = options.cpuSafetyMs ?? 180;
    this.lobbyIdleTtlMs = options.lobbyIdleTtlMs ?? 30 * 60_000;
    this.activeIdleTtlMs = options.activeIdleTtlMs ?? 20 * 60_000;
    this.hardTtlMs = options.hardTtlMs ?? 8 * 60 * 60_000;
    this.sweepTimer = setInterval(() => this.sweep(), 60_000);
    this.sweepTimer.unref?.();
  }

  // ── Lookups & snapshots ──────────────────────────────────────────────

  getRoom(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  getHuman(room: Room, playerId: string): HumanInternal | undefined {
    return room.humans.get(playerId);
  }

  getHumanBySocket(room: Room, socketId: string): HumanInternal | undefined {
    for (const human of room.humans.values()) {
      if (human.socketId === socketId) return human;
    }
    return undefined;
  }

  private touch(room: Room): void {
    room.lastActivityAt = Date.now();
  }

  emitState(room: Room): void {
    this.callbacks.onState(room);
  }

  toSession(room: Room, human: HumanInternal): PlayerSession {
    return { code: room.code, playerId: human.id, token: human.token };
  }

  toState(room: Room, now = Date.now()): StatePayload {
    const humans: HumanView[] = [...room.humans.values()]
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map((human) => ({
        id: human.id,
        name: human.name,
        teamId: human.teamId,
        connected: human.connected,
      }));

    const teams: TeamView[] = TEAM_IDS.map((teamId) => {
      const team = room.teams[teamId];
      const owner = team.ownerId ? room.humans.get(team.ownerId) : undefined;
      return {
        id: team.id,
        ownerType: team.ownerType,
        ownerId: team.ownerId,
        ownerName: owner?.name ?? null,
        ownerConnected: owner?.connected ?? false,
        purseLakh: team.purseLakh,
        spentLakh: team.spentLakh,
        playerIds: [...team.playerIds],
        overseasCount: countOverseasInSquad(team.playerIds),
      };
    });

    return {
      code: room.code,
      phase: room.phase,
      hostId: room.hostId,
      settings: { ...room.settings },
      humans,
      teams,
      lot: room.lot
        ? {
            playerId: room.lot.playerId,
            index: room.lot.index,
            total: room.lot.total,
            basePriceLakh: room.lot.basePriceLakh,
            currentBidLakh: room.lot.currentBidLakh,
            leaderTeamId: room.lot.leaderTeamId,
            openedAt: room.lot.openedAt,
            endsAt: room.lot.endsAt,
            result: room.lot.result ? { ...room.lot.result } : null,
          }
        : null,
      results: room.results.map((result) => ({ ...result })),
      feed: room.feed.map((entry) => ({ ...entry })),
      startedAt: room.startedAt,
      finishedAt: room.finishedAt,
      serverNow: now,
    };
  }

  inspectRoom(rawCode: unknown): RoomPreview {
    const code = normalizeCode(rawCode);
    const room = this.rooms.get(code);
    if (!room) {
      throw new GameError('ROOM_NOT_FOUND', 'No room found with that code.');
    }
    const host = room.humans.get(room.hostId);
    const takenTeams = TEAM_IDS.filter((id) => room.teams[id].ownerType === 'human');
    let reason: string | undefined;
    if (room.phase === 'auction') reason = 'This auction is already underway.';
    else if (room.phase === 'finished') reason = 'This auction has already finished.';
    else if (room.humans.size >= MAX_HUMANS) reason = `This room is full (${MAX_HUMANS}/${MAX_HUMANS} managers).`;
    return {
      code: room.code,
      phase: room.phase,
      hostName: host?.name ?? 'Host',
      humanCount: room.humans.size,
      takenTeams,
      settings: { ...room.settings },
      canJoin: !reason,
      ...(reason ? { reason } : {}),
    };
  }

  // ── Lobby lifecycle ──────────────────────────────────────────────────

  private parseSettings(
    patch: unknown,
    base: RoomSettings,
  ): RoomSettings {
    if (patch === undefined) return { ...base };
    if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
      throw new GameError('BAD_REQUEST', 'Those room settings are not valid.');
    }
    const input = patch as Record<string, unknown>;
    const next: RoomSettings = { ...base };

    if (input.bidSeconds !== undefined) {
      if (
        typeof input.bidSeconds !== 'number' ||
        !Number.isFinite(input.bidSeconds) ||
        !this.allowedBidSeconds.includes(input.bidSeconds)
      ) {
        throw new GameError('BAD_REQUEST', 'Choose one of the available bid timers.');
      }
      next.bidSeconds = input.bidSeconds;
    }

    if (input.minIncrementLakh !== undefined) {
      if (
        typeof input.minIncrementLakh !== 'number' ||
        !(INCREMENT_OPTIONS as readonly number[]).includes(input.minIncrementLakh)
      ) {
        throw new GameError('BAD_REQUEST', 'Choose one of the available minimum increments.');
      }
      next.minIncrementLakh = input.minIncrementLakh;
    }

    if (input.cpuFill !== undefined) {
      if (typeof input.cpuFill !== 'boolean') {
        throw new GameError('BAD_REQUEST', 'CPU rivals must be on or off.');
      }
      next.cpuFill = input.cpuFill;
    }

    if (input.overseasCap !== undefined) {
      if (typeof input.overseasCap !== 'boolean') {
        throw new GameError('BAD_REQUEST', 'The overseas cap must be on or off.');
      }
      next.overseasCap = input.overseasCap;
    }

    return next;
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
        code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    // Practically unreachable: fall back to a longer unique code suffix check.
    throw new GameError('INTERNAL', 'Could not open a room right now. Please try again.');
  }

  private createHuman(room: Room, name: string, teamId: TeamId, socketId: string | null): HumanInternal {
    const human: HumanInternal = {
      id: randomUUID(),
      token: randomBytes(24).toString('hex'),
      name,
      teamId,
      socketId,
      connected: socketId !== null,
      joinedAt: Date.now(),
    };
    room.humans.set(human.id, human);
    const team = room.teams[teamId];
    team.ownerType = 'human';
    team.ownerId = human.id;
    return human;
  }

  createRoom(
    input: { name: unknown; teamId: unknown; settings?: unknown },
    socketId: string | null = null,
  ): { room: Room; human: HumanInternal } {
    const name = cleanName(input.name);
    const teamId = requireTeamId(input.teamId);
    const base: RoomSettings = {
      bidSeconds: this.allowedBidSeconds.includes(DEFAULT_SETTINGS.bidSeconds)
        ? DEFAULT_SETTINGS.bidSeconds
        : this.allowedBidSeconds[0],
      minIncrementLakh: DEFAULT_SETTINGS.minIncrementLakh,
      cpuFill: DEFAULT_SETTINGS.cpuFill,
      overseasCap: DEFAULT_SETTINGS.overseasCap,
    };
    const settings = this.parseSettings(input.settings, base);
    const now = Date.now();
    const code = this.generateRoomCode();
    const room: Room = {
      code,
      hostId: '',
      settings,
      phase: 'lobby',
      humans: new Map(),
      teams: freshTeams(),
      order: [],
      lotIndex: -1,
      lotSeq: 0,
      lot: null,
      results: [],
      feed: [],
      feedSeq: 0,
      cpuValuations: new Map(),
      startedAt: null,
      finishedAt: null,
      createdAt: now,
      lastActivityAt: now,
      timers: { lot: null, cpu: null, advance: null, hostTransfer: null },
    };
    const human = this.createHuman(room, name, teamId, socketId);
    room.hostId = human.id;
    this.rooms.set(code, room);
    this.touch(room);
    return { room, human };
  }

  joinRoom(
    input: { code: unknown; name: unknown; teamId: unknown },
    socketId: string | null = null,
  ): { room: Room; human: HumanInternal } {
    const code = normalizeCode(input.code);
    const room = this.rooms.get(code);
    if (!room) {
      throw new GameError('ROOM_NOT_FOUND', 'No room found with that code.');
    }
    if (room.phase !== 'lobby') {
      throw new GameError(
        'ROOM_STARTED',
        room.phase === 'finished'
          ? 'This auction has already finished.'
          : 'This auction is already underway.',
      );
    }
    if (room.humans.size >= MAX_HUMANS) {
      throw new GameError('ROOM_FULL', `This room is full (${MAX_HUMANS}/${MAX_HUMANS} managers).`);
    }
    const name = cleanName(input.name);
    const teamId = requireTeamId(input.teamId);
    const team = room.teams[teamId];
    if (team.ownerType !== 'open') {
      throw new GameError('TEAM_TAKEN', `${TEAM_BY_ID[teamId].name} has already been claimed.`);
    }
    const human = this.createHuman(room, name, teamId, socketId);
    this.touch(room);
    return { room, human };
  }

  resumeSession(
    input: { code: unknown; playerId: unknown; token: unknown },
    socketId: string | null = null,
  ): { room: Room; human: HumanInternal } {
    const code = normalizeCode(input.code);
    const room = this.rooms.get(code);
    if (!room) {
      throw new GameError('ROOM_NOT_FOUND', 'That room has closed or the session expired.');
    }
    const human = typeof input.playerId === 'string' ? room.humans.get(input.playerId) : undefined;
    if (!human || !tokensMatch(human.token, input.token)) {
      throw new GameError('ROOM_NOT_FOUND', 'That room has closed or the session expired.');
    }
    human.socketId = socketId;
    human.connected = socketId !== null;
    if (room.hostId === human.id && room.timers.hostTransfer) {
      clearTimeout(room.timers.hostTransfer);
      room.timers.hostTransfer = null;
    }
    this.touch(room);
    return { room, human };
  }

  setSettings(room: Room, playerId: string, patch: unknown): void {
    const human = room.humans.get(playerId);
    if (!human) throw new GameError('NOT_IN_ROOM', 'You are not in this room.');
    if (room.phase !== 'lobby') {
      throw new GameError('LOBBY_CLOSED', 'Settings are locked once the auction starts.');
    }
    if (room.hostId !== playerId) {
      throw new GameError('NOT_HOST', 'Only the host can change the room settings.');
    }
    room.settings = this.parseSettings(patch, room.settings);
    this.touch(room);
    this.emitState(room);
  }

  pickTeam(room: Room, playerId: string, rawTeamId: unknown): void {
    const human = room.humans.get(playerId);
    if (!human) throw new GameError('NOT_IN_ROOM', 'You are not in this room.');
    if (room.phase !== 'lobby') {
      throw new GameError('LOBBY_CLOSED', 'Teams are locked once the auction starts.');
    }
    const teamId = requireTeamId(rawTeamId);
    if (human.teamId === teamId) return;
    const target = room.teams[teamId];
    if (target.ownerType !== 'open') {
      throw new GameError('TEAM_TAKEN', `${TEAM_BY_ID[teamId].name} has already been claimed.`);
    }
    const previous = room.teams[human.teamId];
    if (previous.ownerId === human.id) {
      room.teams[human.teamId] = freshTeam(human.teamId);
    }
    human.teamId = teamId;
    target.ownerType = 'human';
    target.ownerId = human.id;
    this.touch(room);
    this.emitState(room);
  }

  private pickHost(room: Room, excludeId?: string): HumanInternal | undefined {
    const candidates = [...room.humans.values()]
      .filter((human) => human.id !== excludeId)
      .sort((a, b) => Number(b.connected) - Number(a.connected) || a.joinedAt - b.joinedAt);
    return candidates[0] ?? room.humans.get(excludeId ?? room.hostId);
  }

  private handleHostDeparture(room: Room, humanId: string): void {
    if (room.timers.hostTransfer) {
      clearTimeout(room.timers.hostTransfer);
      room.timers.hostTransfer = null;
    }
    if (room.hostId !== humanId) return;
    const next = this.pickHost(room, humanId);
    if (next) room.hostId = next.id;
  }

  /** Called when a human explicitly leaves. Their team is released or handed to the CPU. */
  leaveRoom(room: Room, playerId: string): void {
    const human = room.humans.get(playerId);
    if (!human) return;

    const wasHost = room.hostId === playerId;
    const wasActive = room.phase !== 'lobby';

    if (!wasActive) {
      const team = room.teams[human.teamId];
      if (team.ownerId === human.id) {
        room.teams[human.teamId] = freshTeam(human.teamId);
      }
      room.humans.delete(playerId);
      if (room.humans.size === 0) {
        this.closeRoom(room, 'closed', 'Everyone left the room.');
        return;
      }
      if (wasHost) this.handleHostDeparture(room, playerId);
      this.touch(room);
      this.emitState(room);
      return;
    }

    // Mid-auction (or at the recap) a departing manager's team stays in the game under CPU control.
    const team = room.teams[human.teamId];
    if (team.ownerId === playerId) {
      team.ownerType = 'cpu';
      team.ownerId = null;
    }
    room.humans.delete(playerId);
    if (room.humans.size === 0) {
      this.closeRoom(room, 'closed', 'Everyone left the room.');
      return;
    }
    if (room.phase === 'auction' && room.lot && !room.lot.result) {
      const player = PLAYER_BY_ID[room.lot.playerId];
      const valuation = this.computeCpuMax(room, team, player);
      if (valuation >= room.lot.basePriceLakh) {
        room.cpuValuations.set(team.id, valuation);
      } else {
        room.cpuValuations.delete(team.id);
      }
      this.scheduleCpuTurn(room, 'respond');
    }
    if (wasHost) this.handleHostDeparture(room, playerId);
    this.touch(room);
    this.emitState(room);
  }

  /** Called when a socket drops. Keeps the seat warm for a reconnect. */
  disconnect(room: Room, playerId: string, socketId: string): void {
    const human = room.humans.get(playerId);
    if (!human || human.socketId !== socketId) return;
    human.socketId = null;
    human.connected = false;
    if (room.hostId === human.id && room.humans.size > 1 && !room.timers.hostTransfer) {
      room.timers.hostTransfer = setTimeout(() => {
        room.timers.hostTransfer = null;
        if (!this.rooms.has(room.code)) return;
        const current = room.humans.get(human.id);
        if (!current || current.connected || room.hostId !== current.id) return;
        const next = this.pickHost(room, current.id);
        if (next && next.id !== current.id) {
          room.hostId = next.id;
          this.emitState(room);
        }
      }, HOST_TRANSFER_DELAY_MS);
      room.timers.hostTransfer.unref?.();
    }
    this.emitState(room);
  }

  // ── Auction lifecycle ────────────────────────────────────────────────

  startAuction(room: Room, playerId: string): void {
    if (room.hostId !== playerId) {
      throw new GameError('NOT_HOST', 'Only the host can start the auction.');
    }
    if (room.phase !== 'lobby') {
      throw new GameError('LOBBY_CLOSED', 'This auction has already started.');
    }
    const connectedCount = [...room.humans.values()].filter((human) => human.connected).length;
    if (connectedCount < MIN_HUMANS) {
      throw new GameError(
        'NOT_ENOUGH_PLAYERS',
        connectedCount === 0
          ? 'At least 2 connected managers are needed to start.'
          : `At least 2 connected managers are needed. Waiting on ${MIN_HUMANS - connectedCount} more.`,
      );
    }
    if (!room.settings.cpuFill) {
      const openTeams = TEAM_IDS.filter((id) => room.teams[id].ownerType !== 'human');
      if (openTeams.length > 0) {
        throw new GameError(
          'OPEN_TEAMS',
          `All ${TEAM_IDS.length} teams need a manager, or turn on CPU rivals to fill the open ones.`,
        );
      }
    }

    for (const id of TEAM_IDS) {
      const team = room.teams[id];
      if (team.ownerType === 'open') {
        team.ownerType = room.settings.cpuFill ? 'cpu' : 'open';
        team.ownerId = null;
      }
      team.purseLakh = STARTING_PURSE_LAKH;
      team.spentLakh = 0;
      team.playerIds = [];
    }

    this.clearAuctionTimers(room);
    room.order = buildAuctionOrder(this.rng);
    room.lotIndex = -1;
    room.lot = null;
    room.lotSeq = 0;
    room.results = [];
    room.feed = [];
    room.feedSeq = 0;
    room.cpuValuations.clear();
    room.phase = 'auction';
    room.startedAt = Date.now();
    room.finishedAt = null;
    this.pushFeed(room, {
      kind: 'info',
      message: `Auction open · ${room.order.length} IPL 2025 players on the block`,
    });
    this.touch(room);
    this.openNextLot(room);
  }

  private openNextLot(room: Room): void {
    this.clearAuctionTimers(room);
    if (room.phase !== 'auction') return;

    const nextIndex = room.lotIndex + 1;
    const allTeamsFull = TEAM_IDS.every(
      (id) => room.teams[id].playerIds.length >= SQUAD_MAX,
    );
    if (nextIndex >= room.order.length || allTeamsFull) {
      this.finishAuction(room);
      return;
    }

    room.lotIndex = nextIndex;
    room.lotSeq += 1;
    const playerId = room.order[nextIndex];
    const player = PLAYER_BY_ID[playerId];
    const now = Date.now();
    const lot: LotInternal = {
      nonce: room.lotSeq,
      playerId,
      index: nextIndex,
      total: room.order.length,
      basePriceLakh: player.basePriceLakh,
      currentBidLakh: null,
      leaderTeamId: null,
      openedAt: now,
      endsAt: now + room.settings.bidSeconds * 1_000,
      result: null,
    };
    room.lot = lot;
    room.cpuValuations.clear();

    for (const id of TEAM_IDS) {
      const team = room.teams[id];
      if (team.ownerType !== 'cpu') continue;
      if (team.playerIds.length >= SQUAD_MAX) continue;
      const max = this.computeCpuMax(room, team, player);
      if (max >= lot.basePriceLakh) {
        room.cpuValuations.set(id, max);
      }
    }

    const nonce = lot.nonce;
    room.timers.lot = setTimeout(() => {
      room.timers.lot = null;
      this.finalizeLot(room, nonce);
    }, lot.endsAt - now);

    this.scheduleCpuTurn(room, 'open');
    this.emitState(room);
  }

  private finishAuction(room: Room): void {
    this.clearAuctionTimers(room);
    this.fillMinimumSquads(room);
    room.phase = 'finished';
    room.finishedAt = Date.now();
    room.lot = null;
    room.cpuValuations.clear();
    this.pushFeed(room, { kind: 'info', message: 'Hammer down · auction complete' });
    this.touch(room);
    this.emitState(room);
  }

  /**
   * IPL rules require every squad to hold at least 18 players. If bidding ends
   * with short squads, fill them from the still-unsold lots at base price.
   * First satisfy each squad's domestic quota (so the overseas cap cannot strand
   * anyone), then top up remaining slots. Bidding reserves guarantee the purse
   * can cover these signings.
   */
  private fillMinimumSquads(room: Room): void {
    const now = Date.now();
    const unsoldIndex = new Map<string, number>();
    room.results.forEach((result, index) => {
      if (result.outcome === 'unsold') unsoldIndex.set(result.playerId, index);
    });
    if (unsoldIndex.size === 0) return;

    const capOn = room.settings.overseasCap;
    const addedByTeam = new Map<TeamId, number>();

    const assign = (team: TeamInternal, player: Player): boolean => {
      const resultIndex = unsoldIndex.get(player.id);
      if (resultIndex === undefined) return false;
      if (team.playerIds.length >= SQUAD_MAX) return false;
      if (team.purseLakh - player.basePriceLakh < minSquadReserveLakh(team.playerIds.length)) {
        return false;
      }
      if (
        capOn &&
        isOverseasPlayer(player) &&
        countOverseasInSquad(team.playerIds) >= OVERSEAS_LIMIT
      ) {
        return false;
      }

      unsoldIndex.delete(player.id);
      const price = player.basePriceLakh;
      team.purseLakh -= price;
      team.spentLakh += price;
      team.playerIds.push(player.id);
      addedByTeam.set(team.id, (addedByTeam.get(team.id) ?? 0) + 1);

      room.results[resultIndex] = {
        playerId: player.id,
        outcome: 'sold',
        teamId: team.id,
        priceLakh: price,
        at: now,
      };
      this.pushFeed(room, {
        kind: 'result',
        outcome: 'sold',
        teamId: team.id,
        playerId: player.id,
        amountLakh: price,
        at: now,
      });
      return true;
    };

    const pickBest = (predicate: (player: Player) => boolean): Player | null => {
      let best: Player | null = null;
      for (const playerId of unsoldIndex.keys()) {
        const player = PLAYER_BY_ID[playerId];
        if (!player || !predicate(player)) continue;
        if (
          !best ||
          player.rating > best.rating ||
          (player.rating === best.rating && player.name.localeCompare(best.name) < 0)
        ) {
          best = player;
        }
      }
      return best;
    };

    // Phase 1: every capped squad needs at least 10 domestic players in an
    // 18-player minimum squad. Reserve that supply before anyone tops up.
    if (capOn) {
      for (const teamId of TEAM_IDS) {
        const team = room.teams[teamId];
        while (team.playerIds.length < SQUAD_MIN) {
          const shortfall =
            SQUAD_MIN - OVERSEAS_LIMIT - countDomesticInSquad(team.playerIds);
          if (shortfall <= 0) break;
          const reserveAfterSigning = minSquadReserveLakh(team.playerIds.length);
          const player = pickBest(
            (candidate) =>
              !isOverseasPlayer(candidate) &&
              team.purseLakh - candidate.basePriceLakh >= reserveAfterSigning,
          );
          if (!player || !assign(team, player)) break;
        }
      }
    }

    // Phase 2: top up each squad to the 18-player minimum with any eligible lot.
    for (const teamId of TEAM_IDS) {
      const team = room.teams[teamId];
      while (team.playerIds.length < SQUAD_MIN) {
        const overseasFull =
          capOn && countOverseasInSquad(team.playerIds) >= OVERSEAS_LIMIT;
        const reserveAfterSigning = minSquadReserveLakh(team.playerIds.length);
        const player = pickBest(
          (candidate) =>
            !(overseasFull && isOverseasPlayer(candidate)) &&
            team.purseLakh - candidate.basePriceLakh >= reserveAfterSigning,
        );
        if (!player || !assign(team, player)) break;
      }
    }

    for (const [teamId, added] of addedByTeam) {
      this.pushFeed(room, {
        kind: 'info',
        message: `${TEAM_BY_ID[teamId].shortName} auto-filled ${added} ${
          added === 1 ? 'player' : 'players'
        } to reach the ${SQUAD_MIN}-player minimum.`,
        at: now,
      });
    }
  }

  restartAuction(room: Room, playerId: string): void {
    if (room.hostId !== playerId) {
      throw new GameError('NOT_HOST', 'Only the host can restart the auction.');
    }
    if (room.phase !== 'finished') {
      throw new GameError('BAD_REQUEST', 'The auction has not finished yet.');
    }
    this.clearAuctionTimers(room);
    room.phase = 'lobby';
    room.order = [];
    room.lotIndex = -1;
    room.lotSeq = 0;
    room.lot = null;
    room.results = [];
    room.feed = [];
    room.feedSeq = 0;
    room.cpuValuations.clear();
    room.startedAt = null;
    room.finishedAt = null;

    for (const id of TEAM_IDS) {
      const team = room.teams[id];
      const owner = team.ownerId ? room.humans.get(team.ownerId) : undefined;
      if (team.ownerType === 'human' && owner) {
        team.purseLakh = STARTING_PURSE_LAKH;
        team.spentLakh = 0;
        team.playerIds = [];
      } else {
        room.teams[id] = freshTeam(id);
      }
    }
    this.touch(room);
    this.emitState(room);
  }

  private nextBidFor(room: Room, lot: LotInternal): number {
    if (lot.currentBidLakh === null) return lot.basePriceLakh;
    return lot.currentBidLakh + room.settings.minIncrementLakh;
  }

  private canTeamPay(
    room: Room,
    teamId: TeamId,
    amountLakh: number,
    playerId: string,
  ): boolean {
    const team = room.teams[teamId];
    if (!team) return false;
    if (team.playerIds.length >= SQUAD_MAX) return false;
    if (team.purseLakh < amountLakh) return false;
    if (team.purseLakh - amountLakh < minSquadReserveLakh(team.playerIds.length)) return false;
    const player = PLAYER_BY_ID[playerId];
    if (!player) return false;
    if (
      room.settings.overseasCap &&
      isOverseasPlayer(player) &&
      countOverseasInSquad(team.playerIds) >= OVERSEAS_LIMIT
    ) {
      return false;
    }
    const teamList = TEAM_IDS.map((id) => room.teams[id]);
    if (
      !minimumSquadSupplyAvailable(
        teamList,
        TEAM_IDS.indexOf(teamId),
        player,
        room.settings.overseasCap,
      )
    ) {
      return false;
    }
    return true;
  }

  private computeCpuMax(room: Room, team: TeamInternal, player: Player): number {
    const increment = room.settings.minIncrementLakh;
    if (team.playerIds.length >= SQUAD_MAX) return 0;
    if (
      room.settings.overseasCap &&
      isOverseasPlayer(player) &&
      countOverseasInSquad(team.playerIds) >= OVERSEAS_LIMIT
    ) {
      return 0;
    }
    // Keep enough back to fill the remaining minimum-squad slots.
    const reserve = minSquadReserveLakh(team.playerIds.length);
    const spendable = team.purseLakh - reserve;
    const base = player.basePriceLakh;
    if (spendable < base) return 0;

    // Valuations sit a handful of increments above base, scaled by rating.
    // That keeps CPU bidding wars short and lively instead of hour-long ladders.
    const strength = Math.max(0, player.rating - 68);
    const factor = 0.55 + this.rng() * 0.7;
    const appetiteSteps = strength * (0.35 + base / 900) * factor * 2;
    const steps = Math.max(1, Math.round(appetiteSteps));
    const raw = base + steps * increment;
    const capped = Math.min(raw, spendable);
    const affordableSteps = Math.floor((capped - base) / increment);
    return base + Math.max(0, affordableSteps) * increment;
  }

  private pushFeed(
    room: Room,
    entry:
      | { kind: 'bid'; teamId: TeamId; playerId: string; amountLakh: number; at?: number }
      | {
          kind: 'result';
          outcome: 'sold' | 'unsold';
          teamId: TeamId | null;
          playerId: string;
          amountLakh: number | null;
          at?: number;
        }
      | { kind: 'info'; message: string; at?: number },
  ): void {
    room.feedSeq += 1;
    const full: FeedEntry = {
      ...entry,
      id: `e${room.feedSeq}`,
      at: entry.at ?? Date.now(),
    };
    room.feed.push(full);
    if (room.feed.length > MAX_FEED) {
      room.feed.splice(0, room.feed.length - MAX_FEED);
    }
  }

  private eligibleCpuBids(room: Room): Array<{ teamId: TeamId; valuation: number; nextBid: number }> {
    const lot = room.lot;
    if (!lot || lot.result) return [];
    const nextBid = this.nextBidFor(room, lot);
    const eligible: Array<{ teamId: TeamId; valuation: number; nextBid: number }> = [];
    for (const [teamId, max] of room.cpuValuations) {
      if (teamId === lot.leaderTeamId) continue;
      const team = room.teams[teamId];
      if (!team || team.ownerType !== 'cpu') continue;
      if (max < nextBid) continue;
      if (!this.canTeamPay(room, teamId, nextBid, lot.playerId)) continue;
      eligible.push({ teamId, valuation: max, nextBid });
    }
    return eligible;
  }

  private chooseCpuBidder(
    room: Room,
  ): { teamId: TeamId; valuation: number; nextBid: number } | null {
    const eligible = this.eligibleCpuBids(room);
    if (eligible.length === 0) return null;
    const increment = room.settings.minIncrementLakh;
    const weights = eligible.map((candidate) => ({
      candidate,
      weight: Math.pow(candidate.valuation - candidate.nextBid + increment, 1.35),
    }));
    const total = weights.reduce((sum, item) => sum + item.weight, 0);
    let roll = this.rng() * total;
    for (const item of weights) {
      roll -= item.weight;
      if (roll <= 0) return item.candidate;
    }
    return eligible[eligible.length - 1];
  }

  private scheduleCpuTurn(room: Room, mode: 'open' | 'respond'): void {
    if (room.timers.cpu) {
      clearTimeout(room.timers.cpu);
      room.timers.cpu = null;
    }
    const lot = room.lot;
    if (room.phase !== 'auction' || !lot || lot.result) return;
    if (this.eligibleCpuBids(room).length === 0) return;
    const remaining = lot.endsAt - Date.now();
    const safety = Math.min(this.cpuSafetyMs, room.settings.bidSeconds * 250);
    if (remaining <= safety + 15) return;
    const [min, max] = mode === 'open' ? this.cpuOpenDelayMs : this.cpuRespondDelayMs;
    const wanted = min + this.rng() * Math.max(0, max - min);
    const delay = Math.max(5, Math.min(wanted, remaining - safety));
    const nonce = lot.nonce;
    room.timers.cpu = setTimeout(() => {
      room.timers.cpu = null;
      this.performCpuBid(room, nonce);
    }, delay);
  }

  private performCpuBid(room: Room, nonce: number): void {
    if (!this.rooms.has(room.code)) return;
    const lot = room.lot;
    if (room.phase !== 'auction' || !lot || lot.nonce !== nonce || lot.result) return;
    if (Date.now() >= lot.endsAt) return;
    const pick = this.chooseCpuBidder(room);
    if (!pick) return;
    this.applyBid(room, pick.teamId, pick.nextBid);
  }

  placeBid(room: Room, playerId: string): void {
    const human = room.humans.get(playerId);
    if (!human) throw new GameError('NOT_IN_ROOM', 'You are not in this room.');
    const lot = room.lot;
    if (room.phase !== 'auction' || !lot) {
      throw new GameError('LOT_CLOSED', 'There is no live lot right now.');
    }
    if (lot.result) {
      throw new GameError('LOT_CLOSED', 'The hammer has already fallen on this lot.');
    }
    if (Date.now() >= lot.endsAt) {
      throw new GameError('LOT_CLOSED', 'Time is up on this lot.');
    }
    const team = room.teams[human.teamId];
    if (!team || team.ownerId !== human.id) {
      throw new GameError('BAD_REQUEST', 'You do not own a team in this room.');
    }
    if (lot.leaderTeamId === team.id) {
      throw new GameError('ALREADY_LEADING', "You're already the top bidder on this lot.");
    }
    const nextBid = this.nextBidFor(room, lot);
    const player = PLAYER_BY_ID[lot.playerId];
    if (team.playerIds.length >= SQUAD_MAX) {
      throw new GameError('SQUAD_FULL', `Your squad is full (${SQUAD_MAX}/${SQUAD_MAX}).`);
    }
    if (
      player &&
      room.settings.overseasCap &&
      isOverseasPlayer(player) &&
      countOverseasInSquad(team.playerIds) >= OVERSEAS_LIMIT
    ) {
      throw new GameError(
        'OVERSEAS_FULL',
        `Overseas quota full — your squad already has ${OVERSEAS_LIMIT} overseas players.`,
      );
    }
    if (
      player &&
      !minimumSquadSupplyAvailable(
        TEAM_IDS.map((id) => room.teams[id]),
        TEAM_IDS.indexOf(team.id),
        player,
        room.settings.overseasCap,
      )
    ) {
      throw new GameError(
        'NOT_ENOUGH_SLOTS',
        `Leave enough players for every squad to reach the ${SQUAD_MIN}-player minimum.`,
      );
    }
    if (team.purseLakh < nextBid) {
      throw new GameError(
        'NOT_ENOUGH_PURSE',
        `Not enough purse — you have ${formatMoney(team.purseLakh)} left.`,
      );
    }
    const reserve = minSquadReserveLakh(team.playerIds.length);
    if (team.purseLakh - nextBid < reserve) {
      throw new GameError(
        'NOT_ENOUGH_PURSE',
        `Not enough purse — keep ${formatMoney(reserve)} back to reach the ${SQUAD_MIN}-player minimum.`,
      );
    }
    this.applyBid(room, team.id, nextBid);
  }

  private applyBid(room: Room, teamId: TeamId, amountLakh: number): void {
    const lot = room.lot;
    if (!lot || lot.result) return;
    const now = Date.now();
    lot.currentBidLakh = amountLakh;
    lot.leaderTeamId = teamId;
    lot.endsAt = now + room.settings.bidSeconds * 1_000;

    this.pushFeed(room, {
      kind: 'bid',
      teamId,
      playerId: lot.playerId,
      amountLakh,
      at: now,
    });

    if (room.timers.lot) clearTimeout(room.timers.lot);
    const nonce = lot.nonce;
    room.timers.lot = setTimeout(() => {
      room.timers.lot = null;
      this.finalizeLot(room, nonce);
    }, lot.endsAt - now);

    this.scheduleCpuTurn(room, 'respond');
    this.touch(room);
    this.emitState(room);
  }

  private finalizeLot(room: Room, nonce: number): void {
    if (!this.rooms.has(room.code)) return;
    const lot = room.lot;
    if (room.phase !== 'auction' || !lot || lot.nonce !== nonce || lot.result) return;
    const now = Date.now();
    if (now < lot.endsAt) {
      room.timers.lot = setTimeout(() => {
        room.timers.lot = null;
        this.finalizeLot(room, nonce);
      }, lot.endsAt - now);
      return;
    }
    if (room.timers.cpu) {
      clearTimeout(room.timers.cpu);
      room.timers.cpu = null;
    }
    if (room.timers.lot) {
      clearTimeout(room.timers.lot);
      room.timers.lot = null;
    }

    let result: LotResult;
    if (lot.currentBidLakh !== null && lot.leaderTeamId !== null) {
      const winner = room.teams[lot.leaderTeamId];
      const price = lot.currentBidLakh;
      winner.purseLakh -= price;
      winner.spentLakh += price;
      winner.playerIds.push(lot.playerId);
      result = {
        playerId: lot.playerId,
        outcome: 'sold',
        teamId: winner.id,
        priceLakh: price,
        at: now,
      };
      this.pushFeed(room, {
        kind: 'result',
        outcome: 'sold',
        teamId: winner.id,
        playerId: lot.playerId,
        amountLakh: price,
        at: now,
      });
    } else {
      result = {
        playerId: lot.playerId,
        outcome: 'unsold',
        teamId: null,
        priceLakh: null,
        at: now,
      };
      this.pushFeed(room, {
        kind: 'result',
        outcome: 'unsold',
        teamId: null,
        playerId: lot.playerId,
        amountLakh: null,
        at: now,
      });
    }

    lot.result = result;
    room.results.push(result);
    room.cpuValuations.clear();

    room.timers.advance = setTimeout(() => {
      room.timers.advance = null;
      this.advanceLot(room, nonce);
    }, this.resultDelayMs);

    this.touch(room);
    this.emitState(room);
  }

  private advanceLot(room: Room, nonce: number): void {
    if (!this.rooms.has(room.code)) return;
    const lot = room.lot;
    if (room.phase !== 'auction' || !lot || lot.nonce !== nonce || !lot.result) return;
    const allTeamsFull = TEAM_IDS.every((id) => room.teams[id].playerIds.length >= SQUAD_MAX);
    if (room.lotIndex + 1 >= room.order.length || allTeamsFull) {
      this.finishAuction(room);
      return;
    }
    this.openNextLot(room);
  }

  private clearAuctionTimers(room: Room): void {
    if (room.timers.lot) clearTimeout(room.timers.lot);
    if (room.timers.cpu) clearTimeout(room.timers.cpu);
    if (room.timers.advance) clearTimeout(room.timers.advance);
    room.timers.lot = null;
    room.timers.cpu = null;
    room.timers.advance = null;
  }

  private clearAllTimers(room: Room): void {
    this.clearAuctionTimers(room);
    if (room.timers.hostTransfer) clearTimeout(room.timers.hostTransfer);
    room.timers.hostTransfer = null;
  }

  private closeRoom(
    room: Room,
    reason: 'expired' | 'closed',
    message: string,
  ): void {
    if (!this.rooms.has(room.code)) return;
    this.clearAllTimers(room);
    this.rooms.delete(room.code);
    this.callbacks.onClosed(room, { reason, message });
  }

  // ── Housekeeping ──────────────────────────────────────────────────────

  sweep(now = Date.now()): void {
    for (const room of [...this.rooms.values()]) {
      const anyConnected = [...room.humans.values()].some((human) => human.connected);
      const idle = now - room.lastActivityAt;
      const idleTtl = anyConnected
        ? this.hardTtlMs
        : room.phase === 'lobby'
          ? this.lobbyIdleTtlMs
          : this.activeIdleTtlMs;
      if (idle > idleTtl) {
        this.closeRoom(room, 'expired', 'This room expired after a period of inactivity.');
      }
    }
  }

  dispose(): void {
    clearInterval(this.sweepTimer);
    for (const room of this.rooms.values()) {
      this.clearAllTimers(room);
    }
    this.rooms.clear();
  }
}

