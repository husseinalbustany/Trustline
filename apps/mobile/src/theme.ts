import type { HospitalLook } from '../../web/src/lib/identity';

/**
 * The app's tokens: the web app's (apps/web/src/app/globals.css), value for
 * value, for each of the three hospital looks in light and dark. Two are the
 * app's own: `deck`, the dark field at the top of a screen, and `thread`,
 * the line that runs through the product from it. `tokens.test.ts` reads
 * the web's file and fails when the two drift apart.
 */
export type Tone = 'neutral' | 'info' | 'good' | 'warn' | 'danger' | 'critical' | 'ai';
export type Band = 'low' | 'medium' | 'high' | 'extreme';

type Pair = readonly [light: string, dark: string];

const base = {
  canvas: ['#f5f7f9', '#0e1318'],
  panel: ['#ffffff', '#161d24'],
  sunken: ['#ecf0f3', '#0a0e12'],
  raised: ['#ffffff', '#1e2730'],
  hover: ['#e4e9ed', '#26313b'],
  foreground: ['#16202a', '#e6ecf0'],
  muted: ['#52606c', '#a5b1bc'],
  subtle: ['#5f6c78', '#8d99a5'],
  line: ['#d3dbe1', '#2b3640'],
  lineStrong: ['#7b8894', '#6e7c89'],
  accent: ['#0f6b6b', '#5cc9c4'],
  accentHover: ['#0b5656', '#7bd6d2'],
  accentFg: ['#ffffff', '#06201f'],
  accentText: ['#0c5f5f', '#6fd3ce'],
  accentSoft: ['#dcefed', '#14302f'],
  neutral: ['#47545f', '#b5c0ca'],
  neutralSoft: ['#e6ebef', '#232d37'],
  info: ['#1d5a9e', '#8dbdf2'],
  infoSoft: ['#e1ecf9', '#152a44'],
  good: ['#0b6650', '#5dd3b0'],
  goodSoft: ['#d5f0e6', '#0f2f27'],
  warn: ['#7a4a00', '#f0b75e'],
  warnSoft: ['#fbeed3', '#33260f'],
  danger: ['#a3221b', '#f59088'],
  dangerSoft: ['#fbdad5', '#421c19'],
  critical: ['#a3221b', '#f2877f'],
  criticalFg: ['#ffffff', '#2a0b09'],
  ai: ['#5b4bc4', '#a99cf2'],
  aiSoft: ['#efedfb', '#221d3d'],
  band1: ['#e3f1e6', '#1c2a22'],
  band1Fg: ['#1f4d2c', '#a9d3b5'],
  band2: ['#f4de83', '#4f4310'],
  band2Fg: ['#4a3900', '#f3e3a0'],
  band3: ['#efa35e', '#8f4e15'],
  band3Fg: ['#431f00', '#fff1e2'],
  band4: ['#a3221b', '#f2877f'],
  band4Fg: ['#ffffff', '#2a0b09'],
  chart1: ['#0f6b6b', '#5cc9c4'],
  chart2: ['#2b62b0', '#8dbdf2'],
  chart3: ['#b4690e', '#e0a23c'],
  // The app's own.
  deck: ['#0c3537', '#0a1c1e'],
  deckLift: ['#15494b', '#12292b'],
  deckFg: ['#ffffff', '#eef4f4'],
  deckMuted: ['#b4d0cf', '#9fb8b8'],
  thread: ['#5fd0c2', '#5fd0c2'],
} as const satisfies Record<string, Pair>;

export type ColorToken = keyof typeof base;
type Changes = Partial<Record<ColorToken, Pair>>;

const bright: Changes = {
  canvas: ['#f6f7fb', '#0f1117'],
  panel: ['#ffffff', '#171a24'],
  raised: ['#ffffff', '#1f2330'],
  sunken: ['#eef1f7', '#0b0d12'],
  foreground: ['#0f172a', '#e8eaf3'],
  muted: ['#475569', '#a6adc2'],
  subtle: ['#5b6779', '#9099b0'],
  line: ['#e3e7ef', '#2a2f3e'],
  lineStrong: ['#7c879a', '#6d7590'],
  hover: ['#eef1f7', '#252a38'],
  accent: ['#4338ca', '#a5b4fc'],
  accentHover: ['#3730a3', '#c7d2fe'],
  accentFg: ['#ffffff', '#1e1b4b'],
  accentText: ['#4338ca', '#b4c0fd'],
  accentSoft: ['#e0e7ff', '#262a52'],
  chart1: ['#4338ca', '#a5b4fc'],
  deck: ['#312e81', '#1a1940'],
  deckLift: ['#454199', '#29275a'],
  deckFg: ['#ffffff', '#f0f1ff'],
  deckMuted: ['#c9cdf5', '#abb1dd'],
  thread: ['#a5b4fc', '#a5b4fc'],
};

const night: Changes = {
  canvas: ['#f5f7f9', '#0b0f14'],
  panel: ['#ffffff', '#121821'],
  sunken: ['#ecf0f3', '#070a0e'],
  raised: ['#ffffff', '#1c2633'],
  hover: ['#e4e9ed', '#17202b'],
  foreground: ['#16202a', '#e6edf3'],
  muted: ['#52606c', '#a3b1c0'],
  subtle: ['#5f6c78', '#94a3b3'],
  line: ['#d3dbe1', '#1f2a37'],
  lineStrong: ['#7b8894', '#5b6b7d'],
  accent: ['#0f766e', '#2dd4bf'],
  accentHover: ['#115e59', '#5eead4'],
  accentFg: ['#ffffff', '#04201c'],
  accentText: ['#0f766e', '#2dd4bf'],
  accentSoft: ['#dcefed', '#0d2e2b'],
  chart1: ['#0f766e', '#2dd4bf'],
  deck: ['#101a24', '#070b10'],
  deckLift: ['#1f2d3b', '#151e29'],
  deckFg: ['#ffffff', '#eef4f8'],
  deckMuted: ['#a9bac9', '#93a4b5'],
  thread: ['#2dd4bf', '#2dd4bf'],
};

export const tokens = { calm: base, bright: { ...base, ...bright }, night: { ...base, ...night } } as const;

/** Faces per look; Arabic keeps IBM Plex Sans Arabic in every look, as on the web. */
const faces = {
  calm: { 400: 'Inter_400Regular', 500: 'Inter_500Medium', 600: 'Inter_600SemiBold', 700: 'Inter_700Bold' },
  bright: {
    400: 'PlusJakartaSans_400Regular',
    500: 'PlusJakartaSans_500Medium',
    600: 'PlusJakartaSans_600SemiBold',
    700: 'PlusJakartaSans_700Bold',
  },
  night: { 400: 'Manrope_400Regular', 500: 'Manrope_500Medium', 600: 'Manrope_600SemiBold', 700: 'Manrope_700Bold' },
  arabic: {
    400: 'IBMPlexSansArabic_400Regular',
    500: 'IBMPlexSansArabic_500Medium',
    600: 'IBMPlexSansArabic_600SemiBold',
    700: 'IBMPlexSansArabic_700Bold',
  },
} as const;

export type Weight = 400 | 500 | 600 | 700;
export type Theme = {
  look: HospitalLook;
  dark: boolean;
  c: Record<ColorToken, string>;
  face: Record<Weight, string>;
  radius: { control: number; panel: number };
};

const radii = {
  calm: { control: 12, panel: 16 },
  bright: { control: 16, panel: 22 },
  night: { control: 10, panel: 12 },
} as const;

export function makeTheme(look: HospitalLook, dark: boolean, arabic: boolean): Theme {
  const set = tokens[look] as Record<ColorToken, Pair>;
  return {
    look,
    dark,
    c: Object.fromEntries(Object.entries(set).map(([k, v]) => [k, v[dark ? 1 : 0]])) as Record<ColorToken, string>,
    face: arabic ? faces.arabic : faces[look],
    radius: radii[look],
  };
}

/** What a tone draws with: its text colour and its tint. */
export function toneColors(theme: Theme, tone: Tone) {
  const { c } = theme;
  if (tone === 'critical') return { fg: c.criticalFg, bg: c.critical, mark: c.critical };
  return { fg: c[tone], bg: c[`${tone}Soft` as ColorToken], mark: c[tone] };
}

export function bandColors(theme: Theme, band: Band) {
  const n = { low: 1, medium: 2, high: 3, extreme: 4 }[band];
  return { bg: theme.c[`band${n}` as ColorToken], fg: theme.c[`band${n}Fg` as ColorToken] };
}
