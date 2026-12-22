import { Gavel, LoaderCircle, RotateCcw, WifiOff } from 'lucide-react';
import { TopBar } from '../components/TopBar';

interface ResumeGateProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  code: string;
  connected: boolean;
  resuming: boolean;
  failed: boolean;
  onRetry: () => void;
  onLeave: () => void;
}

export function ResumeGate({
  theme,
  onToggleTheme,
  code,
  connected,
  resuming,
  failed,
  onRetry,
  onLeave,
}: ResumeGateProps) {
  const waiting = resuming || (!failed && connected);
  return (
    <div className="page-shell resume-page">
      <TopBar theme={theme} onToggleTheme={onToggleTheme} />
      <main className="resume-main">
        <div className="resume-card card" role="status" aria-live="polite">
          <span className="resume-card__mark" aria-hidden="true">
            {connected ? <Gavel size={24} /> : <WifiOff size={24} />}
          </span>
          <p className="eyebrow eyebrow--center">Auction '25</p>
          <h1>{waiting ? `Rejoining room ${code}…` : "We couldn't reach your room."}</h1>
          <p className="section-lead">
            {waiting
              ? 'Holding your seat and syncing the latest bid. This only takes a moment.'
              : connected
                ? 'Give it another try, or head back to the home screen.'
                : "You're offline. We'll retry automatically as soon as the connection is back."}
          </p>
          {waiting ? (
            <div className="resume-card__loader">
              <LoaderCircle size={20} className="spin" />
              <span>Syncing with the auction room</span>
            </div>
          ) : (
            <div className="resume-card__actions">
              <button type="button" className="btn btn-primary" onClick={onRetry} disabled={!connected}>
                <RotateCcw size={17} />
                Try again
              </button>
              <button type="button" className="btn btn-secondary" onClick={onLeave}>
                Back to home
              </button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
