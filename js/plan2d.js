// 2D top-view blueprint, drawn as SVG in millimetres (x → right, y → down).
// rot = 0 means the unit's back is towards the top of the plan and its front
// faces down (+y). Rotation is clockwise in degrees.
import { CAT_COLORS } from "./catalog.js";
import { roomPoly, roomEdges, wallQuad, polyBounds, rayToOutline, nearestWall } from "./room.js";

export const STRUCTURAL = new Set(["door", "window", "column", "wall"]);
export const OVERHEAD_Z = 1300; // units mounted at/above this are drawn dashed (overhead)

export function bbox(it) {
  const a = ((+it.rot || 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const ex = (it.w / 2) * c + (it.d / 2) * s;
  const ey = (it.w / 2) * s + (it.d / 2) * c;
  return { x0: it.x - ex, x1: it.x + ex, y0: it.y - ey, y1: it.y + ey, w: ex * 2, h: ey * 2 };
}

export const isOverhead = (it) => (+it.z || 0) >= OVERHEAD_Z;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const r = (n) => Math.round(n * 10) / 10;

export function fontSize(room) {
  return Math.max(55, Math.min(140, Math.max(room.w, room.d) / 62));
}

// Numbers shown on the plan and in the legend: each non-structural item gets a position number.
export function positionNumbers(items) {
  const map = new Map();
  let n = 0;
  for (const it of items) if (!STRUCTURAL.has(it.type)) map.set(it.id, ++n);
  return map;
}

export function renderPlan(project, opts = {}) {
  const { room, items } = project;
  const { selectedId = null, clashes = new Set(), showDims = true, showNames = true, print = false } = opts;
  const T = room.t;
  const fs = fontSize(room);
  const nums = positionNumbers(items);
  let out = "";

  // defs: patterns
  out += `<defs>
    <pattern id="hatch" width="60" height="60" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="60" height="60" fill="#5b6470"/><line x1="0" y1="0" x2="0" y2="60" stroke="#3d444d" stroke-width="18"/>
    </pattern>
    <pattern id="gridMinor" width="100" height="100" patternUnits="userSpaceOnUse">
      <path d="M100 0H0V100" fill="none" stroke="#eef0f3" stroke-width="4"/>
    </pattern>
    <pattern id="gridMajor" width="1000" height="1000" patternUnits="userSpaceOnUse">
      <rect width="1000" height="1000" fill="url(#gridMinor)"/>
      <path d="M1000 0H0V1000" fill="none" stroke="#d9dee5" stroke-width="8"/>
    </pattern>
  </defs>`;

  // floor + grid, clipped to the room outline
  const poly = roomPoly(room);
  const polyD = "M" + poly.map((p) => `${r(p.x)} ${r(p.y)}`).join("L") + "Z";
  out += `<path d="${polyD}" fill="${print ? "#fff" : "url(#gridMajor)"}"/>`;

  // walls: one hatched band outside each wall edge; open edges are a dashed line
  for (const e of roomEdges(room)) {
    if (e.kind === "wall") {
      const q = wallQuad(e, T);
      out += `<path fill="url(#hatch)" stroke="#222" stroke-width="10" stroke-linejoin="miter"
        d="M${q.map((p) => `${r(p.x)} ${r(p.y)}`).join("L")}Z"/>`;
    } else {
      out += `<line x1="${e.a.x}" y1="${e.a.y}" x2="${e.b.x}" y2="${e.b.y}" stroke="#7a828c" stroke-width="12" stroke-dasharray="80 50"/>`;
    }
  }

  // floor-standing first, overhead last, structural openings on top of walls
  const order = [...items].sort((a, b) => layer(a) - layer(b) || (+a.z || 0) - (+b.z || 0));
  for (const it of order) out += itemSvg(it, { fs, num: nums.get(it.id), sel: it.id === selectedId, clash: clashes.has(it.id), showNames, room });

  if (showDims) out += wallChains(project, fs);
  out += overallDims(room, fs);
  if (selectedId && !print) {
    const it = items.find((i) => i.id === selectedId);
    if (it) out += clearanceDims(it, project, fs);
  }
  // north-ish label of the walls for orientation when printing
  return out;
}

function layer(it) {
  if (it.type === "door" || it.type === "window") return 3;
  if (isOverhead(it)) return 2;
  if (it.type === "drain") return 0;
  return 1;
}

function itemSvg(it, { fs, num, sel, clash, showNames, room }) {
  const w = +it.w, d = +it.d;
  const hw = w / 2, hd = d / 2;
  const over = isOverhead(it);
  const fill = over ? "none" : CAT_COLORS[it.cat] || "#e3e6ea";
  const dash = over ? `stroke-dasharray="${fs * 0.8} ${fs * 0.4}"` : "";
  const cls = `item${sel ? " sel" : ""}${clash ? " clash" : ""}`;
  let g = `<g class="${cls}" data-id="${it.id}" transform="translate(${r(it.x)} ${r(it.y)}) rotate(${+it.rot || 0})">`;

  if (it.type === "door") {
    g += doorSvg(it, room);
  } else if (it.type === "window") {
    g += `<rect class="body" x="${-hw}" y="${-hd}" width="${w}" height="${d}" fill="#fff" stroke="#222" stroke-width="8"/>
      <line x1="${-hw}" y1="${-d / 6}" x2="${hw}" y2="${-d / 6}" stroke="#222" stroke-width="6"/>
      <line x1="${-hw}" y1="${d / 6}" x2="${hw}" y2="${d / 6}" stroke="#222" stroke-width="6"/>`;
  } else if (it.type === "column" || it.type === "wall") {
    g += `<rect class="body" x="${-hw}" y="${-hd}" width="${w}" height="${d}" fill="url(#hatch)" stroke="#222" stroke-width="10"/>`;
  } else {
    g += `<rect class="body" x="${-hw}" y="${-hd}" width="${w}" height="${d}" fill="${fill}" stroke="#2a2f36" stroke-width="${over ? 10 : 8}" ${dash}/>`;
    g += symbol(it, hw, hd, fs);
    // front edge
    if (!over && !["drain", "column", "wall", "greasetrap"].includes(it.type))
      g += `<line x1="${-hw}" y1="${hd}" x2="${hw}" y2="${hd}" stroke="#2a2f36" stroke-width="22"/>`;
  }
  g += `</g>`;

  // labels are drawn unrotated so they stay readable
  if (num) {
    const b = bbox(it);
    const cx = it.x, cy = it.y;
    const rr = fs * 0.62;
    const nameFits = showNames && it.name && !isOverhead(it) && b.w > fs * 3 && b.h > fs * 2.6;
    const ty = isOverhead(it) ? b.y1 - rr * 1.5 : nameFits ? cy - fs * 0.45 : cy; // overhead labels sit at the front edge
    g += `<g class="lbl" pointer-events="none">
      <circle cx="${r(cx)}" cy="${r(ty)}" r="${rr}" fill="#fff" stroke="#2a2f36" stroke-width="6"/>
      <text x="${r(cx)}" y="${r(ty)}" font-size="${fs * 0.72}" font-weight="700" text-anchor="middle" dominant-baseline="central">${num}</text>`;
    if (nameFits) {
      const maxChars = Math.floor(b.w / (fs * 0.5));
      let name = it.name;
      if (name.length > maxChars) name = name.slice(0, Math.max(3, maxChars - 1)) + "…";
      g += `<text x="${r(cx)}" y="${r(cy + fs * 0.75)}" font-size="${fs * 0.62}" text-anchor="middle" dominant-baseline="central" fill="#222">${esc(name)}</text>`;
    }
    g += `</g>`;
  }
  return g;
}

function doorSvg(it, room) {
  const w = +it.w, d = +it.d, hw = w / 2, hd = d / 2;
  let s = `<rect class="body" x="${-hw}" y="${-hd}" width="${w}" height="${d}" fill="#fff" stroke="none"/>
    <line x1="${-hw}" y1="${-hd}" x2="${-hw}" y2="${hd}" stroke="#222" stroke-width="10"/>
    <line x1="${hw}" y1="${-hd}" x2="${hw}" y2="${hd}" stroke="#222" stroke-width="10"/>`;
  const leaves = it.opts && it.opts.double ? [[-hw, w / 2, 1], [hw, w / 2, -1]] : [[-hw, w, 1]];
  for (const [hx, lw, dir] of leaves) {
    // leaf opens into the room (local +y)
    s += `<line x1="${hx}" y1="${hd}" x2="${hx}" y2="${hd + lw}" stroke="#222" stroke-width="12"/>
      <path d="M${hx + dir * lw} ${hd} A${lw} ${lw} 0 0 ${dir > 0 ? 1 : 0} ${hx} ${hd + lw}" fill="none" stroke="#555" stroke-width="5" stroke-dasharray="30 20"/>`;
  }
  return s;
}

function symbol(it, hw, hd, fs) {
  const w = hw * 2, d = hd * 2, o = it.opts || {};
  const st = `stroke="#2a2f36" stroke-width="6"`;
  let s = "";
  switch (it.type) {
    case "range": {
      const n = o.burners || (w <= 450 ? 2 : w <= 900 ? 4 : 6);
      const cols = Math.max(1, Math.round(n / 2)), cw = w / cols;
      for (let c = 0; c < cols; c++)
        for (const z of [-d / 4 + 40, d / 4 - 40]) {
          const x = -hw + cw * (c + 0.5), rr = Math.min(cw, d / 2) * 0.32;
          s += o.plates
            ? `<circle cx="${x}" cy="${z}" r="${rr}" fill="#444" ${st}/>`
            : `<circle cx="${x}" cy="${z}" r="${rr}" fill="none" ${st}/><circle cx="${x}" cy="${z}" r="${rr * 0.4}" fill="#444"/>`;
        }
      break;
    }
    case "griddle":
      s += `<rect x="${-hw + 30}" y="${-hd + 60}" width="${w - 60}" height="${d - 260}" fill="#6b6f75" ${st}/>`;
      break;
    case "grill":
      for (let x = -hw + 50; x <= hw - 50; x += 60) s += `<line x1="${x}" y1="${-hd + 60}" x2="${x}" y2="${hd - 200}" ${st}/>`;
      break;
    case "fryer": {
      const n = o.wells || Math.max(1, Math.round(w / 400)), ww = w / n;
      for (let i = 0; i < n; i++)
        s += `<rect x="${-hw + ww * i + 45}" y="${-hd + 80}" width="${ww - 90}" height="${d * 0.5}" rx="20" fill="${o.pasta ? "#cfd8e0" : "#e6c55d"}" ${st}/>`;
      break;
    }
    case "bainmarie": {
      const n = Math.max(1, Math.floor((w - 80) / 330));
      for (let i = 0; i < n; i++) s += `<rect x="${-hw + 40 + i * 330 + 10}" y="${-hd + 80}" width="310" height="${Math.min(520, d - 280)}" fill="#cfd8e0" ${st}/>`;
      break;
    }
    case "wok":
      s += `<circle cx="0" cy="${-30}" r="${Math.min(w, d) * 0.36}" fill="#555" ${st}/>`;
      break;
    case "sink":
    case "handsink": {
      const n = it.type === "handsink" ? 1 : o.bowls || 1;
      const bw = it.type === "handsink" ? w - 80 : Math.min(o.deep ? 600 : 500, (w - 100) / n - 40);
      const bd = it.type === "handsink" ? d - 100 : d - 200;
      const start = it.type === "handsink" ? -bw / 2 - 20 : hw - 60 - n * (bw + 40);
      for (let i = 0; i < n; i++) {
        const x = start + 20 + i * (bw + 40), y = it.type === "handsink" ? -bd / 2 + 10 : -hd + 70;
        s += `<rect x="${x}" y="${y}" width="${bw}" height="${bd}" rx="40" fill="#fff" ${st}/>
          <circle cx="${x + bw / 2}" cy="${y + bd / 2}" r="${Math.min(bw, bd) * 0.07}" fill="none" ${st}/>
          <circle cx="${x + bw / 2}" cy="${-hd + 40}" r="20" fill="#2a2f36"/>`;
      }
      if (it.type === "sink") for (let x = -hw + 40; x < start - 20; x += 50) s += `<line x1="${x}" y1="${-hd + 90}" x2="${x}" y2="${hd - 110}" stroke="#7a828c" stroke-width="5"/>`;
      break;
    }
    case "fridge":
    case "counterfridge":
    case "prepcounter":
    case "cabinet":
    case "wallcabinet": {
      const n = o.doors || Math.max(1, Math.round(w / (it.type === "fridge" ? 740 : 600)));
      const motor = it.type === "counterfridge" || it.type === "prepcounter" ? (w > 1000 ? 360 : 0) : 0;
      const dw = (w - motor) / n;
      s += `<line x1="${-hw}" y1="${hd - 60}" x2="${hw}" y2="${hd - 60}" ${st}/>`;
      for (let i = 1; i < n; i++) s += `<line x1="${-hw + motor + dw * i}" y1="${hd - 60}" x2="${-hw + motor + dw * i}" y2="${hd}" ${st}/>`;
      if (motor) s += `<line x1="${-hw + motor}" y1="${hd - 60}" x2="${-hw + motor}" y2="${hd}" ${st}/>`;
      if (it.type === "prepcounter") s += `<rect x="${-hw + 20}" y="${-hd + 30}" width="${w - 40}" height="${d * 0.32}" fill="#e8eef3" ${st}/>`;
      if (o.freezer) s += `<text x="0" y="${-hd + fs}" font-size="${fs * 0.6}" text-anchor="middle" fill="#2a5d8f">❄</text>`;
      break;
    }
    case "table":
      s += `<rect x="${-hw + 40}" y="${-hd + 40}" width="${w - 80}" height="${d - 80}" fill="none" stroke="#8a929c" stroke-width="5" stroke-dasharray="40 25"/>`;
      if (o.splash) s += `<line x1="${-hw}" y1="${-hd + 8}" x2="${hw}" y2="${-hd + 8}" stroke="#2a2f36" stroke-width="22"/>`;
      break;
    case "stand":
      s += `<rect x="${-hw + 40}" y="${-hd + 40}" width="${w - 80}" height="${d - 80}" fill="none" stroke="#8a929c" stroke-width="5" stroke-dasharray="40 25"/>`;
      break;
    case "hood":
      s += `<line x1="${-hw}" y1="${-hd}" x2="${hw}" y2="${hd}" stroke="#6a5aa8" stroke-width="6" stroke-dasharray="40 30"/>
            <line x1="${hw}" y1="${-hd}" x2="${-hw}" y2="${hd}" stroke="#6a5aa8" stroke-width="6" stroke-dasharray="40 30"/>`;
      break;
    case "rack": {
      const p = 40;
      for (const [x, y] of [[-hw, -hd], [hw - p, -hd], [-hw, hd - p], [hw - p, hd - p]]) s += `<rect x="${x}" y="${y}" width="${p}" height="${p}" fill="#2a2f36"/>`;
      for (let y = -hd + 80; y < hd - 40; y += 80) s += `<line x1="${-hw + 50}" y1="${y}" x2="${hw - 50}" y2="${y}" stroke="#9aa1aa" stroke-width="4"/>`;
      break;
    }
    case "coldroom":
      s += `<rect x="${-hw + 80}" y="${-hd + 80}" width="${w - 160}" height="${d - 160}" fill="#f4f8fb" ${st}/>
            <rect x="-400" y="${hd - 80}" width="800" height="80" fill="#fff" ${st}/>`;
      break;
    case "drain":
      for (let x = -hw + 40; x < hw - 20; x += 50) s += `<line x1="${x}" y1="${-hd + 20}" x2="${x}" y2="${hd - 20}" stroke="#2a2f36" stroke-width="5"/>`;
      break;
    case "greasetrap":
      s += `<text x="0" y="0" font-size="${fs * 0.7}" text-anchor="middle" dominant-baseline="central" font-weight="700">GT</text>`;
      break;
    case "mixer":
    case "appliance":
      s += `<circle cx="0" cy="${d * 0.1}" r="${Math.min(w, d) * 0.3}" fill="none" ${st}/>`;
      break;
    case "shelf":
      break;
    default: // ovens, dishwashers, chillers…: appliance cross
      s += `<line x1="${-hw}" y1="${-hd}" x2="${hw}" y2="${hd}" stroke="#7a828c" stroke-width="5"/>
            <line x1="${hw}" y1="${-hd}" x2="${-hw}" y2="${hd}" stroke="#7a828c" stroke-width="5"/>`;
  }
  return s;
}

// ---------- dimensions ----------
function dimH(x1, x2, y, label, fs, color = "#222", extFrom = null) {
  if (Math.abs(x2 - x1) < 1) return "";
  const t = fs * 0.35;
  let s = "";
  if (extFrom !== null) {
    s += `<line x1="${x1}" y1="${extFrom}" x2="${x1}" y2="${y}" stroke="${color}" stroke-width="4"/>`;
    s += `<line x1="${x2}" y1="${extFrom}" x2="${x2}" y2="${y}" stroke="${color}" stroke-width="4"/>`;
  }
  s += `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${color}" stroke-width="5"/>`;
  for (const x of [x1, x2]) s += `<line x1="${x - t}" y1="${y + t}" x2="${x + t}" y2="${y - t}" stroke="${color}" stroke-width="9"/>`;
  const small = Math.abs(x2 - x1) < fs * 2.2;
  s += `<text x="${(x1 + x2) / 2}" y="${y - fs * 0.35}" font-size="${fs * (small ? 0.55 : 0.7)}" text-anchor="middle" fill="${color}">${label}</text>`;
  return s;
}
function dimV(y1, y2, x, label, fs, color = "#222", extFrom = null) {
  if (Math.abs(y2 - y1) < 1) return "";
  const t = fs * 0.35;
  let s = "";
  if (extFrom !== null) {
    s += `<line x1="${extFrom}" y1="${y1}" x2="${x}" y2="${y1}" stroke="${color}" stroke-width="4"/>`;
    s += `<line x1="${extFrom}" y1="${y2}" x2="${x}" y2="${y2}" stroke="${color}" stroke-width="4"/>`;
  }
  s += `<line x1="${x}" y1="${y1}" x2="${x}" y2="${y2}" stroke="${color}" stroke-width="5"/>`;
  for (const y of [y1, y2]) s += `<line x1="${x - t}" y1="${y + t}" x2="${x + t}" y2="${y - t}" stroke="${color}" stroke-width="9"/>`;
  const small = Math.abs(y2 - y1) < fs * 2.2;
  const cy = (y1 + y2) / 2, tx = x - fs * 0.35;
  s += `<text x="${tx}" y="${cy}" font-size="${fs * (small ? 0.55 : 0.7)}" text-anchor="middle" fill="${color}" transform="rotate(-90 ${tx} ${cy})">${label}</text>`;
  return s;
}

function overallDims(room, fs) {
  const T = room.t, off = T + fs * 6;
  const bd = polyBounds(roomPoly(room));
  return dimH(bd.x0, bd.x1, bd.y0 - off, Math.round(bd.x1 - bd.x0), fs, "#000", bd.y0 - T) +
    dimV(bd.y0, bd.y1, bd.x0 - off, Math.round(bd.y1 - bd.y0), fs, "#000", bd.x0 - T);
}

// Dimension chains along every straight (horizontal/vertical) edge of the outline: the edge's
// length split at the sides of the units standing against it. Chains facing the same way share
// one line outside the room, like on an architect's drawing.
function wallChains(project, fs) {
  const { room, items } = project;
  const T = room.t, tol = 200, off = T + fs * 3;
  const custom = Array.isArray(room.poly) && room.poly.length >= 3;
  const edges = roomEdges(room).filter((e) => Math.abs(e.u.x) < 1e-6 || Math.abs(e.u.y) < 1e-6);
  const bd = polyBounds(roomPoly(room));
  const lineFor = { down: bd.y1 + off + fs * 0.7, up: bd.y0 - off, right: bd.x1 + off + fs * 0.7, left: bd.x0 - off };
  const boxes = items
    .filter((it) => !(it.type === "column" || it.type === "wall" || it.type === "drain" || isOverhead(it)))
    .map((it) => bbox(it));
  let s = "";
  for (const e of edges) {
    const horiz = Math.abs(e.u.y) < 1e-6;
    const face = horiz ? (e.nOut.y > 0 ? "down" : "up") : e.nOut.x > 0 ? "right" : "left";
    const lo = horiz ? Math.min(e.a.x, e.b.x) : Math.min(e.a.y, e.b.y);
    const hi = horiz ? Math.max(e.a.x, e.b.x) : Math.max(e.a.y, e.b.y);
    const at = horiz ? e.a.y : e.a.x; // the edge's line
    const pts = new Set([Math.round(lo), Math.round(hi)]);
    let any = false;
    for (const b of boxes) {
      // the unit's side that faces this edge must touch it, and the unit must overlap the edge's span
      const side = face === "up" ? b.y0 : face === "down" ? b.y1 : face === "left" ? b.x0 : b.x1;
      const a0 = horiz ? b.x0 : b.y0, a1 = horiz ? b.x1 : b.y1;
      if (Math.abs(side - at) > tol || a1 <= lo || a0 >= hi) continue;
      any = true;
      pts.add(Math.round(Math.max(lo, Math.min(hi, a0))));
      pts.add(Math.round(Math.max(lo, Math.min(hi, a1))));
    }
    // nothing against this edge and it spans the whole room: the overall dimension already says it
    if (!any && (!custom || Math.abs(hi - lo - (horiz ? bd.x1 - bd.x0 : bd.y1 - bd.y0)) < 1)) continue;
    const arr = [...pts].sort((x, y) => x - y);
    const ext = at + (face === "down" || face === "right" ? T : -T);
    for (let i = 0; i < arr.length - 1; i++) {
      const p = arr[i], q = arr[i + 1];
      if (q - p < 20) continue;
      s += horiz ? dimH(p, q, lineFor[face], q - p, fs, "#333", ext) : dimV(p, q, lineFor[face], q - p, fs, "#333", ext);
    }
  }
  return s;
}

// Distances from the selected unit to the nearest wall/unit in each direction.
export function clearances(it, project) {
  const { room, items } = project;
  const b = bbox(it);
  const z0 = +it.z || 0, z1 = z0 + +it.h;
  const others = items.filter((o) => o.id !== it.id && o.type !== "door" && o.type !== "window").filter((o) => {
    const oz0 = +o.z || 0, oz1 = oz0 + +o.h;
    return oz0 < z1 && oz1 > z0;
  }).map(bbox);
  const cy0 = (b.y0 + b.y1) / 2, cx0 = (b.x0 + b.x1) / 2;
  const ray = (x, y, dx, dy) => { const d = rayToOutline(room, x, y, dx, dy); return isFinite(d) ? d : 0; };
  let left = b.x0 - ray(b.x0, cy0, -1, 0), right = b.x1 + ray(b.x1, cy0, 1, 0);
  let top = b.y0 - ray(cx0, b.y0, 0, -1), bottom = b.y1 + ray(cx0, b.y1, 0, 1);
  for (const o of others) {
    const yOverlap = o.y0 < b.y1 && o.y1 > b.y0;
    const xOverlap = o.x0 < b.x1 && o.x1 > b.x0;
    if (yOverlap && o.x1 <= b.x0 + 0.5) left = Math.max(left, o.x1);
    if (yOverlap && o.x0 >= b.x1 - 0.5) right = Math.min(right, o.x0);
    if (xOverlap && o.y1 <= b.y0 + 0.5) top = Math.max(top, o.y1);
    if (xOverlap && o.y0 >= b.y1 - 0.5) bottom = Math.min(bottom, o.y0);
  }
  return { b, left, right, top, bottom };
}

function clearanceDims(it, project, fs) {
  if (it.type === "door" || it.type === "window") {
    // position along its wall: distance from each end of the wall to the opening
    const room = project.room, col = "#2f7df6";
    const nw = nearestWall(room, it.x, it.y);
    if (!nw) return "";
    const e = nw.e, horiz = Math.abs(e.u.y) < 1e-6, vert = Math.abs(e.u.x) < 1e-6;
    if (!horiz && !vert) return "";
    const s0 = Math.max(0, nw.along - it.w / 2), s1 = Math.min(e.len, nw.along + it.w / 2);
    const P = (t) => (horiz ? e.a.x + e.u.x * t : e.a.y + e.u.y * t);
    const line = (horiz ? e.a.y : e.a.x) + (horiz ? e.nIn.y : e.nIn.x) * fs * 1.4;
    const seg = (t0, t1) => {
      const p = Math.min(P(t0), P(t1)), q = Math.max(P(t0), P(t1));
      return horiz ? dimH(p, q, line, Math.round(q - p), fs, col) : dimV(p, q, line, Math.round(q - p), fs, col);
    };
    return seg(0, s0) + seg(s1, e.len);
  }
  const { b, left, right, top, bottom } = clearances(it, project);
  const col = "#2f7df6";
  const cy = (b.y0 + b.y1) / 2, cx = (b.x0 + b.x1) / 2;
  let s = "";
  s += dimH(left, b.x0, cy, Math.round(b.x0 - left), fs, col);
  s += dimH(b.x1, right, cy, Math.round(right - b.x1), fs, col);
  s += dimV(top, b.y0, cx, Math.round(b.y0 - top), fs, col);
  s += dimV(b.y1, bottom, cx, Math.round(bottom - b.y1), fs, col);
  // own size
  s += dimH(b.x0, b.x1, b.y0 - fs * 0.6, Math.round(b.w), fs, col);
  return s;
}

// Area to show/print: the room outline plus any units outside it, with room for dimensions.
export function planExtents(project, showDims) {
  const room = project.room;
  const fs = fontSize(room);
  const m = room.t + fs * (showDims ? 8.5 : 7);
  const bd = polyBounds(roomPoly(room));
  for (const it of project.items || []) {
    const b = bbox(it);
    bd.x0 = Math.min(bd.x0, b.x0); bd.y0 = Math.min(bd.y0, b.y0);
    bd.x1 = Math.max(bd.x1, b.x1); bd.y1 = Math.max(bd.y1, b.y1);
  }
  return { x: bd.x0 - m, y: bd.y0 - m, w: bd.x1 - bd.x0 + 2 * m, h: bd.y1 - bd.y0 + 2 * m };
}
