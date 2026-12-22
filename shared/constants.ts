import type { RoomSettings, Role } from './types';

/** IPL 2025 auction rules: squads hold 18–25 players, with at most 8 overseas. */
export const SQUAD_MIN = 18;
export const SQUAD_MAX = 25;
export const OVERSEAS_LIMIT = 8;

export const STARTING_PURSE_LAKH = 12000; // ₹120.00 Cr
export const MIN_BASE_PRICE_LAKH = 30;
export const MAX_BASE_PRICE_LAKH = 200;

/**
 * Before a bid is accepted, a team must still be able to fill its remaining
 * minimum-squad slots. Reserving the top base price (₹2 Cr) per slot guarantees
 * that a short squad can always afford a base-price signing at the end.
 */
export function minSquadReserveLakh(currentSquadCount: number): number {
  const slotsAfterSigning = Math.max(0, SQUAD_MIN - (currentSquadCount + 1));
  return slotsAfterSigning * MAX_BASE_PRICE_LAKH;
}

export const TIMER_OPTIONS = [60, 180, 300] as const;
export const INCREMENT_OPTIONS = [25, 50, 100] as const;

export const DEFAULT_SETTINGS: RoomSettings = {
  bidSeconds: 60,
  minIncrementLakh: 25,
  cpuFill: true,
  overseasCap: true,
};

export const MIN_HUMANS = 2;
export const MAX_HUMANS = 10;

export const ROOM_CODE_LENGTH = 5;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const ROLE_SHORT: Record<Role, string> = {
  Batter: 'BAT',
  Wicketkeeper: 'WK',
  'All-rounder': 'AR',
  'Fast bowler': 'PACE',
  Spinner: 'SPIN',
};

export const ROLE_ORDER: Role[] = ['Batter', 'Wicketkeeper', 'All-rounder', 'Fast bowler', 'Spinner'];

/** With an 8-overseas cap, every 18-player squad must contain at least 10 Indians. */
export const MIN_DOMESTIC_PER_SQUAD = SQUAD_MIN - OVERSEAS_LIMIT;
