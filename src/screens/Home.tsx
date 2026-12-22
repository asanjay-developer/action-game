import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import {
  ArrowRight,
  Check,
  Clock3,
  Coins,
  Gavel,
  LoaderCircle,
  Radio,
  ShieldCheck,
  Sparkles,
  Timer,
  Users,
} from 'lucide-react';
import {
  DEFAULT_SETTINGS,
  MAX_HUMANS,
  OVERSEAS_LIMIT,
  ROOM_CODE_LENGTH,
  SQUAD_MAX,
  SQUAD_MIN,
  STARTING_PURSE_LAKH,
  TIMER_OPTIONS,
} from '../../shared/constants';
import { formatMoney, formatTimer } from '../../shared/format';
import { PLAYERS } from '../../shared/players';
import { TEAMS, TEAM_BY_ID } from '../../shared/teams';
import type {
  PlayerSession,
  RoomPreview,
  RoomSettings,
  StatePayload,
  TeamId,
} from '../../shared/types';
import { SettingsPanel } from '../components/SettingsPanel';
import { TeamPicker } from '../components/TeamPicker';
import { TopBar } from '../components/TopBar';
import { normalizeCodeInput } from '../lib/format';
import { loadName, saveName } from '../lib/session';
import { api } from '../lib/socket';

interface HomeProps {
  initialCode: string;
  connected: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onEnter: (session: PlayerSession, state: StatePayload) => void;
}

type Tab = 'create' | 'join';

export function Home({ initialCode, connected, theme, onToggleTheme, onEnter }: HomeProps) {
  const [tab, setTab] = useState<Tab>(initialCode ? 'join' : 'create');
  const [name, setName] = useState(loadName);

  // Create-room form
  const [createTeam, setCreateTeam] = useState<TeamId | null>(null);
  const [settings, setSettings] = useState<RoomSettings>(DEFAULT_SETTINGS);
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Join-room form
  const [code, setCode] = useState(initialCode);
  const [preview, setPreview] = useState<RoomPreview | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [joinTeam, setJoinTeam] = useState<TeamId | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const autoInspected = useRef('');

  async function inspectCode(raw: string) {
    const clean = normalizeCodeInput(raw);
    if (clean.length !== ROOM_CODE_LENGTH) {
      setPreviewError(`Enter the ${ROOM_CODE_LENGTH}-character room code.`);
      setPreview(null);
      return;
    }
    if (!connected) {
      setPreviewError("Can't reach the server. Reconnecting…");
      return;
    }
    setInspecting(true);
    setPreview(null);
    setPreviewError(null);
    setJoinError(null);
    setJoinTeam(null);
    const res = await api.inspect(clean);
    setInspecting(false);
    if (!res.ok) {
      setPreviewError(res.message);
      return;
    }
    setPreview(res.preview);
    if (!res.preview.canJoin) {
      setPreviewError(res.preview.reason ?? 'This room is not accepting new managers.');
      return;
    }
    const openTeams = TEAMS.filter((team) => !res.preview.takenTeams.includes(team.id));
    if (openTeams.length === 1) setJoinTeam(openTeams[0].id);
  }

  useEffect(() => {
    if (tab !== 'join' || !connected || !initialCode) return;
    if (autoInspected.current === initialCode) return;
    autoInspected.current = initialCode;
    void inspectCode(initialCode);
    // inspectCode intentionally reads the latest state setters; initialCode drives this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, initialCode, tab]);

  function cleanName(): string {
    return name.replace(/\s+/g, ' ').trim();
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setCreateError(null);
    const finalName = cleanName();
    if (!finalName) {
      setCreateError('Enter your name to continue.');
      return;
    }
    if (!createTeam) {
      setCreateError('Pick a franchise to manage.');
      return;
    }
    if (!connected) {
      setCreateError("Can't reach the server. Reconnecting…");
      return;
    }
    setCreating(true);
    saveName(finalName);
    const res = await api.create({ name: finalName, teamId: createTeam, settings });
    if (res.ok) {
      onEnter(res.session, res.state);
      return;
    }
    setCreating(false);
    setCreateError(res.message);
  }

  function handleCodeChange(value: string) {
    const next = normalizeCodeInput(value);
    setCode(next);
    if (next !== preview?.code) setPreview(null);
    setPreviewError(null);
    setJoinError(null);
  }

  function handleFindRoom(event: FormEvent) {
    event.preventDefault();
    void inspectCode(code);
  }

  async function handleJoin(event: FormEvent) {
    event.preventDefault();
    setJoinError(null);
    const finalName = cleanName();
    if (!finalName) {
      setJoinError('Enter your name to continue.');
      return;
    }
    if (!preview || !preview.canJoin) {
      setJoinError('Find a room first.');
      return;
    }
    if (!joinTeam) {
      setJoinError('Pick an open franchise.');
      return;
    }
    if (!connected) {
      setJoinError("Can't reach the server. Reconnecting…");
      return;
    }
    setJoining(true);
    saveName(finalName);
    const res = await api.join({ code: preview.code, name: finalName, teamId: joinTeam });
    if (res.ok) {
      onEnter(res.session, res.state);
      return;
    }
    setJoining(false);
    setJoinError(res.message);
    if (['TEAM_TAKEN', 'ROOM_STARTED', 'ROOM_FULL', 'ROOM_NOT_FOUND'].includes(res.code)) {
      void inspectCode(code);
    }
  }

  const openTeamCount = preview
    ? TEAMS.length - preview.takenTeams.length
    : TEAMS.length;
  const selectedJoinTeam = joinTeam ? TEAM_BY_ID[joinTeam] : null;

  return (
    <div className="page-shell home-page">
      <TopBar theme={theme} onToggleTheme={onToggleTheme} />

      <main className="home-main">
        <section className="hero">
          <div className="hero__copy">
            <p className="eyebrow">
              <span className="eyebrow__dot" aria-hidden="true" />
              Live multiplayer auction · IPL 2025
            </p>
            <h1 className="hero__title">
              The hammer!
              <br />
              <span>is up.</span>
            </h1>
            <p className="hero__lead">
              HI guys iam sanjay CEO of this game. This is a fan-made IPL auction game for 2025. You can create a room and invite friends to bid on players in real time, or join an existing room with a code.
            </p>

            <ul className="hero__stats" aria-label="Game at a glance">
              <li>
                <strong>{TEAMS.length}</strong>
                <span>IPL 2025 teams</span>
              </li>
              <li>
                <strong>{PLAYERS.length}</strong>
                <span>players</span>
              </li>
              <li>
                <strong>{formatMoney(STARTING_PURSE_LAKH)}</strong>
                <span>purse each</span>
              </li>
              <li>
                <strong>
                  {SQUAD_MIN}–{SQUAD_MAX}
                </strong>
                <span>players per squad</span>
              </li>
            </ul>

            <div className="hero__teams" aria-label="The ten IPL 2025 franchises">
              {TEAMS.map((team) => (
                <span
                  key={team.id}
                  className="hero-team"
                  title={team.name}
                  style={{ '--team-dot': team.primary } as CSSProperties}
                >
                  {team.shortName}
                </span>
              ))}
            </div>
          </div>

          <div className="action-card card">
            <div className="tabs" role="tablist" aria-label="Room actions">
              <button
                type="button"
                role="tab"
                id="tab-create"
                aria-selected={tab === 'create'}
                aria-controls="panel-create"
                className={`tab ${tab === 'create' ? 'is-active' : ''}`}
                onClick={() => setTab('create')}
              >
                Create a room
              </button>
              <button
                type="button"
                role="tab"
                id="tab-join"
                aria-selected={tab === 'join'}
                aria-controls="panel-join"
                className={`tab ${tab === 'join' ? 'is-active' : ''}`}
                onClick={() => setTab('join')}
              >
                Join with code
              </button>
            </div>

            {tab === 'create' ? (
              <form
                id="panel-create"
                role="tabpanel"
                aria-labelledby="tab-create"
                className="action-form"
                onSubmit={handleCreate}
                noValidate
              >
                <div className="field">
                  <label htmlFor="create-name">Your name</label>
                  <input
                    id="create-name"
                    className="input"
                    type="text"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="e.g. Arjun"
                    maxLength={18}
                    autoComplete="nickname"
                    autoCapitalize="words"
                    enterKeyHint="next"
                  />
                </div>

                <div className="field">
                  <div className="field__head">
                    <span className="field__label" id="create-team-label">
                      Pick your franchise
                    </span>
                    <span className="field__hint">You can switch in the lobby</span>
                  </div>
                  <TeamPicker value={createTeam} onChange={setCreateTeam} />
                </div>

                <div className="field">
                  <div className="field__head">
                    <span className="field__label">Auction settings</span>
                    <span className="field__hint">Locked once you start</span>
                  </div>
                  <SettingsPanel settings={settings} onChange={(patch) => setSettings((prev) => ({ ...prev, ...patch }))} />
                </div>

                {createError ? (
                  <p className="form-error" role="alert">
                    {createError}
                  </p>
                ) : null}

                <button type="submit" className="btn btn-primary btn-block" disabled={creating || !connected}>
                  {creating ? (
                    <LoaderCircle size={18} className="spin" />
                  ) : (
                    <Gavel size={18} />
                  )}
                  {creating ? 'Opening your room…' : connected ? 'Open auction room' : 'Connecting…'}
                </button>
                <p className="form-note">
                  <ShieldCheck size={14} />
                  You'll get a room code and invite link to share with friends.
                </p>
              </form>
            ) : (
              <div
                id="panel-join"
                role="tabpanel"
                aria-labelledby="tab-join"
                className="action-form"
              >
                <form className="join-lookup" onSubmit={handleFindRoom} noValidate>
                  <label htmlFor="join-code" className="field__label">
                    Room code
                  </label>
                  <div className="join-lookup__row">
                    <input
                      id="join-code"
                      className="input input--code"
                      type="text"
                      value={code}
                      onChange={(event) => handleCodeChange(event.target.value)}
                      placeholder="ABC12"
                      maxLength={ROOM_CODE_LENGTH}
                      autoComplete="off"
                      autoCapitalize="characters"
                      autoCorrect="off"
                      spellCheck={false}
                      inputMode="text"
                      aria-describedby="join-code-hint"
                    />
                    <button
                      type="submit"
                      className="btn btn-secondary"
                      disabled={inspecting || code.length !== ROOM_CODE_LENGTH || !connected}
                    >
                      {inspecting ? <LoaderCircle size={17} className="spin" /> : <ArrowRight size={17} />}
                      {preview ? 'Find again' : 'Find room'}
                    </button>
                  </div>
                  <p id="join-code-hint" className="field__hint">
                    Five letters and numbers. Case doesn't matter.
                  </p>
                </form>

                {previewError ? (
                  <p className="form-error" role="alert">
                    {previewError}
                  </p>
                ) : null}

                {preview ? (
                  <>
                    <div className={`room-preview ${preview.canJoin ? '' : 'is-closed'}`}>
                      <div className="room-preview__top">
                        <span className="room-preview__badge" aria-hidden="true">
                          {preview.canJoin ? <Check size={15} strokeWidth={3} /> : <Radio size={15} />}
                        </span>
                        <div>
                          <strong>Room {preview.code}</strong>
                          <p>
                            Hosted by {preview.hostName} · {preview.humanCount}/{MAX_HUMANS} managers
                          </p>
                        </div>
                      </div>
                      <div className="room-preview__chips">
                        <span>
                          <Clock3 size={13} /> {formatTimer(preview.settings.bidSeconds)} clock
                        </span>
                        <span>
                          <Coins size={13} /> +{formatMoney(preview.settings.minIncrementLakh)} step
                        </span>
                        <span>
                          <Sparkles size={13} /> {preview.settings.cpuFill ? 'CPU rivals on' : 'CPU rivals off'}
                        </span>
                        <span>
                          <ShieldCheck size={13} />{' '}
                          {preview.settings.overseasCap
                            ? `Max ${OVERSEAS_LIMIT} overseas`
                            : 'Overseas cap off'}
                        </span>
                      </div>
                    </div>

                    {preview.canJoin ? (
                      <form className="join-form" onSubmit={handleJoin} noValidate>
                        <div className="field">
                          <label htmlFor="join-name">Your name</label>
                          <input
                            id="join-name"
                            className="input"
                            type="text"
                            value={name}
                            onChange={(event) => setName(event.target.value)}
                            placeholder="e.g. Meera"
                            maxLength={18}
                            autoComplete="nickname"
                            autoCapitalize="words"
                          />
                        </div>

                        <div className="field">
                          <div className="field__head">
                            <span className="field__label">Choose an open franchise</span>
                            <span className="field__hint">{openTeamCount} left</span>
                          </div>
                          <TeamPicker
                            value={joinTeam}
                            onChange={setJoinTeam}
                            taken={preview.takenTeams}
                          />
                        </div>

                        {joinError ? (
                          <p className="form-error" role="alert">
                            {joinError}
                          </p>
                        ) : null}

                        <button
                          type="submit"
                          className="btn btn-primary btn-block"
                          disabled={joining || !joinTeam || !connected}
                        >
                          {joining ? (
                            <LoaderCircle size={18} className="spin" />
                          ) : (
                            <Users size={18} />
                          )}
                          {joining
                            ? 'Taking your seat…'
                            : selectedJoinTeam
                              ? `Join as ${selectedJoinTeam.shortName}`
                              : 'Pick a team to join'}
                        </button>
                      </form>
                    ) : null}
                  </>
                ) : !previewError ? (
                  <div className="join-empty">
                    <span className="join-empty__icon" aria-hidden="true">
                      <Users size={20} />
                    </span>
                    <p>
                      Got a code from a friend? Enter it above to see the room, then claim one of
                      the open teams.
                    </p>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </section>

        <section className="rules" aria-label="How the auction works">
          <article className="rule">
            <span className="rule__num">01</span>
            <div className="rule__icon" aria-hidden="true">
              <Users size={19} />
            </div>
            <h2>Fill the room</h2>
            <p>
              Two managers is enough to start. Empty seats become CPU rivals, or invite all ten
              friends for a full human table.
            </p>
          </article>
          <article className="rule">
            <span className="rule__num">02</span>
            <div className="rule__icon" aria-hidden="true">
              <Timer size={19} />
            </div>
            <h2>Bid. Reset. Repeat.</h2>
            <p>
              Every raise clears the minimum increment and puts the clock back to full. Wait too
              long and the hammer falls on the top bid.
            </p>
          </article>
          <article className="rule">
            <span className="rule__num">03</span>
            <div className="rule__icon" aria-hidden="true">
              <Gavel size={19} />
            </div>
            <h2>Sold or unsold</h2>
            <p>
              No bids before zero means unsold. Otherwise the leader wins the player. Build an{' '}
              {SQUAD_MIN}–{SQUAD_MAX} player squad from {formatMoney(STARTING_PURSE_LAKH)}. The host
              can cap overseas players at {OVERSEAS_LIMIT} (on by default) and set the clock to 1,
              3 or 5 minutes.
            </p>
          </article>
        </section>
      </main>

      <footer className="site-footer">
        <p>
          Fan-made, unofficial game. Not affiliated with the IPL, BCCI, or any franchise. Team
          names and colours are used for identification only.
        </p>
        <p className="site-footer__meta">
          {PLAYERS.length} players · {TEAMS.length} teams ·{' '}
          {TIMER_OPTIONS.map((seconds) => formatTimer(seconds)).join(' / ')} clocks
        </p>
      </footer>
    </div>
  );
}
