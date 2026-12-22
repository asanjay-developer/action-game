import { INCREMENT_OPTIONS, OVERSEAS_LIMIT, TIMER_OPTIONS } from '../../shared/constants';
import { formatMoney, formatTimer } from '../../shared/format';
import type { RoomSettings } from '../../shared/types';

interface SettingsPanelProps {
  settings: RoomSettings;
  onChange: (patch: Partial<RoomSettings>) => void;
  disabled?: boolean;
}

export function SettingsPanel({ settings, onChange, disabled = false }: SettingsPanelProps) {
  return (
    <div className={`settings-panel ${disabled ? 'is-readonly' : ''}`}>
      <div className="setting-row">
        <div className="setting-label">
          <span>Bid timer</span>
          <small>Resets on every bid</small>
        </div>
        <div className="segmented" role="group" aria-label="Bid timer">
          {TIMER_OPTIONS.map((seconds) => (
            <button
              key={seconds}
              type="button"
              aria-pressed={settings.bidSeconds === seconds}
              disabled={disabled}
              onClick={() => onChange({ bidSeconds: seconds })}
            >
              {formatTimer(seconds)}
            </button>
          ))}
        </div>
      </div>

      <div className="setting-row">
        <div className="setting-label">
          <span>Min increment</span>
          <small>Smallest raise allowed</small>
        </div>
        <div className="segmented" role="group" aria-label="Minimum bid increment">
          {INCREMENT_OPTIONS.map((increment) => (
            <button
              key={increment}
              type="button"
              aria-pressed={settings.minIncrementLakh === increment}
              disabled={disabled}
              onClick={() => onChange({ minIncrementLakh: increment })}
            >
              {formatMoney(increment)}
            </button>
          ))}
        </div>
      </div>

      <div className="setting-row">
        <div className="setting-label">
          <span id="overseas-cap-label">Overseas cap</span>
          <small>Max {OVERSEAS_LIMIT} overseas players per squad</small>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.overseasCap}
          aria-labelledby="overseas-cap-label"
          className={`switch ${settings.overseasCap ? 'is-on' : ''}`}
          disabled={disabled}
          onClick={() => onChange({ overseasCap: !settings.overseasCap })}
        >
          <span className="switch__thumb" />
        </button>
      </div>

      <div className="setting-row">
        <div className="setting-label">
          <span id="cpu-rivals-label">CPU rivals</span>
          <small>Fill open teams with CPU bidders</small>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.cpuFill}
          aria-labelledby="cpu-rivals-label"
          className={`switch ${settings.cpuFill ? 'is-on' : ''}`}
          disabled={disabled}
          onClick={() => onChange({ cpuFill: !settings.cpuFill })}
        >
          <span className="switch__thumb" />
        </button>
      </div>
    </div>
  );
}
