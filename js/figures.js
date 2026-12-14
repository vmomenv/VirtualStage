import * as THREE from 'three';
import { TAU, seededRandom, yawToward } from './utils.js';

/* ------------------------------------------------------------------ */
/*  Shared materials                                                   */
/* ------------------------------------------------------------------ */

const std = (color, roughness = 0.65, metalness = 0.0, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });

const MAT = {
  skin: std(0xd7a587, 0.62),
  skinWarm: std(0xc99676, 0.64),
  skinDeep: std(0x9a6a4d, 0.66),
  hair: std(0x0a0a10, 0.52),
  hairBrown: std(0x1d1410, 0.56),
  hairSoft: std(0x241812, 0.6),
  eye: std(0x120e0c, 0.35),
  lip: std(0xa55c5a, 0.55),
  mouth: std(0x7d4544, 0.6),
  shirt: std(0xf1f4fa, 0.68),
  ivory: std(0xdfe1e7, 0.66),
  ivoryLapel: std(0xf4f4f4, 0.48),
  ivoryLight: std(0xffffff, 0.58),
  navy: std(0x0f1930, 0.7),
  navyLapel: std(0x172643, 0.52),
  charcoal: std(0x14161f, 0.68),
  charcoalLapel: std(0x222533, 0.5),
  darkShirt: std(0x1d2538, 0.62),
  black: std(0x07090f, 0.72),
  shoe: std(0x050609, 0.34, 0.25),
  whiteShoe: std(0xd9dde6, 0.5),
  metalDark: std(0x1a1f2e, 0.36, 0.85),
  metalMid: std(0x3b445a, 0.34, 0.88),
  metalLight: std(0xa8b4c8, 0.3, 0.9),
  lens: std(0x050a16, 0.12, 0.6, { emissive: 0x1c3f8f, emissiveIntensity: 0.35 }),
  redLight: new THREE.MeshBasicMaterial({ color: 0xff3b4e, toneMapped: false }),
};

function addMesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

/** Cylinder between two points (used for tripods, trusses and mic arms). */
export function tubeBetween(a, b, radius, material, radialSegments = 8) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, radialSegments), material);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

function polygonMesh(points, material, z = 0) {
  const shape = new THREE.Shape();
  points.forEach(([x, y], i) => (i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y)));
  shape.closePath();
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
  mesh.position.z = z;
  return mesh;
}

/* ------------------------------------------------------------------ */
/*  Presenters                                                         */
/* ------------------------------------------------------------------ */

const POSES = {
  // Left presenter: welcomes the audience with his inner (left) arm.
  hostLeft: {
    left: { out: 1.08, fwd: 0.5, elbowOut: 0.62, elbowFwd: 0.22, handRoll: 0.25 },
    right: { out: 0.16, fwd: 0.14, elbowOut: -0.12, elbowFwd: 1.0, handRoll: 0.1 },
  },
  // Centre presenter: hands gathered gracefully in front.
  hostCenter: {
    left: { out: 0.24, fwd: 0.34, elbowOut: -0.55, elbowFwd: 1.5, handRoll: 0.35 },
    right: { out: 0.24, fwd: 0.34, elbowOut: -0.55, elbowFwd: 1.5, handRoll: 0.35 },
  },
  // Right presenter: opens his inner (right) arm toward the centre.
  hostRight: {
    left: { out: 0.2, fwd: 0.12, elbowOut: 0.18, elbowFwd: 0.55, handRoll: 0.1 },
    right: { out: 1.02, fwd: 0.5, elbowOut: 0.65, elbowFwd: 0.24, handRoll: 0.25 },
  },
  // Camera operator: both hands forward on the pan bar.
  operator: {
    left: { out: 0.22, fwd: 0.95, elbowOut: -0.35, elbowFwd: 1.05, handRoll: 0.2 },
    right: { out: 0.22, fwd: 0.95, elbowOut: -0.35, elbowFwd: 1.05, handRoll: 0.2 },
  },
};

/**
 * Stylised, fully three-dimensional presenter (~1.8 m tall, facing +Z).
 * Returns handles used for subtle idle animation.
 */
export function createPresenter(opts = {}) {
  const {
    suit = 'navy',
    shirt = 'shirt',
    female = false,
    skin = 'skin',
    hair = 'hair',
    pose = 'hostLeft',
    shoes = 'shoe',
    scale = 1,
    phase = 0,
  } = opts;

  const suitMat = MAT[suit] || MAT.navy;
  const lapelMat = MAT[`${suit}Lapel`] || suitMat;
  const shirtMat = MAT[shirt] || MAT.shirt;
  const skinMat = MAT[skin] || MAT.skin;
  const hairMat = MAT[hair] || MAT.hair;
  const shoeMat = MAT[shoes] || MAT.shoe;

  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  /* ---- Feet & legs ---- */
  [-1, 1].forEach((s) => {
    const shoe = addMesh(body, new THREE.CapsuleGeometry(0.055, 0.15, 4, 10), shoeMat, s * 0.1, 0.055, 0.055);
    shoe.rotation.x = Math.PI / 2;
    shoe.scale.set(1, 1, female ? 0.86 : 0.98);
    if (female) {
      addMesh(body, new THREE.CylinderGeometry(0.022, 0.03, 0.09, 8), shoeMat, s * 0.1, 0.05, -0.075);
    }
    const leg = addMesh(body, new THREE.CapsuleGeometry(female ? 0.082 : 0.076, 0.72, 6, 12), suitMat, s * 0.1, 0.52, 0);
    leg.scale.z = female ? 0.92 : 1.0;
    leg.rotation.z = s * 0.016;
  });

  const pelvis = addMesh(body, new THREE.SphereGeometry(0.2, 20, 14), suitMat, 0, 0.96, 0);
  if (female) {
    pelvis.position.y = 0.975;
    pelvis.scale.set(0.9, 0.6, 0.55);
  } else {
    pelvis.scale.set(1.02, 0.7, 0.6);
  }

  /* ---- Tailored torso (lathe profile, flattened front-to-back) ---- */
  const profile = female
    ? [
        [0.132, 0.0],
        [0.138, 0.12],
        [0.15, 0.3],
        [0.168, 0.44],
        [0.19, 0.525],
        [0.168, 0.585],
        [0.1, 0.625],
        [0.0, 0.632],
      ]
    : [
        [0.155, 0.0],
        [0.172, 0.1],
        [0.188, 0.28],
        [0.205, 0.42],
        [0.226, 0.53],
        [0.2, 0.59],
        [0.115, 0.628],
        [0.0, 0.635],
      ];
  const torsoPoints = profile.map(([r, y]) => new THREE.Vector2(r, y));
  const torso = addMesh(body, new THREE.LatheGeometry(torsoPoints, 28), suitMat, 0, 0.93, 0);
  torso.scale.set(1, 1, female ? 0.63 : 0.6);

  // Shirt V
  body.add(
    polygonMesh(
      [
        [-0.084, 1.565],
        [0.084, 1.565],
        [0.0, female ? 1.315 : 1.255],
      ],
      shirtMat,
      0.132
    )
  );
  // Lapels (slim quadrilateral strips framing the V)
  [-1, 1].forEach((s) => {
    body.add(
      polygonMesh(
        [
          [s * 0.09, 1.576],
          [s * 0.03, 1.576],
          [s * 0.008, female ? 1.3 : 1.245],
          [s * 0.112, 1.455],
        ],
        lapelMat,
        0.138
      )
    );
  });
  // Neckline collar
  const collar = addMesh(body, new THREE.TorusGeometry(0.062, 0.018, 8, 20, Math.PI * 1.2), lapelMat, 0, 1.578, 0.025);
  collar.rotation.x = Math.PI / 2 + 0.25;
  collar.rotation.z = Math.PI * 0.9;
  // Jacket button
  if (!female) {
    const btn = addMesh(body, new THREE.SphereGeometry(0.013, 10, 8), lapelMat, 0.0, 1.15, 0.123);
    btn.scale.z = 0.5;
  }

  /* ---- Neck & head group ---- */
  addMesh(body, new THREE.CylinderGeometry(0.052, 0.06, 0.13, 12), skinMat, 0, 1.61, 0);

  const head = new THREE.Group();
  head.position.set(0, 1.61, 0);
  body.add(head);

  // head sphere: center at local y=0.095
  const skull = addMesh(head, new THREE.SphereGeometry(0.105, 26, 20), skinMat, 0, 0.095, 0.004);
  skull.scale.set(0.9, 1.12, 0.95);

  // jaw / chin softness
  const jaw = addMesh(head, new THREE.SphereGeometry(0.07, 18, 14), skinMat, 0, 0.038, 0.028);
  jaw.scale.set(0.95, 0.85, 0.9);

  // ears
  [-1, 1].forEach((s) => {
    const ear = addMesh(head, new THREE.SphereGeometry(0.024, 10, 8), skinMat, s * 0.094, 0.094, -0.004);
    ear.scale.set(0.45, 1, 0.75);
  });

  // nose
  const nose = addMesh(head, new THREE.ConeGeometry(0.019, 0.05, 10), skinMat, 0, 0.08, 0.103);
  nose.rotation.x = Math.PI * 0.58;
  nose.scale.set(0.82, 1, 0.9);

  // eyes & brows
  [-1, 1].forEach((s) => {
    const eye = addMesh(head, new THREE.SphereGeometry(0.0115, 10, 8), MAT.eye, s * 0.034, 0.104, 0.094);
    eye.scale.set(1, 0.72, 0.45);
    const brow = addMesh(head, new THREE.BoxGeometry(0.037, 0.0065, 0.008), hairMat, s * 0.035, 0.128, 0.096);
    brow.rotation.z = s * -0.1;
  });
  // lips
  const lip = addMesh(head, new THREE.SphereGeometry(0.018, 12, 8), female ? MAT.lip : MAT.mouth, 0, 0.036, 0.094);
  lip.scale.set(1.45, 0.3, 0.35);

  // hair
  if (female) {
    const cap = addMesh(head, new THREE.SphereGeometry(0.111, 26, 18, 0, TAU, 0, Math.PI * 0.62), hairMat, 0, 0.11, -0.02);
    cap.rotation.x = -0.36;
    cap.scale.set(0.94, 1.04, 1.0);
    const bun = addMesh(head, new THREE.SphereGeometry(0.09, 18, 14), hairMat, 0, 0.02, -0.075);
    bun.scale.set(1.06, 1.5, 0.62);
    const sideL = addMesh(head, new THREE.CapsuleGeometry(0.027, 0.15, 4, 8), hairMat, -0.083, 0.03, -0.02);
    sideL.rotation.z = -0.08;
    sideL.rotation.x = 0.12;
    const sideR = addMesh(head, new THREE.CapsuleGeometry(0.027, 0.15, 4, 8), hairMat, 0.083, 0.03, -0.02);
    sideR.rotation.z = 0.08;
    sideR.rotation.x = 0.12;
  } else {
    const cap = addMesh(head, new THREE.SphereGeometry(0.111, 26, 18, 0, TAU, 0, Math.PI * 0.58), hairMat, 0, 0.112, -0.016);
    cap.rotation.x = -0.3;
    cap.scale.set(0.94, 1.03, 1.0);
    const back = addMesh(head, new THREE.SphereGeometry(0.095, 18, 14), hairMat, 0, 0.066, -0.042);
    back.scale.set(0.93, 0.95, 0.72);
    // short sideburns
    [-1, 1].forEach((s) => {
      const burn = addMesh(head, new THREE.BoxGeometry(0.016, 0.06, 0.03), hairMat, s * 0.088, 0.1, 0.012);
      burn.rotation.z = s * -0.06;
    });
  }

  /* ---- Arms ---- */
  const arms = {};
  [
    ['left', 1],
    ['right', -1],
  ].forEach(([name, s]) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(s * 0.236, 1.515, 0.0);
    body.add(shoulder);

    const shoulderCap = addMesh(shoulder, new THREE.SphereGeometry(0.077, 16, 12), suitMat, 0, 0, 0);
    shoulderCap.scale.set(1.06, 0.96, 0.92);

    addMesh(shoulder, new THREE.CapsuleGeometry(0.062, 0.24, 6, 12), suitMat, 0, -0.18, 0);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.365, 0);
    shoulder.add(elbow);

    addMesh(elbow, new THREE.SphereGeometry(0.061, 14, 10), suitMat, 0, 0, 0);
    addMesh(elbow, new THREE.CapsuleGeometry(0.053, 0.215, 6, 12), suitMat, 0, -0.155, 0);
    // shirt cuff
    addMesh(elbow, new THREE.CylinderGeometry(0.046, 0.05, 0.065, 12), shirtMat, 0, -0.3, 0);
    // hand
    const hand = addMesh(elbow, new THREE.SphereGeometry(0.052, 14, 10), skinMat, 0, -0.368, 0.0);
    hand.scale.set(0.82, 1.32, 0.56);
    // thumb
    const thumb = addMesh(elbow, new THREE.CapsuleGeometry(0.014, 0.04, 4, 6), skinMat, -s * 0.035, -0.355, 0.014);
    thumb.rotation.z = -s * 0.6;

    arms[name] = { shoulder, elbow, hand, side: s };
  });

  group.scale.setScalar(scale);
  group.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });

  const presenter = { group, body, head, arms, pose, phase, baseY: body.position.y };
  applyPresenterPose(presenter, POSES[pose] || POSES.hostLeft);
  return presenter;
}

function applyPresenterPose(presenter, pose) {
  const { arms } = presenter;
  let side = 1;
  ['left', 'right'].forEach((name) => {
    const p = pose[name];
    const arm = arms[name];
    side = arm.side;
    arm.base = {
      shoulder: { x: -p.fwd, y: 0, z: side * p.out },
      elbow: { x: -p.elbowFwd, y: 0, z: side * p.elbowOut + (p.elbowIn || 0) },
    };
    arm.shoulder.rotation.set(arm.base.shoulder.x, arm.base.shoulder.y, arm.base.shoulder.z);
    arm.elbow.rotation.set(arm.base.elbow.x, arm.base.elbow.y, arm.base.elbow.z);
    arm.hand.rotation.z = p.handRoll || 0;
  });
}

const _euler = new THREE.Euler();

/** Subtle breathing, head turns and hand gestures. */
export function animatePresenter(presenter, t) {
  if (!presenter) return;
  const { body, head, arms, phase, pose } = presenter;
  const isOperator = pose === 'operator';
  const breath = Math.sin(t * 1.35 + phase);
  body.position.y = presenter.baseY + breath * (isOperator ? 0.002 : 0.006);
  if (isOperator) return;

  body.rotation.y = Math.sin(t * 0.55 + phase * 1.7) * 0.035;
  head.rotation.y = Math.sin(t * 0.62 + phase * 1.3) * 0.16 + Math.sin(t * 0.21 + phase) * 0.07;
  head.rotation.x = Math.sin(t * 0.48 + phase * 0.8) * 0.035 + 0.015;

  ['left', 'right'].forEach((name) => {
    const arm = arms[name];
    if (!arm.base) return;
    const sway = Math.sin(t * 0.85 + phase * 1.5 + (name === 'left' ? 0 : 1.7));
    const sway2 = Math.sin(t * 0.7 + phase + (name === 'left' ? 0.7 : 2.3));
    arm.shoulder.rotation.x = arm.base.shoulder.x + sway * 0.035;
    arm.shoulder.rotation.z = arm.base.shoulder.z + sway2 * 0.026;
    arm.elbow.rotation.x = arm.base.elbow.x + sway2 * 0.05;
    arm.elbow.rotation.z = arm.base.elbow.z + sway * 0.04;
  });
}

/* ------------------------------------------------------------------ */
/*  Audience                                                           */
/* ------------------------------------------------------------------ */

/**
 * Three fan-shaped seating blocks with instanced chairs and spectators.
 * Viewed from behind in the front view, and as concentric rows from above.
 */
export function createAudience() {
  const group = new THREE.Group();
  const rand = seededRandom(4831);

  const blocks = [
    { a0: -25.5, a1: 25.5, rows: 9 }, // centre block
    { a0: -71, a1: -33.5, rows: 9 }, // left wing
    { a0: 33.5, a1: 71, rows: 9 }, // right wing
  ];
  const rowRadii = [];
  for (let i = 0; i < 9; i++) rowRadii.push(14.75 + i * 1.1);
  const spacing = 0.8734;

  const seats = [];
  blocks.forEach((block) => {
    const a0 = THREE.MathUtils.degToRad(block.a0);
    const a1 = THREE.MathUtils.degToRad(block.a1);
    rowRadii.forEach((r, row) => {
      const arc = (a1 - a0) * r;
      const n = Math.max(3, Math.floor(arc / spacing));
      const start = a0 + (a1 - a0 - ((n - 1) * spacing) / r) / 2;
      for (let j = 0; j < n; j++) {
        const theta = start + (j * spacing) / r;
        const x = Math.sin(theta) * r;
        const z = Math.cos(theta) * r;
        seats.push({ x, z, yaw: yawToward(x, z), block: blocks.indexOf(block), row, theta, r });
      }
    });
  });

  /* ---- Chairs ---- */
  const cushionGeo = new THREE.BoxGeometry(0.56, 0.12, 0.52);
  cushionGeo.translate(0, 0.47, 0.05);
  const backGeo = new THREE.BoxGeometry(0.56, 0.64, 0.11);
  backGeo.translate(0, 0.83, -0.245);
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x20325a, roughness: 0.54, metalness: 0.2 });
  const cushions = new THREE.InstancedMesh(cushionGeo, seatMat, seats.length);
  const backs = new THREE.InstancedMesh(backGeo, seatMat, seats.length);
  cushions.receiveShadow = false;
  backs.receiveShadow = false;

  const dummy = new THREE.Object3D();
  seats.forEach((seat, i) => {
    dummy.position.set(seat.x, 0, seat.z);
    dummy.rotation.set(0, seat.yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    cushions.setMatrixAt(i, dummy.matrix);
    backs.setMatrixAt(i, dummy.matrix);
  });
  cushions.instanceMatrix.needsUpdate = true;
  backs.instanceMatrix.needsUpdate = true;
  cushions.frustumCulled = false;
  backs.frustumCulled = false;
  group.add(cushions, backs);

  /* ---- Spectators ---- */
  const people = seats.filter(() => rand() < 0.76);

  const torsoGeo = new THREE.CapsuleGeometry(0.158, 0.25, 4, 10);
  torsoGeo.scale(1, 1, 0.64);
  torsoGeo.translate(0, 0.89, -0.02);
  const headGeo = new THREE.SphereGeometry(0.103, 16, 12);
  headGeo.scale(0.92, 1.1, 0.96);
  headGeo.translate(0, 1.275, 0.0);
  const hairGeo = new THREE.SphereGeometry(0.11, 16, 12, 0, TAU, 0, Math.PI * 0.62);
  hairGeo.rotateX(-0.2);
  hairGeo.translate(0, 1.292, -0.014);

  const torsoMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0.02 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.68, metalness: 0.0 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.56, metalness: 0.02 });

  const torsos = new THREE.InstancedMesh(torsoGeo, torsoMat, people.length);
  const heads = new THREE.InstancedMesh(headGeo, headMat, people.length);
  const hairs = new THREE.InstancedMesh(hairGeo, hairMat, people.length);

  const clothPalette = [
    0x182238, 0x202b46, 0x26314a, 0x151c2e, 0x2e3852, 0x3a3f52, 0x4b5064, 0x1d3a5e, 0x37304a, 0x202c3c, 0x5b6274, 0x2d4a6a, 0x6b7285,
  ];
  const skinPalette = [0xd8ad8f, 0xc39676, 0xa97b60, 0x8b5e45, 0xe4bda2, 0x70492f, 0xbf8f74, 0xd2a184];
  const hairPalette = [0x0b0b10, 0x120e0c, 0x1c130e, 0x271b15, 0x0a0c12, 0x32241c, 0x15110f];

  const color = new THREE.Color();
  people.forEach((seat, i) => {
    const yaw = seat.yaw + (rand() - 0.5) * 0.14;
    const scl = 0.93 + rand() * 0.11;
    dummy.position.set(seat.x + (rand() - 0.5) * 0.06, (rand() - 0.5) * 0.025, seat.z + (rand() - 0.5) * 0.06);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(scl, scl, scl);
    dummy.updateMatrix();
    torsos.setMatrixAt(i, dummy.matrix);
    heads.setMatrixAt(i, dummy.matrix);

    // Most spectators keep their hair; a few are bald / wearing beanies.
    if (rand() < 0.9) {
      hairs.setMatrixAt(i, dummy.matrix);
      color.setHex(hairPalette[Math.floor(rand() * hairPalette.length)]).multiplyScalar(0.8 + rand() * 0.35);
      hairs.setColorAt(i, color);
    } else {
      dummy.scale.set(0.0001, 0.0001, 0.0001);
      dummy.updateMatrix();
      hairs.setMatrixAt(i, dummy.matrix);
      dummy.scale.set(scl, scl, scl);
    }

    color.setHex(clothPalette[Math.floor(rand() * clothPalette.length)]).multiplyScalar(1.2 + rand() * 0.4);
    torsos.setColorAt(i, color);

    color.setHex(skinPalette[Math.floor(rand() * skinPalette.length)]).multiplyScalar(0.9 + rand() * 0.22);
    heads.setColorAt(i, color);
  });

  [torsos, heads, hairs].forEach((mesh) => {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  });

  group.userData = { seatCount: seats.length, peopleCount: people.length };
  return group;
}

/* ------------------------------------------------------------------ */
/*  Broadcast cameras                                                  */
/* ------------------------------------------------------------------ */

export function createBroadcastCamera() {
  const rig = new THREE.Group();
  const root = new THREE.Group();
  rig.add(root);

  // Tripod
  const hub = new THREE.Vector3(0, 1.38, 0);
  const legAngles = [Math.PI * 0.5, Math.PI * 0.5 + (2 * Math.PI) / 3, Math.PI * 0.5 - (2 * Math.PI) / 3];
  legAngles.forEach((a, i) => {
    const foot = new THREE.Vector3(Math.cos(a) * (i === 0 ? 0.62 : 0.54), 0.03, Math.sin(a) * (i === 0 ? 0.62 : 0.54));
    const leg = tubeBetween(foot, hub, 0.03, MAT.metalDark, 8);
    root.add(leg);
    const footCap = addMesh(root, new THREE.CylinderGeometry(0.07, 0.09, 0.04, 10), MAT.metalDark, foot.x, 0.02, foot.z);
    footCap.receiveShadow = true;
    // mid brace
    const braceEnd = foot.clone().lerp(hub, 0.55);
    const braceStart = hub.clone().add(new THREE.Vector3(0, -0.65, 0));
    root.add(tubeBetween(braceStart, braceEnd, 0.016, MAT.metalMid, 6));
  });
  root.add(tubeBetween(new THREE.Vector3(0, 0.98, 0), new THREE.Vector3(0, 1.56, 0), 0.035, MAT.metalMid, 10));
  addMesh(root, new THREE.CylinderGeometry(0.14, 0.17, 0.12, 16), MAT.metalDark, 0, 1.48, 0);
  // Spreader plate
  addMesh(root, new THREE.CylinderGeometry(0.2, 0.23, 0.03, 16), MAT.metalDark, 0, 0.78, 0);

  // Pan head + camera body
  const headGroup = new THREE.Group();
  headGroup.position.y = 1.78;
  root.add(headGroup);

  addMesh(headGroup, new THREE.CylinderGeometry(0.1, 0.13, 0.12, 16), MAT.metalDark, 0, -0.05, 0);
  const body = addMesh(headGroup, new THREE.BoxGeometry(0.36, 0.32, 0.64), MAT.metalDark, 0, 0.16, -0.04);
  body.castShadow = true;
  // Shoulder pad / top plate
  addMesh(headGroup, new THREE.BoxGeometry(0.22, 0.055, 0.5), MAT.metalMid, 0, 0.35, -0.06);
  // Handle
  addMesh(headGroup, new THREE.BoxGeometry(0.055, 0.05, 0.42), MAT.metalDark, 0, 0.44, 0.02);
  addMesh(headGroup, new THREE.CylinderGeometry(0.018, 0.018, 0.09, 8), MAT.metalDark, 0, 0.41, 0.19).rotation.x = Math.PI / 2;
  addMesh(headGroup, new THREE.CylinderGeometry(0.018, 0.018, 0.09, 8), MAT.metalDark, 0, 0.41, -0.15).rotation.x = Math.PI / 2;

  // Lens barrel (toward local -Z)
  const lens = addMesh(headGroup, new THREE.CylinderGeometry(0.108, 0.092, 0.42, 24), MAT.metalMid, 0, 0.16, -0.56);
  lens.rotation.x = Math.PI / 2;
  lens.castShadow = true;
  const lensRing = addMesh(headGroup, new THREE.TorusGeometry(0.112, 0.014, 8, 28), MAT.metalLight, 0, 0.16, -0.74);
  // lens is rotated so its axis is Z; torus default axis is Z, no rotation needed
  const glass = addMesh(headGroup, new THREE.CircleGeometry(0.092, 28), MAT.lens, 0, 0.16, -0.775);
  glass.rotation.y = Math.PI;
  // matte box / sunshade
  const matte = addMesh(headGroup, new THREE.BoxGeometry(0.34, 0.3, 0.26), MAT.metalDark, 0, 0.16, -0.88);
  matte.castShadow = true;
  addMesh(headGroup, new THREE.BoxGeometry(0.4, 0.04, 0.3), MAT.metalDark, 0, 0.33, -0.92).rotation.x = 0.14;
  addMesh(headGroup, new THREE.BoxGeometry(0.4, 0.04, 0.3), MAT.metalDark, 0, -0.01, -0.92).rotation.x = -0.14;
  // open front cover frame illusion
  addMesh(headGroup, new THREE.BoxGeometry(0.36, 0.022, 0.04), MAT.metalMid, 0, 0.315, -1.01);
  addMesh(headGroup, new THREE.BoxGeometry(0.36, 0.022, 0.04), MAT.metalMid, 0, 0.005, -1.01);

  // Viewfinder / monitor
  const monitor = new THREE.Group();
  monitor.position.set(0, 0.48, 0.02);
  headGroup.add(monitor);
  addMesh(monitor, new THREE.BoxGeometry(0.34, 0.21, 0.055), MAT.metalDark, 0, 0.02, 0);
  const screen = addMesh(monitor, new THREE.PlaneGeometry(0.29, 0.165), new THREE.MeshBasicMaterial({ color: 0x1a4f9c }), 0, 0.02, 0.03);
  // tiny "feed" bars on the monitor
  addMesh(monitor, new THREE.PlaneGeometry(0.11, 0.02), new THREE.MeshBasicMaterial({ color: 0x9fe8ff }), -0.08, 0.065, 0.032);
  monitor.rotation.x = -0.28;

  // Tally light
  addMesh(headGroup, new THREE.SphereGeometry(0.022, 10, 8), MAT.redLight, 0.115, 0.315, -0.72);

  // Pan handle
  root.add(tubeBetween(new THREE.Vector3(0.16, 1.64, 0.14), new THREE.Vector3(0.26, 1.36, 0.7), 0.022, MAT.metalMid, 8));
  root.add(addMesh(root, new THREE.CylinderGeometry(0.034, 0.034, 0.22, 10), MAT.black, 0.265, 1.33, 0.75));

  // Side port / AV box details on body
  addMesh(headGroup, new THREE.BoxGeometry(0.03, 0.12, 0.2), MAT.metalLight, 0.185, 0.16, -0.08);
  addMesh(headGroup, new THREE.BoxGeometry(0.025, 0.08, 0.12), MAT.metalMid, -0.188, 0.11, 0.04);

  rig.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });

  return rig;
}

/* ------------------------------------------------------------------ */
/*  Podium                                                             */
/* ------------------------------------------------------------------ */

export function createPodium() {
  const group = new THREE.Group();

  // Base
  addMesh(group, new THREE.BoxGeometry(0.74, 0.07, 0.6), MAT.metalDark, 0, 0.035, 0);
  // Column body
  const column = addMesh(group, new THREE.BoxGeometry(0.52, 0.96, 0.38), MAT.metalMid, 0, 0.55, 0);
  column.castShadow = true;
  column.receiveShadow = true;
  // Front panel with logo
  addMesh(group, new THREE.BoxGeometry(0.42, 0.78, 0.022), MAT.metalLight, 0, 0.56, 0.2).castShadow = true;
  // Glowing blue inlay
  const inlayMat = new THREE.MeshBasicMaterial({ color: 0x66d9ff, toneMapped: false });
  addMesh(group, new THREE.BoxGeometry(0.34, 0.014, 0.012), inlayMat, 0, 0.93, 0.215);
  addMesh(group, new THREE.BoxGeometry(0.34, 0.014, 0.012), inlayMat, 0, 0.2, 0.215);
  // Slanted reading top
  const top = addMesh(group, new THREE.BoxGeometry(0.76, 0.055, 0.5), MAT.metalLight, 0, 1.065, 0.02);
  top.rotation.x = -0.34;
  top.castShadow = true;
  // Dark inset on the desk top
  const inset = addMesh(group, new THREE.BoxGeometry(0.54, 0.014, 0.3), MAT.black, 0, 1.091, 0.015);
  inset.rotation.x = -0.34;
  // Small illuminated status strip on the top
  addMesh(group, new THREE.BoxGeometry(0.24, 0.008, 0.02), inlayMat, 0, 1.104, 0.12).rotation.x = -0.34;

  // Microphone
  const micMat = MAT.black;
  const base = new THREE.Vector3(-0.13, 1.12, -0.08);
  const neck1 = new THREE.Vector3(-0.13, 1.34, -0.08);
  const neck2 = new THREE.Vector3(-0.06, 1.42, 0.09);
  group.add(tubeBetween(base, neck1, 0.012, micMat, 6));
  group.add(tubeBetween(neck1, neck2, 0.011, micMat, 6));
  const mic = addMesh(group, new THREE.CapsuleGeometry(0.028, 0.055, 4, 10), micMat, -0.05, 1.44, 0.115);
  mic.rotation.x = 1.15;
  group.traverse((o) => {
    if (o.isMesh && o.material !== inlayMat) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });

  return group;
}
