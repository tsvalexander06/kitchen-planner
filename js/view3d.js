// 3D view: builds the room (floor, walls with door/window openings) and every
// placed item, with orbit controls. Plan coordinates (mm): x → right, y → down
// (into the room). In 3D: x → x, plan y → z, up = y. The scene root is scaled
// to metres so the camera works with sensible numbers.
import * as THREE from "three";
import { OrbitControls } from "OrbitControls";
import { RoomEnvironment } from "RoomEnvironment";
import { buildModel, materials } from "./models.js";

export class View3D {
  constructor(container, { onSelect } = {}) {
    this.container = container;
    this.onSelect = onSelect;
    this.wallMode = "auto"; // auto | show | hide
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.85;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xeef1f5);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02;

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8275, 0.55));
    this.sun = new THREE.DirectionalLight(0xfff6ea, 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target);

    this.root = new THREE.Group();
    this.root.scale.setScalar(0.001);
    this.scene.add(this.root);
    this.walls = [];
    this.itemObjs = new Map();
    this.selectedId = null;
    this.firstFit = true;

    this.raycaster = new THREE.Raycaster();
    let down = null;
    this.renderer.domElement.addEventListener("pointerdown", (e) => (down = [e.clientX, e.clientY]));
    this.renderer.domElement.addEventListener("pointerup", (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
      this.pick(e);
    });

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      if (!this.container.offsetParent) return; // hidden
      this.controls.update();
      this.updateWallVisibility();
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  resize() {
    const w = this.container.clientWidth || 1, h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  pick(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(p, this.camera);
    const objs = [...this.itemObjs.values()];
    const hits = this.raycaster.intersectObjects(objs, true);
    for (const h of hits) {
      let o = h.object;
      while (o && !o.userData.itemId) o = o.parent;
      if (o && o.visible) return this.onSelect && this.onSelect(o.userData.itemId);
    }
    this.onSelect && this.onSelect(null);
  }

  // Full rebuild from the project (cheap enough for kitchens with ~100 items).
  update(project, selectedId) {
    const { room, items } = project;
    this.room = room;
    const M = materials();
    this.root.traverse((o) => o.geometry && o.geometry.dispose());
    (this.disposables || []).forEach((d) => d.dispose());
    this.root.clear();
    this.walls = [];
    this.itemObjs.clear();
    this.openings = [];

    // floor
    const floorMat = new THREE.MeshStandardMaterial({ color: 0xb9b1a6, roughness: 0.8, map: tileTexture() });
    floorMat.map.repeat.set(room.w / 300, room.d / 300);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(room.w, room.d), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(room.w / 2, 0, room.d / 2);
    floor.receiveShadow = true;
    this.root.add(floor);

    // walls, cut around doors and windows that sit in them
    const T = room.t, H = room.h;
    const openings = items.filter((i) => i.type === "door" || i.type === "window");
    const wallDefs = [
      { side: "top", len: room.w, origin: [0, -T / 2], axis: "x", out: [0, -1] },
      { side: "bottom", len: room.w, origin: [0, room.d + T / 2], axis: "x", out: [0, 1] },
      { side: "left", len: room.d, origin: [-T / 2, 0], axis: "y", out: [-1, 0] },
      { side: "right", len: room.d, origin: [room.w + T / 2, 0], axis: "y", out: [1, 0] },
    ];
    const wallMat = M.plaster.clone();
    this.disposables = [floorMat, floorMat.map, wallMat];
    for (const wd of wallDefs) {
      const g = new THREE.Group();
      g.userData.out = wd.out;
      g.userData.side = wd.side;
      const holes = openings
        .filter((o) => wallOf(o, room) === wd.side)
        .map((o) => {
          const along = wd.axis === "x" ? o.x : o.y;
          return { a: along - o.w / 2, b: along + o.w / 2, z0: +o.z || 0, z1: (+o.z || 0) + +o.h };
        })
        .sort((p, q) => p.a - q.a);
      const segs = [];
      let cur = -T; // extend through the corners
      const end = wd.len + T;
      for (const ho of holes) {
        if (ho.a > cur) segs.push([cur, ho.a, 0, H]);
        if (ho.z0 > 0) segs.push([ho.a, ho.b, 0, ho.z0]);
        if (ho.z1 < H) segs.push([ho.a, ho.b, ho.z1, H]);
        cur = Math.max(cur, ho.b);
      }
      if (cur < end) segs.push([cur, end, 0, H]);
      for (const [a, b, z0, z1] of segs) {
        const len = b - a, mid = (a + b) / 2;
        const geo = wd.axis === "x" ? new THREE.BoxGeometry(len, z1 - z0, T) : new THREE.BoxGeometry(T, z1 - z0, len);
        const m = new THREE.Mesh(geo, wallMat);
        if (wd.axis === "x") m.position.set(mid, (z0 + z1) / 2, wd.origin[1]);
        else m.position.set(wd.origin[0], (z0 + z1) / 2, mid);
        m.castShadow = m.receiveShadow = true;
        g.add(m);
      }
      this.root.add(g);
      this.walls.push(g);
    }

    // items
    for (const it of items) {
      const obj = buildModel(it);
      obj.userData.itemId = it.id;
      obj.position.set(it.x, +it.z || 0, it.y);
      obj.rotation.y = (-(+it.rot || 0) * Math.PI) / 180;
      if (it.type === "door" || it.type === "window") {
        // sit in the middle of the wall thickness
        const side = wallOf(it, room);
        if (side === "top") obj.position.z = -T / 2;
        if (side === "bottom") obj.position.z = room.d + T / 2;
        if (side === "left") obj.position.x = -T / 2;
        if (side === "right") obj.position.x = room.w + T / 2;
        obj.userData.wall = side;
        this.openings.push(obj);
      }
      this.root.add(obj);
      this.itemObjs.set(it.id, obj);
    }
    this.setSelected(selectedId);

    // light & shadow camera cover the room
    const cx = room.w / 2000, cz = room.d / 2000, span = Math.max(room.w, room.d) / 1000;
    this.sun.position.set(cx + span * 0.6, span * 1.4 + 3, cz + span * 0.9);
    this.sun.target.position.set(cx, 0, cz);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -span;
    sc.right = sc.top = span;
    sc.far = span * 6 + 10;
    sc.updateProjectionMatrix();

    if (this.firstFit) {
      this.firstFit = false;
      this.fit();
    }
  }

  setSelected(id) {
    this.selectedId = id;
    if (this.selHelper) this.scene.remove(this.selHelper);
    this.selHelper = null;
    const obj = id && this.itemObjs.get(id);
    if (!obj) return;
    this.scene.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(obj); // world space (metres)
    this.selHelper = new THREE.Box3Helper(b, 0x2f7df6);
    this.scene.add(this.selHelper);
  }

  fit(view = "persp") {
    const r = this.room;
    if (!r) return;
    const cx = r.w / 2000, cz = r.d / 2000;
    // step back on tall (portrait) screens so the whole room stays in view
    const span = (Math.max(r.w, r.d) / 1000) * Math.pow(Math.max(1, 1 / (this.camera.aspect || 1)), 1.5);
    this.controls.target.set(cx, 0.6, cz);
    if (view === "top") this.camera.position.set(cx, span * 1.55, cz + 0.001);
    else if (view === "front") this.camera.position.set(cx, 1.7, cz + span * 1.15);
    else this.camera.position.set(cx + span * 0.6, span * 0.8, cz + span * 0.95);
    this.controls.update();
  }

  updateWallVisibility() {
    const cam = this.camera.position;
    for (const g of this.walls) {
      let vis = true;
      if (this.wallMode === "hide") vis = false;
      else if (this.wallMode === "auto" && this.room) {
        const [ox, oz] = g.userData.out;
        const r = this.room;
        // hide a wall when the camera is outside it (dollhouse view)
        if (ox < 0 && cam.x < 0) vis = false;
        if (ox > 0 && cam.x > r.w / 1000) vis = false;
        if (oz < 0 && cam.z < 0) vis = false;
        if (oz > 0 && cam.z > r.d / 1000) vis = false;
      }
      g.visible = vis;
      for (const o of this.openings || []) if (o.userData.wall === g.userData.side) o.visible = vis;
    }
  }

  snapshot() {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL("image/png");
  }
}

// Which wall a door/window belongs to (nearest wall to its centre).
export function wallOf(it, room) {
  const d = { top: Math.abs(it.y), bottom: Math.abs(room.d - it.y), left: Math.abs(it.x), right: Math.abs(room.w - it.x) };
  return Object.entries(d).sort((a, b) => a[1] - b[1])[0][0];
}

let _tileCanvas;
function tileTexture() {
  if (!_tileCanvas) {
    const c = (_tileCanvas = document.createElement("canvas"));
    c.width = c.height = 128;
    const x = c.getContext("2d");
    x.fillStyle = "#d8d3cb";
    x.fillRect(0, 0, 128, 128);
    x.strokeStyle = "#b7b0a6";
    x.lineWidth = 3;
    x.strokeRect(0, 0, 128, 128);
  }
  const t = new THREE.CanvasTexture(_tileCanvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
