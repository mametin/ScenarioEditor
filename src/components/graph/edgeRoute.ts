/** Where a card sits on the canvas, in flow coordinates. */
export type CardBox = { left: number; right: number; top: number; bottom: number };
/** `routed` is true for a connection drawn around cards; its label sits on the line and needs a background to stay readable. */
export type EdgeRoute = { path: string; labelX: number; labelY: number; routed: boolean };

/** How far a routed connection runs straight out of the source handle, and into the target handle, before it turns. */
const stub = 24;
/** How far above the cards a connection between two cards on the same row passes. */
const clearance = 24;
/** Space between parallel connections routed around the same two cards. */
const separation = 8;
/**
 * Where links through the space between two rows run, measured up from the top of the lower row: links going up highest,
 * links passing over the lower row (`clearance`) in the middle, and links coming down lowest. Row tops line up on the grid
 * auto-arrange and new cards use, whatever the heights of the cards above, so links sharing that space stay apart.
 */
const lanes = { up: 36, down: 12 };
/** Space kept clear on either side of the line over the top of the lower row, and next to the cards. */
const margin = 4;
/** The space between rows that new cards leave, and auto-arrange leaves unless more links need to pass. */
export const rowSpace = 48;
/** How many links fit side by side, `separation` apart, below the line over the top of the lower row. */
const belowLine = Math.floor((clearance - 2 * margin) / separation) + 1;
/**
 * The space between two rows that lets every link between a card on the upper row and one on the lower row run `separation`
 * apart, for `up` links going up and `down` links coming down. Links coming down run below the line over the top of the lower
 * row while they fit there (three), and links going up run above it. When more come down than fit, they run above the line
 * too, below the links going up, so the space above the line has to hold all of them.
 */
export function rowSpaceFor(up: number, down: number): number {
  const aboveLine = up + (down > belowLine ? down : 0);
  return Math.max(rowSpace, clearance + 2 * margin + (aboveLine - 1) * separation);
}
/**
 * The height of the `index`th of `count` links running side by side, `separation` apart and centred on `centre` when there is
 * room, moved as little as it takes to stay between `top` and `bottom`, and closer together when even that is too little.
 */
function laneAt(index: number, count: number, centre: number, top: number, bottom: number): number {
  if (bottom <= top) return (top + bottom) / 2;
  const step = count > 1 ? Math.min(separation, (bottom - top) / (count - 1)) : 0;
  const span = step * (count - 1);
  return Math.min(Math.max(centre - span / 2, top), bottom - span) + index * step;
}
/** A card further down than this below the source has a row of cards between them. */
const rowReach = 200;
/** The size of a card that has not been measured yet. */
const defaultCard = { width: 260, height: 128 };

/**
 * Draws a polyline with its corners rounded off, so a routed connection reads as one smooth line.
 * Each corner is cut back by up to `radius`, but never by more than half of either segment it joins.
 */
export function roundedPolyline(points: ReadonlyArray<readonly [number, number]>, radius: number): string {
  const [first, ...rest] = points;
  let path = `M ${first[0]} ${first[1]}`;
  for (let index = 0; index < rest.length - 1; index++) {
    const [px, py] = index === 0 ? first : rest[index - 1];
    const [cx, cy] = rest[index];
    const [nx, ny] = rest[index + 1];
    const before = Math.hypot(cx - px, cy - py); const after = Math.hypot(nx - cx, ny - cy);
    const cut = Math.min(radius, before / 2, after / 2);
    if (!cut) { path += ` L ${cx} ${cy}`; continue; }
    const ax = cx - (cx - px) / before * cut; const ay = cy - (cy - py) / before * cut;
    const bx = cx + (nx - cx) / after * cut; const by = cy + (ny - cy) / after * cut;
    path += ` L ${ax} ${ay} Q ${cx} ${cy} ${bx} ${by}`;
  }
  const last = rest[rest.length - 1];
  return `${path} L ${last[0]} ${last[1]}`;
}

export type RouteOptions = {
  /** Bends a curve to a card on the right away from the other curves between the same two cards. */
  lane?: number;
  /** The connection's place (0, 1, 2…) among all the connections between the same two cards, whichever way they run. */
  track?: number;
  /** How many connections there are between the two cards. */
  tracks?: number;
  /**
   * The connection's place among the `ways` connections between the same two cards that run the same way. Through the space
   * between two rows, and over the top of a row, those run side by side around the lane for their direction, clear of the
   * links going the other way. Without them, the connection is placed by `track` among all `tracks`.
   */
  way?: number;
  ways?: number;
  /** The cards at either end. Without them, a card is taken to be the default size and to end at its handle. */
  source?: CardBox;
  target?: CardBox;
};

/**
 * The path of a connection from a source handle (right side of a card) to a target handle (left side of a card), and where
 * its label goes.
 *
 * A connection to a card further right curves gently, as it always has. One to a card that is not to the right (back to an
 * earlier scene, or to a card stacked above or below) would cut straight across both cards and vanish behind them, so it
 * leaves the source to the right, crosses over in the space just above or below the source (above both cards when they
 * share a row), and enters the target from the left. On a grid like the one auto-arrange and new cards use, every part of
 * that route lies in the space between rows and columns, so it does not pass behind the cards in between either.
 */
export function edgeRoute(sx: number, sy: number, tx: number, ty: number, { lane = 0, track = 0, tracks = 1, way = track, ways = tracks, source, target }: RouteOptions = {}): EdgeRoute {
  // Handles sit just outside a card, so a card that has not been measured yet is taken to end at its handle.
  const from = source ?? { left: sx - defaultCard.width, right: sx, top: sy - defaultCard.height / 2, bottom: sy + defaultCard.height / 2 };
  const to = target ?? { left: tx, right: tx + defaultCard.width, top: ty - defaultCard.height / 2, bottom: ty + defaultCard.height / 2 };
  const below = to.top >= from.bottom + 8; const above = from.top >= to.bottom + 8;
  // A curve needs room between the two handles. Two cards side by side on a row with almost no space between them leave no
  // room for any line, so they keep the curve too.
  if (tx >= sx + 8 || (to.left >= from.right && !below && !above)) {
    const cx = (sx + tx) / 2; const cy = (sy + ty) / 2;
    const length = Math.max(1, Math.hypot(tx - sx, ty - sy));
    const bend = lane || (Math.abs(sy - ty) < 10 ? 0 : 25);
    const qx = cx - (ty - sy) / length * bend; const qy = cy + (tx - sx) / length * bend;
    const normalX = -(ty - sy) / length; const normalY = (tx - sx) / length;
    const normalDirection = normalY > 0 || (Math.abs(normalY) < .35 && normalX < 0) ? -1 : 1;
    return {
      path: `M ${sx} ${sy} Q ${qx} ${qy} ${tx} ${ty}`,
      labelX: (sx + 2 * qx + tx) / 4 + normalX * normalDirection * 20,
      labelY: (sy + 2 * qy + ty) / 4 + normalY * normalDirection * 20,
      routed: false,
    };
  }
  // Each connection between the same two cards turns a little further out and crosses a little apart from the others, so
  // none run together, while the turns stay inside the space the placement and auto-arrange leave between neighbours.
  const out = stub + track * separation;
  const offset = (track - (tracks - 1) / 2) * separation;
  const right = sx + out; const left = tx - out;
  // The crossing runs in the space next to the source rather than halfway to the target, which could be the middle of a
  // row of cards, in the lane for its direction (see `lanes`), and always inside the space between the two cards. A link
  // down to a card several rows further down crosses below its own card, where the row below it is expected to start.
  // Between two rows, `lanes` place up to three links each way. More links going up spread upwards into the space above,
  // which auto-arrange widens to fit them (see `rowSpaceFor`); more links coming down than fit below the line over the top of
  // the lower row run above it, below the links going up. With too little space they close up rather than run together.
  // The links the other way between the two cards share the space only when they are routed too, not when they curve to
  // a card further right. Their handles stick out about as far from the cards as this link's do.
  const reach = Math.max(0, sx - from.right, to.left - tx);
  const othersRouted = from.left - reach < to.right + reach + 8;
  const others = othersRouted ? tracks - ways : 0;
  const between = (lowerTop: number, upperBottom: number, up: boolean) => {
    const [ups, downs] = up ? [ways, others] : [others, ways];
    const high = [upperBottom + margin, lowerTop - clearance - margin] as const;
    const aboveLine = ups + (downs > belowLine ? downs : 0);
    // Too many for the space above the line (cards placed by hand close together): all of them share the whole space
    // between the cards, ups above downs, as far apart as it allows.
    if ((aboveLine - 1) * separation > high[1] - high[0]) return laneAt(up ? way : ups + way, ups + downs, (upperBottom + lowerTop) / 2, upperBottom + margin, lowerTop - margin);
    if (up) return laneAt(way, aboveLine, lowerTop - lanes.up, ...high);
    if (ways <= belowLine) return laneAt(way, ways, lowerTop - lanes.down, lowerTop - clearance + margin, lowerTop - margin);
    return laneAt(ups + way, aboveLine, lowerTop - lanes.up, ...high);
  };
  const spread = (way - (ways - 1) / 2) * separation;
  let runY: number;
  if (below) runY = to.top - from.bottom < rowReach ? between(to.top, from.bottom, false) : between(from.bottom + rowSpace, from.bottom, false);
  else if (above) runY = between(from.top, from.top - to.bottom < rowReach ? to.bottom : from.top - rowSpace, true);
  // Over the top, only links back to the left are routed, unless the two cards overlap side to side and links both ways
  // share the lane; those are kept apart by `track` instead.
  else runY = Math.min(from.top, to.top) - clearance + (from.left < to.right && to.left < from.right ? offset : spread);
  // Labels of parallel connections are spread along the run so they do not cover each other.
  const labelX = Math.min(Math.max((right + left) / 2 + offset * 8, left + 24), right - 24);
  return {
    path: roundedPolyline([[sx, sy], [right, sy], [right, runY], [left, runY], [left, ty], [tx, ty]], 12),
    labelX,
    labelY: runY,
    routed: true,
  };
}
