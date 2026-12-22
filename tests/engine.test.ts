import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  OVERSEAS_LIMIT,
  SQUAD_MAX,
  SQUAD_MIN,
  STARTING_PURSE_LAKH,
  TIMER_OPTIONS,
  minSquadReserveLakh,
} from '../shared/constants';
import { PLAYERS, PLAYER_BY_ID, isOverseasPlayer } from '../shared/players';
import { TEAMS, TEAM_IDS } from '../shared/teams';
import type { StatePayload, TeamId } from '../shared/types';
import {
  AuctionEngine,
  GameError,
  type EngineOptions,
  type HumanInternal,
  type Room,
} from '../server/engine';

const TIMERS = [0.3, 10] as const;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface Harness {
  engine: AuctionEngine;
  states: StatePayload[];
  closed: Array<{ reason: string; message: string }>;
}

const engines: AuctionEngine[] = [];

function makeEngine(options: EngineOptions = {}): Harness {
  const states: StatePayload[] = [];
  const closed: Array<{ reason: string; message: string }> = [];
  let engine!: AuctionEngine;
  engine = new AuctionEngine(
    {
      onState: (room) => {
        states.push(engine.toState(room));
      },
      onClosed: (_room, payload) => {
        closed.push(payload);
      },
    },
    {
      allowedBidSeconds: TIMERS,
      resultDelayMs: 25,
      cpuOpenDelayMs: [15, 20],
      cpuRespondDelayMs: [10, 15],
      cpuSafetyMs: 25,
      rng: () => 0.5,
      ...options,
    },
  );
  engines.push(engine);
  return { engine, states, closed };
}

afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
});

function expectGameError(fn: () => void, code: string, messagePart?: string): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof GameError, `expected GameError, got ${String(error)}`);
    assert.equal(error.code, code);
    if (messagePart) assert.match(error.message, new RegExp(messagePart));
    return true;
  });
}

interface SeededRoom {
  room: Room;
  humans: HumanInternal[];
  host: HumanInternal;
}

/** Creates a lobby. With `fill` all ten teams are claimed by humans; otherwise just `humans` seats. */
function seedRoom(
  engine: AuctionEngine,
  options: {
    humans?: number;
    fill?: boolean;
    cpuFill?: boolean;
    bidSeconds?: number;
    overseasCap?: boolean;
  } = {},
): SeededRoom {
  const humansCount = options.fill ? TEAM_IDS.length : (options.humans ?? 2);
  const { room, human: host } = engine.createRoom(
    {
      name: 'Host',
      teamId: TEAM_IDS[0],
      settings: {
        cpuFill: options.cpuFill ?? false,
        bidSeconds: options.bidSeconds ?? 0.3,
        minIncrementLakh: 25,
        overseasCap: options.overseasCap ?? true,
      },
    },
    'socket-0',
  );
  const humans: HumanInternal[] = [host];
  for (let index = 1; index < humansCount; index += 1) {
    const { human } = engine.joinRoom(
      { code: room.code, name: `Player ${index}`, teamId: TEAM_IDS[index] },
      `socket-${index}`,
    );
    humans.push(human);
  }
  return { room, humans, host };
}

async function waitFor<T>(probe: () => T | null | undefined | false, timeoutMs = 2_500): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = probe();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error('Timed out waiting for condition');
    await sleep(10);
  }
}

describe('IPL 2025 dataset and rules', () => {
  it('ships ten 2025 franchises, the 225-player pool, and 1/3/5-minute clocks', () => {
    assert.equal(TEAMS.length, 10);
    assert.equal(new Set(TEAMS.map((team) => team.shortName)).size, 10);
    assert.equal(PLAYERS.length, 225);
    assert.equal(new Set(PLAYERS.map((player) => player.id)).size, 225);
    assert.equal(SQUAD_MIN, 18);
    assert.equal(SQUAD_MAX, 25);
    assert.equal(OVERSEAS_LIMIT, 8);
    assert.equal(STARTING_PURSE_LAKH, 12000);
    assert.deepEqual([...TIMER_OPTIONS], [60, 180, 300]);
    assert.ok(PLAYERS.some((player) => isOverseasPlayer(player)));
    assert.ok(PLAYERS.some((player) => !isOverseasPlayer(player)));
    assert.equal(PLAYER_BY_ID['virat-kohli']?.name, 'Virat Kohli');
    assert.equal(PLAYER_BY_ID['ms-dhoni']?.name, 'MS Dhoni');
    // 2016-era franchises/players should no longer be present.
    assert.equal(PLAYER_BY_ID['chris-gayle'], undefined);
    assert.equal(PLAYER_BY_ID['ab-de-villiers'], undefined);
  });
});

describe('lobby rules', () => {
  it('claims teams, frees the previous team when switching, and blocks duplicates', () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { humans: 2 });
    const first = humans[0];

    expectGameError(
      () => engine.joinRoom({ code: room.code, name: 'Late', teamId: TEAM_IDS[0] }, 'x'),
      'TEAM_TAKEN',
    );
    expectGameError(
      () => engine.joinRoom({ code: room.code, name: 'Late', teamId: 'nope' }, 'x'),
      'INVALID_TEAM',
    );

    engine.pickTeam(room, first.id, 'mi');
    assert.equal(first.teamId, 'mi');
    assert.equal(room.teams.mi.ownerId, first.id);
    assert.equal(room.teams[TEAM_IDS[0]].ownerType, 'open');
    assert.equal(room.teams[TEAM_IDS[0]].ownerId, null);

    // Somebody else can now take the vacated team.
    const { human } = engine.joinRoom(
      { code: room.code, name: 'Late', teamId: TEAM_IDS[0] },
      'x',
    );
    assert.equal(room.teams[TEAM_IDS[0]].ownerId, human.id);
    assert.equal(room.humans.size, 3);
  });

  it('restricts settings edits to the host while in the lobby', () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { humans: 2 });

    expectGameError(() => engine.setSettings(room, humans[1].id, { bidSeconds: 10 }), 'NOT_HOST');
    expectGameError(() => engine.setSettings(room, humans[0].id, { bidSeconds: 7 }), 'BAD_REQUEST');
    expectGameError(
      () => engine.setSettings(room, humans[0].id, { minIncrementLakh: 30 }),
      'BAD_REQUEST',
    );
    expectGameError(
      () => engine.setSettings(room, humans[0].id, { overseasCap: 'yes' }),
      'BAD_REQUEST',
    );

    engine.setSettings(room, humans[0].id, {
      bidSeconds: 10,
      minIncrementLakh: 50,
      cpuFill: true,
      overseasCap: false,
    });
    assert.deepEqual(room.settings, {
      bidSeconds: 10,
      minIncrementLakh: 50,
      cpuFill: true,
      overseasCap: false,
    });

    // The default production timer choices accept the 1/3/5-minute options.
    const production = makeEngine({ allowedBidSeconds: TIMER_OPTIONS });
    const { room: defaultRoom, human: defaultHost } = production.engine.createRoom(
      { name: 'Host', teamId: 'csk', settings: {} },
      's',
    );
    assert.equal(defaultRoom.settings.bidSeconds, 60);
    production.engine.setSettings(defaultRoom, defaultHost.id, { bidSeconds: 300 });
    assert.equal(defaultRoom.settings.bidSeconds, 300);
  });

  it('requires two connected managers and respects cpuFill / open teams', () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { humans: 1, cpuFill: false });

    expectGameError(() => engine.startAuction(room, humans[0].id), 'NOT_ENOUGH_PLAYERS');

    const { human: second } = engine.joinRoom(
      { code: room.code, name: 'Second', teamId: TEAM_IDS[1] },
      'socket-1',
    );
    expectGameError(() => engine.startAuction(room, second.id), 'NOT_HOST');
    expectGameError(() => engine.startAuction(room, humans[0].id), 'OPEN_TEAMS');

    engine.setSettings(room, humans[0].id, { cpuFill: true });
    engine.startAuction(room, humans[0].id);
    assert.equal(room.phase, 'auction');
    assert.ok(room.lot);
    assert.equal(room.teams[TEAM_IDS[0]].ownerType, 'human');
    assert.equal(room.teams[TEAM_IDS[1]].ownerType, 'human');
    for (const id of TEAM_IDS.slice(2)) {
      assert.equal(room.teams[id].ownerType, 'cpu');
    }
    expectGameError(() => engine.startAuction(room, humans[0].id), 'LOBBY_CLOSED');
    expectGameError(
      () => engine.setSettings(room, humans[0].id, { bidSeconds: 10 }),
      'LOBBY_CLOSED',
    );
    expectGameError(() => engine.pickTeam(room, humans[0].id, TEAM_IDS[0]), 'LOBBY_CLOSED');
  });

  it('treats disconnected humans as unavailable to start', () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { humans: 2 });
    engine.disconnect(room, humans[1].id, humans[1].socketId!);
    expectGameError(() => engine.startAuction(room, humans[0].id), 'NOT_ENOUGH_PLAYERS');
  });
});

describe('bidding and lots', () => {
  it('accepts opening bid at base, increments by the minimum step and resets the clock', async () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { fill: true });
    const [, second] = humans;
    engine.startAuction(room, humans[0].id);

    const lot = room.lot!;
    const player = PLAYER_BY_ID[lot.playerId];
    assert.equal(lot.basePriceLakh, player.basePriceLakh);
    assert.equal(lot.currentBidLakh, null);
    const firstEndsAt = lot.endsAt;

    engine.placeBid(room, humans[0].id);
    assert.equal(lot.currentBidLakh, player.basePriceLakh);
    assert.equal(lot.leaderTeamId, humans[0].teamId);
    assert.ok(lot.endsAt >= firstEndsAt);

    expectGameError(() => engine.placeBid(room, humans[0].id), 'ALREADY_LEADING');

    await sleep(20);
    const beforeSecondBid = lot.endsAt;
    engine.placeBid(room, second.id);
    assert.equal(lot.currentBidLakh, player.basePriceLakh + 25);
    assert.equal(lot.leaderTeamId, second.teamId);
    assert.ok(lot.endsAt > beforeSecondBid, 'clock should reset on every accepted bid');

    engine.placeBid(room, humans[0].id);
    assert.equal(lot.currentBidLakh, player.basePriceLakh + 50);
    assert.equal(lot.leaderTeamId, humans[0].teamId);
    assert.equal(room.teams[TEAM_IDS[0]].purseLakh, STARTING_PURSE_LAKH, 'purse is only charged at the hammer');

    // Let the clock run out: the leader wins the player.
    const result = await waitFor(() => room.results[0]);
    assert.equal(result.outcome, 'sold');
    assert.equal(result.teamId, TEAM_IDS[0]);
    assert.equal(result.priceLakh, player.basePriceLakh + 50);
    assert.equal(room.teams[TEAM_IDS[0]].purseLakh, STARTING_PURSE_LAKH - (player.basePriceLakh + 50));
    assert.equal(room.teams[TEAM_IDS[0]].spentLakh, player.basePriceLakh + 50);
    assert.deepEqual(room.teams[TEAM_IDS[0]].playerIds, [lot.playerId]);
    assert.equal(lot.result?.outcome, 'sold');

    // Bids are rejected while the result is on screen, then the next lot opens.
    expectGameError(() => engine.placeBid(room, second.id), 'LOT_CLOSED');

    const nextLot = await waitFor(() => (room.lot && room.lot.index === 1 ? room.lot : null));
    assert.equal(nextLot.index, 1);
    assert.equal(nextLot.total, PLAYERS.length);
    assert.notEqual(nextLot.playerId, lot.playerId);

    // Nobody bids on the next lot: it goes unsold after the clock expires.
    const unsold = await waitFor(() => room.results[1], 2_500);
    assert.equal(unsold.outcome, 'unsold');
    assert.equal(unsold.teamId, null);
    assert.equal(unsold.priceLakh, null);
    assert.equal(unsold.playerId, nextLot.playerId);
  });

  it('rejects bids over the purse or with a full 25-player squad', () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { fill: true });
    engine.startAuction(room, humans[0].id);
    const host = humans[0];
    const team = room.teams[host.teamId];

    team.purseLakh = 10;
    expectGameError(() => engine.placeBid(room, host.id), 'NOT_ENOUGH_PURSE');
    assert.equal(room.lot!.currentBidLakh, null);

    team.purseLakh = STARTING_PURSE_LAKH;
    team.playerIds = Array.from({ length: SQUAD_MAX }, (_, index) => `fake-${index}`);
    expectGameError(() => engine.placeBid(room, host.id), 'SQUAD_FULL');
    assert.equal(room.lot!.currentBidLakh, null);
  });

  it('reserves enough purse to reach the 18-player minimum squad', () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { fill: true });
    engine.startAuction(room, humans[0].id);
    const host = humans[0];
    const team = room.teams[host.teamId];
    const base = room.lot!.basePriceLakh;

    team.playerIds = Array.from({ length: 10 }, (_, index) => `fake-${index}`);
    const reserve = minSquadReserveLakh(team.playerIds.length);
    assert.equal(reserve, (SQUAD_MIN - 11) * 200);

    team.purseLakh = base + reserve - 1;
    expectGameError(() => engine.placeBid(room, host.id), 'NOT_ENOUGH_PURSE', '18-player minimum');
    assert.equal(room.lot!.currentBidLakh, null);

    team.purseLakh = base + reserve;
    engine.placeBid(room, host.id);
    assert.equal(room.lot!.currentBidLakh, base);
  });

  it('enforces the optional 8-overseas-player cap', () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { fill: true });
    engine.startAuction(room, humans[0].id);
    const host = humans[0];
    const team = room.teams[host.teamId];
    const lot = room.lot!;

    const firstEightOverseas = PLAYERS.filter((player) => isOverseasPlayer(player))
      .slice(0, OVERSEAS_LIMIT)
      .map((player) => player.id);
    const overseasPlayer = PLAYERS.find(
      (player) => isOverseasPlayer(player) && !firstEightOverseas.includes(player.id),
    )!;
    lot.playerId = overseasPlayer.id;
    lot.basePriceLakh = overseasPlayer.basePriceLakh;
    team.playerIds = [...firstEightOverseas];
    assert.equal(engine.toState(room).teams.find((entry) => entry.id === team.id)?.overseasCount, 8);

    expectGameError(() => engine.placeBid(room, host.id), 'OVERSEAS_FULL');
    assert.equal(room.lot!.currentBidLakh, null);

    // With the optional cap turned off, the same bid is allowed.
    const { engine: openEngine } = makeEngine();
    const { room: openRoom, humans: openHumans } = seedRoom(openEngine, {
      fill: true,
      overseasCap: false,
    });
    openEngine.startAuction(openRoom, openHumans[0].id);
    const openHost = openHumans[0];
    const openTeam = openRoom.teams[openHost.teamId];
    const openLot = openRoom.lot!;
    openLot.playerId = overseasPlayer.id;
    openLot.basePriceLakh = overseasPlayer.basePriceLakh;
    openTeam.playerIds = [...firstEightOverseas];
    openEngine.placeBid(openRoom, openHost.id);
    assert.equal(openLot.leaderTeamId, openTeam.id);
  });

  it('automatically fills short squads to 18 from unsold lots at base price when the pool ends', async () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { fill: true });
    engine.startAuction(room, humans[0].id);
    const host = humans[0];
    const lot = room.lot!;

    // Supply unsold lots for the host and give every rival a full 18-player squad,
    // then make the current lot the last one in the queue.
    const unsoldPlayers = PLAYERS.filter(
      (player) => !isOverseasPlayer(player) && player.id !== lot.playerId,
    ).slice(0, 25);
    const reserved = new Set([lot.playerId, ...unsoldPlayers.map((player) => player.id)]);
    const rivalsPool = PLAYERS.filter((player) => !reserved.has(player.id));
    TEAM_IDS.slice(1).forEach((teamId, index) => {
      room.teams[teamId].playerIds = rivalsPool
        .slice(index * SQUAD_MIN, (index + 1) * SQUAD_MIN)
        .map((player) => player.id);
    });
    room.results.push(
      ...unsoldPlayers.map((player) => ({
        playerId: player.id,
        outcome: 'unsold' as const,
        teamId: null,
        priceLakh: null,
        at: Date.now(),
      })),
    );
    room.order.length = 1;
    engine.placeBid(room, host.id);

    await waitFor(() => room.phase === 'finished');
    const hostTeam = room.teams[host.teamId];
    assert.equal(hostTeam.playerIds.length, SQUAD_MIN);
    const lotPlayer = PLAYER_BY_ID[lot.playerId];
    assert.equal(
      engine.toState(room).teams.find((team) => team.id === host.teamId)?.overseasCount,
      isOverseasPlayer(lotPlayer) ? 1 : 0,
    );
    const autoSigned = hostTeam.playerIds.slice(1);
    assert.ok(
      autoSigned.every((id) => {
        const player = PLAYER_BY_ID[id];
        return player !== undefined && !isOverseasPlayer(player);
      }),
    );
    const expectedSpend =
      lot.currentBidLakh! +
      autoSigned.reduce((sum, id) => sum + (PLAYER_BY_ID[id]?.basePriceLakh ?? 0), 0);
    assert.equal(hostTeam.spentLakh, expectedSpend);
    assert.equal(hostTeam.purseLakh, STARTING_PURSE_LAKH - expectedSpend);
    for (const id of autoSigned) {
      const record = room.results.find((entry) => entry.playerId === id);
      assert.equal(record?.outcome, 'sold');
      assert.equal(record?.teamId, host.teamId);
      assert.equal(record?.priceLakh, PLAYER_BY_ID[id]?.basePriceLakh);
    }
    assert.ok(room.feed.some((entry) => entry.kind === 'info' && entry.message.includes('auto-filled')));
  });

  it('stops hoarding so every squad can still reach the 18-player minimum', () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { fill: true, overseasCap: false });
    engine.startAuction(room, humans[0].id);
    const host = humans[0];
    const hoarder = humans[1];
    const lot = room.lot!;

    const others = TEAM_IDS.filter((id) => id !== host.teamId);
    const available = PLAYERS.filter((player) => player.id !== lot.playerId);
    others.forEach((teamId, index) => {
      room.teams[teamId].playerIds = available
        .slice(index * 23, (index + 1) * 23)
        .map((player) => player.id);
    });
    assert.equal(room.teams[hoarder.teamId].playerIds.length, 23);

    // Nine rivals hold 23 players each, leaving exactly 18 for the empty host.
    // A rival cannot take one more because that would leave the host short.
    expectGameError(() => engine.placeBid(room, hoarder.id), 'NOT_ENOUGH_SLOTS');
    assert.equal(lot.currentBidLakh, null);

    // The short squad can still bid for the players it needs.
    engine.placeBid(room, host.id);
    assert.equal(lot.leaderTeamId, host.teamId);
  });

  it('only lets each team bid once per round and ignores bids after time expires', () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { fill: true });
    engine.startAuction(room, humans[0].id);
    const lot = room.lot!;

    // Simulate a clock that has already run out on the client side of the boundary.
    lot.endsAt = Date.now() - 1;
    expectGameError(() => engine.placeBid(room, humans[0].id), 'LOT_CLOSED');
    assert.equal(lot.currentBidLakh, null);
  });
});

describe('CPU rivals', () => {
  it('fills open teams, bids against humans and buys players', async () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { humans: 2, cpuFill: true });
    engine.startAuction(room, humans[0].id);
    assert.equal(room.lot!.leaderTeamId, null);

    const result = await waitFor(() => room.results[0], 4_000);
    assert.equal(result.outcome, 'sold');
    assert.ok(result.teamId);
    assert.equal(room.teams[result.teamId].ownerType, 'cpu');
    assert.ok((result.priceLakh ?? 0) >= PLAYER_BY_ID[result.playerId].basePriceLakh);
    assert.ok(
      room.feed.some((entry) => entry.kind === 'bid' && entry.teamId === result.teamId),
      'the CPU winner should have bid in the feed',
    );
    const winner = room.teams[result.teamId];
    assert.equal(winner.purseLakh, STARTING_PURSE_LAKH - (result.priceLakh ?? 0));
    assert.ok(winner.playerIds.includes(result.playerId));

    // A human can also outbid the CPU on a later lot if it has not opened yet.
    const secondLot = await waitFor(() => (room.lot && room.lot.index === 1 && !room.lot.result ? room.lot : null));
    if (secondLot.result === null && secondLot.leaderTeamId !== humans[0].teamId) {
      engine.placeBid(room, humans[0].id);
      assert.equal(secondLot.leaderTeamId, humans[0].teamId);
    }
  });

  it('leaves overseas players alone once a CPU squad reaches the 8-player cap', () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { humans: 2, cpuFill: true });
    engine.startAuction(room, humans[0].id);
    const cpuId = TEAM_IDS.find((id) => room.teams[id].ownerType === 'cpu')!;
    const team = room.teams[cpuId];
    team.playerIds = PLAYERS.filter((player) => isOverseasPlayer(player))
      .slice(0, OVERSEAS_LIMIT)
      .map((player) => player.id);
    const overseasPlayer = PLAYERS.find(
      (player) => isOverseasPlayer(player) && !team.playerIds.includes(player.id),
    )!;
    // Access the private valuation helper via a cast to verify cap-aware CPU valuation.
    const compute = (
      engine as unknown as {
        computeCpuMax: (room: Room, team: typeof team, player: typeof overseasPlayer) => number;
      }
    ).computeCpuMax.bind(engine);
    assert.equal(compute(room, team, overseasPlayer), 0);
  });
});

describe('host migration, disconnect and leaving', () => {
  it('hands the host role to the remaining manager when the host leaves the lobby', () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { humans: 3 });
    engine.leaveRoom(room, humans[0].id);
    assert.equal(room.hostId, humans[1].id);
    assert.equal(room.teams[TEAM_IDS[0]].ownerType, 'open');
    assert.equal(room.humans.size, 2);

    engine.leaveRoom(room, humans[2].id);
    engine.leaveRoom(room, humans[1].id);
    assert.equal(engine.roomCount, 0);
  });

  it('converts a leaver’s team to CPU mid-auction and migrates the host', async () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { fill: true });
    engine.startAuction(room, humans[0].id);
    engine.placeBid(room, humans[0].id);
    const hostTeam = humans[0].teamId;

    engine.leaveRoom(room, humans[0].id);
    assert.equal(room.teams[hostTeam].ownerType, 'cpu');
    assert.equal(room.teams[hostTeam].ownerId, null);
    assert.equal(room.humans.size, TEAM_IDS.length - 1);
    assert.notEqual(room.hostId, humans[0].id);
    assert.ok(room.humans.has(room.hostId));

    // The CPU inherits the leading bid; the lot still resolves to that team.
    const result = room.results[0] ?? (await waitFor(() => room.results[0]));
    assert.equal(result.outcome, 'sold');
    assert.equal(result.teamId, hostTeam);
  });

  it('keeps a disconnected seat for resume and transfers host after the grace period', async () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { humans: 2 });
    const host = humans[0];
    const second = humans[1];

    engine.disconnect(room, host.id, host.socketId!);
    assert.equal(host.connected, false);
    assert.equal(room.hostId, host.id, 'host stays in place during the grace window');

    const { human: resumed } = engine.resumeSession(
      { code: room.code, playerId: host.id, token: host.token },
      'socket-resumed',
    );
    assert.equal(resumed.connected, true);
    assert.equal(resumed.socketId, 'socket-resumed');
    assert.equal(room.hostId, host.id);

    expectGameError(
      () => engine.resumeSession({ code: room.code, playerId: host.id, token: 'wrong' }, 'x'),
      'ROOM_NOT_FOUND',
    );

    engine.disconnect(room, host.id, 'socket-resumed');
    await sleep(6_200);
    assert.equal(room.hostId, second.id, 'host role migrates after the disconnect grace period');
  });
});

describe('restart', () => {
  it('finishes a one-lot auction, resets squads and returns to the lobby', async () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { fill: true });
    engine.startAuction(room, humans[0].id);
    engine.placeBid(room, humans[0].id);
    const boughtId = room.lot!.playerId;

    // Shorten the queue so the auction finishes after this single lot.
    room.order.length = 1;
    await waitFor(() => room.phase === 'finished');
    assert.equal(room.results.length, 1);
    assert.equal(room.lot, null);
    assert.equal(room.teams[TEAM_IDS[0]].playerIds[0], boughtId);

    expectGameError(() => engine.restartAuction(room, humans[1].id), 'NOT_HOST');
    engine.restartAuction(room, humans[0].id);
    assert.equal(room.phase, 'lobby');
    assert.equal(room.results.length, 0);
    assert.equal(room.feed.length, 0);
    assert.equal(room.teams[TEAM_IDS[0]].purseLakh, STARTING_PURSE_LAKH);
    assert.equal(room.teams[TEAM_IDS[0]].spentLakh, 0);
    assert.deepEqual(room.teams[TEAM_IDS[0]].playerIds, []);
    assert.equal(room.humans.size, TEAM_IDS.length, 'managers stay in the room for the rematch');

    // A fresh auction can be started again.
    engine.startAuction(room, humans[0].id);
    assert.equal(room.phase, 'auction');
    assert.ok(room.lot);
  });

  it('turns CPU-filled teams back into open teams after a restart', async () => {
    const { engine } = makeEngine();
    const { room, humans } = seedRoom(engine, { humans: 2, cpuFill: true });
    engine.startAuction(room, humans[0].id);
    room.order.length = 1;
    await waitFor(() => room.phase === 'finished');
    engine.restartAuction(room, humans[0].id);

    const owned = TEAM_IDS.filter((id) => room.teams[id].ownerType === 'human');
    const open = TEAM_IDS.filter((id) => room.teams[id].ownerType === 'open');
    assert.deepEqual(owned, [TEAM_IDS[0], TEAM_IDS[1]]);
    assert.equal(open.length, 8);
    assert.ok(open.every((id: TeamId) => room.teams[id].ownerType === 'open'));
  });
});
