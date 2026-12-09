import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { Theme } from '../components/PreviewFrame/storage.js';
import type { Entry } from '../types.js';
import EntryCard from './EntryCard.svelte';
import { fitThumb, type Box } from './thumb-fit.js';

const entry: Entry = {
  group: 'ui',
  name: 'Card',
  dir: '',
  path: 'ui/Card',
  load: () => new Promise(() => {}),
  meta: () => Promise.resolve({ default: { sections: [{ title: 'One', code: '' }], doc: null } })
};

let swap: MutationObserver | undefined;
afterEach(() => swap?.disconnect());

/** renders a card whose thumbnail shows `html` (inside `[data-zukan-preview]`) in place of the preview URL */
async function card(html: string, { theme = 'light' as Theme, head = '' } = {}) {
  // set before the preview URL loads, which would be this test page
  swap = new MutationObserver(() => {
    const frame = document.querySelector<HTMLIFrameElement>('.thumb iframe:not([srcdoc])');
    if (frame)
      frame.srcdoc = `<!doctype html><style>body{margin:0}</style>${head}<div data-zukan-preview>${html}</div>`;
  });
  swap.observe(document.body, { subtree: true, childList: true });
  const screen = await render(EntryCard, { props: { entry, theme } });
  const frame = await vi.waitFor(() => {
    const found = screen.container.querySelector<HTMLIFrameElement>('.thumb iframe[srcdoc]');
    // the card's own style is in once it has the document
    const styled = [...(found?.contentDocument?.querySelectorAll('style') ?? [])].some((s) =>
      s.textContent.includes('overflow:hidden')
    );
    if (!found || !styled) throw new Error('not loaded');
    return found;
  });
  const doc = frame.contentDocument!;
  return { screen, frame, doc, thumb: frame.parentElement!, rerender: screen.rerender };
}

/** the scale and translation the iframe gets for content drawn in `box` */
function expected(thumb: HTMLElement, box: Box) {
  const fit = fitThumb(box, thumb.clientWidth, 150);
  return { scale: fit.scale, x: fit.x * fit.scale, y: fit.y * fit.scale };
}

function placement(frame: HTMLIFrameElement) {
  const [x, y] = frame.style.translate.split(' ').map(parseFloat);
  return { scale: parseFloat(frame.style.scale), x, y };
}

// measured again in an animation frame
async function expectPlaced(frame: HTMLIFrameElement, want: ReturnType<typeof expected>) {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
  await expect
    .poll(() => {
      const got = placement(frame);
      return near(got.scale, want.scale) && near(got.x, want.x) && near(got.y, want.y) ? want : got;
    })
    .toEqual(want);
}

const at = (left: number, top: number, width: number, height: number, css = 'background:red') =>
  `position:absolute;left:${left}px;top:${top}px;width:${width}px;height:${height}px;${css}`;

describe('EntryCard', () => {
  it('fits the thumbnail to the boxes the example draws', async () => {
    const { frame, thumb } = await card(
      `<div style="${at(100, 50, 40, 30)}"></div><div style="${at(300, 200, 60, 20, 'border:1px solid')}"></div>`
    );
    // the border box: 60 × 20 and a 1px border on each side
    await expectPlaced(frame, expected(thumb, { left: 100, top: 50, width: 262, height: 172 }));
    expect(frame.style.height).toBe('500px');
  });

  it('measures text by its own extent, not the box of its element', async () => {
    const { frame, thumb, doc } = await card(`<p style="${at(20, 300, 400, 40, '')};margin:0">Hi</p>`);
    const range = doc.createRange();
    range.selectNodeContents(doc.querySelector('p')!.firstChild!);
    const { left, top, width, height } = range.getBoundingClientRect();
    expect(width).toBeLessThan(400);
    await expectPlaced(frame, expected(thumb, { left, top, width, height }));
  });

  it('leaves out what is not drawn: hidden, see-through or empty boxes and text, blank text, and boxes that only hold space', async () => {
    const { frame, thumb } = await card(
      `<div style="${at(100, 50, 40, 30)}"></div>` +
        `<div style="${at(0, 0, 10, 10, 'background:red;visibility:hidden')}"></div>` +
        `<div style="${at(0, 0, 10, 10, 'background:red;opacity:0')}"></div>` +
        `<p style="${at(0, 400, 10, 10, 'visibility:hidden')};margin:0">x</p>` +
        `<span style="${at(600, 0, 10, 10, 'white-space:pre')}">   </span>` +
        `<div style="${at(0, 0, 700, 700, 'border:0 solid')}"></div>` +
        `<div style="${at(0, 0, 0, 700)}"></div><div style="${at(0, 0, 700, 0)}"></div>` +
        `<div style="min-height:400px"></div>`
    );
    await expectPlaced(frame, expected(thumb, { left: 100, top: 50, width: 40, height: 30 }));
  });

  it('counts a background image and a border on one side', async () => {
    const { frame, thumb } = await card(
      `<div style="${at(100, 50, 40, 30, 'background-image:linear-gradient(red, red)')}"></div>` +
        `<div style="${at(200, 80, 40, 30, 'border-left:2px solid')}"></div>`
    );
    await expectPlaced(frame, expected(thumb, { left: 100, top: 50, width: 142, height: 60 }));
  });

  // each draws its own content, with no background or border of its own
  it.each([
    'img src="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA="',
    'svg',
    'video',
    'canvas',
    'iframe',
    'input',
    'select',
    'textarea',
    'progress',
    'meter'
  ])('counts a bare <%s>', async (tag) => {
    const name = tag.split(' ')[0];
    const closing = ['img', 'input'].includes(name) ? '' : `</${name}>`;
    const { frame, thumb } = await card(
      `<${tag} style="${at(100, 50, 40, 30, 'display:block;border:0;background:none;padding:0;margin:0')}">${closing}`
    );
    await expectPlaced(frame, expected(thumb, { left: 100, top: 50, width: 40, height: 30 }));
  });

  it('with nothing drawn, shows the page from its top left corner at the width of the card', async () => {
    const { frame, thumb, doc } = await card('<div style="min-height:50px"></div>');
    const scale = thumb.clientWidth / 480;
    await expect.poll(() => parseFloat(frame.style.scale)).toBeCloseTo(scale, 4);
    expect(parseFloat(frame.style.height)).toBeCloseTo(150 / scale, 2);
    expect(frame.style.translate).toBe('');
    // the page never scrolls, and the example has room around it
    expect(getComputedStyle(doc.documentElement).overflow).toBe('hidden');
    expect(getComputedStyle(doc.body).overflow).toBe('hidden');
    const root = getComputedStyle(doc.querySelector('[data-zukan-preview]')!);
    expect([root.padding, root.boxSizing]).toEqual(['24px', 'border-box']);
  });

  it('measures again when the example adds content', async () => {
    const { frame, thumb, doc } = await card(`<div style="${at(100, 50, 40, 30)}"></div>`);
    await expectPlaced(frame, expected(thumb, { left: 100, top: 50, width: 40, height: 30 }));
    const added = doc.createElement('div');
    added.style.cssText = at(300, 200, 60, 20);
    doc.querySelector('[data-zukan-preview]')!.append(added);
    await expectPlaced(frame, expected(thumb, { left: 100, top: 50, width: 260, height: 170 }));
  });

  it('measures again when the example changes size', async () => {
    const { frame, thumb, doc } = await card('<div style="width:40px;height:30px;background:red"></div>');
    // the example's own padding puts it 24px in
    await expectPlaced(frame, expected(thumb, { left: 24, top: 24, width: 40, height: 30 }));
    doc.querySelector<HTMLElement>('[data-zukan-preview] div')!.style.height = '90px';
    await expectPlaced(frame, expected(thumb, { left: 24, top: 24, width: 40, height: 90 }));
  });

  describe('background', () => {
    const color = (el: HTMLElement) => el.style.backgroundColor;

    it("takes the theme's own when the page paints none", async () => {
      const { thumb, doc } = await card(`<div style="${at(100, 50, 40, 30)}"></div>`);
      await expect.poll(() => color(thumb)).toBe('rgb(255, 255, 255)');
      expect(color(doc.documentElement)).toBe('rgb(255, 255, 255)');
      expect(doc.documentElement.style.colorScheme).toBe('light');
    });

    it('takes the color nearest to the example, which the page edges take too', async () => {
      const { thumb, doc } = await card(`<div style="${at(100, 50, 40, 30)}"></div>`, {
        head: '<style>body{background:rgb(1, 2, 3)}</style>'
      });
      await expect.poll(() => color(thumb)).toBe('rgb(1, 2, 3)');
      expect(color(doc.documentElement)).toBe('rgb(1, 2, 3)');
      doc.querySelector<HTMLElement>('[data-zukan-preview]')!.style.background = 'rgb(4, 5, 6)';
      // a change of style is no mutation the card watches; a new element is
      doc.body.append(doc.createElement('span'));
      await expect.poll(() => color(thumb)).toBe('rgb(4, 5, 6)');
    });

    it("follows a change of theme, the page's colors with it", async () => {
      const { thumb, doc, rerender } = await card(`<div style="${at(100, 50, 40, 30)}"></div>`, {
        head: '<style>body { background: light-dark(rgb(1, 1, 1), rgb(9, 9, 9)) }</style>'
      });
      await expect.poll(() => color(thumb)).toBe('rgb(1, 1, 1)');
      await rerender({ entry, theme: 'dark' });
      await expect.poll(() => color(thumb)).toBe('rgb(9, 9, 9)');
      expect(doc.documentElement.style.colorScheme).toBe('dark');
    });

    it('never takes the color it gave the page itself', async () => {
      const { thumb, rerender } = await card(`<div style="${at(100, 50, 40, 30)}"></div>`);
      await expect.poll(() => color(thumb)).toBe('rgb(255, 255, 255)');
      await rerender({ entry, theme: 'dark' });
      await expect.poll(() => color(thumb)).toBe('rgb(13, 17, 23)');
    });
  });

  it('shows the first paragraph of the doc, trimmed', async () => {
    const screen = await render(EntryCard, {
      props: {
        entry: {
          ...entry,
          meta: () =>
            Promise.resolve({
              default: { sections: [], doc: '<h2>Heading</h2><p>\n  Spaced out.  \n</p><p>More.</p>' }
            })
        },
        theme: 'light'
      }
    });
    await expect.poll(() => screen.container.querySelector('.text p')?.textContent).toBe('Spaced out.');
  });
});
