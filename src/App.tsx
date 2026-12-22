import { useCallback, useEffect, useRef, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { Toasts, type ToastItem, type ToastTone } from './components/Toasts';
import { normalizeCodeInput, setRoomInUrl } from './lib/format';
import {
  clearSession,
  loadSession,
  saveSession,
  storeTheme,
} from './lib/session';
import { api, socket } from './lib/socket';
import { Auction } from './screens/Auction';
import { Home } from './screens/Home';
import { Lobby } from './screens/Lobby';
import { Recap } from './screens/Recap';
import { ResumeGate } from './screens/ResumeGate';
import type { PlayerSession, StatePayload } from '../shared/types';

type Theme = 'light' | 'dark';

function readInitialCode(): string {
  const raw = new URLSearchParams(window.location.search).get('room');
  if (!raw) return '';
  const clean = normalizeCodeInput(raw);
  return clean.length === 5 ? clean : '';
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  );
  // A fresh invite link for a different room takes priority over an older stored session.
  const [initialInvite] = useState(readInitialCode);
  const [session, setSession] = useState<PlayerSession | null>(() => {
    const stored = loadSession();
    if (stored && initialInvite && stored.code !== initialInvite) {
      clearSession();
      return null;
    }
    return stored;
  });
  const sessionRef = useRef<PlayerSession | null>(session);
  const [room, setRoom] = useState<StatePayload | null>(null);
  const roomRef = useRef<StatePayload | null>(room);
  roomRef.current = room;
  const [inviteCode, setInviteCode] = useState(initialInvite);
  const [connected, setConnected] = useState(socket.connected);
  const [resuming, setResuming] = useState(Boolean(session));
  const [resumeFailed, setResumeFailed] = useState(false);
  const resumingRef = useRef(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeq = useRef(0);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#0d0f13' : '#f3efe6');
    storeTheme(theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((current) => (current === 'dark' ? 'light' : 'dark'));
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback((message: string, tone: ToastTone = 'info') => {
    toastSeq.current += 1;
    const id = toastSeq.current;
    setToasts((current) => [...current.slice(-2), { id, message, tone }]);
    window.setTimeout(
      () => {
        setToasts((current) => current.filter((toast) => toast.id !== id));
      },
      tone === 'error' ? 5_000 : 3_600,
    );
  }, []);

  const applySession = useCallback((next: PlayerSession, state: StatePayload) => {
    sessionRef.current = next;
    saveSession(next);
    setSession(next);
    setRoom(state);
    setInviteCode('');
    setResuming(false);
    setResumeFailed(false);
    setRoomInUrl(next.code);
  }, []);

  const clearLocal = useCallback((clearUrl: boolean) => {
    sessionRef.current = null;
    clearSession();
    setSession(null);
    setRoom(null);
    setInviteCode('');
    setResuming(false);
    setResumeFailed(false);
    if (clearUrl) setRoomInUrl(null);
  }, []);

  const attemptResume = useCallback(
    async (stored: PlayerSession) => {
      if (resumingRef.current) return;
      resumingRef.current = true;
      setResuming(true);
      setResumeFailed(false);
      const res = await api.resume(stored);
      resumingRef.current = false;

      const current = sessionRef.current;
      if (!current || current.token !== stored.token || current.playerId !== stored.playerId) {
        // The user left (or switched rooms) while the resume call was in flight.
        if (res.ok && !current) void api.leave();
        return;
      }

      if (res.ok) {
        applySession(res.session, res.state);
        return;
      }

      if (res.code === 'ROOM_NOT_FOUND' || res.code === 'BAD_REQUEST') {
        clearLocal(true);
        notify(res.message, 'info');
      } else {
        setResuming(false);
        setResumeFailed(true);
      }
    },
    [applySession, clearLocal, notify],
  );

  useEffect(() => {
    function handleConnect() {
      setConnected(true);
      const stored = sessionRef.current;
      if (stored) void attemptResume(stored);
    }

    function handleDisconnect() {
      setConnected(false);
    }

    function handleState(payload: StatePayload) {
      const current = sessionRef.current;
      if (!current || payload.code !== current.code) return;
      setRoom(payload);
    }

    function handleClosed(payload: { message: string }) {
      if (!sessionRef.current) return;
      clearLocal(true);
      notify(payload.message, 'info');
    }

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('state', handleState);
    socket.on('room:closed', handleClosed);
    setConnected(socket.connected);
    if (socket.connected) handleConnect();

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('state', handleState);
      socket.off('room:closed', handleClosed);
    };
  }, [attemptResume, clearLocal, notify]);

  const handleEnter = useCallback(
    (nextSession: PlayerSession, state: StatePayload) => {
      applySession(nextSession, state);
    },
    [applySession],
  );

  const handleLeave = useCallback(async () => {
    const currentRoom = roomRef.current;
    if (currentRoom?.phase === 'auction') {
      const confirmed = window.confirm(
        'Leave the auction? The CPU will take over your team and your squad stays in the room.',
      );
      if (!confirmed) return;
    }
    await api.leave();
    clearLocal(true);
  }, [clearLocal]);

  const handleResumeRetry = useCallback(() => {
    const stored = sessionRef.current;
    if (stored) void attemptResume(stored);
  }, [attemptResume]);

  const handleResumeLeave = useCallback(() => {
    void api.leave();
    clearLocal(true);
  }, [clearLocal]);

  const me = room && session ? room.humans.find((human) => human.id === session.playerId) : undefined;

  let content;
  if (session && (!room || !me)) {
    content = (
      <ResumeGate
        theme={theme}
        onToggleTheme={toggleTheme}
        code={session.code}
        connected={connected}
        resuming={resuming || !resumeFailed}
        failed={resumeFailed}
        onRetry={handleResumeRetry}
        onLeave={handleResumeLeave}
      />
    );
  } else if (!session || !room) {
    content = (
      <Home
        initialCode={inviteCode}
        connected={connected}
        theme={theme}
        onToggleTheme={toggleTheme}
        onEnter={handleEnter}
      />
    );
  } else if (room.phase === 'lobby') {
    content = (
      <Lobby
        room={room}
        playerId={session.playerId}
        theme={theme}
        onToggleTheme={toggleTheme}
        notify={notify}
        onLeave={() => void handleLeave()}
      />
    );
  } else if (room.phase === 'auction') {
    content = (
      <Auction
        room={room}
        playerId={session.playerId}
        connected={connected}
        theme={theme}
        onToggleTheme={toggleTheme}
        notify={notify}
        onLeave={() => void handleLeave()}
      />
    );
  } else {
    content = (
      <Recap
        room={room}
        playerId={session.playerId}
        theme={theme}
        onToggleTheme={toggleTheme}
        notify={notify}
        onLeave={() => void handleLeave()}
      />
    );
  }

  return (
    <>
      {content}
      {!connected ? (
        <div className="net-banner" role="status">
          <WifiOff size={14} />
          Connection lost — reconnecting…
        </div>
      ) : null}
      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
