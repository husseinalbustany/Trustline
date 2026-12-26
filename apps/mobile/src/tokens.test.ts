import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fieldOf, ink, inkFg, lit, soft } from './light';
import { tokens, type ColorToken } from './theme';

const css = readFileSync(join(__dirname, '../../web/src/app/globals.css'), 'utf8');
const own = ['deck', 'deckLift', 'deckFg', 'deckMuted', 'thread'];
const cssName = (token: string) => `--${token.replace(/([a-z])([A-Z0-9])/g, '$1-$2').replace(/(\d)([A-Z])/g, '$1-$2').toLowerCase()}`;

/** The light-dark() pairs a block of the web's file sets. */
function pairs(block: string) {
  const out: Record<string, [string, string]> = {};
  for (const m of block.matchAll(/(--[\w-]+):\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/g)) out[m[1]] ??= [m[2], m[3]];
  return out;
}
const blocks = (look: string) =>
  [...css.matchAll(new RegExp(`:root\\[data-look="${look}"\\][^{]*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join('\n');

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe('the app’s colours', () => {
  const calm = pairs(css);
  it.each([['calm', calm], ['bright', { ...calm, ...pairs(blocks('bright')) }], ['night', { ...calm, ...pairs(blocks('night')) }]] as const)('are the web app’s in the %s look', (look, web) => {
    const mine = Object.fromEntries(Object.entries(tokens[look]).filter(([k]) => !own.includes(k)));
    expect(Object.fromEntries(Object.entries(mine).map(([k, v]) => [k, [...v]]))).toEqual(Object.fromEntries(Object.keys(mine).map((k) => [k, web[cssName(k)]])));
  });

  const text: [ColorToken, ColorToken][] = [
    ...(['foreground', 'muted', 'subtle', 'accentText', 'danger', 'warn', 'good', 'info'] as const).flatMap((c) => [[c, 'canvas'], [c, 'panel']] as [ColorToken, ColorToken][]),
    ['deckFg', 'deck'], ['deckMuted', 'deck'], ['thread', 'deck'], ['deckFg', 'deckLift'], ['deckMuted', 'deckLift'], ['accentFg', 'accent'], ['criticalFg', 'critical'],
    ['neutral', 'neutralSoft'], ['info', 'infoSoft'], ['good', 'goodSoft'], ['warn', 'warnSoft'], ['danger', 'dangerSoft'], ['ai', 'aiSoft'], ['accentText', 'accentSoft'],
    ['band1Fg', 'band1'], ['band2Fg', 'band2'], ['band3Fg', 'band3'], ['band4Fg', 'band4'],
  ];
  it('keep text readable (WCAG AA, 4.5 to 1) in every look, light and dark', () => {
    const poor = Object.entries(tokens).flatMap(([look, c]) =>
      text.flatMap(([on, under]) => [0, 1].filter((i) => contrast(c[on][i], c[under][i]) < 4.5).map((i) => `${look} ${i ? 'dark' : 'light'}: ${on} on ${under} ${contrast(c[on][i], c[under][i]).toFixed(2)}`)),
    );
    expect(poor).toEqual([]);
  });
  it('keep words readable in the light, whatever its mood', () => {
    const poor = (['calm', 'bright', 'night'] as const).flatMap((look) =>
      (['late', 'waiting', 'calm'] as const).flatMap((mood) =>
        Object.entries(fieldOf(mood, look)).flatMap(([part, color]) =>
          [['white', '#ffffff'], ['soft', soft], ['late', '#ffc4b5'], ['waiting', '#ffe0a3']]
            // The brightest cloud is let through by 0.6 at most, over the middle one: words other than white never stand on all of it.
            .filter(([word, on]) => contrast(on, color) < (part === 'high' && word !== 'white' ? 3 : 4.5))
            .map(([word]) => `${look} ${mood} ${part}: ${word}`),
        ),
      ),
    );
    expect(poor).toEqual([]);
  });
  it('keep the arcs seen in the light, and the flags on paper', () => {
    for (const mood of ['late', 'waiting', 'calm'] as const) {
      for (const look of ['calm', 'bright', 'night'] as const) expect(contrast(lit(mood, look), fieldOf(mood, look).mid)).toBeGreaterThan(3);
      for (const dark of [false, true]) expect(contrast(inkFg(mood, dark), ink(mood, dark))).toBeGreaterThan(3);
    }
  });
});
