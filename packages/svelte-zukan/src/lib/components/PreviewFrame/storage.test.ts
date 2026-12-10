import { afterEach, expect, it, vi } from 'vitest';
import { onBackground, readBackground, readTheme, readWidth, transparent, writeBackground } from './storage.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const storage = (items: Record<string, string>) => ({
  getItem: (key: string) => items[key] ?? null,
  setItem: () => {}
});

it('treats every color with a zero alpha as transparent, and no opaque one', () => {
  for (const color of ['transparent', 'rgba(0, 0, 0, 0)', 'rgba(255, 255, 255, 0)', 'oklch(0.9 0.1 200 / 0)'])
    expect(transparent(color), color).toBe(true);
  for (const color of ['rgb(255, 255, 0)', 'rgb(0, 0, 0)', 'rgba(255, 255, 255, 0.5)', 'oklch(0.9 0.1 200)'])
    expect(transparent(color), color).toBe(false);
});

it('reads back only a theme and a background it knows', () => {
  for (const theme of ['light', 'dark']) {
    vi.stubGlobal('localStorage', storage({ 'svelte-zukan:theme': theme }));
    expect(readTheme()).toBe(theme);
  }
  vi.stubGlobal('localStorage', storage({ 'svelte-zukan:theme': 'blue' }));
  expect(readTheme()).toBeNull();
  vi.stubGlobal('sessionStorage', storage({ 'svelte-zukan:background': 'grid' }));
  expect(readBackground()).toBe('grid');
  vi.stubGlobal('sessionStorage', storage({ 'svelte-zukan:background': 'dots' }));
  expect(readBackground()).toBe('theme');
});

it('falls back to the defaults when storage throws', () => {
  const blocked = {
    getItem: () => {
      throw new Error('blocked');
    }
  };
  vi.stubGlobal('localStorage', blocked);
  vi.stubGlobal('sessionStorage', blocked);
  expect(readTheme()).toBeNull();
  expect(readWidth('a')).toBeNull();
  expect(readBackground()).toBe('theme');
});

it('stops passing on backgrounds once stopped', () => {
  // Node has no window to dispatch on
  const target = new EventTarget();
  vi.stubGlobal('addEventListener', target.addEventListener.bind(target));
  vi.stubGlobal('removeEventListener', target.removeEventListener.bind(target));
  vi.stubGlobal('dispatchEvent', target.dispatchEvent.bind(target));
  vi.stubGlobal('sessionStorage', storage({}));
  const fn = vi.fn();
  const stop = onBackground(fn);
  writeBackground('grid');
  expect(fn).toHaveBeenCalledWith('grid');
  stop();
  writeBackground('checker');
  expect(fn).toHaveBeenCalledOnce();
});
