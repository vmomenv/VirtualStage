import * as THREE from 'three';
import {
  TAU,
  makeCanvas,
  seededRandom,
  traceLemniscate,
  setupTexture,
} from './utils.js';

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`无法加载贴图: ${src}`));
    img.src = src;
  });
}

/* ------------------------------------------------------------------ */
/*  Earth horizon backdrop (rendered once to an offscreen WebGL canvas) */
/* ------------------------------------------------------------------ */

const EARTH_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vUv = uv;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPosW = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const EARTH_FRAG = /* glsl */ `
  uniform sampler2D dayMap;
  uniform sampler2D nightMap;
  uniform sampler2D specMap;
  uniform vec3 sunDir;
  uniform vec3 dayTint;
  uniform vec3 atmosColor;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vPosW;

  void main() {
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(cameraPosition - vPosW);
    float ndl = dot(N, sunDir);
    float dayMix = smoothstep(-0.12, 0.4, ndl);

    vec3 day = texture2D(dayMap, vUv).rgb;
    vec3 night = texture2D(nightMap, vUv).rgb;
    float lights = dot(night, vec3(0.3333));
    vec3 nightCol = day * 0.05 + vec3(1.0, 0.66, 0.34) * pow(lights, 1.25) * 1.8;

    float lit = smoothstep(-0.06, 0.62, ndl);
    vec3 dayCol = day * (0.28 + 1.05 * lit) * dayTint;

    // Warm scattering along the day/night terminator.
    float term = smoothstep(-0.12, 0.12, ndl) * (1.0 - smoothstep(0.08, 0.46, ndl));
    dayCol += vec3(1.0, 0.45, 0.2) * term * 0.2 * (0.35 + day.r);

    vec3 col = mix(nightCol, dayCol, dayMix);

    // Sun glint on the oceans.
    float spec = texture2D(specMap, vUv).r;
    vec3 H = normalize(sunDir + V);
    float specular = pow(max(dot(N, H), 0.0), 46.0) * spec * 0.75 * dayMix;
    col += vec3(0.55, 0.78, 1.0) * specular;

    // Atmospheric scattering + blue rim near the limb.
    float rim = pow(1.0 - max(dot(N, V), 0.0), 2.6);
    float sunRim = smoothstep(-0.3, 0.55, ndl);
    col += atmosColor * rim * (0.5 + 1.65 * sunRim);
    col += atmosColor * 0.045;

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const CLOUD_FRAG = /* glsl */ `
  uniform sampler2D cloudMap;
  uniform vec3 sunDir;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vPosW;

  void main() {
    vec4 c = texture2D(cloudMap, vUv);
    float cover = smoothstep(0.08, 0.72, c.a);
    vec3 N = normalize(vNormalW);
    float ndl = dot(N, sunDir);
    float lit = smoothstep(-0.22, 0.46, ndl);
    vec3 col = mix(vec3(0.08, 0.17, 0.42), vec3(0.9, 0.96, 1.0), lit);
    float alpha = cover * (0.28 + 0.72 * lit) * 0.92;
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const ATMOS_VERT = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPosW = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const ATMOS_FRAG = /* glsl */ `
  uniform vec3 sunDir;
  uniform vec3 glowColor;
  uniform vec3 coreColor;
  varying vec3 vNormalW;
  varying vec3 vPosW;

  void main() {
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(cameraPosition - vPosW);
    float rim = pow(clamp(1.0 - abs(dot(N, V)), 0.0, 1.0), 2.35);
    float lit = smoothstep(-0.28, 0.42, dot(N, sunDir));
    vec3 col = mix(glowColor, coreColor, pow(lit, 1.5));
    float strength = rim * (0.35 + lit * 1.2);
    gl_FragColor = vec4(col * strength, strength);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function paintStarsAndSpace(ctx, W, H, rand) {
  // Deep-space gradient
  const space = ctx.createLinearGradient(0, 0, 0, H);
  space.addColorStop(0, '#01020a');
  space.addColorStop(0.38, '#030a24');
  space.addColorStop(0.68, '#061538');
  space.addColorStop(1, '#071a46');
  ctx.fillStyle = space;
  ctx.fillRect(0, 0, W, H);

  // Nebular colour washes
  ctx.save();
  ctx.globalCompositeOperation = 'screen';

  const glowR = ctx.createRadialGradient(W * 0.72, H * 0.5, 0, W * 0.72, H * 0.5, W * 0.52);
  glowR.addColorStop(0, 'rgba(46, 112, 255, 0.42)');
  glowR.addColorStop(0.42, 'rgba(34, 82, 221, 0.17)');
  glowR.addColorStop(1, 'rgba(10, 20, 70, 0)');
  ctx.fillStyle = glowR;
  ctx.fillRect(0, 0, W, H);

  const glowL = ctx.createRadialGradient(W * 0.16, H * 0.34, 0, W * 0.16, H * 0.34, W * 0.36);
  glowL.addColorStop(0, 'rgba(88, 62, 230, 0.25)');
  glowL.addColorStop(0.55, 'rgba(52, 40, 165, 0.08)');
  glowL.addColorStop(1, 'rgba(20, 20, 80, 0)');
  ctx.fillStyle = glowL;
  ctx.fillRect(0, 0, W, H);

  // Soft diagonal milky band
  const band = ctx.createLinearGradient(W * 0.1, 0, W * 0.9, H * 0.85);
  band.addColorStop(0, 'rgba(80, 120, 255, 0)');
  band.addColorStop(0.44, 'rgba(80, 130, 255, 0.08)');
  band.addColorStop(0.52, 'rgba(160, 190, 255, 0.1)');
  band.addColorStop(0.62, 'rgba(80, 120, 255, 0.04)');
  band.addColorStop(1, 'rgba(80, 120, 255, 0)');
  ctx.fillStyle = band;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // Stars — denser in the upper half, sparse near the horizon
  const palette = ['#ffffff', '#d7e6ff', '#b5ceff', '#fff2dc', '#c9c2ff', '#9fc6ff'];
  const count = 560;
  for (let i = 0; i < count; i++) {
    const x = rand() * W;
    const y = Math.pow(rand(), 1.25) * H * 0.72;
    const big = rand();
    const r = big > 0.965 ? 2.1 + rand() * 1.5 : big > 0.82 ? 1.2 + rand() * 0.9 : 0.45 + rand() * 0.75;
    const alpha = (0.28 + rand() * 0.72) * (1 - Math.pow(y / H / 0.85, 2.2));
    const color = palette[Math.floor(rand() * palette.length)];

    ctx.save();
    ctx.globalAlpha = Math.max(0.05, alpha);
    if (r > 1.8) {
      const halo = ctx.createRadialGradient(x, y, 0, x, y, r * 7);
      halo.addColorStop(0, 'rgba(190, 220, 255, 0.55)');
      halo.addColorStop(0.35, 'rgba(120, 170, 255, 0.16)');
      halo.addColorStop(1, 'rgba(80, 120, 255, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(x, y, r * 7, 0, TAU);
      ctx.fill();
      // subtle diffraction cross on the brightest stars
      ctx.strokeStyle = 'rgba(200, 225, 255, 0.35)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x - r * 5, y);
      ctx.lineTo(x + r * 5, y);
      ctx.moveTo(x, y - r * 5);
      ctx.lineTo(x, y + r * 5);
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  // Fine dusting of faint stars
  for (let i = 0; i < 900; i++) {
    const x = rand() * W;
    const y = Math.pow(rand(), 1.15) * H * 0.7;
    const s = 0.5 + rand() * 1.1;
    ctx.fillStyle = `rgba(${170 + Math.floor(rand() * 70)}, ${195 + Math.floor(rand() * 50)}, 255, ${0.1 + rand() * 0.35})`;
    ctx.fillRect(x, y, s, s);
  }
}

function paintTitleOverlay(ctx, W, H) {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  // Main wordmark
  const title = 'VirtualStage';
  const titleSize = 158;
  ctx.font = `800 ${titleSize}px Sora, "Manrope", sans-serif`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '-4px';
  ctx.shadowColor = 'rgba(92, 172, 255, 0.95)';
  ctx.shadowBlur = 46;
  ctx.fillStyle = 'rgba(238, 247, 255, 0.98)';
  ctx.fillText(title, W / 2, 308);
  ctx.shadowBlur = 7;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(title, W / 2, 308);

  // Subtitle
  const sub = 'Connect  ·  Present  ·  Inspire';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '2.5px';
  ctx.font = '600 39px Manrope, Sora, sans-serif';
  ctx.shadowColor = 'rgba(80, 160, 255, 0.9)';
  ctx.shadowBlur = 22;
  ctx.fillStyle = 'rgba(224, 239, 255, 0.94)';
  ctx.fillText(sub, W / 2, 380);

  // Tiny eyebrow pill above the title
  if ('letterSpacing' in ctx) ctx.letterSpacing = '6px';
  ctx.font = '600 21px Sora, sans-serif';
  ctx.shadowBlur = 14;
  ctx.fillStyle = 'rgba(170, 214, 255, 0.82)';
  ctx.fillText('GLOBAL KEYNOTE  ·  2026', W / 2, 126);

  // Underline accent
  const lineGrad = ctx.createLinearGradient(W / 2 - 150, 0, W / 2 + 150, 0);
  lineGrad.addColorStop(0, 'rgba(95, 220, 255, 0)');
  lineGrad.addColorStop(0.5, 'rgba(130, 225, 255, 0.85)');
  lineGrad.addColorStop(1, 'rgba(95, 220, 255, 0)');
  ctx.shadowBlur = 12;
  ctx.shadowColor = 'rgba(80, 190, 255, 0.8)';
  ctx.fillStyle = lineGrad;
  ctx.fillRect(W / 2 - 150, 408, 300, 2.5);

  ctx.restore();
}

function paintHorizonHaze(ctx, W, H) {
  ctx.save();
  ctx.globalCompositeOperation = 'screen';

  // Cool haze hugging the horizon
  const haze = ctx.createLinearGradient(0, H * 0.36, 0, H);
  haze.addColorStop(0, 'rgba(46, 112, 255, 0)');
  haze.addColorStop(0.4, 'rgba(52, 128, 255, 0.2)');
  haze.addColorStop(0.75, 'rgba(20, 62, 190, 0.16)');
  haze.addColorStop(1, 'rgba(6, 18, 70, 0.24)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, H * 0.3, W, H * 0.7);

  // Sunrise bloom on the right side of the limb
  const bloom = ctx.createRadialGradient(W * 0.7, H * 0.47, 0, W * 0.7, H * 0.47, W * 0.46);
  bloom.addColorStop(0, 'rgba(80, 165, 255, 0.5)');
  bloom.addColorStop(0.28, 'rgba(54, 118, 255, 0.24)');
  bloom.addColorStop(1, 'rgba(20, 50, 160, 0)');
  ctx.fillStyle = bloom;
  ctx.fillRect(0, 0, W, H);

  // Dark vignette to keep the title crisp
  const topShade = ctx.createLinearGradient(0, 0, 0, H * 0.42);
  topShade.addColorStop(0, 'rgba(1, 3, 12, 0.5)');
  topShade.addColorStop(1, 'rgba(1, 3, 12, 0)');
  ctx.fillStyle = topShade;
  ctx.fillRect(0, 0, W, H * 0.42);

  ctx.restore();

  // Vignette edges (normal blend)
  const edge = ctx.createRadialGradient(W / 2, H * 0.5, H * 0.35, W / 2, H * 0.5, W * 0.62);
  edge.addColorStop(0, 'rgba(0, 0, 0, 0)');
  edge.addColorStop(1, 'rgba(0, 2, 12, 0.55)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, W, H);
}

async function renderEarthBackdrop() {
  const [dayImg, nightImg, specImg, cloudImg] = await Promise.all([
    loadImage('./assets/earth_atmos_4096.jpg'),
    loadImage('./assets/earth_lights_2048.png'),
    loadImage('./assets/earth_specular_2048.jpg'),
    loadImage('./assets/earth_clouds_2048.png'),
  ]);

  const W = 2048;
  const H = 1024;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const gl = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  gl.setPixelRatio(1);
  gl.setSize(W, H, false);
  gl.outputColorSpace = THREE.SRGBColorSpace;
  gl.toneMapping = THREE.ACESFilmicToneMapping;
  gl.toneMappingExposure = 1.12;
  gl.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, W / H, 0.1, 200);
  camera.position.set(0, 4.0, 23);
  camera.lookAt(0, 3.75, 0);

  const dayTex = setupTexture(new THREE.Texture(dayImg), { srgb: true, anisotropy: 8 });
  dayTex.needsUpdate = true;
  const nightTex = setupTexture(new THREE.Texture(nightImg), { srgb: true, anisotropy: 8 });
  nightTex.needsUpdate = true;
  const specTex = setupTexture(new THREE.Texture(specImg), { srgb: false, anisotropy: 8 });
  specTex.needsUpdate = true;
  const cloudTex = setupTexture(new THREE.Texture(cloudImg), { srgb: false, anisotropy: 8 });
  cloudTex.needsUpdate = true;

  const sunDir = new THREE.Vector3(0.62, 0.24, 0.75).normalize();
  const earthCenter = new THREE.Vector3(0, -8.2, 0);
  const earthRadius = 10.5;

  const earth = new THREE.Mesh(
    new THREE.SphereGeometry(earthRadius, 144, 96),
    new THREE.ShaderMaterial({
      uniforms: {
        dayMap: { value: dayTex },
        nightMap: { value: nightTex },
        specMap: { value: specTex },
        sunDir: { value: sunDir },
        dayTint: { value: new THREE.Color(0xbfe0ff) },
        atmosColor: { value: new THREE.Color(0x3f8dff) },
      },
      vertexShader: EARTH_VERT,
      fragmentShader: EARTH_FRAG,
    })
  );
  earth.position.copy(earthCenter);
  earth.rotation.y = -1.08;
  earth.rotation.z = 0.16;
  scene.add(earth);

  const clouds = new THREE.Mesh(
    new THREE.SphereGeometry(earthRadius * 1.004, 128, 80),
    new THREE.ShaderMaterial({
      uniforms: {
        cloudMap: { value: cloudTex },
        sunDir: { value: sunDir },
      },
      vertexShader: EARTH_VERT,
      fragmentShader: CLOUD_FRAG,
      transparent: true,
      depthWrite: false,
    })
  );
  clouds.position.copy(earthCenter);
  clouds.rotation.y = earth.rotation.y + 0.32;
  clouds.rotation.z = 0.16;
  clouds.renderOrder = 1;
  scene.add(clouds);

  const atmosphere = new THREE.Mesh(
    new THREE.SphereGeometry(earthRadius * 1.05, 128, 80),
    new THREE.ShaderMaterial({
      uniforms: {
        sunDir: { value: sunDir },
        glowColor: { value: new THREE.Color(0x1e50ff) },
        coreColor: { value: new THREE.Color(0x9fe9ff) },
      },
      vertexShader: ATMOS_VERT,
      fragmentShader: ATMOS_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.BackSide,
    })
  );
  atmosphere.position.copy(earthCenter);
  atmosphere.renderOrder = 2;
  scene.add(atmosphere);

  gl.render(scene, camera);

  // Composite in 2D: space → Earth → atmosphere haze → typography.
  const { canvas: outCanvas, ctx } = makeCanvas(W, H);
  const rand = seededRandom(20260418);
  paintStarsAndSpace(ctx, W, H, rand);
  ctx.drawImage(gl.domElement, 0, 0, W, H);
  paintHorizonHaze(ctx, W, H);
  paintTitleOverlay(ctx, W, H);

  // Tear down the offscreen renderer and temporary textures.
  scene.traverse((obj) => {
    if (obj.isMesh) {
      obj.geometry.dispose();
      obj.material.dispose();
    }
  });
  [dayTex, nightTex, specTex, cloudTex].forEach((t) => t.dispose());
  gl.dispose();
  gl.forceContextLoss();

  const texture = new THREE.CanvasTexture(outCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  // The LED wall is a concave cylinder rendered from the inside: mirror U so text reads correctly.
  texture.wrapS = THREE.RepeatWrapping;
  texture.repeat.x = -1;
  texture.offset.x = 1;
  texture.needsUpdate = true;
  return texture;
}

export async function createMainScreenTexture() {
  return renderEarthBackdrop();
}

/* ------------------------------------------------------------------ */
/*  Side LED panels                                                    */
/* ------------------------------------------------------------------ */

const sideCache = new Map();

export function createSidePanelTexture(theme) {
  const key = `${theme.top}-${theme.mid}-${theme.low}`;
  if (sideCache.has(key)) return sideCache.get(key);

  const W = 768;
  const H = 1152;
  const { canvas, ctx } = makeCanvas(W, H);
  const rand = seededRandom(7719);

  // Vibrant vertical gradient
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, theme.top);
  bg.addColorStop(0.38, theme.mid);
  bg.addColorStop(0.78, theme.low);
  bg.addColorStop(1, theme.mid);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Central radial spotlight
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const halo = ctx.createRadialGradient(W * 0.5, H * 0.46, 0, W * 0.5, H * 0.46, W * 0.78);
  halo.addColorStop(0, 'rgba(180, 235, 255, 0.62)');
  halo.addColorStop(0.34, 'rgba(70, 150, 255, 0.34)');
  halo.addColorStop(0.72, 'rgba(20, 60, 200, 0.1)');
  halo.addColorStop(1, 'rgba(0, 10, 60, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);

  // Diagonal light shafts
  const shaft = ctx.createLinearGradient(0, 0, W, H);
  shaft.addColorStop(0.1, 'rgba(255,255,255,0)');
  shaft.addColorStop(0.3, 'rgba(160, 225, 255, 0.14)');
  shaft.addColorStop(0.45, 'rgba(255,255,255,0)');
  shaft.addColorStop(0.62, 'rgba(160, 225, 255, 0.1)');
  shaft.addColorStop(0.8, 'rgba(255,255,255,0)');
  ctx.fillStyle = shaft;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // Faint technical grid
  ctx.save();
  ctx.strokeStyle = 'rgba(190, 228, 255, 0.055)';
  ctx.lineWidth = 1;
  const step = 48;
  for (let x = step; x < W; x += step) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, H);
    ctx.stroke();
  }
  for (let y = step; y < H; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(W, y + 0.5);
    ctx.stroke();
  }
  // Crosshair ticks
  ctx.strokeStyle = 'rgba(210, 238, 255, 0.18)';
  for (let x = step * 2; x < W; x += step * 2) {
    for (let y = step * 2; y < H; y += step * 2) {
      ctx.beginPath();
      ctx.moveTo(x - 4, y + 0.5);
      ctx.lineTo(x + 4, y + 0.5);
      ctx.moveTo(x + 0.5, y - 4);
      ctx.lineTo(x + 0.5, y + 4);
      ctx.stroke();
    }
  }
  ctx.restore();

  // Bokeh particles
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < 46; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const r = 3 + rand() * 16;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(200, 240, 255, ${0.12 + rand() * 0.22})`);
    g.addColorStop(1, 'rgba(140, 210, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  // Stars
  for (let i = 0; i < 150; i++) {
    const x = rand() * W;
    const y = rand() * H;
    ctx.fillStyle = `rgba(220, 242, 255, ${0.2 + rand() * 0.55})`;
    const s = 0.7 + rand() * 1.6;
    ctx.fillRect(x, y, s, s);
  }

  // Orbit rings around the logo
  const cx = W / 2;
  const cy = H * 0.455;
  ctx.save();
  ctx.strokeStyle = 'rgba(200, 235, 255, 0.2)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, 214, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(200, 238, 255, 0.42)';
  ctx.lineWidth = 3;
  for (let i = 0; i < 3; i++) {
    const start = -0.9 + i * 2.1;
    ctx.beginPath();
    ctx.arc(cx, cy, 214, start, start + 0.42);
    ctx.stroke();
  }
  // Dotted inner orbit
  ctx.fillStyle = 'rgba(220, 244, 255, 0.33)';
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * TAU;
    if (i % 4 === 0) continue;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * 250, cy + Math.sin(a) * 250, 1.8, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  // Lemniscate logo
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const logoGrad = ctx.createLinearGradient(cx - 190, cy - 90, cx + 190, cy + 90);
  logoGrad.addColorStop(0, '#ffffff');
  logoGrad.addColorStop(0.35, theme.ink);
  logoGrad.addColorStop(0.72, theme.glow);
  logoGrad.addColorStop(1, '#ffffff');

  ctx.shadowColor = theme.glow;
  ctx.shadowBlur = 42;
  ctx.strokeStyle = logoGrad;
  ctx.lineWidth = 36;
  traceLemniscate(ctx, cx, cy, 300, 190);
  ctx.stroke();

  ctx.shadowBlur = 10;
  ctx.lineWidth = 32;
  traceLemniscate(ctx, cx, cy, 300, 190);
  ctx.stroke();

  // Gloss highlight along the top edge of the mark
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 5;
  ctx.translate(0, -9);
  traceLemniscate(ctx, cx, cy, 300, 190);
  ctx.stroke();
  ctx.restore();

  // Typography
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = 'rgba(120, 210, 255, 0.8)';
  ctx.shadowBlur = 22;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '8px';
  ctx.font = '700 38px Sora, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText('VIRTUALSTAGE', cx + 4, H * 0.685);

  if ('letterSpacing' in ctx) ctx.letterSpacing = '6px';
  ctx.shadowBlur = 10;
  ctx.font = '600 18px Manrope, Sora, sans-serif';
  ctx.fillStyle = 'rgba(222, 243, 255, 0.86)';
  ctx.fillText('IMMERSIVE KEYNOTE', cx + 3, H * 0.715);

  // Divider
  const line = ctx.createLinearGradient(cx - 130, 0, cx + 130, 0);
  line.addColorStop(0, 'rgba(210, 240, 255, 0)');
  line.addColorStop(0.5, 'rgba(220, 245, 255, 0.65)');
  line.addColorStop(1, 'rgba(210, 240, 255, 0)');
  ctx.shadowBlur = 0;
  ctx.fillStyle = line;
  ctx.fillRect(cx - 130, H * 0.738, 260, 1.5);

  // Corner meta text
  if ('letterSpacing' in ctx) ctx.letterSpacing = '4px';
  ctx.font = '600 13px Sora, sans-serif';
  ctx.fillStyle = 'rgba(212, 238, 255, 0.62)';
  ctx.textAlign = 'left';
  ctx.fillText('STAGE / 01', 46, 62);
  ctx.textAlign = 'right';
  ctx.fillText('4K · 360°', W - 46, 62);
  ctx.fillText('LIVE FEED', W - 46, H - 46);
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(212, 238, 255, 0.45)';
  ctx.fillText('VIRTUAL AUDITORIUM', 46, H - 46);

  // Connection nodes
  ctx.shadowColor = theme.glow;
  ctx.shadowBlur = 12;
  ctx.fillStyle = 'rgba(230, 248, 255, 0.9)';
  [
    [cx - 214, cy],
    [cx + 214, cy],
  ].forEach(([x, y]) => {
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, TAU);
    ctx.fill();
  });
  ctx.restore();

  // Soft bottom falloff
  const fall = ctx.createLinearGradient(0, H * 0.86, 0, H);
  fall.addColorStop(0, 'rgba(1, 6, 28, 0)');
  fall.addColorStop(1, 'rgba(1, 6, 28, 0.45)');
  ctx.fillStyle = fall;
  ctx.fillRect(0, H * 0.86, W, H * 0.14);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  sideCache.set(key, texture);
  return texture;
}
