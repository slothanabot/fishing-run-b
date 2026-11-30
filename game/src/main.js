// FISHING RUN — a small first-person voxel fishing game.
// One pier, one wide sea, a sea full of fish, ten catches and five minutes.
// Everything is generated in code: sky, sea, pier, clouds, fish and sounds.
// The vendored three.js build beside this file is the only library.
import * as THREE from '../vendor/three.min.js';

const GOAL = 10;
const RUN_TIME = 300;
const PI = Math.PI;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
const Y_AXIS = new THREE.Vector3(0, 1, 0);

// ---------------------------------------------------------------------------
// The catch table: common fish are forgiving, rare fish bite fast, and one
// golden koi is the legendary catch of the run.
// ---------------------------------------------------------------------------
const FISH = {
  common: {
    label: 'COMMON', size: 0.9, speed: 1.1,
    biteMin: 2.0, biteMax: 4.4, window: 2.4, reelTime: 1.0,
    names: ['Silver Minnow', 'Copper Perch', 'Blue Darter', 'Sunny Sardine'],
  },
  rare: {
    label: 'RARE', size: 1.4, speed: 1.6,
    biteMin: 1.3, biteMax: 3.0, window: 1.25, reelTime: 1.5,
    names: ['Ember Grouper', 'Moon Ray', 'Storm Bass', 'Coral Snapper'],
  },
  legendary: {
    label: 'LEGENDARY', size: 2.1, speed: 2.1,
    biteMin: 2.8, biteMax: 5.0, window: 0.95, reelTime: 1.9,
    names: ['Golden Tide Koi'],
  },
};

const state = {
  mode: 'title',       // title | play | won | lost
  shot: null,          // set when a screenshot staging pass is running
  phase: 'idle',       // idle | casting | waiting | bite | reeling | caught | escaped
  fish: 0,
  time: RUN_TIME,
  last: '—',
  lastType: 'common',
  best: '—',
  phaseTime: 0,
  castT: 0,
  castFrom: new THREE.Vector3(),
  castTo: new THREE.Vector3(),
  bobberAt: new THREE.Vector3(),
  biteType: 'common',
  biteName: '',
  biteTime: 0,
  reel: 0,
  holding: false,
  winDelay: 0,
  goldenCaught: false,
  message: '',
  muted: false,
  reelTick: 0,
};

// ---------------------------------------------------------------------------
// Sound: small synthesized cues, no audio files.
// ---------------------------------------------------------------------------
const audio = {
  ctx: null,
  master: null,
  init() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.3;
      this.master.connect(this.ctx.destination);
    } catch {
      this.ctx = null;
    }
  },
  tone(freq, dur, type = 'sine', gain = 0.2, slide = 0, delay = 0) {
    if (!this.ctx || state.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  },
  noise(dur, gain = 0.2, cutoff = 1300, delay = 0) {
    if (!this.ctx || state.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const frames = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, frames, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < frames; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(filter).connect(g).connect(this.master);
    src.start(t0);
  },
  cast() { this.noise(0.26, 0.16, 2400); },
  splash() { this.noise(0.2, 0.28, 900); this.tone(150, 0.12, 'sine', 0.1, 70); },
  bite() {
    this.splash();
    this.tone(760, 0.11, 'triangle', 0.2);
    this.tone(1120, 0.16, 'triangle', 0.18, 0, 0.1);
  },
  tick() { this.tone(240, 0.035, 'square', 0.05); },
  caught() {
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.18, 'triangle', 0.2, 0, i * 0.085));
    this.splash();
  },
  escaped() { this.tone(330, 0.25, 'sine', 0.14, 130); },
  win() {
    [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, 0.3, 'triangle', 0.2, 0, i * 0.13));
    this.splash();
  },
  lose() {
    [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.36, 'sine', 0.18, 0, i * 0.2));
  },
};

// ---------------------------------------------------------------------------
// Renderer, scene, camera, light.
// ---------------------------------------------------------------------------
const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x9fd6df, 58, 190);
const camera = new THREE.PerspectiveCamera(64, 1, 0.06, 520);
camera.rotation.order = 'YXZ';
camera.position.set(0, 3.1, 7.6);
scene.add(camera);

let yaw = 0;
let pitch = -0.16;

const hemi = new THREE.HemisphereLight(0xc9efff, 0x1c5560, 1.0);
scene.add(hemi);
const sunLight = new THREE.DirectionalLight(0xfff1cf, 1.7);
sunLight.position.set(46, 58, -38);
scene.add(sunLight);
const fill = new THREE.DirectionalLight(0x7fd9e6, 0.35);
fill.position.set(-30, 20, 30);
scene.add(fill);

// ---------------------------------------------------------------------------
// Sky dome, sun, clouds.
// ---------------------------------------------------------------------------
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(300, 24, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        vec3 top = vec3(0.16, 0.56, 0.76);
        vec3 mid = vec3(0.57, 0.84, 0.88);
        vec3 low = vec3(0.96, 0.86, 0.72);
        float h = vDir.y;
        vec3 col = mix(low, mid, smoothstep(-0.08, 0.16, h));
        col = mix(col, top, smoothstep(0.10, 0.72, h));
        vec3 sunDir = normalize(vec3(0.44, 0.44, -0.78));
        col += vec3(1.0, 0.82, 0.5) * pow(max(dot(vDir, sunDir), 0.0), 46.0) * 0.55;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  }),
);
sky.frustumCulled = false;
scene.add(sky);

const sunDisc = new THREE.Mesh(
  new THREE.CircleGeometry(10, 24),
  new THREE.MeshBasicMaterial({ color: 0xfff2c9, fog: false }),
);
sunDisc.position.set(120, 120, -210);
sunDisc.lookAt(0, 0, 0);
scene.add(sunDisc);

const cloudMat = new THREE.MeshStandardMaterial({ color: 0xf7fbff, roughness: 1, flatShading: true });
const cloudShadeMat = new THREE.MeshStandardMaterial({ color: 0xbfd9e4, roughness: 1, flatShading: true });
const clouds = [];
for (let c = 0; c < 10; c += 1) {
  const cloud = new THREE.Group();
  const blocks = 4 + Math.floor(Math.random() * 5);
  for (let i = 0; i < blocks; i += 1) {
    const w = rand(3, 8);
    const h = rand(1.4, 2.8);
    const d = rand(2.5, 6);
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), i % 3 === 0 ? cloudShadeMat : cloudMat);
    box.position.set(rand(-8, 8), rand(-0.5, 0.8), rand(-4, 4));
    cloud.add(box);
  }
  cloud.position.set(rand(-115, 115), rand(30, 48), rand(-120, -25));
  cloud.userData.speed = rand(0.3, 0.8);
  clouds.push(cloud);
  scene.add(cloud);
}

// Distant blocky islands give the horizon some shape.
function buildIsland(x, z, scale) {
  const g = new THREE.Group();
  const rock = new THREE.MeshStandardMaterial({ color: 0x53706d, roughness: 1, flatShading: true });
  const grass = new THREE.MeshStandardMaterial({ color: 0x5f9362, roughness: 1, flatShading: true });
  for (let i = 0; i < 7; i += 1) {
    const w = scale * rand(2.4, 5.4);
    const h = scale * rand(1.2, 3.2);
    const d = scale * rand(2.4, 5.2);
    const block = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), rock);
    block.position.set(rand(-scale * 3, scale * 3), h * 0.5 - scale, rand(-scale * 2, scale * 2));
    g.add(block);
    if (i < 4) {
      const top = new THREE.Mesh(new THREE.BoxGeometry(w * 0.86, 0.35, d * 0.86), grass);
      top.position.copy(block.position);
      top.position.y = block.position.y + h * 0.5 + 0.16;
      g.add(top);
    }
  }
  g.position.set(x, 0, z);
  scene.add(g);
}
buildIsland(-74, -96, 2.4);
buildIsland(82, -112, 3.1);
buildIsland(-18, -138, 2.0);

// ---------------------------------------------------------------------------
// The sea: one big low-poly plane with animated shader waves, translucent so
// the fish under it read clearly from the pier.
// ---------------------------------------------------------------------------
const seaUniforms = {
  uTime: { value: 0 },
  uCam: { value: new THREE.Vector3() },
  uFogColor: { value: new THREE.Color(0x9fd6df) },
};
const sea = new THREE.Mesh(
  new THREE.PlaneGeometry(440, 440, 88, 88),
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: seaUniforms,
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorld;
      void main() {
        vec3 p = position;
        float w = sin(p.x * 0.13 + uTime * 0.85) * 0.15
                + sin(p.y * 0.19 - uTime * 1.15) * 0.10
                + sin((p.x + p.y) * 0.07 + uTime * 0.45) * 0.08;
        p.z += w;
        vec4 world = modelMatrix * vec4(p, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uCam;
      uniform vec3 uFogColor;
      varying vec3 vWorld;
      void main() {
        vec3 deep = vec3(0.015, 0.16, 0.32);
        vec3 shallow = vec3(0.07, 0.43, 0.64);
        float ripple = sin(vWorld.x * 0.55 + uTime * 0.6) * sin(vWorld.z * 0.43 - uTime * 0.4);
        vec3 col = mix(deep, shallow, 0.42 + 0.20 * ripple);
        float sparkle = smoothstep(0.90, 1.0, sin(vWorld.x * 1.9 + uTime * 1.7) * sin(vWorld.z * 2.1 - uTime * 1.3));
        col += vec3(1.0, 0.96, 0.82) * sparkle * 0.17;
        float dist = length(vWorld.xz - uCam.xz);
        col = mix(col, uFogColor, smoothstep(62.0, 175.0, dist));
        gl_FragColor = vec4(col, 0.5);
      }
    `,
  }),
);
sea.rotation.x = -PI / 2;
sea.renderOrder = 4;
scene.add(sea);

// Sea floor, rocks and kelp, seen through the water.
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(440, 440),
  new THREE.MeshStandardMaterial({ color: 0x5d604c, roughness: 1 }),
);
floor.rotation.x = -PI / 2;
floor.position.y = -7.4;
scene.add(floor);

const rockMat = new THREE.MeshStandardMaterial({ color: 0x4f6663, roughness: 1, flatShading: true });
const kelpMat = new THREE.MeshStandardMaterial({ color: 0x2f7c58, roughness: 1, flatShading: true });
for (let i = 0; i < 14; i += 1) {
  const x = rand(-46, 46);
  const z = rand(-55, 13);
  if (Math.abs(x) < 3.2 && z > -6) continue;
  const rock = new THREE.Mesh(new THREE.BoxGeometry(rand(0.7, 2.2), rand(0.5, 1.4), rand(0.7, 2.2)), rockMat);
  rock.position.set(x, -7 + rock.geometry.parameters.height * 0.5, z);
  scene.add(rock);
}
for (let i = 0; i < 18; i += 1) {
  const kelp = new THREE.Group();
  const stems = 2 + Math.floor(Math.random() * 3);
  for (let j = 0; j < stems; j += 1) {
    const h = rand(1.2, 3.4);
    const stem = new THREE.Mesh(new THREE.BoxGeometry(0.18, h, 0.18), kelpMat);
    stem.position.set(rand(-0.5, 0.5), h * 0.5, rand(-0.5, 0.5));
    kelp.add(stem);
  }
  kelp.position.set(rand(-42, 42), -7.2, rand(-62, 8));
  scene.add(kelp);
}

// ---------------------------------------------------------------------------
// The pier: planks, posts, rope rails and two lanterns at the end.
// ---------------------------------------------------------------------------
const pier = new THREE.Group();
scene.add(pier);
const woodMats = [0x9b6a42, 0xa9794d, 0x8a5a37, 0xb08355].map(
  (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95, flatShading: true }),
);
const darkWood = new THREE.MeshStandardMaterial({ color: 0x5f3f29, roughness: 1, flatShading: true });
const ropeMat = new THREE.MeshStandardMaterial({ color: 0xd6bd8c, roughness: 1 });

for (let z = -2; z <= 18; z += 0.94) {
  const plank = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.26, 0.82), woodMats[Math.floor(Math.abs(Math.sin(z * 2.7)) * 4) % 4]);
  plank.position.set(0, 1.42, z);
  pier.add(plank);
}

function barBetween(a, b, radius, material) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 7), material);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(Y_AXIS, dir.clone().normalize());
  return mesh;
}

for (let z = -1.8; z <= 17; z += 2.6) {
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.17, 1.15, 0.17), darkWood);
    post.position.set(side * 2.27, 2.0, z);
    pier.add(post);
    const support = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.1, 0.32), darkWood);
    support.position.set(side * 2.3, 0.1, z);
    pier.add(support);
    const rope = barBetween(
      new THREE.Vector3(side * 2.27, 2.46, z),
      new THREE.Vector3(side * 2.27, 2.46, Math.min(z + 2.6, 17.4)),
      0.026,
      ropeMat,
    );
    pier.add(rope);
  }
}

for (const side of [-1, 1]) {
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.0, 0.2), darkWood);
  post.position.set(side * 2.27, 2.4, -1.8);
  pier.add(post);
  const lamp = new THREE.Mesh(
    new THREE.BoxGeometry(0.34, 0.42, 0.34),
    new THREE.MeshStandardMaterial({ color: 0xffd88a, emissive: 0xffa62e, emissiveIntensity: 2.4, roughness: 0.4 }),
  );
  lamp.position.set(side * 2.27, 3.55, -1.8);
  pier.add(lamp);
}
const lampLight = new THREE.PointLight(0xffb24d, 12, 13, 2);
lampLight.position.set(0, 3.3, -1.8);
pier.add(lampLight);

// Fishing clutter on the boards.
const crate = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.75, 0.9), woodMats[1]);
crate.position.set(1.55, 1.93, 12.0);
pier.add(crate);
const bucket = new THREE.Mesh(
  new THREE.CylinderGeometry(0.28, 0.22, 0.42, 9),
  new THREE.MeshStandardMaterial({ color: 0x8c9ba0, roughness: 0.7 }),
);
bucket.position.set(-1.5, 1.76, 11.6);
pier.add(bucket);
const cooler = new THREE.Mesh(
  new THREE.BoxGeometry(0.95, 0.55, 0.6),
  new THREE.MeshStandardMaterial({ color: 0x2d8f9b, roughness: 0.7 }),
);
cooler.position.set(-1.45, 1.82, 13.1);
pier.add(cooler);

// Sandy shore and two palms behind the pier.
const sandMat = new THREE.MeshStandardMaterial({ color: 0xd8c28d, roughness: 1, flatShading: true });
const shore = new THREE.Mesh(new THREE.BoxGeometry(22, 1.2, 8), sandMat);
shore.position.set(0, 0.2, 23.0);
scene.add(shore);
const trunkMat = new THREE.MeshStandardMaterial({ color: 0x8a5d3b, roughness: 1 });
const leafMat = new THREE.MeshStandardMaterial({ color: 0x3d8f58, roughness: 1, flatShading: true });
for (const [px, pz] of [[-4.6, 21.2], [4.2, 22.8]]) {
  for (let i = 0; i < 6; i += 1) {
    const seg = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.7, 0.42), trunkMat);
    seg.position.set(px + i * 0.09, 1.0 + i * 0.68, pz);
    scene.add(seg);
  }
  for (let i = 0; i < 6; i += 1) {
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.16, 0.45), leafMat);
    leaf.position.set(px + 0.45, 5.2, pz);
    leaf.rotation.y = (i / 6) * PI * 2;
    leaf.translateX(0.8);
    scene.add(leaf);
  }
}

// Foam blocks bobbing around the pilings.
const foamMat = new THREE.MeshStandardMaterial({ color: 0xeafcff, roughness: 0.6, transparent: true, opacity: 0.8 });
const foams = [];
for (let i = 0; i < 16; i += 1) {
  const f = new THREE.Mesh(new THREE.BoxGeometry(rand(0.25, 0.7), 0.06, rand(0.25, 0.65)), foamMat);
  f.position.set(rand(-3.1, 3.1), 0.06, rand(-2.5, 17.5));
  f.userData.phase = rand(0, PI * 2);
  f.userData.speed = rand(0.7, 1.4);
  foams.push(f);
  scene.add(f);
}

// A few gulls overhead.
const gullMat = new THREE.MeshBasicMaterial({ color: 0xf5f2e8, side: THREE.DoubleSide, fog: false });
const gulls = [];
for (let i = 0; i < 7; i += 1) {
  const gull = new THREE.Group();
  const wing = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.7, 3), gullMat);
  wing.rotation.z = PI / 2;
  gull.add(wing);
  const wing2 = wing.clone();
  wing2.rotation.z = -PI / 2;
  gull.add(wing2);
  gull.position.set(rand(-60, 60), rand(14, 24), rand(-80, -20));
  gull.userData.origin = gull.position.clone();
  gull.userData.phase = rand(0, PI * 2);
  gulls.push(gull);
  scene.add(gull);
}

// ---------------------------------------------------------------------------
// Fish: a big instanced school under the surface, plus one golden koi.
// ---------------------------------------------------------------------------
const FISH_COUNT = 180;
const fishBodyGeo = new THREE.BoxGeometry(1.05, 0.32, 0.24);
const fishTailGeo = new THREE.BoxGeometry(0.44, 0.3, 0.06);
const fishFinGeo = new THREE.BoxGeometry(0.34, 0.28, 0.06);
const fishEyeGeo = new THREE.BoxGeometry(0.1, 0.1, 0.05);
const fishMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
const fishBodies = new THREE.InstancedMesh(fishBodyGeo, fishMat, FISH_COUNT);
const fishTails = new THREE.InstancedMesh(fishTailGeo, fishMat, FISH_COUNT);
const fishFins = new THREE.InstancedMesh(fishFinGeo, fishMat, FISH_COUNT);
const fishEyes = new THREE.InstancedMesh(fishEyeGeo, new THREE.MeshBasicMaterial({ color: 0x14313a }), FISH_COUNT);
for (const mesh of [fishBodies, fishTails, fishFins, fishEyes]) {
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  scene.add(mesh);
}

const FISH_COLORS = [0xff9f2e, 0xff5c3d, 0xffd447, 0xff7d9c, 0x62e0c8, 0xffe9a8, 0xffb347, 0x9be06f, 0x6fb7ff];
const fishes = [];
const heroSchool = [];
for (let i = 0; i < FISH_COUNT; i += 1) {
  const near = i < 110;
  const x = near ? rand(-20, 20) : rand(-48, 48);
  const z = near ? rand(-34, 8) : rand(-58, 14);
  const baseY = near ? rand(-3.8, -0.65) : rand(-6.0, -1.1);
  const f = {
    x, z, baseY,
    angle: rand(0, PI * 2),
    speed: rand(0.45, 1.55),
    size: rand(0.95, 2.05),
    phase: rand(0, PI * 2),
    color: new THREE.Color(FISH_COLORS[i % FISH_COLORS.length]),
  };
  fishes.push(f);
  if (near && i < 42) heroSchool.push(f);
  fishBodies.setColorAt(i, f.color);
  fishTails.setColorAt(i, f.color);
  fishFins.setColorAt(i, f.color);
}
for (const mesh of [fishBodies, fishTails, fishFins]) mesh.instanceColor.needsUpdate = true;

// The legendary golden koi: bigger, glowing, circling just off the pier.
const golden = new THREE.Group();
const goldenMat = new THREE.MeshStandardMaterial({
  color: 0xffc93c, emissive: 0xff9d00, emissiveIntensity: 0.38, roughness: 0.3, metalness: 0.45, flatShading: true,
});
const goldenBody = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.78, 0.5), goldenMat);
golden.add(goldenBody);
const goldenTail = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.7, 0.12), goldenMat);
goldenTail.position.x = -1.45;
golden.add(goldenTail);
const goldenFin = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.45, 0.08), goldenMat);
goldenFin.position.set(0.1, 0.42, 0);
golden.add(goldenFin);
const goldenEye = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.06), new THREE.MeshBasicMaterial({ color: 0x17313a }));
goldenEye.position.set(0.72, 0.1, 0.2);
golden.add(goldenEye);
const sparkles = [];
for (let i = 0; i < 7; i += 1) {
  const s = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 0.1, 0.1),
    new THREE.MeshBasicMaterial({ color: 0xffe9a3, transparent: true, opacity: 0.9 }),
  );
  sparkles.push(s);
  golden.add(s);
}
golden.position.set(1.6, -1.3, -6.5);
scene.add(golden);
let goldenAngle = 4.3;

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, 'rgba(255, 230, 150, .95)');
  grad.addColorStop(0.4, 'rgba(255, 190, 60, .35)');
  grad.addColorStop(1, 'rgba(255, 180, 40, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
const goldGlow = new THREE.Sprite(new THREE.SpriteMaterial({
  map: makeGlowTexture(), transparent: true, opacity: 0.2, depthWrite: false,
}));
goldGlow.scale.set(1.15, 1.15, 1);
goldGlow.position.copy(golden.position);
scene.add(goldGlow);

// ---------------------------------------------------------------------------
// Rod, line, bobber, bite marker, splash and rings.
// ---------------------------------------------------------------------------
const rod = new THREE.Group();
camera.add(rod);
rod.position.set(0.58, -0.48, -0.95);
rod.rotation.set(0.1, -0.05, -0.07);
rod.scale.setScalar(0.9);
const rodBaseX = rod.rotation.x;
const handleMat = new THREE.MeshStandardMaterial({ color: 0x2f1b10, roughness: 0.9 });
const shaftMat = new THREE.MeshStandardMaterial({ color: 0x513121, roughness: 0.6 });
const wrapMat = new THREE.MeshStandardMaterial({ color: 0xffd166, roughness: 0.45 });
const reelMat = new THREE.MeshStandardMaterial({ color: 0xa9d9df, roughness: 0.35, metalness: 0.5 });
const rodTipLocal = new THREE.Vector3(0.11, 0.46, -2.15);
rod.add(barBetween(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.03, 0.1, -0.6), 0.055, handleMat));
rod.add(barBetween(new THREE.Vector3(0.03, 0.1, -0.6), rodTipLocal.clone(), 0.024, shaftMat));
rod.add(barBetween(new THREE.Vector3(0.065, 0.23, -1.15), new THREE.Vector3(0.075, 0.27, -1.27), 0.034, wrapMat));
rod.add(barBetween(new THREE.Vector3(0.095, 0.37, -1.72), new THREE.Vector3(0.103, 0.4, -1.83), 0.031, wrapMat));
const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.11, 10), reelMat);
reel.rotation.z = PI / 2;
reel.position.set(-0.1, -0.05, -0.5);
rod.add(reel);

const LINE_POINTS = 24;
const lineGeo = new THREE.BufferGeometry();
lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(LINE_POINTS * 3), 3));
const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xf8f3e3, transparent: true, opacity: 0.82 }));
line.frustumCulled = false;
line.visible = false;
scene.add(line);

const bobber = new THREE.Group();
const bobberTop = new THREE.Mesh(
  new THREE.SphereGeometry(0.16, 10, 8),
  new THREE.MeshStandardMaterial({ color: 0xff4d3d, roughness: 0.4 }),
);
bobberTop.position.y = 0.05;
const bobberBottom = new THREE.Mesh(
  new THREE.SphereGeometry(0.16, 10, 8),
  new THREE.MeshStandardMaterial({ color: 0xf7f1e0, roughness: 0.5 }),
);
bobberBottom.position.y = -0.09;
const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.3, 5), new THREE.MeshStandardMaterial({ color: 0x17313a }));
antenna.position.y = 0.27;
bobber.add(bobberTop, bobberBottom, antenna);
bobber.scale.setScalar(1.3);
bobber.visible = false;
scene.add(bobber);

function makeBangTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.translate(64, 64);
  ctx.font = '900 104px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 12;
  ctx.strokeStyle = '#062b36';
  ctx.strokeText('!', 0, 4);
  ctx.fillStyle = '#ffd166';
  ctx.fillText('!', 0, 4);
  return new THREE.CanvasTexture(c);
}
const bang = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeBangTexture(), transparent: true, depthTest: false, depthWrite: false }));
bang.scale.set(0.95, 0.95, 1);
bang.renderOrder = 20;
bang.visible = false;
scene.add(bang);

const rings = [];
const ringGeo = new THREE.RingGeometry(0.42, 0.54, 32);
for (let i = 0; i < 6; i += 1) {
  const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
    color: 0xe9fcff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false,
  }));
  ring.rotation.x = -PI / 2;
  ring.visible = false;
  ring.userData.life = 0;
  ring.userData.maxLife = 1;
  rings.push(ring);
  scene.add(ring);
}
function spawnRing(pos, slow = false) {
  const ring = rings.find((r) => r.userData.life <= 0) || rings[0];
  ring.position.set(pos.x, 0.09, pos.z);
  ring.scale.setScalar(0.7);
  ring.material.opacity = 0.92;
  ring.visible = true;
  ring.userData.life = slow ? 5.0 : 1.15;
  ring.userData.maxLife = ring.userData.life;
  ring.userData.slow = slow;
}

const SPLASH_MAX = 90;
const splashGeo = new THREE.BufferGeometry();
const splashPos = new Float32Array(SPLASH_MAX * 3);
splashPos.fill(-1000);
splashGeo.setAttribute('position', new THREE.BufferAttribute(splashPos, 3));
const splashPoints = new THREE.Points(
  splashGeo,
  new THREE.PointsMaterial({ color: 0xe8fdff, size: 0.15, transparent: true, opacity: 0.95, depthWrite: false }),
);
splashPoints.frustumCulled = false;
scene.add(splashPoints);
const splashParticles = Array.from({ length: SPLASH_MAX }, () => ({ life: 0, vx: 0, vy: 0, vz: 0 }));
let splashCursor = 0;
function spawnSplash(pos, power = 1) {
  const n = Math.floor(20 * power);
  for (let i = 0; i < n; i += 1) {
    const idx = splashCursor % SPLASH_MAX;
    splashCursor += 1;
    const p = splashParticles[idx];
    p.life = rand(0.35, 0.8);
    p.vx = rand(-1.4, 1.4) * power;
    p.vy = rand(1.6, 4.2) * power;
    p.vz = rand(-1.4, 1.4) * power;
    splashPos[idx * 3] = pos.x + rand(-0.15, 0.15);
    splashPos[idx * 3 + 1] = 0.15;
    splashPos[idx * 3 + 2] = pos.z + rand(-0.15, 0.15);
  }
}

function rodTipWorld(out = new THREE.Vector3()) {
  camera.updateMatrixWorld(true);
  return out.copy(rodTipLocal).applyMatrix4(rod.matrixWorld);
}

// ---------------------------------------------------------------------------
// HUD.
// ---------------------------------------------------------------------------
const el = {
  title: document.getElementById('titleScreen'),
  end: document.getElementById('endScreen'),
  fish: document.getElementById('fishCount'),
  time: document.getElementById('timeLeft'),
  last: document.getElementById('lastFish'),
  catchToast: document.getElementById('catchToast'),
  catchRank: document.getElementById('catchRank'),
  catchName: document.getElementById('catchName'),
  banner: document.getElementById('biteBanner'),
  prompt: document.getElementById('prompt'),
  reelWrap: document.getElementById('reelWrap'),
  reelFill: document.getElementById('reelFill'),
  crosshair: document.getElementById('crosshair'),
  mute: document.getElementById('mute'),
  lookHint: document.getElementById('lookHint'),
  endTitle: document.getElementById('endTitle'),
  endKicker: document.getElementById('endKicker'),
  endSub: document.getElementById('endSub'),
  endFish: document.getElementById('endFish'),
  endTime: document.getElementById('endTime'),
  endBest: document.getElementById('endBest'),
  again: document.getElementById('againBtn'),
  start: document.getElementById('startBtn'),
};

function fmtTime(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function setLast(name, type) {
  el.last.textContent = name || '—';
  el.last.classList.toggle('golden', type === 'legendary');
}

// A short, readable card in the middle of the view for the moment a fish is
// landed, so a catch is not just a counter tick in the corner.
let catchToastTimer = 0;
function showCatchToast(type, name) {
  el.catchRank.textContent = type === 'legendary' ? 'LEGENDARY CATCH' : `${FISH[type].label} CATCH`;
  el.catchName.textContent = name;
  el.catchToast.classList.remove('rare', 'golden');
  if (type === 'rare') el.catchToast.classList.add('rare');
  if (type === 'legendary') el.catchToast.classList.add('golden');
  el.catchToast.classList.add('show');
  clearTimeout(catchToastTimer);
  catchToastTimer = setTimeout(() => el.catchToast.classList.remove('show'), 1900);
}

function hideCatchToast() {
  clearTimeout(catchToastTimer);
  el.catchToast.classList.remove('show');
}

function updateHud() {
  el.fish.textContent = String(state.fish);
  el.time.textContent = fmtTime(state.time);
  setLast(state.last, state.lastType);

  const biting = state.phase === 'bite';
  el.banner.classList.toggle('show', biting);
  if (biting) el.banner.textContent = 'BITE! CLICK + HOLD';
  el.reelWrap.classList.toggle('show', state.phase === 'reeling');
  el.reelWrap.classList.toggle('almost', state.phase === 'reeling' && state.reel > 0.72);
  el.reelFill.style.width = `${Math.round(state.reel * 100)}%`;

  let prompt = 'CLICK TO CAST';
  if (state.mode === 'won' || state.mode === 'lost') prompt = '';
  else if (state.phase === 'casting') prompt = 'CASTING...';
  else if (state.phase === 'waiting') prompt = 'WATCH THE BOBBER';
  else if (state.phase === 'bite') prompt = 'CLICK + HOLD TO REEL';
  else if (state.phase === 'reeling') {
    prompt = state.holding ? (state.reel > 0.72 ? 'ALMOST IN!' : 'HOLD ON!') : 'HOLD TO REEL';
  }
  else if (state.phase === 'caught') prompt = state.message || 'CAUGHT!';
  else if (state.phase === 'escaped') prompt = 'IT GOT AWAY...';
  el.prompt.textContent = prompt;

  const showAim = state.mode === 'play' && !state.shot;
  el.crosshair.style.opacity = showAim ? '1' : '0';
  el.lookHint.classList.toggle('show', showAim && !document.pointerLockElement);
}

function resetGear() {
  state.phase = 'idle';
  state.reel = 0;
  state.biteTime = 0;
  state.holding = false;
  bobber.visible = false;
  line.visible = false;
  bang.visible = false;
  rings.forEach((r) => { r.visible = false; r.userData.life = 0; });
  rod.rotation.x = rodBaseX;
}

function resetRun() {
  state.fish = 0;
  state.time = RUN_TIME;
  state.last = '—';
  state.lastType = 'common';
  state.best = '—';
  state.winDelay = 0;
  state.goldenCaught = false;
  golden.visible = true;
  goldGlow.visible = true;
  hideCatchToast();
  resetGear();
  state.mode = 'play';
  el.end.classList.add('hidden');
  el.title.classList.add('hidden');
  updateHud();
}

// Pointer lock is a convenience, not a requirement: a denied request should
// never break play or leave an unhandled rejection in the console.
function lockPointer() {
  if (state.shot || !canvas.requestPointerLock) return;
  try {
    const request = canvas.requestPointerLock();
    if (request && typeof request.catch === 'function') request.catch(() => {});
  } catch {
    // The mouse still looks around without pointer lock.
  }
}

function startRun() {
  audio.init();
  resetRun();
  lockPointer();
}

function finishRun(won) {
  state.mode = won ? 'won' : 'lost';
  state.phase = 'idle';
  state.winDelay = 0;
  state.holding = false;
  bobber.visible = false;
  line.visible = false;
  bang.visible = false;
  hideCatchToast();
  el.banner.classList.remove('show');
  el.reelWrap.classList.remove('show');
  el.crosshair.style.opacity = '0';

  el.endTitle.textContent = won ? 'YOU WIN!' : 'OUT OF TIME';
  el.endTitle.className = won ? 'win' : 'lose';
  el.endKicker.textContent = won ? 'THE BUCKET IS FULL' : 'THE TIDE RAN OUT';
  el.endSub.textContent = won
    ? (state.goldenCaught ? 'Ten fish landed — and the golden koi is yours.' : 'Ten fish landed before the sun went down.')
    : `The sea kept the rest. You landed ${state.fish} of ${GOAL}.`;
  el.endFish.textContent = `${state.fish} / ${GOAL}`;
  el.endTime.textContent = fmtTime(state.time);
  el.endBest.textContent = state.best;
  el.end.classList.remove('hidden');
  if (won) audio.win();
  else audio.lose();
  if (document.exitPointerLock && document.pointerLockElement) document.exitPointerLock();
  updateHud();
}

// ---------------------------------------------------------------------------
// Cast, bite, reel.
// ---------------------------------------------------------------------------
let elapsed = 0;

function pickBite() {
  const roll = Math.random();
  let key = 'common';
  if (!state.goldenCaught && roll < 0.1) key = 'legendary';
  else if (roll < 0.36) key = 'rare';
  const def = FISH[key];
  return { key, name: def.names[Math.floor(Math.random() * def.names.length)] };
}

function cast() {
  if (state.mode !== 'play' || state.phase !== 'idle') return;
  audio.init();
  audio.cast();
  hideCatchToast();
  const forward = new THREE.Vector3(Math.sin(yaw), 0, -Math.cos(yaw));
  const target = camera.position.clone().addScaledVector(forward, rand(10.5, 15.5));
  target.x = clamp(target.x, -26, 26);
  target.z = clamp(target.z, -34, 7.5);
  target.y = 0.06;
  state.castFrom.copy(rodTipWorld());
  state.castTo.copy(target);
  state.castT = 0;
  state.phase = 'casting';
  state.message = 'Casting...';
  bobber.visible = true;
  bobber.position.copy(state.castFrom);
  line.visible = true;
  elapsed = 0;
}

function landCast() {
  const spot = state.castTo;
  bobber.position.copy(spot);
  state.bobberAt.copy(spot);
  spawnRing(spot);
  spawnSplash(spot, 0.7);
  audio.splash();
  const bite = pickBite();
  state.biteType = bite.key;
  state.biteName = bite.name;
  state.biteTime = rand(FISH[bite.key].biteMin, FISH[bite.key].biteMax);
  state.phase = 'waiting';
  state.message = 'Watch the bobber...';
}

function beginBite() {
  state.phase = 'bite';
  state.biteTime = FISH[state.biteType].window;
  spawnRing(state.bobberAt, true);
  spawnSplash(state.bobberAt, 1.15);
  audio.bite();
  bang.visible = true;
}

function beginReel() {
  state.phase = 'reeling';
  state.reel = 0.02;
  state.holding = true;
  state.reelTick = 0;
  bang.visible = false;
  audio.splash();
  spawnSplash(state.bobberAt, 0.8);
}

function catchFish() {
  const def = FISH[state.biteType];
  state.fish += 1;
  state.last = state.biteName;
  state.lastType = state.biteType;
  const rank = state.biteType === 'legendary' ? 3 : state.biteType === 'rare' ? 2 : 1;
  const bestRank = state.best === 'GOLDEN' ? 3 : state.best === 'RARE' ? 2 : 0;
  if (rank > bestRank) state.best = state.biteType === 'legendary' ? 'GOLDEN' : state.biteType === 'rare' ? 'RARE' : 'COMMON';
  state.phase = 'caught';
  state.phaseTime = 0.95;
  state.message = `${def.label}: ${state.biteName} (${state.fish}/${GOAL})`;
  state.reel = 1;
  state.holding = false;
  bobber.visible = false;
  line.visible = false;
  bang.visible = false;
  spawnSplash(state.bobberAt, 1.35);
  spawnRing(state.bobberAt);
  showCatchToast(state.biteType, state.biteName);
  audio.caught();
  if (state.biteType === 'legendary') {
    state.goldenCaught = true;
    golden.visible = false;
    goldGlow.visible = false;
  }
  updateHud();
  if (state.fish >= GOAL) state.winDelay = 1.15;
}

function escapeFish() {
  state.phase = 'escaped';
  state.phaseTime = 0.9;
  state.holding = false;
  state.reel = 0;
  state.biteTime = 0;
  bobber.visible = false;
  line.visible = false;
  bang.visible = false;
  audio.escaped();
  spawnSplash(state.bobberAt, 0.5);
  spawnRing(state.bobberAt);
  updateHud();
}

// ---------------------------------------------------------------------------
// Input.
// ---------------------------------------------------------------------------
canvas.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || state.mode !== 'play' || state.shot) return;
  audio.init();
  if (!document.pointerLockElement) lockPointer();
  if (state.phase === 'idle') cast();
  else if (state.phase === 'bite') beginReel();
  else if (state.phase === 'reeling') state.holding = true;
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) state.holding = false;
});
document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas || state.mode !== 'play' || state.shot) return;
  yaw -= e.movementX * 0.0021;
  pitch = clamp(pitch - e.movementY * 0.0017, -1.05, 0.5);
});
document.addEventListener('pointerlockchange', updateHud);
window.addEventListener('keydown', (e) => {
  if ((e.key === 'r' || e.key === 'R') && state.mode !== 'title' && !state.shot) startRun();
  if (e.key === 'm' || e.key === 'M') {
    state.muted = !state.muted;
    el.mute.textContent = state.muted ? 'M · SOUND OFF' : 'M · SOUND ON';
  }
});
el.start.addEventListener('click', startRun);
el.again.addEventListener('click', startRun);

// ---------------------------------------------------------------------------
// Animation.
// ---------------------------------------------------------------------------
const fishMatrix = new THREE.Matrix4();
const fishQuat = new THREE.Quaternion();
const fishScale = new THREE.Vector3();
const fishPos = new THREE.Vector3();

function updateFish(dt, t) {
  for (let i = 0; i < FISH_COUNT; i += 1) {
    const f = fishes[i];
    f.angle += Math.sin(t * 0.55 + f.phase) * dt * 0.7;
    f.x += Math.cos(f.angle) * f.speed * dt;
    f.z += Math.sin(f.angle) * f.speed * dt;
    if (f.x > 50) f.x = -50;
    if (f.x < -50) f.x = 50;
    if (f.z > 16) f.z = -58;
    if (f.z < -58) f.z = 16;
    const y = f.baseY + Math.sin(t * 1.3 + f.phase) * 0.18;

    fishQuat.setFromAxisAngle(Y_AXIS, -f.angle);
    fishScale.set(f.size, f.size * 0.86, f.size);
    fishPos.set(f.x, y, f.z);
    fishMatrix.compose(fishPos, fishQuat, fishScale);
    fishBodies.setMatrixAt(i, fishMatrix);

    fishPos.set(f.x + Math.cos(f.angle) * 0.58 * f.size, y, f.z + Math.sin(f.angle) * 0.58 * f.size);
    fishScale.set(f.size, f.size, f.size);
    fishMatrix.compose(fishPos, fishQuat, fishScale);
    fishEyes.setMatrixAt(i, fishMatrix);

    const wag = Math.sin(t * 7.5 + f.phase) * 0.55;
    fishQuat.setFromAxisAngle(Y_AXIS, -f.angle + wag);
    fishPos.set(f.x - Math.cos(f.angle) * 0.55 * f.size, y, f.z - Math.sin(f.angle) * 0.55 * f.size);
    fishScale.set(f.size, f.size * 0.9, f.size);
    fishMatrix.compose(fishPos, fishQuat, fishScale);
    fishTails.setMatrixAt(i, fishMatrix);

    fishQuat.setFromAxisAngle(Y_AXIS, -f.angle);
    fishPos.set(f.x, y + 0.27 * f.size, f.z);
    fishScale.set(f.size, f.size, f.size);
    fishMatrix.compose(fishPos, fishQuat, fishScale);
    fishFins.setMatrixAt(i, fishMatrix);
  }
  fishBodies.instanceMatrix.needsUpdate = true;
  fishTails.instanceMatrix.needsUpdate = true;
  fishFins.instanceMatrix.needsUpdate = true;
  fishEyes.instanceMatrix.needsUpdate = true;

  if (golden.visible) {
    goldenAngle += dt * 0.32;
    golden.position.set(1.4 + Math.cos(goldenAngle) * 2.8, -1.25 + Math.sin(t * 0.9) * 0.18, -6.2 + Math.sin(goldenAngle) * 2.2);
    golden.rotation.set(0, -goldenAngle - PI / 2, Math.sin(t * 1.1) * 0.05);
    goldenTail.rotation.y = Math.sin(t * 6.5) * 0.6;
    goldGlow.position.copy(golden.position);
    goldGlow.position.y += 0.1;
    sparkles.forEach((s, i) => {
      const a = t * 1.6 + i * 2.1;
      s.position.set(Math.cos(a) * 1.5, Math.sin(a * 1.3) * 0.7 + 0.3, Math.sin(a) * 0.9);
      s.material.opacity = 0.45 + Math.sin(t * 3 + i) * 0.35;
    });
  }
}

function updateWorld(dt, t) {
  seaUniforms.uTime.value = t;
  seaUniforms.uCam.value.copy(camera.position);
  sky.material.uniforms.uTime.value = t;
  sky.position.copy(camera.position);
  sunDisc.position.set(camera.position.x + 120, 120, camera.position.z - 210);
  sunDisc.lookAt(camera.position);

  foams.forEach((f) => {
    f.position.y = 0.06 + Math.sin(t * f.userData.speed + f.userData.phase) * 0.08;
    f.rotation.y = Math.sin(t * 0.4 + f.userData.phase) * 0.3;
  });

  clouds.forEach((c) => {
    c.position.x += c.userData.speed * dt;
    if (c.position.x > 125) c.position.x = -125;
  });

  gulls.forEach((g) => {
    const a = t * 0.16 + g.userData.phase;
    g.position.set(
      g.userData.origin.x + Math.cos(a) * 12,
      g.userData.origin.y + Math.sin(a * 1.7) * 1.8,
      g.userData.origin.z + Math.sin(a) * 9,
    );
    g.rotation.y = -a + PI / 2;
    g.scale.y = 0.7 + Math.abs(Math.sin(t * 2.4 + g.userData.phase)) * 0.8;
  });

  rings.forEach((r) => {
    if (r.userData.life <= 0) return;
    r.userData.life -= dt;
    const speed = r.userData.slow ? 0.7 : 2.2;
    const life = Math.max(0, r.userData.life / r.userData.maxLife);
    r.scale.setScalar(0.7 + (1 - life) * speed);
    r.material.opacity = life * 0.9;
    if (r.userData.life <= 0) r.visible = false;
  });
}

function updateSplash(dt) {
  for (let i = 0; i < SPLASH_MAX; i += 1) {
    const p = splashParticles[i];
    if (p.life <= 0) {
      splashPos[i * 3 + 1] = -1000;
      continue;
    }
    p.life -= dt;
    p.vy -= 9.0 * dt;
    splashPos[i * 3] += p.vx * dt;
    splashPos[i * 3 + 1] += p.vy * dt;
    splashPos[i * 3 + 2] += p.vz * dt;
    if (splashPos[i * 3 + 1] < 0.02) {
      splashPos[i * 3 + 1] = 0.02;
      p.vy *= -0.25;
      p.vx *= 0.6;
      p.vz *= 0.6;
    }
  }
  splashGeo.attributes.position.needsUpdate = true;
}

function updateLine() {
  if (!line.visible) return;
  const tip = rodTipWorld();
  const b = bobber.position;
  const dist = tip.distanceTo(b);
  const sag = state.phase === 'reeling' ? 0.06 : Math.min(1.1, dist * 0.055);
  const array = lineGeo.attributes.position.array;
  for (let i = 0; i < LINE_POINTS; i += 1) {
    const u = i / (LINE_POINTS - 1);
    array[i * 3] = lerp(tip.x, b.x, u);
    array[i * 3 + 1] = lerp(tip.y, b.y + 0.14, u) - Math.sin(u * PI) * sag;
    array[i * 3 + 2] = lerp(tip.z, b.z, u);
  }
  lineGeo.attributes.position.needsUpdate = true;
  lineGeo.computeBoundingSphere();
}

// ---------------------------------------------------------------------------
// Game update.
// ---------------------------------------------------------------------------
function updateGame(dt, t) {
  if (state.mode === 'play' && !state.shot) {
    state.time = Math.max(0, state.time - dt);
    if (state.time <= 0) {
      finishRun(false);
      return;
    }
  }

  if (state.mode === 'play' && !state.shot) {
    if (state.phase === 'casting') {
      state.castT += dt / 0.58;
      const u = Math.min(1, state.castT);
      bobber.position.lerpVectors(state.castFrom, state.castTo, u);
      bobber.position.y += Math.sin(u * PI) * 4.2;
      rod.rotation.x = rodBaseX - Math.sin(u * PI) * 0.85;
      if (u >= 1) {
        rod.rotation.x = rodBaseX;
        state.bobberAt.copy(state.castTo);
        landCast();
      }
    } else if (state.phase === 'waiting') {
      state.biteTime -= dt;
      if (state.biteTime <= 0) beginBite();
    } else if (state.phase === 'bite') {
      state.biteTime -= dt;
      if (state.biteTime <= 0) escapeFish();
    } else if (state.phase === 'reeling') {
      const def = FISH[state.biteType];
      if (state.holding) {
        state.reel += dt / def.reelTime;
        state.reelTick -= dt;
        if (state.reelTick <= 0) {
          audio.tick();
          state.reelTick = 0.14;
        }
        rod.rotation.x = rodBaseX - 0.12 + Math.sin(t * 18) * 0.03;
      } else {
        state.reel -= dt / 2.0;
        rod.rotation.x = rodBaseX;
      }
      const near = camera.position.clone().add(new THREE.Vector3(Math.sin(yaw), 0, -Math.cos(yaw)).multiplyScalar(2.6));
      near.y = 0.08;
      state.bobberAt.lerp(near, dt * (0.4 + state.reel * 1.7));
      bobber.position.copy(state.bobberAt);
      if (state.reel >= 1) catchFish();
      else if (state.reel <= 0) escapeFish();
    } else if (state.phase === 'caught' || state.phase === 'escaped') {
      state.phaseTime -= dt;
      if (state.phaseTime <= 0) {
        resetGear();
        state.message = '';
      }
    }
    if (state.winDelay > 0) {
      state.winDelay -= dt;
      if (state.winDelay <= 0) finishRun(true);
    }
  }

  if (bobber.visible) {
    if (state.phase === 'waiting') bobber.position.y = 0.08 + Math.sin(t * 2.1) * 0.045;
    else if (state.phase === 'bite') bobber.position.y = -0.1 + Math.sin(t * 26) * 0.045;
    bobber.rotation.z = Math.sin(t * 2.6) * 0.12;
  }
  if (state.phase === 'idle') rod.rotation.x = rodBaseX;
  bang.position.set(bobber.position.x, bobber.position.y + 0.95 + Math.sin(t * 9) * 0.08, bobber.position.z);
  bang.visible = state.phase === 'bite' && state.mode === 'play';
  updateLine();
  updateHud();
}

// ---------------------------------------------------------------------------
// Screenshot staging: ?shot=hero | play | win.
// ---------------------------------------------------------------------------
function stageShot(name) {
  state.shot = true;
  state.mode = 'play';
  el.title.classList.add('hidden');
  el.end.classList.add('hidden');
  resetGear();
  state.fish = 0;
  state.time = RUN_TIME;
  state.last = '—';
  state.lastType = 'common';
  state.best = '—';
  state.winDelay = 0;
  state.goldenCaught = false;
  golden.visible = true;
  goldGlow.visible = true;
  bobber.visible = false;
  line.visible = false;
  el.mute.textContent = 'M · SOUND ON';

  if (name === 'play') {
    state.fish = 4;
    state.time = 192;
    state.last = 'Copper Perch';
    state.lastType = 'common';
    state.best = 'COMMON';
    camera.position.set(0.35, 3.2, -0.1);
    yaw = 0.02;
    pitch = -0.36;
    state.bobberAt.set(1.25, 0.06, -4.7);
    bobber.position.copy(state.bobberAt);
    bobber.visible = true;
    line.visible = true;
    state.phase = 'bite';
    state.biteType = 'rare';
    state.biteName = 'Ember Grouper';
    state.biteTime = FISH.rare.window;
    state.reel = 0;
    spawnRing(state.bobberAt, true);
    spawnSplash(state.bobberAt, 1.1);
    bang.visible = true;
  } else if (name === 'win') {
    state.fish = GOAL;
    state.time = 87;
    state.last = 'Golden Tide Koi';
    state.lastType = 'legendary';
    state.best = 'GOLDEN';
    state.goldenCaught = true;
    golden.visible = false;
    goldGlow.visible = false;
    camera.position.set(0, 3.02, 4.6);
    yaw = -0.16;
    pitch = -0.2;
    state.phase = 'idle';
    state.mode = 'won';
    el.endTitle.textContent = 'YOU WIN!';
    el.endTitle.className = 'win';
    el.endKicker.textContent = 'THE BUCKET IS FULL';
    el.endSub.textContent = 'Ten fish landed — and the golden koi is yours.';
    el.endFish.textContent = `${GOAL} / ${GOAL}`;
    el.endTime.textContent = fmtTime(state.time);
    el.endBest.textContent = 'GOLDEN';
    el.end.classList.remove('hidden');
    el.crosshair.style.opacity = '0';
  } else {
    // hero: a high look down over the pier into a sea packed with fish.
    camera.position.set(0, 6.6, 8.2);
    yaw = 0.05;
    pitch = -0.47;
    state.bobberAt.set(1.5, 0.06, -6.4);
    bobber.position.copy(state.bobberAt);
    bobber.visible = true;
    line.visible = true;
    state.phase = 'waiting';
    state.biteTime = 99;
    heroSchool.forEach((f, i) => {
      const row = Math.floor(i / 9);
      f.x = -13 + (i % 9) * 3.1 + rand(-0.9, 0.9);
      f.z = -6 - row * 2.4 + rand(-0.8, 0.8);
      f.baseY = -0.7 - (i % 3) * 0.5;
      f.size = rand(1.15, 2.05);
      f.angle = Math.PI * 0.5 + rand(-0.5, 0.5);
    });
  }
  camera.rotation.set(pitch, yaw, 0);
  updateHud();
}

// ---------------------------------------------------------------------------
// Boot and loop.
// ---------------------------------------------------------------------------
function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

const shotName = new URLSearchParams(location.search).get('shot');
if (shotName) stageShot(shotName);
else {
  camera.rotation.set(pitch, yaw, 0);
  updateHud();
}

let last = performance.now();
let total = 0;
let shotFrames = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  total += dt;

  camera.rotation.set(pitch, yaw, 0);
  updateWorld(dt, total);
  updateFish(dt, total);
  updateSplash(dt);
  if (state.mode === 'play' || state.mode === 'won' || state.mode === 'lost') updateGame(dt, total);
  else updateHud();

  renderer.render(scene, camera);
  if (state.shot) {
    shotFrames += 1;
    if (shotFrames === 3) {
      window.__shotReady = true;
      document.body.dataset.shotReady = '1';
    }
  }
}
requestAnimationFrame(frame);

// Small debug handle used by the local Playwright checks.
window.__fishingRun = {
  state,
  startRun,
  resetRun,
  cast,
  forceBite(key = 'common') {
    state.phase = 'waiting';
    state.biteType = key;
    state.biteName = FISH[key].names[0];
    state.biteTime = 0.01;
  },
  catchFish,
  finishRun,
  camera,
  get yaw() { return yaw; },
  set yaw(v) { yaw = v; },
  get pitch() { return pitch; },
  set pitch(v) { pitch = v; },
};
