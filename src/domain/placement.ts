export type PlacementPoint = { x: number; y: number };
export type PlacementSize = { width: number; height: number };
export type PlacementRect = PlacementPoint & PlacementSize;

function overlaps(a: PlacementRect, b: PlacementRect, gap: number): boolean {
  return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
}

/**
 * Returns the top-left position for a new node whose centre should be close to `center`
 * without covering an existing node. Candidates are visited ring by ring on a grid the size
 * of the new node, so the result stays near the point the user is looking at.
 */
export function findOpenPosition(center: PlacementPoint, size: PlacementSize, occupied: readonly PlacementRect[], gap = 24, maxRings = 12): PlacementPoint {
  const origin = { x: Math.round(center.x - size.width / 2), y: Math.round(center.y - size.height / 2) };
  const stepX = size.width + gap; const stepY = size.height + gap;
  const fits = (point: PlacementPoint) => !occupied.some(rect => overlaps({ ...point, ...size }, rect, gap));
  if (fits(origin)) return origin;
  for (let ring = 1; ring <= maxRings; ring++) {
    const candidates: Array<PlacementPoint & { distance: number }> = [];
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const point = { x: origin.x + dx * stepX, y: origin.y + dy * stepY };
        candidates.push({ ...point, distance: Math.hypot(dx * stepX, dy * stepY) });
      }
    }
    // Prefer the nearest free cell; ties favour the right side, then below, which reads naturally for a left-to-right scenario flow.
    candidates.sort((a, b) => a.distance - b.distance || b.x - a.x || b.y - a.y);
    const found = candidates.find(fits);
    if (found) return { x: found.x, y: found.y };
  }
  // Everything near the view is taken (for example by a very large group): place the node just right of all occupied space.
  const right = Math.max(...occupied.map(rect => rect.x + rect.width));
  return { x: Math.round(right + gap * 2), y: origin.y };
}
