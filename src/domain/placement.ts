export type PlacementPoint = { x: number; y: number };
export type PlacementSize = { width: number; height: number };
export type PlacementRect = PlacementPoint & PlacementSize;

function overlaps(a: PlacementRect, b: PlacementRect, space: { x: number; y: number }): boolean {
  return a.x < b.x + b.width + space.x && b.x < a.x + a.width + space.x && a.y < b.y + b.height + space.y && b.y < a.y + a.height + space.y;
}

export type PlacementOptions = {
  /**
   * Space kept between the new node and every other one, which is also the step between the cells tried. Wider across, so a
   * connection between two cards side by side shows its line and arrow between their handles, and a link back can turn
   * between the cards instead of behind one.
   */
  spacing?: { x: number; y: number };
  /** How many grid rings around the centre are tried before giving up and placing the node beside everything. */
  maxRings?: number;
  /** The area the user can see. A free cell inside it beats a nearer one outside, so the new card shows up without scrolling. */
  within?: PlacementRect;
};

type Candidate = PlacementPoint & { hidden: boolean; distance: number };
/**
 * A visible cell beats a hidden one, then the nearer one wins; ties favour the right side, then below, which reads naturally
 * for a left-to-right scenario flow (so the order is right, left, below, above, then the corners).
 */
const isBetter = (a: Candidate, b: Candidate) => a.hidden !== b.hidden ? !a.hidden : a.distance !== b.distance ? a.distance < b.distance : a.x !== b.x ? a.x > b.x : a.y > b.y;

/**
 * Returns the top-left position for a new node whose centre should be close to `center`
 * without covering an existing node. Candidates are visited ring by ring on a grid of cells the size
 * of the new node plus `spacing`, so the result stays near the point the user is looking at.
 */
export function findOpenPosition(center: PlacementPoint, size: PlacementSize, occupied: readonly PlacementRect[], { spacing = { x: 96, y: 48 }, maxRings = 12, within }: PlacementOptions = {}): PlacementPoint {
  const origin = { x: Math.round(center.x - size.width / 2), y: Math.round(center.y - size.height / 2) };
  const stepX = size.width + spacing.x; const stepY = size.height + spacing.y;
  const fits = (point: PlacementPoint) => !occupied.some(rect => overlaps({ ...point, ...size }, rect, spacing));
  const visible = (point: PlacementPoint) => !within || (point.x >= within.x && point.y >= within.y && point.x + size.width <= within.x + within.width && point.y + size.height <= within.y + within.height);
  // True when every cell of the ring sticks out of the visible area, and so every cell of the rings after it.
  const ringHidden = (ring: number) => !!within && origin.x - ring * stepX < within.x && origin.x + ring * stepX + size.width > within.x + within.width
    && origin.y - ring * stepY < within.y && origin.y + ring * stepY + size.height > within.y + within.height;
  if (fits(origin)) return origin;
  let best: Candidate | undefined;
  for (let ring = 1; ring <= maxRings; ring++) {
    // Every cell of this ring and the ones after it is at least `ring` cells away, so the best cell so far wins unless it is
    // off screen and a visible cell may still come.
    if (best && best.distance < ring && (!best.hidden || ringHidden(ring))) break;
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const point = { x: origin.x + dx * stepX, y: origin.y + dy * stepY };
        if (!fits(point)) continue;
        // Counted in grid cells, with rows weighted up: the same row comes first, so cards sit side by side and the
        // left-to-right connections between them stay readable instead of running behind stacked cards.
        const candidate = { ...point, hidden: !visible(point), distance: Math.hypot(dx, dy * 1.5) };
        if (!best || isBetter(candidate, best)) best = candidate;
      }
    }
  }
  if (best) return { x: best.x, y: best.y };
  // Everything near the view is taken (for example by a very large group): place the node just right of all occupied space.
  const right = Math.max(...occupied.map(rect => rect.x + rect.width));
  return { x: Math.round(right + spacing.x), y: origin.y };
}
