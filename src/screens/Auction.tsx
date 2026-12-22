import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  Check,
  Copy,
  Gavel,
  LoaderCircle,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import {
  OVERSEAS_LIMIT,
  ROLE_SHORT,
  SQUAD_MAX,
  SQUAD_MIN,
  minSquadReserveLakh,
} from '../../shared/constants';
import { formatBid, formatMoney } from '../../shared/format';
import { PLAYER_BY_ID, isOverseasPlayer } from '../../shared/players';
import { minimumSquadSupplyAvailable } from '../../shared/rules';
import { TEAM_BY_ID, TEAM_IDS } from '../../shared/teams';
import type { FeedEntry, Player, StatePayload } from '../../shared/types';
import { LeaveButton } from '../components/LeaveButton';
import { SlotMeter } from '../components/SlotMeter';
import { TeamBadge } from '../components/TeamBadge';
import { TopBar } from '../components/TopBar';
import type { ToastTone } from '../components/Toasts';
import { copyText, initialsOf, roleClass } from '../lib/format';
import { api } from '../lib/socket';

interface AuctionProps {
  room: StatePayload;
  playerId: string;
  connected: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  notify: (message: string, tone?: ToastTone) => void;
  onLeave: () => void;
}

const RING_CIRCUMFERENCE = 2 * Math.PI * 42;

function useRemaining(
  endsAt: number | null | undefined,
  offset: number,
  active: boolean,
): number {
  const compute = useCallback(
    () => (active && endsAt ? Math.max(0, endsAt - (Date.now() + offset)) : 0),
    [active, endsAt, offset],
  );
  const [remaining, setRemaining] = useState(compute);

  useEffect(() => {
    setRemaining(compute());
    if (!active || !endsAt) return;
    const timer = window.setInterval(() => setRemaining(compute()), 80);
    return () => window.clearInterval(timer);
  }, [active, compute, endsAt]);

  return remaining;
}

interface FeedRowProps {
  entry: FeedEntry;
  room: StatePayload;
  playerId: string;
}

function FeedRow({ entry, room, playerId }: FeedRowProps) {
  if (entry.kind === 'info') {
    return (
      <li className="feed-item feed-item--info">
        <Sparkles size={14} aria-hidden="true" />
        <p>{entry.message}</p>
      </li>
    );
  }

  const entryPlayer = PLAYER_BY_ID[entry.playerId];

  if (entry.kind === 'bid') {
    const teamDef = TEAM_BY_ID[entry.teamId];
    const team = room.teams.find((item) => item.id === entry.teamId);
    const isMine = team?.ownerId === playerId;
    const ownerLabel = isMine
      ? 'You'
      : team?.ownerType === 'cpu'
        ? 'CPU'
        : team?.ownerName ?? teamDef.shortName;
    return (
      <li className={`feed-item ${isMine ? 'is-mine' : ''}`}>
        <TeamBadge teamId={entry.teamId} size={28} />
        <div className="feed-item__body">
          <p>
            <strong>{teamDef.shortName}</strong> <span className="feed-verb">bid</span>{' '}
            <b>{formatBid(entry.amountLakh)}</b>
          </p>
          <p className="feed-item__sub">
            {entryPlayer?.name ?? 'Player'} · {ownerLabel}
          </p>
        </div>
      </li>
    );
  }

  const sold = entry.outcome === 'sold';
  const soldTeam = entry.teamId ? TEAM_BY_ID[entry.teamId] : null;
  return (
    <li className={`feed-item feed-item--result ${sold ? 'is-sold' : 'is-unsold'}`}>
      {sold && entry.teamId ? (
        <TeamBadge teamId={entry.teamId} size={28} />
      ) : (
        <span className="feed-x" aria-hidden="true">
          <X size={14} strokeWidth={2.6} />
        </span>
      )}
      <div className="feed-item__body">
        <p>
          <strong className="feed-stamp">{sold ? 'SOLD' : 'UNSOLD'}</strong>
          {sold && entry.amountLakh !== null ? <b>{formatBid(entry.amountLakh)}</b> : null}
        </p>
        <p className="feed-item__sub">
          {entryPlayer?.name ?? 'Player'}
          {sold && soldTeam ? (
            <>
              {' '}
              <span aria-hidden="true">→</span> {soldTeam.shortName}
            </>
          ) : (
            ' · no bids'
          )}
        </p>
      </div>
    </li>
  );
}

export function Auction({
  room,
  playerId,
  connected,
  theme,
  onToggleTheme,
  notify,
  onLeave,
}: AuctionProps) {
  const [pendingBid, setPendingBid] = useState(false);
  const inFlight = useRef(false);

  // Re-anchor the clock to the server's timestamp each time a fresh snapshot arrives.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const offset = useMemo(() => room.serverNow - Date.now(), [room]);

  const lot = room.lot;
  const player = lot ? PLAYER_BY_ID[lot.playerId] : undefined;
  const result = lot?.result ?? null;
  const increment = room.settings.minIncrementLakh;
  const ending = Boolean(lot && !result);
  const remaining = useRemaining(lot?.endsAt, offset, ending);

  const myTeam = room.teams.find((team) => team.ownerId === playerId);
  const leaderTeam = lot?.leaderTeamId
    ? room.teams.find((team) => team.id === lot.leaderTeamId)
    : undefined;
  const leaderIsMe = Boolean(myTeam && leaderTeam && myTeam.id === leaderTeam.id);
  const nextBid = lot
    ? lot.currentBidLakh === null
      ? lot.basePriceLakh
      : lot.currentBidLakh + increment
    : 0;
  const bidAmount = lot ? lot.currentBidLakh ?? lot.basePriceLakh : 0;
  const isLeading = leaderIsMe;
  const squadFull = Boolean(myTeam && myTeam.playerIds.length >= SQUAD_MAX);
  const overseasFull = Boolean(
    myTeam &&
      room.settings.overseasCap &&
      player &&
      isOverseasPlayer(player) &&
      myTeam.overseasCount >= OVERSEAS_LIMIT,
  );
  const reserve = myTeam ? minSquadReserveLakh(myTeam.playerIds.length) : 0;
  const supplyBlocked = Boolean(
    lot &&
      player &&
      myTeam &&
      !minimumSquadSupplyAvailable(
        room.teams,
        room.teams.findIndex((team) => team.id === myTeam.id),
        player,
        room.settings.overseasCap,
      ),
  );
  const purseTooLow = Boolean(!myTeam || myTeam.purseLakh < nextBid);
  const reserveBlocked = Boolean(myTeam && !purseTooLow && myTeam.purseLakh - nextBid < reserve);
  const lowPurse = purseTooLow || reserveBlocked;
  const timeUp = !ending || remaining <= 0;
  const canBid = Boolean(
    lot &&
      connected &&
      !result &&
      !timeUp &&
      myTeam &&
      !pendingBid &&
      !isLeading &&
      !squadFull &&
      !overseasFull &&
      !supplyBlocked &&
      !lowPurse,
  );

  let blockReason: string | null = null;
  if (!connected) blockReason = 'Reconnecting…';
  else if (pendingBid) blockReason = 'Placing bid…';
  else if (isLeading) blockReason = "You're the top bidder";
  else if (overseasFull) blockReason = `Overseas quota full (${OVERSEAS_LIMIT}/${OVERSEAS_LIMIT})`;
  else if (squadFull) blockReason = `Squad full (${SQUAD_MAX}/${SQUAD_MAX})`;
  else if (supplyBlocked) blockReason = `Players reserved for ${SQUAD_MIN}-player minimum squads`;
  else if (purseTooLow) blockReason = 'Not enough purse';
  else if (reserveBlocked) blockReason = `Purse reserved for ${SQUAD_MIN}-player minimum`;
  else if (timeUp) blockReason = 'Hammer falling…';

  const latestCanBid = useRef(canBid);
  latestCanBid.current = canBid;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  const placeBid = useCallback(async () => {
    if (inFlight.current || !latestCanBid.current) return;
    inFlight.current = true;
    setPendingBid(true);
    const res = await api.bid();
    inFlight.current = false;
    setPendingBid(false);
    if (!res.ok) {
      notifyRef.current(res.message, res.code === 'LOT_CLOSED' ? 'info' : 'error');
      return;
    }
    if (typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(12);
      } catch {
        // Vibration is a nice-to-have only.
      }
    }
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          target.closest('input, textarea, select, button, a, [contenteditable="true"]'))
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key !== ' ' && key !== 'spacebar' && key !== 'b') return;
      if (!latestCanBid.current) return;
      event.preventDefault();
      void placeBid();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [placeBid]);

  async function handleCopyCode() {
    const copied = await copyText(room.code);
    notify(
      copied ? `Room code ${room.code} copied.` : "Couldn't copy the code automatically.",
      copied ? 'success' : 'error',
    );
  }

  if (!lot || !player) {
    return (
      <div className="page-shell auction-page">
        <TopBar
          theme={theme}
          onToggleTheme={onToggleTheme}
          actions={<LeaveButton onClick={onLeave} />}
        />
        <main className="center-state">
          <LoaderCircle size={22} className="spin" />
          <p>Setting up the next lot…</p>
        </main>
      </div>
    );
  }

  const timeLeftSec = Math.ceil(remaining / 1000);
  const clockText =
    timeLeftSec >= 60
      ? `${Math.floor(timeLeftSec / 60)}:${String(timeLeftSec % 60).padStart(2, '0')}`
      : String(timeLeftSec);
  const clockUnit = timeLeftSec >= 60 ? 'min' : 'sec';
  const progress = ending
    ? Math.max(0, Math.min(1, remaining / (room.settings.bidSeconds * 1000)))
    : 0;
  const timerWarning = ending && remaining <= 10_000;
  const isMarquee = player.group === 'Marquee';
  const winningTeam = result?.teamId
    ? room.teams.find((team) => team.id === result.teamId)
    : undefined;
  const winningOwner = winningTeam?.ownerId
    ? room.humans.find((human) => human.id === winningTeam.ownerId)
    : null;
  const winningLine =
    winningTeam && result?.priceLakh !== null && result?.priceLakh !== undefined
      ? winningTeam.id === myTeam?.id
        ? 'You won it for'
        : winningTeam.ownerType === 'cpu'
          ? 'CPU won it for'
          : `${winningOwner?.name ?? 'Rival'} won it for`
      : '';

  const bidButtonText = pendingBid
    ? 'Placing bid…'
    : canBid
      ? `Bid ${formatBid(nextBid)}`
      : blockReason ?? 'Bid unavailable';

  let mobileButtonText = 'Bid';
  if (pendingBid) mobileButtonText = 'Bidding…';
  else if (isLeading) mobileButtonText = 'Leading';
  else if (!connected) mobileButtonText = 'Offline';
  else if (overseasFull) mobileButtonText = 'Overseas full';
  else if (squadFull) mobileButtonText = 'Squad full';
  else if (supplyBlocked) mobileButtonText = 'Reserved';
  else if (lowPurse) mobileButtonText = 'Low purse';
  else if (timeUp) mobileButtonText = 'Closed';

  const mobileInfoLabel = isLeading
    ? "You're leading"
    : lot.currentBidLakh === null
      ? 'Opening bid'
      : 'Next bid';
  const mobileInfoAmount = isLeading ? formatBid(bidAmount) : formatBid(nextBid);
  const mobileInfoSub = isLeading
    ? 'Top bid is yours'
    : blockReason ?? `Min step +${formatMoney(increment)}`;

  const announcement = result
    ? result.outcome === 'sold' && winningTeam && result.priceLakh !== null
      ? `${player.name} sold to ${TEAM_BY_ID[winningTeam.id].name} for ${formatBid(result.priceLakh)}.`
      : `${player.name} goes unsold.`
    : leaderTeam
      ? `Current bid ${formatBid(bidAmount)} by ${TEAM_BY_ID[leaderTeam.id].name}.`
      : `No bids yet. Base price ${formatBid(lot.basePriceLakh)}.`;

  const visibleFeed = room.feed.slice(-40).reverse();
  const myBuys =
    myTeam?.playerIds
      .map((id) => {
        const boughtPlayer = PLAYER_BY_ID[id];
        const record = room.results.find(
          (entry) => entry.playerId === id && entry.teamId === myTeam.id,
        );
        return boughtPlayer ? { player: boughtPlayer, price: record?.priceLakh ?? null } : null;
      })
      .filter((item): item is { player: Player; price: number | null } => item !== null) ?? [];

  return (
    <div className="page-shell auction-page">
      <TopBar
        theme={theme}
        onToggleTheme={onToggleTheme}
        center={
          <span
            className={`top-pill ${
              result ? `top-pill--${result.outcome}` : 'top-pill--live'
            }`}
          >
            {!result ? <span className="live-dot" aria-hidden="true" /> : null}
            <span className="top-pill__label">
              {result ? (result.outcome === 'sold' ? 'Sold' : 'Unsold') : 'Lot'}
            </span>
            <strong>
              {lot.index + 1}
              <span>/{lot.total}</span>
            </strong>
          </span>
        }
        actions={
          <>
            <button
              type="button"
              className="icon-btn icon-btn--code"
              onClick={() => void handleCopyCode()}
              aria-label={`Copy room code ${room.code}`}
              title={`Room code ${room.code} — tap to copy`}
            >
              <Copy size={15} />
              <span>{room.code}</span>
            </button>
            <LeaveButton onClick={onLeave} label="Leave auction" />
          </>
        }
      />

      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      <main className="auction-layout">
        <aside className="franchise-panel card" aria-label="Franchise purses and squad slots">
          <div className="franchise-panel__head">
            <h2>Franchises</h2>
            <span>Purse · squad</span>
          </div>
          <ul className="franchise-list" role="list">
            {TEAM_IDS.map((teamId) => {
              const def = TEAM_BY_ID[teamId];
              const team = room.teams.find((entry) => entry.id === teamId);
              if (!team) return null;
              const owner = team.ownerId
                ? room.humans.find((human) => human.id === team.ownerId)
                : null;
              const isMine = owner?.id === playerId;
              const isLeader = lot.leaderTeamId === teamId;
              const ownerText = isMine
                ? 'You'
                : team.ownerType === 'cpu'
                  ? 'CPU'
                  : owner?.name ?? 'Open';
              const offline = Boolean(owner && !owner.connected);
              return (
                <li
                  key={teamId}
                  className={`franchise-row ${isMine ? 'is-mine' : ''} ${
                    isLeader ? 'is-leading' : ''
                  }`}
                >
                  <TeamBadge teamId={teamId} size={36} />
                  <div className="franchise-row__info">
                    <div className="franchise-row__name">
                      <strong>{def.shortName}</strong>
                      {isLeader ? (
                        <span className="lead-mark" title="Top bidder">
                          <Gavel size={11} />
                        </span>
                      ) : null}
                    </div>
                    <span className={`franchise-row__owner ${offline ? 'is-offline' : ''}`}>
                      {ownerText}
                      {offline ? ' · away' : ''}
                    </span>
                  </div>
                  <div className="franchise-row__money">
                    <strong>{formatMoney(team.purseLakh)}</strong>
                    <SlotMeter count={team.playerIds.length} color={def.primary} />
                  </div>
                </li>
              );
            })}
          </ul>
        </aside>

        <section
          className={`stage-card card role-${roleClass(player.role)} ${
            isMarquee ? 'is-marquee' : ''
          } ${result ? `is-${result.outcome}` : ''}`}
          style={
            {
              '--stage-team': leaderTeam ? TEAM_BY_ID[leaderTeam.id].primary : 'var(--accent)',
            } as CSSProperties
          }
          aria-labelledby="lot-player-name"
        >
          <span className="stage-watermark" aria-hidden="true">
            {initialsOf(player.name)}
          </span>

          <header className="stage-head">
            <div className="stage-chips">
              <span className={`chip ${isMarquee ? 'chip--gold' : ''}`}>
                {isMarquee ? <Star size={12} fill="currentColor" /> : null}
                {player.group.toUpperCase()}
              </span>
              <span className="chip chip--ghost">{ROLE_SHORT[player.role]}</span>
              {isOverseasPlayer(player) ? (
                <span className="chip chip--overseas">OVERSEAS</span>
              ) : null}
            </div>
            <span className="stage-country">
              {player.country} <span aria-hidden="true">·</span> {player.countryName}
            </span>
          </header>

          <div className="stage-player">
            <p className="stage-kicker">On the block</p>
            <h1 id="lot-player-name" className="stage-name">
              {player.name}
            </h1>
            <p className="stage-role">{player.role}</p>
          </div>

          {result ? (
            <div
              className={`result-zone result-zone--${result.outcome}`}
              role="status"
              aria-live="polite"
            >
              <div className="result-stamp">
                {result.outcome === 'sold' ? 'SOLD' : 'UNSOLD'}
              </div>
              <div className="result-detail">
                {result.outcome === 'sold' && result.teamId && result.priceLakh !== null ? (
                  <div className="result-winner">
                    <TeamBadge teamId={result.teamId} size={46} />
                    <div>
                      <strong>{TEAM_BY_ID[result.teamId].name}</strong>
                      <span>
                        {winningLine} <b>{formatBid(result.priceLakh)}</b>
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="result-winner result-winner--unsold">
                    <div>
                      <strong>No bids at base price</strong>
                      <span>
                        {player.name} goes unsold at {formatBid(lot.basePriceLakh)}.
                      </span>
                    </div>
                  </div>
                )}
                <p className="result-next">
                  <span className="pulse-dot" aria-hidden="true" />
                  Next lot coming up…
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="bid-zone">
                <div className="bid-main">
                  <span className="bid-label">
                    {lot.currentBidLakh === null ? 'Opening price' : 'Current bid'}
                  </span>
                  <div className="bid-amount">{formatBid(bidAmount)}</div>
                  <div className={`bid-leader ${leaderTeam ? '' : 'is-empty'}`}>
                    {leaderTeam ? (
                      <>
                        <TeamBadge teamId={leaderTeam.id} size={24} />
                        <span className="bid-leader__team">{TEAM_BY_ID[leaderTeam.id].name}</span>
                        {isLeading ? (
                          <span className="tag tag--you">You</span>
                        ) : leaderTeam.ownerType === 'cpu' ? (
                          <span className="tag">CPU</span>
                        ) : null}
                      </>
                    ) : (
                      <span className="bid-waiting">
                        No bids yet — the floor is open at base price.
                      </span>
                    )}
                  </div>
                </div>

                <div
                  className={`timer ${timerWarning ? 'is-warning' : ''}`}
                  role="timer"
                  aria-label={`${timeLeftSec} seconds remaining`}
                >
                  <svg viewBox="0 0 96 96" aria-hidden="true">
                    <circle className="timer__track" cx="48" cy="48" r="42" />
                    <circle
                      className="timer__progress"
                      cx="48"
                      cy="48"
                      r="42"
                      style={{ strokeDashoffset: RING_CIRCUMFERENCE * (1 - progress) }}
                    />
                  </svg>
                  <div className="timer__readout">
                    <span
                      className={`timer__num ${timeLeftSec >= 60 ? 'timer__num--clock' : ''}`}
                    >
                      {clockText}
                    </span>
                    <span className="timer__unit">{clockUnit}</span>
                  </div>
                </div>
              </div>

              <footer className="stage-foot">
                <div className="stage-foot__meta">
                  <span>
                    Base <b>{formatBid(lot.basePriceLakh)}</b>
                  </span>
                  <span>
                    Min step <b>+{formatMoney(increment)}</b>
                  </span>
                </div>
                <div className="desktop-bid">
                  <button
                    type="button"
                    className="btn btn-primary bid-btn"
                    disabled={!canBid}
                    onClick={() => void placeBid()}
                    aria-label={bidButtonText}
                  >
                    {pendingBid ? (
                      <LoaderCircle size={19} className="spin" />
                    ) : isLeading ? (
                      <Check size={19} />
                    ) : (
                      <Gavel size={19} />
                    )}
                    {bidButtonText}
                  </button>
                  <p className="bid-hint">
                    {canBid ? (
                      <>
                        or press <kbd>Space</kbd>
                      </>
                    ) : isLeading ? (
                      'Sit tight — the hammer is in your favour.'
                    ) : timeUp ? (
                      'Bidding is closed for this lot.'
                    ) : (
                      'You cannot bid on this lot right now.'
                    )}
                  </p>
                </div>
              </footer>
            </>
          )}
        </section>

        <aside className="right-col">
          <section className="feed-panel card" aria-labelledby="feed-heading">
            <header className="panel-head">
              <h2 id="feed-heading">Live bids</h2>
              <span className="live-tag">
                <span className="live-dot" aria-hidden="true" />
                Live
              </span>
            </header>
            <ol className="feed-list" role="list">
              {visibleFeed.map((entry) => (
                <FeedRow key={entry.id} entry={entry} room={room} playerId={playerId} />
              ))}
            </ol>
          </section>

          <section className="squad-panel card" aria-labelledby="squad-heading">
            <header className="panel-head">
              <h2 id="squad-heading">Your squad</h2>
              {myTeam ? (
                <span className="squad-panel__meta">
                  {myTeam.playerIds.length}/{SQUAD_MAX} ·{' '}
                  {room.settings.overseasCap
                    ? `${myTeam.overseasCount}/${OVERSEAS_LIMIT} OVS`
                    : `${myTeam.overseasCount} OVS`}{' '}
                  · {formatMoney(myTeam.purseLakh)} left
                </span>
              ) : null}
            </header>
            {myBuys.length > 0 ? (
              <ul className="squad-mini" role="list">
                {myBuys.map(({ player: boughtPlayer, price }) => (
                  <li key={boughtPlayer.id}>
                    <span className={`role-tag role-tag--${roleClass(boughtPlayer.role)}`}>
                      {ROLE_SHORT[boughtPlayer.role]}
                    </span>
                    <span className="squad-mini__name">{boughtPlayer.name}</span>
                    {isOverseasPlayer(boughtPlayer) ? (
                      <span className="overseas-tag" title="Overseas player">
                        OVS
                      </span>
                    ) : null}
                    <span className="squad-mini__price">
                      {price !== null ? formatMoney(price) : '—'}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty-note">
                No buys yet. Your first winning bid will show up here.
              </p>
            )}
          </section>
        </aside>
      </main>

      <div className={`mobile-bidbar ${result ? 'is-result' : ''}`}>
        {result ? (
          <div className={`mobile-result mobile-result--${result.outcome}`}>
            <span className="mobile-result__stamp">
              {result.outcome === 'sold' ? 'SOLD' : 'UNSOLD'}
            </span>
            <span className="mobile-result__text">
              {result.outcome === 'sold' && result.teamId && result.priceLakh !== null ? (
                <>
                  <strong>
                    {TEAM_BY_ID[result.teamId].shortName} · {formatBid(result.priceLakh)}
                  </strong>
                  <small>
                    {result.teamId === myTeam?.id
                      ? 'You won the player'
                      : `${player.name} is sold`}
                  </small>
                </>
              ) : (
                <>
                  <strong>{player.name}</strong>
                  <small>No bids at base price</small>
                </>
              )}
            </span>
          </div>
        ) : (
          <>
            <div className="mobile-bidbar__info">
              <span className="mobile-bidbar__label">{mobileInfoLabel}</span>
              <strong className="mobile-bidbar__amount">{mobileInfoAmount}</strong>
              <small>{mobileInfoSub}</small>
            </div>
            <button
              type="button"
              className="btn btn-primary mobile-bidbar__btn"
              disabled={!canBid}
              onClick={() => void placeBid()}
              aria-label={bidButtonText}
            >
              {pendingBid ? (
                <LoaderCircle size={18} className="spin" />
              ) : isLeading ? (
                <Check size={18} />
              ) : (
                <Gavel size={18} />
              )}
              {mobileButtonText}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
