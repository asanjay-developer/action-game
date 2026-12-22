import { Gavel } from 'lucide-react';

export function Brand() {
  return (
    <div className="brand" aria-label="Auction 2025">
      <span className="brand__mark" aria-hidden="true">
        <Gavel size={18} strokeWidth={2.6} />
      </span>
      <span className="brand__copy">
        <span className="brand__title">
          AUCTION <b>'25</b>
        </span>
        <span className="brand__sub">IPL 2025 multiplayer</span>
      </span>
    </div>
  );
}
