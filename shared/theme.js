/**
 * Trackpocket's three-colour theme engine.
 *
 * Every theme has exactly three user-facing colours:
 *   main   - roughly 60% of the screen: background, cards, surfaces
 *   accent - roughly 30%: navigation, income, secondary emphasis
 *   action - roughly 10%: primary calls to action
 *
 * Everything else (surfaces, borders, muted text, readable variants) is derived.
 * This file is shared by the server and the browser, so it must stay dependency free.
 */

export const PRESETS = Object.freeze([
  {
    id: 'emerald',
    name: 'Emerald Ledger',
    tagline: 'Graphite, emerald, amber',
    main: '#1b1e1d',
    accent: '#10b981',
    action: '#f59e0b'
  },
  {
    id: 'cobalt',
    name: 'Midnight Cobalt',
    tagline: 'Ink, electric blue, gold',
    main: '#141a24',
    accent: '#4f8cff',
    action: '#f2b84b'
  },
  {
    id: 'oxblood',
    name: 'Oxblood Brass',
    tagline: 'Wine, clay, brass',
    main: '#201716',
    accent: '#e07a5f',
    action: '#e9b44c'
  },
  {
    id: 'forest',
    name: 'Forest Clay',
    tagline: 'Pine, moss, warm clay',
    main: '#18201a',
    accent: '#7cb342',
    action: '#d9a05b'
  },
  {
    id: 'graphite',
    name: 'Graphite Lime',
    tagline: 'Near-black, lime, yellow',
    main: '#161716',
    accent: '#a3e635',
    action: '#facc15'
  },
  {
    id: 'parchment',
    name: 'Parchment Teal',
    tagline: 'Paper, teal, burnt orange',
    main: '#f2ede3',
    accent: '#0f766e',
    action: '#c2410c'
  }
]);

export const DEFAULT_THEME = Object.freeze({
  preset: 'emerald',
  main: '#1b1e1d',
  accent: '#10b981',
  action: '#f59e0b'
});

export function normalizeHex(value) {
  if (typeof value !== 'string') return null;
  let v = value.trim();
  if (!v.startsWith('#')) v = `#${v}`;
  if (/^#[0-9a-f]{3}$/i.test(v)) {
    v = `#${v
      .slice(1)
      .split('')
      .map((c) => c + c)
      .join('')}`;
  }
  return /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
}

export function presetById(id) {
  return PRESETS.find((preset) => preset.id === id) || null;
}

export function parseTheme(value) {
  let raw = value;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = null;
    }
  }
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_THEME };

  const preset = typeof raw.preset === 'string' ? raw.preset : 'custom';
  const fromPreset = preset !== 'custom' ? presetById(preset) : null;
  const main = normalizeHex(raw.main) || fromPreset?.main || DEFAULT_THEME.main;
  const accent = normalizeHex(raw.accent) || fromPreset?.accent || DEFAULT_THEME.accent;
  const action = normalizeHex(raw.action) || fromPreset?.action || DEFAULT_THEME.action;
  return { preset: fromPreset ? preset : 'custom', main, accent, action };
}

export function themeFromInput({ preset, main, accent, action }) {
  if (preset && preset !== 'custom') {
    const found = presetById(preset);
    if (!found) throw new Error('That theme preset does not exist.');
    return { preset: found.id, main: found.main, accent: found.accent, action: found.action };
  }
  const colors = [normalizeHex(main), normalizeHex(accent), normalizeHex(action)];
  if (colors.some((color) => !color)) throw new Error('Pick all three theme colours.');
  return { preset: 'custom', main: colors[0], accent: colors[1], action: colors[2] };
}

function hexToRgb(hex) {
  const value = normalizeHex(hex) || '#000000';
  return {
    r: parseInt(value.slice(1, 3), 16),
    g: parseInt(value.slice(3, 5), 16),
    b: parseInt(value.slice(5, 7), 16)
  };
}

function rgbToHex({ r, g, b }) {
  return `#${[r, g, b]
    .map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** Mixes two hex colours. amount 0 returns a, amount 1 returns b. */
export function mix(a, b, amount) {
  const t = Math.max(0, Math.min(1, Number(amount) || 0));
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex({
    r: x.r + (y.r - x.r) * t,
    g: x.g + (y.g - x.g) * t,
    b: x.b + (y.b - x.b) * t
  });
}

function channel(value) {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const light = Math.max(la, lb);
  const dark = Math.min(la, lb);
  return (light + 0.05) / (dark + 0.05);
}

export function readableOn(background, light = '#f7faf8', dark = '#0b0f0d') {
  return contrastRatio(background, light) >= contrastRatio(background, dark) ? light : dark;
}

/** Nudges a colour toward the most readable extreme until it reaches target contrast. */
export function ensureContrast(foreground, background, target = 4.5) {
  let color = normalizeHex(foreground);
  const bg = normalizeHex(background);
  if (!color || !bg) return foreground;
  if (contrastRatio(color, bg) >= target) return color;
  const direction = readableOn(bg);
  for (let step = 1; step <= 20; step += 1) {
    color = mix(foreground, direction, step / 20);
    if (contrastRatio(color, bg) >= target) return color;
  }
  return direction;
}

export function themeWarnings(theme) {
  const warnings = [];
  const { main, accent, action } = theme;
  if (contrastRatio(main, accent) < 2.2) {
    warnings.push('The accent is very close to the main colour, so highlights may be hard to see.');
  }
  if (contrastRatio(main, action) < 2.2) {
    warnings.push('The call-to-action colour is very close to the main colour.');
  }
  return warnings;
}

export function buildTheme(input) {
  const theme = themeFromInput(input || DEFAULT_THEME);
  const { main, accent, action } = theme;
  const light = luminance(main) > 0.42;
  const direction = light ? '#101312' : '#ffffff';

  const text = mix(direction, main, light ? 0.08 : 0.06);
  const surface = mix(main, direction, light ? 0.035 : 0.045);
  const surface2 = mix(main, direction, light ? 0.065 : 0.075);
  const surface3 = mix(main, direction, light ? 0.1 : 0.11);
  const muted = mix(text, main, 0.5);
  const faint = mix(text, main, 0.67);
  const line = mix(main, direction, light ? 0.1 : 0.105);
  const lineStrong = mix(main, direction, light ? 0.16 : 0.17);

  const accentInk = ensureContrast(accent, main, 4.5);
  const actionInk = ensureContrast(action, main, 3.2);
  const accentSoft = mix(accent, main, light ? 0.88 : 0.86);
  const accentDim = mix(accent, main, 0.58);
  const actionSoft = mix(action, main, light ? 0.88 : 0.86);
  const actionDim = mix(action, main, 0.58);
  const danger = light ? '#b42318' : '#f87171';
  const dangerSoft = mix(danger, main, light ? 0.88 : 0.85);

  const tokens = {
    bg: main,
    surface,
    surface2,
    surface3,
    text,
    muted,
    faint,
    line,
    lineStrong,
    accent,
    accentInk,
    accentSoft,
    accentDim,
    onAccent: readableOn(accent),
    action,
    actionInk,
    actionSoft,
    actionDim,
    onAction: readableOn(action),
    danger,
    dangerSoft,
    shadow: light ? 'rgba(41, 37, 30, 0.14)' : 'rgba(0, 0, 0, 0.42)',
    mode: light ? 'light' : 'dark'
  };

  const css = tokensToCss(tokens);
  return {
    ...theme,
    mode: tokens.mode,
    tokens,
    css,
    warnings: themeWarnings(theme)
  };
}

function cssVarName(key) {
  return `--${key
    .replace(/([A-Z])/g, (match) => `-${match.toLowerCase()}`)
    .replace(/([a-z])(\d)/g, '$1-$2')}`;
}

export function tokensToCss(tokens) {
  const variables = Object.entries(tokens)
    .filter(([key]) => key !== 'mode')
    .map(([key, value]) => `${cssVarName(key)}:${value}`)
    .join(';');
  return `:root{${variables};color-scheme:${tokens.mode}}`;
}

export function tokensToStyleObject(tokens) {
  const out = {};
  for (const [key, value] of Object.entries(tokens)) {
    if (key === 'mode') continue;
    out[cssVarName(key)] = value;
  }
  return out;
}
