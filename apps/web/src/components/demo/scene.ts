// The three.js scene for /demo. Every frame is a pure function of (step, time in step), plus an
// ambient clock for idle motion, so stepping back and forth always lands in the same state.

import * as THREE from "three";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import {
  BADGES, BLOCKS, BUILD, BUILD_OFFSET, BUILD_SLOT, EDGES, HOP_MOVE, HOP_T, LANES, RULE_EVENTS, RUN, S, STEPS, STOPS,
  laneColor, laneZ, type AgentMove, type Bi, type Lang, type Travel,
} from "./script";

export interface Hud {
  mode: "none" | "days" | "clock" | "build";
  days: number;
  seconds: number;
  waiting: boolean;
  focus: number | null;
  built: number;
}

export interface DemoScene {
  update(step: number, t: number, clock: number): Hud;
  setLang(lang: Lang): void;
  dispose(): void;
}

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : Number.isNaN(x) ? 0 : x);
const seg = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);
const easeOutBack = (x: number) => (x <= 0 ? 0 : 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * Math.pow(x - 1, 2));
const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
const pulse = (x: number) => Math.sin(clamp01(x) * Math.PI);

function interp(keys: [number, number][], t: number) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) return lerp(keys[i - 1][1], keys[i][1], (t - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]));
  }
  return keys[keys.length - 1][1];
}

/** Has the moment [step, at] passed at (step, t)? */
const passed = (step: number, t: number, at: [number, number]) => step > at[0] || (step === at[0] && t >= at[1]);

const C = {
  bg: 0x04060a,
  agent: 0x5ff0b5,
  rule: 0xffc94d,
  ok: 0x3ddc84,
  bad: 0xff4f5e,
  token: 0xffd9a0,
  edge: 0x3a64ff,
  human: 0xffc59a,
  paper: 0xd9dee8,
};

const BLOCK_Y = 0.46; // block height

export function createDemoScene(host: HTMLElement, initialLang: Lang): DemoScene {
  let lang = initialLang;
  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);

  // ---------------------------------------------------------------- renderer, camera, post
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  host.appendChild(renderer.domElement);
  renderer.domElement.style.display = "block";

  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.className = "dl-layer";
  host.appendChild(labelRenderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(C.bg);
  scene.fog = new THREE.FogExp2(C.bg, 0.022);

  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 200);
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.85, 0.55, 0.32);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const resize = () => {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    renderer.setSize(w, h);
    composer.setSize(w, h);
    labelRenderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  scene.add(new THREE.AmbientLight(0x8094c0, 0.45));
  scene.add(new THREE.HemisphereLight(0x3d5cb0, 0x020305, 0.55));
  const key = new THREE.DirectionalLight(0xffffff, 1.3);
  key.position.set(6, 14, 9);
  scene.add(key);
  const tokenLight = new THREE.PointLight(C.token, 0, 6, 1.6);
  scene.add(tokenLight);

  // ---------------------------------------------------------------- labels
  const labels: { obj: CSS2DObject; inner: HTMLElement; text: Bi }[] = [];
  function label(text: Bi, cls: string, color?: string) {
    const el = document.createElement("div");
    el.className = `dl ${cls}`;
    const inner = document.createElement("span");
    inner.textContent = text[lang];
    if (color) el.style.setProperty("--c", color);
    el.appendChild(inner);
    const obj = new CSS2DObject(el);
    obj.visible = false;
    labels.push({ obj, inner, text });
    return obj;
  }
  function showLabel(obj: CSS2DObject, a: number) {
    obj.visible = a > 0.02;
    if (obj.visible) obj.element.style.opacity = a.toFixed(3);
  }

  // ---------------------------------------------------------------- materials & helpers
  function fadeMat<T extends THREE.Material>(m: T, base = 1): T {
    m.transparent = true;
    m.userData.base = base;
    m.opacity = base;
    return track(m);
  }
  function setAlpha(obj: THREE.Object3D, a: number) {
    obj.visible = a > 0.01;
    if (!obj.visible) return;
    obj.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m && "opacity" in m && m.userData.base !== undefined) m.opacity = m.userData.base * a;
    });
  }

  const paperTex = (() => {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 172;
    const g = c.getContext("2d")!;
    g.fillStyle = "#e9edf4";
    g.fillRect(0, 0, 128, 172);
    g.fillStyle = "#3a64ff";
    g.fillRect(12, 14, 56, 10);
    g.fillStyle = "#9aa3b5";
    for (let i = 0; i < 9; i++) g.fillRect(12, 38 + i * 13, i % 3 === 2 ? 64 : 104, 5);
    g.fillStyle = "#c3cad8";
    g.fillRect(70, 150, 46, 8);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return track(tex);
  })();

  // ---------------------------------------------------------------- ground and lanes
  const ground = new THREE.Mesh(track(new THREE.PlaneGeometry(120, 120)), track(new THREE.MeshStandardMaterial({ color: 0x06080d, roughness: 0.92, metalness: 0.1 })));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  const grid = new THREE.GridHelper(120, 120, 0x111a28, 0x0b111b);
  (grid.material as THREE.Material).transparent = true;
  (grid.material as THREE.Material).opacity = 0.7;
  grid.position.y = 0.002;
  scene.add(grid);

  const LANE_LEN = 28;
  const lanes = LANES.map((l) => {
    const g = new THREE.Group();
    g.position.set(0, 0, l.z);
    const floor = new THREE.Mesh(track(new THREE.PlaneGeometry(LANE_LEN, 2.7)), fadeMat(new THREE.MeshBasicMaterial({ color: l.color, depthWrite: false }), 0.045));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.004;
    const line = new THREE.Mesh(track(new THREE.BoxGeometry(LANE_LEN, 0.025, 0.035)), fadeMat(new THREE.MeshBasicMaterial({ color: l.color }), 0.9));
    line.position.y = 0.015;
    const edgeA = new THREE.Mesh(track(new THREE.BoxGeometry(LANE_LEN, 0.01, 0.01)), fadeMat(new THREE.MeshBasicMaterial({ color: l.color }), 0.25));
    edgeA.position.set(0, 0.01, 1.35);
    const edgeB = edgeA.clone();
    edgeB.position.z = -1.35;
    g.add(floor, line, edgeA, edgeB);
    const lab = label(l.name, "dl-lane", l.css);
    lab.position.set(-LANE_LEN / 2 + 2.6, 0.05, l.z - 0.7);
    const sub = document.createElement("small");
    lab.element.appendChild(sub);
    scene.add(g, lab);
    return { g, line, lab, sub, def: l };
  });

  // ---------------------------------------------------------------- act 1: the paper journey
  const stopPos = (i: number) => V(STOPS[i].x, 0.32, laneZ(STOPS[i].lane));
  const paperPath = new THREE.CurvePath<THREE.Vector3>();
  for (let i = 0; i < STOPS.length - 1; i++) {
    const a = stopPos(i);
    const b = stopPos(i + 1);
    const mid = a.clone().lerp(b, 0.5);
    mid.y = 1.2 + a.distanceTo(b) * 0.18;
    paperPath.add(new THREE.QuadraticBezierCurve3(a, mid, b));
  }
  const hopCount = STOPS.length - 1;
  const PAPER_SEGS = hopCount * 40;
  const PAPER_RADIAL = 6;
  const paperTrail = new THREE.Mesh(track(new THREE.TubeGeometry(paperPath, PAPER_SEGS, 0.03, PAPER_RADIAL, false)), fadeMat(new THREE.MeshBasicMaterial({ color: 0xffa95e }), 0.95));
  scene.add(paperTrail);
  const lengths = paperPath.getCurveLengths();
  const totalLen = paperPath.getLength();
  const hopU = (k: number, f: number) => ((k > 0 ? lengths[k - 1] : 0) + f * (lengths[k] - (k > 0 ? lengths[k - 1] : 0))) / totalLen;

  function makeEnvelope(scale = 1) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(track(new THREE.BoxGeometry(0.62, 0.05, 0.42)), fadeMat(new THREE.MeshStandardMaterial({ color: 0xf2e6d2, emissive: 0xffa95e, emissiveIntensity: 0.35, roughness: 0.6 })));
    const flapGeo = track(new THREE.BufferGeometry().setFromPoints([V(-0.31, 0.03, -0.21), V(0, 0.03, 0.06), V(0, 0.03, 0.06), V(0.31, 0.03, -0.21)]));
    const flap = new THREE.LineSegments(flapGeo, fadeMat(new THREE.LineBasicMaterial({ color: 0xb06a2a })));
    g.add(body, flap);
    g.scale.setScalar(scale);
    return g;
  }
  const envelope = makeEnvelope(1.1);
  scene.add(envelope);

  const piles = new THREE.Group();
  [[-4.5, -1.6, 7], [-3.9, -1.6, 5], [-5.1, -1.6, 4], [3.6, 1.6, 4], [5.6, -1.6, 6]].forEach(([x, z, n]) => {
    for (let i = 0; i < n; i++) {
      const sheet = new THREE.Mesh(track(new THREE.BoxGeometry(0.5, 0.045, 0.66)), fadeMat(new THREE.MeshStandardMaterial({ color: C.paper, roughness: 0.8 })));
      sheet.position.set(x + (Math.random() - 0.5) * 0.06, 0.03 + i * 0.05, z - 0.75 + (Math.random() - 0.5) * 0.06);
      sheet.rotation.y = (Math.random() - 0.5) * 0.25;
      piles.add(sheet);
    }
  });
  scene.add(piles);

  const hopLabels = STOPS.slice(1).map((s, i) => {
    const days = s.day - STOPS[i].day;
    const full = label({ de: `${s.label.de} · ${days} ${days === 1 ? "Tag" : "Tage"}`, en: `${s.label.en} · ${days} ${days === 1 ? "day" : "days"}` }, "dl-hop");
    const chip = label({ de: `+${days} T`, en: `+${days} d` }, "dl-chip");
    const p = paperPath.curves[i].getPoint(0.5);
    full.position.copy(p).add(V(0, 0.55, 0));
    chip.position.copy(p).add(V(0, 0.25, 0));
    scene.add(full, chip);
    return { full, chip };
  });

  // ---------------------------------------------------------------- act 2: blocks
  const blockPos = (i: number) => V(BLOCKS[i].x, 0, laneZ(BLOCKS[i].lane));

  function shapeGeo(shape: string) {
    let g: THREE.BufferGeometry;
    switch (shape) {
      case "start":
      case "end":
        g = new THREE.CylinderGeometry(0.72, 0.72, BLOCK_Y, 48);
        break;
      case "decision":
        g = new THREE.BoxGeometry(1.2, BLOCK_Y, 1.2);
        g.rotateY(Math.PI / 4);
        break;
      case "rules":
        g = new THREE.CylinderGeometry(0.86, 0.86, BLOCK_Y, 6);
        break;
      default:
        g = new RoundedBoxGeometry(1.75, BLOCK_Y, 1.1, 4, 0.12);
    }
    g.translate(0, BLOCK_Y / 2, 0);
    return track(g);
  }

  function makeAgent(human: boolean) {
    const g = new THREE.Group();
    if (human) {
      const mat = fadeMat(new THREE.MeshStandardMaterial({ color: 0x3a2a20, emissive: C.human, emissiveIntensity: 0.6, roughness: 0.5 }));
      const body = new THREE.Mesh(track(new THREE.CapsuleGeometry(0.15, 0.26, 6, 16)), mat);
      const head = new THREE.Mesh(track(new THREE.SphereGeometry(0.13, 24, 16)), mat);
      body.position.y = -0.18;
      head.position.y = 0.17;
      g.add(body, head);
      g.userData.mat = mat;
    } else {
      const mat = fadeMat(new THREE.MeshBasicMaterial({ color: C.agent }));
      const core = new THREE.Mesh(track(new THREE.IcosahedronGeometry(0.19, 2)), mat);
      const ring = new THREE.Mesh(track(new THREE.TorusGeometry(0.33, 0.014, 8, 48)), fadeMat(new THREE.MeshBasicMaterial({ color: C.agent }), 0.8));
      ring.rotation.x = Math.PI / 2.4;
      const ring2 = new THREE.Mesh(track(new THREE.TorusGeometry(0.42, 0.008, 8, 48)), fadeMat(new THREE.MeshBasicMaterial({ color: C.agent }), 0.4));
      ring2.rotation.x = -Math.PI / 3;
      g.add(core, ring, ring2);
      g.userData.rings = [ring, ring2];
      g.userData.mat = mat;
    }
    return g;
  }

  function makeDoc(kind: string) {
    if (kind === "system") {
      const g = new THREE.Group();
      for (let i = 0; i < 3; i++) {
        const geo = track(new THREE.BoxGeometry(0.62, 0.13, 0.42));
        const slab = new THREE.Mesh(geo, fadeMat(new THREE.MeshStandardMaterial({ color: 0x141b29, emissive: 0x4fd0ff, emissiveIntensity: 0.08, metalness: 0.5, roughness: 0.4 })));
        slab.position.y = 0.08 + i * 0.16;
        const edges = new THREE.LineSegments(track(new THREE.EdgesGeometry(geo)), fadeMat(new THREE.LineBasicMaterial({ color: 0x4fd0ff }), 0.7));
        edges.position.copy(slab.position);
        g.add(slab, edges);
      }
      g.userData.kind = "system";
      return g;
    }
    const mat = fadeMat(new THREE.MeshStandardMaterial({ color: 0xffffff, map: paperTex, emissive: 0xffffff, emissiveMap: paperTex, emissiveIntensity: 0.05, roughness: 0.7 }));
    const card = new THREE.Mesh(track(new THREE.BoxGeometry(0.46, 0.62, 0.015)), mat);
    card.position.y = 0.31;
    const g = new THREE.Group();
    g.add(card);
    if (kind === "letter") {
      const env = makeEnvelope(0.75);
      env.rotation.x = Math.PI / 2;
      env.position.set(0, 0.1, 0.05);
      g.add(env);
    }
    g.userData.mat = mat;
    g.userData.kind = kind;
    return g;
  }

  interface BlockObj {
    g: THREE.Group;
    body: THREE.Mesh;
    mat: THREE.MeshStandardMaterial;
    edges: THREE.LineSegments;
    label: CSS2DObject;
    agent?: THREE.Group;
    agentLabel?: CSS2DObject;
    docs: THREE.Group[];
    docHome: THREE.Vector3[];
    rules: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; home: THREE.Vector3 }[];
    prongs?: THREE.Group;
    beam: THREE.Mesh;
  }

  const blocks: BlockObj[] = BLOCKS.map((b, i) => {
    const color = laneColor(b.lane);
    const g = new THREE.Group();
    g.position.copy(blockPos(i));
    const geo = shapeGeo(b.shape);
    const mat = fadeMat(new THREE.MeshStandardMaterial({ color: 0x101624, emissive: color, emissiveIntensity: 0.12, metalness: 0.35, roughness: 0.32 }));
    const body = new THREE.Mesh(geo, mat);
    const edges = new THREE.LineSegments(track(new THREE.EdgesGeometry(geo, 25)), fadeMat(new THREE.LineBasicMaterial({ color }), 0.9));
    const inner = new THREE.Group(); // lift and drop
    inner.add(body, edges);
    g.add(inner);
    g.userData.inner = inner;

    let prongs: THREE.Group | undefined;
    if (b.shape === "connector") {
      prongs = new THREE.Group();
      const pmat = fadeMat(new THREE.MeshStandardMaterial({ color: 0x9aa6c0, emissive: 0x4fd0ff, emissiveIntensity: 0.2, metalness: 0.8, roughness: 0.25 }));
      for (const dx of [-0.16, 0.16]) {
        const p = new THREE.Mesh(track(new THREE.CylinderGeometry(0.05, 0.05, 0.34, 12)), pmat);
        p.rotation.x = Math.PI / 2;
        p.position.set(dx, BLOCK_Y / 2, -0.7);
        prongs.add(p);
      }
      inner.add(prongs);
    }

    const lab = label(b.name, "dl-block", LANES.find((l) => l.id === b.lane)!.css);
    lab.position.set(0, 0.02, 1.55);
    inner.add(lab);

    let agent: THREE.Group | undefined;
    let agentLabel: CSS2DObject | undefined;
    if (b.agent) {
      agent = makeAgent(!!b.agent.human);
      agentLabel = label(b.agent.name, b.agent.human ? "dl-agent dl-human" : "dl-agent");
      agentLabel.position.set(0, 0.42, 0);
      agent.add(agentLabel);
      g.add(agent);
    }

    const docHome: THREE.Vector3[] = [];
    const docs = b.docs.map((d, j) => {
      const m = makeDoc(d.kind ?? "doc");
      const n = b.docs.length;
      // (the intake's two entries are replaced by the portal and scanner below)
      const home = V((j - (n - 1) / 2) * 0.62, BLOCK_Y * 0.2, d.kind === "system" ? -1.3 : -0.95);
      docHome.push(home);
      m.position.copy(home);
      g.add(m);
      return m;
    });

    const rules = b.rules.map((_, j) => {
      const n = b.rules.length;
      const rmat = fadeMat(new THREE.MeshStandardMaterial({ color: 0x1d1808, emissive: C.rule, emissiveIntensity: 0.35, roughness: 0.4, metalness: 0.2 }));
      const mesh = new THREE.Mesh(track(new THREE.BoxGeometry(0.4, 0.06, 0.26)), rmat);
      const home = V((j - (n - 1) / 2) * 0.5, 0.04, 0.98);
      mesh.position.copy(home);
      g.add(mesh);
      return { mesh, mat: rmat, home };
    });

    const beam = new THREE.Mesh(track(new THREE.ConeGeometry(0.28, 1, 24, 1, true)), fadeMat(new THREE.MeshBasicMaterial({ color: C.agent, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }), 0.35));
    beam.visible = false;
    g.add(beam);

    scene.add(g);
    return { g, body, mat, edges, label: lab, agent, agentLabel, docs, docHome, rules, prongs, beam };
  });

  // The intake's "docs" are the two inflow channels on the applicant lane: a portal ring and a scanner arch.
  const zA = laneZ("applicant");
  const zR = laneZ("reception");
  const PORTAL = V(-11.4, 0, zA - 0.55);
  const SCANNER = V(-11.4, 0, zA + 0.65);
  {
    const intake = blocks[0];
    intake.docs.forEach((d) => intake.g.remove(d));
    const portal = new THREE.Group();
    const ring = new THREE.Mesh(track(new THREE.TorusGeometry(0.42, 0.045, 12, 48)), fadeMat(new THREE.MeshBasicMaterial({ color: 0x4fd0ff })));
    ring.rotation.y = Math.PI / 2;
    ring.position.y = 0.5;
    const disc = new THREE.Mesh(track(new THREE.CircleGeometry(0.4, 40)), fadeMat(new THREE.MeshBasicMaterial({ color: 0x4fd0ff, side: THREE.DoubleSide, depthWrite: false }), 0.12));
    disc.rotation.y = Math.PI / 2;
    disc.position.y = 0.5;
    portal.add(ring, disc);
    const scanner = new THREE.Group();
    const postMat = fadeMat(new THREE.MeshStandardMaterial({ color: 0x1a2232, emissive: 0xffa95e, emissiveIntensity: 0.25, metalness: 0.6, roughness: 0.3 }));
    for (const dz of [-0.4, 0.4]) {
      const post = new THREE.Mesh(track(new THREE.BoxGeometry(0.08, 0.7, 0.08)), postMat);
      post.position.set(0, 0.35, dz);
      scanner.add(post);
    }
    const bar = new THREE.Mesh(track(new THREE.BoxGeometry(0.12, 0.08, 0.9)), postMat);
    bar.position.y = 0.72;
    const laser = new THREE.Mesh(track(new THREE.PlaneGeometry(0.8, 0.66)), fadeMat(new THREE.MeshBasicMaterial({ color: 0xff6a3d, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }), 0.25));
    laser.rotation.y = Math.PI / 2;
    laser.position.y = 0.36;
    scanner.add(bar, laser);
    const pl = label({ de: "Portal", en: "Portal" }, "dl-small");
    pl.position.set(0, 1.15, 0);
    portal.add(pl);
    const sl = label({ de: "Scan-Station", en: "Scanner" }, "dl-small");
    sl.position.set(0, 1.15, 0);
    scanner.add(sl);
    // positions relative to the intake group
    portal.position.copy(PORTAL).sub(intake.g.position);
    scanner.position.copy(SCANNER).sub(intake.g.position);
    intake.g.add(portal, scanner);
    intake.docs = [portal, scanner];
    intake.docHome = [portal.position.clone(), scanner.position.clone()];
    intake.g.userData.channelLabels = [pl, sl];
    intake.g.userData.laser = laser;
  }

  const portalPath = new THREE.CatmullRomCurve3([V(-15, 0.4, zA - 0.55), PORTAL.clone().setY(0.5), V(-10.2, 0.9, (zA + zR) / 2), V(-9, BLOCK_Y + 0.22, zR)]);
  const scannerPath = new THREE.CatmullRomCurve3([V(-15, 0.4, zA + 0.65), SCANNER.clone().setY(0.4), V(-10.1, 0.95, (zA + zR) / 2 + 0.3), V(-9, BLOCK_Y + 0.22, zR)]);
  const SCAN_U = 0.47;

  // ---------------------------------------------------------------- edges
  const topOf = (i: number) => blockPos(i).add(V(0, BLOCK_Y + 0.05, 0));
  const edges = EDGES.map((e) => {
    const p0 = topOf(e.a);
    const p1 = topOf(e.b);
    const d = p1.clone().sub(p0);
    const lift = e.back ? 1.5 : 0.65;
    const curve = new THREE.CubicBezierCurve3(p0, p0.clone().add(V(d.x * 0.3, lift, d.z * 0.3)), p1.clone().add(V(-d.x * 0.3, lift, -d.z * 0.3)), p1);
    const segs = 64;
    const mat = fadeMat(new THREE.MeshBasicMaterial({ color: C.edge }), e.back ? 0.55 : 0.9);
    const tube = new THREE.Mesh(track(new THREE.TubeGeometry(curve, segs, e.back ? 0.022 : 0.032, 6, false)), mat);
    const arrow = new THREE.Mesh(track(new THREE.ConeGeometry(0.09, 0.24, 16)), mat);
    const tip = curve.getPointAt(0.93);
    const tan = curve.getTangentAt(0.93);
    arrow.position.copy(tip);
    arrow.quaternion.setFromUnitVectors(V(0, 1, 0), tan.normalize());
    scene.add(tube, arrow);
    let lab: CSS2DObject | undefined;
    if (e.label) {
      lab = label(e.label, "dl-edge");
      lab.position.copy(curve.getPointAt(0.5)).add(V(0, 0.25, 0));
      scene.add(lab);
    }
    return { def: e, curve, tube, arrow, mat, segs, lab };
  });
  const edgeFor = (a: number, b: number) => edges.find((e) => e.def.a === a && e.def.b === b)!;

  // ---------------------------------------------------------------- act 3: token, letters, inflow, particles
  const token = new THREE.Group();
  const tokenCore = new THREE.Mesh(track(new THREE.SphereGeometry(0.17, 32, 16)), fadeMat(new THREE.MeshBasicMaterial({ color: C.token })));
  const tokenHalo = new THREE.Mesh(track(new THREE.SphereGeometry(0.3, 32, 16)), fadeMat(new THREE.MeshBasicMaterial({ color: 0xff9a52, depthWrite: false, blending: THREE.AdditiveBlending }), 0.25));
  token.add(tokenCore, tokenHalo);
  const tokenLabel = label({ de: "Mira S. · digital", en: "Mira S. · online" }, "dl-token");
  tokenLabel.position.set(0, 0.48, 0);
  token.add(tokenLabel);
  scene.add(token);

  const paul = makeEnvelope(0.9);
  const paulDot = new THREE.Mesh(track(new THREE.SphereGeometry(0.12, 24, 12)), fadeMat(new THREE.MeshBasicMaterial({ color: 0xffc58a })));
  const paulLabel = label({ de: "Paul N. · per Brief", en: "Paul N. · by letter" }, "dl-token dl-token-b");
  paulLabel.position.set(0, 0.45, 0);
  const paulG = new THREE.Group();
  paulG.add(paul, paulDot, paulLabel);
  scene.add(paulG);

  const letterReq = makeDoc("letter");
  const letterDec = makeDoc("letter");
  scene.add(letterReq, letterDec);

  const INFLOW_N = 8;
  const inflow = Array.from({ length: INFLOW_N }, (_, k) => {
    const g = new THREE.Group();
    const env = makeEnvelope(0.55);
    const dot = new THREE.Mesh(track(new THREE.SphereGeometry(0.085, 16, 8)), fadeMat(new THREE.MeshBasicMaterial({ color: k % 2 ? 0xffc58a : 0x4fd0ff })));
    g.add(env, dot);
    scene.add(g);
    return { g, env, dot };
  });

  const PARTICLES = 90;
  const partGeo = track(new THREE.OctahedronGeometry(0.05, 0));
  const particles = Array.from({ length: PARTICLES }, () => {
    const m = new THREE.Mesh(partGeo, fadeMat(new THREE.MeshBasicMaterial({ color: C.agent })));
    m.visible = false;
    scene.add(m);
    return m;
  });

  const badges = BADGES.map((b) => {
    const lab = label(b.text, `dl-badge dl-${b.tone}`);
    const p = blockPos(b.block).add(V(...b.offset));
    lab.position.copy(p);
    scene.add(lab);
    return { def: b, lab };
  });

  // ---------------------------------------------------------------- timeline helpers
  /** Local build time of block i: -Infinity before it starts, Infinity once its build step is over. */
  function bt(step: number, t: number, i: number) {
    for (const [s, list] of Object.entries(BUILD)) {
      const k = list.indexOf(i);
      if (k < 0) continue;
      const bs = Number(s);
      if (step < bs) return -Infinity;
      if (step > bs) return Infinity;
      return t - (BUILD_OFFSET + k * BUILD_SLOT);
    }
    return -Infinity;
  }

  function buildFocus(step: number, t: number): number | null {
    const list = BUILD[step];
    if (!list) return null;
    const k = Math.max(0, Math.min(list.length - 1, Math.floor((t - BUILD_OFFSET) / BUILD_SLOT)));
    return list[k];
  }

  function activity(step: number, t: number, i: number) {
    const run = RUN[step];
    if (!run) return 0;
    let a = 0;
    for (const [b, s, e] of run.active) if (b === i) a = Math.max(a, seg(t, s - 0.3, s) * (1 - seg(t, e, e + 0.45)));
    return a;
  }

  function visited(step: number, t: number, i: number) {
    for (const s of [S.RUN1, S.RUN2]) {
      if (step < s) continue;
      for (const [b, st] of RUN[s].active) if (b === i && (step > s || t >= st)) return true;
    }
    return step >= S.FINAL;
  }

  function ruleState(step: number, t: number, i: number, j: number): 0 | 1 | 2 {
    let st: 0 | 1 | 2 = 0;
    for (const ev of RULE_EVENTS) if (ev.block === i && ev.rule === j && passed(step, t, [ev.step, ev.at])) st = ev.state;
    return st;
  }

  function blockTop(step: number, t: number, i: number) {
    return blockPos(i).add(V(0, BLOCK_Y + 0.24 + activity(step, t, i) * 0.45, 0));
  }

  function travelPos(step: number, tr: Travel, f: number) {
    if (tr.from === "portal") return portalPath.getPointAt(f);
    const c = edgeFor(tr.from, tr.to).curve.getPointAt(f).add(V(0, 0.2, 0));
    // blend the ends onto the lifted block tops
    return c;
  }

  /** Where Mira's case token is, and whether it is on an edge (for highlighting). */
  function tokenAt(step: number, t: number): { pos: THREE.Vector3; travel?: Travel; at: number | null; visible: boolean } {
    if (step < S.RUN1) return { pos: portalPath.getPointAt(0), at: null, visible: false };
    if (step >= S.FINAL) return { pos: blockTop(step, t, 8), at: 8, visible: true };
    const run = RUN[step];
    let at: number | null = step === S.RUN1 ? null : 2;
    for (const tr of run.travels) {
      if (t < tr.s) break;
      if (t <= tr.e) {
        const f = ease(seg(t, tr.s, tr.e));
        return { pos: travelPos(step, tr, f), travel: tr, at: null, visible: true };
      }
      at = tr.to;
    }
    if (at === null) return { pos: portalPath.getPointAt(0), at: null, visible: true };
    return { pos: blockTop(step, t, at), at, visible: true };
  }

  function envelopePos(t: number) {
    const k = Math.max(0, Math.min(hopCount - 1, Math.floor(t / HOP_T)));
    const local = t - k * HOP_T;
    const f = ease(seg(local, 0, HOP_MOVE));
    return { k, f, local, pos: paperPath.getPointAt(hopU(k, f)) };
  }

  function avg(fn: (tt: number) => THREE.Vector3, t: number, span: number, n: number) {
    const acc = V();
    for (let i = 0; i < n; i++) acc.add(fn(Math.max(0, t - (span * i) / (n - 1))));
    return acc.multiplyScalar(1 / n);
  }

  function camTarget(step: number, t: number): { pos: THREE.Vector3; look: THREE.Vector3 } {
    switch (step) {
      case S.TITLE: {
        const f = ease(seg(t, 0, STEPS[0].dur));
        return { pos: V(lerp(-9, -2, f), lerp(19, 15.5, f), lerp(27, 21.5, f)), look: V(-0.5, 0, 0.4) };
      }
      case S.PAPER: {
        const L = avg((tt) => envelopePos(tt).pos, t, 1.0, 7);
        const look = V(L.x * 0.85, 0, L.z * 0.3);
        return { pos: look.clone().add(V(-2, 9.5, 14)), look };
      }
      case S.PAPER_SUM:
        return { pos: V(1, 23, 17), look: V(0.5, 0, -0.4) };
      case S.BUILD1:
      case S.BUILD2: {
        const L = avg((tt) => blockPos(buildFocus(step, tt) ?? 0), t, 1.4, 8);
        const look = V(L.x + 1.6, 0.4, L.z * 0.35);
        return { pos: look.clone().add(V(-1.8, 9.5, 14)), look };
      }
      case S.RUN1:
      case S.RUN2: {
        const L = avg((tt) => tokenAt(step, tt).pos, t, 0.9, 7);
        const look = V(L.x + 1.8, 0.4, L.z * 0.6);
        return { pos: look.clone().add(V(-1.8, 9, 13.5)), look };
      }
      default: {
        const a = 0.12 + t * 0.035;
        return { pos: V(1 + Math.sin(a) * 25, 16, Math.cos(a) * 25), look: V(1, 0, -0.3) };
      }
    }
  }

  // ---------------------------------------------------------------- per-frame update
  let pIdx = 0;
  function particle(from: THREE.Vector3, to: THREE.Vector3, f: number, color: number, arc = 0.5) {
    if (f <= 0 || f >= 1 || pIdx >= PARTICLES) return;
    const m = particles[pIdx++];
    m.visible = true;
    m.position.copy(from).lerp(to, ease(f));
    m.position.y += Math.sin(f * Math.PI) * arc;
    m.rotation.set(f * 6, f * 4, 0);
    (m.material as THREE.MeshBasicMaterial).color.setHex(color);
    (m.material as THREE.MeshBasicMaterial).opacity = Math.min(1, pulse(f) * 1.6);
  }
  function stream(from: THREE.Vector3, to: THREE.Vector3, t: number, s: number, dur: number, n: number, color: number, gap = 0.07) {
    for (let k = 0; k < n; k++) particle(from, to, (t - s - k * gap) / dur, color);
  }

  function update(step: number, t: number, clock: number): Hud {
    pIdx = 0;
    const hud: Hud = { mode: "none", days: 0, seconds: 0, waiting: false, focus: null, built: 0 };

    // lanes
    lanes.forEach((l, i) => {
      const f = step === S.TITLE ? ease(seg(t, 0.2 + i * 0.3, 1.8 + i * 0.3)) : 1;
      l.g.scale.x = Math.max(0.001, f);
      setAlpha(l.g, f);
      showLabel(l.lab, step === S.TITLE ? seg(t, 0.8 + i * 0.3, 1.6 + i * 0.3) : 1);
    });

    // act 1
    const a1 = step === S.PAPER || step === S.PAPER_SUM ? 1 : step === S.BUILD1 ? 1 - seg(t, 0, 1.0) : step === S.TITLE ? seg(t, 3.6, 4.8) : 0;
    const ghost = step === S.FINAL ? 0.22 * seg(t, 0.6, 2.6) : 0;
    const env = step === S.PAPER ? envelopePos(t) : step > S.PAPER ? { k: hopCount - 1, f: 1, local: HOP_T, pos: stopPos(hopCount) } : { k: 0, f: 0, local: 0, pos: stopPos(0) };
    envelope.position.copy(env.pos).add(V(0, 0.05, 0));
    envelope.rotation.set(0, -0.3 + Math.sin(env.f * Math.PI) * 0.4, Math.sin(env.f * Math.PI) * 0.25);
    setAlpha(envelope, step <= S.PAPER_SUM ? (step === S.TITLE ? a1 : 1) : a1);
    const u = step === S.PAPER ? hopU(env.k, env.f) : step > S.PAPER ? 1 : 0;
    paperTrail.geometry.setDrawRange(0, Math.floor(u * PAPER_SEGS) * PAPER_RADIAL * 6);
    setAlpha(paperTrail, Math.max(step === S.TITLE ? 0 : a1, ghost));
    setAlpha(piles, step === S.TITLE ? a1 * 0.8 : a1);
    hopLabels.forEach((h, k) => {
      let full = 0;
      let chip = 0;
      if (step === S.PAPER) {
        if (k < env.k) chip = 1;
        else if (k === env.k) full = seg(env.local, 0.05, 0.3);
      } else if (step === S.PAPER_SUM || step === S.BUILD1) chip = a1;
      showLabel(h.full, full);
      showLabel(h.chip, chip * 0.85);
    });
    if (step === S.PAPER || step === S.PAPER_SUM) {
      hud.mode = "days";
      hud.days = step === S.PAPER ? lerp(STOPS[env.k].day, STOPS[env.k + 1].day, env.f) : STOPS[hopCount].day;
    }

    // build state & focus
    const focus = step === S.BUILD1 || step === S.BUILD2 ? buildFocus(step, t) : null;
    let activeFocus: number | null = null;
    let best = 0.3;
    blocks.forEach((_, i) => {
      const a = activity(step, t, i);
      if (a > best) (best = a), (activeFocus = i);
    });
    hud.focus = focus ?? activeFocus;

    // blocks
    blocks.forEach((b, i) => {
      const def = BLOCKS[i];
      const lb = bt(step, t, i);
      if (lb === -Infinity) {
        b.g.visible = false;
        showLabel(b.label, 0);
        if (b.agentLabel) showLabel(b.agentLabel, 0);
        (b.g.userData.channelLabels as CSS2DObject[] | undefined)?.forEach((l) => showLabel(l, 0));
        return;
      }
      hud.built += lb > 0.6 ? 1 : 0;
      b.g.visible = true;
      const inner = b.g.userData.inner as THREE.Group;
      const p = seg(lb, 0, 0.85);
      const act = activity(step, t, i);
      const lift = act * 0.45;
      inner.position.y = 4.8 * Math.pow(1 - p, 3) + lift;
      inner.rotation.y = (1 - ease(p)) * 1.8;
      const squash = pulse(seg(lb, 0.85, 1.25)) * 0.28;
      inner.scale.set(1 + squash * 0.4, 1 - squash, 1 + squash * 0.4);
      setAlpha(inner, Math.pow(p, 0.5));
      const flash = lb > 0.85 ? 1 - seg(lb, 0.85, 1.8) : 0;
      const isFocus = hud.focus === i;
      b.mat.emissiveIntensity = 0.12 + flash * 0.55 + act * 0.4 + (visited(step, t, i) ? 0.1 : 0) + (focus === i ? 0.12 : 0);
      (b.edges.material as THREE.LineBasicMaterial).opacity = 0.9 * Math.pow(p, 0.5);
      showLabel(b.label, seg(lb, 0.5, 1.0) * (step >= S.RUN1 && !isFocus && act < 0.1 ? 0.6 : 1));
      if (b.prongs) {
        const pm = (b.prongs.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
        pm.emissiveIntensity = 0.2 + act * 1.4;
      }

      // agent
      if (b.agent) {
        const a = seg(lb, 0.8, 1.5);
        const home = V(0, BLOCK_Y + 1.45 + lift, 0);
        const from = V(0, 7, -3);
        const pos = from.clone().lerp(home, easeOut(a));
        pos.y += Math.sin(clock * 2 + i) * 0.06;
        // run: the agent walks to its documents or rule tiles
        const moves = RUN[step]?.moves[i];
        let beamOn = 0;
        let beamTarget: THREE.Vector3 | null = null;
        if (moves) {
          const res = agentWalk(moves, t, home, b, lift);
          pos.copy(res.pos);
          beamOn = res.beam;
          beamTarget = res.target;
        }
        b.agent.position.copy(pos);
        setAlpha(b.agent, a);
        const rings = b.agent.userData.rings as THREE.Mesh[] | undefined;
        if (rings) {
          rings[0].rotation.z = clock * (1.2 + act * 4);
          rings[1].rotation.z = -clock * (0.8 + act * 3);
          const s = 1 + act * 0.25 + Math.sin(clock * 6) * act * 0.05;
          b.agent.scale.setScalar(s);
        } else {
          const m = b.agent.userData.mat as THREE.MeshStandardMaterial;
          m.emissiveIntensity = 0.22 + act * 0.3;
          b.agent.rotation.y = act * Math.sin(clock * 2) * 0.4;
        }
        if (b.agentLabel) showLabel(b.agentLabel, a * (isFocus ? 1 : 0));
        // scan beam from the agent down to its target
        if (beamOn > 0.01 && beamTarget) {
          const top = pos.clone().add(V(0, -0.15, 0));
          const h = top.y - beamTarget.y;
          b.beam.visible = true;
          b.beam.position.set((top.x + beamTarget.x) / 2, (top.y + beamTarget.y) / 2, (top.z + beamTarget.z) / 2);
          b.beam.scale.set(1, Math.max(0.1, h), 1);
          b.beam.rotation.set(0, 0, 0);
          (b.beam.material as THREE.MeshBasicMaterial).opacity = 0.32 * beamOn;
        } else b.beam.visible = false;
      }

      // docs
      b.docs.forEach((d, j) => {
        const a = seg(lb, 1.0 + j * 0.15, 1.55 + j * 0.15);
        const home = b.docHome[j];
        d.position.copy(home);
        if (i !== 0) d.position.y += (1 - easeOut(a)) * 1.2 + lift * 0.6;
        d.scale.setScalar(Math.max(0.001, easeOutBack(a)));
        setAlpha(d, a);
        const glow = docGlow(step, t, i, j);
        const m = d.userData.mat as THREE.MeshStandardMaterial | undefined;
        if (m) m.emissiveIntensity = 0.05 + glow * 0.9 + (focus === i ? 0.15 : 0);
        if (d.userData.kind !== "system") d.rotation.y = Math.sin(clock * 0.8 + j) * 0.08;
        if (d.userData.kind === "system" && i !== 0) d.position.y += glow * 0.1;
      });
      const ch = b.g.userData.channelLabels as CSS2DObject[] | undefined;
      ch?.forEach((l, j) => showLabel(l, seg(lb, 1.2 + j * 0.15, 1.7 + j * 0.15) * (step <= S.BUILD2 || step >= S.RUN1 ? 0.9 : 0)));
      if (b.g.userData.laser) (b.g.userData.laser.material as THREE.MeshBasicMaterial).opacity = 0.18 + 0.12 * Math.sin(clock * 9);

      // rules
      b.rules.forEach((r, j) => {
        const a = seg(lb, 1.2 + j * 0.12, 1.65 + j * 0.12);
        r.mesh.position.copy(r.home);
        r.mesh.position.y += lift * 0.4;
        r.mesh.rotation.x = (1 - easeOut(a)) * Math.PI;
        r.mesh.scale.setScalar(Math.max(0.001, a));
        setAlpha(r.mesh, a);
        const st = ruleState(step, t, i, j);
        r.mat.emissive.setHex(st === 1 ? C.ok : st === 2 ? C.bad : C.rule);
        r.mat.emissiveIntensity = st === 0 ? 0.35 + (focus === i ? 0.3 : 0) : st === 2 ? 1.0 + Math.sin(clock * 8) * 0.4 : 0.9;
      });
    });

    // edges
    const tok = tokenAt(step, t);
    edges.forEach((e) => {
      const local = Math.min(bt(step, t, e.def.a), bt(step, t, e.def.b));
      const f = ease(seg(local, 0.55, 1.25));
      e.tube.geometry.setDrawRange(0, Math.floor(f * e.segs) * 6 * 6);
      e.tube.visible = f > 0;
      e.arrow.visible = f > 0.95;
      let hi = 0;
      const run = RUN[step];
      if (run) for (const tr of run.travels) if (tr.from === e.def.a && tr.to === e.def.b) hi = Math.max(hi, seg(t, tr.s - 0.1, tr.s + 0.1) * (1 - seg(t, tr.e + 0.2, tr.e + 1.2)));
      e.mat.color.setHex(C.edge).lerp(new THREE.Color(C.token), hi);
      e.mat.opacity = (e.def.back ? 0.55 : 0.9) * (step === S.FINAL ? 0.8 : 1);
      if (e.lab) showLabel(e.lab, f > 0.9 ? (step >= S.RUN1 ? 0.6 : 1) : 0);
    });

    // token (Mira) and the paper case (Paul)
    token.visible = tok.visible;
    if (tok.visible) {
      token.position.copy(tok.pos);
      const s = 1 + Math.sin(clock * 4) * 0.06;
      token.scale.setScalar(s);
      (tokenHalo.material as THREE.MeshBasicMaterial).opacity = 0.22 + Math.sin(clock * 4) * 0.06;
      tokenLight.position.copy(tok.pos).add(V(0, 0.6, 0));
      tokenLight.intensity = 2.2;
      showLabel(tokenLabel, step === S.FINAL ? 0 : 1);
    } else {
      tokenLight.intensity = 0;
      showLabel(tokenLabel, 0);
    }
    if (step === S.RUN1 && t < 3.0) {
      const f = ease(seg(t, 0.5, 2.6));
      const pos = scannerPath.getPointAt(f);
      paulG.position.copy(pos);
      const paper = f < SCAN_U;
      paul.visible = paper;
      paulDot.visible = !paper;
      paul.rotation.y = -Math.PI / 2;
      const vis = seg(t, 0.4, 0.7) * (1 - seg(t, 2.5, 2.9));
      setAlpha(paulG, vis);
      paul.visible = paper && vis > 0.01;
      paulDot.visible = !paper && vis > 0.01;
      paulG.scale.setScalar(1 - seg(f, 0.85, 1) * 0.8);
      showLabel(paulLabel, vis * (1 - seg(f, 0.8, 0.95)));
    } else {
      paulG.visible = false;
      showLabel(paulLabel, 0);
    }

    // letters flying to the applicant
    flyLetter(letterReq, step === S.RUN1 ? seg(t, 10.0, 10.9) : -1, blocks[3].g.position.clone().add(blocks[3].docHome[0] ?? V()), V(-3.8, 0.5, zA + 2.6), step === S.RUN1 ? 1 - seg(t, 11.0, 11.6) : 0);
    const decF = step === S.RUN2 ? seg(t, 13.4, 14.3) : step === S.FINAL ? 1 : -1;
    flyLetter(letterDec, decF, blocks[8].g.position.clone().add(blocks[8].docHome[0] ?? V()), V(14.2, 0.2, zA), 1);

    // ambient inflow: other cases keep arriving, online and by post
    const inflowOn = step >= S.RUN1 ? (step === S.RUN1 ? seg(t, 2.0, 3.5) : 1) : 0;
    inflow.forEach((p, k) => {
      if (inflowOn <= 0) return void (p.g.visible = false);
      const phase = (clock / 7 + k / INFLOW_N) % 1;
      const viaScanner = k % 2 === 1;
      const pos = (viaScanner ? scannerPath : portalPath).getPointAt(phase);
      p.g.position.copy(pos);
      const paper = viaScanner && phase < SCAN_U;
      const a = inflowOn * seg(phase, 0, 0.08) * (1 - seg(phase, 0.9, 1)) * 0.75;
      setAlpha(p.g, a);
      p.env.visible = paper && a > 0.01;
      p.dot.visible = !paper && a > 0.01;
      p.env.rotation.y = -Math.PI / 2;
    });

    // particles from the agent's work
    workParticles(step, t);
    for (let k = pIdx; k < PARTICLES; k++) particles[k].visible = false;

    // badges
    badges.forEach(({ def, lab }) => {
      const on = passed(step, t, def.from) && !(def.to && passed(step, t, def.to));
      const fadeIn = step === def.from[0] ? seg(t, def.from[1], def.from[1] + 0.3) : 1;
      showLabel(lab, on ? fadeIn * (step === S.FINAL ? 0.85 : 1) : 0);
    });

    // clock
    const run = RUN[step];
    if (run) {
      hud.mode = "clock";
      hud.seconds = interp(run.clock, t);
      hud.days = interp(run.days, t);
      hud.waiting = step === S.RUN1 && t > 10.8 && t < 11.9;
    } else if (step === S.FINAL) {
      hud.mode = "clock";
      hud.seconds = 700;
      hud.days = 1;
    } else if (step === S.BUILD1 || step === S.BUILD2) hud.mode = "build";

    // camera
    let cam = camTarget(step, t);
    const BLEND = 1.9;
    if (step > 0 && t < BLEND) {
      const prev = camTarget(step - 1, STEPS[step - 1].dur);
      const f = ease(t / BLEND);
      cam = { pos: prev.pos.lerp(cam.pos, f), look: prev.look.lerp(cam.look, f) };
    }
    // narrower screens: pull back so the lanes still fit
    const k = Math.max(1, 1.6 / camera.aspect);
    camera.position.copy(cam.look).add(cam.pos.sub(cam.look).multiplyScalar(k));
    camera.lookAt(cam.look);

    composer.render();
    labelRenderer.render(scene, camera);
    return hud;
  }

  function targetPos(b: BlockObj, tg: AgentMove["to"], lift: number) {
    if ("doc" in tg) return b.docHome[tg.doc].clone().add(V(0, 0.95 + lift * 0.6, 0.2));
    return b.rules[tg.rule].home.clone().add(V(0, 0.75 + lift * 0.4, 0));
  }
  function targetSurface(b: BlockObj, tg: AgentMove["to"], lift: number) {
    if ("doc" in tg) return b.docHome[tg.doc].clone().add(V(0, 0.32 + lift * 0.6, 0));
    return b.rules[tg.rule].home.clone().add(V(0, 0.05 + lift * 0.4, 0));
  }

  /** The agent flies to each target, holds there with its scan beam on, and goes home when there is a gap. */
  function agentWalk(moves: AgentMove[], t: number, home: THREE.Vector3, b: BlockObj, lift: number) {
    const T = 0.3;
    const keys: [number, THREE.Vector3][] = [[moves[0].at - T, home]];
    let last = home;
    let leave = -Infinity;
    for (const m of moves) {
      const target = targetPos(b, m.to, lift);
      if (leave > -Infinity) {
        if (m.at - T - leave > 1.0) keys.push([leave + T, home], [m.at - T, home]);
        else keys.push([m.at - T, last]);
      }
      keys.push([m.at, target], [m.at + m.hold, target]);
      last = target;
      leave = m.at + m.hold;
      if (t >= m.at && t < leave) {
        return { pos: target, beam: seg(t, m.at, m.at + 0.1) * (1 - seg(t, leave - 0.1, leave)), target: targetSurface(b, m.to, lift) };
      }
    }
    keys.push([leave + T, home]);
    if (t <= keys[0][0]) return { pos: home, beam: 0, target: null };
    for (let k = 1; k < keys.length; k++) {
      if (t <= keys[k][0]) {
        const f = ease(seg(t, keys[k - 1][0], keys[k][0]));
        return { pos: keys[k - 1][1].clone().lerp(keys[k][1], f), beam: 0, target: null };
      }
    }
    return { pos: home, beam: 0, target: null };
  }

  function docGlow(step: number, t: number, i: number, j: number) {
    const moves = RUN[step]?.moves[i];
    let g = 0;
    if (moves) for (const m of moves) if ("doc" in m.to && m.to.doc === j) g = Math.max(g, seg(t, m.at, m.at + 0.15) * (1 - seg(t, m.at + m.hold, m.at + m.hold + 0.4)));
    // the payment system and the decision letter light up in step RUN2
    if (step === S.RUN2 && i === 7) g = Math.max(g, pulse(seg(t, 10.9, 12.0)));
    return g;
  }

  function workParticles(step: number, t: number) {
    const run = RUN[step];
    if (!run) return;
    for (const [is, moves] of Object.entries(run.moves)) {
      const i = Number(is);
      const b = blocks[i];
      const lift = activity(step, t, i) * 0.45;
      const blockTopPos = b.g.position.clone().add(V(0, BLOCK_Y + lift + 0.1, 0));
      for (const m of moves) {
        if (!("doc" in m.to)) continue;
        const docP = b.g.position.clone().add(b.docHome[m.to.doc]).add(V(0, 0.4 + lift * 0.6, 0));
        if (i === 1) stream(docP, blockTopPos, t, m.at + 0.05, 0.55, 8, C.agent); // reading: doc → block
        else stream(blockTopPos, docP, t, m.at + 0.05, 0.55, 7, 0xffd9a0); // writing: block → doc
      }
    }
    if (step === S.RUN2) {
      // the payout: block → payment system
      const b = blocks[7];
      const from = b.g.position.clone().add(V(0, BLOCK_Y + 0.4, 0));
      const to = b.g.position.clone().add(b.docHome[0]).add(V(0, 0.3, 0));
      stream(from, to, t, 10.9, 0.6, 10, 0x4fd0ff, 0.08);
      // rules agent: tiny sparks off each tile as it turns green
      for (const ev of RULE_EVENTS) {
        if (ev.step !== step) continue;
        const tile = blocks[ev.block].g.position.clone().add(blocks[ev.block].rules[ev.rule].home);
        stream(tile, tile.clone().add(V(0, 0.9, 0)), t, ev.at, 0.45, 4, ev.state === 1 ? C.ok : C.bad, 0.05);
      }
    }
    if (step === S.RUN1) {
      for (const ev of RULE_EVENTS) {
        if (ev.step !== step) continue;
        const tile = blocks[ev.block].g.position.clone().add(blocks[ev.block].rules[ev.rule].home);
        stream(tile, tile.clone().add(V(0, 0.9, 0)), t, ev.at, 0.45, 4, ev.state === 1 ? C.ok : C.bad, 0.05);
      }
      // the paper letter gets read at the scanner
      stream(SCANNER.clone().setY(0.4), V(-9, BLOCK_Y + 0.3, zR), t, 1.5, 0.7, 6, 0xffc58a, 0.06);
    }
  }

  function flyLetter(g: THREE.Group, f: number, from: THREE.Vector3, to: THREE.Vector3, alpha: number) {
    if (f < 0 || alpha <= 0.01) return void (g.visible = false);
    const e = ease(f);
    g.position.copy(from).lerp(to, e);
    g.position.y += Math.sin(f * Math.PI) * 1.6 + 0.3;
    g.rotation.set(-e * 0.6, e * 0.8, 0);
    setAlpha(g, alpha * seg(f, 0, 0.1));
    const m = g.userData.mat as THREE.MeshStandardMaterial;
    m.emissiveIntensity = 0.6;
  }

  function setLang(l: Lang) {
    lang = l;
    for (const x of labels) x.inner.textContent = x.text[lang];
    lanes.forEach((ln) => (ln.sub.textContent = ln.def.sub[lang]));
  }
  setLang(lang);

  return {
    update,
    setLang,
    dispose() {
      ro.disconnect();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      composer.dispose();
      host.removeChild(renderer.domElement);
      host.removeChild(labelRenderer.domElement);
    },
  };
}
