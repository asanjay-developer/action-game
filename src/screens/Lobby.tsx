import { useState } from 'react';
import {
  Clock3,
  Coins,
  Copy,
  Crown,
  Gavel,
  Link2,
  LoaderCircle,
  Radio,
  Sparkles,
  Users,
} from 'lucide-react';
import { MAX_HUMANS, OVERSEAS_LIMIT, SQUAD_MAX, SQUAD_MIN } from '../../shared/constants';
import { formatMoney, formatTimer } from '../../shared/format';
import { PLAYERS } from '../../shared/players';
import { TEAMS, TEAM_BY_ID } from '../../shared/teams';
import type { RoomSettings, StatePayload, TeamId } from '../../shared/types';
import { LeaveButton } from '../components/LeaveButton';
import { SettingsPanel } from '../components/SettingsPanel';
import { TeamBadge } from '../components/TeamBadge';
import { TopBar } from '../components/TopBar';
import type { ToastTone } from '../components/Toasts';
import { copyText, roomInviteUrl } from '../lib/format';
import { api } from '../lib/socket';

interface LobbyProps {
  room: StatePayload;
  playerId: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  notify: (message: string, tone?: ToastTone) => void;
  onLeave: () => void;
}

export function Lobby({ room, playerId, theme, onToggleTheme, notify, onLeave }: LobbyProps) {
  const [starting, setStarting] = useState(false);
  const [pickingTeam, setPickingTeam] = useState<TeamId | null>(null);

  const me = room.humans.find((human) => human.id === playerId);
  if (!me) return null;

  const host = room.humans.find((human) => human.id === room.hostId);
  const hostName = host?.name ?? 'Host';
  const myTeam = TEAM_BY_ID[me.teamId];
  const isHost = room.hostId === playerId;
  const connectedHumans = room.humans.filter((human) => human.connected).length;
  const openCount = room.teams.filter((team) => team.ownerType === 'open').length;

  let startBlocker: string | null = null;
  if (connectedHumans < 2) {
    const more = 2 - connectedHumans;
    startBlocker = `At least 2 connected managers are needed — ${more} more to go.`;
  } else if (!room.settings.cpuFill && openCount > 0) {
    startBlocker = `Claim all ${TEAMS.length} teams (${openCount} open) or turn on CPU rivals.`;
  }
  const canStart = isHost && !startBlocker;

  async function handleCopy(value: string, label: string) {
    const copied = await copyText(value);
    notify(
      copied ? `${label} copied to clipboard.` : `Couldn't copy automatically — select and copy the room code.`,
      copied ? 'success' : 'error',
    );
  }

  async function handleSettings(patch: Partial<RoomSettings>) {
    const res = await api.updateSettings(patch);
    if (!res.ok) notify(res.message, 'error');
  }

  async function handlePick(teamId: TeamId) {
    if (pickingTeam) return;
    setPickingTeam(teamId);
    const res = await api.pickTeam(teamId);
    setPickingTeam(null);
    if (!res.ok) notify(res.message, 'error');
  }

  async function handleStart() {
    if (starting || !canStart) return;
    setStarting(true);
    const res = await api.start();
    if (!res.ok) {
      setStarting(false);
      notify(res.message, 'error');
    }
  }

  const inviteLink = roomInviteUrl(room.code);

  return (
    <div className="page-shell lobby-page">
      <TopBar
        theme={theme}
        onToggleTheme={onToggleTheme}
        center={
          <span className="top-pill">
            <span className="top-pill__label">Room</span>
            <strong>{room.code}</strong>
          </span>
        }
        actions={<LeaveButton onClick={onLeave} />}
      />

      <main className="lobby-main">
        <header className="lobby-hero">
          <div className="lobby-hero__copy">
            <p className="eyebrow">
              <span className="eyebrow__dot" aria-hidden="true" />
              Locker room · IPL 2025 auction room
            </p>
            <h1 className="screen-title">The room is open.</h1>
            <p className="section-lead">
              Invite your friends and settle on a franchise. You're managing{' '}
              <strong>{myTeam.name}</strong>.
            </p>
          </div>

          <div className="invite-card card">
            <div className="invite-card__code">
              <span className="field__label">Room code</span>
              <strong className="invite-code" aria-label={`Room code ${room.code}`}>
                {room.code.split('').map((character, index) => (
                  <span key={`${character}-${index}`}>{character}</span>
                ))}
              </strong>
            </div>
            <div className="invite-card__actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleCopy(inviteLink, 'Invite link')}
              >
                <Link2 size={17} />
                Copy invite link
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleCopy(room.code, 'Room code')}
              >
                <Copy size={17} />
                Copy code
              </button>
            </div>
            <p className="invite-card__note">
              <Users size={14} />
              {room.humans.length}/{MAX_HUMANS} managers in the room
              <span aria-hidden="true">·</span>
              {connectedHumans} online
            </p>
          </div>
        </header>

        <div className="lobby-grid">
          <section className="lobby-slots" aria-labelledby="franchises-heading">
            <div className="section-head">
              <div>
                <h2 id="franchises-heading">Franchises</h2>
                <p>Tap an open team to switch before the auction begins.</p>
              </div>
              <span className="count-pill">
                {room.humans.length}/{MAX_HUMANS} managed
              </span>
            </div>

            <div className="slot-grid">
              {TEAMS.map((team) => {
                const stateTeam = room.teams.find((entry) => entry.id === team.id);
                const owner = stateTeam?.ownerId
                  ? room.humans.find((human) => human.id === stateTeam.ownerId)
                  : null;
                const isOpen = stateTeam?.ownerType === 'open';
                const isMine = owner?.id === playerId;
                const isHostTeam = owner?.id === room.hostId;
                const isPicking = pickingTeam === team.id;

                if (isOpen) {
                  return (
                    <button
                      key={team.id}
                      type="button"
                      className={`slot-card slot-card--open ${isPicking ? 'is-busy' : ''}`}
                      onClick={() => void handlePick(team.id)}
                      disabled={pickingTeam !== null}
                      aria-label={`Switch to ${team.name}${room.settings.cpuFill ? ' (CPU fills it at start if left open)' : ''}`}
                    >
                      <TeamBadge teamId={team.id} size={44} />
                      <span className="slot-card__copy">
                        <strong>{team.name}</strong>
                        <span className="slot-card__meta">
                          {room.settings.cpuFill ? 'Open · CPU at start' : 'Open team'}
                        </span>
                      </span>
                      <span className="slot-card__action">
                        {isPicking ? <LoaderCircle size={15} className="spin" /> : 'Claim'}
                      </span>
                    </button>
                  );
                }

                return (
                  <div
                    key={team.id}
                    className={`slot-card ${isMine ? 'is-mine' : ''} ${isHostTeam ? 'is-host' : ''}`}
                  >
                    <TeamBadge teamId={team.id} size={44} />
                    <div className="slot-card__copy">
                      <strong>{team.name}</strong>
                      <span className="slot-card__meta">
                        <span
                          className={`presence-dot ${owner?.connected ? 'is-online' : ''}`}
                          aria-hidden="true"
                        />
                        {isMine ? 'You' : owner?.name ?? 'CPU'}
                        {isHostTeam ? (
                          <span className="host-mark" title="Room host">
                            <Crown size={12} />
                            Host
                          </span>
                        ) : null}
                      </span>
                    </div>
                    {isMine ? (
                      <span className="slot-card__tag">Your team</span>
                    ) : !isHostTeam ? (
                      <span className="slot-card__tag slot-card__tag--muted">Ready</span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>

          <aside className="lobby-side">
            <section className="control-card card" aria-labelledby="settings-heading">
              <div className="control-card__head">
                <div>
                  <h2 id="settings-heading">Auction settings</h2>
                  <p>{isHost ? 'Set the pace, then start when ready.' : `Only ${hostName} can edit these.`}</p>
                </div>
                {isHost ? (
                  <span className="host-pill">
                    <Crown size={13} />
                    Host
                  </span>
                ) : null}
              </div>

              <SettingsPanel
                settings={room.settings}
                onChange={(patch) => void handleSettings(patch)}
                disabled={!isHost || starting}
              />

              <div className="settings-summary" aria-label="Settings summary">
                <span>
                  <Clock3 size={13} /> {formatTimer(room.settings.bidSeconds)} clock
                </span>
                <span>
                  <Coins size={13} /> +{formatMoney(room.settings.minIncrementLakh)} min step
                </span>
                <span>
                  <Sparkles size={13} /> {room.settings.cpuFill ? 'CPU rivals fill open teams' : 'Humans only'}
                </span>
                <span>
                  <Users size={13} />{' '}
                  {room.settings.overseasCap
                    ? `Max ${OVERSEAS_LIMIT} overseas`
                    : 'Overseas cap off'}
                </span>
              </div>

              {isHost ? (
                <>
                  <button
                    type="button"
                    className="btn btn-primary btn-block btn-start"
                    disabled={!canStart || starting}
                    onClick={() => void handleStart()}
                  >
                    {starting ? (
                      <LoaderCircle size={19} className="spin" />
                    ) : (
                      <Gavel size={19} />
                    )}
                    {starting ? 'Opening the bidding…' : 'Start auction'}
                  </button>
                  <p className={`start-note ${startBlocker ? 'is-blocked' : 'is-ready'}`}>
                    {startBlocker ? (
                      <>
                        <Radio size={14} />
                        {startBlocker}
                      </>
                    ) : (
                      <>
                        <Gavel size={14} />
                        Ready. {PLAYERS.length} players go under the hammer.
                      </>
                    )}
                  </p>
                </>
              ) : (
                <div className="waiting-box" role="status">
                  <span className="pulse-dot" aria-hidden="true" />
                  <div>
                    <strong>Waiting for {hostName} to start</strong>
                    <span>
                      {connectedHumans < 2
                        ? 'At least 2 connected managers are needed.'
                        : 'The auction will open for everyone at once.'}
                    </span>
                  </div>
                </div>
              )}
            </section>

            <section className="lobby-tip">
              <h3>Quick rules</h3>
              <ul>
                <li>Each bid must clear the minimum increment.</li>
                <li>Every bid resets the clock. Highest bid at zero wins the player.</li>
                <li>
                  No bids means unsold. Build {SQUAD_MIN}–{SQUAD_MAX} players
                  {room.settings.overseasCap
                    ? `, with at most ${OVERSEAS_LIMIT} overseas.`
                    : ' — the overseas cap is off.'}
                </li>
              </ul>
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
}
