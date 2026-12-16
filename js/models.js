// Procedural 3D models for each equipment type.
// Every builder works in millimetres in the item's local space:
//   origin = centre of the footprint, at the unit's own bottom (its mounting height
//   is applied by the caller), x = width, y = up, z = depth with the FRONT at +z.
import * as THREE from "three";

const M = {};

// Photo textures (assets/textures). UVs of boxes are set in millimetres (see mmUV),
// so `size` is how many mm one copy of the image covers in the real world.
const TEX_BASE = new URL("../assets/textures/", import.meta.url).href;
const _tex = {};
const _loader = new THREE.TextureLoader();
export function photoTexture(name, size) {
  const key = name + "@" + size;
  if (!_tex[key]) {
    const t = _loader.load(TEX_BASE + name + ".jpg");
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    t.repeat.set(1 / size, 1 / size);
    _tex[key] = t;
  }
  return _tex[key];
}

// Rewrite a BoxGeometry's UVs so 1 unit = 1 mm on every face: textures then keep
// their real size instead of stretching to fit each panel.
export function mmUV(geo, w, h, d) {
  const uv = geo.attributes.uv;
  // face order of BoxGeometry: +x, -x, +y, -y, +z, -z (4 vertices each)
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setXY(i, uv.getX(i) * dims[f][0], uv.getY(i) * dims[f][1]);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

function mats() {
  if (M.steel) return M;
  M.steel = new THREE.MeshStandardMaterial({ color: 0xf2f4f7, metalness: 0.7, roughness: 0.3, map: photoTexture("steel", 700) });
  M.brushed = new THREE.MeshStandardMaterial({ color: 0xd2d6dc, metalness: 0.7, roughness: 0.4, map: photoTexture("steel", 500) });
  M.grate = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.35, roughness: 0.6, map: photoTexture("grate", 1) });
  M.dark = new THREE.MeshStandardMaterial({ color: 0x2b2e33, metalness: 0.4, roughness: 0.6 });
  M.black = new THREE.MeshStandardMaterial({ color: 0x141518, metalness: 0.2, roughness: 0.7 });
  M.glass = new THREE.MeshStandardMaterial({ color: 0x1d2a36, metalness: 0.1, roughness: 0.05, transparent: true, opacity: 0.55 });
  M.clearGlass = new THREE.MeshStandardMaterial({ color: 0xbfd9ea, metalness: 0.0, roughness: 0.05, transparent: true, opacity: 0.3 });
  M.white = new THREE.MeshStandardMaterial({ color: 0xf2f2f0, metalness: 0.05, roughness: 0.6 });
  M.plaster = new THREE.MeshStandardMaterial({ color: 0xe4ded3, roughness: 0.9 });
  M.wood = new THREE.MeshStandardMaterial({ color: 0x9a7b56, roughness: 0.7 });
  M.red = new THREE.MeshStandardMaterial({ color: 0xc23b2a, roughness: 0.5 });
  M.panel = new THREE.MeshStandardMaterial({ color: 0x3a3f46, metalness: 0.3, roughness: 0.4 });
  M.brick = new THREE.MeshStandardMaterial({ color: 0x8c4a32, roughness: 0.9 });
  M.water = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.9, roughness: 0.2 });
  M.oil = new THREE.MeshStandardMaterial({ color: 0xc9a236, metalness: 0.3, roughness: 0.15 });
  return M;
}

function box(g, w, h, d, mat, x = 0, y = 0, z = 0) {
  const W = Math.max(w, 1), H = Math.max(h, 1), D = Math.max(d, 1);
  const m = new THREE.Mesh(mmUV(new THREE.BoxGeometry(W, H, D), W, H, D), mat);
  m.position.set(x, y + h / 2, z); // y is the bottom of the box
  m.castShadow = true;
  m.receiveShadow = true;
  g.add(m);
  return m;
}
function cyl(g, r, h, mat, x, y, z, seg = 24) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat);
  m.position.set(x, y + h / 2, z);
  m.castShadow = true;
  g.add(m);
  return m;
}
function legs(g, w, d, h, r = 22) {
  const ix = w / 2 - 50, iz = d / 2 - 50;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cyl(g, r, h, M.brushed, sx * ix, 0, sz * iz, 12);
}
function knobs(g, w, y, z, count) {
  for (let i = 0; i < count; i++) {
    const x = -w / 2 + (w / (count + 1)) * (i + 1);
    const k = new THREE.Mesh(new THREE.CylinderGeometry(18, 20, 22, 16), M.black);
    k.rotation.x = Math.PI / 2;
    k.position.set(x, y, z + 11);
    g.add(k);
  }
}
function handleV(g, x, y0, len, z) {
  box(g, 18, len, 18, M.brushed, x, y0, z + 15);
}
function handleH(g, x, y, len, z) {
  box(g, len, 18, 18, M.brushed, x, y, z + 15);
}

// A standard "line" unit: legs, body, top. Returns the top height.
function lineBase(g, w, d, h, { legH = 150, topT = 30 } = {}) {
  legs(g, w, d, legH);
  box(g, w, h - legH - topT, d - 10, M.steel, 0, legH, -5);
  box(g, w, topT, d, M.brushed, 0, h - topT, 0);
  return h;
}
function controlPanel(g, w, h, d, knobCount) {
  // slanted strip under the top front edge
  box(g, w - 4, 120, 6, M.steel, 0, h - 150, d / 2 - 2);
  knobs(g, w, h - 90, d / 2, knobCount);
}

const builders = {
  range(g, { w, d, h, opts }) {
    lineBase(g, w, d, h);
    const n = opts.burners || (w <= 450 ? 2 : w <= 900 ? 4 : 6);
    const cols = Math.max(1, Math.round(n / 2));
    const cw = w / cols, rowZ = [-d / 4 + 40, d / 4 - 40];
    for (let c = 0; c < cols; c++) {
      for (const z of rowZ) {
        const x = -w / 2 + cw * (c + 0.5);
        if (opts.plates) {
          cyl(g, Math.min(cw, d / 2) * 0.33, 8, M.black, x, h, z, 32);
        } else {
          // cast-iron grate: photo on the top face (plain 0..1 UVs), dark sides
          const gw = Math.min(cw, d / 2) * 0.94;
          const grate = new THREE.Mesh(new THREE.BoxGeometry(gw, 24, gw), [M.dark, M.dark, M.grate, M.dark, M.dark, M.dark]);
          grate.position.set(x, h + 12, z);
          grate.castShadow = grate.receiveShadow = true;
          g.add(grate);
        }
      }
    }
    controlPanel(g, w, h, d, cols * 2);
    if (opts.oven) {
      box(g, w * 0.86, 420, 6, M.brushed, 0, 230, d / 2 - 2);
      handleH(g, 0, 620, w * 0.6, d / 2);
    }
  },
  griddle(g, { w, d, h }) {
    lineBase(g, w, d, h);
    box(g, w - 60, 12, d - 260, M.dark, 0, h, -40);
    box(g, w - 60, 40, 30, M.brushed, 0, h, d / 2 - 120); // splash guard front gutter
    controlPanel(g, w, h, d, Math.max(2, Math.round(w / 400)));
  },
  grill(g, { w, d, h }) {
    lineBase(g, w, d, h);
    for (let x = -w / 2 + 50; x <= w / 2 - 50; x += 30) box(g, 10, 14, d - 260, M.black, x, h, -40);
    controlPanel(g, w, h, d, Math.max(2, Math.round(w / 400)));
  },
  fryer(g, { w, d, h, opts }) {
    lineBase(g, w, d, h);
    const n = opts.wells || Math.max(1, Math.round(w / 400));
    const ww = w / n;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + ww * (i + 0.5);
      box(g, ww - 90, 4, d * 0.5, opts.pasta ? M.water : M.oil, x, h, -30);
      box(g, ww - 140, 120, 8, M.brushed, x, h + 4, d * 0.25 - 30); // basket handle frame
      box(g, 16, 16, 200, M.black, x, h + 110, d * 0.25 + 60); // basket handle
    }
    controlPanel(g, w, h, d, n * 2);
  },
  bainmarie(g, { w, d, h }) {
    lineBase(g, w, d, h);
    const n = Math.max(1, Math.floor((w - 80) / 330));
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + 40 + 165 + i * 330;
      box(g, 310, 6, Math.min(520, d - 280), M.water, x, h, -40);
    }
    controlPanel(g, w, h, d, 2);
  },
  wok(g, { w, d, h }) {
    lineBase(g, w, d, h);
    const r = Math.min(w, d) * 0.36;
    const bowl = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), M.dark);
    bowl.scale.y = 0.35;
    bowl.position.set(0, h + r * 0.35, -30);
    g.add(bowl);
    controlPanel(g, w, h, d, 1);
  },
  neutral(g, { w, d, h }) {
    lineBase(g, w, d, h);
    box(g, w * 0.86, h - 230, 6, M.brushed, 0, 180, d / 2 - 2);
  },
  stand(g, { w, d, h }) {
    legs(g, w, d, h - 30, 20);
    box(g, w, 30, d, M.brushed, 0, h - 30, 0);
    box(g, w - 60, 20, d - 60, M.brushed, 0, 200, 0);
    for (let y = 300; y < h - 80; y += 120) {
      box(g, 20, 10, d - 60, M.brushed, -w / 2 + 40, y, 0);
      box(g, 20, 10, d - 60, M.brushed, w / 2 - 40, y, 0);
    }
  },
  combi(g, { w, d, h }) {
    const floor = h > 1500;
    if (floor) legs(g, w, d, 120);
    const by = floor ? 120 : 0;
    box(g, w, h - by, d - 20, M.steel, 0, by, -10);
    const dw = w * 0.74;
    box(g, dw, h - by - 80, 30, M.glass, -w / 2 + dw / 2 + 20, by + 40, d / 2 - 15);
    handleV(g, -w / 2 + dw - 10, by + (h - by) * 0.35, (h - by) * 0.3, d / 2);
    box(g, w - dw - 40, (h - by) * 0.5, 10, M.panel, w / 2 - (w - dw - 40) / 2 - 10, by + (h - by) * 0.45, d / 2 - 5);
    cyl(g, 30, 18, M.brushed, w / 2 - (w - dw) / 2, by + (h - by) * 0.6, d / 2 + 2);
  },
  oven(g, { w, d, h }) {
    box(g, w, h, d - 20, M.steel, 0, 0, -10);
    box(g, w * 0.72, h - 80, 20, M.glass, -w * 0.12, 40, d / 2 - 10);
    handleH(g, -w * 0.12, h - 70, w * 0.5, d / 2);
    box(g, w * 0.2, h * 0.6, 10, M.panel, w * 0.37, h * 0.2, d / 2 - 5);
  },
  pizza(g, { w, d, h }) {
    const ch = h / 2;
    for (let i = 0; i < 2; i++) {
      box(g, w, ch - 10, d, M.steel, 0, i * ch, 0);
      box(g, w * 0.7, ch * 0.35, 12, M.glass, 0, i * ch + ch * 0.3, d / 2);
      handleH(g, 0, i * ch + ch * 0.75, w * 0.6, d / 2);
    }
    box(g, w * 0.3, 200, d * 0.3, M.steel, 0, h, -d * 0.2);
  },
  salamander(g, { w, d, h }) {
    box(g, w, h, d, M.steel, 0, 0, 0);
    box(g, w * 0.8, h * 0.45, 20, M.black, 0, h * 0.12, d / 2 - 8);
    knobs(g, w, h * 0.8, d / 2, 2);
  },
  fridge(g, { w, d, h, opts }) {
    legs(g, w, d, 150);
    box(g, w, h - 150, d - 20, opts.freezer ? M.white : M.steel, 0, 150, -10);
    const n = opts.doors || Math.max(1, Math.round(w / 740));
    const dw = w / n;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + dw * (i + 0.5);
      box(g, dw - 12, h - 150 - 260, 20, M.brushed, x, 170, d / 2 - 10);
      handleV(g, x + (i % 2 ? -1 : 1) * (dw / 2 - 50), 900, 500, d / 2);
    }
    box(g, w - 20, 200, 12, M.dark, 0, h - 230, d / 2 - 6); // grille/display strip
    box(g, 90, 30, 6, M.black, w / 2 - 100, h - 150, d / 2 + 2); // display
  },
  counterfridge(g, { w, d, h, opts }) {
    legs(g, w, d, 150);
    box(g, w, h - 190, d - 20, M.steel, 0, 150, -10);
    box(g, w, 40, d, M.brushed, 0, h - 40, 0);
    const n = opts.doors || Math.max(1, Math.round(w / 600));
    const motor = w > 1000 ? 360 : 0;
    const dw = (w - motor) / n;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + motor + dw * (i + 0.5);
      box(g, dw - 12, h - 150 - 60, 20, M.brushed, x, 160, d / 2 - 10);
      handleH(g, x, h - 130, dw * 0.6, d / 2);
    }
    if (motor) box(g, motor - 20, h - 230, 12, M.dark, -w / 2 + motor / 2, 170, d / 2 - 6);
  },
  prepcounter(g, item) {
    const { w, d } = item;
    builders.counterfridge(g, { ...item, h: 900 });
    // refrigerated topping display along the back
    box(g, w - 20, 120, d * 0.35, M.steel, 0, 900, -d * 0.32);
    box(g, w - 40, 6, d * 0.3, M.water, 0, 1020, -d * 0.32);
    const glass = box(g, w - 20, 160, 10, M.clearGlass, 0, 1020, -d * 0.14);
    glass.rotation.x = -0.4;
  },
  blastchiller(g, { w, d, h }) {
    legs(g, w, d, 120);
    box(g, w, h - 120, d - 20, M.steel, 0, 120, -10);
    box(g, w - 20, h - 260, 20, M.brushed, 0, 130, d / 2 - 10);
    handleV(g, w / 2 - 60, 300, 400, d / 2);
    box(g, 160, 60, 8, M.black, -w / 4, h - 90, d / 2);
  },
  icemaker(g, { w, d, h }) {
    legs(g, w, d, 120);
    box(g, w, h - 120, d - 20, M.steel, 0, 120, -10);
    box(g, w * 0.8, (h - 120) * 0.35, 12, M.dark, 0, 120 + (h - 120) * 0.45, d / 2 - 6);
    handleH(g, 0, 120 + (h - 120) * 0.85, w * 0.6, d / 2);
  },
  coldroom(g, { w, d, h }) {
    const t = 80;
    box(g, w, h, t, M.white, 0, 0, -d / 2 + t / 2);
    box(g, t, h, d, M.white, -w / 2 + t / 2, 0, 0);
    box(g, t, h, d, M.white, w / 2 - t / 2, 0, 0);
    box(g, w, t, d, M.white, 0, h - t, 0);
    // front with door
    const dw = 800;
    box(g, (w - dw) / 2, h, t, M.white, -w / 2 + (w - dw) / 4, 0, d / 2 - t / 2);
    box(g, (w - dw) / 2, h, t, M.white, w / 2 - (w - dw) / 4, 0, d / 2 - t / 2);
    box(g, dw, h - 1900, t, M.white, 0, 1900, d / 2 - t / 2);
    box(g, dw - 10, 1890, t, M.steel, 0, 0, d / 2 - t / 2 + 5);
    handleV(g, dw / 2 - 80, 800, 400, d / 2);
  },
  table(g, { w, d, h, opts }) {
    legs(g, w, d, h - 40, 20);
    box(g, w, 40, d, M.brushed, 0, h - 40, 0);
    box(g, w - 60, 20, d - 60, M.brushed, 0, 180, 0);
    if (opts.splash) box(g, w, 100, 15, M.brushed, 0, h, -d / 2 + 8);
  },
  cabinet(g, { w, d, h, opts }) {
    legs(g, w, d, 150);
    box(g, w, h - 190, d - 20, M.steel, 0, 150, -10);
    box(g, w, 40, d, M.brushed, 0, h - 40, 0);
    const n = opts.doors || Math.max(1, Math.round(w / 600));
    const dw = w / n;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + dw * (i + 0.5);
      box(g, dw - 12, h - 230, 14, M.brushed, x, 165, d / 2 - 8);
      handleV(g, x + (i % 2 ? -1 : 1) * (dw / 2 - 50), 450, 160, d / 2);
    }
    if (opts.splash) box(g, w, 100, 15, M.brushed, 0, h, -d / 2 + 8);
  },
  appliance(g, { w, d, h }) {
    box(g, w * 0.9, h * 0.15, d * 0.9, M.steel, 0, 0, 0);
    box(g, w * 0.7, h * 0.6, d * 0.7, M.steel, 0, h * 0.15, -d * 0.05);
    box(g, w * 0.5, h * 0.25, d * 0.5, M.clearGlass, 0, h * 0.75, 0);
  },
  mixer(g, { w, d, h }) {
    box(g, w, 120, d, M.white, 0, 0, 0);
    box(g, w * 0.5, h - 120, d * 0.35, M.white, 0, 120, -d * 0.3);
    box(g, w * 0.55, 220, d * 0.75, M.white, 0, h - 220, -d * 0.05);
    const bowl = cyl(g, Math.min(w, d) * 0.3, h * 0.3, M.steel, 0, h * 0.3, d * 0.1, 32);
    bowl.scale.set(1, 1, 1);
  },
  sink(g, { w, d, h, opts }) {
    legs(g, w, d, h - 40, 20);
    box(g, w - 60, 20, d - 60, M.brushed, 0, 180, 0);
    box(g, w, 40, d, M.brushed, 0, h - 40, 0);
    const n = opts.bowls || 1;
    const bw = Math.min(opts.deep ? 600 : 500, (w - 100) / n - 40);
    const bd = d - 200;
    const start = w / 2 - 60 - n * (bw + 40);
    for (let i = 0; i < n; i++) {
      const cx = start + 20 + bw / 2 + i * (bw + 40);
      const bz = -d / 2 + 70 + bd / 2;
      box(g, bw + 30, 4, bd + 30, M.steel, cx, h, bz); // rim
      box(g, bw, 6, bd, M.dark, cx, h, bz); // basin (seen from above)
      box(g, bw - 20, opts.deep ? 380 : 250, bd - 20, M.steel, cx, h - (opts.deep ? 420 : 290), bz); // tub under top
      cyl(g, 14, 300, M.brushed, cx, h, -d / 2 + 40, 12);
      box(g, 22, 22, 200, M.brushed, cx, h + 290, -d / 2 + 140);
    }
    // drainer grooves on the free part of the top
    for (let x = -w / 2 + 40; x < start - 20; x += 40) box(g, 6, 2, bd, M.steel, x, h, -d / 2 + 70 + bd / 2);
    if (opts.splash) box(g, w, 120, 15, M.brushed, 0, h, -d / 2 + 8);
  },
  handsink(g, { w, d, h }) {
    box(g, w, h, d, M.brushed, 0, 0, 0);
    box(g, w - 80, 10, d - 100, M.dark, 0, h, 10);
    cyl(g, 12, 220, M.brushed, 0, h, -d / 2 + 30, 12);
    box(g, 18, 18, 120, M.brushed, 0, h + 210, -d / 2 + 90);
  },
  dishwasher(g, { w, d, h }) {
    box(g, w, h, d - 20, M.steel, 0, 0, -10);
    box(g, w - 10, h - 140, 20, M.brushed, 0, 40, d / 2 - 10);
    handleH(g, 0, h - 150, w * 0.6, d / 2);
    box(g, w - 10, 80, 10, M.panel, 0, h - 90, d / 2 - 5);
  },
  hooddishwasher(g, { w, d, h }) {
    legs(g, w, d, 150);
    box(g, w, 700, d, M.steel, 0, 150, 0);
    box(g, w + 20, 30, d + 20, M.brushed, 0, 850, 0);
    box(g, w, h - 880 - 120, d - 40, M.brushed, 0, 880, 0); // hood (closed)
    box(g, w * 0.7, 30, 30, M.brushed, 0, 1200, d / 2); // lifting handle
    box(g, w, 120, d - 40, M.steel, 0, h - 120, 0);
    box(g, 200, 60, 8, M.black, 0, 700, d / 2 + 2);
  },
  conveyor(g, { w, d, h }) {
    legs(g, w, d, 150);
    box(g, w, 700, d, M.steel, 0, 150, 0);
    box(g, w * 0.7, h - 850, d, M.brushed, w * 0.1, 850, 0);
    box(g, w, 20, d - 60, M.dark, 0, 850, 0); // conveyor
    box(g, 300, 80, 8, M.black, w * 0.2, h - 300, d / 2 + 2);
  },
  hood(g, { w, d, h, opts }) {
    // side profile: full height at the back, sloping front
    const s = new THREE.Shape();
    const front = h * 0.45;
    if (opts.island) {
      s.moveTo(-d / 2, 0); s.lineTo(d / 2, 0); s.lineTo(d / 2, front);
      s.lineTo(d / 4, h); s.lineTo(-d / 4, h); s.lineTo(-d / 2, front); s.lineTo(-d / 2, 0);
    } else {
      s.moveTo(-d / 2, 0); s.lineTo(d / 2, 0); s.lineTo(d / 2, front);
      s.lineTo(d / 2 - d * 0.35, h); s.lineTo(-d / 2, h); s.lineTo(-d / 2, 0);
    }
    const geo = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false });
    const m = new THREE.Mesh(geo, M.steel);
    // shape is drawn in (x=depth, y=height) and extruded along z → rotate to world
    m.rotation.y = -Math.PI / 2;
    m.position.set(w / 2, 0, 0);
    // rotating -90° about Y maps the profile's x (depth) to world z and the
    // extrusion (0..w) to world x (0..-w), hence the +w/2 shift.
    m.castShadow = true;
    g.add(m);
    // grease filters under the hood
    box(g, w - 80, 8, d * 0.4, M.dark, 0, 20, 0);
    // exhaust duct
    box(g, 300, 600, 300, M.brushed, 0, h, opts.island ? 0 : -d / 4);
  },
  shelf(g, { w, d, h }) {
    box(g, w, Math.max(h, 20), d, M.brushed, 0, 0, 0);
    for (const x of [-w / 2 + 80, w / 2 - 80]) box(g, 20, 200, d * 0.8, M.brushed, x, -200, -d * 0.1);
  },
  wallcabinet(g, { w, d, h, opts }) {
    box(g, w, h, d - 20, M.steel, 0, 0, -10);
    const n = opts.doors || Math.max(1, Math.round(w / 600));
    const dw = w / n;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + dw * (i + 0.5);
      box(g, dw - 12, h - 20, 14, M.brushed, x, 10, d / 2 - 8);
      handleV(g, x + (i % 2 ? -1 : 1) * (dw / 2 - 50), 40, 140, d / 2);
    }
  },
  rack(g, { w, d, h, opts }) {
    const n = opts.tiers || 4;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(g, 30, h, 30, M.brushed, sx * (w / 2 - 15), 0, sz * (d / 2 - 15));
    for (let i = 0; i < n; i++) {
      const y = 150 + ((h - 200) / (n - 1)) * i;
      box(g, w, 20, d, M.brushed, 0, y, 0);
    }
  },
  door(g, { w, d, h, opts }) {
    const f = 60;
    box(g, f, h, d, M.white, -w / 2 + f / 2, 0, 0);
    box(g, f, h, d, M.white, w / 2 - f / 2, 0, 0);
    box(g, w, f, d, M.white, 0, h - f, 0);
    const leaves = opts.double ? 2 : 1;
    const lw = (w - 2 * f) / leaves;
    for (let i = 0; i < leaves; i++) {
      const leaf = box(g, lw - 6, h - f - 10, 40, M.white, -w / 2 + f + lw * (i + 0.5), 5, 0);
      leaf.material = M.white;
      box(g, 120, 18, 18, M.brushed, -w / 2 + f + lw * (i + 0.5) + (i ? -1 : 1) * (lw / 2 - 90), 1000, 30);
    }
  },
  window(g, { w, d, h }) {
    const f = 60;
    box(g, w, f, d, M.white, 0, 0, 0);
    box(g, w, f, d, M.white, 0, h - f, 0);
    box(g, f, h, d, M.white, -w / 2 + f / 2, 0, 0);
    box(g, f, h, d, M.white, w / 2 - f / 2, 0, 0);
    box(g, f * 0.6, h, d * 0.6, M.white, 0, 0, 0);
    box(g, w - 2 * f, h - 2 * f, 10, M.clearGlass, 0, f, 0);
  },
  column(g, { w, d, h }) {
    box(g, w, h, d, M.plaster, 0, 0, 0);
  },
  wall(g, { w, d, h }) {
    box(g, w, h, d, M.plaster, 0, 0, 0);
  },
  drain(g, { w, d }) {
    box(g, w, 4, d, M.dark, 0, 0, 0);
    for (let x = -w / 2 + 30; x < w / 2 - 20; x += 40) box(g, 8, 6, d - 40, M.brushed, x, 0, 0);
  },
  greasetrap(g, { w, d, h }) {
    box(g, w, h, d, M.brushed, 0, 0, 0);
    box(g, w - 60, 8, d - 60, M.steel, 0, h, 0);
  },
};

export function buildModel(item) {
  mats();
  const g = new THREE.Group();
  const fn = builders[item.type] || builders.cabinet;
  const it = { w: +item.w, d: +item.d, h: +item.h, opts: item.opts || {} };
  try {
    fn(g, it);
  } catch (err) {
    console.warn("model failed", item.type, err);
    box(g, it.w, it.h, it.d, M.steel);
  }
  return g;
}

export function materials() {
  return mats();
}
