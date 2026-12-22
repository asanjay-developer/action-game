import { io, type Socket } from 'socket.io-client';
import type {
  AckResponder,
  AckResult,
  ClientToServerEvents,
  ErrorCode,
  PlayerSession,
  RoomPreview,
  RoomSettings,
  ServerToClientEvents,
  StatePayload,
  TeamId,
} from '../../shared/types';

type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export const socket: GameSocket = io({
  autoConnect: true,
  transports: ['websocket', 'polling'],
  reconnection: true,
  reconnectionDelay: 500,
  reconnectionDelayMax: 3_000,
});

function offlineFailure(message = "Can't reach the server. Reconnecting…"): {
  ok: false;
  code: ErrorCode;
  message: string;
} {
  return { ok: false, code: 'INTERNAL', message };
}

function request<T extends object = object>(
  invoke: (done: AckResponder<T>) => void,
  timeoutMs = 8_000,
): Promise<AckResult<T>> {
  if (!socket.connected) {
    return Promise.resolve(offlineFailure() as AckResult<T>);
  }
  return new Promise<AckResult<T>>((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(offlineFailure('The server took too long to answer. Please try again.') as AckResult<T>);
    }, timeoutMs);
    try {
      invoke((result) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(result);
      });
    } catch {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(offlineFailure() as AckResult<T>);
      }
    }
  });
}

export const api = {
  inspect(code: string) {
    return request<{ preview: RoomPreview }>((done) => socket.emit('room:inspect', { code }, done));
  },
  create(payload: { name: string; teamId: TeamId; settings: Partial<RoomSettings> }) {
    return request<{ session: PlayerSession; state: StatePayload }>((done) =>
      socket.emit('room:create', payload, done),
    );
  },
  join(payload: { code: string; name: string; teamId: TeamId }) {
    return request<{ session: PlayerSession; state: StatePayload }>((done) =>
      socket.emit('room:join', payload, done),
    );
  },
  resume(session: PlayerSession) {
    return request<{ session: PlayerSession; state: StatePayload }>((done) =>
      socket.emit('room:resume', session, done),
    );
  },
  leave() {
    return request((done) => socket.emit('room:leave', {}, done));
  },
  updateSettings(patch: Partial<RoomSettings>) {
    return request((done) => socket.emit('room:settings', patch, done));
  },
  pickTeam(teamId: TeamId) {
    return request((done) => socket.emit('room:pickTeam', { teamId }, done));
  },
  start() {
    return request((done) => socket.emit('auction:start', {}, done));
  },
  bid() {
    return request((done) => socket.emit('auction:bid', {}, done));
  },
  restart() {
    return request((done) => socket.emit('auction:restart', {}, done));
  },
};
