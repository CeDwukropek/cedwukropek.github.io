// A filament can sit on several spools: [{ size, left }] in grams, in the order they get used.
// `quantity` stays the total and the source of truth, because logs and the printer trackers
// change only it (increment). The difference is spread over the spools here, in list order.
// shortcut: usage always drains the first spool that has filament; add "loaded spool" if that is wrong too often
export const SPOOL_SIZES = [250, 500, 750, 1000, 2000];

const round = (g) => Math.round(g * 100) / 100;

export function spoolsOf(filament) {
  const q = Math.max(filament.quantity || 0, 0);

  if (!filament.spools?.length) {
    // Old entries have only a total: assume 1 kg spools, the opened one first.
    const full = Math.floor(q / 1000);
    const rest = round(q - full * 1000);
    const spools = Array.from({ length: full }, () => ({ size: 1000, left: 1000 }));
    return rest || !full ? [{ size: 1000, left: rest }, ...spools] : spools;
  }

  const spools = filament.spools.map((s) => ({ size: s.size, left: s.left }));
  let diff = q - spools.reduce((sum, s) => sum + s.left, 0);
  for (const s of spools) {
    const step = diff < 0 ? -Math.min(s.left, -diff) : Math.min(s.size - s.left, diff);
    s.left = round(s.left + step);
    diff -= step;
  }
  // more than the spools hold (e.g. a manual correction): keep the total right
  if (diff > 0) spools[spools.length - 1].left = round(spools[spools.length - 1].left + diff);
  return spools;
}

// Spools that still have filament.
export const openSpools = (filament) => spoolsOf(filament).filter((s) => s.left > 0);
