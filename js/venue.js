import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { STAGE, STAGE_TOP, MOODS } from './config.js';
import {
  TAU,
  seededRandom,
  getGlowTexture,
  makeRadialPoolTexture,
} from './utils.js';
import {
  createPresenter,
  createPodium,
  createAudience,
  createBroadcastCamera,
  animatePresenter,
  tubeBetween,
} from './figures.js';
import { createSidePanelTexture } from './earth-screen.js';

/* ------------------------------------------------------------------ */
/*  Glossy stage deck reflection shader                                */
/* ------------------------------------------------------------------ */

const TopDeckReflectorShader = {
  name: 'TopDeckReflectorShader',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUvProj;
    varying vec2 vUv;
    void main() {
      vUv = uv;
      vUvProj = textureMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 color;
    uniform sampler2D tDiffuse;
    varying vec4 vUvProj;
    varying vec2 vUv;

    void main() {
      vec2 p = vUv - 0.5;
      float r = clamp(length(p) * 2.0, 0.0, 1.0);

      // Soft, slightly blurred reflection — a polished resin deck, not a mirror.
      vec4 proj = vUvProj;
      vec2 px = vec2(0.0016, 0.0016) * proj.w;
      vec3 refl = texture2DProj(tDiffuse, proj).rgb * 0.28;
      refl += texture2DProj(tDiffuse, proj + vec4(px.x, px.y * 0.4, 0.0, 0.0)).rgb * 0.125;
      refl += texture2DProj(tDiffuse, proj - vec4(px.x, px.y * 0.4, 0.0, 0.0)).rgb * 0.125;
      refl += texture2DProj(tDiffuse, proj + vec4(0.0, px.y * 1.8, 0.0, 0.0)).rgb * 0.13;
      refl += texture2DProj(tDiffuse, proj - vec4(0.0, px.y * 2.4, 0.0, 0.0)).rgb * 0.12;
      refl += texture2DProj(tDiffuse, proj + vec4(px.x * 1.6, px.y * 2.2, 0.0, 0.0)).rgb * 0.07;
      refl += texture2DProj(tDiffuse, proj - vec4(px.x * 1.6, px.y * 2.2, 0.0, 0.0)).rgb * 0.07;
      refl += texture2DProj(tDiffuse, proj + vec4(px.x * 2.4, -px.y * 0.2, 0.0, 0.0)).rgb * 0.075;
      refl += texture2DProj(tDiffuse, proj - vec4(px.x * 2.4, -px.y * 0.2, 0.0, 0.0)).rgb * 0.075;

      // Brushed concentric rings + glossy base tint.
      float sheen = 0.8 + 0.34 * (1.0 - r);
      vec3 base = color * sheen;
      base += vec3(0.018, 0.026, 0.05) * (0.5 + 0.5 * sin(r * 38.0));
      base += vec3(0.03, 0.055, 0.1) * smoothstep(0.72, 0.2, r);

      // Fade reflection with a Fresnel-ish grazing term.
      vec3 col = base + refl * (0.82 + 0.28 * r);

      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
};

/* ------------------------------------------------------------------ */
/*  Beam shader                                                        */
/* ------------------------------------------------------------------ */

const BEAM_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDirW;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDirW = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const BEAM_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  uniform float uSeed;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDirW;
  void main() {
    float ndv = abs(dot(normalize(vNormalW), normalize(vViewDirW)));
    float core = pow(ndv, 1.65);
    float start = smoothstep(0.0, 0.06, vUv.y);
    float end = 1.0 - smoothstep(0.42, 0.97, vUv.y);
    float streak = 0.84 + 0.16 * sin(vUv.x * 17.0 + uSeed * 6.283 + vUv.y * 6.0 + uTime * 0.45);
    float shimmer = 0.93 + 0.07 * sin(uTime * 1.3 + uSeed * 31.0);
    float alpha = start * end * core * streak * shimmer * uOpacity;
    vec3 col = uColor * (0.62 + 0.55 * core);
    gl_FragColor = vec4(col, alpha);
  }
`;

/* ------------------------------------------------------------------ */
/*  Build helpers                                                      */
/* ------------------------------------------------------------------ */

function addMesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function addBox(parent, w, h, d, x, y, z, material) {
  return addMesh(parent, new THREE.BoxGeometry(w, h, d), material, x, y, z);
}

function arcCurve(radius, y, thetaStart, thetaLength, segments = 40) {
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const a = thetaStart + (thetaLength * i) / segments;
    pts.push(new THREE.Vector3(Math.sin(a) * radius, y, Math.cos(a) * radius));
  }
  return new THREE.CatmullRomCurve3(pts);
}

function addArcTube(parent, radius, y, thetaStart, thetaLength, tubeRadius, material) {
  const curve = arcCurve(radius, y, thetaStart, thetaLength);
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 72, tubeRadius, 8, false), material);
  parent.add(mesh);
  return mesh;
}

function addVerticalTube(parent, radius, theta, y0, y1, tubeRadius, material) {
  const x = Math.sin(theta) * radius;
  const z = Math.cos(theta) * radius;
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(tubeRadius, tubeRadius, y1 - y0, 8),
    material
  );
  mesh.position.set(x, (y0 + y1) / 2, z);
  parent.add(mesh);
  return mesh;
}

/** Build an InstancedMesh of cylindrical bars between pairs of points. */
function createInstancedBars(segments, radius, material, radialSegments = 5) {
  const geo = new THREE.CylinderGeometry(radius, radius, 1, radialSegments, 1);
  const mesh = new THREE.InstancedMesh(geo, material, segments.length);
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const matrix = new THREE.Matrix4();

  segments.forEach(([a, b], i) => {
    dir.subVectors(b, a);
    const len = dir.length();
    mid.addVectors(a, b).multiplyScalar(0.5);
    quat.setFromUnitVectors(up, dir.normalize());
    scale.set(1, len, 1);
    matrix.compose(mid, quat, scale);
    mesh.setMatrixAt(i, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  return mesh;
}

/* ------------------------------------------------------------------ */
/*  Main venue builder                                                 */
/* ------------------------------------------------------------------ */

export function buildVenue({ renderer, screenTexture }) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x02040b);
  scene.fog = new THREE.FogExp2(0x030714, 0.0068);

  const refs = {
    scene,
    beams: [],
    fixtures: [],
    fixtureLenses: [],
    fixtureGlows: [],
    spots: {},
    spotBase: {},
    sideMats: [],
    accentMats: [],
    dust: null,
    presenterList: [],
    topDeck: null,
    beamGeo: null,
  };

  const initialMood = MOODS.aurora;
  const rand = seededRandom(9173);

  /* ---------------- Materials ---------------- */

  const matFloor = new THREE.MeshStandardMaterial({
    color: 0x060a15,
    roughness: 0.3,
    metalness: 0.58,
  });
  const matStage = new THREE.MeshPhysicalMaterial({
    color: 0x1a2234,
    roughness: 0.3,
    metalness: 0.62,
    clearcoat: 0.6,
    clearcoatRoughness: 0.24,
  });
  const matSilver = new THREE.MeshStandardMaterial({ color: 0x8492ab, roughness: 0.3, metalness: 0.86 });
  const matSilverDark = new THREE.MeshStandardMaterial({ color: 0x3d485e, roughness: 0.36, metalness: 0.84 });
  const matSilverDeep = new THREE.MeshStandardMaterial({ color: 0x232c40, roughness: 0.4, metalness: 0.8 });
  const matGraphite = new THREE.MeshStandardMaterial({ color: 0x0c1220, roughness: 0.46, metalness: 0.7 });
  const matBlackMetal = new THREE.MeshStandardMaterial({ color: 0x151b2a, roughness: 0.4, metalness: 0.76 });
  const matWall = new THREE.MeshStandardMaterial({ color: 0x070b17, roughness: 0.76, metalness: 0.28 });
  const matCeiling = new THREE.MeshStandardMaterial({ color: 0x03050c, roughness: 0.86, metalness: 0.15 });

  const accentInitial = new THREE.Color(initialMood.ring);
  const accentBrightMat = new THREE.MeshBasicMaterial({ color: accentInitial.clone(), toneMapped: false });
  const accentSoftMat = new THREE.MeshBasicMaterial({
    color: accentInitial.clone().multiplyScalar(0.55),
    toneMapped: false,
    transparent: true,
    opacity: 0.9,
  });
  refs.accentMats.push(
    { mat: accentBrightMat, base: accentInitial.clone(), mix: 1.0 },
    { mat: accentSoftMat, base: accentInitial.clone().multiplyScalar(0.55), mix: 0.8 }
  );

  const registerAccent = (hex, mix = 0.8, opacity = 0.75) => {
    const base = new THREE.Color(hex);
    const mat = new THREE.MeshBasicMaterial({
      color: base.clone(),
      toneMapped: false,
      transparent: opacity < 1,
      opacity,
    });
    refs.accentMats.push({ mat, base, mix });
    return mat;
  };

  /* ---------------- Floor & hall shell ---------------- */

  const floor = addMesh(scene, new THREE.PlaneGeometry(130, 120), matFloor, 0, 0, 4);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;

  // Light pools on the floor (fake bounced light, adds richness to the dark floor)
  const poolTex = makeRadialPoolTexture('rgba(70,140,255,0.9)', 'rgba(20,50,160,0)');
  const poolMatBig = new THREE.MeshBasicMaterial({
    map: poolTex,
    color: 0x2c6dff,
    transparent: true,
    opacity: 0.62,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const floorPool = addMesh(scene, new THREE.PlaneGeometry(52, 48), poolMatBig, 0, 0.012, 1.2);
  floorPool.rotation.x = -Math.PI / 2;
  floorPool.renderOrder = 1;

  const poolMatFront = new THREE.MeshBasicMaterial({
    map: makeRadialPoolTexture('rgba(120,180,255,0.9)', 'rgba(20,50,160,0)'),
    color: 0x8a72ff,
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const frontPool = addMesh(scene, new THREE.PlaneGeometry(36, 30), poolMatFront, 0, 0.014, 14);
  frontPool.rotation.x = -Math.PI / 2;
  frontPool.renderOrder = 1;

  // Subtle concentric inlays in the hall floor around the stage
  const floorRingMat = registerAccent(initialMood.ring, 1.0, 0.4);
  [
    [12.15, 12.175],
    [13.15, 13.165],
    [16.4, 16.42],
  ].forEach(([ri, ro], idx) => {
    const ring = addMesh(scene, new THREE.RingGeometry(ri, ro, 200, 1), floorRingMat, 0, 0.018, 0);
    ring.rotation.x = -Math.PI / 2;
    ring.renderOrder = 2;
    ring.material.opacity = idx === 2 ? 0.2 : 0.45;
  });

  // Back wall, side walls, ceiling
  addBox(scene, 86, 20, 0.8, 0, 9.6, -17.4, matWall);
  addBox(scene, 0.8, 20, 62, -28.5, 9.6, 6, matWall);
  addBox(scene, 0.8, 20, 62, 28.5, 9.6, 6, matWall);

  // Overhead rigging lives in its own group so high aerial views can act as a clean cutaway.
  const overhead = new THREE.Group();
  scene.add(overhead);
  refs.overhead = overhead;
  const ceiling = addMesh(overhead, new THREE.PlaneGeometry(86, 88), matCeiling, 0, 16.6, 4);
  ceiling.rotation.x = Math.PI / 2;

  // Back-wall pilasters with vertical LED lines
  [-35, -30.4, -25.8, -21.2, 21.2, 25.8, 30.4, 35].forEach((x, i) => {
    addBox(overhead, 1.15, 18.5, 1.25, x, 9.2, -16.5, matSilverDeep);
    addBox(overhead, 0.22, 18.5, 1.36, x + (x < 0 ? 0.5 : -0.5), 9.2, -16.45, matSilverDark);
    addBox(overhead, 0.07, 13.2, 0.06, x + (x < 0 ? 0.56 : -0.56), 8.4, -15.84, i % 2 === 0 ? accentSoftMat : accentBrightMat);
  });

  // Side-wall ribs + LED accents
  [-27.95, 27.95].forEach((x) => {
    const side = Math.sign(x);
    for (let z = -12; z <= 26; z += 6.4) {
      addBox(overhead, 0.7, 18, 0.7, x + side * 0.1, 9.2, z, matSilverDeep);
      addBox(overhead, 0.06, 12.5, 0.08, x - side * 0.3, 8.6, z, accentSoftMat);
    }
    addBox(overhead, 0.2, 0.18, 50, x - side * 0.28, 11.8, 6, matSilverDark);
  });

  // Horizontal wall band behind the screen
  addBox(overhead, 86, 0.35, 0.35, 0, 10.75, -16.75, matSilverDeep);

  /* ---------------- Stage tiers ---------------- */

  const stage = new THREE.Group();
  scene.add(stage);

  const tierSpecs = [
    { r: STAGE.r0, h: STAGE.h0, y: STAGE.h0 / 2 },
    { r: STAGE.r1, h: STAGE.h1, y: STAGE.h0 + STAGE.h1 / 2 },
    { r: STAGE.r2, h: STAGE.h2, y: STAGE.h0 + STAGE.h1 + STAGE.h2 / 2 },
  ];
  tierSpecs.forEach(({ r, h, y }) => {
    const tier = addMesh(stage, new THREE.CylinderGeometry(r, r, h, 144, 1, false), matStage, 0, y, 0);
    tier.castShadow = true;
    tier.receiveShadow = true;
  });

  // Metallic lips on each tier
  const lipPositions = [
    [STAGE.r0 - 0.02, STAGE.h0],
    [STAGE.r1 - 0.02, STAGE.h0 + STAGE.h1],
    [STAGE.r2 + 0.005, STAGE_TOP],
  ];
  lipPositions.forEach(([r, y]) => {
    const lip = addMesh(stage, new THREE.TorusGeometry(r, 0.032, 8, 160), matSilver, 0, y - 0.012, 0);
    lip.rotation.x = Math.PI / 2;
  });

  // Glowing LED edge bands set into the risers
  const bandMat = registerAccent(initialMood.ring, 1.0, 1.0);
  bandMat.toneMapped = false;
  const bandSpecs = [
    { r: STAGE.r0 + 0.02, y: 0.25, h: 0.062 },
    { r: STAGE.r1 + 0.02, y: STAGE.h0 + 0.245, h: 0.052 },
    { r: STAGE.r2 + 0.02, y: STAGE.h0 + STAGE.h1 + 0.2, h: 0.046 },
  ];
  bandSpecs.forEach(({ r, y, h }) => {
    const band = addMesh(stage, new THREE.CylinderGeometry(r, r, h, 160, 1, true), bandMat, 0, y, 0);
    band.renderOrder = 2;
  });
  // Bright white-cyan rim around the performance deck
  const rimMat = new THREE.MeshBasicMaterial({ color: 0xb6f3ff, toneMapped: false });
  const rim = addMesh(stage, new THREE.TorusGeometry(STAGE.r2 + 0.01, 0.038, 8, 180), rimMat, 0, STAGE_TOP - 0.045, 0);
  rim.rotation.x = Math.PI / 2;
  refs.accentMats.push({ mat: rimMat, base: new THREE.Color(0xb6f3ff), mix: 0.55 });

  // Soft halo ring hugging the stage rim
  const haloMat = new THREE.MeshBasicMaterial({
    map: makeRadialPoolTexture('rgba(110,220,255,0.9)', 'rgba(30,80,255,0)'),
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    color: accentInitial.clone(),
  });
  const haloRing = addMesh(stage, new THREE.RingGeometry(8.6, 10.7, 160, 1), haloMat, 0, STAGE_TOP + 0.02, 0);
  haloRing.rotation.x = -Math.PI / 2;
  haloRing.renderOrder = 3;
  refs.haloMat = haloMat;

  // Matte fallback deck: swapped in for high aerial views so the top view reads as a clean plan.
  const deckRadius = STAGE.r2 - 0.015;
  const baseDeckMat = new THREE.MeshPhysicalMaterial({
    color: 0x1d2b48,
    roughness: 0.34,
    metalness: 0.58,
    clearcoat: 0.5,
    clearcoatRoughness: 0.28,
  });
  const baseDeck = addMesh(stage, new THREE.CircleGeometry(deckRadius, 112), baseDeckMat, 0, STAGE_TOP + 0.002, 0);
  baseDeck.rotation.x = -Math.PI / 2;
  baseDeck.receiveShadow = true;
  baseDeck.visible = false;
  refs.baseDeck = baseDeck;

  // Reflective gloss on the performance deck
  const reflectRes = window.innerWidth < 800 ? 768 : 1024;
  const topDeck = new Reflector(new THREE.CircleGeometry(deckRadius, 112), {
    clipBias: 0.004,
    textureWidth: reflectRes,
    textureHeight: reflectRes,
    color: 0x1a243c,
    multisample: 4,
    shader: TopDeckReflectorShader,
  });
  topDeck.rotation.x = -Math.PI / 2;
  topDeck.position.y = STAGE_TOP + 0.004;
  stage.add(topDeck);
  refs.topDeck = topDeck;

  // Concentric light inlays on the deck (kept just above the mirror)
  const inlayY = STAGE_TOP + 0.014;
  const inlaySpecs = [
    { ri: 8.82, ro: 8.93, mix: 0.95, opacity: 0.82 },
    { ri: 8.68, ro: 8.705, mix: 0.5, opacity: 0.34 },
    { ri: 6.28, ro: 6.325, hex: 0xdcecff, mix: 0.3, opacity: 0.56 },
    { ri: 6.16, ro: 6.185, hex: 0x9fc8ff, mix: 0.4, opacity: 0.25 },
    { ri: 4.32, ro: 4.36, mix: 0.8, opacity: 0.62 },
  ];
  inlaySpecs.forEach(({ ri, ro, hex, mix = 0.95, opacity }) => {
    const base = new THREE.Color(hex || initialMood.ring);
    const mat = new THREE.MeshBasicMaterial({
      color: base.clone(),
      transparent: true,
      opacity,
      toneMapped: false,
      depthWrite: false,
    });
    const ring = addMesh(stage, new THREE.RingGeometry(ri, ro, 180, 1), mat, 0, inlayY, 0);
    ring.rotation.x = -Math.PI / 2;
    ring.renderOrder = 4;
    refs.accentMats.push({ mat, base, mix });
  });

  // Short radial seams on the deck (subtle clock-face segmentation)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU + Math.PI / 12;
    const seam = addBox(stage, 0.022, 0.006, 2.42, Math.sin(a) * 7.53, inlayY - 0.004, Math.cos(a) * 7.53, floorRingMat);
    seam.rotation.y = a;
    seam.material = floorRingMat;
  }

  /* ---------------- Main LED wall ---------------- */

  // Cylinder u runs right-to-left when seen from inside, so the texture is flipped in earth-screen.js.
  const SCREEN = { radius: 12.6, theta0: Math.PI - 0.61, thetaLen: 1.22, height: 7.4, y: 5.85 };

  // Soft blue spill on the wall behind the screen
  const screenSpill = addMesh(
    scene,
    new THREE.PlaneGeometry(34, 19),
    new THREE.MeshBasicMaterial({
      map: poolTex,
      color: 0x1e5bff,
      transparent: true,
      opacity: 0.46,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
    0,
    6.2,
    -16.9
  );
  screenSpill.renderOrder = 0;

  // Brushed-metal arch around the screen
  const arch = addMesh(
    scene,
    new THREE.CylinderGeometry(12.94, 12.94, 8.12, 72, 1, true, Math.PI - 0.652, 1.304),
    matSilverDeep,
    0,
    5.85,
    0
  );
  arch.material.side = THREE.BackSide;

  // LED canvas (concave, facing the audience)
  const screenGeo = new THREE.CylinderGeometry(
    SCREEN.radius,
    SCREEN.radius,
    SCREEN.height,
    72,
    1,
    true,
    SCREEN.theta0,
    SCREEN.thetaLen
  );
  const screenMat = new THREE.MeshBasicMaterial({
    map: screenTexture,
    side: THREE.BackSide,
    toneMapped: false,
  });
  screenMat.color.setScalar(0.98);
  const screen = addMesh(scene, screenGeo, screenMat, 0, SCREEN.y, 0);
  screen.renderOrder = 1;
  refs.screenMat = screenMat;

  // Thin bezel & light strips framing the wall
  const frameSilver = new THREE.MeshStandardMaterial({ color: 0x9aa6ba, roughness: 0.26, metalness: 0.9 });
  addArcTube(scene, 12.7, 9.7, Math.PI - 0.635, 1.27, 0.11, frameSilver);
  addArcTube(scene, 12.7, 2.0, Math.PI - 0.635, 1.27, 0.11, frameSilver);
  addVerticalTube(scene, 12.7, Math.PI - 0.632, 1.92, 9.76, 0.1, frameSilver);
  addVerticalTube(scene, 12.7, Math.PI + 0.632, 1.92, 9.76, 0.1, frameSilver);
  // Glowing inner trim
  addArcTube(scene, 12.56, 9.59, Math.PI - 0.622, 1.244, 0.028, registerAccent(initialMood.ring, 1.0, 0.95));
  addArcTube(scene, 12.56, 2.11, Math.PI - 0.622, 1.244, 0.028, registerAccent(initialMood.ring, 1.0, 0.95));
  addVerticalTube(scene, 12.56, Math.PI - 0.619, 2.08, 9.62, 0.026, registerAccent(initialMood.ring, 0.9, 0.9));
  addVerticalTube(scene, 12.56, Math.PI + 0.619, 2.08, 9.62, 0.026, registerAccent(initialMood.ring, 0.9, 0.9));

  // Top crown bar above the main screen
  addBox(scene, 15.6, 0.24, 0.42, 0, 9.98, -10.86, matSilverDark);
  addBox(scene, 15.2, 0.055, 0.05, 0, 10.12, -10.63, accentSoftMat);

  /* ---------------- Side LED panels & architectural wings ---------------- */

  const SIDE = { x: 12.95, y: 5.25, z: -7.15, rot: 0.38, w: 3.95, h: 5.925 };

  [-1, 1].forEach((s) => {
    const group = new THREE.Group();
    group.position.set(s * SIDE.x, SIDE.y, SIDE.z);
    group.rotation.y = -s * SIDE.rot;
    scene.add(group);

    // Frame
    addBox(group, SIDE.w + 0.2, SIDE.h + 0.2, 0.24, 0, 0, -0.11, matGraphite);
    addBox(group, SIDE.w + 0.42, 0.13, 0.34, 0, SIDE.h / 2 + 0.115, -0.02, matSilver);
    addBox(group, SIDE.w + 0.42, 0.13, 0.34, 0, -SIDE.h / 2 - 0.115, -0.02, matSilver);
    addBox(group, 0.13, SIDE.h + 0.34, 0.34, -SIDE.w / 2 - 0.11, 0, -0.02, matSilver);
    addBox(group, 0.13, SIDE.h + 0.34, 0.34, SIDE.w / 2 + 0.11, 0, -0.02, matSilver);
    // Inner glowing edge
    addBox(group, 0.04, SIDE.h - 0.3, 0.04, -s * (SIDE.w / 2 + 0.02), 0, 0.12, accentBrightMat);

    // Screen face
    const panelMat = new THREE.MeshBasicMaterial({
      map: createSidePanelTexture(initialMood.panel),
      toneMapped: false,
    });
    panelMat.color.setScalar(1.04);
    const panel = addMesh(group, new THREE.PlaneGeometry(SIDE.w, SIDE.h), panelMat, 0, 0, 0.035);
    panel.renderOrder = 1;
    refs.sideMats.push(panelMat);

    // Rear bracket + stanchion
    addBox(group, 0.42, SIDE.h + 0.4, 0.45, 0, 0, -0.48, matSilverDark);
    addBox(group, 0.16, 3.2, 0.16, 0, -SIDE.h / 2 - 1.7, -0.4, matBlackMetal);
  });

  // Tall sculptural fins: one pair beside the screen, one pair outboard of the side panels.
  [-1, 1].forEach((s) => {
    // Inner fins (between the main wall and side panel)
    const fin = new THREE.Group();
    fin.position.set(s * 9.0, 5.2, -9.15);
    fin.rotation.y = -s * 0.48;
    scene.add(fin);

    addBox(fin, 0.98, 8.5, 0.5, 0, 0, -0.1, matSilverDark).castShadow = true;
    addBox(fin, 0.5, 8.15, 0.44, s * 0.36, 0.02, 0.28, matSilver).castShadow = true;
    addBox(fin, 0.16, 8.75, 0.4, -s * 0.4, 0.05, 0.26, matGraphite);
    addBox(fin, 0.07, 7.35, 0.06, s * 0.17, 0.06, 0.535, accentBrightMat);
    addBox(fin, 0.075, 7.55, 0.075, -s * 0.42, 0.05, 0.48, accentSoftMat);
    addBox(fin, 0.58, 0.16, 0.68, s * 0.36, 4.08, 0.2, matSilver);
    addBox(fin, 0.62, 0.2, 0.7, s * 0.36, -4.12, 0.2, matSilverDeep);
    // Angled shoulder piece
    const shoulder = addBox(fin, 0.28, 2.2, 0.5, s * 0.2, 4.55, -0.02, matSilverDark);
    shoulder.rotation.z = -s * 0.38;

    // Outer fins (outboard of the side panels)
    const outer = new THREE.Group();
    outer.position.set(s * 15.3, 5.55, -8.95);
    outer.rotation.y = -s * 0.3;
    scene.add(outer);

    addBox(outer, 0.66, 8.95, 0.92, 0, 0, -0.22, matSilverDeep).castShadow = true;
    addBox(outer, 0.24, 8.4, 0.56, -s * 0.34, 0.02, 0.12, matSilver);
    addBox(outer, 0.06, 7.7, 0.065, -s * 0.45, 0.02, 0.42, accentSoftMat);
    addBox(outer, 0.95, 0.26, 1.12, -s * 0.12, 4.25, -0.15, matSilver);
    addBox(outer, 0.8, 0.2, 1.0, -s * 0.12, -4.3, -0.15, matSilverDeep);
    const outerShoulder = addBox(outer, 0.24, 2.1, 0.75, -s * 0.06, 4.75, -0.08, matSilverDark);
    outerShoulder.rotation.z = s * 0.3;

    // Far side angled monoliths framing the hall
    const monolith = new THREE.Group();
    monolith.position.set(s * 19.4, 5.0, -6.2);
    monolith.rotation.y = -s * 0.78;
    overhead.add(monolith);
    addBox(monolith, 0.55, 9.6, 3.1, 0, 0, 0, matGraphite);
    addBox(monolith, 0.34, 9.1, 0.8, -s * 0.2, 0, 0.72, matSilverDark);
    addBox(monolith, 0.07, 8.3, 0.07, -s * 0.4, 0.1, 0.72, accentSoftMat);
    addBox(monolith, 0.7, 0.3, 3.3, 0, 4.7, 0, matSilverDeep);
  });

  /* ---------------- Presenters, podium, cameras, audience ---------------- */

  const HOST_Y = STAGE_TOP + 0.008;
  const leftHost = createPresenter({
    suit: 'navy',
    shirt: 'shirt',
    skin: 'skinWarm',
    hair: 'hair',
    pose: 'hostLeft',
    phase: 0.3,
    scale: 1.05,
  });
  leftHost.group.position.set(-3.68, HOST_Y, 1.75);
  leftHost.group.rotation.y = 0.17;
  scene.add(leftHost.group);

  const centerHost = createPresenter({
    suit: 'ivory',
    shirt: 'ivoryLight',
    female: true,
    skin: 'skin',
    hair: 'hairBrown',
    shoes: 'whiteShoe',
    pose: 'hostCenter',
    phase: 2.15,
    scale: 1.05,
  });
  centerHost.group.position.set(0.0, HOST_Y, 2.5);
  centerHost.group.rotation.y = -0.025;
  scene.add(centerHost.group);

  const rightHost = createPresenter({
    suit: 'charcoal',
    shirt: 'darkShirt',
    skin: 'skin',
    hair: 'hair',
    shoes: 'whiteShoe',
    pose: 'hostRight',
    phase: 4.1,
    scale: 1.05,
  });
  rightHost.group.position.set(3.62, HOST_Y, 1.85);
  rightHost.group.rotation.y = -0.17;
  scene.add(rightHost.group);

  refs.presenterList.push(leftHost, centerHost, rightHost);

  const podium = createPodium();
  podium.position.set(-6.9, HOST_Y, 0.9);
  podium.rotation.y = 0.32;
  scene.add(podium);

  // Broadcast cameras + operators guarding the stage front
  const cameraPositions = [
    { x: -10.05, z: 6.9, look: new THREE.Vector3(-0.6, 2.45, -0.5) },
    { x: 10.05, z: 6.9, look: new THREE.Vector3(0.6, 2.45, -0.5) },
  ];
  cameraPositions.forEach((spec, idx) => {
    const rig = createBroadcastCamera();
    rig.position.set(spec.x, 0, spec.z);
    const origin = new THREE.Vector3(spec.x, 1.86, spec.z);
    const dir = new THREE.Vector3().subVectors(spec.look, origin);
    const yaw = Math.atan2(-dir.x, -dir.z);
    const pitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
    rig.rotation.set(pitch, yaw, 0, 'YXZ');
    rig.traverse((o) => {
      if (o.isMesh && o.material === matBlackMetal) o.castShadow = true;
    });
    scene.add(rig);

    // Operator standing just behind the camera, hands on the pan bar.
    const operator = createPresenter({
      suit: 'black',
      shirt: 'black',
      skin: 'skinDeep',
      hair: 'hair',
      pose: 'operator',
      scale: 0.97,
      phase: idx * 2.3 + 0.7,
    });
    const forward = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    operator.group.position
      .set(spec.x, 0, spec.z)
      .addScaledVector(forward, -0.64)
      .addScaledVector(right, 0.26);
    operator.group.rotation.y = yaw + Math.PI;
    scene.add(operator.group);
    refs.presenterList.push(operator);
  });

  const audience = createAudience();
  scene.add(audience);
  refs.audience = audience;

  /* ---------------- Circular lighting truss & overhead rigging ---------------- */

  const RING = { radius: 11.5, y: 10.55, z: 0.1, halfHeight: 0.26, halfWidth: 0.22 };

  const ringGroup = new THREE.Group();
  ringGroup.position.set(0, RING.y, RING.z);
  scene.add(ringGroup);

  // Four chord tubes
  [
    [-RING.halfWidth, -RING.halfHeight],
    [RING.halfWidth, -RING.halfHeight],
    [-RING.halfWidth, RING.halfHeight],
    [RING.halfWidth, RING.halfHeight],
  ].forEach(([dr, dy]) => {
    const chord = addMesh(
      ringGroup,
      new THREE.TorusGeometry(RING.radius + dr, 0.052, 6, 128),
      matBlackMetal,
      0,
      dy,
      0
    );
    chord.rotation.x = Math.PI / 2;
  });

  // Lacing bars
  const ringBars = [];
  const RING_PANELS = 72;
  for (let k = 0; k < RING_PANELS; k++) {
    const a0 = (k / RING_PANELS) * TAU;
    const a1 = ((k + 1) / RING_PANELS) * TAU;
    const s = k % 2 === 0 ? 1 : -1;
    const P = (r, y, a) => new THREE.Vector3(Math.sin(a) * r, y, Math.cos(a) * r);
    // outer face
    ringBars.push([
      P(RING.radius + RING.halfWidth, -s * RING.halfHeight, a0),
      P(RING.radius + RING.halfWidth, s * RING.halfHeight, a1),
    ]);
    // inner face
    ringBars.push([
      P(RING.radius - RING.halfWidth, s * RING.halfHeight, a0),
      P(RING.radius - RING.halfWidth, -s * RING.halfHeight, a1),
    ]);
    // top face
    ringBars.push([
      P(RING.radius - s * RING.halfWidth, RING.halfHeight, a0),
      P(RING.radius + s * RING.halfWidth, RING.halfHeight, a1),
    ]);
    // bottom face
    ringBars.push([
      P(RING.radius + s * RING.halfWidth, -RING.halfHeight, a0),
      P(RING.radius - s * RING.halfWidth, -RING.halfHeight, a1),
    ]);
    // vertical strut every 4th panel
    if (k % 4 === 0) {
      [RING.radius - RING.halfWidth, RING.radius + RING.halfWidth].forEach((r) => {
        ringBars.push([P(r, -RING.halfHeight, a0), P(r, RING.halfHeight, a0)]);
      });
    }
  }
  ringGroup.add(createInstancedBars(ringBars, 0.022, matBlackMetal));

  // Thin light line along the bottom inner chord
  const ringLed = addMesh(
    ringGroup,
    new THREE.TorusGeometry(RING.radius - RING.halfWidth - 0.04, 0.023, 6, 128),
    accentSoftMat,
    0,
    -RING.halfHeight - 0.02,
    0
  );
  ringLed.rotation.x = Math.PI / 2;

  // Suspension cables
  [0, Math.PI / 2, Math.PI, -Math.PI / 2].forEach((a) => {
    const from = new THREE.Vector3(Math.sin(a) * RING.radius, RING.y + RING.halfHeight, Math.cos(a) * RING.radius + RING.z);
    overhead.add(tubeBetween(from, new THREE.Vector3(from.x * 0.86, 16.55, from.z * 0.86), 0.028, matBlackMetal, 6));
  });

  // Overhead straight trusses across the hall
  const trussZ = [-8.5, -1.5, 5.5, 12.5, 19.5];
  const trussBars = [];
  const trussY = 15.0;
  trussZ.forEach((z) => {
    const hw = 0.34;
    [
      [-hw, -hw],
      [hw, -hw],
      [-hw, hw],
      [hw, hw],
    ].forEach(([dx, dy]) => {
      addBox(overhead, 58, 0.075, 0.075, 0, trussY + dy, z + dx, matBlackMetal);
    });
    for (let x = -29; x < 29; x += 2.4) {
      const s = Math.round((x + 29) / 2.4) % 2 === 0 ? 1 : -1;
      trussBars.push([
        new THREE.Vector3(x, trussY - hw, z + s * hw),
        new THREE.Vector3(x + 2.4, trussY - hw, z - s * hw),
      ]);
      trussBars.push([
        new THREE.Vector3(x, trussY + hw, z + s * hw),
        new THREE.Vector3(x + 2.4, trussY + hw, z - s * hw),
      ]);
      if (Math.round((x + 29) / 2.4) % 3 === 0) {
        [-hw, hw].forEach((dx) => {
          trussBars.push([new THREE.Vector3(x, trussY - hw, z + dx), new THREE.Vector3(x, trussY + hw, z + dx)]);
        });
      }
    }
    // Suspension drop rods
    [-18, -6, 6, 18].forEach((x) => {
      overhead.add(tubeBetween(new THREE.Vector3(x, trussY + 0.3, z), new THREE.Vector3(x, 16.5, z), 0.03, matBlackMetal, 6));
    });
  });
  overhead.add(createInstancedBars(trussBars, 0.02, matBlackMetal));

  // Small downlights on the straight trusses (for overhead visual texture)
  const downlightMat = new THREE.MeshBasicMaterial({ color: 0xbfd6ff, toneMapped: false });
  const downlightBody = new THREE.BoxGeometry(0.22, 0.2, 0.22);
  const downlightLens = new THREE.CircleGeometry(0.082, 12);
  trussZ.forEach((z, row) => {
    for (let i = 0; i < 7; i++) {
      const x = -21 + i * 7;
      const isLit = (i + row) % 3 !== 0;
      const g = new THREE.Group();
      g.position.set(x, trussY - 0.52, z);
      g.add(new THREE.Mesh(downlightBody, matBlackMetal));
      g.add(tubeBetween(new THREE.Vector3(0, 0.09, 0), new THREE.Vector3(0, 0.36, 0), 0.025, matBlackMetal, 6));
      if (isLit) {
        const lens = new THREE.Mesh(downlightLens, downlightMat);
        lens.rotation.x = Math.PI / 2;
        lens.position.y = -0.102;
        g.add(lens);
      }
      overhead.add(g);
    }
  });

  /* ---------------- Moving-head fixtures & volumetric beams ---------------- */

  const beamGeo = new THREE.CylinderGeometry(0.045, 1, 1, 28, 8, true);
  beamGeo.translate(0, -0.5, 0);
  refs.beamGeo = beamGeo;

  const FIXTURE_COUNT = 20;
  const beamColors = initialMood.beams;
  const fixtureLensGeo = new THREE.CircleGeometry(0.155, 24);
  const fixtureRingGeo = new THREE.TorusGeometry(0.185, 0.032, 8, 24);

  function fixtureTarget(i, a, pos) {
    const s = Math.sin(a);
    const c = Math.cos(a);
    const pattern = i % 4;
    const wobble = ((i * 7 + 3) % 5) * 0.55;
    const frontness = Math.atan2(s, c);

    // The two fixtures nearest the audience shoot steep beams onto the front deck
    // instead of across the LED wall, keeping the wordmark readable from the front row.
    if (Math.abs(frontness) < 0.38) {
      return new THREE.Vector3(s * 22, 1.1, 5.2);
    }
    if (pattern === 0) {
      // Cross-stage beam reaching the far side
      return new THREE.Vector3(-s * (3.2 + wobble), 1.08, -c * (3.2 + wobble) + 0.35);
    }
    if (pattern === 1) {
      // Inward beam landing on the same side of the deck
      const r = 2.4 + ((i * 5 + 1) % 4) * 0.75;
      return new THREE.Vector3(s * r, 1.1, c * r + 0.3);
    }
    if (pattern === 2) {
      // Outward fan toward the audience / camera
      const r = 19.5 + ((i * 3) % 3) * 1.1;
      return new THREE.Vector3(s * r, 0.35, c * r + 1.5);
    }
    // Long cross beam to the opposite foreground
    const r = 4.4 + ((i * 11 + 2) % 3) * 0.7;
    return new THREE.Vector3(-s * r, 1.06, -c * r + 0.4);
  }

  for (let i = 0; i < FIXTURE_COUNT; i++) {
    const a = (i / FIXTURE_COUNT) * TAU + 0.16;
    const pos = new THREE.Vector3(Math.sin(a) * RING.radius, RING.y - 0.4, Math.cos(a) * RING.radius + RING.z);
    const target = fixtureTarget(i, a, pos);
    const dir = new THREE.Vector3().subVectors(target, pos);
    const len = dir.length();
    dir.normalize();

    const colorHex = beamColors[i % beamColors.length];
    const color = new THREE.Color(colorHex);
    const beamColor = color.clone();
    if (i % beamColors.length === beamColors.length - 1) beamColor.multiplyScalar(0.78);

    // Fixture body
    const fixture = new THREE.Group();
    fixture.position.copy(pos);
    fixture.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    scene.add(fixture);

    addBox(fixture, 0.15, 0.26, 0.15, 0, 0.18, 0, matBlackMetal);
    addBox(fixture, 0.5, 0.055, 0.13, 0, -0.06, 0, matBlackMetal);
    addBox(fixture, 0.065, 0.36, 0.13, -0.235, -0.22, 0, matBlackMetal);
    addBox(fixture, 0.065, 0.36, 0.13, 0.235, -0.22, 0, matBlackMetal);
    const head = addMesh(fixture, new THREE.CylinderGeometry(0.16, 0.2, 0.44, 18), matGraphite, 0, -0.3, 0);
    head.castShadow = false;
    const ringMesh = addMesh(fixture, fixtureRingGeo, matSilverDark, 0, -0.525, 0);
    ringMesh.rotation.x = Math.PI / 2;

    const lensMat = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(1.6), toneMapped: false });
    const lens = addMesh(fixture, fixtureLensGeo, lensMat, 0, -0.535, 0);
    lens.rotation.x = Math.PI / 2;

    const glowMat = new THREE.SpriteMaterial({
      map: getGlowTexture(),
      color: color.clone(),
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
    });
    const glow = new THREE.Sprite(glowMat);
    glow.scale.setScalar(1.8);
    glow.position.set(0, -0.56, 0);
    fixture.add(glow);

    refs.fixtures.push({ group: fixture, lens: lensMat, glow: glowMat, index: i });
    refs.fixtureLenses.push(lensMat);
    refs.fixtureGlows.push(glowMat);

    // Volumetric cone
    const beamMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: beamColor.multiplyScalar(0.85) },
        uOpacity: { value: 0.135 + (i % 3) * 0.018 },
        uTime: { value: 0 },
        uSeed: { value: (i * 0.37) % 1 },
      },
      vertexShader: BEAM_VERT,
      fragmentShader: BEAM_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.copy(pos);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    const endRadius = Math.min(1.5, 0.32 + len * 0.058);
    beam.scale.set(endRadius, len, endRadius);
    beam.renderOrder = 6;
    scene.add(beam);

    refs.beams.push({
      mesh: beam,
      mat: beamMat,
      colorIndex: i % beamColors.length,
      index: i,
      seed: i * 0.37,
      phase: i * 1.31,
    });
  }

  /* ---------------- Physical lighting ---------------- */

  const hemi = new THREE.HemisphereLight(0x8eb8ff, 0x060913, 0.48);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0x22345f, 0.28);
  scene.add(ambient);

  function addSpot(name, { colorIndex = null, color = 0xffffff, intensity, pos, target, angle, penumbra, distance, decay = 2, shadow = false }) {
    const light = new THREE.SpotLight(color, intensity, distance, angle, penumbra, decay);
    light.position.set(...pos);
    light.target.position.set(...target);
    if (shadow) {
      light.castShadow = true;
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.camera.near = 2;
      light.shadow.camera.far = distance;
      light.shadow.bias = -0.0006;
      light.shadow.normalBias = 0.035;
      light.shadow.radius = 3.5;
    }
    scene.add(light, light.target);
    refs.spots[name] = light;
    refs.spotBase[name] = { color: new THREE.Color(color), colorIndex, targetColor: new THREE.Color(color) };
    return light;
  }

  addSpot('keyCenter', {
    colorIndex: 0,
    color: initialMood.spots[0],
    intensity: 1020,
    pos: [0, 14.4, 9.4],
    target: [0, 1.9, -0.35],
    angle: 0.42,
    penumbra: 0.8,
    distance: 42,
    shadow: true,
  });
  addSpot('keyLeft', {
    colorIndex: 1,
    color: initialMood.spots[1],
    intensity: 520,
    pos: [-12.4, 13.0, 6.6],
    target: [-2.2, 1.85, 0.0],
    angle: 0.36,
    penumbra: 0.85,
    distance: 40,
  });
  addSpot('keyRight', {
    colorIndex: 2,
    color: initialMood.spots[2],
    intensity: 520,
    pos: [12.4, 13.0, 6.6],
    target: [2.2, 1.85, 0.0],
    angle: 0.36,
    penumbra: 0.85,
    distance: 40,
  });
  addSpot('backWash', {
    colorIndex: 1,
    color: initialMood.spots[1],
    intensity: 560,
    pos: [0, 8.9, -10.2],
    target: [0, 2.7, 0.5],
    angle: 0.58,
    penumbra: 0.9,
    distance: 34,
  });
  addSpot('frontWash', {
    colorIndex: 0,
    color: initialMood.spots[0],
    intensity: 300,
    pos: [0, 9.4, 20.0],
    target: [0, 1.1, 5.4],
    angle: 0.62,
    penumbra: 1.0,
    distance: 38,
  });
  addSpot('audienceWash', {
    colorIndex: 2,
    color: 0x6d8cff,
    intensity: 900,
    pos: [0, 14.2, 13.5],
    target: [0, 0.4, 17.0],
    angle: 0.85,
    penumbra: 1.0,
    distance: 36,
  });

  // Faint cool uplight inside the circular truss so its lattice and moving heads read against the dark ceiling.
  const ringFill = new THREE.PointLight(0x7fa8ff, 130, 19, 2);
  ringFill.position.set(0, 10.75, 0.2);
  scene.add(ringFill);
  refs.ringFill = ringFill;

  // Soft fill from above the seating so faces and chair edges stay legible in the dark hall.
  const audienceFill = new THREE.PointLight(0x7f9dff, 1500, 36, 2);
  audienceFill.position.set(0, 12.8, 18.5);
  scene.add(audienceFill);
  refs.audienceFill = audienceFill;

  // Colour wash from the side LED panels
  [-1, 1].forEach((s) => {
    const p = new THREE.PointLight(initialMood.ring, 38, 16, 2);
    p.position.set(s * 12.4, 5.2, -4.9);
    scene.add(p);
    refs[`sideWash${s < 0 ? 'Left' : 'Right'}`] = p;
  });

  /* ---------------- Floating dust motes ---------------- */

  const DUST_COUNT = 240;
  const dustPositions = new Float32Array(DUST_COUNT * 3);
  const dustSeeds = new Float32Array(DUST_COUNT);
  for (let i = 0; i < DUST_COUNT; i++) {
    const a = rand() * TAU;
    const r = 2 + rand() * 18;
    dustPositions[i * 3] = Math.cos(a) * r;
    dustPositions[i * 3 + 1] = 0.5 + rand() * 12.5;
    dustPositions[i * 3 + 2] = Math.sin(a) * r * 0.85 + 2;
    dustSeeds[i] = rand();
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = new THREE.PointsMaterial({
    map: getGlowTexture(),
    color: 0x9bcfff,
    size: 0.12,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  scene.add(dust);
  refs.dust = { points: dust, positions: dustPositions, seeds: dustSeeds, count: DUST_COUNT, geo: dustGeo };

  return refs;
}

/* ------------------------------------------------------------------ */
/*  Runtime updates                                                    */
/* ------------------------------------------------------------------ */

const _color = new THREE.Color();
const _target = new THREE.Color();

/** Swap beams, key lights, accent strips and side-panel artwork to a mood. */
export function setVenueMood(refs, moodKey) {
  const mood = MOODS[moodKey] || MOODS.aurora;
  if (!mood) return;
  _target.setHex(mood.ring);

  refs.beams.forEach((b) => {
    const hex = mood.beams[b.colorIndex % mood.beams.length];
    _color.setHex(hex);
    if (b.colorIndex === mood.beams.length - 1) _color.multiplyScalar(0.78);
    b.mat.uniforms.uColor.value.copy(_color).multiplyScalar(0.85);
    const fx = refs.fixtures[b.index];
    if (fx) {
      fx.lens.color.copy(_color).multiplyScalar(1.35);
      fx.glow.color.copy(_color);
    }
  });

  Object.entries(refs.spots).forEach(([name, light]) => {
    const base = refs.spotBase[name];
    if (!base) return;
    const idx = base.colorIndex;
    if (name === 'audienceWash') {
      _color.setHex(mood.beams[0]).lerp(_target, 0.45).lerp(new THREE.Color(0x6d8cff), 0.35);
      light.color.copy(_color);
    } else if (idx !== null && idx !== undefined) {
      light.color.setHex(mood.spots[idx % mood.spots.length]);
    }
  });

  refs.accentMats.forEach(({ mat, base, mix }) => {
    mat.color.copy(base).lerp(_target, mix);
  });
  if (refs.haloMat) {
    refs.haloMat.color.copy(_target);
  }
  if (refs.sideWashLeft) refs.sideWashLeft.color.setHex(mood.ring);
  if (refs.sideWashRight) refs.sideWashRight.color.setHex(mood.ring);

  if (refs.sideMats.length) {
    const tex = createSidePanelTexture(mood.panel);
    refs.sideMats.forEach((m) => {
      m.map = tex;
      m.needsUpdate = true;
    });
  }

  refs.mood = moodKey;
}

/** Per-frame animation for presenters, beams and dust. */
export function updateVenue(refs, t, dt) {
  refs.presenterList.forEach((p) => animatePresenter(p, t));

  refs.beams.forEach((b) => {
    b.mat.uniforms.uTime.value = t;
  });

  if (refs.dust) {
    const { positions, seeds, count, geo } = refs.dust;
    for (let i = 0; i < count; i++) {
      const s = seeds[i];
      positions[i * 3 + 1] += dt * (0.035 + s * 0.055);
      positions[i * 3] += Math.sin(t * 0.18 + s * 31.0) * dt * 0.03;
      if (positions[i * 3 + 1] > 13.2) positions[i * 3 + 1] = 0.4;
    }
    geo.attributes.position.needsUpdate = true;
  }
}

/** Toggle volumetric cones (and fixture flare sprites) on or off. */
export function setBeamsVisible(refs, visible) {
  refs.beams.forEach((b) => {
    b.mesh.visible = visible;
  });
  refs.fixtures.forEach((f) => {
    f.glow.opacity = visible ? 0.62 : 0.3;
  });
}
