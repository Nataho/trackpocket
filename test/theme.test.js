import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTheme,
  contrastRatio,
  DEFAULT_THEME,
  normalizeHex,
  PRESETS,
  themeFromInput,
  themeWarnings
} from '../shared/theme.js';

test('default theme keeps the emerald trio and readable tokens', () => {
  const theme = buildTheme(DEFAULT_THEME);
  assert.equal(theme.preset, 'emerald');
  assert.equal(theme.main, '#1b1e1d');
  assert.equal(theme.accent, '#10b981');
  assert.equal(theme.action, '#f59e0b');
  assert.equal(theme.mode, 'dark');
  assert.ok(contrastRatio(theme.tokens.text, theme.tokens.bg) > 7);
  assert.ok(contrastRatio(theme.tokens.accentInk, theme.tokens.bg) >= 4.5);
  assert.match(theme.css, /--bg:#1b1e1d/);
  assert.match(theme.css, /--surface-2:#/);
  assert.match(theme.css, /--surface-3:#/);
  assert.doesNotMatch(theme.css, /--surface2/);
  assert.equal(themeWarnings({ main: theme.main, accent: theme.accent, action: theme.action }).length, 0);
});

test('presets produce valid themes', () => {
  for (const preset of PRESETS) {
    const theme = buildTheme({ preset: preset.id });
    assert.equal(theme.preset, preset.id);
    assert.ok(contrastRatio(theme.tokens.text, theme.tokens.bg) > 4.5, preset.id);
    assert.ok(contrastRatio(theme.tokens.onAction, theme.tokens.action) > 3, preset.id);
  }
  const light = buildTheme({ preset: 'parchment' });
  assert.equal(light.mode, 'light');
});

test('custom colours are normalised and validated', () => {
  assert.equal(normalizeHex('#ABC'), '#aabbcc');
  assert.equal(normalizeHex('10b981'), '#10b981');
  const theme = buildTheme({ preset: 'custom', main: '#101010', accent: '#22c55e', action: '#f97316' });
  assert.equal(theme.preset, 'custom');
  assert.equal(theme.main, '#101010');
  assert.throws(
    () => themeFromInput({ preset: 'custom', main: 'nope', accent: '#ffffff', action: '#000000' }),
    /three theme colours/
  );
});

test('unreadable accents are lifted for text use', () => {
  const theme = buildTheme({ preset: 'custom', main: '#101010', accent: '#202020', action: '#303030' });
  assert.ok(contrastRatio(theme.tokens.accentInk, theme.tokens.bg) >= 4.5);
});
