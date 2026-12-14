// Shared scene configuration for the VirtualStage auditorium.

export const STAGE_TOP = 1.04;

export const STAGE = {
  r0: 11.3, // outer plinth radius
  r1: 10.35, // second tier radius
  r2: 9.35, // top performance deck radius
  h0: 0.42,
  h1: 0.34,
  h2: 0.28,
};

export const VIEWS = {
  front: {
    index: '01',
    en: 'FRONT VIEW',
    cn: '正视图',
    pos: [0, 4.85, 31.0],
    target: [0, 4.35, -4.4],
    fov: 36,
  },
  side: {
    index: '02',
    en: 'SIDE VIEW',
    cn: '侧视图',
    pos: [-12.6, 4.6, 19.4],
    target: [0.1, 4.0, -4.2],
    fov: 43,
  },
  top: {
    index: '03',
    en: 'TOP VIEW',
    cn: '俯视图',
    pos: [0, 38, 23],
    target: [0, 0.5, 0.2],
    fov: 44,
  },
  free: {
    index: '04',
    en: 'FREE ORBIT',
    cn: '自由视角',
    pos: [14.8, 8.3, 20.6],
    target: [0, 4.1, -3.4],
    fov: 40,
  },
};

// Three lighting moods. `beams` are cycled across the truss fixtures,
// `spots` tint the physical key lights, `panel` drives the side LED artwork.
export const MOODS = {
  aurora: {
    label: '极光蓝',
    en: 'AURORA',
    beams: [0x2f7dff, 0x38d9ff, 0x7a5cff, 0xbfe9ff],
    spots: [0xa9caff, 0x4f9dff, 0x8f7bff],
    panel: { top: '#03124f', mid: '#0a3fd0', low: '#0aa7ff', glow: '#65e6ff', ink: '#bff4ff' },
    ring: 0x4fdcff,
  },
  nebula: {
    label: '星云紫',
    en: 'NEBULA',
    beams: [0x8b5cf6, 0xf472d0, 0x5b6cff, 0xe9c6ff],
    spots: [0xd7c4ff, 0x9a6bff, 0xff7fd6],
    panel: { top: '#1c0a55', mid: '#5b21c9', low: '#c052f0', glow: '#ff9be8', ink: '#ffe3ff' },
    ring: 0xc084ff,
  },
  glacier: {
    label: '冰海青',
    en: 'GLACIER',
    beams: [0x0ea5e9, 0x67f2e2, 0x3b82f6, 0xc9fff8],
    spots: [0xcdffff, 0x27c9e8, 0x3f8dff],
    panel: { top: '#022b46', mid: '#056a9c', low: '#12c7d4', glow: '#9bfcf3', ink: '#d9fffb' },
    ring: 0x6ff5ec,
  },
};

export const MOOD_ORDER = ['aurora', 'nebula', 'glacier'];

export const VIEW_ORDER = ['front', 'side', 'top', 'free'];
