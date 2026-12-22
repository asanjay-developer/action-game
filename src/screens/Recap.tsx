import { useState } from 'react';
import { Crown, LoaderCircle, RotateCcw } from 'lucide-react';
import { OVERSEAS_LIMIT, ROLE_SHORT, SQUAD_MAX } from '../../shared/constants';
import { formatMoney } from '../../shared/format';
import { PLAYER_BY_ID, isOverseasPlayer } from '../../shared/players';
import { TEAMS, TEAM_BY_ID } from '../../shared/teams';
import type { Player, StatePayload, TeamId } from '../../shared/types';
import { LeaveButton } from '../components/LeaveButton';
import { TeamBadge } from '../components/TeamBadge';
import { TopBar } from '../components/TopBar';
import type { ToastTone } from '../components/Toasts';
import { roleClass } from '../lib/format';
import { api } from '../lib/socket';

interface RecapProps {
  room: StatePayload;
  playerId: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  notify: (message: string, tone?: ToastTone) => void;
  onLeave: () => void;
}

export function Recap({ room, playerId, theme, onToggleTheme, notify, onLeave }: RecapProps) {
  const [restarting, setRestarting] = useState(false);

  const me = room.humans.find((human) => human.id === playerId);
  if (!me) return null;

  const isHost = room.hostId === playerId;
  const host = room.humans.find((human) => human.id === room.hostId);
  const myTeamId = me.teamId;
  const myTeamDef = TEAM_BY_ID[myTeamId];
  const myTeam = room.teams.find((team) => team.id === myTeamId);

  const soldCount = room.results.filter((result) => result.outcome === 'sold').length;
  const teamOrder: TeamId[] = [myTeamId, ...TEAMS.map((team) => team.id).filter((id) => id !== myTeamId)];

  const myPurchases =
    myTeam?.playerIds
      .map((id) => {
        const player = PLAYER_BY_ID[id];
        const record = room.results.find(
          (result) => result.playerId === id && result.teamId === myTeamId,
        );
        return player && record?.priceLakh != null
          ? { player, price: record.priceLakh }
          : null;
      })
      .filter((item): item is { player: Player; price: number } => item !== null) ?? [];

  const topBuy = myPurchases.reduce<{ name: string; price: number } | null>((best, item) => {
    if (!best || item.price > best.price) return { name: item.player.name, price: item.price };
    return best;
  }, null);

  async function handleRestart() {
    if (restarting) return;
    setRestarting(true);
    const res = await api.restart();
    if (!res.ok) {
      setRestarting(false);
      notify(res.message, 'error');
    }
  }

  return (
    <div className="page-shell recap-page">
      <TopBar
        theme={theme}
        onToggleTheme={onToggleTheme}
        center={
          <span className="top-pill top-pill--done">
            <span className="top-pill__label">Auction</span>
            <strong>Complete</strong>
          </span>
        }
        actions={<LeaveButton onClick={onLeave} label="Leave room" />}
      />

      <main className="recap-main">
        <header className="recap-hero">
          <div className="recap-hero__copy">
            <p className="eyebrow">
              <span className="eyebrow__dot" aria-hidden="true" />
              Hammer down · squads locked
            </p>
            <h1 className="screen-title">The final ledger.</h1>
            <p className="section-lead">
              {soldCount} players sold across {room.results.length} lots. Here's how every
              IPL 2025 franchise built its squad.
            </p>

            <div className="recap-actions">
              {isHost ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleRestart()}
                  disabled={restarting}
                >
                  {restarting ? (
                    <LoaderCircle size={18} className="spin" />
                  ) : (
                    <RotateCcw size={18} />
                  )}
                  {restarting ? 'Resetting the room…' : 'Run it back'}
                </button>
              ) : (
                <div className="waiting-box waiting-box--compact" role="status">
                  <span className="pulse-dot" aria-hidden="true" />
                  <div>
                    <strong>Waiting for {host?.name ?? 'the host'}</strong>
                    <span>They can reset the room for another auction.</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          <section className="my-summary card" aria-label="Your auction summary">
            <div className="my-summary__team">
              <TeamBadge teamId={myTeamId} size={60} />
              <div>
                <span className="mini-label">Your franchise</span>
                <h2>{myTeamDef.name}</h2>
                <p>
                  {topBuy
                    ? `Top buy: ${topBuy.name} · ${formatMoney(topBuy.price)}`
                    : 'No players bought this time.'}
                </p>
              </div>
            </div>
            <div className="my-summary__stats">
              <div>
                <span>Spent</span>
                <strong>{formatMoney(myTeam?.spentLakh ?? 0)}</strong>
              </div>
              <div>
                <span>Purse left</span>
                <strong>{formatMoney(myTeam?.purseLakh ?? 0)}</strong>
              </div>
              <div>
                <span>Squad</span>
                <strong>
                  {myTeam?.playerIds.length ?? 0}/{SQUAD_MAX}
                </strong>
              </div>
              <div>
                <span>Overseas</span>
                <strong>
                  {myTeam?.overseasCount ?? 0}
                  {room.settings.overseasCap ? `/${OVERSEAS_LIMIT}` : ''}
                </strong>
              </div>
            </div>
          </section>
        </header>

        <section className="recap-grid" aria-label="All squads">
          {teamOrder.map((teamId) => {
            const def = TEAM_BY_ID[teamId];
            const team = room.teams.find((entry) => entry.id === teamId);
            if (!team) return null;
            const isMine = teamId === myTeamId;
            const owner = team.ownerId
              ? room.humans.find((human) => human.id === team.ownerId)
              : null;
            const isHostTeam = owner?.id === room.hostId;
            const ownerLabel = isMine
              ? 'You'
              : team.ownerType === 'cpu'
                ? 'CPU'
                : team.ownerType === 'open'
                  ? 'Unclaimed'
                  : owner?.name ?? 'Manager';
            const purchases = team.playerIds
              .map((id) => {
                const player = PLAYER_BY_ID[id];
                const record = room.results.find(
                  (result) => result.playerId === id && result.teamId === teamId,
                );
                return player ? { player, price: record?.priceLakh ?? null } : null;
              })
              .filter((item): item is { player: Player; price: number | null } => item !== null);

            return (
              <article key={teamId} className={`squad-card card ${isMine ? 'is-mine' : ''}`}>
                <header className="squad-card__head">
                  <TeamBadge teamId={teamId} size={48} />
                  <div className="squad-card__title">
                    <h2>{def.name}</h2>
                    <p>
                      {isMine ? 'You' : ownerLabel}
                      {isHostTeam && !isMine ? (
                        <span className="host-mark">
                          <Crown size={12} />
                          Host
                        </span>
                      ) : null}
                    </p>
                  </div>
                  {isMine ? <span className="slot-card__tag">Your squad</span> : null}
                </header>

                <div className="squad-card__stats">
                  <div>
                    <span>Spent</span>
                    <strong>{formatMoney(team.spentLakh)}</strong>
                  </div>
                  <div>
                    <span>Purse left</span>
                    <strong>{formatMoney(team.purseLakh)}</strong>
                  </div>
                  <div>
                    <span>Players</span>
                    <strong>
                      {team.playerIds.length}/{SQUAD_MAX}
                    </strong>
                  </div>
                  <div>
                    <span>Overseas</span>
                    <strong>
                      {team.overseasCount}
                      {room.settings.overseasCap ? `/${OVERSEAS_LIMIT}` : ''}
                    </strong>
                  </div>
                </div>

                {purchases.length > 0 ? (
                  <ul className="squad-list" role="list">
                    {purchases.map(({ player: boughtPlayer, price }) => (
                      <li key={boughtPlayer.id}>
                        <span
                          className={`role-tag role-tag--${roleClass(boughtPlayer.role)}`}
                        >
                          {ROLE_SHORT[boughtPlayer.role]}
                        </span>
                        <span className="squad-list__name">{boughtPlayer.name}</span>
                        {isOverseasPlayer(boughtPlayer) ? (
                          <span className="overseas-tag" title="Overseas player">
                            OVS
                          </span>
                        ) : null}
                        <span className="squad-list__price">
                          {price !== null ? formatMoney(price) : '—'}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="empty-note">No players bought.</p>
                )}
              </article>
            );
          })}
        </section>

        <p className="recap-footnote">
          Squads are final for this auction. Any short squad was auto-filled to 18 players from
          unsold lots at base price. Run it back to shuffle the lots and start fresh.
        </p>
      </main>
    </div>
  );
}
