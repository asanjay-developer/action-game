/** Bid prices: crore amounts always show two decimals, sub-crore prices stay in lakh. */
export function formatBid(lakh: number): string {
  if (lakh >= 100) {
    return `₹${(lakh / 100).toFixed(2)} Cr`;
  }
  return `₹${lakh} L`;
}

/** Compact money for purses and summaries: trailing zeros are trimmed. */
export function formatMoney(lakh: number): string {
  if (lakh >= 100) {
    const crore = lakh / 100;
    const text = Number.isInteger(crore) ? String(crore) : crore.toFixed(2).replace(/0$/, '');
    return `₹${text} Cr`;
  }
  return `₹${lakh} L`;
}

export function formatTimer(seconds: number): string {
  if (seconds >= 60 && seconds % 60 === 0) {
    return `${seconds / 60} min`;
  }
  return seconds === 1 ? '1 second' : `${seconds} seconds`;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}
