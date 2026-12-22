import type { ReactNode } from 'react';
import { Brand } from './Brand';
import { ThemeToggle } from './ThemeToggle';

interface TopBarProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  center?: ReactNode;
  actions?: ReactNode;
}

export function TopBar({ theme, onToggleTheme, center, actions }: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar__inner">
        <Brand />
        <div className="topbar__center">{center}</div>
        <div className="topbar__actions">
          {actions}
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
        </div>
      </div>
    </header>
  );
}
