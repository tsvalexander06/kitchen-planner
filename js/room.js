// Room outline geometry.
// A room is a polygon of inside corners (mm, x → right, y → down). Each corner's `kind`
// describes the edge from that corner to the next one:
//   "wall" — a solid wall of thickness room.t, drawn outside the polygon
//   "open" — no wall (an opening into another space); shown as a dashed line
// Rooms without `room.poly` are plain rectangles room.w × room.d.

export function roomPoly(room) {
  if (Array.isArray(room.poly) && room.poly.length >= 3) return room.poly;
  return [
    { x: 0, y: 0, kind: "wall" },
    { x: room.w, y: 0, kind: "wall" },
    { x: room.w, y: room.d, kind: "wall" },
    { x: 0, y: room.d, kind: "wall" },
  ];
}

export function polyArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2; // > 0 when the corners run clockwise on screen (y down)
}

export function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function polyBounds(poly) {
  const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

// Edges with unit direction, inward/outward normals and whether each end is a convex corner.
export function roomEdges(room) {
  const poly = roomPoly(room);
  const n = poly.length;
  const sgn = Math.sign(polyArea(poly)) || 1;
  const edges = poly.map((a, i) => {
    const b = poly[(i + 1) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    // for a clockwise (y-down) polygon the inside is to the right of the direction of travel
    const nIn = { x: -u.y * sgn, y: u.x * sgn };
    return { i, a, b, len, u, nIn, nOut: { x: -nIn.x, y: -nIn.y }, kind: a.kind || "wall", angle: Math.atan2(u.y, u.x) };
  });
  for (const e of edges) {
    const prev = edges[(e.i - 1 + n) % n], next = edges[(e.i + 1) % n];
    const cross = (p, q) => p.u.x * q.u.y - p.u.y * q.u.x;
    e.convexA = cross(prev, e) * sgn > 0;
    e.convexB = cross(e, next) * sgn > 0;
    e.wallA = prev.kind === "wall";
    e.wallB = next.kind === "wall";
  }
  return edges;
}

// The four corners of a wall's footprint (outside the edge), extended over convex corners
// so neighbouring walls meet without a gap.
export function wallQuad(e, t) {
  const ea = e.convexA && e.wallA ? t : 0, eb = e.convexB && e.wallB ? t : 0;
  const a = { x: e.a.x - e.u.x * ea, y: e.a.y - e.u.y * ea };
  const b = { x: e.b.x + e.u.x * eb, y: e.b.y + e.u.y * eb };
  return [a, b, { x: b.x + e.nOut.x * t, y: b.y + e.nOut.y * t }, { x: a.x + e.nOut.x * t, y: a.y + e.nOut.y * t }];
}

// Nearest wall edge to a point; returns the edge, the distance along it and the distance from it.
export function nearestWall(room, x, y) {
  let best = null;
  for (const e of roomEdges(room)) {
    if (e.kind !== "wall") continue;
    const along = Math.max(0, Math.min(e.len, (x - e.a.x) * e.u.x + (y - e.a.y) * e.u.y));
    const px = e.a.x + e.u.x * along, py = e.a.y + e.u.y * along;
    const dist = Math.hypot(x - px, y - py);
    if (!best || dist < best.dist) best = { e, along, dist };
  }
  return best;
}

// Rotation (degrees) that turns an item's front (local +y) towards the inside of the room.
export function inwardRotation(e) {
  return ((Math.atan2(-e.nIn.x, e.nIn.y) * 180) / Math.PI + 360) % 360;
}

// Turtle-style segment list ⇄ polygon, used by the room-shape editor.
//   segments: [{ dir: "right"|"down"|"left"|"up", len, kind }]
// The last edge closes the outline back to the start; its kind is `closeKind`.
const DIRS = { right: [1, 0], down: [0, 1], left: [-1, 0], up: [0, -1] };
export function segmentsToPoly(segments, closeKind = "wall") {
  const pts = [];
  let x = 0, y = 0;
  for (const s of segments) {
    pts.push({ x, y, kind: s.kind || "wall" });
    const [dx, dy] = DIRS[s.dir] || [0, 0];
    x += dx * s.len;
    y += dy * s.len;
  }
  // last point (where the turtle ended) starts the closing edge, unless it is back at the start
  if (Math.hypot(x, y) > 1) pts.push({ x, y, kind: closeKind });
  return normalizePoly(pts);
}

export function polyToSegments(poly) {
  const segs = [];
  for (let i = 0; i < poly.length - 1; i++) {
    const a = poly[i], b = poly[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y;
    const dir = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "down" : "up";
    segs.push({ dir, len: Math.round(Math.hypot(dx, dy)), kind: a.kind || "wall" });
  }
  return { segments: segs, closeKind: (poly[poly.length - 1] || {}).kind || "wall" };
}

// Shift so the outline's top-left is at (0,0); merge straight-through corners of the same kind.
export function normalizePoly(pts) {
  let p = pts.filter((q, i) => {
    const r = pts[(i + 1) % pts.length];
    return Math.hypot(r.x - q.x, r.y - q.y) > 0.5;
  });
  let changed = true;
  while (changed && p.length > 3) {
    changed = false;
    for (let i = 0; i < p.length; i++) {
      const a = p[(i - 1 + p.length) % p.length], b = p[i], c = p[(i + 1) % p.length];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
      if (Math.abs(cross) < 1e-6 && dot > 0 && a.kind === b.kind) {
        p.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  const bd = polyBounds(p);
  return p.map((q) => ({ x: Math.round(q.x - bd.x0), y: Math.round(q.y - bd.y0), kind: q.kind }));
}

// Distance from a point to the room outline along +/- x or y (for clearance dimensions).
export function rayToOutline(room, x, y, dx, dy) {
  let best = Infinity;
  for (const e of roomEdges(room)) {
    const ex = e.b.x - e.a.x, ey = e.b.y - e.a.y;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((e.a.x - x) * ey - (e.a.y - y) * ex) / den; // distance along the ray
    const s = ((e.a.x - x) * dy - (e.a.y - y) * dx) / den; // position along the edge
    if (t >= -0.5 && s >= -1e-6 && s <= 1 + 1e-6) best = Math.min(best, Math.max(0, t));
  }
  return best;
}
