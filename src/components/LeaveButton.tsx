import { LogOut } from 'lucide-react';

interface LeaveButtonProps {
  onClick: () => void;
  label?: string;
}

export function LeaveButton({ onClick, label = 'Leave room' }: LeaveButtonProps) {
  return (
    <button
      type="button"
      className="icon-btn icon-btn--wide"
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      <LogOut size={17} />
      <span>Leave</span>
    </button>
  );
}
