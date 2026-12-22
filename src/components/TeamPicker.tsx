import { Check } from 'lucide-react';
import { TEAMS } from '../../shared/teams';
import type { TeamId } from '../../shared/types';
import { TeamBadge } from './TeamBadge';

interface TeamPickerProps {
  value: TeamId | null;
  onChange: (teamId: TeamId) => void;
  taken?: TeamId[];
  disabled?: boolean;
}

export function TeamPicker({ value, onChange, taken = [], disabled = false }: TeamPickerProps) {
  return (
    <div className="team-picker" role="group" aria-label="Choose your franchise">
      {TEAMS.map((team) => {
        const isTaken = taken.includes(team.id);
        const selected = value === team.id;
        return (
          <button
            key={team.id}
            type="button"
            className={`team-tile ${selected ? 'is-selected' : ''}`}
            aria-pressed={selected}
            aria-label={`${team.name}${isTaken ? ' — already taken' : ''}`}
            disabled={disabled || isTaken}
            onClick={() => onChange(team.id)}
          >
            <TeamBadge teamId={team.id} size={34} />
            <span className="team-tile__copy">
              <strong>{team.shortName}</strong>
              <small>{isTaken ? 'Taken' : team.city}</small>
            </span>
            {selected ? (
              <span className="team-tile__check" aria-hidden="true">
                <Check size={11} strokeWidth={3.2} />
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
