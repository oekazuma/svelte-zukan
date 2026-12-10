import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { TailwindListItem, TailwindSource, ZukanMeta } from '../types.js';
import App from './App.svelte';
import { messages } from './i18n.js';
import { modifier } from './SearchDialog.svelte';
import Catalog from './Catalog.test.svelte';

const load = () => Promise.resolve({ default: Catalog });

function setup(hash = '#/ui/Card') {
  location.hash = hash;
  const entry = (group: string, name: string, meta: ZukanMeta) => ({
    group,
    name,
    dir: '',
    path: `${group}/${name}`,
    load,
    meta: vi.fn(() => Promise.resolve({ default: meta }))
  });
  const catalog = [
    entry('ui', 'Card', {
      sections: [{ title: 'Dismissible', code: '' }],
      doc: '<p>Groups related <strong>content</strong> on a raised surface.</p>',
      props: [
        {
          name: 'elevation',
          type: 'number',
          default: '1',
          required: false,
          bindable: false,
          description: 'How far the card <em>floats</em>'
        }
      ],
      propsType: null
    }),
    entry('examples', 'Gallery', { sections: [{ title: 'Grid of cards', code: '' }], doc: null }),
    { ...entry('ui', 'Broken', { sections: [], doc: null }), meta: vi.fn(() => Promise.reject(new Error('broken'))) }
  ];
  return {
    catalog,
    props: { catalog, logo: null, wrapper: null, title: 'zukan', locale: 'en' as const, searched: [] }
  };
}

const key = modifier === '⌘' ? 'Meta' : 'Control';
const openSearch = () => userEvent.keyboard(`{${key}>}k{/${key}}`);
// a closed dialog leaves the accessibility tree, so a role locator cannot find it
const isOpen = () => document.querySelector<HTMLDialogElement>('dialog[aria-label="Search the catalog"]')?.open;

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(() => {
  history.replaceState(null, '', location.pathname + location.search);
});

describe('the search dialog', () => {
  it('Ctrl+K opens it with the focus in the input and loads the metadata only then', async () => {
    const { catalog, props } = setup();
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    expect(catalog[1].meta).not.toHaveBeenCalled();
    await openSearch();
    const dialog = screen.getByRole('dialog', { name: 'Search the catalog' });
    await expect.element(dialog).toBeVisible();
    await expect.element(dialog.getByRole('combobox', { name: 'Search the catalog' })).toHaveFocus();
    for (const e of catalog.slice(1)) expect(e.meta).toHaveBeenCalledOnce();
    expect(dialog.element().closest('.zukan')).not.toBeNull();
  });

  it('opens while typing in the sidebar search box, and from the sidebar button', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await screen.getByRole('searchbox', { name: 'Search' }).click();
    await openSearch();
    await expect.poll(isOpen).toBe(true);
    await userEvent.keyboard('{Escape}');
    await expect.poll(isOpen).toBe(false);
    await expect.element(screen.getByRole('searchbox', { name: 'Search' })).toHaveFocus();
    await screen.getByRole('button', { name: 'Search the catalog' }).click();
    await expect.poll(isOpen).toBe(true);
  });

  it('opens before a page-wide shortcut listener added later, as the Vite DevTools dock adds one for its palette', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    const dock = vi.fn();
    const listener = (e: KeyboardEvent) => {
      if (e.key !== 'k') return;
      dock();
      e.preventDefault();
      e.stopPropagation();
    };
    addEventListener('keydown', listener, { capture: true });
    try {
      await openSearch();
      await expect.poll(isOpen).toBe(true);
      expect(dock).not.toHaveBeenCalled();
    } finally {
      removeEventListener('keydown', listener, { capture: true });
    }
  });

  describe('the selected option stays in view when the selection goes back to the first', () => {
    const many = async () => {
      const { props } = setup();
      const catalog = Array.from({ length: 40 }, (_, i) => ({
        ...props.catalog[0],
        name: `Item a${i}`,
        path: `${i % 2 ? 'ui' : 'examples'}/Item${i}`,
        group: i % 2 ? 'ui' : 'examples'
      }));
      const screen = await render(App, { props: { ...props, catalog } });
      await openSearch();
      const input = screen.getByRole('combobox');
      await input.fill('a');
      await expect.element(screen.getByRole('option').first()).toBeInTheDocument();
      for (let i = 0; i < 19; i++) await userEvent.keyboard('{ArrowDown}');
      const results = document.querySelector('.results')!;
      await expect.poll(() => results.scrollTop).toBeGreaterThan(0);
      return { screen, results };
    };
    const selectedInView = (results: Element) => {
      const option = results.querySelector('[aria-selected="true"]')!;
      const [box, list] = [option.getBoundingClientRect(), results.getBoundingClientRect()];
      return box.top >= list.top && box.bottom <= list.bottom;
    };

    it('on typing', async () => {
      const { results } = await many();
      // still matches the half whose path has "examples"
      await userEvent.keyboard('m');
      await expect.poll(() => results.querySelector('[aria-selected="true"]')?.id.endsWith('-0')).toBe(true);
      expect(selectedInView(results)).toBe(true);
    });

    it('on opening it again', async () => {
      const { results } = await many();
      await userEvent.keyboard('{Escape}');
      await expect.poll(isOpen).toBe(false);
      await openSearch();
      await expect.poll(isOpen).toBe(true);
      await expect.poll(() => results.querySelector('[aria-selected="true"]')?.id.endsWith('-0')).toBe(true);
      expect(selectedInView(results)).toBe(true);
    });

    it('on picking a group', async () => {
      const { screen, results } = await many();
      await screen.getByRole('group', { name: 'Groups' }).getByRole('button', { name: 'ui' }).click();
      await expect.poll(() => results.querySelector('[aria-selected="true"]')?.id.endsWith('-0')).toBe(true);
      expect(selectedInView(results)).toBe(true);
    });
  });

  it('↑ wraps to the last result and ↓ back to the first, leaving the caret where it is', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await openSearch();
    const input = screen.getByRole('combobox');
    await input.fill('card');
    await expect.element(screen.getByRole('option', { name: /Grid of cards/ })).toBeInTheDocument();
    const options = screen.getByRole('option').elements();
    const selected = () => document.querySelector('[role="option"][aria-selected="true"]');
    expect(selected()).toBe(options[0]);
    await userEvent.keyboard('{ArrowUp}');
    expect(selected()).toBe(options.at(-1));
    expect((input.element() as HTMLInputElement).selectionStart).toBe(4);
    await userEvent.keyboard('{ArrowDown}');
    expect(selected()).toBe(options[0]);
    expect((input.element() as HTMLInputElement).selectionStart).toBe(4);
  });

  it('leaves Enter to an input method while it composes', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await openSearch();
    const input = screen.getByRole('combobox');
    await input.fill('card');
    await expect.element(screen.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
    const e = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true });
    input.element().dispatchEvent(e);
    await tick();
    expect(e.defaultPrevented).toBe(false);
    expect(isOpen()).toBe(true);
    expect(location.hash).toBe('#/ui/Card');
  });

  it('⌘K (Ctrl K) inside it goes back to the input with the query selected', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await openSearch();
    const input = screen.getByRole('combobox');
    await input.fill('card');
    await userEvent.keyboard('{Tab}');
    await expect.element(input).not.toHaveFocus();
    await openSearch();
    await expect.element(input).toHaveFocus();
    const el = input.element() as HTMLInputElement;
    expect([el.selectionStart, el.selectionEnd]).toEqual([0, 4]);
  });

  it('opened again, selects the query it kept', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await openSearch();
    await screen.getByRole('combobox').fill('card');
    await userEvent.keyboard('{Escape}');
    await expect.poll(isOpen).toBe(false);
    await openSearch();
    await expect.poll(isOpen).toBe(true);
    const el = screen.getByRole('combobox').element() as HTMLInputElement;
    expect([el.selectionStart, el.selectionEnd]).toEqual([0, 4]);
  });

  it('loads the metadata once, however often it opens', async () => {
    const { catalog, props } = setup();
    const screen = await render(App, { props });
    await openSearch();
    await screen.getByRole('combobox').fill('dismiss');
    await expect.element(screen.getByRole('option', { name: /Dismissible/ })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.poll(isOpen).toBe(false);
    await openSearch();
    await expect.poll(isOpen).toBe(true);
    for (const e of catalog.slice(1)) expect(e.meta).toHaveBeenCalledOnce();
  });

  it('selects the first result again once the metadata is in', async () => {
    const { catalog, props } = setup();
    let resolve!: (m: { default: ZukanMeta }) => void;
    catalog[1].meta = vi.fn(() => new Promise((r) => (resolve = r)));
    const screen = await render(App, { props });
    await openSearch();
    await screen.getByRole('combobox').fill('a');
    // the names alone: Card and Gallery
    await expect.poll(() => screen.getByRole('option').elements().length).toBe(2);
    await userEvent.keyboard('{ArrowDown}');
    await expect.element(screen.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');
    resolve({ default: { sections: [{ title: 'Grid of cards', code: '' }], doc: null } });
    await expect.element(screen.getByRole('option', { name: /Grid of cards/ })).toBeInTheDocument();
    await expect.element(screen.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  });

  it('finds no description in an entry without a doc', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await openSearch();
    await screen.getByRole('combobox').fill('null');
    await expect.element(screen.getByRole('dialog').getByRole('status')).toHaveTextContent('No matches');
  });

  it('finds a section, a phrase in the description and a prop', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await openSearch();
    const input = screen.getByRole('combobox');
    const results = screen.getByRole('listbox', { name: 'Results' });
    await input.fill('dismiss');
    const sections = results.getByRole('group', { name: 'Sections' });
    await expect.element(sections.getByRole('option')).toMatchTextContent('Card');
    await expect.element(sections.getByRole('option')).toMatchTextContent('Dismissible');
    await input.fill('related content');
    await expect
      .element(results.getByRole('group', { name: 'Descriptions' }))
      .toMatchTextContent('Groups related content on a raised surface.');
    await input.fill('floats');
    const prop = results.getByRole('group', { name: 'Props' }).getByRole('option');
    await expect.element(prop).toMatchTextContent('elevation');
    await expect.element(prop).toMatchTextContent('How far the card floats');
    await expect.element(input).toHaveAttribute('aria-expanded', 'true');
    await input.fill('nothing like this');
    await expect.element(screen.getByText('No matches').last()).toBeVisible();
    await expect.element(input).toHaveAttribute('aria-expanded', 'false');
  });

  it('a broken entry is still found by its name', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await openSearch();
    await screen.getByRole('combobox').fill('broken');
    await expect.element(screen.getByRole('option', { name: /Broken/ })).toBeInTheDocument();
  });

  it('announces the number of results, or that there are none, once the metadata is in', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await openSearch();
    const status = screen.getByRole('dialog').getByRole('status');
    await screen.getByRole('combobox').fill('broken');
    await expect.element(status).toHaveTextContent('Results: 1');
    await screen.getByRole('combobox').fill('zzz');
    await expect.element(status).toHaveTextContent('No matches');
  });

  it('wraps a long name on a narrow screen, keeping its group and directory in view', async () => {
    await page.viewport(375, 800);
    const { catalog, props } = setup();
    const name = 'DataTableColumnHeaderSortButtonWithTooltip';
    catalog.push({ ...catalog[1], group: 'ui', name, dir: 'data-table', path: `ui/data-table/${name}` });
    const screen = await render(App, { props });
    await openSearch();
    await screen.getByRole('combobox').fill('tooltip');
    const option = screen.getByRole('option', { name: new RegExp(name) });
    await expect.element(option).toBeInTheDocument();
    const box = option.element().getBoundingClientRect();
    for (const part of option.element().querySelectorAll('.name, .group'))
      expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(box.right);
  });

  it('the group filter narrows the results', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await openSearch();
    await screen.getByRole('combobox').fill('card');
    const results = screen.getByRole('listbox');
    await expect.element(results.getByRole('option', { name: /Gallery/ })).toBeInTheDocument();
    const filter = screen.getByRole('group', { name: 'Groups' });
    await filter.getByRole('button', { name: 'ui' }).click();
    await expect.element(filter.getByRole('button', { name: 'ui' })).toHaveAttribute('aria-pressed', 'true');
    await expect.element(results.getByRole('option', { name: /Gallery/ })).not.toBeInTheDocument();
    await expect.element(results.getByRole('option', { name: /Card/ }).first()).toBeInTheDocument();
    await filter.getByRole('button', { name: 'All' }).click();
    await expect.element(results.getByRole('option', { name: /Gallery/ })).toBeInTheDocument();
  });

  it('↓ and Enter open the highlighted result; a section result opens the section', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await openSearch();
    const input = screen.getByRole('combobox');
    await input.fill('card');
    const options = screen.getByRole('option');
    await expect.element(options.first()).toHaveAttribute('aria-selected', 'true');
    await expect.element(input).toHaveAttribute('aria-activedescendant', options.first().element().id);
    await userEvent.keyboard('{ArrowDown}');
    // Card (name), then the section "Grid of cards" of Gallery
    await expect.element(options.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect.element(input).toHaveAttribute('aria-activedescendant', options.nth(1).element().id);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => location.hash).toBe('#/examples/Gallery?section=Grid%20of%20cards');
    expect(isOpen()).toBe(false);
  });

  it('after an in-page anchor of a doc, picking the section on the page scrolls to it', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const { props } = setup('#/ui/Card?section=Dismissible');
      const screen = await render(App, { props });
      const heading = screen.getByRole('heading', { level: 2, name: 'Dismissible' });
      await expect.element(heading).toBeInTheDocument();
      const changed = new Promise((r) => addEventListener('hashchange', r, { once: true }));
      location.hash = '#usage';
      await changed;
      const before = spy.mock.calls.length;
      await openSearch();
      await screen.getByRole('combobox').fill('Dismissible');
      await screen
        .getByRole('option', { name: /Dismissible/ })
        .first()
        .click();
      await expect.poll(() => spy.mock.calls.length).toBeGreaterThan(before);
      expect(spy.mock.contexts.at(-1)).toBe(heading.element());
      expect(location.hash).toBe('#/ui/Card?section=Dismissible');
    } finally {
      spy.mockRestore();
    }
  });

  it('a click opens a result', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await openSearch();
    await screen.getByRole('combobox').fill('elevation');
    await screen.getByRole('option', { name: /elevation/ }).click();
    await expect.poll(() => location.hash).toBe('#/ui/Card');
  });

  it('Escape and a click outside close it', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    await openSearch();
    await expect.poll(isOpen).toBe(true);
    await userEvent.keyboard('{Escape}');
    await expect.poll(isOpen).toBe(false);
    await openSearch();
    await expect.poll(isOpen).toBe(true);
    await page.elementLocator(document.body).click({ position: { x: 5, y: 5 }, force: true });
    await expect.poll(isOpen).toBe(false);
  });

  it('is listed in the shortcuts', async () => {
    const { props } = setup();
    const screen = await render(App, { props });
    await userEvent.keyboard('?');
    await expect
      .element(screen.getByRole('dialog', { name: 'Keyboard shortcuts' }))
      .toMatchTextContent('Search names, sections, props and descriptions');
  });

  it('a preview page does not open it', async () => {
    const { catalog, props } = setup('#/preview/ui/Card?section=One');
    const screen = await render(App, { props });
    await expect.element(screen.getByText('one')).toBeInTheDocument();
    await openSearch();
    expect(document.querySelector('dialog')).toBeNull();
    expect(catalog[1].meta).not.toHaveBeenCalled();
  });
});

const tailwindSource: TailwindSource = {
  id: 'app',
  file: 'src/app.css',
  version: '4.3.3',
  prefix: null,
  categories: [
    {
      id: 'background-color',
      title: 'Background Color',
      tokens: [
        { class: 'bg-brand-500', cssVariable: '--color-brand-500', value: '#ff3e00' },
        { class: 'bg-white', cssVariable: '--color-white', value: '#fff' }
      ]
    },
    { id: 'font-size', title: 'Font Size', tokens: [{ class: 'text-lg', cssVariable: '--text-lg', value: '1.125rem' }] }
  ],
  variables: { '--color-brand-500': '#ff3e00', '--color-white': '#fff', '--text-lg': '1.125rem' },
  css: [
    ':root { --color-brand-500: #ff3e00; --color-white: #fff; --text-lg: 1.125rem }',
    '.bg-brand-500 { background-color: var(--color-brand-500) }',
    '.bg-white { background-color: var(--color-white) }',
    '.text-lg { font-size: var(--text-lg) }'
  ].join('\n')
};

function setupTailwind(hash?: string, locale: 'en' | 'ja' = 'en') {
  const { catalog, props } = setup(hash);
  const tailwind: TailwindListItem[] = [
    { id: 'app', file: 'src/app.css', error: null, load: vi.fn(() => Promise.resolve({ default: tailwindSource })) },
    { id: 'broken', file: 'src/broken.css', error: null, load: vi.fn(() => Promise.reject(new Error('broken'))) }
  ];
  return { catalog, tailwind, props: { ...props, locale, tailwind } };
}

describe('Tailwind CSS in the search dialog', () => {
  it('loads the entries on the first open only and finds a class, with a swatch', async () => {
    const { tailwind, props } = setupTailwind();
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    for (const s of tailwind) expect(s.load).not.toHaveBeenCalled();
    await openSearch();
    for (const s of tailwind) expect(s.load).toHaveBeenCalledOnce();
    await screen.getByRole('combobox').fill('brand');
    const group = screen.getByRole('listbox').getByRole('group', { name: 'Tailwind CSS' });
    const option = group.getByRole('option', { name: /bg-brand-500/ });
    await expect.element(option).toMatchTextContent('Background Color');
    const swatch = option.element().querySelector<HTMLElement>('.swatch');
    expect(swatch && getComputedStyle(swatch).backgroundColor).toBe('rgb(255, 62, 0)');
    await screen.getByRole('combobox').fill('text-lg');
    await expect.element(screen.getByRole('option', { name: /text-lg/ }).first()).toBeInTheDocument();
    expect(
      screen
        .getByRole('option', { name: /text-lg/ })
        .first()
        .element()
        .querySelector('.swatch')
    ).toBeNull();
  });

  it('says No matches for a Tailwind CSS query only once the Tailwind CSS entries are in', async () => {
    const { tailwind, props } = setupTailwind();
    let resolve!: (m: { default: TailwindSource }) => void;
    tailwind[0].load = () => new Promise((r) => (resolve = r));
    const screen = await render(App, { props });
    await openSearch();
    const dialog = screen.getByRole('dialog');
    await screen.getByRole('combobox').fill('brand');
    // the components' metadata is in, and none of them matches
    await expect.element(dialog.getByText('No matches', { exact: true }).first()).not.toBeInTheDocument();
    await expect.element(dialog.getByRole('status')).toHaveTextContent('');
    resolve({ default: tailwindSource });
    await expect.element(dialog.getByRole('status')).toHaveTextContent('Results: 2');
  });

  it('a component group says No matches without waiting for the Tailwind CSS entries', async () => {
    const { tailwind, props } = setupTailwind();
    tailwind[0].load = () => new Promise(() => {});
    const screen = await render(App, { props });
    await openSearch();
    const dialog = screen.getByRole('dialog');
    await dialog.getByRole('group', { name: 'Groups' }).getByRole('button', { name: 'ui' }).click();
    await screen.getByRole('combobox').fill('nothing-matches');
    await expect.element(dialog.getByRole('status')).toHaveTextContent('No matches');
  });

  it('draws the light value of a light-dark() colour in a dark catalog, as the samples do', async () => {
    const { props } = setup();
    const value = 'light-dark(#00aa00, #aa0000)';
    const adaptive: TailwindSource = {
      ...tailwindSource,
      categories: [
        {
          id: 'background-color',
          title: 'Background Color',
          tokens: [{ class: 'bg-adaptive', cssVariable: '--color-adaptive', value }]
        }
      ],
      variables: { '--color-adaptive': value }
    };
    const tailwind: TailwindListItem[] = [
      { id: 'app', file: 'src/app.css', error: null, load: () => Promise.resolve({ default: adaptive }) }
    ];
    localStorage.setItem('svelte-zukan:theme', 'dark');
    // the catalog page sets it from its theme; here App is rendered into a container, which that rule does not match
    document.documentElement.style.colorScheme = 'dark';
    try {
      const screen = await render(App, { props: { ...props, tailwind } });
      await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
      await openSearch();
      await screen.getByRole('combobox').fill('bg-adaptive');
      const option = screen.getByRole('option', { name: /bg-adaptive/ });
      await expect.element(option).toBeInTheDocument();
      const swatch = option.element().querySelector<HTMLElement>('.swatch');
      expect(swatch && getComputedStyle(swatch).backgroundColor).toBe('rgb(0, 170, 0)');
    } finally {
      document.documentElement.style.colorScheme = '';
    }
  });

  it('finds a category by its title in the catalog language and opens it unfiltered', async () => {
    const { props } = setupTailwind(undefined, 'ja');
    const screen = await render(App, { props });
    await openSearch();
    await screen.getByRole('combobox').fill('フォントサイズ');
    await screen.getByRole('option', { name: /フォントサイズ/ }).click();
    await expect.poll(() => location.hash).toBe('#/tailwind?source=app&category=font-size');
    await expect.element(screen.getByRole('searchbox', { name: messages.ja.filterTokens })).toHaveValue('');
  });

  it('the Tailwind CSS filter narrows to Tailwind results', async () => {
    const { props } = setupTailwind();
    const screen = await render(App, { props });
    await openSearch();
    await screen.getByRole('combobox').fill('c');
    const results = screen.getByRole('listbox');
    await expect.element(results.getByRole('group', { name: 'Tailwind CSS' })).toBeInTheDocument();
    await expect.element(results.getByRole('group', { name: 'Components' })).toBeInTheDocument();
    const filter = screen.getByRole('group', { name: 'Groups' });
    await filter.getByRole('button', { name: 'Tailwind CSS' }).click();
    await expect.element(results.getByRole('group', { name: 'Components' })).not.toBeInTheDocument();
    await expect.element(results.getByRole('group', { name: 'Sections' })).not.toBeInTheDocument();
    await expect.element(results.getByRole('group', { name: 'Tailwind CSS' })).toBeInTheDocument();
    await filter.getByRole('button', { name: 'ui' }).click();
    await expect.element(results.getByRole('group', { name: 'Tailwind CSS' })).not.toBeInTheDocument();
  });

  it('Enter opens the Tailwind page filtered to the token', async () => {
    const { props } = setupTailwind();
    const screen = await render(App, { props });
    await openSearch();
    await screen.getByRole('combobox').fill('brand');
    await expect.element(screen.getByRole('option', { name: /bg-brand-500/ })).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => location.hash).toBe('#/tailwind?source=app&category=background-color&q=bg-brand-500');
    await expect.element(screen.getByRole('searchbox', { name: 'Filter tokens' })).toHaveValue('bg-brand-500');
    await expect
      .poll(() =>
        [...(screen.container.querySelector('iframe')?.contentDocument?.querySelectorAll('[data-token]') ?? [])].map(
          (el) => el.getAttribute('data-token')
        )
      )
      .toEqual(['bg-brand-500']);
  });

  it('says it covers Tailwind CSS tokens, in the input and in the shortcuts', async () => {
    const { props } = setupTailwind();
    const screen = await render(App, { props });
    await userEvent.keyboard('?');
    await expect
      .element(screen.getByRole('dialog', { name: 'Keyboard shortcuts' }))
      .toMatchTextContent('Search names, sections, props, descriptions and Tailwind CSS tokens');
    await userEvent.keyboard('{Escape}');
    await openSearch();
    await expect
      .element(screen.getByRole('combobox'))
      .toHaveAttribute('placeholder', 'Names, sections, props, descriptions and Tailwind CSS tokens');
  });

  it('shows the file of each entry only when there are several', async () => {
    const { props } = setupTailwind();
    const entry = (id: string, file: string): TailwindListItem => ({
      id,
      file,
      error: null,
      load: () => Promise.resolve({ default: { ...tailwindSource, id, file } })
    });
    const two = await render(App, {
      props: { ...props, tailwind: [entry('app', 'src/app.css'), entry('theme', 'src/theme.css')] }
    });
    await openSearch();
    await two.getByRole('combobox').fill('bg-brand');
    const options = two.getByRole('option', { name: /bg-brand-500/ });
    await expect
      .poll(() => options.elements().map((o) => o.textContent!.replace(/\s+/g, ' ').trim()))
      .toEqual(['bg-brand-500 Background Color · src/app.css', 'bg-brand-500 Background Color · src/theme.css']);
    await two.getByRole('combobox').fill('font size');
    await expect.element(two.getByRole('option', { name: /Font Size/ }).first()).toMatchTextContent('src/app.css');
    two.unmount();
    document.querySelector('dialog')?.close();

    const one = await render(App, { props: { ...props, tailwind: [entry('app', 'src/app.css')] } });
    await openSearch();
    await one.getByRole('combobox').fill('bg-brand');
    await expect
      .poll(() =>
        one
          .getByRole('option')
          .elements()
          .map((o) => o.textContent!.replace(/\s+/g, ' ').trim())
      )
      .toEqual(['bg-brand-500 Background Color']);
  });

  it('leaves out entries with an error: no Tailwind CSS search when all have one, no file for the only usable one', async () => {
    const { props } = setupTailwind();
    const errored = (id: string, file: string): TailwindListItem => ({
      id,
      file,
      error: 'broken',
      load: vi.fn(() => Promise.resolve({ default: tailwindSource }))
    });
    const allErrors = [errored('a', 'src/a.css'), errored('b', 'src/b.css')];
    const none = await render(App, { props: { ...props, tailwind: allErrors } });
    await userEvent.keyboard('?');
    await expect
      .element(none.getByRole('dialog', { name: 'Keyboard shortcuts' }))
      .toMatchTextContent('Search names, sections, props and descriptions');
    await userEvent.keyboard('{Escape}');
    await openSearch();
    await expect
      .element(none.getByRole('combobox'))
      .toHaveAttribute('placeholder', 'Names, sections, props and descriptions');
    expect(none.getByRole('button', { name: 'Tailwind CSS' }).query()).toBeNull();
    for (const s of allErrors) expect(s.load).not.toHaveBeenCalled();
    none.unmount();
    document.querySelector('dialog')?.close();

    const usable = {
      id: 'app',
      file: 'src/app.css',
      error: null,
      load: () => Promise.resolve({ default: tailwindSource })
    };
    const one = await render(App, { props: { ...props, tailwind: [usable, errored('b', 'src/b.css')] } });
    await openSearch();
    await one.getByRole('combobox').fill('bg-brand');
    await expect
      .poll(() =>
        one
          .getByRole('option')
          .elements()
          .map((o) => o.textContent!.replace(/\s+/g, ' ').trim())
      )
      .toEqual(['bg-brand-500 Background Color']);
  });

  it('selects the first result again once the Tailwind CSS entries are in', async () => {
    const { tailwind, props } = setupTailwind();
    let resolve!: (m: { default: TailwindSource }) => void;
    tailwind[0].load = () => new Promise((r) => (resolve = r));
    const screen = await render(App, { props });
    await openSearch();
    await screen.getByRole('combobox').fill('card');
    await expect.element(screen.getByRole('option', { name: /Grid of cards/ })).toBeInTheDocument();
    await userEvent.keyboard('{ArrowDown}');
    await expect.element(screen.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');
    const [colors, ...rest] = tailwindSource.categories;
    const card = { class: 'bg-card', cssVariable: '--color-card', value: '#eee' };
    resolve({ default: { ...tailwindSource, categories: [{ ...colors, tokens: [...colors.tokens, card] }, ...rest] } });
    await expect.element(screen.getByRole('option', { name: /bg-card/ })).toBeInTheDocument();
    await expect.element(screen.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  });

  it('the Tailwind CSS filter says No matches once the Tailwind CSS entries are in, without the components', async () => {
    const { catalog, tailwind, props } = setupTailwind();
    catalog[0].meta = vi.fn(() => new Promise<never>(() => {}));
    let resolve!: (m: { default: TailwindSource }) => void;
    tailwind[0].load = () => new Promise((r) => (resolve = r));
    const screen = await render(App, { props });
    await openSearch();
    const dialog = screen.getByRole('dialog');
    await dialog.getByRole('group', { name: 'Groups' }).getByRole('button', { name: 'Tailwind CSS' }).click();
    await screen.getByRole('combobox').fill('nothing-matches');
    await tick();
    await expect.element(dialog.getByRole('status')).toHaveTextContent('');
    resolve({ default: tailwindSource });
    await expect.element(dialog.getByRole('status')).toHaveTextContent('No matches');
  });

  it('leaves out an entry whose data has an error', async () => {
    const { props } = setupTailwind();
    const failed: TailwindListItem = {
      id: 'app',
      file: 'src/app.css',
      error: null,
      load: () => Promise.resolve({ default: { ...tailwindSource, error: 'could not compile' } })
    };
    const screen = await render(App, { props: { ...props, tailwind: [failed] } });
    await openSearch();
    await screen.getByRole('combobox').fill('bg-brand');
    await expect.element(screen.getByRole('dialog').getByRole('status')).toHaveTextContent('No matches');
  });

  it('opens a variable of Full config in Full config', async () => {
    const { props } = setupTailwind();
    const screen = await render(App, { props });
    await openSearch();
    await screen.getByRole('combobox').fill('--text-lg');
    const option = screen.getByRole('option', { name: /--text-lg.*Full config/ });
    await option.click();
    await expect.poll(() => location.hash).toBe('#/tailwind?source=app&category=full-config&q=--text-lg');
  });

  it('has no Tailwind CSS group or filter without Tailwind data', async () => {
    const { props } = setup();
    const screen = await render(App, { props: { ...props, tailwind: [] } });
    await openSearch();
    await screen.getByRole('combobox').fill('c');
    await expect.element(screen.getByRole('group', { name: 'Components' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Tailwind CSS' }).query()).toBeNull();
    expect(screen.getByRole('button', { name: 'Tailwind CSS' }).query()).toBeNull();
    expect(
      screen
        .getByRole('group', { name: 'Groups' })
        .getByRole('button')
        .elements()
        .map((b) => b.textContent!.trim())
    ).toEqual(['All', 'ui', 'examples']);
    await expect
      .element(screen.getByRole('combobox'))
      .toHaveAttribute('placeholder', 'Names, sections, props and descriptions');
  });
});
