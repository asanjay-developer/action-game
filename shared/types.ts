export type TeamId = 'csk' | 'dc' | 'gt' | 'kkr' | 'lsg' | 'mi' | 'pbks' | 'rr' | 'rcb' | 'srh';

export type Role = 'Batter' | 'Wicketkeeper' | 'All-rounder' | 'Fast bowler' | 'Spinner';

export type LotGroup = 'Marquee' | 'Batter' | 'Wicketkeeper' | 'All-rounder' | 'Fast bowler' | 'Spinner';

export interface Player {
  id: string;
  name: string;
  country: string;
  countryName: string;
  role: Role;
  group: LotGroup;
  basePriceLakh: number;
  rating: number;
}

export interface TeamDef {
  id: TeamId;
  name: string;
  shortName: string;
  city: string;
  primary: string;
  secondary: string;
  ink: string;
}

export interface RoomSettings {
  bidSeconds: number;
  minIncrementLakh: number;
  cpuFill: boolean;
  /** When on, a squad can hold at most OVERSEAS_LIMIT (8) overseas players. */
  overseasCap: boolean;
}

export interface HumanView {
  id: string;
  name: string;
  teamId: TeamId;
  connected: boolean;
}

export type TeamOwnerType = 'human' | 'cpu' | 'open';

export interface TeamView {
  id: TeamId;
  ownerType: TeamOwnerType;
  ownerId: string | null;
  ownerName: string | null;
  ownerConnected: boolean;
  purseLakh: number;
  spentLakh: number;
  playerIds: string[];
  overseasCount: number;
}

export type LotOutcome = 'sold' | 'unsold';

export interface LotResult {
  playerId: string;
  outcome: LotOutcome;
  teamId: TeamId | null;
  priceLakh: number | null;
  at: number;
}

export interface LotView {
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

export type FeedEntry =
  | { id: string; kind: 'bid'; at: number; teamId: TeamId; playerId: string; amountLakh: number }
  | {
      id: string;
      kind: 'result';
      at: number;
      outcome: LotOutcome;
      teamId: TeamId | null;
      playerId: string;
      amountLakh: number | null;
    }
  | { id: string; kind: 'info'; at: number; message: string };

export type RoomPhase = 'lobby' | 'auction' | 'finished';

export interface RoomState {
  code: string;
  phase: RoomPhase;
  hostId: string;
  settings: RoomSettings;
  humans: HumanView[];
  teams: TeamView[];
  lot: LotView | null;
  results: LotResult[];
  feed: FeedEntry[];
  startedAt: number | null;
  finishedAt: number | null;
}

export interface StatePayload extends RoomState {
  serverNow: number;
}

export interface RoomPreview {
  code: string;
  phase: RoomPhase;
  hostName: string;
  humanCount: number;
  takenTeams: TeamId[];
  settings: RoomSettings;
  canJoin: boolean;
  reason?: string;
}

export interface PlayerSession {
  code: string;
  playerId: string;
  token: string;
}

export type ErrorCode =
  | 'BAD_REQUEST'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_STARTED'
  | 'TEAM_TAKEN'
  | 'INVALID_TEAM'
  | 'NOT_IN_ROOM'
  | 'NOT_HOST'
  | 'LOBBY_CLOSED'
  | 'NOT_ENOUGH_PLAYERS'
  | 'OPEN_TEAMS'
  | 'LOT_CLOSED'
  | 'ALREADY_LEADING'
  | 'NOT_ENOUGH_PURSE'
  | 'SQUAD_FULL'
  | 'OVERSEAS_FULL'
  | 'NOT_ENOUGH_SLOTS' // taking the player would starve another squad's minimum
  | 'INTERNAL';

export type AckFailure = { ok: false; code: ErrorCode; message: string };
export type AckSuccess<T extends object = object> = { ok: true } & T;
export type AckResult<T extends object = object> = AckSuccess<T> | AckFailure;
export type AckResponder<T extends object = object> = (result: AckResult<T>) => void;

export interface ClientToServerEvents {
  'room:inspect': (payload: { code: string }, ack: AckResponder<{ preview: RoomPreview }>) => void;
  'room:create': (
    payload: { name: string; teamId: TeamId; settings: Partial<RoomSettings> },
    ack: AckResponder<{ session: PlayerSession; state: StatePayload }>,
  ) => void;
  'room:join': (
    payload: { code: string; name: string; teamId: TeamId },
    ack: AckResponder<{ session: PlayerSession; state: StatePayload }>,
  ) => void;
  'room:resume': (
    payload: PlayerSession,
    ack: AckResponder<{ session: PlayerSession; state: StatePayload }>,
  ) => void;
  'room:leave': (payload: Record<string, never>, ack: AckResponder) => void;
  'room:settings': (payload: Partial<RoomSettings>, ack: AckResponder) => void;
  'room:pickTeam': (payload: { teamId: TeamId }, ack: AckResponder) => void;
  'auction:start': (payload: Record<string, never>, ack: AckResponder) => void;
  'auction:bid': (payload: Record<string, never>, ack: AckResponder) => void;
  'auction:restart': (payload: Record<string, never>, ack: AckResponder) => void;
}

export interface ServerToClientEvents {
  state: (payload: StatePayload) => void;
  'room:closed': (payload: { reason: 'expired' | 'closed'; message: string }) => void;
}
