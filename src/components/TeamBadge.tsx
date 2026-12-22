import type { CSSProperties } from 'react';
import { TEAM_BY_ID } from '../../shared/teams';
import type { TeamId } from '../../shared/types';

interface TeamBadgeProps {
  teamId: TeamId;
  size?: number;
  className?: string;
}

/** An original monogram crest — no official franchise artwork is used. */
export function TeamBadge({ teamId, size = 40, className = '' }: TeamBadgeProps) {
  const team = TEAM_BY_ID[teamId];
  const style = {
    '--team-primary': team.primary,
    '--team-secondary': team.secondary,
    '--team-ink': team.ink,
    '--badge-size': `${size}px`,
  } as CSSProperties;

  return (
    <span
      className={`team-badge ${team.shortName.length > 3 ? 'team-badge--long' : ''} ${className}`}
      style={style}
      aria-hidden="true"
    >
      <span className="team-badge__code">{team.shortName}</span>
    </span>
  );
}
