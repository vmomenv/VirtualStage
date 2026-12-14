import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { VIEWS, VIEW_ORDER, MOODS, MOOD_ORDER, STAGE_TOP } from './config.js';
import { clamp, lerp, easeInOutCubic, easeOutCubic } from './utils.js';
import { createMainScreenTexture } from './earth-screen.js';
import { buildVenue, setVenueMood, updateVenue, setBeamsVisible } from './venue.js';

/* ------------------------------------------------------------------ */
/*  DOM references                                                     */
/* ------------------------------------------------------------------ */

const $ = (sel) => document.querySelector(sel);
const canvas = $('#venue-canvas');
const loader = $('#loader');
const loaderBar = $('#loader-bar');
const loaderPct = $('#loader-pct');
const loaderText = $('#loader-text');
const viewSwitch = $('#view-switch');
const viewButtons = Array.from(document.querySelectorAll('.view-btn'));
const moodButtons = Array.from(document.querySelectorAll('.mood'));
const btnTour = $('#btn-tour');
const btnBeams = $('#btn-beams');
const btnImmersive = $('#btn-immersive');
const btnShowUI = $('#btn-show-ui');
const readoutIndex = $('#view-index');
const readoutName = $('#view-name');
const readoutCn = $('#view-cn');
const toastEl = $('#toast');

const params = new URLSearchParams(window.location.search);
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ------------------------------------------------------------------ */
/*  App state                                                          */
/* ------------------------------------------------------------------ */

const state = {
  view: 'front',
  mood: 'aurora',
  beams: true,
  touring: false,
  uiHidden: false,
  tween: null,
  tourTime: 0,
  ready: false,
  clock: 0,
};

let renderer;
let scene;
let camera;
let controls;
let composer;
let bloomPass;
let refs;
let lastTime = performance.now();
let toastTimer = 0;

const _look = new THREE.Vector3();
const _savedPos = new THREE.Vector3();
const _savedTarget = new THREE.Vector3();
const _desiredPos = new THREE.Vector3();
const _desiredTarget = new THREE.Vector3();
const _tourTarget = new THREE.Vector3(0, 4.25, -3.4);

/* ------------------------------------------------------------------ */
/*  Loader helpers                                                     */
/* ------------------------------------------------------------------ */

const startTime = performance.now();

function setProgress(pct, text) {
  loaderBar.style.width = `${pct}%`;
  loaderPct.textContent = `${pct}%`;
  if (text) loaderText.textContent = text;
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function showFatal(message) {
  loaderText.textContent = message;
  loaderPct.textContent = '!';
  loaderBar.style.background = '#ff5c7a';
  loaderBar.style.width = '100%';
}

/* ------------------------------------------------------------------ */
/*  Toast                                                              */
/* ------------------------------------------------------------------ */

function showToast(message, duration = 1900) {
  if (state.uiHidden) return;
  toastEl.textContent = message;
  toastEl.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('is-visible'), duration);
}

/* ------------------------------------------------------------------ */
/*  View + camera transitions                                          */
/* ------------------------------------------------------------------ */

function getViewPose(name) {
  const view = VIEWS[name] || VIEWS.front;
  const pos = new THREE.Vector3().fromArray(view.pos);
  const target = new THREE.Vector3().fromArray(view.target);
  let fov = view.fov;
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);

  // Portrait screens: widen the lens and pull back a little so the venue still fits.
  if (aspect < 1.2) {
    const squeeze = 1.2 - aspect;
    if (name === 'top') {
      const scale = Math.min(2.35, Math.max(1, 1.46 / aspect));
      pos.y = target.y + (pos.y - target.y) * scale;
    } else {
      fov += squeeze * 14;
      const pull = 1 + squeeze * 0.2;
      pos.sub(target).multiplyScalar(pull).add(target);
    }
  }
  return { pos, target, fov };
}

function updateReadout(viewName) {
  const view = VIEWS[viewName];
  readoutIndex.textContent = view.index;
  readoutName.textContent = view.en;
  readoutCn.textContent = view.cn;
}

function markViewUI(name) {
  state.view = name;
  const idx = Math.max(0, VIEW_ORDER.indexOf(name));
  viewSwitch.style.setProperty('--active', idx);
  viewButtons.forEach((btn) => {
    const active = btn.dataset.view === name;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  document.body.dataset.view = name;
  updateReadout(name);
}

/**
 * OrbitControls keeps its damping momentum in private closures. After a drag, that
 * leftover rotation would nudge the camera off a preset once the tween hands control
 * back, so we deliberately bleed it off while pinning the camera in place.
 */
function flushOrbitInertia() {
  if (!controls) return;
  _savedPos.copy(camera.position);
  _savedTarget.copy(controls.target);
  for (let i = 0; i < 160; i++) {
    camera.position.copy(_savedPos);
    controls.target.copy(_savedTarget);
    controls.update();
  }
  camera.position.copy(_savedPos);
  controls.target.copy(_savedTarget);
  camera.lookAt(_savedTarget);
}

function startCameraTween(name, { duration = 1700, easing = easeInOutCubic } = {}) {
  flushOrbitInertia();
  const pose = getViewPose(name);
  const tw = {
    fromPos: camera.position.clone(),
    fromTarget: controls.target.clone(),
    fromFov: camera.fov,
    toPos: pose.pos,
    toTarget: pose.target,
    toFov: pose.fov,
    start: performance.now(),
    duration: Math.max(1, duration),
    easing,
  };
  state.tween = tw;
  controls.enabled = false;
  if (duration <= 1) {
    finishTween(tw);
    state.tween = null;
    controls.enabled = true;
    controls.update();
  }
}

function finishTween(tw) {
  camera.position.copy(tw.toPos);
  controls.target.copy(tw.toTarget);
  camera.fov = tw.toFov;
  camera.updateProjectionMatrix();
  camera.lookAt(tw.toTarget);
}

function updateTween(now) {
  const tw = state.tween;
  if (!tw) return;
  const t = clamp((now - tw.start) / tw.duration, 0, 1);
  const e = tw.easing(t);
  camera.position.lerpVectors(tw.fromPos, tw.toPos, e);
  _look.lerpVectors(tw.fromTarget, tw.toTarget, e);
  camera.fov = lerp(tw.fromFov, tw.toFov, e);
  camera.updateProjectionMatrix();
  camera.lookAt(_look);
  controls.target.copy(_look);

  if (t >= 1) {
    finishTween(tw);
    state.tween = null;
    if (!state.touring) {
      controls.enabled = true;
      controls.update();
    }
  }
}

function setView(name, { duration = 1700, easing = easeInOutCubic, silent = false } = {}) {
  if (!VIEWS[name]) return;
  if (state.touring) stopTour({ restoreReadout: false });
  markViewUI(name);
  const reduced = prefersReducedMotion ? 1 : duration;
  startCameraTween(name, { duration: reduced, easing });
  if (!silent) {
    const labels = { front: '正视图', side: '侧视图', top: '俯视图', free: '自由视角' };
    showToast(`视角 · ${labels[name]}`, 1300);
  }
}

/* ------------------------------------------------------------------ */
/*  Auto tour                                                          */
/* ------------------------------------------------------------------ */

function setTourButton(active) {
  btnTour.classList.toggle('is-on', active);
  btnTour.setAttribute('aria-pressed', String(active));
}

function startTour() {
  if (state.touring) return;
  if (state.tween) {
    state.tween = null;
  }
  flushOrbitInertia();
  state.touring = true;
  state.tourTime = 0;
  // Keep OrbitControls listening while touring: its `start` event is how a drag or wheel takes over.
  controls.enabled = true;
  markViewUI('free');
  _tourTarget.copy(controls.target);
  setTourButton(true);
  readoutIndex.textContent = '∞';
  readoutName.textContent = 'AUTO TOUR';
  readoutCn.textContent = '自动巡游';
  showToast('自动巡游已开启 · 拖拽画面可接管视角');
}

function stopTour({ restoreReadout = true } = {}) {
  if (!state.touring) return;
  state.touring = false;
  setTourButton(false);
  controls.target.copy(_tourTarget);
  controls.enabled = true;
  if (restoreReadout && state.view === 'free') {
    updateReadout('free');
  }
  controls.update();
}

function toggleTour() {
  if (state.touring) {
    stopTour();
    showToast('已退出自动巡游');
  } else {
    startTour();
  }
}

function updateTour(dt) {
  state.tourTime += dt;
  const t = state.tourTime + 1.4;
  const angle = Math.sin(t * 0.16) * 0.86 + Math.sin(t * 0.071 + 0.4) * 0.1;
  const radius = 27.2 + Math.sin(t * 0.11) * 3.0;
  const rise = 0.5 - 0.5 * Math.cos(t * 0.19);
  const height = 5.7 + rise * 3.1;

  _desiredPos.set(Math.sin(angle) * radius, height, Math.cos(angle) * radius + 1.2);
  _desiredTarget.set(0, 4.25 + Math.sin(t * 0.1) * 0.25, -3.4);

  const k = 1 - Math.exp(-dt * 1.95);
  camera.position.lerp(_desiredPos, k);
  _tourTarget.lerp(_desiredTarget, k);
  camera.fov = lerp(camera.fov, 40, k);
  camera.updateProjectionMatrix();
  camera.lookAt(_tourTarget);
  controls.target.copy(_tourTarget);
}

/* ------------------------------------------------------------------ */
/*  Mood, beams, immersive                                             */
/* ------------------------------------------------------------------ */

function markMoodUI(key) {
  moodButtons.forEach((btn) => {
    const active = btn.dataset.mood === key;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  document.body.dataset.mood = key;
}

function setMood(key, { announce = true } = {}) {
  if (!MOODS[key]) return;
  state.mood = key;
  markMoodUI(key);
  if (refs) setVenueMood(refs, key);
  if (announce) showToast(`灯光氛围 · ${MOODS[key].label} ${MOODS[key].en}`);
}

function cycleMood() {
  const i = MOOD_ORDER.indexOf(state.mood);
  setMood(MOOD_ORDER[(i + 1) % MOOD_ORDER.length]);
}

function toggleBeams() {
  state.beams = !state.beams;
  btnBeams.classList.toggle('is-on', state.beams);
  btnBeams.setAttribute('aria-pressed', String(state.beams));
  if (refs) setBeamsVisible(refs, state.beams);
  showToast(state.beams ? '体积光束 · 已开启' : '体积光束 · 已关闭', 1400);
}

function setImmersive(hidden) {
  if (state.uiHidden === hidden) return;
  state.uiHidden = hidden;
  document.body.classList.toggle('ui-hidden', hidden);
  btnImmersive.classList.toggle('is-on', hidden);
  if (!hidden) showToast('界面已恢复', 1200);
}

/* ------------------------------------------------------------------ */
/*  Renderer, scene and post-processing                                */
/* ------------------------------------------------------------------ */

function createRenderer() {
  const r = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
  r.setPixelRatio(getPixelRatio());
  r.setSize(window.innerWidth, window.innerHeight, false);
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 0.95;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  return r;
}

function getPixelRatio() {
  const dpr = window.devicePixelRatio || 1;
  return Math.min(dpr, window.innerWidth < 800 ? 1.35 : 1.65);
}

function createComposer() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const pr = getPixelRatio();
  const target = new THREE.WebGLRenderTarget(Math.round(w * pr), Math.round(h * pr), {
    type: THREE.HalfFloatType,
    samples: 4,
  });
  const comp = new EffectComposer(renderer, target);
  comp.setPixelRatio(pr);
  comp.setSize(w, h);

  comp.addPass(new RenderPass(scene, camera));
  bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.42, 0.62, 0.84);
  comp.addPass(bloomPass);
  comp.addPass(new OutputPass());
  return comp;
}

function onResize() {
  if (!renderer) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const pr = getPixelRatio();
  renderer.setPixelRatio(pr);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(pr);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  // If a static view is active and isn't being dragged, re-frame it smoothly for the new aspect.
  if (state.ready && !state.touring && !state.tween && ['front', 'side', 'top'].includes(state.view)) {
    startCameraTween(state.view, { duration: 500, easing: easeOutCubic });
  }
}

/* ------------------------------------------------------------------ */
/*  Event wiring                                                       */
/* ------------------------------------------------------------------ */

function bindUI() {
  viewButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      setView(btn.dataset.view);
      btn.blur();
    });
  });

  moodButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.mood === state.mood) return;
      setMood(btn.dataset.mood);
      btn.blur();
    });
  });

  btnTour.addEventListener('click', () => {
    toggleTour();
    btnTour.blur();
  });
  btnBeams.addEventListener('click', () => {
    toggleBeams();
    btnBeams.blur();
  });
  btnImmersive.addEventListener('click', () => {
    setImmersive(true);
  });
  btnShowUI.addEventListener('click', () => {
    setImmersive(false);
  });

  controls.addEventListener('start', () => {
    if (!state.ready) return;
    if (state.touring) stopTour({ restoreReadout: true });
    if (state.view !== 'free') markViewUI('free');
  });

  canvas.addEventListener('dblclick', () => {
    if (!state.ready || state.touring) return;
    setView(state.view, { silent: true, duration: 1200 });
  });

  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => window.setTimeout(onResize, 250));

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) lastTime = performance.now();
  });

  window.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const tag = (event.target && event.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const key = event.key.toLowerCase();
    if (key === '1' || key === '2' || key === '3' || key === '4') {
      setView(VIEW_ORDER[Number(key) - 1]);
    } else if (key === 'a') {
      toggleTour();
    } else if (key === 'b') {
      toggleBeams();
    } else if (key === 'l') {
      cycleMood();
    } else if (key === 'h') {
      setImmersive(!state.uiHidden);
    } else if (key === 'escape') {
      if (state.uiHidden) setImmersive(false);
      else if (state.touring) {
        stopTour();
        showToast('已退出自动巡游', 1300);
      }
    }
  });
}

/* ------------------------------------------------------------------ */
/*  Animation loop                                                     */
/* ------------------------------------------------------------------ */

function animate(now) {
  requestAnimationFrame(animate);

  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;
  state.clock += dt;

  if (state.tween) {
    updateTween(now);
  } else if (state.touring) {
    updateTour(dt);
  } else {
    controls.update();
  }

  if (refs) {
    // Aerial cutaway: hide the hall ceiling / straight trusses when flying high above the rig.
    if (refs.overhead) {
      const highView = camera.position.y > 23.5;
      if (refs.overhead.visible === highView) refs.overhead.visible = !highView;
      if (refs.topDeck) refs.topDeck.visible = !highView;
      if (refs.baseDeck) refs.baseDeck.visible = highView;
    }
    updateVenue(refs, state.clock, dt);
    // Very gentle pulse on the LED wall so the venue feels alive.
    if (refs.screenMat) {
      refs.screenMat.color.setScalar(0.975 + Math.sin(state.clock * 0.9) * 0.012);
    }
    if (refs.beamGeo) {
      // keep unused reference alive for tooling/diagnostics
    }
  }

  composer.render();
}

/* ------------------------------------------------------------------ */
/*  Boot                                                               */
/* ------------------------------------------------------------------ */

async function init() {
  try {
    renderer = createRenderer();
  } catch (err) {
    console.error(err);
    showFatal('当前浏览器无法初始化 WebGL，请开启硬件加速后重试');
    return;
  }

  setProgress(8, '正在点亮舞台');
  await nextFrame();

  // Fonts must be ready before we paint the LED wall canvas.
  try {
    await Promise.all([
      document.fonts.load('800 158px Sora'),
      document.fonts.load('600 39px Manrope'),
      document.fonts.ready,
    ]);
  } catch (err) {
    console.warn('Font preload failed, falling back to system fonts.', err);
  }

  setProgress(22, '正在绘制星空巨幕');
  await nextFrame();

  let screenTexture;
  try {
    screenTexture = await createMainScreenTexture();
  } catch (err) {
    console.error(err);
    showFatal('星空主屏贴图加载失败，请检查 assets 目录');
    return;
  }
  setProgress(48, '正在搭建环形舞台');
  await nextFrame();

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.1, 260);
  camera.position.set(0, 5.7, 29.8);

  // Venue construction is synchronous; yield once more so the progress bar paints.
  refs = buildVenue({ renderer, screenTexture });
  scene = refs.scene; // buildVenue owns the populated Three.js scene
  setProgress(74, '正在布置观众席与灯光桁架');
  await nextFrame();

  // Controls
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.rotateSpeed = 0.52;
  controls.zoomSpeed = 0.72;
  controls.panSpeed = 0.75;
  controls.screenSpacePanning = true;
  controls.minDistance = 6.5;
  controls.maxDistance = 120;
  controls.minPolarAngle = 0;
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.target.set(0, 4.45, -4.5);
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.PAN,
  };
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  controls.update();
  controls.enabled = false; // enabled once the intro flight completes

  composer = createComposer();

  const initialMood = MOODS[params.get('mood')] ? params.get('mood') : 'aurora';
  const initialView = VIEWS[params.get('view')] ? params.get('view') : 'front';
  markMoodUI(initialMood);
  state.mood = initialMood;
  setVenueMood(refs, initialMood);
  markViewUI(initialView);

  bindUI();

  setProgress(88, '正在校准灯光矩阵');
  await nextFrame();

  // Warm up shader compilation before revealing the scene.
  try {
    updateVenue(refs, 0, 0.016);
    composer.render();
  } catch (err) {
    console.error(err);
  }
  setProgress(100, '准备就绪');
  await nextFrame();

  // Expose a small debug surface for tooling and advanced scene exploration.
  window.__venue = {
    state,
    refs,
    camera,
    scene,
    renderer,
    controls,
    composer,
    get bloom() {
      return bloomPass;
    },
    setView,
    setMood,
    toggleBeams,
    toggleTour,
    setImmersive,
  };

  // Keep the loader on screen long enough to feel deliberate, then reveal.
  const minShow = prefersReducedMotion ? 150 : 1150;
  const elapsed = performance.now() - startTime;
  if (elapsed < minShow) await new Promise((resolve) => setTimeout(resolve, minShow - elapsed));
  await nextFrame();

  // Intro flight: starts slightly wider and settles into the chosen view.
  state.ready = true;
  camera.position.set(0, 5.9, 30.6);
  controls.target.set(0, 4.45, -4.5);
  camera.fov = 41;
  camera.updateProjectionMatrix();
  camera.lookAt(controls.target);

  loader.classList.add('is-done');
  document.body.classList.add('ready');

  if (params.get('ui') === '0') {
    document.body.classList.add('ui-hidden');
    state.uiHidden = true;
  }

  startCameraTween(initialView, {
    duration: prefersReducedMotion ? 1 : 2500,
    easing: easeInOutCubic,
  });

  window.setTimeout(() => {
    if (loader.parentNode) loader.parentNode.removeChild(loader);
  }, 1700);

  lastTime = performance.now();
  requestAnimationFrame(animate);
}

init().catch((err) => {
  console.error(err);
  showFatal('会场加载出现异常，请刷新页面重试');
});
