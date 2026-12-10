import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { TailwindSource, ZukanMeta } from '../types.js';
import App from './App.svelte';
import Catalog from './Catalog.test.svelte';
import Wrapper from './Wrapper.test.svelte';
import { modifier } from './SearchDialog.svelte';
import bundledLogo from './logo.svg?url';

// a negative assertion needs the hashchange to have been handled first
async function setHash(hash: string) {
  const changed = new Promise((r) => addEventListener('hashchange', r, { once: true }));
  location.hash = hash;
  await changed;
  await tick();
}

const load = () => Promise.resolve({ default: Catalog });
const meta = () => Promise.resolve<{ default: ZukanMeta }>({ default: { sections: [], doc: null } });

function setup(hash: string) {
  location.hash = hash;
  const wrapper = vi.fn(() => Promise.resolve({ default: Wrapper }));
  const catalog = [{ group: 'ui', name: 'Card', dir: '', path: 'ui/Card', load, meta }];
  const searched = [{ group: 'ui', dirs: ['src', '../lib'] }];
  return {
    wrapper,
    props: { catalog, logo: null as string | null, wrapper, title: 'zukan', locale: 'en' as 'en' | 'ja', searched }
  };
}

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(() => {
  history.replaceState(null, '', location.pathname + location.search);
  // T stores the theme it switches to
  localStorage.removeItem('svelte-zukan:theme');
});

describe('App', () => {
  it('the list does not load the wrapper', async () => {
    const { wrapper, props } = setup('');
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: 'Components' })).toBeInTheDocument();
    await expect.element(screen.getByRole('navigation', { name: 'Components' })).toBeInTheDocument();
    expect(document.title).toBe('zukan');
    expect(wrapper).not.toHaveBeenCalled();
  });

  it('a detail page sets the title and does not load the wrapper', async () => {
    const { wrapper, props } = setup('#/ui/Card');
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    expect(document.title).toBe('Card | zukan');
    expect(wrapper).not.toHaveBeenCalled();
  });

  it('a preview renders only the section inside the wrapper', async () => {
    const { wrapper, props } = setup('#/preview/ui/Card?section=Two');
    const screen = await render(App, { props });
    await expect.element(screen.getByTestId('wrapper').getByText('two')).toBeInTheDocument();
    await expect.element(screen.getByText('one')).not.toBeInTheDocument();
    expect(wrapper).toHaveBeenCalledOnce();
    expect(screen.container.querySelector('nav')).toBeNull();
  });

  it('a preview without a section renders every section', async () => {
    const { props } = setup('#/preview/ui/Card');
    const screen = await render(App, { props });
    await expect.element(screen.getByText('one')).toBeInTheDocument();
    await expect.element(screen.getByText('two')).toBeInTheDocument();
  });

  it('a preview is marked as settled only once its component is in', async () => {
    const { props } = setup('#/preview/ui/Card?section=Two');
    let resolve!: (mod: { default: typeof Catalog }) => void;
    props.catalog[0].load = () => new Promise((r) => (resolve = r));
    const screen = await render(App, { props });
    const preview = screen.container.querySelector('[data-zukan-preview]')!;
    await tick();
    expect(preview.hasAttribute('data-zukan-ready')).toBe(false);
    resolve({ default: Catalog });
    await expect.element(screen.getByText('two')).toBeInTheDocument();
    await expect.poll(() => preview.hasAttribute('data-zukan-ready')).toBe(true);
  });

  it('a preview shows a component that throws while rendering as an error, and marks the page as settled', async () => {
    const { props } = setup('#/preview/ui/Card?section=Two');
    const throws = () => {
      throw new Error('boom');
    };
    props.catalog[0].load = () => Promise.resolve({ default: throws as unknown as typeof Catalog });
    const screen = await render(App, { props });
    await expect.element(screen.getByText('Failed to render: boom')).toHaveAttribute('data-zukan-error');
    await expect
      .poll(() => screen.container.querySelector('[data-zukan-preview]')?.hasAttribute('data-zukan-ready'))
      .toBe(true);
  });

  it('a preview marks the page once the section is in', async () => {
    const { props } = setup('#/preview/ui/Card?section=Two');
    const screen = await render(App, { props });
    await expect
      .poll(() => screen.container.querySelector('[data-zukan-preview][data-zukan-ready]')?.textContent?.trim())
      .toBe('two');
  });

  it('a preview page applies the stored theme', async () => {
    localStorage.setItem('svelte-zukan:theme', 'dark');
    try {
      const { props } = setup('#/preview/ui/Card?section=Two');
      const screen = await render(App, { props });
      await expect.element(screen.getByTestId('wrapper').getByText('two')).toBeInTheDocument();
      expect(document.documentElement.style.colorScheme).toBe('dark');
    } finally {
      localStorage.removeItem('svelte-zukan:theme');
      document.documentElement.style.colorScheme = '';
      document.documentElement.style.backgroundColor = '';
    }
  });

  it("a preview page with a theme keeps the html background of the app's CSS, which arrives with the wrapper", async () => {
    const style = document.createElement('style');
    style.textContent = 'html{background-color:rgb(250, 250, 250)}';
    try {
      const { props } = setup('#/preview/ui/Card?section=Two&theme=dark');
      props.wrapper = vi.fn(() => {
        document.head.append(style);
        return Promise.resolve({ default: Wrapper });
      });
      const screen = await render(App, { props });
      await expect.element(screen.getByTestId('wrapper').getByText('two')).toBeInTheDocument();
      await expect.poll(() => document.documentElement.style.backgroundColor).toBe('');
      expect(getComputedStyle(document.documentElement).backgroundColor).toBe('rgb(250, 250, 250)');
      expect(document.documentElement.style.colorScheme).toBe('dark');
    } finally {
      style.remove();
      document.documentElement.style.colorScheme = '';
      document.documentElement.style.backgroundColor = '';
    }
  });

  it('a preview that is gone before its wrapper loads leaves the page background to the one after it', async () => {
    let resolve!: (value: { default: typeof Wrapper }) => void;
    try {
      const { props } = setup('#/preview/ui/Card?section=Two&theme=dark');
      props.wrapper = vi.fn(() => new Promise((r) => (resolve = r)));
      const screen = await render(App, { props });
      screen.unmount();
      document.documentElement.style.backgroundColor = 'rgb(1, 2, 3)';
      resolve({ default: Wrapper });
      await new Promise((r) => setTimeout(r, 50));
      expect(document.documentElement.style.backgroundColor).toBe('rgb(1, 2, 3)');
    } finally {
      document.documentElement.style.colorScheme = '';
      document.documentElement.style.backgroundColor = '';
    }
  });

  it('a preview inside the catalog leaves the theme to its frame', async () => {
    localStorage.setItem('svelte-zukan:theme', 'dark');
    // the catalog page that frames it: same path, another window
    vi.stubGlobal('parent', { location: { pathname: location.pathname } });
    try {
      const { props } = setup('#/preview/ui/Card?section=Two');
      const screen = await render(App, { props });
      await expect.element(screen.getByTestId('wrapper').getByText('two')).toBeInTheDocument();
      expect(document.documentElement.style.colorScheme).toBe('');
    } finally {
      vi.unstubAllGlobals();
      localStorage.removeItem('svelte-zukan:theme');
    }
  });

  it('shows the logo image with the title as its alt text', async () => {
    const { props } = setup('');
    props.logo = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E';
    props.title = 'My UI';
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('img', { name: 'My UI' })).toBeInTheDocument();
  });

  it('the theme switch changes the catalog and is remembered', async () => {
    localStorage.setItem('svelte-zukan:theme', 'light');
    try {
      const { props } = setup('#/ui/Card');
      const screen = await render(App, { props });
      const zukan = screen.container.querySelector('.zukan')!;
      const toggle = screen.getByRole('button', { name: 'Dark mode' });
      expect(zukan.getAttribute('data-theme')).toBe('light');
      await expect.element(toggle).toHaveAttribute('aria-pressed', 'false');
      await toggle.click();
      expect(zukan.getAttribute('data-theme')).toBe('dark');
      await expect.element(toggle).toHaveAttribute('aria-pressed', 'true');
      expect(getComputedStyle(zukan).backgroundColor).toBe('rgb(13, 17, 23)');
      expect(localStorage.getItem('svelte-zukan:theme')).toBe('dark');
    } finally {
      localStorage.removeItem('svelte-zukan:theme');
    }
  });

  it('starts from the stored theme', async () => {
    localStorage.setItem('svelte-zukan:theme', 'dark');
    try {
      const { props } = setup('');
      const screen = await render(App, { props });
      expect(screen.container.querySelector('.zukan')!.getAttribute('data-theme')).toBe('dark');
    } finally {
      localStorage.removeItem('svelte-zukan:theme');
    }
  });

  it('the theme switch still works when storage throws', async () => {
    localStorage.setItem('svelte-zukan:theme', 'light');
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      const { props } = setup('');
      const screen = await render(App, { props });
      await screen.getByRole('button', { name: 'Dark mode' }).click();
      expect(screen.container.querySelector('.zukan')!.getAttribute('data-theme')).toBe('dark');
    } finally {
      spy.mockRestore();
      localStorage.removeItem('svelte-zukan:theme');
    }
  });

  it('the theme option fixes the theme and removes the switch', async () => {
    localStorage.setItem('svelte-zukan:theme', 'dark');
    try {
      const { props } = setup('#/ui/Card?theme=dark');
      const screen = await render(App, { props: { ...props, fixedTheme: 'light' as const } });
      const zukan = screen.container.querySelector('.zukan')!;
      expect(zukan.getAttribute('data-theme')).toBe('light');
      await expect.element(screen.getByRole('button', { name: 'Dark mode' })).not.toBeInTheDocument();
      await userEvent.keyboard('t');
      expect(zukan.getAttribute('data-theme')).toBe('light');
      const changed = new Promise((resolve) => addEventListener('hashchange', resolve, { once: true }));
      location.hash = '#/ui/Card?section=One&theme=dark';
      await changed;
      await tick();
      expect(zukan.getAttribute('data-theme')).toBe('light');
      expect(localStorage.getItem('svelte-zukan:theme')).toBe('dark');
      await userEvent.keyboard('?');
      await expect.element(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
      expect(screen.getByRole('dialog').getByText('Switch between light and dark').query()).toBeNull();
    } finally {
      localStorage.removeItem('svelte-zukan:theme');
    }
  });

  it('a preview page uses the fixed theme over the link and the stored one', async () => {
    localStorage.setItem('svelte-zukan:theme', 'light');
    try {
      const { props } = setup('#/preview/ui/Card?section=Two&theme=light');
      const screen = await render(App, { props: { ...props, fixedTheme: 'dark' as const } });
      await expect.element(screen.getByTestId('wrapper').getByText('two')).toBeInTheDocument();
      expect(document.documentElement.style.colorScheme).toBe('dark');
    } finally {
      localStorage.removeItem('svelte-zukan:theme');
      document.documentElement.style.colorScheme = '';
      document.documentElement.style.backgroundColor = '';
    }
  });

  it('the skip link moves focus to the main content without changing the route', async () => {
    const { props } = setup('#/ui/Card');
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    await userEvent.keyboard('{Tab}');
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    await expect.element(skip).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect.element(screen.getByRole('main')).toHaveFocus();
    expect(location.hash).toBe('#/ui/Card');
  });

  it('an unknown ID is not found, with ways back to the list and to the search', async () => {
    const { props } = setup('#/ui/Nope');
    const screen = await render(App, { props });
    const main = screen.getByRole('main');
    await expect.element(main.getByRole('heading', { level: 1, name: 'Not found' })).toBeInTheDocument();
    await expect.element(main.getByText(/It may have been renamed or removed/)).toBeInTheDocument();
    await expect.element(main.getByRole('link', { name: 'All components' })).toHaveAttribute('href', '#/');
    await main.getByRole('button', { name: 'Search the catalog' }).click();
    await expect.element(screen.getByRole('combobox')).toHaveFocus();
  });

  it('the list shows each group with a count and links to every entry', async () => {
    const { props } = setup('');
    props.catalog.push({ group: 'ui', name: 'Button', dir: 'forms', path: 'ui/forms/Button', load, meta });
    const screen = await render(App, { props });
    const main = screen.getByRole('main');
    await expect.element(main.getByRole('heading', { level: 2, name: 'ui 2' })).toBeInTheDocument();
    await expect.element(main.getByRole('link', { name: /Button/ })).toHaveAttribute('href', '#/ui/forms/Button');
    await expect.element(main.getByRole('link', { name: /Card/ })).toHaveAttribute('href', '#/ui/Card');
  });

  it('each card shows its first example as an inert thumbnail and the first line of its doc', async () => {
    const { props } = setup('');
    props.catalog[0].meta = () =>
      Promise.resolve({
        default: {
          sections: [
            { title: 'First one', code: '' },
            { title: 'Second', code: '' }
          ],
          doc: '<h2>Heading</h2><p>A card for <code>things</code>.</p><p>More.</p>'
        }
      });
    props.catalog.push({ group: 'ui', name: 'Button', dir: '', path: 'ui/Button', load, meta });
    const screen = await render(App, { props });
    const main = screen.getByRole('main');
    await expect.element(main.getByText('A card for things.')).toBeInTheDocument();
    const thumb = screen.container.querySelector('.thumb iframe')!;
    expect(thumb.getAttribute('src')).toBe(`${location.pathname}#/preview/ui/Card?section=First%20one`);
    expect(thumb.closest('[inert]')).not.toBeNull();
    // without sections there is nothing to show: the initial stands in
    await expect.poll(() => screen.container.querySelectorAll('.thumb .mark').length).toBe(1);
    await main.getByRole('link', { name: 'Button' }).click();
    await expect.element(screen.getByRole('heading', { level: 1, name: /Button/ })).toBeInTheDocument();
  });

  it('the top page shows why the catalog could not be listed, in place of the empty list', async () => {
    const { props } = setup('');
    const listError = 'svelte-zukan: duplicate catalog ID "ui/A":\n  src/A.zukan.svelte\n  src/A/A.zukan.svelte';
    const screen = await render(App, { props: { ...props, catalog: [], listError } });
    await expect.element(screen.getByText(/^Failed to load: svelte-zukan: duplicate catalog ID "ui\/A"/)).toBeVisible();
    await expect.element(screen.getByText('No catalog files found. Searched:')).not.toBeInTheDocument();
  });

  it('a detail page left without its entry by a listing error shows that error, not Not found', async () => {
    const { props } = setup('#/ui/Button');
    const listError = 'svelte-zukan: duplicate catalog ID "ui/Button"';
    const screen = await render(App, { props: { ...props, catalog: [], listError } });
    await expect.element(screen.getByText(`Failed to load: ${listError}`)).toBeVisible();
    await expect.element(screen.getByRole('heading', { name: 'Not found' })).not.toBeInTheDocument();
  });

  it('the top page lists the components without a catalog file, folded, even with no catalog files yet', async () => {
    const { props } = setup('');
    const screen = await render(App, {
      props: { ...props, catalog: [], uncataloged: [{ group: 'ui', file: 'src/lib/Lone.svelte' }] }
    });
    await expect.element(screen.getByText('No catalog files found. Searched:')).toBeInTheDocument();
    const summary = screen.container.querySelector<HTMLElement>('.uncataloged summary')!;
    expect(summary.textContent).toContain('Components without a catalog file');
    await expect.element(screen.getByText('src/lib/Lone.svelte')).not.toBeVisible();
    summary.click();
    await expect.element(screen.getByText('src/lib/Lone.svelte')).toBeVisible();
    // a long path wraps after a slash rather than inside a name
    expect(screen.container.querySelectorAll('.uncataloged code wbr')).toHaveLength(2);
  });

  it('on the dev server, the detail page opens the catalog file and the component in the editor', async () => {
    const { props } = setup('#/ui/Card');
    Object.assign(props.catalog[0], {
      edit: { file: '/repo/src/Card.zukan.svelte', component: '/repo/src/Card.svelte' }
    });
    const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue(new Response(''));
    try {
      const screen = await render(App, { props });
      const group = screen.getByRole('group', { name: 'Open in editor' });
      await group.getByRole('button', { name: 'Card.svelte' }).click();
      expect(fetchSpy).toHaveBeenCalledWith(
        `${location.pathname.replace(/__zukan\/.*$/, '')}__open-in-editor?file=${encodeURIComponent('/repo/src/Card.svelte')}`
      );
      await expect.element(group.getByRole('button', { name: 'Card.zukan.svelte' })).toBeInTheDocument();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("opens the editor through Vite's endpoint under the app's base, which the catalog page is under too", async () => {
    const { props } = setup('#/ui/Card');
    Object.assign(props.catalog[0], { edit: { file: '/repo/src/Card.zukan.svelte', component: null } });
    const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue(new Response(''));
    const page = location.pathname + location.search;
    history.replaceState(history.state, '', '/base/__zukan/' + location.hash);
    try {
      const screen = await render(App, { props });
      await screen.getByRole('group', { name: 'Open in editor' }).getByRole('button').click();
      expect(fetchSpy).toHaveBeenCalledWith(
        `/base/__open-in-editor?file=${encodeURIComponent('/repo/src/Card.zukan.svelte')}`
      );
    } finally {
      history.replaceState(history.state, '', page + location.hash);
      fetchSpy.mockRestore();
    }
  });

  it('without the files (a static build) there is nothing to open', async () => {
    const { props } = setup('#/ui/Card');
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Open in editor' }).query()).toBeNull();
  });

  const three = () => {
    const { props } = setup('#/ui/Card');
    props.catalog.unshift({ group: 'ui', name: 'Alert', dir: '', path: 'ui/Alert', load, meta });
    props.catalog.push({ group: 'ui', name: 'Tabs', dir: '', path: 'ui/Tabs', load, meta });
    return props;
  };

  it('a detail page links to the previous and next components', async () => {
    const screen = await render(App, { props: three() });
    const pager = screen.getByRole('navigation', { name: 'Previous / Next' });
    await expect.element(pager.getByRole('link', { name: /Previous.*Alert/ })).toHaveAttribute('href', '#/ui/Alert');
    await expect.element(pager.getByRole('link', { name: /Next.*Tabs/ })).toHaveAttribute('href', '#/ui/Tabs');
  });

  it('J and K move to the next and previous components', async () => {
    const screen = await render(App, { props: three() });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    await userEvent.keyboard('j');
    await expect.element(screen.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
    await userEvent.keyboard('k');
    await userEvent.keyboard('k');
    await expect.element(screen.getByRole('heading', { level: 1, name: /Alert/ })).toBeInTheDocument();
  });

  it('J, K and T work with Shift or Caps Lock too', async () => {
    const screen = await render(App, { props: three() });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    await userEvent.keyboard('J');
    await expect.element(screen.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
    await userEvent.keyboard('K');
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    const root = document.querySelector('.zukan')!;
    const before = root.getAttribute('data-theme');
    await userEvent.keyboard('T');
    expect(root.getAttribute('data-theme')).not.toBe(before);
  });

  it('J does nothing while typing in the search box', async () => {
    const screen = await render(App, { props: three() });
    await screen.getByRole('searchbox', { name: 'Search' }).fill('');
    screen.getByRole('searchbox', { name: 'Search' }).element().focus();
    await userEvent.keyboard('j');
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
  });

  describe('keys on the page', () => {
    /** a key pressed on the page itself, with nothing focused */
    const press = (key: string, init: KeyboardEventInit = {}, on: Element = document.body) => {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      on.dispatchEvent(e);
      return e;
    };
    const mod = modifier === '⌘' ? { metaKey: true } : { ctrlKey: true };
    const searchOpen = () => document.querySelector<HTMLDialogElement>('.zukan dialog:not(.shortcuts)')!.open;

    it('⌘K (Ctrl K) opens the search and takes the key from the browser; another letter does neither', async () => {
      const screen = await render(App, { props: three() });
      await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
      expect(press('l', mod).defaultPrevented).toBe(false);
      expect(searchOpen()).toBe(false);
      expect(press('k', mod).defaultPrevented).toBe(true);
      await expect.element(screen.getByRole('combobox')).toBeVisible();
    });

    it('takes the keys it acts on from the browser, and leaves the others', async () => {
      const { props } = setup('#/ui/Card');
      props.catalog.push({ group: 'ui', name: 'Tabs', dir: '', path: 'ui/Tabs', load, meta });
      const screen = await render(App, { props });
      await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
      expect(press('x').defaultPrevented).toBe(false);
      expect(press('t').defaultPrevented).toBe(true);
      expect(press('f').defaultPrevented).toBe(true);
      expect(press('j').defaultPrevented).toBe(true);
      await expect.element(screen.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
      // the last one: the shortcuts are a modal dialog
      expect(press('?').defaultPrevented).toBe(true);
    });

    it('J on the list goes to the first component', async () => {
      const { props } = setup('');
      props.catalog.push({ group: 'ui', name: 'Tabs', dir: '', path: 'ui/Tabs', load, meta });
      const screen = await render(App, { props });
      await expect.element(screen.getByRole('heading', { level: 1, name: 'Components' })).toBeInTheDocument();
      await userEvent.keyboard('j');
      await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    });

    it('a preview leaves ⌘K and the keys of the catalog to the component', async () => {
      const props = three();
      location.hash = '#/preview/ui/Card?section=Two';
      const screen = await render(App, { props });
      await expect.element(screen.getByTestId('wrapper').getByText('two')).toBeInTheDocument();
      const theme = document.documentElement.style.colorScheme;
      const reached: string[] = [];
      const listener = (e: KeyboardEvent) => reached.push(e.key);
      document.body.addEventListener('keydown', listener);
      try {
        for (const [key, init] of [
          ['k', mod],
          ['j', {}],
          ['t', {}],
          ['?', {}]
        ] as const)
          expect(press(key, init).defaultPrevented, key).toBe(false);
      } finally {
        document.body.removeEventListener('keydown', listener);
      }
      expect(reached).toEqual(['k', 'j', 't', '?']);
      expect(location.hash).toBe('#/preview/ui/Card?section=Two');
      expect(document.documentElement.style.colorScheme).toBe(theme);
    });

    it('a key typed into a text area or a list box, or pressed in a dialog, stays there', async () => {
      const screen = await render(App, { props: three() });
      await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
      const root = document.querySelector('.zukan')!;
      const theme = root.getAttribute('data-theme');
      const fields = document.createElement('div');
      fields.innerHTML = '<textarea></textarea><select><option>t</option></select>';
      document.body.append(fields);
      try {
        for (const field of fields.children) expect(press('t', {}, field).defaultPrevented).toBe(false);
        await userEvent.keyboard('?');
        const shortcuts = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
        await expect.element(shortcuts).toBeVisible();
        expect(press('t', {}, shortcuts.getByRole('button').element()).defaultPrevented).toBe(false);
        expect(root.getAttribute('data-theme')).toBe(theme);
      } finally {
        fields.remove();
      }
    });

    it('a search picked on the list opens the component', async () => {
      const { props } = setup('');
      props.catalog.push({ group: 'ui', name: 'Tabs', dir: '', path: 'ui/Tabs', load, meta });
      const screen = await render(App, { props });
      await expect.element(screen.getByRole('heading', { level: 1, name: 'Components' })).toBeInTheDocument();
      await userEvent.keyboard(modifier === '⌘' ? '{Meta>}k{/Meta}' : '{Control>}k{/Control}');
      await screen.getByRole('combobox').fill('Tabs');
      await expect.element(screen.getByRole('option', { name: /Tabs/ })).toBeInTheDocument();
      await userEvent.keyboard('{Enter}');
      await expect.element(screen.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
    });
  });

  it.each([
    [true, 'dark'],
    [false, 'light']
  ])("starts from the system's color scheme when no theme is stored (dark: %s)", async (dark, theme) => {
    const real = window.matchMedia.bind(window);
    const spy = vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
      const list = real(query);
      if (query === '(prefers-color-scheme: dark)') Object.defineProperty(list, 'matches', { value: dark });
      return list;
    });
    try {
      const { props } = setup('');
      const screen = await render(App, { props });
      expect(screen.container.querySelector('.zukan')!.getAttribute('data-theme')).toBe(theme);
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps the rest of the history entry's state when it remembers the route", async () => {
    const { props } = setup('#/ui/Card');
    history.replaceState({ kept: 1 }, '');
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    expect(history.state).toEqual({ kept: 1, zukanHash: '#/ui/Card' });
  });

  it('replaces a history state that is no object, which has nothing to keep', async () => {
    const { props } = setup('#/ui/Card');
    history.replaceState('kept', '');
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    expect(history.state).toEqual({ zukanHash: '#/ui/Card' });
  });

  it('has no Tailwind item without Tailwind data', async () => {
    const { props } = setup('');
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('navigation', { name: 'Components' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Tailwind/ }).query()).toBeNull();
  });

  it('links one Tailwind item per entry, with the file when there are several', async () => {
    const tw = (id: string, file: string) => ({
      id,
      file,
      error: null,
      load: () => new Promise<never>(() => {})
    });
    const { props } = setup('');
    const one = await render(App, { props: { ...props, tailwind: [tw('a', 'src/app.css')] } });
    const nav = one.getByRole('navigation', { name: 'Components' });
    await expect
      .element(nav.getByRole('link', { name: 'Tailwind CSS', exact: true }))
      .toHaveAttribute('href', '#/tailwind?source=a');
    one.unmount();
    const two = await render(App, {
      props: { ...props, tailwind: [tw('a', 'src/app.css'), tw('b', 'src/theme.css')] }
    });
    const link = two.getByRole('link', { name: 'Tailwind CSS (src/theme.css)' });
    await expect.element(link).toHaveAttribute('href', '#/tailwind?source=b');
    await expect.element(link).not.toHaveAttribute('aria-current');
    await setHash('#/tailwind');
    // without a source the first entry is shown
    await expect
      .element(two.getByRole('link', { name: 'Tailwind CSS (src/app.css)' }))
      .toHaveAttribute('aria-current', 'page');
    // J and K do nothing on the Tailwind page
    await userEvent.keyboard('j');
    await userEvent.keyboard('k');
    expect(location.hash).toBe('#/tailwind');
    // an unknown source shows the first entry too
    await setHash('#/tailwind?source=nope');
    await expect
      .element(two.getByRole('link', { name: 'Tailwind CSS (src/app.css)' }))
      .toHaveAttribute('aria-current', 'page');
  });

  it('T switches the theme and F expands the preview in view', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = () =>
      Promise.resolve({
        default: {
          sections: [
            { title: 'One', code: '' },
            { title: 'Two', code: '' }
          ],
          doc: null
        }
      });
    const screen = await render(App, { props });
    await expect.element(screen.getByTitle('One')).toBeInTheDocument();
    const root = document.querySelector('.zukan')!;
    const before = root.getAttribute('data-theme');
    await userEvent.keyboard('t');
    expect(root.getAttribute('data-theme')).not.toBe(before);
    await userEvent.keyboard('f');
    await expect.poll(() => document.querySelectorAll('.preview.expanded').length).toBe(1);
    // the one in view: which heading the observer saw last depends on the page's scroll position
    expect(['One', 'Two']).toContain(document.querySelector('.preview.expanded iframe')!.getAttribute('title'));
    await userEvent.keyboard('f');
    await expect.poll(() => document.querySelectorAll('.preview.expanded').length).toBe(0);
  });

  it('F moves the focus into the expanded preview, and leaving it brings the focus back', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = twoSections;
    const screen = await render(App, { props });
    const link = screen.getByRole('heading', { level: 2, name: 'One' }).getByRole('link');
    await expect.element(link).toBeInTheDocument();
    for (const leave of ['f', '{Escape}']) {
      (link.element() as HTMLElement).focus();
      await userEvent.keyboard('f');
      await expect.element(screen.getByRole('button', { name: 'Exit expanded view (Esc)' })).toHaveFocus();
      await userEvent.keyboard(leave);
      await expect.poll(() => document.querySelectorAll('.preview.expanded').length).toBe(0);
      await expect.element(link).toHaveFocus();
    }
  });

  it('going to another place on the page leaves the expanded preview and shows that place', async () => {
    const { props } = setup('#/ui/Card?section=One');
    props.catalog[0].meta = withProps();
    const screen = await render(App, { props });
    document.body.style.minHeight = '5000px';
    try {
      const link = screen.getByRole('heading', { level: 2, name: 'One' }).getByRole('link');
      await expect.element(link).toBeInTheDocument();
      // the URL marks the first section, which F then expands
      const expand = async () => {
        if (location.hash !== '#/ui/Card?section=One') await setHash('#/ui/Card?section=One');
        (link.element() as HTMLElement).focus({ preventScroll: true });
        await userEvent.keyboard('f');
        await expect.poll(() => document.querySelector('.preview.expanded iframe')?.getAttribute('title')).toBe('One');
      };
      await expand();
      await setHash('#/ui/Card?section=Two');
      await expect.poll(() => document.querySelectorAll('.preview.expanded').length).toBe(0);
      const two = screen.getByRole('heading', { level: 2, name: 'Two' }).element();
      await expect.poll(() => Math.round(two.getBoundingClientRect().top)).toBe(0);

      await expand();
      await setHash('#/ui/Card?section=');
      await expect.poll(() => document.querySelectorAll('.preview.expanded').length).toBe(0);
      const heading = document.getElementById('zukan-props')!;
      await expect.poll(() => Math.round(heading.getBoundingClientRect().top)).toBe(0);
      expect(document.activeElement).toBe(heading);

      await expand();
      await setHash('#/ui/Card');
      await expect.poll(() => document.querySelectorAll('.preview.expanded').length).toBe(0);
    } finally {
      document.body.style.minHeight = '';
    }
  });

  // the doc keeps every heading below the top third until the test scrolls
  const withProps =
    (doc = '<div style="height: 1000px"></div>') =>
    () =>
      Promise.resolve({
        default: {
          sections: [
            { title: 'One', code: '' },
            { title: 'Two', code: '' }
          ],
          doc,
          props: [
            {
              name: 'a',
              type: 'string',
              default: null,
              required: true,
              bindable: false,
              // keeps the first section's heading below the top third when the props heading is at the top
              description: '<div style="height: 1000px"></div>'
            }
          ],
          propsType: null
        }
      });

  // the observer marks the heading in the top third of the window
  async function scrollToProps(screen: Awaited<ReturnType<typeof render>>) {
    const link = screen.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Props' });
    await expect.element(link).toBeInTheDocument();
    document.getElementById('zukan-props')!.scrollIntoView();
    await expect.element(link).toHaveAttribute('aria-current', 'location');
  }

  it('marks the last heading scrolled past after a jump that skips the top third', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = withProps();
    const screen = await render(App, { props });
    document.body.style.minHeight = '5000px';
    try {
      await scrollToProps(screen);
      // as dragging the scrollbar or a find in the page does: no frame has a heading in the top third
      scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
      const toc = screen.getByRole('navigation', { name: 'On this page' });
      await expect.element(toc.getByRole('link', { name: 'Two' })).toHaveAttribute('aria-current', 'location');
    } finally {
      document.body.style.minHeight = '';
    }
  });

  it('marks no heading after a jump back above the first one', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = withProps();
    const screen = await render(App, { props });
    document.body.style.minHeight = '5000px';
    try {
      await scrollToProps(screen);
      scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
      const toc = screen.getByRole('navigation', { name: 'On this page' });
      await expect.element(toc.getByRole('link', { name: 'Two' })).toHaveAttribute('aria-current', 'location');
      scrollTo({ top: 0, behavior: 'instant' });
      await expect.element(toc.getByRole('link', { name: 'Two' })).not.toHaveAttribute('aria-current');
      expect(toc.element().querySelector('[aria-current]')).toBeNull();
    } finally {
      document.body.style.minHeight = '';
    }
  });

  it('F with the props in view expands the first section', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = withProps();
    const screen = await render(App, { props });
    document.body.style.minHeight = '5000px';
    try {
      await scrollToProps(screen);
      await userEvent.keyboard('f');
      await expect.poll(() => document.querySelector('.preview.expanded iframe')?.getAttribute('title')).toBe('One');
    } finally {
      document.body.style.minHeight = '';
    }
  });

  it('a link in the doc to a section scrolls to it and leaves the keyboard on the link', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = withProps('<p><a href="#/ui/Card?section=Two">to two</a></p>');
    const screen = await render(App, { props });
    document.body.style.minHeight = '5000px';
    try {
      const link = screen.getByRole('link', { name: 'to two' });
      await link.click();
      await expect.poll(() => location.hash).toBe('#/ui/Card?section=Two');
      const two = screen.getByRole('heading', { level: 2, name: 'Two' });
      await expect.poll(() => Math.round(two.element().getBoundingClientRect().top)).toBe(0);
      await expect.element(link).toHaveFocus();
    } finally {
      document.body.style.minHeight = '';
    }
  });

  it('F expands the section in view, not the first one', async () => {
    const { props } = setup('#/ui/Card?section=Two');
    props.catalog[0].meta = withProps();
    const screen = await render(App, { props });
    await expect
      .element(screen.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Two' }))
      .toHaveAttribute('aria-current', 'location');
    await userEvent.keyboard('f');
    await expect.poll(() => document.querySelector('.preview.expanded iframe')?.getAttribute('title')).toBe('Two');
  });

  it('the next page starts with nothing marked or expanded', async () => {
    const props = three();
    props.catalog[1].meta = withProps();
    props.catalog[2].meta = withProps();
    const screen = await render(App, { props });
    document.body.style.minHeight = '5000px';
    try {
      await scrollToProps(screen);
      await userEvent.keyboard('j');
      await expect.element(screen.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
      const link = screen.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Props' });
      await expect.element(link).toBeInTheDocument();
      await expect.element(link).not.toHaveAttribute('aria-current');
      await userEvent.keyboard('k');
      await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
      await userEvent.keyboard('f');
      await expect.poll(() => document.querySelectorAll('.preview.expanded').length).toBe(1);
      await userEvent.keyboard('j');
      await expect.element(screen.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
      await expect.element(screen.getByTitle('One')).toBeInTheDocument();
      expect(document.querySelectorAll('.preview.expanded').length).toBe(0);
      // one press, not two
      await userEvent.keyboard('f');
      await expect.poll(() => document.querySelectorAll('.preview.expanded').length).toBe(1);
    } finally {
      document.body.style.minHeight = '';
    }
  });

  it('arrow keys move through the component list and fold folders', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog.push({ group: 'ui', name: 'Button', dir: 'forms', path: 'ui/forms/Button', load, meta });
    const screen = await render(App, { props });
    const nav = screen.getByRole('navigation', { name: 'Components' });
    const card = nav.getByRole('link', { name: 'Card' }).element() as HTMLElement;
    const folder = nav.getByText('forms').element().closest('summary')!;
    const button = nav.getByRole('link', { name: 'Button' }).element() as HTMLElement;
    // the tree's order: folders and entries as they were found, Card first
    card.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(folder);
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(button);
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(folder);
    await userEvent.keyboard('{ArrowLeft}');
    expect(folder.parentElement!.hasAttribute('open')).toBe(false);
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(folder);
    await userEvent.keyboard('{ArrowRight}');
    expect(folder.parentElement!.hasAttribute('open')).toBe(true);
    await userEvent.keyboard('{Home}');
    expect(document.activeElement).toBe(card);
  });

  describe('the component tree', () => {
    async function tree() {
      const { props } = setup('#/ui/Card');
      props.catalog.push(
        { group: 'ui', name: 'Button', dir: 'forms', path: 'ui/forms/Button', load, meta },
        { group: 'ui', name: 'Tabs', dir: '', path: 'ui/Tabs', load, meta }
      );
      const screen = await render(App, { props });
      const nav = screen.getByRole('navigation', { name: 'Components' });
      const link = (name: string) => nav.getByRole('link', { name, exact: true }).element() as HTMLElement;
      const folder = nav.getByText('forms').element().closest('summary')!;
      return { card: link('Card'), folder, button: link('Button'), tabs: link('Tabs') };
    }
    const press = (on: Element, key: string, init: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      on.dispatchEvent(e);
      return e.defaultPrevented;
    };

    it('↑ and End move too, past the entries of a closed folder', async () => {
      const { card, folder, button, tabs } = await tree();
      tabs.focus();
      await userEvent.keyboard('{ArrowUp}');
      expect(document.activeElement).toBe(button);
      card.focus();
      await userEvent.keyboard('{End}');
      expect(document.activeElement).toBe(tabs);
      (folder.parentElement as HTMLDetailsElement).open = false;
      folder.focus();
      await userEvent.keyboard('{ArrowDown}');
      expect(document.activeElement).toBe(tabs);
      await userEvent.keyboard('{ArrowUp}');
      expect(document.activeElement).toBe(folder);
    });

    it('→ on an open folder moves to its first entry', async () => {
      const { folder, button } = await tree();
      folder.focus();
      await userEvent.keyboard('{ArrowRight}');
      expect(document.activeElement).toBe(button);
      expect(folder.parentElement!.hasAttribute('open')).toBe(true);
    });

    it('← on an entry outside any folder stays there', async () => {
      const { card } = await tree();
      card.focus();
      expect(press(card, 'ArrowLeft')).toBe(true);
      expect(document.activeElement).toBe(card);
    });

    it('takes the keys it moves with from the browser, and leaves it the rest', async () => {
      const { card, folder } = await tree();
      card.focus();
      for (const init of [{ shiftKey: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
        expect(press(card, 'ArrowDown', init)).toBe(false);
        expect(document.activeElement).toBe(card);
      }
      // only a folder opens
      expect(press(card, 'ArrowRight')).toBe(false);
      expect(press(card, 'a')).toBe(false);
      expect(press(card, 'ArrowDown')).toBe(true);
      expect(document.activeElement).toBe(folder);
    });
  });

  it('? and the sidebar button open the shortcuts', async () => {
    const screen = await render(App, { props: three() });
    const dialog = screen.container.querySelector('dialog')!;
    await screen.getByRole('button', { name: 'Keyboard shortcuts' }).click();
    await expect.poll(() => dialog.open).toBe(true);
    await expect.element(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await screen.getByRole('button', { name: 'Close' }).click();
    await expect.poll(() => dialog.open).toBe(false);
    await userEvent.keyboard('?');
    await expect.poll(() => dialog.open).toBe(true);
  });

  it('the table of contents links to the props', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = () =>
      Promise.resolve({
        default: {
          sections: [{ title: 'One', code: '' }],
          doc: null,
          props: [{ name: 'a', type: 'string', default: null, required: true, bindable: false, description: null }],
          propsType: null
        }
      });
    const screen = await render(App, { props });
    document.body.style.minHeight = '5000px';
    try {
      const link = screen.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Props' });
      // a catalog route, so a new tab opens this page at the props
      await expect.element(link).toHaveAttribute('href', '#/ui/Card?section=');
      await setHash('#/ui/Card?section=One');
      scrollTo(0, 3000);
      (link.element() as HTMLElement).focus();
      await userEvent.keyboard('{Enter}');
      const heading = document.getElementById('zukan-props')!;
      await expect.poll(() => Math.round(heading.getBoundingClientRect().top)).toBe(0);
      expect(document.activeElement).toBe(heading);
      // the section left in the URL would scroll away from the props on a reload
      expect(location.hash).toBe('#/ui/Card?section=');
      await expect.element(link).toHaveAttribute('aria-current', 'location');
    } finally {
      document.body.style.minHeight = '';
    }
  });

  it('a URL with an empty section opens the page at the props', async () => {
    const { props } = setup('#/ui/Card?section=');
    props.catalog[0].meta = withProps();
    const screen = await render(App, { props });
    const heading = screen.getByRole('heading', { level: 2, name: 'Props' });
    await expect.element(heading).toBeInTheDocument();
    await expect.poll(() => Math.round(heading.element().getBoundingClientRect().top)).toBe(0);
    await expect
      .element(screen.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Props' }))
      .toHaveAttribute('aria-current', 'location');
  });

  /** a few rendered frames, in which an IntersectionObserver delivers what a scroll changed */
  const frames = async () => {
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => setTimeout(r));
  };

  it('the last section stays marked after its link scrolls to the end of the page', async () => {
    // tall enough that what follows the last heading can not lift it into the top third
    await page.viewport(1280, 1600);
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = withProps();
    const screen = await render(App, { props });
    const toc = screen.getByRole('navigation', { name: 'On this page' });
    await toc.getByRole('link', { name: 'Two' }).click();
    expect(location.hash).toBe('#/ui/Card?section=Two');
    // the observer reports the headings in the top third after the scroll
    await frames();
    await expect.element(toc.getByRole('link', { name: 'Two' })).toHaveAttribute('aria-current', 'location');
    // the reader's own scrolling hands the mark back to the observer
    document.body.style.minHeight = '5000px';
    try {
      dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));
      scrollTo(0, 0);
      await frames();
      await scrollToProps(screen);
    } finally {
      document.body.style.minHeight = '';
    }
  });

  it('scrolling a little from the last section marks the heading already in the top third', async () => {
    await page.viewport(1280, 1600);
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = withProps();
    const screen = await render(App, { props });
    const toc = screen.getByRole('navigation', { name: 'On this page' });
    await toc.getByRole('link', { name: 'Two' }).click();
    await frames();
    await expect.element(toc.getByRole('link', { name: 'Two' })).toHaveAttribute('aria-current', 'location');
    // a key that does not scroll keeps the mark
    await userEvent.keyboard('{Shift}');
    await frames();
    await expect.element(toc.getByRole('link', { name: 'Two' })).toHaveAttribute('aria-current', 'location');
    dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }));
    scrollBy(0, -1);
    await expect.element(toc.getByRole('link', { name: 'Props' })).toHaveAttribute('aria-current', 'location');
  });

  it('Back onto an in-page anchor of a doc shows the page it was on', async () => {
    const props = three();
    const first = await render(App, { props });
    await expect.element(first.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    await setHash('#usage');
    await userEvent.keyboard('j');
    await expect.element(first.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
    history.back();
    await expect.element(first.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    expect(location.hash).toBe('#usage');
    await first.unmount();
    const again = await render(App, { props });
    await expect.element(again.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
  });

  it('a page with several sections has a table of contents', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = () =>
      Promise.resolve({
        default: {
          sections: [
            { title: 'One', code: '' },
            { title: 'Two', code: '' }
          ],
          doc: null
        }
      });
    const screen = await render(App, { props });
    const toc = screen.getByRole('navigation', { name: 'On this page' });
    await expect.element(toc.getByRole('link', { name: 'Two' })).toHaveAttribute('href', '#/ui/Card?section=Two');
  });

  it('a page with one section has no table of contents', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = () => Promise.resolve({ default: { sections: [{ title: 'One', code: '' }], doc: null } });
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 2, name: 'One' })).toBeInTheDocument();
    await expect.element(screen.getByRole('navigation', { name: 'On this page' })).not.toBeInTheDocument();
  });

  it('an empty catalog lists the searched places', async () => {
    const { props } = setup('');
    props.catalog = [];
    const screen = await render(App, { props });
    await expect.element(screen.getByText('No catalog files found. Searched:')).toBeInTheDocument();
    await expect.element(screen.getByRole('main').getByRole('listitem')).toHaveTextContent('ui: src, ../lib');
  });

  it('an empty catalog says No matches only once something is typed', async () => {
    const { props } = setup('');
    props.catalog = [];
    const screen = await render(App, { props });
    const nav = screen.getByRole('navigation', { name: 'Components' });
    await expect.element(nav).toBeInTheDocument();
    await expect.element(nav.getByText('No matches')).not.toBeInTheDocument();
    await screen.getByRole('searchbox', { name: 'Search' }).fill('x');
    await expect.element(nav.getByText('No matches')).toBeInTheDocument();
  });

  it('the initial tile keeps white text above 3:1 at the yellow hue, where the contrast is lowest', async () => {
    // axe-core skips the tile: it sits in the inert thumbnail
    const { props } = setup('');
    const screen = await render(App, { props });
    await expect.poll(() => screen.container.querySelector('.thumb .mark')).toBeTruthy();
    const mark = screen.container.querySelector<HTMLElement>('.thumb .mark')!;
    expect(mark.style.getPropertyValue('--hue')).toBe('59');
    const [r, g, b] = getComputedStyle(mark)
      .backgroundColor.match(/\d+/g)!
      .map((c) => {
        const v = Number(c) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
    expect(1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05)).toBeGreaterThanOrEqual(3);
  });

  it('a name starting with an emoji shows the whole emoji as its initial', async () => {
    const { props } = setup('');
    props.catalog[0].name = '\u{1F9D1}\u200D\u{1F4BB}Dev';
    const screen = await render(App, { props });
    await expect
      .poll(() => screen.container.querySelector('.thumb .mark')?.textContent)
      .toBe('\u{1F9D1}\u200D\u{1F4BB}');
  });

  it('uses the Japanese dictionary', async () => {
    const { props } = setup('');
    props.locale = 'ja';
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: 'コンポーネント一覧' })).toBeInTheDocument();
    await expect.element(screen.getByRole('navigation', { name: 'コンポーネント' })).toBeInTheDocument();
    location.hash = '#/ui/Nope';
    await expect.element(screen.getByRole('heading', { level: 1, name: '見つかりません' })).toBeInTheDocument();
  });

  it('a load error is shown', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = () => Promise.reject(new Error('boom'));
    const screen = await render(App, { props });
    await expect.element(screen.getByText('Failed to load: boom')).toBeInTheDocument();
  });

  it('a detail page reads the metadata, not the component', async () => {
    const { props } = setup('#/ui/Card');
    const spy = vi.fn(load);
    props.catalog[0].load = spy;
    props.catalog[0].meta = () => Promise.resolve({ default: { sections: [], doc: '<p>Doc text</p>' } });
    const screen = await render(App, { props });
    await expect.element(screen.getByText('Doc text')).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  it('a detail page lists the props of the component', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = () =>
      Promise.resolve({
        default: {
          sections: [],
          doc: null,
          props: [
            { name: 'title', type: 'string', default: null, required: true, bindable: false, description: null },
            {
              name: 'size',
              type: "'sm' | 'md'",
              default: "'md'",
              required: false,
              bindable: true,
              description: 'The <code>size</code>'
            }
          ],
          propsType: null
        }
      });
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 2, name: 'Props' })).toBeInTheDocument();
    const cells = [...document.querySelectorAll('.props :is(th, td)')];
    expect(cells.map((c) => c.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'Name',
      'Type',
      'Default',
      'Description',
      'title required',
      'string',
      '',
      '',
      'size bindable',
      "'sm' | 'md'",
      "'md'",
      'The size'
    ]);
    // each member is kept on one line; the table wraps only between them
    expect([...document.querySelectorAll('.props .type-part')].map((e) => e.textContent)).toEqual([
      'string',
      "'sm'",
      "'md'"
    ]);
  });

  it('two props of one name do not break the page', async () => {
    const { props } = setup('#/ui/Card');
    const prop = { name: 'a', type: 'string', default: null, required: false, bindable: false, description: null };
    props.catalog[0].meta = () =>
      Promise.resolve({
        default: { sections: [{ title: 'One', code: '' }], doc: null, props: [prop, { ...prop, type: 'number' }] }
      });
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 2, name: 'One' })).toBeInTheDocument();
    expect(document.querySelectorAll('.props tbody tr').length).toBe(2);
  });

  it('a narrow props table stacks each prop and stays a table', async () => {
    await page.viewport(400, 800);
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = () =>
      Promise.resolve({
        default: {
          sections: [],
          doc: null,
          props: [
            {
              name: 'cover',
              type: 'string',
              default: null,
              required: false,
              bindable: false,
              description: 'A CSS background for the cover area, such as a gradient'
            }
          ],
          propsType: null
        }
      });
    const screen = await render(App, { props });
    const table = screen.getByRole('table');
    await expect.element(table).toBeInTheDocument();
    // the empty default is hidden by sight only, so the row keeps its four cells
    expect(table.getByRole('cell').all()).toHaveLength(4);
    // the description gets the whole width instead of a squeezed fourth column
    const description = table.getByRole('cell').nth(3).element();
    expect(description.getBoundingClientRect().width).toBeGreaterThan(300);
    expect(getComputedStyle(table.getByRole('cell').nth(1).element(), '::before').content).toBe('"Type "');
  });

  it('a file without sections says so', async () => {
    const { props } = setup('#/ui/Card');
    const screen = await render(App, { props });
    await expect
      .element(screen.getByText('This file has no <Section>, so there is nothing to preview.'))
      .toBeInTheDocument();
  });

  it('a file that does not compile shows its error', async () => {
    const { props } = setup('#/ui/Card');
    const error = 'src/Card.zukan.svelte:1 <Section> needs a title';
    props.catalog[0].meta = () => Promise.resolve({ default: { sections: [], doc: null, error } });
    const screen = await render(App, { props });
    await expect.element(screen.getByText(`Failed to load: ${error}`)).toBeInTheDocument();
    await expect.element(screen.getByText(/has no <Section>/)).not.toBeInTheDocument();
  });

  it('a file with sections shows no such message', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = () =>
      Promise.resolve({ default: { sections: [{ title: 'One', code: '<p>one</p>' }], doc: null } });
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 2, name: 'One' })).toBeInTheDocument();
    await expect.element(screen.getByText(/has no <Section>/)).not.toBeInTheDocument();
  });

  const twoSections = () =>
    Promise.resolve({
      default: {
        sections: [
          { title: 'One', code: '<p>1</p>' },
          { title: 'Two', code: '<p>2</p>' }
        ],
        doc: null
      }
    });

  it('each section heading links to itself', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = twoSections;
    const screen = await render(App, { props });
    await expect
      .element(screen.getByRole('heading', { level: 2, name: 'Two' }).getByRole('link'))
      .toHaveAttribute('href', '#/ui/Card?section=Two');
  });

  it('a detail URL with ?section scrolls that section into view', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const { props } = setup('#/ui/Card?section=Two');
      props.catalog[0].meta = twoSections;
      const screen = await render(App, { props });
      await expect.element(screen.getByRole('heading', { level: 2, name: 'Two' })).toBeInTheDocument();
      expect(spy.mock.contexts.map((el) => (el as Element).textContent)).toEqual(['Two']);
    } finally {
      spy.mockRestore();
    }
  });

  it('a section from the URL goes on to the top as the previews grow, until the reader scrolls', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const { props } = setup('#/ui/Card?section=Two');
      props.catalog[0].meta = twoSections;
      const screen = await render(App, { props });
      const two = screen.getByRole('heading', { level: 2, name: 'Two' });
      await expect.element(two).toBeInTheDocument();
      const top = () => Math.round(two.element().getBoundingClientRect().top);
      // the page is still too short to bring the heading to the top, as it is before the previews have their height
      expect(top()).toBeGreaterThan(10);
      document.querySelector<HTMLElement>('.example')!.style.minHeight = '1200px';
      document.body.style.paddingBottom = '2000px';
      await expect.poll(top).toBeLessThan(10);
      dispatchEvent(new WheelEvent('wheel'));
      const calls = spy.mock.calls.length;
      document.querySelector<HTMLElement>('.example')!.style.minHeight = '1600px';
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      expect(spy.mock.calls.length).toBe(calls);
    } finally {
      spy.mockRestore();
      document.body.style.paddingBottom = '';
    }
  });

  /** the test page renders no preview, and the skeleton covers the frame until one is measured */
  async function showPreview(screen: Awaited<ReturnType<typeof render>>, title: string) {
    const frame = screen.getByTitle(title);
    const doc = () => (frame.element() as HTMLIFrameElement).contentDocument;
    // the initial about:blank document is complete too
    await expect.poll(() => doc()?.readyState === 'complete' && doc()!.URL.includes('#/preview/')).toBe(true);
    doc()!.body.innerHTML = '<div data-zukan-preview style="height: 100px"></div>';
    await expect.poll(() => frame.element().closest('.preview')!.querySelector('.skeleton')).toBeNull();
    return frame;
  }

  it('a click in a preview releases a section from the URL, so its growth does not scroll the page', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const { props } = setup('#/ui/Card?section=Two');
      props.catalog[0].meta = twoSections;
      const screen = await render(App, { props });
      const frame = await showPreview(screen, 'Two');
      const calls = spy.mock.calls.length;
      await frame.click();
      await expect.poll(() => document.activeElement).toBe(frame.element());
      // focus may leave the preview before it grows
      (screen.getByRole('heading', { level: 2, name: 'One' }).getByRole('link').element() as HTMLElement).focus();
      document.querySelector<HTMLElement>('.example')!.style.minHeight = '1200px';
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      document.querySelector<HTMLElement>('.example')!.style.minHeight = '1600px';
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      expect(spy.mock.calls.length).toBe(calls);
    } finally {
      spy.mockRestore();
    }
  });

  it('a click in a preview that already has the focus releases a section from the URL', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const { props } = setup('#/ui/Card');
      props.catalog[0].meta = twoSections;
      const screen = await render(App, { props });
      const frame = await showPreview(screen, 'Two');
      await frame.click();
      await expect.poll(() => document.activeElement).toBe(frame.element());
      const view = (frame.element() as HTMLIFrameElement).contentWindow!;
      const actions = [() => frame.click(), () => view.dispatchEvent(new WheelEvent('wheel'))];
      for (const [i, act] of actions.entries()) {
        // Back or Forward onto a section keeps the focus where it is
        await setHash(`#/ui/Card?section=${i ? 'One' : 'Two'}`);
        await expect.poll(() => spy.mock.calls.length).toBe(i + 1);
        await act();
        document.querySelector<HTMLElement>('.example')!.style.minHeight = `${1200 + i * 400}px`;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        expect(spy.mock.calls.length).toBe(i + 1);
      }
    } finally {
      spy.mockRestore();
    }
  });

  it('changing only the section scrolls without remounting the page', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const { props } = setup('#/ui/Card');
      props.catalog[0].meta = twoSections;
      const screen = await render(App, { props });
      const one = screen.getByRole('heading', { level: 2, name: 'One' });
      await expect.element(one).toBeInTheDocument();
      const node = one.element();
      expect(spy).not.toHaveBeenCalled();
      await setHash('#/ui/Card?section=One');
      await expect.poll(() => spy.mock.calls.length).toBe(1);
      expect(spy.mock.contexts[0]).toBe(node);
      expect(one.element()).toBe(node);
      expect(document.title).toBe('Card | zukan');
    } finally {
      spy.mockRestore();
    }
  });

  it('a link to the section already in the URL scrolls to it again', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const { props } = setup('#/ui/Card?section=Two');
      props.catalog[0].meta = twoSections;
      const screen = await render(App, { props });
      const two = screen.getByRole('heading', { level: 2, name: 'Two' });
      await expect.element(two).toBeInTheDocument();
      expect(spy).toHaveBeenCalledOnce();
      await screen.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Two' }).click();
      await expect.poll(() => spy.mock.calls.length).toBe(2);
      expect(spy.mock.contexts[1]).toBe(two.element());
    } finally {
      spy.mockRestore();
    }
  });

  it('after an in-page anchor of a doc, a link to the section on the page still scrolls to it', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const { props } = setup('#/ui/Card?section=Two');
      props.catalog[0].meta = twoSections;
      const screen = await render(App, { props });
      const two = screen.getByRole('heading', { level: 2, name: 'Two' });
      await expect.element(two).toBeInTheDocument();
      await setHash('#usage');
      await screen.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Two' }).click();
      await expect.poll(() => spy.mock.calls.length).toBe(2);
      expect(spy.mock.contexts[1]).toBe(two.element());
      expect(location.hash).toBe('#/ui/Card?section=Two');
    } finally {
      spy.mockRestore();
    }
  });

  it('leaving the section in the URL releases it, so a preview growing above does not scroll back to it', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    document.body.style.paddingBottom = '2000px';
    try {
      const { props } = setup('#/ui/Card');
      props.catalog[0].meta = twoSections;
      const screen = await render(App, { props });
      await screen.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Two' }).click();
      await expect.poll(() => spy.mock.calls.length).toBe(1);
      const back = new Promise((r) => addEventListener('hashchange', r, { once: true }));
      history.back();
      await back;
      await tick();
      expect(location.hash).toBe('#/ui/Card');
      document.querySelector<HTMLElement>('.example')!.style.minHeight = '700px';
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      expect(spy).toHaveBeenCalledOnce();
    } finally {
      spy.mockRestore();
      document.body.style.paddingBottom = '';
    }
  });

  it('picking the section already in the URL in the search scrolls to it again', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const { props } = setup('#/ui/Card?section=Two');
      props.catalog[0].meta = twoSections;
      const screen = await render(App, { props });
      const two = screen.getByRole('heading', { level: 2, name: 'Two' });
      await expect.element(two).toBeInTheDocument();
      await userEvent.keyboard(modifier === '⌘' ? '{Meta>}k{/Meta}' : '{Control>}k{/Control}');
      await screen.getByRole('combobox').fill('Two');
      const before = spy.mock.calls.length;
      await screen.getByRole('option', { name: /Two/ }).first().click();
      await expect.poll(() => spy.mock.calls.length).toBeGreaterThan(before);
      expect(spy.mock.contexts.at(-1)).toBe(two.element());
      expect(location.hash).toBe('#/ui/Card?section=Two');
    } finally {
      spy.mockRestore();
    }
  });

  it('picking the page already shown in the search scrolls it to the top', async () => {
    document.body.style.paddingBottom = '2000px';
    try {
      const { props } = setup('#/ui/Card');
      props.catalog[0].meta = twoSections;
      const screen = await render(App, { props });
      await expect.element(screen.getByRole('heading', { level: 2, name: 'Two' })).toBeInTheDocument();
      scrollTo(0, 500);
      expect(scrollY).toBe(500);
      await userEvent.keyboard(modifier === '⌘' ? '{Meta>}k{/Meta}' : '{Control>}k{/Control}');
      await screen.getByRole('combobox').fill('Card');
      await screen.getByRole('option', { name: /Card/ }).first().click();
      await expect.poll(() => scrollY).toBe(0);
      expect(location.hash).toBe('#/ui/Card');
    } finally {
      document.body.style.paddingBottom = '';
    }
  });

  it('an unknown section shows the page without scrolling', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const { props } = setup('#/ui/Card?section=Nope');
      props.catalog[0].meta = twoSections;
      const screen = await render(App, { props });
      await expect.element(screen.getByRole('heading', { level: 2, name: 'Two' })).toBeInTheDocument();
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('a section that names no heading opens the page at the top', async () => {
    const { props } = setup('');
    props.catalog[0].meta = twoSections;
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: 'Components' })).toBeInTheDocument();
    document.body.style.minHeight = '5000px';
    try {
      window.scrollTo(0, 1000);
      await setHash('#/ui/Card?section=Nope');
      await expect.element(screen.getByRole('heading', { level: 2, name: 'Two' })).toBeInTheDocument();
      await expect.poll(() => window.scrollY).toBe(0);
    } finally {
      document.body.style.minHeight = '';
    }
  });

  it('Back onto a section that names no heading keeps the position the browser restores', async () => {
    const { props } = setup('');
    // a module import resolves after the browser has restored the position
    props.catalog[0].meta = () => new Promise((r) => setTimeout(r, 50)).then(twoSections);
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: 'Components' })).toBeInTheDocument();
    document.body.style.minHeight = '5000px';
    try {
      await setHash('#/ui/Card?section=Nope');
      await expect.element(screen.getByRole('heading', { level: 2, name: 'Two' })).toBeInTheDocument();
      window.scrollTo(0, 1000);
      await setHash('#/');
      await expect.poll(() => window.scrollY).toBe(0);
      history.back();
      await expect.element(screen.getByRole('heading', { level: 2, name: 'Two' })).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 300));
      expect(window.scrollY).toBe(1000);
    } finally {
      document.body.style.minHeight = '';
    }
  });

  /** a page past the first screen, whose module resolves after the browser has restored the position */
  const longPage =
    (sections: { title: string; code: string }[] = []) =>
    () =>
      new Promise((r) => setTimeout(r, 50)).then(() => ({
        default: { sections, doc: '<div style="height:5000px">long description</div>' }
      }));

  it('Back onto the list has the summaries and the Tailwind CSS data in when the browser restores the position', async () => {
    const { props } = setup('');
    // a module import resolves after the browser has restored the position
    const slow = <T>(value: T) => new Promise<T>((r) => setTimeout(() => r(value), 50));
    props.catalog[0].meta = () => slow({ default: { sections: [], doc: '<p>The summary.</p>' } });
    const load = () =>
      slow({
        default: {
          id: 'app',
          file: 'src/app.css',
          version: '4.3.3',
          prefix: null,
          categories: [
            {
              id: 'background-color',
              title: 'Background Color',
              tokens: [{ class: 'bg-brand', cssVariable: '--color-brand', value: '#ff3e00' }]
            }
          ],
          variables: {},
          css: ''
        } as TailwindSource
      });
    const tailwind = [{ id: 'app', file: 'src/app.css', error: null, load }];
    const screen = await render(App, { props: { ...props, tailwind } });
    await expect.element(screen.getByText('The summary.')).toBeInTheDocument();
    await expect.poll(() => document.querySelector('.card dl')).toBeTruthy();
    await setHash('#/ui/Card');
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    // after the App's own listener, as the browser restores the position right after popstate
    const atRestore = new Promise((resolve) =>
      addEventListener(
        'popstate',
        () =>
          resolve({
            summary: document.querySelector('.card p')?.textContent,
            swatches: document.querySelectorAll('.card .thumb span[style*="background-color"]').length,
            counts: document.querySelectorAll('.card dl').length
          }),
        { once: true }
      )
    );
    history.back();
    expect(await atRestore).toEqual({ summary: 'The summary.', swatches: 1, counts: 1 });
    await expect.element(screen.getByRole('heading', { level: 1, name: 'Components' })).toBeInTheDocument();
  });

  describe('a link in the table of contents', () => {
    const open = async (hash = '#/ui/Card') => {
      const { props } = setup(hash);
      props.catalog[0].meta = () =>
        twoSections().then((m) => ({
          default: {
            ...m.default,
            props: [{ name: 'a', type: null, default: null, required: false, bindable: false, description: null }]
          }
        }));
      const screen = await render(App, { props });
      const toc = screen.getByRole('navigation', { name: 'On this page' });
      await expect.element(toc).toBeInTheDocument();
      return { screen, toc };
    };

    it('takes the keyboard to the section', async () => {
      const { screen, toc } = await open();
      (toc.getByRole('link', { name: 'Two' }).element() as HTMLElement).focus();
      await userEvent.keyboard('{Enter}');
      const heading = screen.getByRole('heading', { level: 2, name: 'Two' }).getByRole('link');
      await expect.poll(() => document.activeElement).toBe(heading.element());
    });

    it('takes the keyboard to the props', async () => {
      const { toc } = await open();
      (toc.getByRole('link', { name: 'Props' }).element() as HTMLElement).focus();
      await userEvent.keyboard('{Enter}');
      await expect.poll(() => document.activeElement).toBe(document.getElementById('zukan-props'));
    });

    it('takes the keyboard to the section it already shows', async () => {
      const { screen, toc } = await open('#/ui/Card?section=Two');
      (toc.getByRole('link', { name: 'Two' }).element() as HTMLElement).focus();
      await userEvent.keyboard('{Enter}');
      const heading = screen.getByRole('heading', { level: 2, name: 'Two' }).getByRole('link');
      await expect.poll(() => document.activeElement).toBe(heading.element());
    });

    describe('shows where the focus went', () => {
      const ring = (el: Element) => getComputedStyle(el).outlineStyle;

      it('on the keyboard, for the props heading and the section link, on screen with the heading at the top', async () => {
        document.body.style.minHeight = '20000px';
        try {
          const { screen, toc } = await open();
          for (const name of ['Props', 'Two']) {
            (toc.getByRole('link', { name }).element() as HTMLElement).focus();
            await userEvent.keyboard('{Enter}');
            const target =
              name === 'Props'
                ? document.getElementById('zukan-props')!
                : screen.getByRole('heading', { level: 2, name }).getByRole('link').element();
            await expect.poll(() => document.activeElement).toBe(target);
            expect(target.matches(':focus-visible')).toBe(true);
            expect(ring(target)).toBe('solid');
            const heading = target.closest('h2')!;
            await expect.poll(() => Math.round(heading.getBoundingClientRect().top)).toBe(0);
            const { outlineOffset, outlineWidth } = getComputedStyle(target);
            const drawnAt = target.getBoundingClientRect().top - parseFloat(outlineOffset) - parseFloat(outlineWidth);
            expect(drawnAt).toBeGreaterThanOrEqual(0);
          }
        } finally {
          document.body.style.minHeight = '';
        }
      });

      it('with no ring after a click', async () => {
        const { screen, toc } = await open();
        await toc.getByRole('link', { name: 'Props' }).click();
        const props = document.getElementById('zukan-props')!;
        await expect.poll(() => document.activeElement).toBe(props);
        expect(ring(props)).toBe('none');
        await toc.getByRole('link', { name: 'Two' }).click();
        const link = screen.getByRole('heading', { level: 2, name: 'Two' }).getByRole('link').element();
        await expect.poll(() => document.activeElement).toBe(link);
        expect(ring(link)).toBe('none');
      });
    });

    it('takes no focus on the route the page opens at', async () => {
      const { screen } = await open('#/ui/Card?section=Two');
      await expect.element(screen.getByRole('heading', { level: 2, name: 'Two' })).toBeInTheDocument();
      await tick();
      expect(document.activeElement).toBe(document.body);
    });
  });

  it('Back onto a detail page returns to its position past the first screen', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = longPage();
    const screen = await render(App, { props });
    await expect.element(screen.getByText('long description')).toBeInTheDocument();
    window.scrollTo(0, 1000);
    expect(window.scrollY).toBe(1000);
    await setHash('#/');
    await expect.poll(() => window.scrollY).toBe(0);
    history.back();
    await expect.element(screen.getByText('long description')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 300));
    expect(window.scrollY).toBe(1000);
  });

  it('Back onto a section URL keeps the position the browser restores', async () => {
    const { props } = setup('');
    props.catalog[0].meta = longPage([
      { title: 'One', code: '<p>1</p>' },
      { title: 'Two', code: '<p>2</p>' }
    ]);
    document.body.style.minHeight = '20000px';
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const screen = await render(App, { props });
      await setHash('#/ui/Card?section=Two');
      await expect.element(screen.getByRole('heading', { level: 2, name: 'Two' })).toBeInTheDocument();
      await expect.poll(() => window.scrollY).toBeGreaterThan(4000);
      dispatchEvent(new WheelEvent('wheel'));
      window.scrollTo(0, 1000);
      await setHash('#/');
      await expect.poll(() => window.scrollY).toBe(0);
      spy.mockClear();
      history.back();
      await expect.element(screen.getByRole('heading', { level: 2, name: 'Two' })).toBeInTheDocument();
      // the previews grow as they load, which brings a pinned heading back to the top
      document.querySelector<HTMLElement>('.example')!.style.minHeight = '1200px';
      await new Promise((r) => setTimeout(r, 300));
      expect(window.scrollY).toBe(1000);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      document.body.style.minHeight = '';
    }
  });

  it('Back onto another section of the page shown releases the heading the route left pinned', async () => {
    const { props } = setup('');
    props.catalog[0].meta = twoSections;
    document.body.style.minHeight = '5000px';
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const screen = await render(App, { props });
      await setHash('#/ui/Card?section=Two');
      await setHash('#/ui/Card?section=One');
      await expect.element(screen.getByRole('heading', { level: 2, name: 'One' })).toBeInTheDocument();
      history.back();
      await expect.poll(() => location.hash).toBe('#/ui/Card?section=Two');
      await tick();
      spy.mockClear();
      document.querySelector<HTMLElement>('.example')!.style.minHeight = '1200px';
      await new Promise((r) => setTimeout(r, 300));
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      document.body.style.minHeight = '';
    }
  });

  it('Back onto another section of the page shown closes the expanded preview of a different one', async () => {
    const { props } = setup('');
    props.catalog[0].meta = twoSections;
    const screen = await render(App, { props });
    await setHash('#/ui/Card?section=Two');
    await setHash('#/ui/Card?section=One');
    await screen.getByRole('button', { name: 'Expand' }).first().click();
    await expect.poll(() => document.querySelectorAll('.preview.expanded').length).toBe(1);
    history.back();
    await expect.poll(() => location.hash).toBe('#/ui/Card?section=Two');
    await expect.poll(() => document.querySelectorAll('.preview.expanded').length).toBe(0);
  });

  it.each(['metaKey', 'ctrlKey', 'shiftKey', 'altKey'])(
    'a %s click on a link to the section shown leaves this page where it is',
    async (modifier) => {
      const { props } = setup('#/ui/Card?section=Two');
      props.catalog[0].meta = twoSections;
      document.body.style.minHeight = '5000px';
      // after the page's own listener: the link opens nowhere, and the page still sees a click nobody prevented
      const prevent = (e: Event) => e.preventDefault();
      try {
        const screen = await render(App, { props });
        const two = screen.getByRole('heading', { level: 2, name: 'Two' });
        await expect.element(two).toBeInTheDocument();
        dispatchEvent(new WheelEvent('wheel'));
        window.scrollTo(0, 0);
        addEventListener('click', prevent);
        two
          .getByRole('link')
          .element()
          .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true }));
        await new Promise((r) => setTimeout(r, 100));
        expect(window.scrollY).toBe(0);
      } finally {
        removeEventListener('click', prevent);
        document.body.style.minHeight = '';
      }
    }
  );

  it('a link to the section shown that opens in another tab leaves this page where it is', async () => {
    const { props } = setup('#/ui/Card?section=Two');
    props.catalog[0].meta = twoSections;
    document.body.style.minHeight = '5000px';
    const prevent = (e: Event) => e.preventDefault();
    try {
      const screen = await render(App, { props });
      const link = screen.getByRole('heading', { level: 2, name: 'Two' }).getByRole('link');
      await expect.element(link).toBeInTheDocument();
      dispatchEvent(new WheelEvent('wheel'));
      window.scrollTo(0, 0);
      addEventListener('click', prevent);
      link.element().setAttribute('target', '_blank');
      link.element().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 100));
      expect(window.scrollY).toBe(0);
    } finally {
      removeEventListener('click', prevent);
      document.body.style.minHeight = '';
    }
  });

  it('a section that names no heading releases the one the URL named before', async () => {
    const { props } = setup('#/ui/Card?section=Two');
    props.catalog[0].meta = twoSections;
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 2, name: 'Two' })).toBeInTheDocument();
    await setHash('#/ui/Card?section=Nope');
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      const grow = document.createElement('div');
      grow.style.height = '2000px';
      document.querySelector('.content')!.prepend(grow);
      await new Promise((r) => setTimeout(r, 300));
      expect(spy).not.toHaveBeenCalled();
      grow.remove();
    } finally {
      spy.mockRestore();
    }
  });

  it('follows hashchange', async () => {
    const { props } = setup('');
    const screen = await render(App, { props });
    location.hash = '#/ui/Card';
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
  });

  it('a preview follows a hash to another preview route', async () => {
    const { props } = setup('#/preview/ui/Card?section=Two');
    const screen = await render(App, { props });
    await expect.element(screen.getByTestId('wrapper').getByText('two')).toBeInTheDocument();
    await setHash('#/preview/ui/Card?section=One');
    await expect.element(screen.getByTestId('wrapper').getByText('one')).toBeInTheDocument();
  });

  it('a preview ignores hashes that are not preview routes', async () => {
    const { props } = setup('#/preview/ui/Card?section=Two');
    const screen = await render(App, { props });
    await expect.element(screen.getByTestId('wrapper').getByText('two')).toBeInTheDocument();
    for (const hash of ['#', '#details', '#/ui/Card']) {
      await setHash(hash);
      await expect.element(screen.getByTestId('wrapper').getByText('two')).toBeInTheDocument();
      expect(screen.container.querySelector('nav')).toBeNull();
    }
  });

  it('a detail page ignores in-page anchors', async () => {
    const { props } = setup('#/ui/Card');
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    await setHash('#usage');
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
  });

  it.each(['#details', '#'])('a reload after %s in a preview shows the preview again', async (hash) => {
    const { props } = setup('#/preview/ui/Card?section=Two');
    const first = await render(App, { props });
    await expect.element(first.getByTestId('wrapper').getByText('two')).toBeInTheDocument();
    // the app must be mounted while the hash changes, as on a real page
    await setHash(hash);
    await first.unmount();
    // a reload mounts the app again with the same URL and history entry
    const again = await render(App, { props });
    await expect.element(again.getByTestId('wrapper').getByText('two')).toBeInTheDocument();
  });

  it('a reload after an in-page anchor in a doc shows the detail page again', async () => {
    const { props } = setup('#/ui/Card');
    const first = await render(App, { props });
    await expect.element(first.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    await setHash('#usage');
    await first.unmount();
    const again = await render(App, { props });
    await expect.element(again.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
  });

  it('an empty hash still shows the list', async () => {
    const { props } = setup('#/ui/Card');
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    location.hash = '';
    await expect.element(screen.getByRole('heading', { level: 1, name: 'Components' })).toBeInTheDocument();
  });

  it('the search filters the sidebar', async () => {
    const { props } = setup('');
    props.catalog.push({ group: 'ui', name: 'Button', dir: 'forms', path: 'ui/forms/Button', load, meta });
    const screen = await render(App, { props });
    const nav = screen.getByRole('navigation', { name: 'Components' });
    await screen.getByRole('searchbox', { name: 'Search' }).fill('FORMS');
    await expect.element(nav.getByRole('link', { name: /Button/ })).toBeInTheDocument();
    await expect.element(nav.getByRole('link', { name: 'Card' })).not.toBeInTheDocument();
    await screen.getByRole('searchbox', { name: 'Search' }).fill('nothing');
    await expect.element(nav.getByText('No matches')).toBeInTheDocument();
  });

  it('the search says No matches only once the section titles are in, and announces the count', async () => {
    const { props } = setup('');
    let resolve!: (m: { default: ZukanMeta }) => void;
    props.catalog[0].meta = () => new Promise((r) => (resolve = r));
    const screen = await render(App, { props });
    const nav = screen.getByRole('navigation', { name: 'Components' });
    const status = screen.getByRole('banner').getByRole('status');
    await screen.getByRole('searchbox', { name: 'Search' }).fill('nothing');
    // a section title still loading may match
    await expect.element(nav.getByText('No matches')).not.toBeInTheDocument();
    await expect.element(status).toHaveTextContent('');
    resolve({ default: { sections: [], doc: null } });
    await expect.element(nav.getByText('No matches')).toBeInTheDocument();
    await expect.element(status).toHaveTextContent('No matches');
    await screen.getByRole('searchbox', { name: 'Search' }).fill('card');
    await expect.element(status).toHaveTextContent('Results: 1');
  });

  it('the search still finds the section titles of the other entries when one fails to load', async () => {
    const { props } = setup('');
    props.catalog[0].meta = () =>
      Promise.resolve({ default: { sections: [{ title: 'Dismissible', code: '' }], doc: null } });
    props.catalog.push({
      group: 'ui',
      name: 'Broken',
      dir: '',
      path: 'ui/Broken',
      load,
      meta: () => Promise.reject(new Error('broken'))
    });
    const screen = await render(App, { props });
    const nav = screen.getByRole('navigation', { name: 'Components' });
    await screen.getByRole('searchbox', { name: 'Search' }).fill('dismiss');
    await expect.element(nav.getByRole('link', { name: 'Dismissible' })).toBeInTheDocument();
    await expect.element(screen.getByRole('banner').getByRole('status')).toHaveTextContent('Results: 1');
  });

  it('the search lists only the section titles that match, and ignores spaces around the query', async () => {
    const { props } = setup('');
    props.catalog[0].meta = () =>
      Promise.resolve({
        default: {
          sections: [
            { title: 'Dismissible', code: '' },
            { title: 'Open', code: '' }
          ],
          doc: null
        }
      });
    props.catalog.push({
      group: 'ui',
      name: 'Tabs',
      dir: '',
      path: 'ui/Tabs',
      load,
      meta: () => Promise.resolve({ default: { sections: [{ title: 'Closed', code: '' }], doc: null } })
    });
    const screen = await render(App, { props });
    const nav = screen.getByRole('navigation', { name: 'Components' });
    const status = screen.getByRole('banner').getByRole('status');
    await screen.getByRole('searchbox', { name: 'Search' }).fill('dismiss');
    await expect.element(nav.getByRole('link', { name: 'Dismissible' })).toBeInTheDocument();
    await expect.element(status).toHaveTextContent('Results: 1');
    expect(nav.getByRole('link', { name: 'Open' }).query()).toBeNull();
    expect(nav.getByRole('link', { name: 'Tabs' }).query()).toBeNull();
    await screen.getByRole('searchbox', { name: 'Search' }).fill('  tabs  ');
    await expect.element(nav.getByRole('link', { name: 'Tabs' })).toBeInTheDocument();
    await expect.element(status).toHaveTextContent('Results: 1');
  });

  it('the search loads the section titles once, even while they are loading', async () => {
    const { props } = setup('#/ui/Card');
    let resolve!: (m: { default: ZukanMeta }) => void;
    const tabs = vi.fn(() => new Promise<{ default: ZukanMeta }>((r) => (resolve = r)));
    props.catalog.push({ group: 'ui', name: 'Tabs', dir: '', path: 'ui/Tabs', load, meta: tabs });
    const screen = await render(App, { props });
    const search = screen.getByRole('searchbox', { name: 'Search' });
    await search.fill('a');
    await search.fill('ab');
    expect(tabs).toHaveBeenCalledOnce();
    resolve({ default: { sections: [{ title: 'Closed', code: '' }], doc: null } });
    await search.fill('closed');
    await expect
      .element(screen.getByRole('navigation', { name: 'Components' }).getByRole('link', { name: 'Closed' }))
      .toBeInTheDocument();
    expect(tabs).toHaveBeenCalledOnce();
  });

  it('the search also finds section titles and links to them', async () => {
    const { props } = setup('');
    props.catalog[0].meta = () =>
      Promise.resolve({ default: { sections: [{ title: 'Dismissible', code: '' }], doc: null } });
    const screen = await render(App, { props });
    const nav = screen.getByRole('navigation', { name: 'Components' });
    await screen.getByRole('searchbox', { name: 'Search' }).fill('dismiss');
    await expect
      .element(nav.getByRole('link', { name: 'Dismissible' }))
      .toHaveAttribute('href', '#/ui/Card?section=Dismissible');
    await expect.element(nav.getByRole('link', { name: 'Card' })).toBeInTheDocument();
  });

  it('/ focuses the search', async () => {
    const { props } = setup('');
    const screen = await render(App, { props });
    await userEvent.keyboard('/');
    await expect.element(screen.getByRole('searchbox', { name: 'Search' })).toHaveFocus();
  });

  it('/ is taken from the browser on the page, and left to a field, a select and a dialog', async () => {
    const { props } = setup('');
    const screen = await render(App, { props });
    const search = screen.getByRole('searchbox', { name: 'Search' });
    const press = (on: Element) => {
      const e = new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true });
      on.dispatchEvent(e);
      return e.defaultPrevented;
    };
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    for (const field of [
      document.createElement('input'),
      document.createElement('textarea'),
      document.createElement('select'),
      editable
    ]) {
      document.body.append(field);
      try {
        expect(press(field)).toBe(false);
      } finally {
        field.remove();
      }
    }
    await screen.getByRole('button', { name: 'Keyboard shortcuts' }).click();
    const close = screen.getByRole('button', { name: 'Close' });
    await expect.element(close).toBeVisible();
    expect(press(close.element())).toBe(false);
    await expect.element(search).not.toHaveFocus();
    await close.click();
    expect(press(document.body)).toBe(true);
    await expect.element(search).toHaveFocus();
  });

  it('/ opens the menu and focuses the search on a narrow screen', async () => {
    await page.viewport(400, 800);
    const { props } = setup('');
    const screen = await render(App, { props });
    await userEvent.keyboard('/');
    await expect.element(screen.getByRole('searchbox', { name: 'Search' })).toHaveFocus();
    await expect.element(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('navigating scrolls back to the top', async () => {
    const { props } = setup('#/ui/Card');
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    document.body.style.minHeight = '5000px';
    try {
      window.scrollTo(0, 1000);
      expect(window.scrollY).toBe(1000);
      location.hash = '#/ui/Nope';
      await expect.poll(() => window.scrollY).toBe(0);
      window.scrollTo(0, 1000);
      location.hash = '#/tailwind';
      await expect.poll(() => window.scrollY).toBe(0);
    } finally {
      document.body.style.minHeight = '';
    }
  });

  it('Back and Forward keep the position the browser restores', async () => {
    const { props } = setup('');
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: 'Components' })).toBeInTheDocument();
    document.body.style.minHeight = '5000px';
    try {
      window.scrollTo(0, 1000);
      await setHash('#/ui/Card');
      await expect.poll(() => window.scrollY).toBe(0);
      window.scrollTo(0, 500);
      history.back();
      await expect.element(screen.getByRole('heading', { level: 1, name: 'Components' })).toBeInTheDocument();
      await tick();
      await expect.poll(() => window.scrollY).toBe(1000);
      history.forward();
      await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
      await tick();
      await expect.poll(() => window.scrollY).toBe(500);
    } finally {
      document.body.style.minHeight = '';
    }
  });

  it('Back onto a page taller than the one left returns to its position', async () => {
    const { props } = setup('');
    for (let i = 0; i < 40; i++)
      props.catalog.push({ group: 'ui', name: `Item${i}`, dir: '', path: `ui/Item${i}`, load, meta });
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: 'Components' })).toBeInTheDocument();
    await expect.poll(() => document.querySelectorAll('.thumb .mark').length).toBe(41);
    const bottom = document.documentElement.scrollHeight - innerHeight;
    window.scrollTo(0, bottom);
    await setHash('#/ui/Card');
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    expect(document.documentElement.scrollHeight - innerHeight).toBeLessThan(bottom / 2);
    history.back();
    await expect.element(screen.getByRole('heading', { level: 1, name: 'Components' })).toBeInTheDocument();
    await expect.poll(() => window.scrollY).toBe(bottom);
  });

  it('groups are labelled only when there are several', async () => {
    const { props } = setup('');
    const screen = await render(App, { props });
    const nav = screen.getByRole('navigation', { name: 'Components' });
    await expect.element(nav.getByRole('list', { name: 'ui' })).not.toBeInTheDocument();
    props.catalog.push({ group: 'examples', name: 'Demo', dir: '', path: 'examples/Demo', load, meta });
    await screen.rerender({ catalog: [...props.catalog] });
    await expect.element(nav.getByRole('list', { name: 'ui' })).toBeInTheDocument();
    await expect.element(nav.getByRole('list', { name: 'examples' })).toHaveTextContent('Demo');
  });

  it('on a narrow screen the menu stays open when a link opens in another tab', async () => {
    await page.viewport(400, 800);
    const { props } = setup('#/ui/Card');
    const screen = await render(App, { props });
    const menu = screen.getByRole('button', { name: 'Menu' });
    await menu.click();
    const prevent = (e: Event) => e.preventDefault();
    addEventListener('click', prevent);
    try {
      screen
        .getByRole('navigation', { name: 'Components' })
        .getByRole('link', { name: 'Card' })
        .element()
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }));
      await tick();
      expect(menu.element().getAttribute('aria-expanded')).toBe('true');
    } finally {
      removeEventListener('click', prevent);
    }
  });

  it('on a narrow screen the menu closes when the logo link or Back navigates', async () => {
    await page.viewport(400, 800);
    const { props } = setup('#/ui/Card');
    const screen = await render(App, { props });
    const menu = screen.getByRole('button', { name: 'Menu' });
    await menu.click();
    await expect.element(menu).toHaveAttribute('aria-expanded', 'true');
    await screen.getByRole('link', { name: 'zukan' }).click();
    await expect.element(menu).toHaveAttribute('aria-expanded', 'false');
    await menu.click();
    await expect.element(menu).toHaveAttribute('aria-expanded', 'true');
    history.back();
    await expect.element(menu).toHaveAttribute('aria-expanded', 'false');
  });

  it('the preview URL is the page path plus the preview hash', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = () =>
      Promise.resolve({ default: { sections: [{ title: 'One', code: '<p>one</p>' }], doc: null } });
    const screen = await render(App, { props });
    const src = `${location.pathname}#/preview/ui/Card?section=One`;
    await expect.element(screen.getByTitle('One')).toHaveAttribute('src', src);
    await expect
      .element(screen.getByRole('link', { name: 'Open in new tab' }))
      .toHaveAttribute(
        'href',
        expect.stringMatching(new RegExp(`^${src.replace(/[.?]/g, '\\$&')}&theme=(light|dark)$`))
      );
  });

  it('a shared link sets the theme and the width without storing the theme', async () => {
    localStorage.removeItem('svelte-zukan:theme');
    const { props } = setup('#/ui/Card?section=One&width=375&theme=dark');
    props.catalog[0].meta = () =>
      Promise.resolve({ default: { sections: [{ title: 'One', code: '<p>one</p>' }], doc: null } });
    const screen = await render(App, { props });
    await expect.element(screen.getByTitle('One')).toBeInTheDocument();
    expect(document.querySelector('.zukan')!.getAttribute('data-theme')).toBe('dark');
    await expect.poll(() => Math.round(screen.getByTitle('One').element().getBoundingClientRect().width)).toBe(375);
    expect(localStorage.getItem('svelte-zukan:theme')).toBeNull();
  });

  it('a link copied at full width opens at full width over a remembered width', async () => {
    const { props } = setup('#/ui/Card');
    props.catalog[0].meta = () =>
      Promise.resolve({ default: { sections: [{ title: 'One', code: '<p>one</p>' }], doc: null } });
    sessionStorage.setItem(`svelte-zukan:width:${location.pathname}#/preview/ui/Card?section=One`, '375');
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    try {
      const screen = await render(App, { props });
      const iframeWidth = () => Math.round(screen.getByTitle('One').element().getBoundingClientRect().width);
      await expect.poll(iframeWidth).toBe(375);
      await screen.getByRole('button', { name: 'Full width' }).click();
      await screen.getByRole('button', { name: 'Copy link to this view' }).click();
      const link = writeText.mock.calls[0][0];
      expect(link).toMatch(/[?&]width=full(&|$)/);
      await screen.getByRole('button', { name: 'Tablet (768px)', exact: true }).click();
      await expect.poll(iframeWidth).toBe(768);
      await setHash(link.slice(link.indexOf('#')));
      await expect.poll(iframeWidth).toBeGreaterThan(768);
    } finally {
      writeText.mockRestore();
      sessionStorage.clear();
    }
  });

  it('on a narrow screen the menu button shows the navigation', async () => {
    await page.viewport(400, 800);
    const { props } = setup('');
    const screen = await render(App, { props });
    const menu = screen.getByRole('button', { name: 'Menu' });
    await expect.element(screen.getByRole('navigation', { name: 'Components' })).not.toBeInTheDocument();
    await menu.click();
    await expect.element(menu).toHaveAttribute('aria-expanded', 'true');
    await screen.getByRole('navigation', { name: 'Components' }).getByRole('link', { name: 'Card' }).click();
    await expect.element(menu).toHaveAttribute('aria-expanded', 'false');
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
  });

  it('on a narrow screen a link followed by keyboard leaves the focus on the main content, not the body', async () => {
    await page.viewport(400, 800);
    const { props } = setup('');
    const screen = await render(App, { props });
    await screen.getByRole('button', { name: 'Menu' }).click();
    const link = screen.getByRole('navigation', { name: 'Components' }).getByRole('link', { name: 'Card' });
    (link.element() as HTMLElement).focus();
    await userEvent.keyboard('{Enter}');
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    await expect.element(screen.getByRole('main')).toHaveFocus();
  });

  it('on a narrow screen long names wrap instead of scrolling the page sideways', async () => {
    await page.viewport(375, 800);
    const { props } = setup('#/ui/data-table/DataTableColumnHeaderSortButton');
    for (const name of ['DataTableColumnHeaderSortButton', 'DataTableColumnHeaderFilterPopover'])
      props.catalog.push({ group: 'ui', name, dir: 'data-table', path: `ui/data-table/${name}`, load, meta });
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: /SortButton/ })).toBeInTheDocument();
    await expect.element(screen.getByRole('link', { name: /FilterPopover/ })).toBeInTheDocument();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
  });

  it('on a narrow screen a folder opens and closes without closing the menu', async () => {
    await page.viewport(400, 800);
    const { props } = setup('');
    props.catalog.push({ group: 'ui', name: 'Button', dir: 'forms', path: 'ui/forms/Button', load, meta });
    const screen = await render(App, { props });
    const menu = screen.getByRole('button', { name: 'Menu' });
    await menu.click();
    const folder = screen.getByRole('navigation', { name: 'Components' }).getByText('forms');
    await folder.click();
    await expect.poll(() => folder.element().closest('details')!.open).toBe(false);
    await expect.element(menu).toHaveAttribute('aria-expanded', 'true');
    expect(document.activeElement).toBe(folder.element().closest('summary'));
  });

  /** how far the page scrolls sideways */
  const pageOverflow = () => document.documentElement.scrollWidth - document.documentElement.clientWidth;

  it.each([
    [
      'inline code in the doc',
      { doc: '<p>See <code>src/lib/components/forms/TextField/TextField.zukan.svelte</code>.</p>' }
    ],
    [
      'a link in the doc',
      { doc: '<p><a href="#/">https://example.com/a/very/long/path/to/some/documentation/page</a></p>' }
    ],
    ['the props type', { propsType: 'HTMLButtonAttributesWithoutChildrenAndVariantProps' }],
    ['a section title', { sections: [{ title: 'WithAVeryLongSectionTitleThatHasNoSpaces', code: '' }] }]
  ] as [string, Partial<ZukanMeta>][])(
    'on a 320px screen %s wraps instead of scrolling the page sideways',
    async (_, m) => {
      await page.viewport(320, 800);
      const { props } = setup('#/ui/Card');
      props.catalog[0].meta = () => Promise.resolve({ default: { sections: [], doc: null, ...m } });
      const screen = await render(App, { props });
      // the page's last part to render: the sections, or the line saying there are none
      if (m.sections) await expect.element(screen.getByRole('link', { name: m.sections[0].title })).toBeInTheDocument();
      else
        await expect
          .element(screen.getByText('This file has no <Section>, so there is nothing to preview.'))
          .toBeInTheDocument();
      expect(pageOverflow()).toBe(0);
    }
  );

  it('on a 320px screen a wide table in the doc scrolls in its own box, which the keyboard can reach', async () => {
    await page.viewport(320, 800);
    const { props } = setup('#/ui/Card');
    const doc =
      '<table><tr><th>Variant</th><th>When</th><th>Color</th><th>Example</th><th>Notes</th></tr>' +
      '<tr><td>primary</td><td>main action</td><td>accent</td><td>Save</td><td>one per view</td></tr></table>';
    props.catalog[0].meta = () => Promise.resolve({ default: { sections: [], doc } });
    const screen = await render(App, { props });
    const table = screen.getByRole('table');
    await expect.element(table).toBeInTheDocument();
    const box = table.element().parentElement!;
    expect(box.className).toBe('table');
    expect(box.scrollWidth).toBeGreaterThan(box.clientWidth);
    expect(pageOverflow()).toBe(0);
    expect((table.element() as HTMLElement).tabIndex).toBe(0);
  });

  it('a new doc for the entry shown gets its tables wrapped too, and the old ones are gone', async () => {
    const { props } = setup('#/ui/Card');
    const doc = (name: string) => `<p>${name}</p><table><tr><td>${name}</td></tr></table>`;
    props.catalog[0].meta = () => Promise.resolve({ default: { sections: [], doc: doc('first') } });
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('cell', { name: 'first' })).toBeInTheDocument();
    const meta = () => Promise.resolve({ default: { sections: [], doc: doc('second') } });
    await screen.rerender({ catalog: [{ ...props.catalog[0], meta }] });
    await expect.element(screen.getByRole('cell', { name: 'second' })).toBeInTheDocument();
    expect(document.querySelectorAll('.doc table')).toHaveLength(1);
    expect(document.querySelector('.doc table')!.parentElement!.className).toBe('table');
    expect(document.querySelector('.doc')!.textContent).not.toContain('first');
  });

  /** the buttons in the sidebar's header, and whether the header puts them on the row of the logo or title */
  async function sidebarHeader() {
    await expect.element(page.getByRole('heading', { level: 1 })).toBeInTheDocument();
    await expect.poll(() => document.querySelector<HTMLImageElement>('.sidebar img')?.complete ?? true).toBe(true);
    const sidebar = document.querySelector('.sidebar')!;
    const logo = sidebar.querySelector('.logo')!.getBoundingClientRect();
    const buttons = [...sidebar.querySelectorAll('.actions button')].filter((b) => b.checkVisibility());
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.filter((b) => b.getBoundingClientRect().right > sidebar.getBoundingClientRect().right)).toEqual([]);
    expect(sidebar.scrollWidth - sidebar.clientWidth).toBe(0);
    return { sameRow: buttons.every((b) => b.getBoundingClientRect().top < logo.bottom) };
  }

  it.each(['DesignSystem', 'Components'])(
    'the sidebar header moves its buttons below the title %s, which stays on one line',
    async (title) => {
      const { props } = setup('');
      await render(App, { props: { ...props, title } });
      expect(await sidebarHeader()).toEqual({ sameRow: false });
      const text = document.createRange();
      text.selectNodeContents(document.querySelector('.sidebar .logo')!);
      expect(text.getClientRects()).toHaveLength(1);
    }
  );

  it('the sidebar header breaks a title wider than the whole header', async () => {
    const { props } = setup('');
    await render(App, { props: { ...props, title: 'AcmeDesignSystemComponentLibrary' } });
    expect(await sidebarHeader()).toEqual({ sameRow: false });
    const text = document.createRange();
    text.selectNodeContents(document.querySelector('.sidebar .logo')!);
    expect(text.getClientRects().length).toBeGreaterThan(1);
  });

  it('the sidebar header moves its buttons below a wide logo', async () => {
    const { props } = setup('');
    const logo =
      'data:image/svg+xml,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="32"><rect width="160" height="32"/></svg>'
      );
    await render(App, { props: { ...props, logo } });
    expect(await sidebarHeader()).toEqual({ sameRow: false });
    expect(document.querySelector('.sidebar img')!.getBoundingClientRect().width).toBe(160);
  });

  it.each([1280, 375])('at %ipx the bundled logo keeps the buttons on its row', async (width) => {
    await page.viewport(width, 800);
    const { props } = setup('');
    await render(App, { props: { ...props, logo: bundledLogo } });
    expect(await sidebarHeader()).toEqual({ sameRow: true });
  });

  describe('the page reflows at 320px', () => {
    const LONG = 'LongNameWithoutABreak'.repeat(20);
    const fits = async (props: ReturnType<typeof setup>['props'] & { listError?: string }) => {
      await page.viewport(320, 800);
      const screen = await render(App, { props });
      await expect.element(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
      // what the metadata adds comes a little after the heading
      await new Promise((r) => setTimeout(r, 100));
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
    };

    it('with a wide image in the doc', async () => {
      const { props } = setup('#/ui/Card');
      const image = encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"></svg>');
      props.catalog[0].meta = () =>
        Promise.resolve({
          default: { sections: [], doc: `<p><img src="data:image/svg+xml,${image}" alt="" width="1200"></p>` }
        });
      await fits(props);
    });

    it('with a long file name in the editor buttons', async () => {
      const { props } = setup('#/ui/Card');
      Object.assign(props.catalog[0], { edit: { file: `/repo/src/${LONG}.zukan.svelte` } });
      await fits(props);
    });

    it('with a long path in the load error of a catalog file', async () => {
      const { props } = setup('#/ui/Card');
      props.catalog[0].meta = () =>
        Promise.resolve({ default: { sections: [], doc: null, error: `/repo/src/${LONG}.zukan.svelte` } });
      await fits(props);
    });

    it('with a long path when the metadata fails to load', async () => {
      const { props } = setup('#/ui/Card');
      props.catalog[0].meta = () => Promise.reject(new Error(`/repo/src/${LONG}.zukan.svelte`));
      await fits(props);
    });

    it('with a long group name', async () => {
      const { props } = setup('#/ui/Card');
      props.catalog[0].group = LONG;
      await fits(props);
    });

    it('with a long path in the error of the list', async () => {
      const { props } = setup('');
      await fits({ ...props, catalog: [], listError: `/repo/src/${LONG}.zukan.svelte` });
    });
  });

  it('a wide image in the doc stays clear of the table of contents', async () => {
    const { props } = setup('#/ui/Card');
    const image = encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"></svg>');
    props.catalog[0].meta = () =>
      twoSections().then((m) => ({
        default: { ...m.default, doc: `<p><img src="data:image/svg+xml,${image}" alt="" width="1200"></p>` }
      }));
    const screen = await render(App, { props });
    const toc = screen.getByRole('navigation', { name: 'On this page' });
    await expect.element(toc).toBeInTheDocument();
    const img = document.querySelector('.doc img')!;
    await expect.poll(() => img.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(img.getBoundingClientRect().right).toBeLessThanOrEqual(toc.element().getBoundingClientRect().left);
  });

  it('a long section title wraps in the table of contents instead of being clipped', async () => {
    const { props } = setup('#/ui/Card');
    const title = 'ASectionTitleWithoutABreak'.repeat(10);
    props.catalog[0].meta = () =>
      Promise.resolve({
        default: {
          sections: [
            { title, code: '' },
            { title: 'Two', code: '' }
          ],
          doc: null
        }
      });
    const screen = await render(App, { props });
    const toc = screen.getByRole('navigation', { name: 'On this page' });
    await expect.element(toc).toBeInTheDocument();
    expect(toc.element().scrollWidth).toBeLessThanOrEqual(toc.element().clientWidth);
  });

  it('a pager link keeps a space between the name and the directory', async () => {
    const props = three();
    props.catalog[0].dir = 'deep/folder';
    const screen = await render(App, { props });
    const pager = screen.getByRole('navigation', { name: 'Previous / Next' });
    await expect
      .element(pager.getByRole('link', { name: '← Previous Alert deep/folder', exact: true }))
      .toBeInTheDocument();
  });

  it('a preview in its own tab is titled by the entry and the section', async () => {
    const { props } = setup('#/preview/ui/Card?section=One');
    const screen = await render(App, { props });
    await expect.element(screen.getByText('one')).toBeInTheDocument();
    expect(document.title).toBe('Card: One | zukan');
  });

  it('a search picked over the shortcuts closes them too, so the new page is not left behind them', async () => {
    const props = three();
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
    await userEvent.keyboard('?');
    const shortcuts = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect.element(shortcuts).toBeVisible();
    await userEvent.keyboard(modifier === '⌘' ? '{Meta>}k{/Meta}' : '{Control>}k{/Control}');
    await screen.getByRole('combobox').fill('Tabs');
    await expect.element(screen.getByRole('option', { name: /Tabs/ })).toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    await expect.element(screen.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
    expect(document.querySelector<HTMLDialogElement>('dialog.shortcuts')!.open).toBe(false);
  });

  describe('a route from inside the page', () => {
    const main = () => document.getElementById('zukan-main');

    it('moves the focus to the main content when Enter on a pager link removes the link', async () => {
      const screen = await render(App, { props: three() });
      const pager = screen.getByRole('navigation', { name: 'Previous / Next' });
      (pager.getByRole('link', { name: /Next.*Tabs/ }).element() as HTMLElement).focus();
      await userEvent.keyboard('{Enter}');
      await expect.element(screen.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
      await expect.poll(() => document.activeElement).toBe(main());
    });

    it('moves the focus to the main content when Enter on a card removes the card', async () => {
      const { props } = setup('');
      const screen = await render(App, { props });
      (screen.getByRole('main').getByRole('link', { name: 'Card' }).element() as HTMLElement).focus();
      await userEvent.keyboard('{Enter}');
      await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
      await expect.poll(() => document.activeElement).toBe(main());
    });

    it('moves the focus to the main content when J leaves a preview toolbar behind', async () => {
      const props = three();
      props.catalog[1].meta = twoSections;
      const screen = await render(App, { props });
      const button = screen.getByRole('button', { name: 'Expand' }).first();
      await expect.element(button).toBeInTheDocument();
      (button.element() as HTMLElement).focus();
      await userEvent.keyboard('j');
      await expect.element(screen.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
      await expect.poll(() => document.activeElement).toBe(main());
    });

    it('moves the focus to the main content when J folds the panel over a sidebar link on a narrow screen', async () => {
      await page.viewport(320, 800);
      const screen = await render(App, { props: three() });
      await screen.getByRole('button', { name: 'Menu' }).click();
      const link = screen.getByRole('navigation', { name: 'Components' }).getByRole('link', { name: 'Alert' });
      await expect.element(link).toBeVisible();
      (link.element() as HTMLElement).focus();
      await userEvent.keyboard('j');
      await expect.element(screen.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
      await expect.poll(() => document.activeElement).toBe(main());
    });

    it('shows the focus on the main content after the keyboard, but not after a click', async () => {
      const screen = await render(App, { props: three() });
      const next = () =>
        screen.getByRole('navigation', { name: 'Previous / Next' }).getByRole('link', { name: /Next/ });
      (next().element() as HTMLElement).focus();
      await userEvent.keyboard('{Enter}');
      await expect.element(screen.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
      await expect.poll(() => document.activeElement).toBe(main());
      expect(getComputedStyle(main()!).outlineStyle).toBe('solid');
      await setHash('#/ui/Card');
      await next().click();
      await expect.element(screen.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
      await expect.poll(() => document.activeElement).toBe(main());
      expect(getComputedStyle(main()!).outlineStyle).toBe('none');
    });

    it('takes no modified key from a dialog in a preview, as on the catalog page', async () => {
      const props = three();
      props.catalog[1].meta = twoSections;
      const screen = await render(App, { props });
      const frame = await showPreview(screen, 'One');
      const doc = (frame.element() as HTMLIFrameElement).contentDocument!;
      doc.body.innerHTML = '<dialog><button>ok</button></dialog>';
      doc.querySelector('dialog')!.showModal();
      doc.querySelector('button')!.focus();
      await userEvent.keyboard('{Control>}j{/Control}{Meta>}j{/Meta}');
      await new Promise((r) => setTimeout(r, 50));
      expect(location.hash).toBe('#/ui/Card');
    });

    it('leaves the focus where it is when the route keeps the focused element', async () => {
      const screen = await render(App, { props: three() });
      const link = screen.getByRole('navigation', { name: 'Components' }).getByRole('link', { name: 'Alert' });
      await expect.element(link).toBeVisible();
      (link.element() as HTMLElement).focus();
      await userEvent.keyboard('j');
      await expect.element(screen.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 50));
      expect(document.activeElement).toBe(link.element());
    });

    it('moves no focus when the route came with none on the page', async () => {
      const screen = await render(App, { props: three() });
      await expect.element(screen.getByRole('heading', { level: 1, name: /Card/ })).toBeInTheDocument();
      (document.activeElement as HTMLElement).blur();
      await setHash('#/ui/Tabs');
      await expect.element(screen.getByRole('heading', { level: 1, name: /Tabs/ })).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 50));
      expect(document.activeElement).toBe(document.body);
    });
  });

  it('on a 320px screen the shortcuts fit', async () => {
    await page.viewport(320, 800);
    const { props } = setup('');
    const screen = await render(App, { props });
    await expect.element(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    await userEvent.keyboard('?');
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect.element(dialog).toBeVisible();
    const { left, right } = dialog.element().getBoundingClientRect();
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(innerWidth);
  });
});
