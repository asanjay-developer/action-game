import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import { io as ioClient, type Socket } from 'socket.io-client';
import { STARTING_PURSE_LAKH } from '../shared/constants';
import { PLAYER_BY_ID, PLAYERS } from '../shared/players';
import { TEAM_IDS } from '../shared/teams';
import type { StatePayload } from '../shared/types';
import { createAppServer, type AppServer } from '../server/app';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(probe: () => T | null | undefined | false, timeoutMs = 3_000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = probe();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error('Timed out waiting for condition');
    await sleep(10);
  }
}

/** Loose client wrapper so tests stay readable without exhaustive generic plumbing. */
interface TestClient {
  socket: Socket;
  states: StatePayload[];
  latest: () => StatePayload | null;
  emit: (event: string, payload?: unknown) => Promise<Record<string, unknown>>;
}

function connectClient(url: string): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(url, { transports: ['websocket'], forceNew: true, reconnection: false });
    const states: StatePayload[] = [];
    socket.on('state', (payload: StatePayload) => {
      states.push(payload);
    });
    socket.once('connect', () => {
      const emit = (event: string, payload: unknown = {}): Promise<Record<string, unknown>> =>
        new Promise((resolveAck, rejectAck) => {
          const timer = setTimeout(() => rejectAck(new Error(`ack timeout for ${event}`)), 3_000);
          socket.emit(event, payload, (response: Record<string, unknown>) => {
            clearTimeout(timer);
            resolveAck(response);
          });
        });
      resolve({
        socket,
        states,
        latest: () => (states.length ? states[states.length - 1] : null),
        emit,
      });
    });
    socket.once('connect_error', reject);
  });
}

describe('socket server integration', () => {
  let server: AppServer;
  let url = '';
  const clients: TestClient[] = [];

  before(async () => {
    server = createAppServer({
      serveClient: false,
      resultDelayMs: 30,
      allowedBidSeconds: [0.35, 10],
      cpuOpenDelayMs: [5_000, 6_000],
      cpuRespondDelayMs: [5_000, 6_000],
    });
    await new Promise<void>((resolve) => server.httpServer.listen(0, '127.0.0.1', resolve));
    const address = server.httpServer.address() as AddressInfo;
    url = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    for (const client of clients) client.socket.disconnect();
    await server.close();
  });

  async function newClient(): Promise<TestClient> {
    const client = await connectClient(url);
    clients.push(client);
    return client;
  }

  it('runs a full lobby → auction → bid → sale → result → next lot flow over Socket.IO', async () => {
    const base = url.replace('http', 'ws');
    assert.ok(base.startsWith('ws'));
    assert.equal(server.game.roomCount, 0);

    const host = await newClient();

    // Create a room: bid timer 0.35s, increment ₹25 L, CPU off so all 10 seats must be human.
    const created = await host.emit('room:create', {
      name: 'Arjun',
      teamId: 'rcb',
      settings: { bidSeconds: 0.35, minIncrementLakh: 25, cpuFill: false },
    });
    assert.equal(created.ok, true);
    const session = created.session as { code: string; playerId: string; token: string };
    const code = session.code;
    assert.match(code, /^[A-Z0-9]{5}$/);
    assert.equal((created.state as StatePayload).phase, 'lobby');

    // A stranger can inspect the room before joining.
    const guest = await newClient();
    const inspected = await guest.emit('room:inspect', { code: code.toLowerCase() });
    assert.equal(inspected.ok, true);
    const preview = inspected.preview as { canJoin: boolean; takenTeams: string[]; hostName: string; humanCount: number };
    assert.equal(preview.canJoin, true);
    assert.equal(preview.hostName, 'Arjun');
    assert.deepEqual(preview.takenTeams, ['rcb']);
    assert.equal(preview.humanCount, 1);

    // Starting alone must fail.
    const tooEarly = await host.emit('auction:start');
    assert.equal(tooEarly.ok, false);
    assert.equal(tooEarly.code, 'NOT_ENOUGH_PLAYERS');

    // Fill all ten franchises with humans (host owns RCB, guest takes SRH).
    const teammates: TestClient[] = [host];
    const remainingTeams = TEAM_IDS.filter((id) => id !== 'rcb' && id !== 'srh');
    const joinOrder = ['srh', ...remainingTeams];
    for (let index = 0; index < joinOrder.length; index += 1) {
      const client = index === 0 ? guest : await newClient();
      const joined = await client.emit('room:join', {
        code,
        name: `Manager ${index + 1}`,
        teamId: joinOrder[index],
      });
      assert.equal(joined.ok, true, `join failed: ${JSON.stringify(joined)}`);
      teammates.push(client);
    }

    // An eleventh manager is rejected because the room is full.
    const extra = await newClient();
    const full = await extra.emit('room:join', { code, name: 'Ninth', teamId: 'rcb' });
    assert.equal(full.ok, false);

    // Non-host cannot edit settings or start.
    const badSettings = await teammates[1].emit('room:settings', { bidSeconds: 10 });
    assert.equal(badSettings.ok, false);
    assert.equal(badSettings.code, 'NOT_HOST');
    const badStart = await teammates[1].emit('auction:start');
    assert.equal(badStart.code, 'NOT_HOST');

    // Host changes a setting and starts.
    const settingsAck = await host.emit('room:settings', { minIncrementLakh: 25 });
    assert.equal(settingsAck.ok, true);
    const started = await host.emit('auction:start');
    assert.equal(started.ok, true, JSON.stringify(started));

    const opening = await waitFor(() => {
      const state = teammates[1].latest();
      return state && state.phase === 'auction' && state.lot && state.lot.result === null ? state : null;
    });
    const openingLot = opening.lot!;
    const player = PLAYER_BY_ID[openingLot.playerId];
    assert.equal(openingLot.index, 0);
    assert.equal(openingLot.total, PLAYERS.length);
    assert.equal(openingLot.currentBidLakh, null);
    assert.equal(openingLot.basePriceLakh, player.basePriceLakh);
    assert.ok(opening.serverNow > 0);

    // Host bids at base, second manager raises, host raises again.
    const bidA = await host.emit('auction:bid');
    assert.equal(bidA.ok, true);
    const afterA = await waitFor(() => {
      const state = host.latest();
      return state?.lot?.leaderTeamId === 'rcb' ? state : null;
    });
    assert.equal(afterA.lot!.currentBidLakh, player.basePriceLakh);

    const duplicate = await host.emit('auction:bid');
    assert.equal(duplicate.ok, false);
    assert.equal(duplicate.code, 'ALREADY_LEADING');

    const bidB = await teammates[1].emit('auction:bid');
    assert.equal(bidB.ok, true, JSON.stringify(bidB));
    const afterB = await waitFor(() => {
      const state = host.latest();
      return state?.lot?.leaderTeamId === 'srh' ? state : null;
    });
    assert.equal(afterB.lot!.currentBidLakh, player.basePriceLakh + 25);
    assert.ok(afterB.lot!.endsAt >= openingLot.endsAt, 'timer should reset on bids');

    const bidA2 = await host.emit('auction:bid');
    assert.equal(bidA2.ok, true, JSON.stringify(bidA2));
    const afterA2 = await waitFor(() => {
      const state = host.latest();
      return state?.lot?.leaderTeamId === 'rcb' &&
        state.lot.currentBidLakh === player.basePriceLakh + 50
        ? state
        : null;
    });
    assert.equal(afterA2.lot!.currentBidLakh, player.basePriceLakh + 50);
    const rcbFeed = afterA2.feed.filter((entry) => entry.kind === 'bid' && entry.teamId === 'rcb');
    assert.equal(rcbFeed.length, 2);

    // Wait for the hammer: sold to RCB at the final bid and visible on screen.
    const sold = await waitFor(() => {
      const state = host.latest();
      return state?.lot?.result ? state : null;
    }, 2_500);
    assert.equal(sold.lot!.result!.outcome, 'sold');
    assert.equal(sold.lot!.result!.teamId, 'rcb');
    assert.equal(sold.lot!.result!.priceLakh, player.basePriceLakh + 50);
    const rcb = sold.teams.find((team) => team.id === 'rcb')!;
    assert.equal(rcb.purseLakh, STARTING_PURSE_LAKH - (player.basePriceLakh + 50));
    assert.equal(rcb.spentLakh, player.basePriceLakh + 50);
    assert.deepEqual(rcb.playerIds, [openingLot.playerId]);

    // Bid after the hammer is rejected.
    const lateBid = await teammates[1].emit('auction:bid');
    assert.equal(lateBid.ok, false);
    assert.equal(lateBid.code, 'LOT_CLOSED');

    // The next lot opens automatically after the result delay.
    const secondLot = await waitFor(() => {
      const state = host.latest();
      return state?.lot && state.lot.index === 1 ? state : null;
    }, 2_500);
    assert.equal(secondLot.lot!.index, 1);
    assert.equal(secondLot.lot!.total, PLAYERS.length);
  });

  it('supports disconnect, resume with the stored token, and explicit leave', async () => {
    const host = await newClient();
    const created = await host.emit('room:create', {
      name: 'Meera',
      teamId: 'mi',
      settings: { bidSeconds: 0.35, cpuFill: true },
    });
    assert.equal(created.ok, true);
    const session = created.session as { code: string; playerId: string; token: string };
    const code = session.code;

    const guest = await newClient();
    const joined = await guest.emit('room:join', { code, name: 'Kabir', teamId: 'kkr' });
    assert.equal(joined.ok, true, JSON.stringify(joined));

    // Drop the guest's socket; everyone sees the seat go offline.
    guest.socket.disconnect();
    await waitFor(() => {
      const state = host.latest();
      const human = state?.humans.find((entry) => entry.name === 'Kabir');
      return human && !human.connected ? state : null;
    });

    // Resume the guest from a brand-new socket with the stored session.
    const guestSession = joined.session as { code: string; playerId: string; token: string };
    const guestReturning = await newClient();
    const resumedGuest = await guestReturning.emit('room:resume', guestSession);
    assert.equal(resumedGuest.ok, true, JSON.stringify(resumedGuest));
    await waitFor(() => {
      const state = host.latest();
      const human = state?.humans.find((entry) => entry.name === 'Kabir');
      return human?.connected ? state : null;
    });

    const hostState = resumedGuest.state as StatePayload;
    assert.equal(hostState.humans.filter((human) => human.connected).length, 2);

    // Bad tokens are rejected.
    const intruder = await newClient();
    const badResume = await intruder.emit('room:resume', { ...guestSession, token: 'nope' });
    assert.equal(badResume.ok, false);
    assert.equal(badResume.code, 'ROOM_NOT_FOUND');

    // Start the auction, then the guest leaves mid-auction: KKR becomes CPU and host stays.
    const started = await host.emit('auction:start');
    assert.equal(started.ok, true, JSON.stringify(started));
    const left = await guestReturning.emit('room:leave');
    assert.equal(left.ok, true);

    const afterLeave = await waitFor(() => {
      const state = host.latest();
      return state?.teams.find((team) => team.id === 'kkr')?.ownerType === 'cpu' ? state : null;
    });
    assert.equal(afterLeave.humans.some((human) => human.name === 'Kabir'), false);
    assert.equal(afterLeave.hostId, session.playerId);

    // Host leaves too: they were the last human, so the room closes and is removed.
    const lastLeave = await host.emit('room:leave');
    assert.equal(lastLeave.ok, true);
    assert.equal(server.game.getRoom(code), undefined);
  });
});
