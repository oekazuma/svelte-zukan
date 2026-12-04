import { describe, expect, it } from 'vitest';
import { CATEGORIES } from '../vite/tailwind-tokens.js';
import { categoryGroups, categoryTitles, messages } from './i18n.js';

describe('messages', () => {
  it('en and ja have the same keys and no empty strings', () => {
    expect(Object.keys(messages.ja).sort()).toEqual(Object.keys(messages.en).sort());
    for (const value of [...Object.values(messages.en), ...Object.values(messages.ja)]) {
      expect(value.trim()).not.toBe('');
    }
  });

  it('category titles exist in both languages', () => {
    const ids = [...CATEGORIES.map((c) => c.id), 'full-config'].sort();
    for (const titles of [categoryTitles.en, categoryTitles.ja]) {
      expect(Object.keys(titles).sort()).toEqual(ids);
      for (const value of Object.values(titles)) expect(value.trim()).not.toBe('');
    }
  });

  it("gives catalog.json the page's English category titles", () => {
    for (const { id, title } of CATEGORIES) expect(title).toBe(categoryTitles.en[id]);
  });

  it('puts every category in exactly one group', () => {
    expect(categoryGroups.flatMap((g) => g.ids).sort()).toEqual(CATEGORIES.map((c) => c.id).sort());
  });
});
