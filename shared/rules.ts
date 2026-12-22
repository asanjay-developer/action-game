import { MIN_DOMESTIC_PER_SQUAD, SQUAD_MIN } from './constants';
import { PLAYER_BY_ID, PLAYERS, isOverseasPlayer } from './players';
import type { Player } from './types';

export interface SquadShape {
  playerIds: readonly string[];
}

export function countOverseasInSquad(playerIds: readonly string[]): number {
  let count = 0;
  for (const id of playerIds) {
    const player = PLAYER_BY_ID[id];
    if (player && isOverseasPlayer(player)) count += 1;
  }
  return count;
}

export function countDomesticInSquad(playerIds: readonly string[]): number {
  let count = 0;
  for (const id of playerIds) {
    const player = PLAYER_BY_ID[id];
    if (player && !isOverseasPlayer(player)) count += 1;
  }
  return count;
}

/**
 * Ensures no signing can starve another squad of the players it still needs to
 * reach the 18-player minimum (or the 10-domestic minimum that the overseas cap
 * implies). Keeps every team's final squad inside the 18–25 range even when some
 * managers try to hoard the pool.
 */
export function minimumSquadSupplyAvailable(
  teams: readonly SquadShape[],
  signingTeamIndex: number,
  player: Player,
  overseasCap: boolean,
): boolean {
  if (signingTeamIndex < 0 || signingTeamIndex >= teams.length) return false;

  const signedIds = new Set<string>();
  for (const team of teams) {
    for (const id of team.playerIds) signedIds.add(id);
  }
  if (signedIds.has(player.id)) return false;

  let unassigned = 0;
  let unassignedDomestic = 0;
  for (const poolPlayer of PLAYERS) {
    if (signedIds.has(poolPlayer.id)) continue;
    unassigned += 1;
    if (!isOverseasPlayer(poolPlayer)) unassignedDomestic += 1;
  }

  let minimumDeficitAfter = 0;
  let domesticDeficitAfter = 0;
  for (let index = 0; index < teams.length; index += 1) {
    const team = teams[index];
    const isSigningTeam = index === signingTeamIndex;
    const countAfter = team.playerIds.length + (isSigningTeam ? 1 : 0);
    minimumDeficitAfter += Math.max(0, SQUAD_MIN - countAfter);

    if (overseasCap) {
      const domesticAfter =
        countDomesticInSquad(team.playerIds) +
        (isSigningTeam && !isOverseasPlayer(player) ? 1 : 0);
      domesticDeficitAfter += Math.max(0, MIN_DOMESTIC_PER_SQUAD - domesticAfter);
    }
  }

  if (unassigned - 1 < minimumDeficitAfter) return false;
  if (overseasCap) {
    const domesticAfter = unassignedDomestic - (isOverseasPlayer(player) ? 0 : 1);
    if (domesticAfter < domesticDeficitAfter) return false;
  }
  return true;
}
