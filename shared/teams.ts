import type { TeamDef, TeamId } from './types';

/**
 * The ten franchises that played the 2025 IPL season.
 * Names and colours are used for identification only; crests are original monograms.
 */
export const TEAMS: TeamDef[] = [
  {
    id: 'csk',
    name: 'Chennai Super Kings',
    shortName: 'CSK',
    city: 'Chennai',
    primary: '#F7C600',
    secondary: '#0A4D9C',
    ink: '#1C1600',
  },
  {
    id: 'dc',
    name: 'Delhi Capitals',
    shortName: 'DC',
    city: 'Delhi',
    primary: '#1650A8',
    secondary: '#E1251B',
    ink: '#FFFFFF',
  },
  {
    id: 'gt',
    name: 'Gujarat Titans',
    shortName: 'GT',
    city: 'Ahmedabad',
    primary: '#1A2A5E',
    secondary: '#D4A21C',
    ink: '#FFFFFF',
  },
  {
    id: 'kkr',
    name: 'Kolkata Knight Riders',
    shortName: 'KKR',
    city: 'Kolkata',
    primary: '#4A2A85',
    secondary: '#F2B705',
    ink: '#FFFFFF',
  },
  {
    id: 'lsg',
    name: 'Lucknow Super Giants',
    shortName: 'LSG',
    city: 'Lucknow',
    primary: '#0057B8',
    secondary: '#F58220',
    ink: '#FFFFFF',
  },
  {
    id: 'mi',
    name: 'Mumbai Indians',
    shortName: 'MI',
    city: 'Mumbai',
    primary: '#0B5CAB',
    secondary: '#D4A21C',
    ink: '#FFFFFF',
  },
  {
    id: 'pbks',
    name: 'Punjab Kings',
    shortName: 'PBKS',
    city: 'Mohali',
    primary: '#D7192D',
    secondary: '#C7C9CE',
    ink: '#FFFFFF',
  },
  {
    id: 'rr',
    name: 'Rajasthan Royals',
    shortName: 'RR',
    city: 'Jaipur',
    primary: '#EA1A85',
    secondary: '#254AA5',
    ink: '#FFFFFF',
  },
  {
    id: 'rcb',
    name: 'Royal Challengers Bengaluru',
    shortName: 'RCB',
    city: 'Bengaluru',
    primary: '#D71920',
    secondary: '#161616',
    ink: '#FFFFFF',
  },
  {
    id: 'srh',
    name: 'Sunrisers Hyderabad',
    shortName: 'SRH',
    city: 'Hyderabad',
    primary: '#F26522',
    secondary: '#171717',
    ink: '#1B1008',
  },
];

export const TEAM_IDS: TeamId[] = TEAMS.map((team) => team.id);

export const TEAM_BY_ID: Record<TeamId, TeamDef> = Object.fromEntries(
  TEAMS.map((team) => [team.id, team]),
) as Record<TeamId, TeamDef>;

export function isTeamId(value: unknown): value is TeamId {
  return typeof value === 'string' && value in TEAM_BY_ID;
}
