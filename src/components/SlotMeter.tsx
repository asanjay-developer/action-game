import type { CSSProperties } from 'react';
import { SQUAD_MAX } from '../../shared/constants';

interface SlotMeterProps {
  count: number;
  color?: string;
}

export function SlotMeter({ count, color }: SlotMeterProps) {
  const style = color ? ({ '--slot-fill': color } as CSSProperties) : undefined;
  return (
    <span
      className="slot-meter"
      style={style}
      role="img"
      aria-label={`${count} of ${SQUAD_MAX} squad slots filled`}
      title={`${count}/${SQUAD_MAX} players`}
    >
      {Array.from({ length: SQUAD_MAX }, (_, index) => (
        <i key={index} className={index < count ? 'is-filled' : ''} />
      ))}
    </span>
  );
}
