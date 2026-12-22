import { createServer, type Server as HttpServer } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import express, { type Express } from 'express';
import { Server } from 'socket.io';
import {
  OVERSEAS_LIMIT,
  SQUAD_MAX,
  SQUAD_MIN,
  STARTING_PURSE_LAKH,
  TIMER_OPTIONS,
} from '../shared/constants';
import { PLAYERS } from '../shared/players';
import { TEAMS } from '../shared/teams';
import type {
  AckFailure,
  AckResponder,
  AckResult,
  ClientToServerEvents,
  PlayerSession,
  ServerToClientEvents,
} from '../shared/types';
import { AuctionEngine, GameError, type EngineOptions, type HumanInternal, type Room } from './engine';

interface SocketData {
  roomCode?: string;
  playerId?: string;
}

interface InterServerEvents {}

export interface CreateServerOptions extends EngineOptions {
  serveClient?: boolean;
  clientDir?: string;
  corsOrigin?: string | string[];
}

export interface AppServer {
  app: Express;
  httpServer: HttpServer;
  io: Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;
  game: AuctionEngine;
  close: () => Promise<void>;
}

function toFailure(error: unknown): AckFailure {
  if (error instanceof GameError) {
    return { ok: false, code: error.code, message: error.message };
  }
  console.error('[auction] unexpected error:', error);
  return { ok: false, code: 'INTERNAL', message: 'Something went wrong. Please try again.' };
}

function compactCode(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function resolveClientDir(explicit?: string): string | null {
  const candidates = [explicit, path.resolve(process.cwd(), 'dist/client')].filter(
    (value): value is string => Boolean(value),
  );
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'index.html'))) return candidate;
  }
  return null;
}

export function createAppServer(options: CreateServerOptions = {}): AppServer {
  const app = express();
  app.disable('x-powered-by');
  app.use(compression());

  const httpServer = createServer(app);
  const corsOrigin =
    options.corsOrigin ??
    (process.env.CLIENT_ORIGIN
      ? process.env.CLIENT_ORIGIN.split(',').map((origin) => origin.trim())
      : undefined);

  const io = new Server<
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    SocketData
  >(httpServer, {
    serveClient: false,
    ...(corsOrigin ? { cors: { origin: corsOrigin, methods: ['GET', 'POST'] } } : {}),
  });

  let game!: AuctionEngine;
  game = new AuctionEngine(
    {
      onState: (room) => {
        io.to(room.code).emit('state', game.toState(room));
      },
      onClosed: (room, payload) => {
        io.to(room.code).emit('room:closed', payload);
        io.in(room.code).socketsLeave(room.code);
      },
    },
    options,
  );

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      rooms: game.roomCount,
      teams: TEAMS.length,
      players: PLAYERS.length,
      squadMin: SQUAD_MIN,
      squadMax: SQUAD_MAX,
      overseasLimit: OVERSEAS_LIMIT,
      startingPurseLakh: STARTING_PURSE_LAKH,
      timerOptions: TIMER_OPTIONS,
    });
  });

  const clientDir = options.serveClient === false ? null : resolveClientDir(options.clientDir);
  if (clientDir) {
    app.use(express.static(clientDir, { index: false, maxAge: '1h' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDir, 'index.html'));
    });
  }

  const safeAck = <T extends object>(
    ack: AckResponder<T>,
    result: () => AckResult<T>,
  ): void => {
    if (typeof ack !== 'function') return;
    try {
      ack(result());
    } catch (error) {
      ack(toFailure(error));
    }
  };

  io.on('connection', (socket) => {
    const leaveCurrentRoom = async (): Promise<void> => {
      const { roomCode, playerId } = socket.data;
      if (!roomCode || !playerId) return;
      socket.data = {};
      await socket.leave(roomCode);
      const room = game.getRoom(roomCode);
      if (room) game.leaveRoom(room, playerId);
    };

    const bindSocket = async (room: Room, human: HumanInternal): Promise<void> => {
      await socket.join(room.code);
      socket.data.roomCode = room.code;
      socket.data.playerId = human.id;
    };

    const requireContext = (): { room: Room; playerId: string } => {
      const { roomCode, playerId } = socket.data;
      const room = roomCode ? game.getRoom(roomCode) : undefined;
      if (!room || !playerId || !room.humans.has(playerId)) {
        throw new GameError('NOT_IN_ROOM', 'You are not in a room.');
      }
      return { room, playerId };
    };

    const sendSession = (
      room: Room,
      human: HumanInternal,
    ): { session: PlayerSession; state: ReturnType<AuctionEngine['toState']> } => {
      game.emitState(room);
      return { session: game.toSession(room, human), state: game.toState(room) };
    };

    socket.on('room:inspect', (payload, ack) => {
      safeAck(ack, () => ({ ok: true, preview: game.inspectRoom(payload?.code) }));
    });

    socket.on('room:create', async (payload, ack) => {
      try {
        await leaveCurrentRoom();
        const { room, human } = game.createRoom(
          { name: payload?.name, teamId: payload?.teamId, settings: payload?.settings },
          socket.id,
        );
        await bindSocket(room, human);
        if (typeof ack === 'function') ack({ ok: true, ...sendSession(room, human) });
      } catch (error) {
        if (typeof ack === 'function') ack(toFailure(error));
      }
    });

    socket.on('room:join', async (payload, ack) => {
      try {
        await leaveCurrentRoom();
        const { room, human } = game.joinRoom(
          { code: payload?.code, name: payload?.name, teamId: payload?.teamId },
          socket.id,
        );
        await bindSocket(room, human);
        if (typeof ack === 'function') ack({ ok: true, ...sendSession(room, human) });
      } catch (error) {
        if (typeof ack === 'function') ack(toFailure(error));
      }
    });

    socket.on('room:resume', async (payload, ack) => {
      try {
        const wantedCode = compactCode(payload?.code);
        const sameContext =
          socket.data.roomCode === wantedCode && socket.data.playerId === payload?.playerId;
        if (socket.data.roomCode && !sameContext) {
          await leaveCurrentRoom();
        }
        const { room, human } = game.resumeSession(
          { code: payload?.code, playerId: payload?.playerId, token: payload?.token },
          socket.id,
        );
        await bindSocket(room, human);
        if (typeof ack === 'function') ack({ ok: true, ...sendSession(room, human) });
      } catch (error) {
        if (typeof ack === 'function') ack(toFailure(error));
      }
    });

    socket.on('room:leave', async (_payload, ack) => {
      try {
        await leaveCurrentRoom();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (error) {
        if (typeof ack === 'function') ack(toFailure(error));
      }
    });

    socket.on('room:settings', (payload, ack) => {
      safeAck(ack, () => {
        const { room, playerId } = requireContext();
        game.setSettings(room, playerId, payload);
        return { ok: true };
      });
    });

    socket.on('room:pickTeam', (payload, ack) => {
      safeAck(ack, () => {
        const { room, playerId } = requireContext();
        game.pickTeam(room, playerId, payload?.teamId);
        return { ok: true };
      });
    });

    socket.on('auction:start', (_payload, ack) => {
      safeAck(ack, () => {
        const { room, playerId } = requireContext();
        game.startAuction(room, playerId);
        return { ok: true };
      });
    });

    socket.on('auction:bid', (_payload, ack) => {
      safeAck(ack, () => {
        const { room, playerId } = requireContext();
        game.placeBid(room, playerId);
        return { ok: true };
      });
    });

    socket.on('auction:restart', (_payload, ack) => {
      safeAck(ack, () => {
        const { room, playerId } = requireContext();
        game.restartAuction(room, playerId);
        return { ok: true };
      });
    });

    socket.on('disconnect', () => {
      const { roomCode, playerId } = socket.data;
      if (!roomCode || !playerId) return;
      const room = game.getRoom(roomCode);
      if (room) game.disconnect(room, playerId, socket.id);
    });
  });

  const close = async (): Promise<void> => {
    game.dispose();
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        resolve();
      };
      io.close(() => finish());
      if (!httpServer.listening) finish();
    });
    if (httpServer.listening) {
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    }
  };

  return { app, httpServer, io, game, close };
}
