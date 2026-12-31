// SVG paths of the dependency arrows: right-angled, from the end of the
// predecessor into the start of the successor.

// How far before the successor the line turns towards it
const APPROACH = 8;
const STUB = 6;

/**
 * `from` is `{ x, y }` at the end of a bar, or the centre of a milestone with
 * `diamond` (half its size). `to` is the start of the successor. `rowStep` is
 * the distance from the middle of a row to the gap next to it.
 */
export const dependencyPath = ({ from, to, rowStep }) => {
  const down = to.y >= from.y ? 1 : -1;
  const turn = to.x - APPROACH;
  const detour = `V${from.y + down * rowStep}H${turn}V${to.y}H${to.x}`;
  const start = from.diamond ?? 0;

  if (from.y === to.y && to.x >= from.x + start) return `M${from.x + start},${from.y}H${to.x}`;
  if (from.diamond) {
    // Leaves above or below, so that it does not cross the own title
    const exit = `M${from.x},${from.y + down * from.diamond}`;
    return turn >= from.x ? `${exit}V${to.y}H${to.x}` : `${exit}${detour}`;
  }
  // Also for a successor right after: the way back to `turn` lies behind the bar
  return to.x >= from.x
    ? `M${from.x},${from.y}H${turn}V${to.y}H${to.x}`
    : `M${from.x},${from.y}H${from.x + STUB}${detour}`;
};

export const arrowHead = ({ x, y }) => `M${x},${y}l-6,-4v8z`;
