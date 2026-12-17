import { DEFAULT_CATALOG, CATEGORIES, TYPES, CAT_COLORS } from "./catalog.js";
import { renderPlan, bbox, planExtents, positionNumbers, STRUCTURAL, isOverhead, fontSize } from "./plan2d.js";
import { View3D } from "./view3d.js";
import { roomPoly, roomEdges, polyBounds, pointInPoly, nearestWall, inwardRotation, segmentsToPoly, polyToSegments, normalizePoly } from "./room.js";
import { parseCSV, toCSV, guessType, parseOpts, optsToString } from "./csv.js";

// ---------------------------------------------------------------- storage
const LS = {
  get(k, d) { try { const v = localStorage.getItem("kp." + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("kp." + k, JSON.stringify(v)); } catch (e) { toast("Could not save: storage full?"); } },
};
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v, d = 0) => (isFinite(parseFloat(v)) ? parseFloat(v) : d);

let catalog = LS.get("catalog", null) || DEFAULT_CATALOG.map((e) => ({ ...e }));
let settings = Object.assign({ company: "Your Company", contact: "", logo: "", designer: "", currency: "€", grid: 50, paper: "A3" }, LS.get("settings", {}));

function newProject() {
  return {
    id: uid(), name: "New kitchen", client: "", address: "", notes: "", designer: settings.designer,
    created: Date.now(), updated: Date.now(), rev: "A",
    room: { w: 6000, d: 4000, h: 3000, t: 150 },
    items: [],
  };
}

let projects = LS.get("projects", {});
let project = projects[LS.get("current", "")] || null;
if (!project) {
  project = newProject();
  projects[project.id] = project;
}
let selectedId = null;
let view = LS.get("view", "split");
let ui = { snap: true, dims: true, names: true };

// ---------------------------------------------------------------- history
let undoStack = [], redoStack = [];
const snapshot = () => JSON.stringify(project);
function commit(before) {
  if (before !== undefined && before !== snapshot()) {
    undoStack.push(before);
    if (undoStack.length > 100) undoStack.shift();
    redoStack = [];
  }
  project.updated = Date.now();
  saveSoon();
  refresh();
}
function change(fn) {
  const before = snapshot();
  fn();
  commit(before);
}
function undo() {
  if (!undoStack.length) return;
  redoStack.push(snapshot());
  project = JSON.parse(undoStack.pop());
  projects[project.id] = project;
  if (!project.items.find((i) => i.id === selectedId)) selectedId = null;
  saveSoon();
  refresh();
}
function redo() {
  if (!redoStack.length) return;
  undoStack.push(snapshot());
  project = JSON.parse(redoStack.pop());
  projects[project.id] = project;
  saveSoon();
  refresh();
}
let saveTimer;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    projects[project.id] = project;
    LS.set("projects", projects);
    LS.set("current", project.id);
  }, 300);
}

// ---------------------------------------------------------------- 3D
const v3 = new View3D($("#view3d"), { onSelect: (id) => select(id) });
let v3dirty = true;
function update3D() {
  v3dirty = true;
  if (view === "2d") return;
  requestAnimationFrame(() => {
    if (!v3dirty) return;
    v3dirty = false;
    v3.update(project, selectedId);
  });
}

// ---------------------------------------------------------------- 2D plan
const svg = $("#plan");
let vb = null; // viewBox {x,y,w,h}
let dragging = null;
let wallMode = false; // "Edit walls": walls and corners can be dragged on the plan
let wallSel = null; // {kind: "edge"|"vertex", i}

function fitPlan() {
  const e = planExtents(project, ui.dims);
  const r = svg.getBoundingClientRect();
  const ar = (r.width || 800) / (r.height || 600);
  let { x, y, w, h } = e;
  if (w / h < ar) { const nw = h * ar; x -= (nw - w) / 2; w = nw; } else { const nh = w / ar; y -= (nh - h) / 2; h = nh; }
  vb = { x, y, w, h };
  applyVB();
}
function applyVB() {
  svg.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
}
function svgPoint(e) {
  const p = svg.createSVGPoint();
  p.x = e.clientX; p.y = e.clientY;
  return p.matrixTransform(svg.getScreenCTM().inverse());
}
function mmPerPx() {
  const r = svg.getBoundingClientRect();
  return vb.w / (r.width || 1);
}

function findClashes() {
  const out = new Set();
  const its = project.items.filter((i) => i.type !== "door" && i.type !== "window" && i.type !== "drain");
  const bs = its.map(bbox);
  for (let i = 0; i < its.length; i++) {
    const a = its[i], A = bs[i], az0 = +a.z || 0, az1 = az0 + +a.h;
    if (a.type !== "column" && a.type !== "wall" && !insideRoom(A)) out.add(a.id);
    for (let j = i + 1; j < its.length; j++) {
      const b = its[j], B = bs[j], bz0 = +b.z || 0, bz1 = bz0 + +b.h;
      if (A.x0 < B.x1 - 1 && A.x1 > B.x0 + 1 && A.y0 < B.y1 - 1 && A.y1 > B.y0 + 1 && az0 < bz1 - 1 && az1 > bz0 + 1) {
        if (a.type === "stand" || b.type === "stand") {
          // an oven standing on its stand is fine
          const st = a.type === "stand" ? a : b, ot = st === a ? b : a;
          if (Math.abs((+ot.z || 0) - (+st.h)) < 30) continue;
        }
        out.add(a.id); out.add(b.id);
      }
    }
  }
  return out;
}

// Is a footprint inside the room outline? (corners, edge midpoints and centre, 1 mm inset)
function insideRoom(b) {
  const poly = roomPoly(project.room);
  const x0 = b.x0 + 1, x1 = b.x1 - 1, y0 = b.y0 + 1, y1 = b.y1 - 1, xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [xm, y0], [xm, y1], [x0, ym], [x1, ym], [xm, ym]].every(([x, y]) => pointInPoly(x, y, poly));
}

function render2D() {
  if (!vb) fitPlan();
  svg.innerHTML = renderPlan(project, { selectedId, clashes: findClashes(), showDims: ui.dims, showNames: ui.names }) + (wallMode ? wallOverlay() : "");
  svg.classList.toggle("wallmode", wallMode);
  $("#wallMode").classList.toggle("on", wallMode);
}

// ---------------------------------------------------------------- wall editing
// Handles drawn over the plan in "Edit walls" mode: a grip on every wall (drag to push the
// wall in or out), a dot on every corner (drag to move it), and each wall's length.
function wallOverlay() {
  const room = project.room, T = room.t;
  const k = mmPerPx() * (document.body.classList.contains("compact") ? 1.4 : 1);
  const f = (v) => Math.round(v);
  let out = `<g class="walledit">`;
  for (const e of roomEdges(room)) {
    const sel = wallSel && wallSel.kind === "edge" && wallSel.i === e.i;
    const mx = (e.a.x + e.b.x) / 2, my = (e.a.y + e.b.y) / 2;
    const ox = mx + e.nOut.x * T / 2, oy = my + e.nOut.y * T / 2;
    const ang = (e.angle * 180) / Math.PI;
    out += `<line x1="${f(e.a.x)}" y1="${f(e.a.y)}" x2="${f(e.b.x)}" y2="${f(e.b.y)}" stroke="${sel ? "#2f7cf6" : e.kind === "open" ? "#e0a100" : "#2f7cf6"}" stroke-opacity="${sel ? 0.9 : 0.35}" stroke-width="${f((sel ? 7 : 4) * k)}" ${e.kind === "open" ? `stroke-dasharray="${f(14 * k)} ${f(8 * k)}"` : ""}/>`;
    out += `<line class="w-hit" data-edge="${e.i}" x1="${f(e.a.x)}" y1="${f(e.a.y)}" x2="${f(e.b.x)}" y2="${f(e.b.y)}" stroke="transparent" stroke-width="${f(Math.max(T + 10 * k, 26 * k))}"/>`;
    out += `<rect class="w-grip" data-edge="${e.i}" x="${f(-17 * k)}" y="${f(-7 * k)}" width="${f(34 * k)}" height="${f(14 * k)}" rx="${f(7 * k)}" fill="${sel ? "#2f7cf6" : "#fff"}" stroke="#2f7cf6" stroke-width="${f(2.5 * k)}" transform="translate(${f(ox)} ${f(oy)}) rotate(${ang.toFixed(2)})"/>`;
    // length label just inside the wall
    const lx = mx + e.nIn.x * 26 * k, ly = my + e.nIn.y * 26 * k;
    const txt = `${Math.round(e.len)}${e.kind === "open" ? " open" : ""}`;
    const tw = txt.length * 7.5 * k + 10 * k;
    out += `<g pointer-events="none" transform="translate(${f(lx)} ${f(ly)})"><rect x="${f(-tw / 2)}" y="${f(-10 * k)}" width="${f(tw)}" height="${f(20 * k)}" rx="${f(4 * k)}" fill="${sel ? "#2f7cf6" : "#fff"}" stroke="#2f7cf6" stroke-width="${f(1 * k)}"/><text text-anchor="middle" dominant-baseline="central" font-size="${f(13 * k)}" font-family="system-ui,sans-serif" font-weight="600" fill="${sel ? "#fff" : "#1d3f73"}">${txt}</text></g>`;
  }
  roomPoly(room).forEach((q, i) => {
    const sel = wallSel && wallSel.kind === "vertex" && wallSel.i === i;
    out += `<circle class="w-vtx" data-vertex="${i}" cx="${f(q.x)}" cy="${f(q.y)}" r="${f(9 * k)}" fill="${sel ? "#2f7cf6" : "#fff"}" stroke="#2f7cf6" stroke-width="${f(3 * k)}"/>`;
  });
  return out + `</g>`;
}

function setWallMode(on) {
  wallMode = on;
  wallSel = null;
  if (on) {
    if (!project.room.poly) project.room.poly = roomPoly(project.room).map((q) => ({ ...q }));
    selectedId = null;
    v3.setSelected(null);
    toast("Drag a wall or a corner. Tap a wall to type its length or mark it open.");
  }
  refresh({ no3d: true });
}

const gridStep = () => Math.max(10, settings.grid || 10);
const snapG = (v) => Math.round(v / gridStep()) * gridStep();

// Push edge i of poly out (delta > 0) or in along its outward normal. A neighbour that runs
// straight on from this wall gets a new corner, so only this wall moves and a step appears.
function moveEdge(poly, i, delta) {
  const P = poly.map((q) => ({ ...q }));
  const e = roomEdges({ poly: P })[i];
  const n = P.length;
  const par = (a, b, c) => Math.abs((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) < 1e-6;
  let ia = i, ib = (i + 1) % n;
  const prev = P[(i - 1 + n) % n], next = P[(i + 2) % n];
  if (par(prev, P[ia], P[ib])) {
    P.splice(ia, 0, { x: P[ia].x, y: P[ia].y, kind: "wall" });
    ia += 1; ib = (ia + 1) % P.length;
  }
  if (par(P[ia], P[ib], next)) {
    P.splice(ib + 1, 0, { x: P[ib].x, y: P[ib].y, kind: P[ib].kind });
    P[ib].kind = "wall";
  }
  for (const j of [ia, ib]) { P[j].x += e.nOut.x * delta; P[j].y += e.nOut.y * delta; }
  return P;
}

// Tidy the outline after an edit: drop zero-length sides, shift it back to (0,0) and move
// everything in the room by the same amount, so nothing jumps on screen.
function finishRoomEdit(keepNear) {
  const room = project.room;
  const raw = room.poly;
  if (Math.abs(polyAreaOf({ poly: raw })) < 250000) return false; // < 0.25 m² — refuse
  const bd = polyBounds(raw);
  const norm = normalizePoly(raw);
  for (const it of project.items) { it.x -= bd.x0; it.y -= bd.y0; }
  if (vb) { vb.x -= bd.x0; vb.y -= bd.y0; }
  room.poly = norm;
  const nb = polyBounds(norm);
  room.w = nb.x1; room.d = nb.y1;
  resnapOpenings();
  wallSel = null;
  if (keepNear) {
    // re-select the wall closest to where the edited one ended up
    const x = keepNear.x - bd.x0, y = keepNear.y - bd.y0;
    let best = null, bdist = Infinity;
    for (const e of roomEdges(room)) {
      const d = Math.hypot((e.a.x + e.b.x) / 2 - x, (e.a.y + e.b.y) / 2 - y);
      if (d < bdist) { bdist = d; best = e.i; }
    }
    if (best !== null) wallSel = { kind: "edge", i: best };
  }
  v3.firstFit = true;
  return true;
}

// openings (doors/windows) standing in wall i, with their positions before an edit
function openingsOnEdge(i) {
  return project.items
    .filter((o) => (o.type === "door" || o.type === "window"))
    .filter((o) => { const nw = nearestWall(project.room, o.x, o.y); return nw && nw.e.i === i && nw.dist < project.room.t + 100; })
    .map((o) => ({ o, x: o.x, y: o.y }));
}

function wallEdit(fn) {
  const before = snapshot();
  const ok = fn();
  if (ok === false) { project = JSON.parse(before); projects[project.id] = project; toast("That would make the room too small."); refresh(); return; }
  commit(before);
}

function pushWall(i, delta) {
  wallEdit(() => {
    const e = roomEdges(project.room)[i];
    const ops = openingsOnEdge(i);
    project.room.poly = moveEdge(roomPoly(project.room), i, delta);
    for (const q of ops) { q.o.x = q.x + e.nOut.x * delta; q.o.y = q.y + e.nOut.y * delta; }
    return finishRoomEdit({ x: (e.a.x + e.b.x) / 2 + e.nOut.x * delta, y: (e.a.y + e.b.y) / 2 + e.nOut.y * delta });
  });
}
function setWallLength(i, len) {
  wallEdit(() => {
    const P = roomPoly(project.room).map((q) => ({ ...q }));
    const n = P.length, e = roomEdges(project.room)[i];
    const d = len - e.len;
    const ib = (i + 1) % n, ic = (i + 2) % n;
    // move the following wall along with the end of this one, so it keeps its own length
    const c = P[ic], b = P[ib];
    const nextPar = Math.abs(e.u.x * (c.y - b.y) - e.u.y * (c.x - b.x)) < 1e-6;
    for (const j of nextPar ? [ib] : [ib, ic]) { P[j].x += e.u.x * d; P[j].y += e.u.y * d; }
    project.room.poly = P;
    const mid = { x: e.a.x + e.u.x * len / 2, y: e.a.y + e.u.y * len / 2 };
    return finishRoomEdit(mid);
  });
}
function setWallKind(i, kind) {
  change(() => { project.room.poly = roomPoly(project.room).map((q) => ({ ...q })); project.room.poly[i].kind = kind; });
}
function splitWall(i) {
  change(() => {
    const P = roomPoly(project.room).map((q) => ({ ...q }));
    const a = P[i], b = P[(i + 1) % P.length];
    P.splice(i + 1, 0, { x: snapG((a.x + b.x) / 2), y: snapG((a.y + b.y) / 2), kind: a.kind });
    project.room.poly = P;
    wallSel = { kind: "edge", i };
  });
  toast("Wall split in two. Drag either half, or mark one half open.");
}
function deleteCorner(i) {
  const P = roomPoly(project.room);
  if (P.length <= 3) return toast("A room needs at least 3 corners.");
  wallEdit(() => { project.room.poly = P.filter((_, j) => j !== i).map((q) => ({ ...q })); return finishRoomEdit(); });
}
function moveCorner(i, x, y) {
  wallEdit(() => { const P = roomPoly(project.room).map((q) => ({ ...q })); P[i].x = x; P[i].y = y; project.room.poly = P; return finishRoomEdit(); });
  wallSel = null;
}
// Grow (d > 0) or shrink the whole floor by d on every side.
function growRoom(d) {
  wallEdit(() => {
    const P = roomPoly(project.room);
    const E = roomEdges(project.room);
    const n = P.length;
    project.room.poly = P.map((q, i) => {
      const A = E[(i - 1 + n) % n].nOut, B = E[i].nOut;
      const k = d / (1 + A.x * B.x + A.y * B.y || 1);
      return { x: q.x + (A.x + B.x) * k, y: q.y + (A.y + B.y) * k, kind: q.kind };
    });
    return finishRoomEdit();
  });
}

function snapMove(it, nx, ny) {
  if (it.type === "door" || it.type === "window") return snapToWall(it, nx, ny);
  it.x = nx; it.y = ny;
  if (!ui.snap) return;
  const b = bbox(it);
  const thr = 12 * mmPerPx();
  const poly = roomPoly(project.room);
  const xs = poly.map((q) => q.x), ys = poly.map((q) => q.y);
  for (const o of project.items) {
    if (o.id === it.id || o.type === "door" || o.type === "window") continue;
    const ob = bbox(o);
    xs.push(ob.x0, ob.x1); ys.push(ob.y0, ob.y1);
  }
  const best = (lo, hi, targets) => {
    let bd = thr, delta = null;
    for (const t of targets) {
      for (const e of [lo, hi]) { const dd = Math.abs(e - t); if (dd < bd) { bd = dd; delta = t - e; } }
    }
    return delta;
  };
  const g = settings.grid || 10;
  const dx = best(b.x0, b.x1, xs), dy = best(b.y0, b.y1, ys);
  it.x += dx !== null ? dx : Math.round(b.x0 / g) * g - b.x0;
  it.y += dy !== null ? dy : Math.round(b.y0 / g) * g - b.y0;
}

// Doors and windows sit in the nearest wall (any wall of the outline), facing into the room.
function snapToWall(it, nx, ny) {
  const room = project.room, T = room.t;
  const nw = nearestWall(room, nx, ny);
  if (!nw) { it.x = nx; it.y = ny; return; }
  const e = nw.e;
  const g = ui.snap ? settings.grid || 10 : 1;
  const half = it.w / 2;
  let along = Math.round((nw.along - half) / g) * g + half;
  along = e.len <= it.w ? e.len / 2 : Math.max(half, Math.min(e.len - half, along));
  it.d = T;
  it.x = e.a.x + e.u.x * along + e.nOut.x * (T / 2);
  it.y = e.a.y + e.u.y * along + e.nOut.y * (T / 2);
  it.rot = Math.round(inwardRotation(e) * 100) / 100;
}

// Pointer handling: one finger/mouse drags a unit or pans; two fingers pinch-zoom and pan.
const pointers = new Map();
let pinch = null;
function startPinch() {
  const [a, b] = [...pointers.values()];
  const r = svg.getBoundingClientRect();
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  pinch = {
    d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
    vb0: { ...vb },
    // plan point under the fingers' midpoint at the start
    p0: { x: vb.x + ((mid.x - r.left) / r.width) * vb.w, y: vb.y + ((mid.y - r.top) / r.height) * vb.h },
  };
}
svg.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 && e.button !== 1) return;
  svg.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    // a second finger turns any drag into a pinch; undo a half-done unit move
    if (dragging && dragging.kind === "item" && dragging.moved) {
      project = JSON.parse(dragging.before);
      projects[project.id] = project;
    }
    dragging = null;
    svg.classList.remove("panning");
    startPinch();
    render2D();
    return;
  }
  if (pointers.size > 2) return;
  const g = e.target.closest(".item");
  const p = svgPoint(e);
  if (wallMode && e.button === 0) {
    const he = e.target.closest("[data-edge]"), hv = e.target.closest("[data-vertex]");
    if (he || hv) {
      const base = roomPoly(project.room).map((q) => ({ ...q }));
      if (he) {
        const i = +he.dataset.edge;
        const ed = roomEdges(project.room)[i];
        dragging = { kind: "edge", i, e: ed, ops: openingsOnEdge(i), p0: p, base, before: snapshot(), moved: false, sx: e.clientX, sy: e.clientY, delta: 0 };
      } else {
        dragging = { kind: "vertex", i: +hv.dataset.vertex, p0: p, base, before: snapshot(), moved: false, sx: e.clientX, sy: e.clientY };
      }
      return;
    }
  }
  if (g && e.button === 0) {
    const it = project.items.find((i) => i.id === g.dataset.id);
    if (!it) return;
    if (selectedId !== it.id) { selectedId = it.id; refresh({ no3d: true }); v3.setSelected(selectedId); }
    dragging = { kind: "item", it, dx: p.x - it.x, dy: p.y - it.y, before: snapshot(), moved: false, sx: e.clientX, sy: e.clientY };
  } else {
    dragging = { kind: "pan", sx: e.clientX, sy: e.clientY, vb: { ...vb }, moved: false };
    svg.classList.add("panning");
  }
});
svg.addEventListener("pointermove", (e) => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const r = svg.getBoundingClientRect();
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const w = Math.max(500, Math.min(200000, pinch.vb0.w * (pinch.d0 / d)));
    const h = pinch.vb0.h * (w / pinch.vb0.w);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    vb = { x: pinch.p0.x - ((mid.x - r.left) / r.width) * w, y: pinch.p0.y - ((mid.y - r.top) / r.height) * h, w, h };
    applyVB();
    return;
  }
  const p = svgPoint(e);
  $("#coords").textContent = `x ${Math.round(p.x)}  y ${Math.round(p.y)} mm`;
  if (!dragging) return;
  if (dragging.kind === "edge" || dragging.kind === "vertex") {
    const d = dragging;
    if (!d.moved && Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) < (e.pointerType === "touch" ? 8 : 3)) return;
    d.moved = true;
    if (d.kind === "edge") {
      const n = d.e.nOut;
      d.delta = snapG((p.x - d.p0.x) * n.x + (p.y - d.p0.y) * n.y);
      project.room.poly = moveEdge(d.base, d.i, d.delta);
      for (const q of d.ops) { q.o.x = q.x + n.x * d.delta; q.o.y = q.y + n.y * d.delta; }
      $("#coords").textContent = `wall ${d.delta >= 0 ? "out" : "in"} ${Math.abs(d.delta)} mm`;
    } else {
      const P = d.base.map((q) => ({ ...q }));
      const n = P.length;
      let x = snapG(p.x), y = snapG(p.y);
      // keep right angles: lock to a neighbour's x or y when close
      const thr = 14 * mmPerPx();
      for (const nb of [P[(d.i - 1 + n) % n], P[(d.i + 1) % n]]) {
        if (Math.abs(p.x - nb.x) < thr) x = nb.x;
        if (Math.abs(p.y - nb.y) < thr) y = nb.y;
      }
      P[d.i].x = x; P[d.i].y = y;
      project.room.poly = P;
    }
    render2D();
    return;
  }
  if (dragging.kind === "item") {
    // ignore finger jitter so a tap selects without nudging the unit
    if (!dragging.moved && Math.abs(e.clientX - dragging.sx) + Math.abs(e.clientY - dragging.sy) < (e.pointerType === "touch" ? 8 : 2)) return;
    dragging.moved = true;
    snapMove(dragging.it, p.x - dragging.dx, p.y - dragging.dy);
    render2D();
    renderProps(true);
  } else {
    const k = mmPerPx();
    const dx = (e.clientX - dragging.sx) * k, dy = (e.clientY - dragging.sy) * k;
    if (Math.abs(e.clientX - dragging.sx) + Math.abs(e.clientY - dragging.sy) > 3) dragging.moved = true;
    vb.x = dragging.vb.x - dx; vb.y = dragging.vb.y - dy;
    applyVB();
  }
});
function pointerEnd(e) {
  pointers.delete(e.pointerId);
  if (pinch) {
    if (pointers.size < 2) pinch = null;
    return;
  }
  if (!dragging) return;
  const d = dragging;
  dragging = null;
  svg.classList.remove("panning");
  if (d.kind === "edge" || d.kind === "vertex") {
    if (!d.moved) {
      wallSel = { kind: d.kind, i: d.i };
      render2D();
      renderProps();
      if (document.body.classList.contains("compact") && openPanelName !== "props") openDrawer("props");
      else updateSelBar();
      return;
    }
    const near = d.kind === "edge" ? { x: (d.e.a.x + d.e.b.x) / 2 + d.e.nOut.x * d.delta, y: (d.e.a.y + d.e.b.y) / 2 + d.e.nOut.y * d.delta } : null;
    if (!finishRoomEdit(near)) {
      project = JSON.parse(d.before); projects[project.id] = project;
      toast("That would make the room too small.");
      refresh();
      return;
    }
    commit(d.before);
    return;
  }
  if (d.kind === "item" && d.moved) commit(d.before);
  if (d.kind === "pan" && !d.moved) {
    if (wallMode && wallSel) { wallSel = null; render2D(); renderProps(); return; }
    if (selectedId) select(null);
    closeDrawer();
  }
}
svg.addEventListener("pointerup", pointerEnd);
svg.addEventListener("pointercancel", pointerEnd);
svg.addEventListener("wheel", (e) => {
  e.preventDefault();
  zoomAt(e.deltaY > 0 ? 1.12 : 1 / 1.12, svgPoint(e));
}, { passive: false });
function zoomAt(f, p) {
  if (!p) p = { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 };
  const nw = Math.max(500, Math.min(200000, vb.w * f));
  const k = nw / vb.w;
  vb = { x: p.x - (p.x - vb.x) * k, y: p.y - (p.y - vb.y) * k, w: nw, h: vb.h * k };
  applyVB();
}
svg.addEventListener("dragover", (e) => e.preventDefault());
svg.addEventListener("drop", (e) => {
  e.preventDefault();
  const id = e.dataTransfer.getData("text/kp-eq");
  if (id) addEquipment(id, svgPoint(e));
});
new ResizeObserver(() => { if (vb) { const keep = { ...vb }; fitAspect(keep); } }).observe(svg);
function fitAspect(keep) {
  const r = svg.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const cx = keep.x + keep.w / 2, cy = keep.y + keep.h / 2;
  const h = keep.w * (r.height / r.width);
  vb = { x: keep.x, y: cy - h / 2, w: keep.w, h };
  applyVB();
}

// ---------------------------------------------------------------- items
function addEquipment(eqId, at) {
  const eq = catalog.find((c) => c.id === eqId);
  if (!eq) return;
  const it = {
    id: uid(), eqId: eq.id, name: eq.name, sku: eq.sku, cat: eq.cat, type: eq.type,
    w: +eq.w, d: +eq.d, h: +eq.h, z: +eq.z || 0, price: +eq.price || 0, url: eq.url || "",
    opts: { ...(eq.opts || {}) }, x: 0, y: 0, rot: 0, note: "",
  };
  if (it.type === "column" || it.type === "wall") it.h = project.room.h;
  const room = project.room;
  const p = at || freeSpot(it);
  change(() => {
    project.items.push(it);
    if (it.type === "door" || it.type === "window") snapToWall(it, p.x, p.y);
    else {
      const was = ui.snap;
      snapMove(it, p.x, p.y);
      ui.snap = was;
      // keep inside the room
      const b = bbox(it);
      if (b.x0 < 0) it.x -= b.x0; if (b.y0 < 0) it.y -= b.y0;
      if (b.x1 > room.w) it.x -= b.x1 - room.w; if (b.y1 > room.d) it.y -= b.y1 - room.d;
    }
    selectedId = it.id;
  });
}
// first gap along the top wall, else the room centre
function freeSpot(it) {
  const room = project.room;
  for (let y = it.d / 2; y + it.d / 2 <= room.d; y += 100) {
    for (let x = it.w / 2; x + it.w / 2 <= room.w; x += 50) {
      const t = { ...it, x, y };
      const b = bbox(t);
      if (!insideRoom(b)) continue;
      const hit = project.items.some((o) => {
        if (o.type === "door" || o.type === "window") return false;
        const ob = bbox(o), z0 = +it.z || 0, z1 = z0 + it.h, oz0 = +o.z || 0, oz1 = oz0 + +o.h;
        return b.x0 < ob.x1 && b.x1 > ob.x0 && b.y0 < ob.y1 && b.y1 > ob.y0 && z0 < oz1 && z1 > oz0;
      });
      if (!hit) return { x, y };
    }
    if (y > room.d / 2) break;
  }
  return { x: room.w / 2, y: room.d / 2 };
}
const selItem = () => project.items.find((i) => i.id === selectedId);
function select(id) {
  selectedId = id;
  refresh({ no3d: true });
  v3.setSelected(id);
}
function rotateSel(deg = 90) {
  const it = selItem();
  if (!it || it.type === "door" || it.type === "window") return;
  change(() => { it.rot = (((+it.rot || 0) + deg) % 360 + 360) % 360; });
}
function deleteSel() {
  if (!selectedId) return;
  change(() => { project.items = project.items.filter((i) => i.id !== selectedId); selectedId = null; });
}
function duplicateSel() {
  const it = selItem();
  if (!it) return;
  const c = { ...JSON.parse(JSON.stringify(it)), id: uid() };
  const b = bbox(it);
  change(() => {
    project.items.push(c);
    if (c.type === "door" || c.type === "window") snapToWall(c, it.x + it.w + 200, it.y + it.w + 200);
    else c.x = it.x + b.w; // place right next to the original
    selectedId = c.id;
  });
}
function nudge(dx, dy) {
  const it = selItem();
  if (!it) return;
  change(() => {
    if (it.type === "door" || it.type === "window") snapToWall(it, it.x + dx, it.y + dy);
    else { it.x += dx; it.y += dy; }
  });
}

// ---------------------------------------------------------------- refresh
function refresh(o = {}) {
  render2D();
  renderProps();
  renderBOM();
  $("#projName").value = project.name;
  $("#btnUndo").disabled = !undoStack.length;
  $("#btnRedo").disabled = !redoStack.length;
  updateSelBar();
  if (!o.no3d) update3D();
}

// ---------------------------------------------------------------- catalog sidebar
function renderCatFilter() {
  const cats = [...new Set([...CATEGORIES, ...catalog.map((c) => c.cat)])].filter((c) => catalog.some((e) => e.cat === c));
  $("#catFilter").innerHTML = `<option value="">All categories</option>` + cats.map((c) => `<option>${esc(c)}</option>`).join("");
}
function renderCatalogList() {
  const q = $("#catSearch").value.trim().toLowerCase();
  const f = $("#catFilter").value;
  const list = catalog.filter((e) => (!f || e.cat === f) && (!q || `${e.name} ${e.sku} ${e.cat} ${e.w}x${e.d}x${e.h} ${e.w}×${e.d}`.toLowerCase().includes(q)));
  const groups = {};
  for (const e of list) (groups[e.cat] = groups[e.cat] || []).push(e);
  const order = [...CATEGORIES, ...Object.keys(groups).filter((c) => !CATEGORIES.includes(c))];
  let h = "";
  for (const c of order) {
    if (!groups[c]) continue;
    h += `<div class="cat-group">${esc(c)}</div>`;
    for (const e of groups[c]) {
      const sw = e.img ? `<img src="${esc(e.img)}" alt="" loading="lazy" onerror="this.remove()">` : esc(e.type.slice(0, 4));
      h += `<div class="cat-item" draggable="true" data-eq="${esc(e.id)}" title="${esc(e.name)}${e.sku ? " · " + esc(e.sku) : ""}">
        <div class="sw" style="background:${CAT_COLORS[e.cat] || "#e3e6ea"}">${sw}</div>
        <div><div class="nm">${esc(e.name)}</div><div class="dm">${e.w} × ${e.d} × ${e.h} mm${e.sku ? " · " + esc(e.sku) : ""}</div></div>
      </div>`;
    }
  }
  $("#catList").innerHTML = h || `<div class="muted small">No equipment matches.</div>`;
}
$("#catSearch").addEventListener("input", renderCatalogList);
$("#catFilter").addEventListener("change", renderCatalogList);
$("#catList").addEventListener("click", (e) => { const c = e.target.closest(".cat-item"); if (c) addEquipment(c.dataset.eq); });
$("#catList").addEventListener("dragstart", (e) => {
  const c = e.target.closest(".cat-item");
  if (c) { e.dataTransfer.setData("text/kp-eq", c.dataset.eq); e.dataTransfer.effectAllowed = "copy"; }
});

// ---------------------------------------------------------------- properties panel
const fmtMoney = (v) => `${(+v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${settings.currency}`;

function renderProps(liveOnly = false) {
  const el = $("#props");
  const it = selItem();
  if (liveOnly && it) {
    const b = bbox(it);
    const fx = $("#pX"), fy = $("#pY");
    if (fx) fx.value = Math.round(b.x0);
    if (fy) fy.value = Math.round(b.y0);
    return;
  }
  if (document.activeElement && el.contains(document.activeElement) && document.activeElement.matches("input,textarea,select") && !liveOnly) {
    // don't rebuild while the user is typing in the panel; just refresh positions
    if (it) { const b = bbox(it); const fx = $("#pX"), fy = $("#pY"); if (fx && document.activeElement !== fx) fx.value = Math.round(b.x0); if (fy && document.activeElement !== fy) fy.value = Math.round(b.y0); }
    return;
  }
  if (wallMode && wallSel) return renderWallProps(el);
  if (!it) return renderRoomProps(el);
  const b = bbox(it);
  const nums = positionNumbers(project.items);
  const isOpening = it.type === "door" || it.type === "window";
  const clash = findClashes().has(it.id);
  el.innerHTML = `<div class="props">
    <h3>${nums.get(it.id) ? `#${nums.get(it.id)} · ` : ""}${esc(it.name)}</h3>
    <div class="sub">${esc(it.cat)} · ${esc(it.type)}${it.sku ? " · " + esc(it.sku) : ""}</div>
    ${clash ? `<div class="warn">⚠ Overlaps another unit or sticks out of the room.</div>` : ""}
    <div class="btn-row">
      ${isOpening ? "" : `<button id="pRot">⟳ Rotate 90°</button>`}
      <button id="pDup">⧉ Duplicate</button>
      <button id="pDel" class="danger">🗑 Delete</button>
      ${it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener"><button>🔗 Product</button></a>` : ""}
    </div>
    <div class="field"><label>Name</label><input id="pName" value="${esc(it.name)}"></div>
    <div class="section"><div class="t">Position (mm)</div>
      <div class="field"><label>From left wall</label><input id="pX" type="number" step="10" value="${Math.round(b.x0)}"></div>
      <div class="field"><label>From top wall</label><input id="pY" type="number" step="10" value="${Math.round(b.y0)}"></div>
      ${isOpening ? "" : `<div class="field"><label>Rotation °</label>
        <select id="pRotSel">${[0, 90, 180, 270].map((a) => `<option ${+it.rot === a ? "selected" : ""}>${a}</option>`).join("")}${[0, 90, 180, 270].includes(+it.rot) ? "" : `<option selected>${it.rot}</option>`}</select></div>`}
      <div class="field"><label>Mounting height</label><input id="pZ" type="number" step="10" value="${+it.z || 0}"></div>
    </div>
    <div class="section"><div class="t">Size (mm)</div>
      <div class="row3">
        <div><label>Width</label><input id="pW" type="number" step="10" value="${it.w}"></div>
        <div><label>Depth</label><input id="pD" type="number" step="10" value="${it.d}" ${isOpening ? "disabled" : ""}></div>
        <div><label>Height</label><input id="pH" type="number" step="10" value="${it.h}"></div>
      </div>
      <div class="field"><label>Model options</label><input id="pOpts" value="${esc(optsToString(it.opts))}" placeholder="doors=2; burners=6"></div>
    </div>
    <div class="section"><div class="t">Quote</div>
      <div class="field"><label>Price (${esc(settings.currency)})</label><input id="pPrice" type="number" step="0.01" value="${+it.price || 0}"></div>
      <div class="field"><label>SKU</label><input id="pSku" value="${esc(it.sku)}"></div>
      <div class="field full"><label>Note (shown in legend)</label><textarea id="pNote" rows="2">${esc(it.note || "")}</textarea></div>
    </div>
    <p class="muted small kbd-tips">Tips: drag to move · <b>R</b> rotate · <b>Del</b> delete · <b>Ctrl+D</b> duplicate · arrows nudge 10 mm (Shift = 100 mm).</p>
  </div>`;

  const on = (id, ev, fn) => { const x = $("#" + id); if (x) x.addEventListener(ev, fn); };
  on("pRot", "click", () => rotateSel(90));
  on("pDup", "click", duplicateSel);
  on("pDel", "click", deleteSel);
  const setField = (id, fn) => on(id, "change", (e) => change(() => fn(e.target.value)));
  setField("pName", (v) => (it.name = v));
  setField("pX", (v) => { const bb = bbox(it); const nx = it.x + (num(v) - bb.x0); isOpening ? snapToWall(it, nx, it.y) : (it.x = nx); });
  setField("pY", (v) => { const bb = bbox(it); const ny = it.y + (num(v) - bb.y0); isOpening ? snapToWall(it, it.x, ny) : (it.y = ny); });
  setField("pRotSel", (v) => (it.rot = num(v)));
  setField("pZ", (v) => (it.z = num(v)));
  // resize keeping the top-left corner (as seen on the plan) fixed
  const resize = (k, v) => {
    const bb = bbox(it);
    it[k] = Math.max(10, num(v, it[k]));
    if (isOpening) return snapToWall(it, it.x, it.y);
    const nb = bbox(it);
    it.x += bb.x0 - nb.x0; it.y += bb.y0 - nb.y0;
  };
  setField("pW", (v) => resize("w", v));
  setField("pD", (v) => resize("d", v));
  setField("pH", (v) => (it.h = Math.max(1, num(v, it.h))));
  setField("pOpts", (v) => (it.opts = parseOpts(v)));
  setField("pPrice", (v) => (it.price = num(v)));
  setField("pSku", (v) => (it.sku = v));
  setField("pNote", (v) => (it.note = v));
}

function renderWallProps(el) {
  const room = project.room;
  const P = roomPoly(room), E = roomEdges(room);
  if (wallSel.i >= P.length) { wallSel = null; return renderRoomProps(el); }
  if (wallSel.kind === "edge") {
    const e = E[wallSel.i];
    el.innerHTML = `<div class="props">
      <h3>Wall ${wallSel.i + 1} of ${E.length}</h3>
      <p class="wall-hint">Drag the wall's grip on the plan to push it in or out, or type exact values here.</p>
      <div class="section"><div class="t">Type</div>
        <div class="seg2"><button data-k="wall" class="${e.kind === "wall" ? "on" : ""}">▮ Wall</button><button data-k="open" class="${e.kind === "open" ? "on" : ""}">┆ Open (no wall)</button></div>
      </div>
      <div class="section"><div class="t">Length (inside, mm)</div>
        <div class="field"><label>Length</label><input id="wLen" type="number" step="10" value="${Math.round(e.len)}"></div>
      </div>
      <div class="section"><div class="t">Move this wall</div>
        <div class="btn-row tight"><button data-push="-500">⟵ in 500</button><button data-push="-100">in 100</button><button data-push="100">out 100</button><button data-push="500">out 500 ⟶</button></div>
        <div class="field" style="margin-top:6px"><label>Move by (mm, + = out)</label><input id="wPush" type="number" step="10" placeholder="e.g. 250"></div>
      </div>
      <div class="section"><div class="t">More</div>
        <div class="btn-row"><button id="wSplit">✂ Split into two walls</button></div>
        <div class="btn-row"><button id="wDone">✓ Done</button></div>
      </div>
    </div>`;
    el.querySelectorAll("[data-k]").forEach((b) => (b.onclick = () => setWallKind(wallSel.i, b.dataset.k)));
    el.querySelectorAll("[data-push]").forEach((b) => (b.onclick = () => pushWall(wallSel.i, +b.dataset.push)));
    $("#wLen").onchange = (ev) => { const v = num(ev.target.value, e.len); if (v >= 50) setWallLength(wallSel.i, v); };
    $("#wPush").onchange = (ev) => { const v = num(ev.target.value, 0); if (v) pushWall(wallSel.i, v); };
    $("#wSplit").onclick = () => splitWall(wallSel.i);
    $("#wDone").onclick = () => { wallSel = null; refresh({ no3d: true }); };
  } else {
    const q = P[wallSel.i];
    el.innerHTML = `<div class="props">
      <h3>Corner ${wallSel.i + 1}</h3>
      <p class="wall-hint">Drag the corner on the plan (it locks to right angles), or type its position.</p>
      <div class="section"><div class="t">Position (mm)</div>
        <div class="field"><label>X</label><input id="cX" type="number" step="10" value="${Math.round(q.x)}"></div>
        <div class="field"><label>Y</label><input id="cY" type="number" step="10" value="${Math.round(q.y)}"></div>
      </div>
      <div class="btn-row"><button id="cDel" class="danger">🗑 Remove corner</button><button id="wDone">✓ Done</button></div>
    </div>`;
    const upd = () => moveCorner(wallSel.i, num($("#cX").value, q.x), num($("#cY").value, q.y));
    $("#cX").onchange = upd; $("#cY").onchange = upd;
    $("#cDel").onclick = () => { const i = wallSel.i; wallSel = null; deleteCorner(i); };
    $("#wDone").onclick = () => { wallSel = null; refresh({ no3d: true }); };
  }
}

function renderRoomProps(el) {
  const r = project.room;
  el.innerHTML = `<div class="props">
    <h3>Room & project</h3>
    <div class="sub">Select a unit on the plan to edit it.</div>
    <div class="section"><div class="t">Room (inside, mm)</div>
      ${r.poly ? `<div class="small" style="margin-bottom:8px">Custom shape · ${r.poly.length} sides · overall ${r.w} × ${r.d}</div>
      <div class="row3"><div><label>Height</label><input id="rH" type="number" step="10" value="${r.h}"></div></div>` : `
      <div class="row3">
        <div><label>Width</label><input id="rW" type="number" step="10" value="${r.w}"></div>
        <div><label>Depth</label><input id="rD" type="number" step="10" value="${r.d}"></div>
        <div><label>Height</label><input id="rH" type="number" step="10" value="${r.h}"></div>
      </div>`}
      <div class="btn-row"><button id="rWalls" class="${wallMode ? "primary" : ""}">🧱 ${wallMode ? "Stop editing walls" : "Edit walls on the plan"}</button></div>
      <div class="btn-row"><button id="rShape">📐 ${r.poly ? "Type the room shape…" : "Custom room shape…"}</button></div>
      <div class="field"><label>Floor, all sides</label><div class="btn-row tight" style="margin:0"><button data-grow="-100">− 100</button><button data-grow="100">+ 100</button><button data-grow="500">+ 500</button></div></div>
      <div class="field"><label>Wall height</label><div class="btn-row tight" style="margin:0"><button data-hgt="-100">− 100</button><button data-hgt="100">+ 100</button></div></div>
      <div class="field"><label>Wall thickness</label><input id="rT" type="number" step="10" value="${r.t}"></div>
      <div class="field"><label>Snap grid</label><select id="rGrid">${[1, 10, 25, 50, 100].map((g) => `<option value="${g}" ${settings.grid == g ? "selected" : ""}>${g === 1 ? "off" : g + " mm"}</option>`).join("")}</select></div>
    </div>
    <div class="section"><div class="t">Project</div>
      <div class="field"><label>Client</label><input id="jClient" value="${esc(project.client)}"></div>
      <div class="field"><label>Site address</label><input id="jAddr" value="${esc(project.address)}"></div>
      <div class="field"><label>Designer</label><input id="jDes" value="${esc(project.designer)}"></div>
      <div class="field"><label>Revision</label><input id="jRev" value="${esc(project.rev || "A")}"></div>
      <div class="field full"><label>Notes (printed on blueprint)</label><textarea id="jNotes" rows="4">${esc(project.notes)}</textarea></div>
    </div>
    <div class="section"><div class="t">Summary</div>
      <div class="small">${project.items.filter((i) => !STRUCTURAL.has(i.type)).length} units · floor ${(Math.abs(polyAreaOf(r)) / 1e6).toFixed(2)} m²</div>
    </div>
  </div>`;
  const bind = (id, fn) => $("#" + id).addEventListener("change", (e) => change(() => fn(e.target.value)));
  const roomChange = (k, v) => {
    r[k] = Math.max(k === "t" ? 50 : 500, num(v, r[k]));
    // keep doors/windows on their walls
    resnapOpenings();
    vb = null;
  };
  if (!r.poly) {
    bind("rW", (v) => roomChange("w", v));
    bind("rD", (v) => roomChange("d", v));
  }
  $("#rShape").onclick = showShapeEditor;
  $("#rWalls").onclick = () => setWallMode(!wallMode);
  el.querySelectorAll("[data-grow]").forEach((b) => (b.onclick = () => growRoom(+b.dataset.grow)));
  el.querySelectorAll("[data-hgt]").forEach((b) => (b.onclick = () => change(() => {
    r.h = Math.max(1500, r.h + +b.dataset.hgt);
    for (const it of project.items) if (it.type === "column" || it.type === "wall") it.h = r.h;
  })));
  bind("rH", (v) => roomChange("h", v));
  bind("rT", (v) => roomChange("t", v));
  $("#rGrid").addEventListener("change", (e) => { settings.grid = +e.target.value; LS.set("settings", settings); });
  bind("jClient", (v) => (project.client = v));
  bind("jAddr", (v) => (project.address = v));
  bind("jDes", (v) => (project.designer = v));
  bind("jRev", (v) => (project.rev = v));
  bind("jNotes", (v) => (project.notes = v));
}

function polyAreaOf(room) {
  const poly = roomPoly(room);
  let a = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p.x * q.y - q.x * p.y; }
  return a / 2;
}

// ---------------------------------------------------------------- room shape editor
// The outline is entered like a tape-measure walk: start at a corner, go clockwise, and for each
// side give its direction, length and whether it is a wall or open. The last side closes itself.
const DIR_LABEL = { right: "→ Right", down: "↓ Down", left: "← Left", up: "↑ Up" };
function showShapeEditor() {
  const start = polyToSegments(roomPoly(project.room));
  let segs = start.segments.map((x) => ({ ...x }));
  let closeKind = start.closeKind;
  const draw = () => {
    const poly = segmentsToPoly(segs, closeKind);
    const ok = poly.length >= 3 && Math.abs(polyAreaOf({ poly })) > 1000;
    let closing = "";
    if (poly.length >= 3) {
      // the closing side runs from where the walk ended back to the start
      let x = 0, y = 0;
      const D = { right: [1, 0], down: [0, 1], left: [-1, 0], up: [0, -1] };
      for (const sg of segs) { x += D[sg.dir][0] * sg.len; y += D[sg.dir][1] * sg.len; }
      const len = Math.round(Math.hypot(x, y));
      closing = len < 1 ? "already closed" : `${len} mm back to the start${Math.abs(x) > 1 && Math.abs(y) > 1 ? " (diagonal)" : ""}`;
    }
    let preview = "";
    if (ok) {
      const bd = polyBounds(poly);
      const room = { ...project.room, poly, w: bd.x1, d: bd.y1 };
      const tmp = { room, items: [] };
      const e = planExtents(tmp, true);
      preview = `<svg viewBox="${e.x} ${e.y} ${e.w} ${e.h}" style="width:100%;max-height:340px;background:#fff;border:1px solid var(--line);border-radius:8px">${uniqueIds(renderPlan(tmp, { showDims: true, print: true }), "s")}</svg>`;
    }
    openModal(`<h2>Room shape <button id="mClose">✕</button></h2>
      <p class="muted small" style="margin-top:-6px">Start at a corner and walk around the room <b>clockwise</b>. For each side, give its direction and length (inside measurements, mm).
      Mark sides that have no wall (an opening into another room) as <b>Open</b>. Doors and windows are added later from the <i>Room</i> category, on top of a wall. The last side closes the outline by itself.</p>
      <div class="btn-row"><button id="sRect">Start from a rectangle</button><button id="sL">Start from an L-shape</button></div>
      <table class="grid"><thead><tr><th>#</th><th>Direction</th><th>Length (mm)</th><th>Type</th><th></th></tr></thead><tbody>
      ${segs.map((sg, i) => `<tr data-i="${i}"><td>${i + 1}</td>
        <td><select data-k="dir">${Object.entries(DIR_LABEL).map(([k, v]) => `<option value="${k}" ${sg.dir === k ? "selected" : ""}>${v}</option>`).join("")}</select></td>
        <td><input data-k="len" type="number" step="10" min="0" value="${sg.len}" style="width:110px"></td>
        <td><select data-k="kind"><option value="wall" ${sg.kind !== "open" ? "selected" : ""}>Wall</option><option value="open" ${sg.kind === "open" ? "selected" : ""}>Open</option></select></td>
        <td style="white-space:nowrap"><button data-a="ins" title="Insert a side after this one">＋</button> <button data-a="del" class="danger" title="Remove">✕</button></td></tr>`).join("")}
      <tr><td>${segs.length + 1}</td><td colspan="2" class="muted small">Closing side: ${closing}</td>
        <td><select id="sClose"><option value="wall" ${closeKind !== "open" ? "selected" : ""}>Wall</option><option value="open" ${closeKind === "open" ? "selected" : ""}>Open</option></select></td><td></td></tr>
      </tbody></table>
      <div class="btn-row"><button id="sAdd">＋ Add side</button></div>
      ${preview || `<div class="warn">The outline needs at least three sides that enclose an area.</div>`}
      <div class="btn-row"><button class="primary" id="sSave" ${ok ? "" : "disabled"}>Use this shape</button>
        ${project.room.poly ? `<button id="sPlain">Back to a plain rectangle</button>` : ""}<button id="sCancel">Cancel</button></div>`);
    $("#mClose").onclick = $("#sCancel").onclick = closeModal;
    $$("#modalBox tr[data-i]").forEach((tr) => {
      const i = +tr.dataset.i;
      tr.querySelectorAll("[data-k]").forEach((el) => el.addEventListener("change", () => {
        const k = el.dataset.k;
        segs[i][k] = k === "len" ? Math.max(0, num(el.value)) : el.value;
        draw();
      }));
      tr.querySelector('[data-a="ins"]').onclick = () => { segs.splice(i + 1, 0, { dir: segs[i].dir, len: 1000, kind: "wall" }); draw(); };
      tr.querySelector('[data-a="del"]').onclick = () => { segs.splice(i, 1); draw(); };
    });
    $("#sClose").onchange = (e) => { closeKind = e.target.value; draw(); };
    $("#sAdd").onclick = () => { segs.push({ dir: "right", len: 1000, kind: "wall" }); draw(); };
    $("#sRect").onclick = () => { segs = [{ dir: "right", len: 6000, kind: "wall" }, { dir: "down", len: 4000, kind: "wall" }, { dir: "left", len: 6000, kind: "wall" }]; closeKind = "wall"; draw(); };
    $("#sL").onclick = () => {
      segs = [{ dir: "right", len: 6000, kind: "wall" }, { dir: "down", len: 2500, kind: "wall" }, { dir: "left", len: 2500, kind: "wall" },
        { dir: "down", len: 2000, kind: "wall" }, { dir: "left", len: 3500, kind: "wall" }];
      closeKind = "wall"; draw();
    };
    if ($("#sPlain")) $("#sPlain").onclick = () => {
      closeModal();
      change(() => { delete project.room.poly; resnapOpenings(); vb = null; });
    };
    $("#sSave").onclick = () => {
      if (!ok) return;
      closeModal();
      change(() => {
        const bd = polyBounds(poly);
        project.room.poly = poly;
        project.room.w = bd.x1;
        project.room.d = bd.y1;
        resnapOpenings();
        vb = null;
      });
      v3.firstFit = true;
    };
  };
  draw();
}
function resnapOpenings() {
  for (const it of project.items) if (it.type === "door" || it.type === "window") snapToWall(it, it.x, it.y);
}

// ---------------------------------------------------------------- equipment list (BOM)
function bomRows() {
  const nums = positionNumbers(project.items);
  const groups = new Map();
  for (const it of project.items) {
    if (STRUCTURAL.has(it.type)) continue;
    const key = [it.eqId, it.name, it.sku, it.w, it.d, it.h, it.price].join("|");
    if (!groups.has(key)) groups.set(key, { ...it, qty: 0, pos: [], ids: [] });
    const g = groups.get(key);
    g.qty++; g.pos.push(nums.get(it.id)); g.ids.push(it.id);
  }
  return [...groups.values()].sort((a, b) => a.pos[0] - b.pos[0]);
}
function renderBOM() {
  const rows = bomRows();
  const total = rows.reduce((s, r) => s + r.qty * (+r.price || 0), 0);
  const count = rows.reduce((s, r) => s + r.qty, 0);
  $("#bomSummary").textContent = `${count} units · ${fmtMoney(total)}`;
  $("#bomBody").innerHTML = rows.length
    ? `<table class="grid"><thead><tr><th>Pos.</th><th class="num">Qty</th><th>Equipment</th><th>SKU</th><th>W × D × H (mm)</th><th class="num">Unit price</th><th class="num">Total</th></tr></thead><tbody>
      ${rows.map((r) => `<tr data-id="${r.ids[0]}" class="${r.ids.includes(selectedId) ? "sel" : ""}"><td>${r.pos.join(", ")}</td><td class="num">${r.qty}</td><td>${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a>` : esc(r.name)}</td><td>${esc(r.sku)}</td><td>${r.w} × ${r.d} × ${r.h}</td><td class="num">${fmtMoney(r.price)}</td><td class="num">${fmtMoney(r.qty * r.price)}</td></tr>`).join("")}
      <tr><td colspan="6" class="num"><b>Total</b></td><td class="num"><b>${fmtMoney(total)}</b></td></tr></tbody></table>`
    : `<div class="muted small" style="padding:6px 0">No equipment placed yet.</div>`;
}
$("#bomHead").addEventListener("click", () => {
  $("#bom").classList.toggle("open");
  $("#bomHead span").textContent = ($("#bom").classList.contains("open") ? "▾" : "▴") + " Equipment list";
});
$("#bomBody").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-id]"); if (tr && !e.target.closest("a")) select(tr.dataset.id); });

// ---------------------------------------------------------------- views & toolbar
function setView(v) {
  if (v === "split" && document.body.classList.contains("compact")) v = "2d";
  view = v;
  LS.set("view", v);
  $("#stage").className = "view-" + v;
  $$("#viewSeg button").forEach((b) => b.classList.toggle("on", b.dataset.view === v));
  setTimeout(() => { fitPlan(); if (v !== "2d") { v3.resize(); update3D(); } }, 0);
}
$$("#viewSeg button").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
$("#zoomFit").onclick = fitPlan;
$("#zoomIn").onclick = () => zoomAt(1 / 1.25);
$("#zoomOut").onclick = () => zoomAt(1.25);
$("#optSnap").onchange = (e) => (ui.snap = e.target.checked);
$("#wallMode").onclick = () => setWallMode(!wallMode);
$("#optDims").onchange = (e) => { ui.dims = e.target.checked; render2D(); };
$("#optNames").onchange = (e) => { ui.names = e.target.checked; render2D(); };
$$("[data-cam]").forEach((b) => (b.onclick = () => v3.fit(b.dataset.cam)));
$("#wallMode").onchange = (e) => (v3.wallMode = e.target.value);
$("#btnUndo").onclick = undo;
$("#btnRedo").onclick = redo;
$("#projName").addEventListener("change", (e) => change(() => (project.name = e.target.value || "Untitled")));

document.addEventListener("keydown", (e) => {
  const typing = e.target.matches("input, textarea, select");
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "z" && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && e.key.toLowerCase() === "y" && !typing) { e.preventDefault(); redo(); return; }
  if (e.key === "Escape") {
    closeModal(); $("#exportMenu").classList.remove("open");
    if (!typing && wallMode) { wallSel ? (wallSel = null, refresh({ no3d: true })) : setWallMode(false); return; }
    if (!typing) select(null);
    return;
  }
  if (typing || !$("#modal").classList.contains("hidden")) return;
  if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); duplicateSel(); return; }
  if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); deleteSel(); }
  else if (e.key.toLowerCase() === "r" && !mod) rotateSel(e.shiftKey ? -90 : 90);
  else if (e.key.startsWith("Arrow") && selectedId) {
    e.preventDefault();
    const s = e.shiftKey ? 100 : 10;
    nudge(e.key === "ArrowLeft" ? -s : e.key === "ArrowRight" ? s : 0, e.key === "ArrowUp" ? -s : e.key === "ArrowDown" ? s : 0);
  }
});

// ---------------------------------------------------------------- compact (tablet / phone) layout
// Below ~1280 px, or on touch screens, only the 2D or 3D view stays on screen. Everything
// else (catalog, properties, equipment list, project menu) opens from the icon sidebar
// in a slide-out panel. The same DOM elements are moved into the panel, so all their
// behaviour is shared with the desktop layout.
const compactMQ = window.matchMedia("(max-width: 1279px), (pointer: coarse) and (max-width: 1600px)");
const PANELS = {
  equip: { el: $("aside.left"), title: "Add equipment" },
  props: { el: $("#props"), title: "Edit" },
  bom: { el: $("#bom"), title: "Equipment list" },
  menu: { el: $("#menuPanel"), title: "Project & export" },
};
for (const p of Object.values(PANELS)) {
  p.home = document.createComment("panel-home");
  p.el.parentNode.insertBefore(p.home, p.el);
}
let openPanelName = null;
const isCompact = () => document.body.classList.contains("compact");
function openDrawer(name) {
  if (openPanelName === name) return closeDrawer();
  closeDrawer(true);
  const p = PANELS[name];
  openPanelName = name;
  $("#drawerTitle").textContent = p.title;
  $("#drawerBody").appendChild(p.el);
  p.el.classList.add("in-drawer");
  document.body.classList.add("drawer-open");
  $$("#rail [data-panel]").forEach((b) => b.classList.toggle("on", b.dataset.panel === name));
  if (name === "props") renderProps();
  updateSelBar();
}
function closeDrawer(keepClass) {
  if (!openPanelName) return;
  const p = PANELS[openPanelName];
  p.el.classList.remove("in-drawer");
  p.home.parentNode.insertBefore(p.el, p.home.nextSibling);
  openPanelName = null;
  if (!keepClass) document.body.classList.remove("drawer-open");
  $$("#rail [data-panel]").forEach((b) => b.classList.remove("on"));
  updateSelBar();
}
function applyCompact() {
  const c = compactMQ.matches;
  document.body.classList.toggle("compact", c);
  document.documentElement.style.setProperty("--top-h", $(".topbar").offsetHeight + "px");
  if (!c) closeDrawer();
  if (c && view === "split") setView("2d");
  else setTimeout(() => { if (vb) fitPlan(); v3.resize(); }, 50);
  updateSelBar();
}
compactMQ.addEventListener("change", applyCompact);
// folding/unfolding or rotating the tablet: refit the plan and keep the panel under the top bar
let resizeT;
window.addEventListener("resize", () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => {
    document.documentElement.style.setProperty("--top-h", $(".topbar").offsetHeight + "px");
    if (isCompact()) { fitPlan(); v3.resize(); v3.fit(); }
  }, 150);
});
$$("#rail [data-panel]").forEach((b) => (b.onclick = () => openDrawer(b.dataset.panel)));
$("#rail [data-rail=undo]").onclick = undo;
$("#rail [data-rail=redo]").onclick = redo;
$("#drawerClose").onclick = () => closeDrawer();
$("#menuPanel").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-go]");
  if (!btn) return;
  const go = btn.dataset.go;
  closeDrawer();
  if (go === "projects") showProjects();
  else if (go === "print") printBlueprint();
  else if (go === "catalog") showCatalogManager();
  else if (go === "settings") $("#btnSettings").click();
  else $(`#exportMenu [data-act="${go}"]`).click();
});
// adding from the catalog on a tablet: close the panel so the new unit is visible
$("#catList").addEventListener("click", (e) => {
  if (isCompact() && e.target.closest(".cat-item")) { closeDrawer(); toast("Added — drag it into place"); }
});
function updateSelBar() {
  const it = selItem();
  const show = isCompact() && it && !openPanelName;
  $("#selBar").classList.toggle("show", !!show);
  if (it) $("#selName").textContent = it.name;
  const rot = $('#selBar [data-sel="rot"]');
  rot.style.display = it && (it.type === "door" || it.type === "window") ? "none" : "";
  $("#rail [data-rail=undo]").disabled = !undoStack.length;
  $("#rail [data-rail=redo]").disabled = !redoStack.length;
  if (openPanelName === "props") $("#drawerTitle").textContent = wallMode && wallSel ? (wallSel.kind === "edge" ? "Edit wall" : "Edit corner") : it ? "Edit unit" : "Room & project";
}
$("#selBar").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-sel]");
  if (!btn) return;
  const a = btn.dataset.sel;
  if (a === "rot") rotateSel(90);
  if (a === "dup") duplicateSel();
  if (a === "del") deleteSel();
  if (a === "edit") openDrawer("props");
});

// ---------------------------------------------------------------- modal helpers
function openModal(html, narrow = false) {
  $("#modalBox").className = "modal-box" + (narrow ? " narrow" : "");
  $("#modalBox").innerHTML = html;
  $("#modal").classList.remove("hidden");
}
function closeModal() { $("#modal").classList.add("hidden"); }
$("#modal").addEventListener("pointerdown", (e) => { if (e.target.id === "modal") closeModal(); });
let toastT;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove("show"), 2200);
}
function download(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function pickFile(accept) {
  return new Promise((res) => {
    const f = $("#fileInput");
    f.accept = accept;
    f.value = "";
    f.onchange = () => {
      const file = f.files[0];
      if (!file) return res(null);
      const rd = new FileReader();
      rd.onload = () => res({ name: file.name, text: rd.result });
      rd.readAsText(file);
    };
    f.click();
  });
}
const safeName = (s) => (s || "project").replace(/[^\p{L}\p{N}_\- ]+/gu, "").trim().replace(/\s+/g, "_") || "project";

// ---------------------------------------------------------------- projects
function openProject(p) {
  projects[project.id] = project;
  project = p;
  projects[p.id] = p;
  selectedId = null;
  undoStack = []; redoStack = [];
  vb = null;
  v3.firstFit = true;
  LS.set("projects", projects);
  LS.set("current", p.id);
  refresh();
}
function showProjects() {
  projects[project.id] = project;
  const list = Object.values(projects).sort((a, b) => b.updated - a.updated);
  openModal(`<h2>Projects <button id="mClose">✕</button></h2>
    <div class="btn-row"><button class="primary" id="mNew">＋ New project</button><button id="mImport">Import project file…</button></div>
    <div>${list.map((p) => `<div class="proj-row ${p.id === project.id ? "current" : ""}" data-id="${p.id}">
      <div class="info"><b>${esc(p.name)}</b> <span class="muted small">${esc(p.client || "")}</span><br>
      <span class="muted small">${p.room.w} × ${p.room.d} mm · ${p.items.filter((i) => !STRUCTURAL.has(i.type)).length} units · edited ${new Date(p.updated).toLocaleString()}</span></div>
      <button data-a="open">Open</button><button data-a="copy">Duplicate</button><button data-a="del" class="danger">Delete</button></div>`).join("")}</div>
    <p class="muted small">Projects are stored in this browser. Use <b>Export → Project file</b> to back them up or to move them to another computer.</p>`);
  $("#mClose").onclick = closeModal;
  $("#mNew").onclick = () => { closeModal(); openProject(newProject()); toast("New project created"); };
  $("#mImport").onclick = () => { closeModal(); importProject(); };
  $$(".proj-row").forEach((row) => row.addEventListener("click", (e) => {
    const a = e.target.dataset.a, p = projects[row.dataset.id];
    if (!a) return;
    if (a === "open") { closeModal(); openProject(p); }
    if (a === "copy") { const c = JSON.parse(JSON.stringify(p)); c.id = uid(); c.name += " (copy)"; c.updated = Date.now(); projects[c.id] = c; LS.set("projects", projects); showProjects(); }
    if (a === "del") {
      if (!confirm(`Delete project "${p.name}"? This cannot be undone.`)) return;
      delete projects[p.id];
      LS.set("projects", projects);
      if (p.id === project.id) { const rest = Object.values(projects); openProject(rest[0] || newProject()); }
      showProjects();
    }
  }));
}
$("#btnProjects").onclick = showProjects;

async function importProject() {
  const f = await pickFile(".json,application/json");
  if (!f) return;
  try {
    const p = JSON.parse(f.text);
    if (!p.room || !Array.isArray(p.items)) throw new Error("not a project file");
    if (projects[p.id] && !confirm("A project with this ID already exists here. Import it as a copy?")) return;
    if (projects[p.id]) { p.id = uid(); p.name += " (imported)"; }
    p.id = p.id || uid();
    openProject(p);
    toast("Project imported");
  } catch (e) {
    alert("Could not read this project file: " + e.message);
  }
}

// ---------------------------------------------------------------- export
$("#btnExport").onclick = (e) => { e.stopPropagation(); $("#exportMenu").classList.toggle("open"); };
document.addEventListener("click", () => $("#exportMenu").classList.remove("open"));
$("#exportMenu").addEventListener("click", async (e) => {
  const a = e.target.dataset.act;
  if (!a) return;
  const base = safeName(project.name);
  if (a === "json") download(base + ".kitchen.json", JSON.stringify(project, null, 1), "application/json");
  if (a === "import") importProject();
  if (a === "svg2d") download(base + "-plan.svg", planSVGString(), "image/svg+xml");
  if (a === "png2d") download(base + "-plan.png", await svgToPng(planSVGString(), 3000), "image/png");
  if (a === "png3d") download(base + "-3d.png", await (await fetch(snapshot3D(2400, 1500))).blob(), "image/png");
  if (a === "bomcsv") {
    const rows = bomRows().map((r) => ({ position: r.pos.join(" "), qty: r.qty, name: r.name, sku: r.sku, width: r.w, depth: r.d, height: r.h, unit_price: r.price, total: r.qty * r.price, url: r.url }));
    download(base + "-equipment.csv", "﻿" + toCSV(rows), "text/csv");
  }
});

function planSVGString(opts = {}) {
  const e = planExtents(project, true);
  const inner = uniqueIds(renderPlan(project, { showDims: true, showNames: true, print: true, ...opts }), "p");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${e.x} ${e.y} ${e.w} ${e.h}" width="${e.w / 10}mm" height="${e.h / 10}mm" font-family="Arial, sans-serif"><rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="#fff"/>${inner}</svg>`;
}
// Extra copies of the plan (print sheet, previews) get their own pattern ids: url(#id) resolves to the
// first element with that id in the page, and the on-screen plan may be hidden when printing.
function uniqueIds(svgStr, prefix) {
  return svgStr.replace(/(id="|url\(#)(hatch|gridMinor|gridMajor)/g, `$1${prefix}-$2`);
}
function svgToPng(svgStr, width) {
  return new Promise((res) => {
    const img = new Image();
    const e = planExtents(project, true);
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = width; c.height = Math.round((width * e.h) / e.w);
      const x = c.getContext("2d");
      x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
      x.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(res, "image/png");
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgStr);
  });
}
// Renders the 3D view off-screen at a given size (works even when the 3D pane is hidden).
function snapshot3D(w, h, cam) {
  v3.update(project, null);
  const r = v3.renderer, c = v3.camera;
  const prev = { pos: c.position.clone(), tgt: v3.controls.target.clone(), pr: r.getPixelRatio() };
  r.setPixelRatio(1);
  r.setSize(w, h, false);
  c.aspect = w / h;
  c.updateProjectionMatrix();
  if (cam) v3.fit(cam);
  if (v3.selHelper) v3.selHelper.visible = false;
  v3.updateWallVisibility();
  const url = v3.snapshot();
  if (v3.selHelper) v3.selHelper.visible = true;
  r.setPixelRatio(prev.pr);
  c.position.copy(prev.pos);
  v3.controls.target.copy(prev.tgt);
  v3.resize();
  v3.update(project, selectedId);
  return url;
}

// ---------------------------------------------------------------- blueprint sheet
$("#btnPrint").onclick = printBlueprint;
function printBlueprint() {
  const nums = positionNumbers(project.items);
  const rows = bomRows();
  const total = rows.reduce((s, r) => s + r.qty * (+r.price || 0), 0);
  const persp = snapshot3D(1600, 1500, "persp");
  const front = snapshot3D(1400, 1050, "front");
  const top = snapshot3D(1400, 1050, "top");
  const date = new Date().toLocaleDateString();
  const logo = settings.logo ? `<img src="${esc(settings.logo)}" alt="">` : "";
  const head = (sub) => `<div class="sheet-head"><div class="co">${logo}<div>${esc(settings.company)}<div style="font-size:9pt;font-weight:400">${esc(settings.contact)}</div></div></div>
    <div class="ttl"><b>${esc(project.name)}</b><br>${esc(sub)}</div></div>`;
  const tb = (sheet) => `<div class="titleblock">
    <div><span>Client</span>${esc(project.client || "—")}</div>
    <div><span>Site</span>${esc(project.address || "—")}</div>
    <div><span>Room (inside)</span>${project.room.w} × ${project.room.d} × ${project.room.h} mm</div>
    <div><span>Designer</span>${esc(project.designer || "—")}</div>
    <div><span>Date · Rev.</span>${date} · ${esc(project.rev || "A")}</div>
    <div><span>Sheet</span>${sheet} · dimensions in mm</div></div>`;
  const legendRows = project.items.filter((i) => nums.has(i.id)).map((i) =>
    `<tr><td>${nums.get(i.id)}</td><td>${esc(i.name)}${i.note ? `<br><i>${esc(i.note)}</i>` : ""}</td><td>${esc(i.sku)}</td><td>${i.w}×${i.d}×${i.h}${+i.z ? `<br>@${i.z}` : ""}</td></tr>`).join("");
  const showPrices = rows.some((r) => +r.price);
  $("#printSheet").innerHTML = `
    <style>@page { size: ${settings.paper} landscape; }</style>
    <div class="sheet">
      ${head("Equipment layout — plan view")}
      <div class="sheet-main">
        ${planSVGString()}
        <div class="legend"><table><thead><tr><th>#</th><th>Equipment</th><th>SKU</th><th>W×D×H</th></tr></thead><tbody>${legendRows}</tbody></table>
        ${project.notes ? `<p style="white-space:pre-wrap;font-size:8.5pt"><b>Notes:</b> ${esc(project.notes)}</p>` : ""}
        <p style="font-size:7.5pt">Dashed outlines = wall/ceiling mounted units (height above floor after @). Thick line = front of unit.</p></div>
      </div>
      ${tb("1 / 3")}
    </div>
    <div class="sheet">
      ${head("3D visualisation")}
      <div class="sheet-main full"><div class="shots3"><img class="big" src="${persp}"><img src="${front}"><img src="${top}"></div></div>
      ${tb("2 / 3")}
    </div>
    <div class="sheet">
      ${head("Equipment list")}
      <div class="sheet-main full"><div class="legend"><table><thead><tr><th>Pos.</th><th>Qty</th><th>Equipment</th><th>SKU</th><th>W × D × H (mm)</th>${showPrices ? "<th>Unit price</th><th>Total</th>" : ""}</tr></thead><tbody>
          ${rows.map((r) => `<tr><td>${r.pos.join(", ")}</td><td>${r.qty}</td><td>${esc(r.name)}</td><td>${esc(r.sku)}</td><td>${r.w} × ${r.d} × ${r.h}</td>${showPrices ? `<td style="text-align:right">${fmtMoney(r.price)}</td><td style="text-align:right">${fmtMoney(r.qty * r.price)}</td>` : ""}</tr>`).join("")}
          ${showPrices ? `<tr><td colspan="6"><b>Total</b></td><td style="text-align:right"><b>${fmtMoney(total)}</b></td></tr>` : ""}
        </tbody></table></div></div>
      ${tb("3 / 3")}
    </div>`;
  // wait for images to decode before printing
  const imgs = $$("#printSheet img");
  Promise.all(imgs.map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; })))).then(() => window.print());
}

// ---------------------------------------------------------------- catalog manager
function saveCatalog() {
  LS.set("catalog", catalog);
  renderCatFilter();
  renderCatalogList();
}
function showCatalogManager(filter = "") {
  const q = filter.toLowerCase();
  const list = catalog.filter((e) => !q || `${e.name} ${e.sku} ${e.cat} ${e.type}`.toLowerCase().includes(q));
  openModal(`<h2>Equipment catalog <button id="mClose">✕</button></h2>
    <p class="muted small" style="margin-top:-6px">This is the list you place from. Load your own products with a CSV file (Excel → <i>Save as CSV</i>).
    Columns: <code>sku</code> <code>name</code> <code>category</code> <code>type</code> <code>width</code> <code>depth</code> <code>height</code>
    <code>elevation</code> <code>price</code> <code>url</code> <code>image</code> <code>options</code> — only name, width, depth and height are required;
    the 3D model type is guessed from the name when <code>type</code> is empty.</p>
    <div class="btn-row">
      <button class="primary" id="cAdd">＋ Add equipment</button>
      <button id="cImport">Import CSV / JSON…</button>
      <button id="cExport">Export CSV</button>
      <button id="cTemplate">Download CSV template</button>
      <button id="cReset" class="danger">Reset to defaults</button>
      <input id="cSearch" type="search" placeholder="Filter…" value="${esc(filter)}" style="margin-left:auto">
    </div>
    <table class="grid"><thead><tr><th>Name</th><th>SKU</th><th>Category</th><th>Type</th><th>W × D × H</th><th class="num">Elev.</th><th class="num">Price</th><th></th></tr></thead><tbody>
    ${list.map((e) => `<tr data-id="${esc(e.id)}"><td>${esc(e.name)}</td><td>${esc(e.sku)}</td><td>${esc(e.cat)}</td><td>${esc(e.type)}</td><td>${e.w} × ${e.d} × ${e.h}</td><td class="num">${+e.z || ""}</td><td class="num">${+e.price ? fmtMoney(e.price) : ""}</td>
      <td style="white-space:nowrap"><button data-a="edit">Edit</button> <button data-a="del" class="danger">✕</button></td></tr>`).join("")}
    </tbody></table>
    <p class="muted small">${catalog.length} items in catalog.</p>`);
  $("#mClose").onclick = closeModal;
  $("#cAdd").onclick = () => editEquipment(null);
  $("#cExport").onclick = () => download("catalog.csv", "﻿" + toCSV(catalog.map(eqToRow)), "text/csv");
  $("#cTemplate").onclick = () => download("catalog-template.csv", "﻿" + toCSV([eqToRow(DEFAULT_CATALOG[1]), eqToRow(DEFAULT_CATALOG[29])]), "text/csv");
  $("#cReset").onclick = () => { if (confirm("Replace the whole catalog with the built-in defaults?")) { catalog = DEFAULT_CATALOG.map((e) => ({ ...e })); saveCatalog(); showCatalogManager(); } };
  $("#cImport").onclick = importCatalog;
  const s = $("#cSearch");
  s.oninput = () => { const pos = s.value; showCatalogManager(pos); const n = $("#cSearch"); n.focus(); n.setSelectionRange(pos.length, pos.length); };
  $$("#modalBox tr[data-id]").forEach((tr) => tr.addEventListener("click", (e) => {
    const a = e.target.dataset.a, eq = catalog.find((c) => c.id === tr.dataset.id);
    if (a === "edit") editEquipment(eq);
    if (a === "del" && confirm(`Remove "${eq.name}" from the catalog? Units already placed in projects stay.`)) { catalog = catalog.filter((c) => c !== eq); saveCatalog(); showCatalogManager(filter); }
  }));
}
$("#btnCatalog").onclick = () => showCatalogManager();

const eqToRow = (e) => ({ sku: e.sku, name: e.name, category: e.cat, type: e.type, width: e.w, depth: e.d, height: e.h, elevation: e.z || 0, price: e.price || 0, url: e.url, image: e.img, options: optsToString(e.opts) });
function rowToEq(r) {
  const g = (...keys) => { for (const k of keys) { const v = r[k]; if (v !== undefined && String(v).trim() !== "") return String(v).trim(); } return ""; };
  const name = g("name", "title", "product", "име", "наименование");
  const w = num(g("width", "w", "ширина")), d = num(g("depth", "d", "дълбочина")), h = num(g("height", "h", "височина"));
  if (!name || !w || !d || !h) return null;
  const cat = g("category", "cat", "категория") || "Other";
  const type = TYPES.includes(g("type")) ? g("type") : guessType(name, cat);
  return { id: g("id") || "eq-" + uid(), sku: g("sku", "code", "код", "артикул"), name, cat, type, w, d, h, z: num(g("elevation", "z", "mount")), price: num(g("price", "цена")), url: g("url", "link", "линк"), img: g("image", "img", "снимка"), opts: parseOpts(g("options", "opts")) };
}
async function importCatalog() {
  const f = await pickFile(".csv,.txt,.json,text/csv,application/json");
  if (!f) return;
  let rows;
  try {
    if (f.name.toLowerCase().endsWith(".json")) {
      const j = JSON.parse(f.text);
      rows = (Array.isArray(j) ? j : j.items || []).map((r) => (r.w && r.d ? { ...r, width: r.w, depth: r.d, height: r.h, category: r.cat, elevation: r.z, image: r.img, options: optsToString(r.opts) } : r));
    } else rows = parseCSV(f.text);
  } catch (e) { return alert("Could not read the file: " + e.message); }
  const items = rows.map(rowToEq).filter(Boolean);
  if (!items.length) return alert("No usable rows found. The file needs at least the columns name, width, depth, height (sizes in mm).");
  const replace = confirm(`Found ${items.length} items (${rows.length - items.length} rows skipped).\n\nOK = REPLACE the whole catalog\nCancel = ADD to the catalog (items with the same SKU are updated)`);
  if (replace) catalog = items;
  else for (const it of items) {
    const i = it.sku ? catalog.findIndex((c) => c.sku === it.sku) : -1;
    if (i >= 0) catalog[i] = { ...it, id: catalog[i].id }; else catalog.push(it);
  }
  saveCatalog();
  showCatalogManager();
  toast(`${items.length} items imported`);
}
function editEquipment(eq) {
  const e = eq || { id: "eq-" + uid(), sku: "", name: "", cat: "Preparation", type: "table", w: 1000, d: 700, h: 850, z: 0, price: 0, url: "", img: "", opts: {} };
  const cats = [...new Set([...CATEGORIES, ...catalog.map((c) => c.cat)])];
  openModal(`<h2>${eq ? "Edit" : "Add"} equipment <button id="mClose">✕</button></h2>
    <div class="field"><label>Name *</label><input id="eName" value="${esc(e.name)}"></div>
    <div class="field"><label>SKU / code</label><input id="eSku" value="${esc(e.sku)}"></div>
    <div class="field"><label>Category</label><input id="eCat" list="catsDL" value="${esc(e.cat)}"><datalist id="catsDL">${cats.map((c) => `<option>${esc(c)}</option>`).join("")}</datalist></div>
    <div class="field"><label>3D / symbol type</label><select id="eType">${TYPES.map((t) => `<option ${t === e.type ? "selected" : ""}>${t}</option>`).join("")}</select></div>
    <div class="row3"><div><label>Width mm *</label><input id="eW" type="number" value="${e.w}"></div><div><label>Depth mm *</label><input id="eD" type="number" value="${e.d}"></div><div><label>Height mm *</label><input id="eH" type="number" value="${e.h}"></div></div>
    <div class="field"><label>Mounting height mm</label><input id="eZ" type="number" value="${+e.z || 0}"></div>
    <div class="field"><label>Price (${esc(settings.currency)})</label><input id="ePrice" type="number" step="0.01" value="${+e.price || 0}"></div>
    <div class="field"><label>Product page URL</label><input id="eUrl" value="${esc(e.url)}"></div>
    <div class="field"><label>Image URL</label><input id="eImg" value="${esc(e.img)}"></div>
    <div class="field"><label>Model options</label><input id="eOpts" value="${esc(optsToString(e.opts))}" placeholder="doors=2; burners=6; bowls=1; splash=1"></div>
    <p class="muted small">Options: <code>burners</code> <code>oven=1</code> <code>plates=1</code> (ranges) · <code>wells</code> (fryers) · <code>doors</code> · <code>freezer=1</code> · <code>bowls</code> <code>deep=1</code> (sinks) · <code>splash=1</code> (back-splash) · <code>tiers</code> (racks) · <code>island=1</code> (hoods) · <code>double=1</code> (doors)</p>
    <div class="btn-row"><button class="primary" id="eSave">Save</button><button id="eCancel">Cancel</button></div>`, true);
  $("#mClose").onclick = $("#eCancel").onclick = () => showCatalogManager();
  $("#eName").addEventListener("change", () => { if (!eq) $("#eType").value = guessType($("#eName").value, $("#eCat").value); });
  $("#eSave").onclick = () => {
    const v = (id) => $("#" + id).value.trim();
    const n = { ...e, name: v("eName"), sku: v("eSku"), cat: v("eCat") || "Other", type: v("eType"), w: num(v("eW")), d: num(v("eD")), h: num(v("eH")), z: num(v("eZ")), price: num(v("ePrice")), url: v("eUrl"), img: v("eImg"), opts: parseOpts(v("eOpts")) };
    if (!n.name || !n.w || !n.d || !n.h) return alert("Name, width, depth and height are required.");
    const i = catalog.findIndex((c) => c.id === n.id);
    if (i >= 0) catalog[i] = n; else catalog.push(n);
    saveCatalog();
    showCatalogManager();
  };
}

// ---------------------------------------------------------------- settings
function applyBrand() {
  $("#brand").innerHTML = (settings.logo ? `<img src="${esc(settings.logo)}" alt="">` : "") + esc(settings.company || "Kitchen Planner");
  document.title = `${settings.company ? settings.company + " · " : ""}Kitchen Planner`;
}
$("#btnSettings").onclick = () => {
  openModal(`<h2>Settings <button id="mClose">✕</button></h2>
    <div class="field"><label>Company name</label><input id="sCo" value="${esc(settings.company)}"></div>
    <div class="field"><label>Contact line (blueprint header)</label><input id="sContact" value="${esc(settings.contact)}" placeholder="phone · email · website"></div>
    <div class="field"><label>Logo image URL</label><input id="sLogo" value="${esc(settings.logo)}" placeholder="https://…/logo.png or logo.png"></div>
    <div class="field"><label>Default designer</label><input id="sDes" value="${esc(settings.designer)}"></div>
    <div class="field"><label>Currency symbol</label><input id="sCur" value="${esc(settings.currency)}"></div>
    <div class="field"><label>Blueprint paper</label><select id="sPaper">${["A3", "A4"].map((p) => `<option ${settings.paper === p ? "selected" : ""}>${p}</option>`).join("")}</select></div>
    <div class="section"><div class="t">Backup</div>
      <div class="btn-row"><button id="sBackup">Download full backup</button><button id="sRestore">Restore backup…</button></div>
      <p class="muted small">Everything (projects, catalog, settings) lives in this browser's storage. Back up regularly, and restore on another computer to continue there.</p></div>
    <div class="btn-row"><button class="primary" id="sSave">Save</button></div>`, true);
  $("#mClose").onclick = closeModal;
  $("#sSave").onclick = () => {
    Object.assign(settings, { company: $("#sCo").value.trim(), contact: $("#sContact").value.trim(), logo: $("#sLogo").value.trim(), designer: $("#sDes").value.trim(), currency: $("#sCur").value.trim() || "€", paper: $("#sPaper").value });
    LS.set("settings", settings);
    applyBrand();
    closeModal();
    refresh({ no3d: true });
  };
  $("#sBackup").onclick = () => { projects[project.id] = project; download(`kitchen-planner-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ kind: "kitchen-planner-backup", projects, catalog, settings }), "application/json"); };
  $("#sRestore").onclick = async () => {
    const f = await pickFile(".json");
    if (!f) return;
    try {
      const b = JSON.parse(f.text);
      if (b.kind !== "kitchen-planner-backup") throw new Error("not a backup file");
      if (!confirm("Merge the backup's projects into this browser and replace the catalog and settings?")) return;
      Object.assign(projects, b.projects || {});
      catalog = b.catalog || catalog;
      settings = Object.assign(settings, b.settings || {});
      LS.set("projects", projects); LS.set("catalog", catalog); LS.set("settings", settings);
      applyBrand(); saveCatalog(); closeModal(); refresh();
      toast("Backup restored");
    } catch (e) { alert("Could not restore: " + e.message); }
  };
};

// ---------------------------------------------------------------- start
applyBrand();
applyCompact();
renderCatFilter();
renderCatalogList();
$$("#viewSeg button").forEach((b) => b.classList.toggle("on", b.dataset.view === view));
$("#stage").className = "view-" + view;
if (!project.items.length && Object.keys(projects).length === 1 && !LS.get("seen", false)) {
  LS.set("seen", true);
  seedDemo();
}
requestAnimationFrame(() => { fitPlan(); refresh(); });

function seedDemo() {
  project.name = "Demo — restaurant kitchen";
  project.room = { w: 7000, d: 4500, h: 3000, t: 150 };
  const add = (name, x0, y0, rot = 0, extra = {}) => {
    const eq = catalog.find((c) => c.name === name);
    if (!eq) return;
    const it = { id: uid(), eqId: eq.id, name: eq.name, sku: eq.sku, cat: eq.cat, type: eq.type, w: eq.w, d: eq.d, h: eq.h, z: eq.z || 0, price: eq.price || 0, url: eq.url, opts: { ...eq.opts }, x: 0, y: 0, rot, note: "", ...extra };
    const b = bbox({ ...it, x: 0, y: 0 });
    it.x = x0 - b.x0; it.y = y0 - b.y0;
    project.items.push(it);
    return it;
  };
  // cooking line on the top wall under the hood
  add("Combi oven 10 × GN 1/1", 0, 80);
  add("Oven stand", 0, 0, 0);
  project.items[project.items.length - 2].x = project.items[project.items.length - 1].x; // oven on stand
  project.items[project.items.length - 2].y = 390;
  add("Deep fryer 2 × 10 L", 900, 0);
  add("Gas range 6 burners + oven", 1700, 0);
  add("Fry top (griddle)", 2900, 0);
  add("Neutral work top", 3700, 0);
  add("Wall hood 3.0 m", 900, 0);
  // refrigeration and prep on the right
  add("Refrigerated cabinet 1400 L", 7000 - 830, 0, 90);
  add("Work table with undershelf", 7000 - 700, 1600, 90);
  // island pass / prep counter
  add("Refrigerated counter 3 doors", 1000, 2050, 0);
  add("Work table with undershelf", 2800, 2050, 180);
  // wash area on the bottom wall
  add("Sink unit 2 bowls", 0, 4500 - 700, 180);
  add("Hood-type dishwasher", 1400, 4500 - 740, 180);
  add("Clean dish table", 2040, 4500 - 750, 180);
  add("Hand wash basin", 3200, 4500 - 350, 180);
  add("Shelving rack 4 tiers", 4500, 4500 - 500, 180);
  add("Wall shelf", 3700, 0);
  const door = add("Door 900", 0, 0);
  snapToWall(door, 5600, 4500);
  const win = add("Window 1200", 0, 0);
  snapToWall(win, 0, 2000);
  add("Floor drain", 3300, 1550);
}
