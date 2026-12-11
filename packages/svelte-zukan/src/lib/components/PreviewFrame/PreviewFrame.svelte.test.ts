import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import { messages } from '../../app/i18n.js';
import PreviewFrame from './PreviewFrame.svelte';

/** the URL the catalog gives for axe-core's script, here a stand-in's */
const scriptUrl = (source: string) =>
  Promise.resolve(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));

const props = {
  src: 'about:blank',
  tabHref: 'about:blank',
  title: 'preview',
  theme: 'light' as const,
  labels: messages.en
};

// widths and the background are remembered in storage; no test may start from another test's choice
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

/** the iframe's rendered width: the grip sits beside it, so this is the width the preview gets */
function iframeWidth(container: HTMLElement) {
  return Math.round(container.querySelector('iframe')!.getBoundingClientRect().width);
}

describe('PreviewFrame', () => {
  it('preset sets frame width', async () => {
    const screen = await render(PreviewFrame, { props });
    screen.container.style.width = '1000px';
    await screen.getByRole('button', { name: 'Tablet (768px)', exact: true }).click();
    await expect.poll(() => iframeWidth(screen.container)).toBe(768);
    await expect.element(screen.getByRole('spinbutton', { name: 'Width in pixels' })).toHaveValue(768);
  });

  it('a typed width is applied, clamped, and Escape restores the shown one', async () => {
    const screen = await render(PreviewFrame, { props });
    screen.container.style.width = '1000px';
    const input = screen.getByRole('spinbutton', { name: 'Width in pixels' });
    // the stage is measured after the resize; a width typed before that would be clamped to the old one
    await expect.element(input).toHaveValue(1000 - 14);
    await userEvent.fill(input, '420');
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => iframeWidth(screen.container)).toBe(420);
    // above the stage it is laid out at that width (up to 3840) and scaled down to the stage
    await userEvent.fill(input, '5000');
    await userEvent.keyboard('{Enter}');
    await expect.element(input).toHaveValue(3840);
    await expect.poll(() => iframeWidth(screen.container)).toBe(1000 - 14);
    await userEvent.fill(input, '300');
    await userEvent.keyboard('{Escape}');
    await expect.element(input).toHaveValue(3840);
  });

  it('a width field left empty or at 0 keeps the width it shows', async () => {
    const screen = await render(PreviewFrame, { props });
    screen.container.style.width = '1000px';
    const input = screen.getByRole('spinbutton', { name: 'Width in pixels' });
    await screen.getByRole('button', { name: 'Tablet (768px)', exact: true }).click();
    await expect.element(input).toHaveValue(768);
    for (const typed of ['', '0']) {
      await userEvent.fill(input, typed);
      await userEvent.keyboard('{Enter}');
      await expect.element(input).toHaveValue(768);
    }
    await expect.poll(() => iframeWidth(screen.container)).toBe(768);
  });

  it('the background button cycles theme, checkerboard and grid, and is remembered', async () => {
    const screen = await render(PreviewFrame, { props });
    const frame = () => screen.container.querySelector('iframe')!.contentDocument!;
    await expect.poll(() => frame().readyState).toBe('complete');
    await screen.getByRole('button', { name: 'Background: Theme' }).click();
    await expect.poll(() => frame().head.textContent).toContain('conic-gradient');
    await screen.getByRole('button', { name: 'Background: Checkerboard' }).click();
    await expect.poll(() => frame().head.textContent).toContain('linear-gradient');
    expect(sessionStorage.getItem('svelte-zukan:background')).toBe('grid');
    await screen.getByRole('button', { name: 'Background: Grid' }).click();
    await expect.poll(() => frame().head.textContent).not.toContain('gradient');
  });

  it("draws the checkerboard and the grid in the theme's colors", async () => {
    const screen = await render(PreviewFrame, { props });
    const frame = () => screen.container.querySelector('iframe')!.contentDocument!;
    await expect.poll(() => frame().readyState).toBe('complete');
    await screen.getByRole('button', { name: 'Background: Theme' }).click();
    await expect.poll(() => frame().head.textContent).toContain('html{background:#ffffff conic-gradient(#e4e6ea 25%');
    await screen.rerender({ ...props, theme: 'dark' });
    await expect.poll(() => frame().head.textContent).toContain('html{background:#0d1117 conic-gradient(#262c36 25%');
  });

  it('every preview on the page follows a background change', async () => {
    const one = await render(PreviewFrame, { props });
    const two = await render(PreviewFrame, { props: { ...props, src: 'about:blank#two' } });
    const button = (screen: typeof one) => screen.container.querySelector<HTMLElement>('[aria-label^="Background"]')!;
    button(one).click();
    await expect.poll(() => button(two).getAttribute('aria-label')).toBe('Background: Checkerboard');
  });

  it('width presets are a labelled group and the readout is not a live region', async () => {
    const screen = await render(PreviewFrame, { props });
    await expect
      .element(
        screen
          .getByRole('group', { name: 'Preview width' })
          .getByRole('button', { name: 'Tablet (768px)', exact: true })
      )
      .toBeInTheDocument();
    expect(screen.container.querySelector('output')).toBeNull();
  });

  it('the toolbar is a group named by the section, so the controls of several previews are told apart', async () => {
    const screen = await render(PreviewFrame, { props: { ...props, title: 'Variants' } });
    const toolbar = screen.getByRole('group', { name: 'Variants preview', exact: true });
    await expect.element(toolbar.getByRole('group', { name: 'Preview width', exact: true })).toBeInTheDocument();
    await expect.element(toolbar.getByRole('button', { name: 'Expand', exact: true })).toBeInTheDocument();
    const ja = await render(PreviewFrame, { props: { ...props, title: 'Variants', labels: messages.ja } });
    await expect.element(ja.getByRole('group', { name: 'Variants のプレビュー', exact: true })).toBeInTheDocument();
  });

  it('full width preset', async () => {
    const screen = await render(PreviewFrame, { props });
    screen.container.style.width = '1000px';
    await screen.getByRole('button', { name: 'Mobile (375px)', exact: true }).click();
    await expect.poll(() => iframeWidth(screen.container)).toBe(375);
    await screen.getByRole('button', { name: 'Full width', exact: true }).click();
    // the stage minus the 14px grip
    await expect.poll(() => iframeWidth(screen.container)).toBe(986);
  });

  it('lays out a preset wider than the stage at its width and scales it to fit', async () => {
    const screen = await render(PreviewFrame, { props });
    screen.container.style.width = '600px';
    await screen.getByRole('button', { name: 'Desktop (1280px)', exact: true }).click();
    const iframe = screen.container.querySelector('iframe')!;
    // laid out at 1280px, shown at the 586px the stage has
    await expect.poll(() => iframe.offsetWidth).toBe(1280);
    await expect.poll(() => iframeWidth(screen.container)).toBe(586);
    expect(iframe.contentWindow!.innerWidth).toBe(1280);
    await expect.element(screen.getByRole('spinbutton', { name: 'Width in pixels' })).toHaveValue(1280);
    // its explanation is the tooltip, and read after the number by screen readers
    const zoom = screen.container.querySelector<HTMLElement>('.zoom')!;
    await expect.element(zoom).toHaveTextContent(`46% ${messages.en.scaledToFit}`);
    expect(zoom.getAttribute('data-tip')).toBe(messages.en.scaledToFit);
    await expect.element(screen.getByRole('separator')).toHaveAttribute('aria-valuenow', '1280');
    // it fills the stage, so there is no pattern around it
    expect(screen.container.querySelector('.stage')!.classList.contains('sized')).toBe(false);
    // the visible box follows the scaled height
    const viewport = iframe.parentElement!;
    expect(Math.abs(viewport.getBoundingClientRect().height - iframe.getBoundingClientRect().height)).toBeLessThan(1.5);
    await expect
      .element(screen.getByRole('button', { name: 'Desktop (1280px)', exact: true }))
      .toHaveAttribute('aria-pressed', 'true');
  });

  it('presets are buttons with aria-pressed', async () => {
    const screen = await render(PreviewFrame, { props });
    await screen.getByRole('button', { name: 'Laptop (1024px)', exact: true }).click();
    await expect
      .element(screen.getByRole('button', { name: 'Laptop (1024px)', exact: true }))
      .toHaveAttribute('aria-pressed', 'true');
    await expect
      .element(screen.getByRole('button', { name: 'Tablet (768px)', exact: true }))
      .toHaveAttribute('aria-pressed', 'false');
    await expect
      .element(screen.getByRole('button', { name: 'Full width', exact: true }))
      .toHaveAttribute('aria-pressed', 'false');
  });
});

describe('PreviewFrame resizing', () => {
  it('keyboard resize', async () => {
    const screen = await render(PreviewFrame, { props });
    screen.container.style.width = '1000px';
    const handle = screen.getByRole('separator');
    await expect.element(handle).toHaveAttribute('aria-valuenow', '986');
    handle.element().focus();
    await userEvent.keyboard('{ArrowLeft}');
    await expect.element(handle).toHaveAttribute('aria-valuenow', '976');
    await userEvent.keyboard('{Home}');
    await expect.element(handle).toHaveAttribute('aria-valuenow', '200');
    await userEvent.keyboard('{End}');
    await expect.element(handle).toHaveAttribute('aria-valuenow', '986');
  });

  it('the grip takes the keys it resizes with from the page, and leaves the others', async () => {
    const screen = await render(PreviewFrame, { props });
    screen.container.style.width = '1000px';
    const handle = screen.getByRole('separator');
    await expect.element(handle).toHaveAttribute('aria-valuenow', '986');
    const press = (key: string) => {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      handle.element().dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(press('a')).toBe(false);
    expect(press('ArrowUp')).toBe(false);
    await expect.element(handle).toHaveAttribute('aria-valuenow', '986');
    expect(['ArrowLeft', 'ArrowRight', 'Home', 'End'].map(press)).toEqual([true, true, true, true]);
  });

  it('arrow keys keep a width wider than the stage, scaled', async () => {
    const screen = await render(PreviewFrame, { props });
    screen.container.style.width = '1000px';
    await screen.getByRole('button', { name: 'Desktop (1280px)', exact: true }).click();
    const handle = screen.getByRole('separator');
    await expect.element(handle).toHaveAttribute('aria-valuenow', '1280');
    handle.element().focus();
    await userEvent.keyboard('{ArrowRight}');
    await expect.element(handle).toHaveAttribute('aria-valuenow', '1290');
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
    await expect.element(handle).toHaveAttribute('aria-valuenow', '1270');
  });

  it('drag resize', async () => {
    const screen = await render(PreviewFrame, { props });
    screen.container.style.width = '1000px';
    await screen.getByRole('button', { name: 'Mobile (375px)', exact: true }).click();
    const handle = screen.getByRole('separator').element();
    const iframe = screen.container.querySelector('iframe')!;
    const send = (type: string, clientX: number, button = 0) =>
      handle.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button, clientX }));

    send('pointerdown', 100, 2);
    send('pointermove', 150);
    await expect.poll(() => iframeWidth(screen.container)).toBe(375);

    send('pointerdown', 100);
    await expect.poll(() => getComputedStyle(iframe).pointerEvents).toBe('none');
    send('pointermove', 150);
    send('pointerup', 150);
    // centered, the frame grows on both sides: twice the pointer's movement
    await expect.poll(() => iframeWidth(screen.container)).toBe(475);
    expect(getComputedStyle(iframe).pointerEvents).not.toBe('none');
  });

  it('dragging keeps whole pixels', async () => {
    const screen = await render(PreviewFrame, { props });
    screen.container.style.width = '1000px';
    await screen.getByRole('button', { name: 'Mobile (375px)', exact: true }).click();
    const handle = screen.getByRole('separator').element();
    const send = (type: string, clientX: number) =>
      handle.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX }));
    send('pointerdown', 100);
    send('pointermove', 150.4);
    send('pointerup', 150.4);
    await expect.poll(() => iframeWidth(screen.container)).toBe(476);
    await expect.element(screen.getByRole('spinbutton', { name: 'Width in pixels' })).toHaveValue(476);
  });

  it('aria-valuemin follows a narrow stage', async () => {
    const screen = await render(PreviewFrame, { props });
    screen.container.style.width = '150px';
    const handle = screen.getByRole('separator');
    // the stage minus the 14px grip
    await expect.element(handle).toHaveAttribute('aria-valuemin', '136');
    await expect.element(handle).toHaveAttribute('aria-valuenow', '136');
    handle.element().focus();
    await userEvent.keyboard('{Home}');
    await expect.element(handle).toHaveAttribute('aria-valuenow', '136');
  });

  it('height follows the preview', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    const target = doc.createElement('div');
    target.setAttribute('data-zukan-preview', '');
    target.style.height = '300px';
    doc.body.style.margin = '0';
    doc.body.append(target);
    await expect.poll(() => iframe.style.height).toBe('300px');
  });

  it('grows again when the content matches the frame a second time', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    const target = doc.createElement('div');
    target.setAttribute('data-zukan-preview', '');
    // a height no other test leaves for this preview: one that the content matches would be taken for a page that
    // follows the frame
    target.style.height = '200px';
    doc.body.append(target);
    // the body's margins below the content
    await expect.poll(() => iframe.style.height).toBe('216px');
    for (const [content, frame] of [
      [216, '232px'],
      [200, '216px'],
      [216, '232px']
    ]) {
      target.style.height = `${content}px`;
      await expect.poll(() => iframe.style.height).toBe(frame);
    }
  });

  it('starts again at the height last measured for the same preview', async () => {
    const shown = props;
    const first = await render(PreviewFrame, { props: shown });
    const iframe = first.container.querySelector('iframe')!;
    // the page of a URL with a fragment may replace the first one the frame reports
    await expect
      .poll(() => {
        const doc = iframe.contentDocument!;
        if (doc.body && !doc.querySelector('[data-zukan-preview]')) {
          doc.body.style.margin = '0';
          doc.body.innerHTML = '<div data-zukan-preview style="height:300px"></div>';
        }
        return iframe.style.height;
      })
      .toBe('300px');
    await first.unmount();
    const again = await render(PreviewFrame, { props: shown });
    expect(again.container.querySelector('iframe')!.style.height).toBe('300px');
    const other = await render(PreviewFrame, { props: { ...props, src: 'about:blank#other' } });
    expect(other.container.querySelector('iframe')!.style.height).toBe('80px');
  });

  describe('an empty preview', () => {
    /** a frame at the height last measured for its preview, holding the preview's element before its content is in */
    async function reopened() {
      const first = await render(PreviewFrame, { props });
      const before = first.container.querySelector('iframe')!;
      await expect.poll(() => before.contentDocument?.readyState).toBe('complete');
      before.contentDocument!.body.style.margin = '0';
      before.contentDocument!.body.innerHTML = '<div data-zukan-preview style="height:300px"></div>';
      await expect.poll(() => before.style.height).toBe('300px');
      await first.unmount();
      const screen = await render(PreviewFrame, { props });
      const iframe = screen.container.querySelector('iframe')!;
      await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
      const doc = iframe.contentDocument!;
      doc.body.style.margin = '0';
      const target = doc.createElement('div');
      target.setAttribute('data-zukan-preview', '');
      doc.body.append(target);
      // long enough for the observer, which reports on the frame's next rendering, and the height it would write
      await new Promise((r) => setTimeout(r, 200));
      return { busy: () => screen.container.querySelector('.frame')!.getAttribute('aria-busy'), iframe, target };
    }

    it('keeps the height last measured and the skeleton while the content has not come', async () => {
      const { busy, iframe } = await reopened();
      expect(iframe.style.height).toBe('300px');
      expect(busy()).toBe('true');
    });

    it('is measured once its content comes', async () => {
      const { busy, iframe, target } = await reopened();
      target.style.height = '120px';
      await expect.poll(() => iframe.style.height).toBe('120px');
      expect(busy()).toBe('false');
    });

    it('ends the skeleton when the page says it has settled, for a section that renders nothing', async () => {
      const { busy, iframe, target } = await reopened();
      target.setAttribute('data-zukan-ready', 'true');
      await expect.poll(busy).toBe('false');
      expect(iframe.style.height).toBe('80px');
    });
  });

  it('leaves nothing observed in the preview page once the frame is gone', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    const target = doc.createElement('div');
    target.setAttribute('data-zukan-preview', '');
    target.style.height = '300px';
    doc.body.style.margin = '0';
    doc.body.append(target);
    await expect.poll(() => iframe.style.height).toBe('300px');
    const errors: string[] = [];
    const onerror = (e: ErrorEvent) => errors.push(e.message);
    addEventListener('error', onerror);
    // closing the page detaches its frames before any cleanup runs
    iframe.remove();
    await new Promise((r) => setTimeout(r, 200));
    removeEventListener('error', onerror);
    expect(errors).toEqual([]);
  });

  it('height includes the body padding and margin of the preview page', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    doc.body.style.margin = '8px';
    doc.body.style.padding = '16px';
    const target = doc.createElement('div');
    target.setAttribute('data-zukan-preview', '');
    target.style.height = '300px';
    doc.body.append(target);
    await expect.poll(() => iframe.style.height).toBe('348px');
    const scroller = doc.scrollingElement!;
    expect(scroller.scrollHeight).toBeLessThanOrEqual(scroller.clientHeight);
  });

  it('height includes a horizontal scrollbar', async () => {
    const screen = await render(PreviewFrame, { props });
    screen.container.style.width = '400px';
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    const target = doc.createElement('div');
    target.setAttribute('data-zukan-preview', '');
    target.style.cssText = 'height: 300px; width: 2000px';
    doc.body.append(target);
    const scroller = doc.scrollingElement!;
    await expect.poll(() => scroller.scrollHeight <= scroller.clientHeight).toBe(true);
  });

  it('content exactly as tall as the initial frame still gets the body spacing', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    doc.body.style.margin = '0';
    doc.body.style.padding = '24px';
    const target = doc.createElement('div');
    target.setAttribute('data-zukan-preview', '');
    // 80px is also the frame's height before the first measurement
    target.style.height = '80px';
    doc.body.append(target);
    await expect.poll(() => iframe.style.height).toBe('128px');
  });

  it('content with min-height: 100vh does not keep growing', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    const target = doc.createElement('div');
    target.setAttribute('data-zukan-preview', '');
    target.style.minHeight = '100vh';
    doc.body.append(target);
    await new Promise((r) => setTimeout(r, 500));
    const first = parseFloat(iframe.style.height);
    await new Promise((r) => setTimeout(r, 500));
    expect(parseFloat(iframe.style.height)).toBe(first);
  });

  it('content taller than a min-height: 100vh element does not keep growing', async () => {
    for (const html of [
      '<header style="height: 40px"></header><main style="min-height: 100vh"></main>',
      '<div style="padding: 16px"><div style="min-height: 100vh"></div></div>'
    ]) {
      const screen = await render(PreviewFrame, { props });
      const iframe = screen.container.querySelector('iframe')!;
      await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
      const doc = iframe.contentDocument!;
      const target = doc.createElement('div');
      target.setAttribute('data-zukan-preview', '');
      target.innerHTML = html;
      doc.body.append(target);
      await new Promise((r) => setTimeout(r, 500));
      const first = parseFloat(iframe.style.height);
      await new Promise((r) => setTimeout(r, 500));
      expect(parseFloat(iframe.style.height), html).toBe(first);
      screen.unmount();
    }
  });

  it('content with min-height: 100vh keeps its height after the preview is expanded and back', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    const target = doc.createElement('div');
    target.setAttribute('data-zukan-preview', '');
    target.style.minHeight = '100vh';
    doc.body.append(target);
    await new Promise((r) => setTimeout(r, 500));
    const before = iframe.style.height;
    // the expanded stage is far taller than the preview, and the page follows it while expanded
    await screen.getByRole('button', { name: 'Expand' }).click();
    await expect.poll(() => iframe.getBoundingClientRect().height).toBeGreaterThan(parseFloat(before) + 100);
    await new Promise((r) => setTimeout(r, 500));
    await screen.getByRole('button', { name: 'Exit expanded view (Esc)' }).click();
    await new Promise((r) => setTimeout(r, 500));
    expect(iframe.style.height).toBe(before);
  });

  describe('content sized to the viewport', () => {
    /** a real page, as the catalog's is: in quirks mode the body fills the frame, and so reports every resize of it */
    async function frameOf(html: string) {
      const page = new Blob([`<!doctype html><body style="margin:8px"><div data-zukan-preview>${html}</div>`], {
        type: 'text/html'
      });
      const src = URL.createObjectURL(page);
      const screen = await render(PreviewFrame, { props: { ...props, src } });
      screen.container.style.width = '1000px';
      const iframe = screen.container.querySelector('iframe')!;
      await expect.poll(() => screen.container.querySelector('.frame')!.getAttribute('aria-busy')).toBe('false');
      return { screen, iframe, src };
    }

    /** the frame's height once it has stopped changing; a frame that never stops fails here */
    async function settled(iframe: HTMLIFrameElement) {
      let seen = '';
      await expect
        .poll(
          async () => {
            const was = iframe.style.height;
            await new Promise((r) => setTimeout(r, 150));
            const same = was === iframe.style.height && was === seen;
            seen = iframe.style.height;
            return same;
          },
          { timeout: 5000 }
        )
        .toBe(true);
      return parseFloat(seen);
    }

    it.for([
      ['height: 100vh', '<div style="height:100vh"></div>'],
      ['min-height: 100vh', '<div style="min-height:100vh"></div>'],
      ['height: 150vh', '<div style="height:150vh"></div>'],
      ['height: 50vh', '<div style="height:50vh"></div>'],
      ['two min-height: 100vh blocks', '<div style="min-height:100vh"></div><div style="min-height:100vh"></div>'],
      ['a header and 100vh', '<header style="height:40px"></header><main style="min-height:100vh"></main>']
    ])('%s gives a small frame that stays', async ([, html]) => {
      const { iframe } = await frameOf(html);
      expect(await settled(iframe)).toBeLessThan(300);
    });

    it('ordinary content gets its own height', async () => {
      const { iframe } = await frameOf('<div style="height:300px"></div>');
      expect(await settled(iframe)).toBe(316);
    });

    it('content that loads late, grows again and shrinks back is followed', async () => {
      const { iframe } = await frameOf('<div id="box" style="height:100px"></div>');
      expect(await settled(iframe)).toBe(116);
      const box = iframe.contentDocument!.getElementById('box')!;
      box.style.height = '500px';
      expect(await settled(iframe)).toBe(516);
      box.style.height = '1000px';
      expect(await settled(iframe)).toBe(1016);
      box.style.height = '200px';
      expect(await settled(iframe)).toBe(216);
    });

    it('content that grows by less than a pixel at a time is followed', async () => {
      const { iframe } = await frameOf('<div id="box" style="height:100px"></div>');
      expect(await settled(iframe)).toBe(116);
      const box = iframe.contentDocument!.getElementById('box')!;
      for (const [height, frame] of [
        [100.3, 117],
        [100.6, 117],
        [100.9, 117],
        [101.2, 118],
        [101.5, 118]
      ]) {
        box.style.height = `${height}px`;
        expect(await settled(iframe), String(height)).toBe(frame);
      }
    });

    it('content that doubles with the root font size (the 200% text check) is followed, and goes back', async () => {
      const { iframe } = await frameOf('<div style="height:10rem"></div>');
      expect(await settled(iframe)).toBe(176);
      const doc = iframe.contentDocument!;
      const style = doc.createElement('style');
      style.textContent = 'html{font-size:32px !important}';
      doc.head.append(style);
      expect(await settled(iframe)).toBe(336);
      style.remove();
      expect(await settled(iframe)).toBe(176);
    });

    it('content that gets taller at a narrower width is followed, and goes back', async () => {
      const { screen, iframe } = await frameOf(
        '<style>@media (max-width: 500px) { #box { height: 800px !important } }</style><div id="box" style="height:300px"></div>'
      );
      expect(await settled(iframe)).toBe(316);
      await screen.getByRole('button', { name: 'Mobile (375px)', exact: true }).click();
      expect(await settled(iframe)).toBe(816);
      await screen.getByRole('button', { name: 'Full width', exact: true }).click();
      expect(await settled(iframe)).toBe(316);
    });

    it('a real block next to blocks sized to the viewport counts, at every width', async () => {
      const { screen, iframe } = await frameOf(
        '<style>@media (max-width: 500px) { #box { height: 800px !important } }</style>' +
          '<div style="height:100vh"></div><div style="height:100vh"></div><div id="box" style="height:300px"></div>'
      );
      const wide = await settled(iframe);
      expect(wide).toBeGreaterThanOrEqual(300);
      expect(wide).toBeLessThan(600);
      await screen.getByRole('button', { name: 'Mobile (375px)', exact: true }).click();
      expect(await settled(iframe)).toBe(wide + 500);
      await screen.getByRole('button', { name: 'Full width', exact: true }).click();
      expect(await settled(iframe)).toBe(wide);
    });

    it('a block sized to the viewport next to a huge real block stays within the cap', async () => {
      const { iframe } = await frameOf('<div style="height:100vh"></div><div style="height:200000px"></div>');
      expect(await settled(iframe)).toBe(100000);
    });

    it('blocks of min-height: 100vh are at least as tall as their content', async () => {
      const { iframe } = await frameOf(
        '<div style="min-height:100vh"><div style="height:300px"></div></div>'.repeat(2)
      );
      const height = await settled(iframe);
      expect(height).toBeGreaterThanOrEqual(600);
      expect(height).toBeLessThan(1000);
    });

    it('does not grow on width presets, keyboard steps and a drag', async () => {
      const { screen, iframe } = await frameOf('<div style="height:150vh"></div>');
      const height = await settled(iframe);
      for (const name of ['Mobile (375px)', 'Tablet (768px)', 'Desktop (1280px)', 'Full width']) {
        await screen.getByRole('button', { name, exact: true }).click();
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(await settled(iframe)).toBe(height);
      const separator = screen.getByRole('separator').element();
      separator.focus();
      for (let i = 0; i < 12; i++) {
        await userEvent.keyboard('{ArrowLeft}');
        await new Promise((r) => requestAnimationFrame(r));
      }
      expect(await settled(iframe)).toBe(height);
      const send = (type: string, clientX: number) =>
        separator.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX }));
      send('pointerdown', 500);
      for (let x = 500; x > 300; x -= 10) {
        send('pointermove', x);
        await new Promise((r) => requestAnimationFrame(r));
      }
      send('pointerup', 300);
      expect(await settled(iframe)).toBe(height);
    });

    it('keeps its height after the preview is expanded and back, every time', async () => {
      for (const html of ['<div style="height:150vh"></div>', '<div style="height:50vh"></div>']) {
        const { screen, iframe } = await frameOf(html);
        const height = await settled(iframe);
        for (let i = 0; i < 2; i++) {
          await screen.getByRole('button', { name: 'Expand' }).click();
          await expect.poll(() => iframe.getBoundingClientRect().height).toBeGreaterThan(height + 100);
          await settled(iframe);
          await screen.getByRole('button', { name: 'Exit expanded view (Esc)' }).click();
          expect(await settled(iframe), html).toBe(height);
        }
        await screen.unmount();
      }
    });

    it('starts again at the same height when shown again', async () => {
      const { screen, iframe, src } = await frameOf('<div style="height:150vh"></div>');
      const height = await settled(iframe);
      await screen.unmount();
      const again = await render(PreviewFrame, { props: { ...props, src } });
      const frame = again.container.querySelector('iframe')!;
      expect(frame.style.height).toBe(`${height}px`);
      await expect.poll(() => again.container.querySelector('.frame')!.getAttribute('aria-busy')).toBe('false');
      expect(await settled(frame)).toBe(height);
    });

    it('keeps the scroll position inside the frame when the width changes', async () => {
      const { screen, iframe } = await frameOf('<div style="height:150vh"></div>');
      await settled(iframe);
      const win = iframe.contentWindow!;
      win.scrollTo(0, 50);
      await screen.getByRole('button', { name: 'Tablet (768px)', exact: true }).click();
      await expect.poll(() => iframeWidth(screen.container)).toBe(768);
      await settled(iframe);
      expect(win.scrollY).toBe(50);
    });

    it('keeps the scroll position of the page when the width changes', async () => {
      const { screen, iframe } = await frameOf(
        '<div style="min-height:100vh"><div style="height:600px"></div></div>'.repeat(4)
      );
      await settled(iframe);
      const scroller = document.scrollingElement!;
      // at the very end of the page, where a page that is shorter for a moment would pull it back
      scroller.scrollTop = scroller.scrollHeight;
      const top = scroller.scrollTop;
      expect(top).toBeGreaterThan(0);
      // not the test driver's click, which would scroll to the button
      (screen.getByRole('button', { name: 'Tablet (768px)', exact: true }).element() as HTMLElement).click();
      await expect.poll(() => iframeWidth(screen.container)).toBe(768);
      await settled(iframe);
      expect(scroller.scrollTop).toBe(top);
    });

    it('content sized by a script from the window height stays bounded', async () => {
      for (const ratio of [1, 1.5]) {
        const { screen, iframe } = await frameOf(
          `<div id="box"></div><script>
            const fit = () => (document.getElementById('box').style.height = innerHeight * ${ratio} + 'px');
            addEventListener('resize', fit);
            fit();
          </script>`
        );
        expect(await settled(iframe), String(ratio)).toBeLessThanOrEqual(100000);
        await screen.unmount();
      }
    });

    it.for([
      ['as tall as the window', '<div id="box"></div>', 'innerHeight'],
      ['in a padded box', '<div style="padding:4px"><div id="box"></div></div>', 'innerHeight'],
      ['taller than the window', '<div id="box"></div>', 'innerHeight + 40'],
      ['taller than the window by a fraction of a pixel', '<div id="box"></div>', 'innerHeight + 40.5']
    ])('content sized by a script %s does not grow on width presets', async ([, html, height]) => {
      const { screen, iframe } = await frameOf(
        `${html}<script>
          const fit = () => (document.getElementById('box').style.height = ${height} + 'px');
          addEventListener('resize', fit);
          fit();
        </script>`
      );
      const first = await settled(iframe);
      for (const name of ['Tablet (768px)', 'Mobile (375px)', 'Full width']) {
        await screen.getByRole('button', { name, exact: true }).click();
        expect(await settled(iframe), name).toBe(first);
      }
    });

    it('keeps its height when content sized to the viewport changes while expanded', async () => {
      // a page under the app's own header, which is not in the preview
      const { screen, iframe } = await frameOf('<main id="main" style="min-height:calc(100vh - 64px)"></main>');
      const height = await settled(iframe);
      await screen.getByRole('button', { name: 'Expand' }).click();
      await expect.poll(() => iframe.getBoundingClientRect().height).toBeGreaterThan(height + 100);
      const doc = iframe.contentDocument!;
      const toast = doc.createElement('p');
      toast.textContent = 'Saved';
      doc.getElementById('main')!.after(toast);
      await settled(iframe);
      toast.remove();
      await settled(iframe);
      await screen.getByRole('button', { name: 'Exit expanded view (Esc)' }).click();
      expect(await settled(iframe)).toBe(height);
    });

    it('takes the height of content that changed while expanded once it leaves', async () => {
      const { screen, iframe } = await frameOf('<div id="box" style="height:300px"></div>');
      expect(await settled(iframe)).toBe(316);
      await screen.getByRole('button', { name: 'Expand' }).click();
      await expect.poll(() => iframe.getBoundingClientRect().height).toBeGreaterThan(416);
      iframe.contentDocument!.getElementById('box')!.style.height = '500px';
      await settled(iframe);
      await screen.getByRole('button', { name: 'Exit expanded view (Esc)' }).click();
      expect(await settled(iframe)).toBe(516);
    });

    it('takes the height of content that changed while expanded once it leaves, at the same width', async () => {
      const { screen, iframe } = await frameOf('<div id="box" style="height:300px"></div>');
      expect(await settled(iframe)).toBe(316);
      const doc = iframe.contentDocument!;
      const inner = () => doc.documentElement.clientWidth;
      await screen.getByRole('button', { name: 'Expand' }).click();
      await expect.poll(() => iframe.getBoundingClientRect().height).toBeGreaterThan(416);
      const expandedWidth = inner();
      await screen.getByRole('button', { name: 'Exit expanded view (Esc)' }).click();
      await settled(iframe);
      // no resize of the content tells the preview to measure it on leaving
      screen.container.style.width = `${screen.container.clientWidth + expandedWidth - inner()}px`;
      await expect.poll(inner).toBe(expandedWidth);
      await screen.getByRole('button', { name: 'Expand' }).click();
      await expect.poll(() => iframe.getBoundingClientRect().height).toBeGreaterThan(416);
      expect(inner()).toBe(expandedWidth);
      doc.getElementById('box')!.style.height = '500px';
      await settled(iframe);
      await screen.getByRole('button', { name: 'Exit expanded view (Esc)' }).click();
      expect(await settled(iframe)).toBe(516);
    });

    it('shows content that comes in while the preview is expanded', async () => {
      const page = new Blob(['<!doctype html><body style="margin:8px">'], { type: 'text/html' });
      const screen = await render(PreviewFrame, { props: { ...props, src: URL.createObjectURL(page) } });
      const iframe = screen.container.querySelector('iframe')!;
      await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
      await screen.getByRole('button', { name: 'Expand' }).click();
      const doc = iframe.contentDocument!;
      const target = doc.createElement('div');
      target.setAttribute('data-zukan-preview', '');
      target.style.height = '40px';
      doc.body.append(target);
      await expect.poll(() => screen.container.querySelector('.frame')!.getAttribute('aria-busy')).toBe('false');
    });

    it('grows past the expanded stage for content taller than it, and comes back to it', async () => {
      const { screen, iframe } = await frameOf('<div id="box" style="height:300px"></div>');
      await settled(iframe);
      await screen.getByRole('button', { name: 'Expand' }).click();
      await expect.poll(() => iframe.getBoundingClientRect().height).toBeGreaterThan(416);
      const stage = iframe.getBoundingClientRect().height;
      const box = iframe.contentDocument!.getElementById('box')!;
      box.style.height = `${stage + 200}px`;
      await expect.poll(() => iframe.getBoundingClientRect().height).toBe(stage + 216);
      box.style.height = '100px';
      await expect.poll(() => iframe.getBoundingClientRect().height).toBe(stage);
      await screen.getByRole('button', { name: 'Exit expanded view (Esc)' }).click();
      expect(await settled(iframe)).toBe(116);
    });
  });

  it('gives the focus back to the expand button when the backdrop collapses the preview', async () => {
    const screen = await render(PreviewFrame, { props });
    await screen.getByRole('button', { name: 'Expand' }).click();
    const backdrop = screen.container.querySelector<HTMLElement>('.backdrop')!;
    await userEvent.click(backdrop, { position: { x: 4, y: 4 } });
    await expect.element(screen.getByRole('button', { name: 'Expand' })).toHaveFocus();
  });

  it('forwards a pointer action in the preview that the preview stops', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    doc.body.addEventListener('pointerdown', (e) => e.stopPropagation());
    const seen = vi.fn();
    iframe.addEventListener('pointerdown', seen);
    doc.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(seen).toHaveBeenCalledOnce();
  });

  it('shows no width before the stage is measured', async () => {
    const hidden = document.body.appendChild(document.createElement('div'));
    try {
      hidden.style.display = 'none';
      const screen = await render(PreviewFrame, { props, target: hidden });
      const handle = screen.getByRole('separator', { includeHidden: true }).element();
      expect(hidden.querySelector<HTMLInputElement>('.width input')!.value).toBe('');
      for (const name of ['aria-valuenow', 'aria-valuemin', 'aria-valuemax'])
        expect(handle.hasAttribute(name)).toBe(false);
      hidden.style.display = '';
      await expect.poll(() => handle.getAttribute('aria-valuenow')).not.toBeNull();
    } finally {
      hidden.remove();
    }
  });

  it('a width from a shared link wins over the remembered one', async () => {
    sessionStorage.setItem('svelte-zukan:width:about:blank', '500');
    const screen = await render(PreviewFrame, { props: { ...props, requestedWidth: 375 } });
    screen.container.style.width = '1000px';
    await expect.poll(() => iframeWidth(screen.container)).toBe(375);
  });

  it('full width from a shared link wins over the remembered width', async () => {
    sessionStorage.setItem('svelte-zukan:width:about:blank', '500');
    const screen = await render(PreviewFrame, { props: { ...props, requestedWidth: null } });
    screen.container.style.width = '1000px';
    await expect.poll(() => iframeWidth(screen.container)).toBe(1000 - 14);
  });

  it('copies a link to the current width and opens the themed page in a new tab', async () => {
    const shareUrl = (width: number | null) => `https://example.com/#/ui/A?width=${width}`;
    const screen = await render(PreviewFrame, {
      props: { ...props, shareUrl, tabHref: '/x#/preview/ui/A?theme=dark' }
    });
    screen.container.style.width = '1000px';
    await screen.getByRole('button', { name: 'Tablet (768px)', exact: true }).click();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await screen.getByRole('button', { name: 'Copy link to this view' }).click();
    await expect.element(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith('https://example.com/#/ui/A?width=768');
    expect(screen.getByRole('link', { name: 'Open in new tab' }).element().getAttribute('href')).toBe(
      '/x#/preview/ui/A?theme=dark'
    );
  });

  it('says when the link could not be copied, and offers it again after a while', async () => {
    const screen = await render(PreviewFrame, { props: { ...props, shareUrl: () => 'https://example.com/' } });
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    const status = screen.container.querySelector('[aria-live="polite"]')!;
    try {
      expect(status.textContent).toBe('');
      await screen.getByRole('button', { name: 'Copy link to this view' }).click();
      await expect.element(screen.getByRole('button', { name: 'Copy failed' })).toBeInTheDocument();
      expect(status.textContent).toBe('Copy failed');
      await expect
        .element(screen.getByRole('button', { name: 'Copy link to this view' }), { timeout: 3000 })
        .toBeInTheDocument();
      expect(status.textContent).toBe('');
    } finally {
      writeText.mockRestore();
    }
  });

  it('a second copy shows Copied for its own while', async () => {
    const screen = await render(PreviewFrame, { props: { ...props, shareUrl: () => 'https://example.com/' } });
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    try {
      await screen.getByRole('button', { name: 'Copy link to this view' }).click();
      await expect.element(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 1500));
      await screen.getByRole('button', { name: 'Copied' }).click();
      // past the 2 seconds of the first copy
      await new Promise((r) => setTimeout(r, 1000));
      await expect.element(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    } finally {
      writeText.mockRestore();
    }
  });

  it('has no copy-link button without a share URL', async () => {
    const screen = await render(PreviewFrame, { props });
    await expect.element(screen.getByRole('link', { name: 'Open in new tab' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy link to this view' }).query()).toBeNull();
  });

  it('runs axe-core inside the preview page and lists what it finds', async () => {
    const source = `window.axe = { run: async (context) => ({ violations: [{ id: 'image-alt', impact: 'critical',
      help: 'Images must have alternative text', helpUrl: 'https://example.com/image-alt',
      nodes: [{ target: [context.tagName.toLowerCase()] }] }] }) };`;
    const axe = vi.fn(() => scriptUrl(source));
    const screen = await render(PreviewFrame, { props: { ...props, axe } });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    await expect.element(screen.getByRole('button', { name: 'Check accessibility' })).toBeEnabled();
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await expect.element(screen.getByText('Accessibility issues (1)')).toBeInTheDocument();
    await expect.element(screen.getByText('critical')).toBeInTheDocument();
    await expect.element(screen.getByText('body')).toBeInTheDocument();
    await expect
      .element(screen.getByRole('link', { name: 'Learn more' }))
      .toHaveAttribute('href', 'https://example.com/image-alt');
    await screen.getByRole('button', { name: 'Check again' }).click();
    await expect.element(screen.getByText('Accessibility issues (1)')).toBeInTheDocument();
    expect(axe).toHaveBeenCalledTimes(1);
    await screen.getByRole('button', { name: 'Close the accessibility check' }).click();
    await expect.element(screen.getByText('Accessibility issues (1)')).not.toBeInTheDocument();
    await expect.element(screen.getByRole('button', { name: 'Check accessibility' })).toHaveFocus();
  });

  it('keeps the focus on Check again while it runs, and ignores a click meanwhile', async () => {
    const source = `window.runs = 0; window.axe = { run: async () => {
      window.runs++;
      await new Promise((r) => setTimeout(r, 300));
      return { violations: [] };
    } };`;
    const screen = await render(PreviewFrame, { props: { ...props, axe: () => scriptUrl(source) } });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await expect.element(screen.getByText('No accessibility issues found')).toBeInTheDocument();
    const again = screen.getByRole('button', { name: 'Check again' });
    await again.click();
    await expect.element(again).toHaveAttribute('aria-disabled', 'true');
    await expect.element(again).toHaveFocus();
    // Playwright will not click an aria-disabled button, so the click goes straight to the element
    (again.element() as HTMLElement).click();
    await expect.element(screen.getByText('No accessibility issues found')).toBeInTheDocument();
    await expect.element(again).toHaveFocus();
    expect((frame.contentWindow as Window & { runs: number }).runs).toBe(2);
  });

  it('highlights the reported elements, thicker when picked, and simulates vision', async () => {
    const source = `window.axe = { run: async () => ({ violations: [{ id: 'color-contrast', impact: 'serious',
      help: 'Elements must meet minimum color contrast ratio thresholds', helpUrl: 'https://example.com/c',
      nodes: [{ target: ['body'] }] }] }) };`;
    const screen = await render(PreviewFrame, { props: { ...props, axe: () => scriptUrl(source) } });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    const head = () => frame.contentDocument!.head.textContent;
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await expect.poll(head).toContain('body{outline:2px solid');
    await screen.getByRole('button', { name: 'body' }).click();
    await expect.element(screen.getByRole('button', { name: 'body' })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(head).toContain('body{outline:4px solid');
    await screen.getByRole('button', { name: 'body' }).click();
    await screen.getByRole('button', { name: 'body' }).hover();
    await expect.poll(head).toContain('body{outline:4px solid');
    await screen.getByRole('switch', { name: 'Outline where issues were found' }).click();
    await expect.poll(head).not.toContain('outline');
    const vision = screen.getByRole('radiogroup', { name: 'Simulate vision' });
    await expect.element(vision.getByRole('radio', { name: 'Normal' })).toBeChecked();
    await vision.getByRole('radio', { name: 'Deuteranopia' }).click();
    await expect.element(vision.getByRole('radio', { name: 'Deuteranopia' })).toBeChecked();
    await expect.poll(head).toContain('url(#zukan-vision)');
    expect(frame.contentDocument!.querySelector('#zukan-vision feColorMatrix')).not.toBeNull();
    // a radio group: the arrow keys move the choice
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
    await expect.element(vision.getByRole('radio', { name: 'Blurred' })).toBeChecked();
    expect(document.activeElement?.textContent?.trim()).toBe('Blurred');
    await expect.poll(head).toContain('blur(2px)');
    await screen.getByRole('button', { name: 'Close the accessibility check' }).click();
    await expect.poll(head).not.toContain('filter');
    expect(frame.contentDocument!.querySelector('#zukan-vision')).toBeNull();
  });

  it('outlines and labels each reported element in the color of its impact', async () => {
    const rule = (id: string, impact: string | null) =>
      `{ id: '${id}', impact: ${impact && `'${impact}'`}, help: '${id}', helpUrl: 'https://example.com/${id}', nodes: [{ target: ['#${id}'] }] }`;
    const source = `window.axe = { run: async () => {
      document.body.innerHTML = '<p id="a">a</p><p id="b">b</p><p id="c">c</p><p id="d">d</p><p id="e">e</p>';
      return { violations: [${rule('a', 'critical')}, ${rule('b', 'serious')}, ${rule('c', 'moderate')},
        ${rule('d', 'minor')}, ${rule('e', null)}] };
    } };`;
    const screen = await render(PreviewFrame, { props: { ...props, axe: () => scriptUrl(source) } });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    const doc = frame.contentDocument!;
    const outline = (id: string) => {
      const s = doc.defaultView!.getComputedStyle(doc.getElementById(id)!);
      return `${s.outlineWidth} ${s.outlineStyle} ${s.outlineColor}`;
    };
    await expect.poll(() => outline('a')).toBe('2px solid rgb(217, 58, 74)');
    expect(['b', 'c', 'd', 'e'].map(outline)).toEqual([
      '2px solid rgb(217, 58, 74)',
      '2px solid rgb(217, 119, 6)',
      '2px solid rgb(47, 129, 247)',
      '2px solid rgb(47, 129, 247)'
    ]);
    expect([...screen.container.querySelectorAll('.impact')].map((e) => e.textContent)).toEqual([
      'critical',
      'serious',
      'moderate',
      'minor'
    ]);
  });

  describe('the vision simulation', () => {
    async function open() {
      const screen = await render(PreviewFrame, {
        props: { ...props, axe: () => scriptUrl('window.axe = { run: async () => ({ violations: [] }) };') }
      });
      const frame = screen.container.querySelector('iframe')!;
      await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
      await screen.getByRole('button', { name: 'Check accessibility' }).click();
      await expect.element(screen.getByText('No accessibility issues found')).toBeInTheDocument();
      return { frame, vision: screen.getByRole('radiogroup', { name: 'Simulate vision' }) };
    }

    it('filters each color vision through its own SVG matrix, and nothing for Normal', async () => {
      const { frame, vision } = await open();
      const doc = frame.contentDocument!;
      expect(doc.head.textContent).not.toContain('filter');
      const matrices = [];
      for (const name of ['Protanopia', 'Deuteranopia', 'Tritanopia', 'Achromatopsia']) {
        await vision.getByRole('radio', { name }).click();
        await expect.element(vision.getByRole('radio', { name })).toBeChecked();
        expect(doc.head.textContent).toContain('url(#zukan-vision)');
        const filter = doc.getElementById('zukan-vision')!;
        expect(filter.namespaceURI).toBe('http://www.w3.org/2000/svg');
        matrices.push(filter.querySelector('feColorMatrix')!.getAttribute('values'));
      }
      expect(new Set(matrices).size).toBe(4);
      expect(matrices.every((m) => m!.split(' ').length === 20)).toBe(true);
    });

    it('moves the choice and the focus with the arrow keys, Home and End, around the ends', async () => {
      const { vision } = await open();
      (vision.getByRole('radio', { name: 'Normal' }).element() as HTMLElement).focus();
      for (const [key, name] of [
        ['{ArrowRight}', 'Blurred'],
        ['{ArrowDown}', 'Protanopia'],
        ['{ArrowUp}', 'Blurred'],
        ['{End}', 'Achromatopsia'],
        ['{ArrowRight}', 'Normal'],
        ['{ArrowLeft}', 'Achromatopsia'],
        ['{Home}', 'Normal']
      ]) {
        await userEvent.keyboard(key);
        await expect.element(vision.getByRole('radio', { name })).toBeChecked();
        expect(document.activeElement?.textContent?.trim()).toBe(name);
      }
      // the group takes the arrow keys from the page, and leaves it the others
      const press = (key: string) =>
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      expect(press('Tab')).toBe(true);
      await expect.element(vision.getByRole('radio', { name: 'Normal' })).toBeChecked();
      expect(press('ArrowRight')).toBe(false);
    });
  });

  it('lists what axe-core could not decide as needing a manual check, outlined dashed', async () => {
    const source = `window.axe = { run: async () => ({ violations: [], incomplete: [{ id: 'color-contrast', impact: 'serious',
      help: 'Elements must meet minimum color contrast ratio thresholds', helpUrl: 'https://example.com/c',
      nodes: [{ target: ['body'] }] }] }) };`;
    const screen = await render(PreviewFrame, { props: { ...props, axe: () => scriptUrl(source) } });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await expect.element(screen.getByText('Needs a manual check (1)')).toBeInTheDocument();
    expect(screen.getByText('No accessibility issues found').query()).toBeNull();
    await expect.element(screen.getByRole('button', { name: 'body' })).toBeInTheDocument();
    await expect.poll(() => frame.contentDocument!.head.textContent).toContain('body{outline:2px dashed');
  });

  it('names and outlines an element inside a shadow root, not the elements its selectors match outside', async () => {
    // axe-core gives a node inside a shadow root as a path: the host, then the selector inside it
    const source = `window.axe = { run: async () => {
      const host = document.body.appendChild(document.createElement('my-el'));
      host.attachShadow({ mode: 'open' }).innerHTML = '<span>inside</span>';
      document.body.appendChild(document.createElement('span'));
      return { violations: [{ id: 'color-contrast', impact: 'serious', help: 'Contrast', helpUrl: 'https://example.com/c',
        nodes: [{ target: [['my-el', 'span']] }] }] };
    } };`;
    const screen = await render(PreviewFrame, { props: { ...props, axe: () => scriptUrl(source) } });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await expect.element(screen.getByRole('button', { name: 'my-el >>> span' })).toBeInTheDocument();
    const shadow = () => frame.contentDocument!.querySelector('my-el')!.shadowRoot!.querySelector('style')?.textContent;
    await expect.poll(shadow).toContain('span{outline:2px solid');
    expect(frame.contentDocument!.head.textContent).not.toContain('span{outline');
  });

  it('still outlines the other elements when a selector has ` >>> ` inside an attribute value', async () => {
    // split, the first half still matches a host here (an unclosed string ends at the selector's end), and the second throws
    const source = `window.axe = { run: async () => {
      const host = document.body.appendChild(document.createElement('my-el'));
      host.title = 'go';
      host.attachShadow({ mode: 'open' });
      return { violations: [{ id: 'button-name', impact: 'critical', help: 'Buttons must have discernible text',
        helpUrl: 'https://example.com/b', nodes: [{ target: ['my-el[title="go >>> next"]'] }, { target: ['body'] }] }] };
    } };`;
    const screen = await render(PreviewFrame, { props: { ...props, axe: () => scriptUrl(source) } });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await expect.poll(() => frame.contentDocument!.head.textContent).toContain('body{outline:2px solid');
  });

  it('doubles the text size of the preview, from its own root font size', async () => {
    const screen = await render(PreviewFrame, {
      props: { ...props, axe: () => scriptUrl('window.axe = { run: async () => ({ violations: [] }) };') }
    });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    const doc = frame.contentDocument!;
    doc.documentElement.style.fontSize = '10px';
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    const zoom = screen.getByRole('button', { name: 'Text 200%' });
    await zoom.click();
    await expect.element(zoom).toHaveAttribute('aria-pressed', 'true');
    expect(doc.defaultView!.getComputedStyle(doc.documentElement).fontSize).toBe('20px');
    await zoom.click();
    expect(doc.defaultView!.getComputedStyle(doc.documentElement).fontSize).toBe('10px');
  });

  it('numbers the elements in Tab order over the preview, and again when they change', async () => {
    const screen = await render(PreviewFrame, {
      props: { ...props, axe: () => scriptUrl('window.axe = { run: async () => ({ violations: [] }) };') }
    });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    const doc = frame.contentDocument!;
    const root = doc.createElement('div');
    root.setAttribute('data-zukan-preview', '');
    root.innerHTML = '<button>a</button><input><a href="#" tabindex="1">b</a><button disabled>c</button>';
    doc.body.append(root);
    const badges = () => [...doc.querySelectorAll('[aria-hidden="true"] > span')].map((b) => b.textContent);
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await screen.getByRole('button', { name: 'Tab order' }).click();
    await expect.poll(badges).toEqual(['1', '2', '3']);
    // the link has tabindex="1", so its badge comes first and sits at its corner
    const link = doc.querySelector('a')!.getBoundingClientRect();
    const badge = doc.querySelector('[aria-hidden="true"] > span')!.getBoundingClientRect();
    expect(Math.round(badge.left + 9)).toBe(Math.round(link.left));
    root.append(doc.createElement('textarea'));
    await expect.poll(badges).toEqual(['1', '2', '3', '4']);
    await screen.getByRole('button', { name: 'Tab order' }).click();
    await expect.poll(badges).toEqual([]);
  });

  it('numbers the elements again on a scroll inside the preview and on a radio pick, which change no DOM', async () => {
    const screen = await render(PreviewFrame, {
      props: { ...props, axe: () => scriptUrl('window.axe = { run: async () => ({ violations: [] }) };') }
    });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    const doc = frame.contentDocument!;
    const root = doc.createElement('div');
    root.setAttribute('data-zukan-preview', '');
    root.innerHTML = `<div style="height: 40px; overflow: auto"><div style="height: 100px"></div><button>a</button>
      <div style="height: 100px"></div></div><input type="radio" name="r" checked><input type="radio" name="r">`;
    doc.body.append(root);
    const badge = (n: number) => doc.querySelectorAll('[aria-hidden="true"] > span')[n]?.getBoundingClientRect();
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await screen.getByRole('button', { name: 'Tab order' }).click();
    await expect.poll(() => badge(1)).toBeTruthy();
    // the preview's height settles first, so only the scroll below can draw the badges again
    await new Promise((r) => setTimeout(r, 500));
    const before = badge(0)!.top;
    root.querySelector('div')!.scrollTop = 60;
    await expect.poll(() => badge(0)!.top).toBeCloseTo(before - 60, 0);
    const [one, two] = root.querySelectorAll('input');
    expect(badge(1)!.left).toBeCloseTo(one.getBoundingClientRect().left - 9, 0);
    two.click();
    await expect.poll(() => badge(1)!.left).toBeCloseTo(two.getBoundingClientRect().left - 9, 0);
  });

  it('says when nothing is found, and when the check fails', async () => {
    const axe = () =>
      scriptUrl(
        'window.axe = { run: async () => { if (window.fail) throw new Error("boom"); return { violations: [] }; } };'
      );
    const screen = await render(PreviewFrame, { props: { ...props, axe } });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await expect.element(screen.getByText('No accessibility issues found')).toBeInTheDocument();
    (frame.contentWindow as Window & { fail?: boolean }).fail = true;
    await screen.getByRole('button', { name: 'Check again' }).click();
    await expect.element(screen.getByText('Could not run the check: boom')).toBeInTheDocument();
  });

  it('says when the script of axe-core does not load', async () => {
    const screen = await render(PreviewFrame, {
      props: { ...props, axe: () => Promise.resolve('/__zukan/missing-axe.js') }
    });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await expect
      .element(screen.getByText(/^Could not run the check: axe-core could not be loaded from .*missing-axe\.js$/))
      .toBeInTheDocument();
  });

  it('reports a preview that failed to load instead of checking its error message', async () => {
    const axe = vi.fn(() => scriptUrl('window.axe = { run: async () => ({ violations: [] }) };'));
    const screen = await render(PreviewFrame, { props: { ...props, axe } });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    frame.contentDocument!.body.innerHTML =
      '<div data-zukan-preview><p data-zukan-error>Failed to load: boom</p></div>';
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await expect.element(screen.getByText('Could not run the check: Failed to load: boom')).toBeInTheDocument();
    expect(axe).not.toHaveBeenCalled();
  });

  it('keeps the expanded preview visible and scrolls a long list of issues', async () => {
    const source = `window.axe = { run: async () => ({ violations: Array.from({ length: 40 }, (_, i) => ({ id: 'r' + i,
      impact: 'minor', help: 'Rule ' + i, helpUrl: 'https://example.com/' + i, nodes: [{ target: ['body'] }] })) }) };`;
    const screen = await render(PreviewFrame, { props: { ...props, axe: () => scriptUrl(source) } });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    await screen.getByRole('button', { name: 'Expand' }).click();
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await expect.poll(() => screen.container.querySelectorAll('.a11y > ul > li').length).toBe(40);
    const stage = screen.container.querySelector('.stage')!;
    const panel = screen.container.querySelector<HTMLElement>('.a11y')!;
    expect(stage.getBoundingClientRect().height).toBeGreaterThan(100);
    expect(panel.scrollHeight).toBeGreaterThan(panel.clientHeight);
    expect(getComputedStyle(panel).overflowY).toBe('auto');
  });

  it('checks again when the preview changes in place, but not for its own outlines and badges', async () => {
    const source = `window.runs = 0; window.axe = { run: async () => (window.runs++, { violations: [{ id: 'x',
      impact: 'minor', help: 'X', helpUrl: 'https://example.com/x', nodes: [{ target: ['button'] }] }] }) };`;
    const screen = await render(PreviewFrame, { props: { ...props, axe: () => scriptUrl(source) } });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    const doc = frame.contentDocument!;
    const root = doc.createElement('div');
    root.setAttribute('data-zukan-preview', '');
    root.innerHTML = '<button>a</button>';
    doc.body.append(root);
    const runs = () => (frame.contentWindow as Window & { runs?: number }).runs;
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await expect.poll(runs).toBe(1);
    await screen.getByRole('button', { name: 'Tab order' }).click();
    await screen.getByRole('radio', { name: 'Deuteranopia' }).click();
    await new Promise((r) => setTimeout(r, 600));
    expect(runs()).toBe(1);
    root.querySelector('button')!.textContent = 'b';
    root.append(doc.createElement('input'));
    await expect.poll(runs).toBe(2);
    // the previous results stay while it runs again, so an edit does not empty the list
    await expect.element(screen.getByRole('button', { name: 'button' })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 600));
    expect(runs()).toBe(2);
    // an edit of the component's <style> reaches the page as a stylesheet in <head>, which Vite updates in place
    const css = doc.createElement('style');
    css.setAttribute('data-vite-dev-id', '/src/Button.svelte?svelte&type=style&lang.css');
    css.textContent = 'button { color: red }';
    doc.head.append(css);
    await expect.poll(runs).toBe(3);
    css.textContent = 'button { color: #eee }';
    await expect.poll(runs).toBe(4);
    // the panel's and the toolbar's own styles in <head> do not count
    await screen.getByRole('button', { name: 'Text 200%' }).click();
    await new Promise((r) => setTimeout(r, 600));
    expect(runs()).toBe(4);
  });

  it('checks again after a theme switch or a width change, keeping the options picked', async () => {
    const source = 'window.runs = 0; window.axe = { run: async () => (window.runs++, { violations: [] }) };';
    const screen = await render(PreviewFrame, { props: { ...props, axe: () => scriptUrl(source) } });
    screen.container.style.width = '1000px';
    await expect.element(screen.getByRole('spinbutton', { name: 'Width in pixels' })).toHaveValue(1000 - 14);
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    const runs = () => (frame.contentWindow as Window & { runs?: number }).runs;
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await expect.poll(runs).toBe(1);
    await screen.getByRole('radio', { name: 'Deuteranopia' }).click();
    await new Promise((r) => setTimeout(r, 600));
    expect(runs()).toBe(1);
    await screen.rerender({ theme: 'dark' });
    await expect.poll(runs).toBe(2);
    await screen.getByRole('button', { name: 'Mobile (375px)', exact: true }).click();
    await expect.poll(runs).toBe(3);
    await new Promise((r) => setTimeout(r, 600));
    expect(runs()).toBe(3);
    await expect.element(screen.getByRole('radio', { name: 'Deuteranopia' })).toHaveAttribute('aria-checked', 'true');
  });

  it('checks a theme switch once the preview has finished its transitions', async () => {
    const source = `window.colors = []; window.axe = { run: async () => (window.colors.push(
      getComputedStyle(document.querySelector('p')).color), { violations: [] }) };`;
    const screen = await render(PreviewFrame, { props: { ...props, axe: () => scriptUrl(source) } });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    frame.contentDocument!.body.innerHTML =
      '<div data-zukan-preview><p style="color: light-dark(#000, #fff); transition: color 1s linear">a</p></div>';
    const colors = () => (frame.contentWindow as Window & { colors?: string[] }).colors;
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await expect.poll(() => colors()?.length).toBe(1);
    await screen.rerender({ theme: 'dark' });
    await expect.poll(() => colors()?.length, { timeout: 3000 }).toBe(2);
    expect(colors()![1]).toBe('rgb(255, 255, 255)');
  });

  it('waits for a check still running when the panel is closed and opened again', async () => {
    // axe-core rejects a run while another one is running in the same page
    const source = `let busy = false; window.axe = { run: async () => {
      if (busy) throw new Error('Axe is already running');
      busy = true;
      await new Promise((r) => setTimeout(r, 300));
      busy = false;
      return { violations: [] };
    } };`;
    const screen = await render(PreviewFrame, { props: { ...props, axe: () => scriptUrl(source) } });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    const button = screen.getByRole('button', { name: 'Check accessibility' });
    await button.click();
    await expect.element(screen.getByText('Checking…')).toBeInTheDocument();
    await button.click();
    await button.click();
    await expect.element(screen.getByText('No accessibility issues found')).toBeInTheDocument();
  });

  it('scrolls to a picked element by its scaled position', async () => {
    const source = `window.axe = { run: async () => ({ violations: [{ id: 'x', impact: 'minor', help: 'X',
      helpUrl: 'https://example.com/x', nodes: [{ target: ['#t'] }] }] }) };`;
    const screen = await render(PreviewFrame, { props: { ...props, axe: () => scriptUrl(source) } });
    screen.container.style.width = '600px';
    await screen.getByRole('button', { name: 'Desktop (1280px)', exact: true }).click();
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    const doc = frame.contentDocument!;
    const root = doc.createElement('div');
    root.setAttribute('data-zukan-preview', '');
    root.innerHTML = '<div style="height: 2000px"></div><button id="t">t</button><div style="height: 4000px"></div>';
    doc.body.append(root);
    await expect.poll(() => frame.getBoundingClientRect().height).toBeGreaterThan(2000);
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    await screen.getByRole('button', { name: '#t' }).click();
    const scale = frame.getBoundingClientRect().width / frame.offsetWidth;
    const top = () => frame.getBoundingClientRect().top + doc.getElementById('t')!.getBoundingClientRect().top * scale;
    await expect.poll(() => top() >= 0 && top() <= innerHeight).toBe(true);
  });

  it('scrolls the expanded stage, not the page, to a picked element', async () => {
    const source = `window.axe = { run: async () => ({ violations: [{ id: 'x', impact: 'minor', help: 'X',
      helpUrl: 'https://example.com/x', nodes: [{ target: ['#t'] }] }] }) };`;
    const screen = await render(PreviewFrame, { props: { ...props, axe: () => scriptUrl(source) } });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    const doc = frame.contentDocument!;
    const root = doc.createElement('div');
    root.setAttribute('data-zukan-preview', '');
    root.innerHTML = '<div style="height: 3000px"></div><button id="t">t</button><div style="height: 3000px"></div>';
    doc.body.append(root);
    await expect.poll(() => frame.getBoundingClientRect().height).toBeGreaterThan(3000);
    await screen.getByRole('button', { name: 'Expand' }).click();
    await screen.getByRole('button', { name: 'Check accessibility' }).click();
    const stage = screen.container.querySelector('.stage')!;
    await screen.getByRole('button', { name: '#t' }).click();
    const scrolled = scrollY;
    const box = stage.getBoundingClientRect();
    const top = () => frame.getBoundingClientRect().top + doc.getElementById('t')!.getBoundingClientRect().top;
    await expect.poll(() => top() >= box.top && top() <= box.bottom).toBe(true);
    expect(stage.scrollTop).toBeGreaterThan(2000);
    expect(scrollY).toBe(scrolled);
  });

  it('has no accessibility button without axe-core', async () => {
    const screen = await render(PreviewFrame, { props });
    await expect.element(screen.getByRole('button', { name: 'Show outlines' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check accessibility' }).query()).toBeNull();
  });

  it('a narrow toolbar wraps instead of clipping its buttons', async () => {
    const screen = await render(PreviewFrame, {
      props: { ...props, axe: () => Promise.resolve(''), shareUrl: () => '' }
    });
    screen.container.style.width = '330px';
    const toolbar = screen.container.querySelector<HTMLElement>('.toolbar')!;
    await expect.poll(() => toolbar.getBoundingClientRect().width).toBeLessThanOrEqual(330);
    expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth);
    const box = toolbar.getBoundingClientRect();
    for (const el of toolbar.querySelectorAll('button, a')) {
      const r = el.getBoundingClientRect();
      expect(r.right).toBeLessThanOrEqual(box.right + 0.5);
    }
    const input = toolbar.querySelector('input')!.getBoundingClientRect();
    const unit = toolbar.querySelector('.unit')!.getBoundingClientRect();
    expect(Math.abs(unit.top - input.top)).toBeLessThan(input.height);
  });

  it('a preset narrower than the stage is centered on a patterned stage; full width is not', async () => {
    const screen = await render(PreviewFrame, { props });
    screen.container.style.width = '1000px';
    const stage = screen.container.querySelector<HTMLElement>('.stage')!;
    const frame = screen.container.querySelector<HTMLElement>('.frame')!;
    await screen.getByRole('button', { name: 'Mobile (375px)', exact: true }).click();
    await expect.poll(() => iframeWidth(screen.container)).toBe(375);
    expect(stage.classList.contains('sized')).toBe(true);
    const s = stage.getBoundingClientRect();
    const f = frame.getBoundingClientRect();
    expect(Math.abs(f.left - s.left - (s.right - f.right))).toBeLessThan(1);
    await screen.getByRole('button', { name: 'Full width', exact: true }).click();
    await expect.poll(() => stage.classList.contains('sized')).toBe(false);
  });

  it('measures the element under the pointer with its margin, border and padding', async () => {
    const screen = await render(PreviewFrame, { props });
    const frame = screen.container.querySelector('iframe')!;
    await expect.poll(() => frame.contentDocument?.readyState).toBe('complete');
    const doc = frame.contentDocument!;
    const target = doc.createElement('div');
    target.className = 'card svelte-1abc2de';
    target.style.cssText = 'width:100px;height:50px;margin:10px;padding:5px;border:2px solid;box-sizing:border-box';
    doc.body.append(target);
    const hover = () => target.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
    hover();
    expect(doc.body.textContent).not.toContain('100 × 50');
    await screen.getByRole('button', { name: 'Measure elements on hover' }).click();
    await expect.poll(() => (hover(), doc.documentElement.textContent)).toContain('div.card  100 × 50');
    const boxes = [...doc.documentElement.querySelectorAll<HTMLElement>('[aria-hidden="true"] > div')];
    expect(boxes.map((b) => [b.style.width, b.style.borderWidth]).slice(0, 3)).toEqual([
      ['120px', '10px'],
      ['100px', '2px'],
      ['96px', '5px']
    ]);
    await screen.getByRole('button', { name: 'Measure elements on hover' }).click();
    await expect.poll(() => doc.documentElement.textContent).not.toContain('100 × 50');
  });

  it('shows the size label of an element at the top of a fitted preview inside the frame', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    const root = doc.createElement('div');
    root.setAttribute('data-zukan-preview', '');
    root.innerHTML = '<div class="card" style="height:100px"></div>';
    doc.body.append(root);
    // the frame ends right below the card: the body's margins and nothing more
    await expect.poll(() => iframe.style.height).toBe('116px');
    await screen.getByRole('button', { name: 'Measure elements on hover' }).click();
    const card = doc.querySelector('.card')!;
    await expect
      .poll(
        () => (card.dispatchEvent(new PointerEvent('pointermove', { bubbles: true })), doc.documentElement.textContent)
      )
      .toContain('div.card');
    const label = [...doc.documentElement.querySelectorAll('[aria-hidden="true"] > div')]
      .at(-1)!
      .getBoundingClientRect();
    expect(label.top).toBeGreaterThanOrEqual(0);
    expect(label.bottom).toBeLessThanOrEqual(doc.documentElement.clientHeight);
  });

  it('labels come from props', async () => {
    const screen = await render(PreviewFrame, {
      props: {
        ...props,
        labels: {
          ...messages.en,
          previewWidth: 'Frame width',
          mobile: 'Phone',
          tablet: 'Pad',
          laptop: 'Notebook',
          desktop: 'Monitor',
          fullWidth: 'Full',
          openInNewTab: 'Pop out',
          outline: 'Boxes',
          expand: 'Bigger',
          collapse: 'Smaller',
          loading: 'Wait',
          copyLink: 'Share',
          copied: 'Done',
          copyFailed: 'Nope',
          background: 'Backdrop',
          backgroundTheme: 'Plain',
          backgroundChecker: 'Checks',
          backgroundGrid: 'Lines',
          widthInPixels: 'Pixels'
        }
      }
    });
    await expect.element(screen.getByRole('separator', { name: 'Frame width' })).toBeInTheDocument();
    await expect.element(screen.getByRole('button', { name: 'Full' })).toBeInTheDocument();
    await expect.element(screen.getByRole('button', { name: 'Phone (375px)' })).toBeInTheDocument();
    await expect.element(screen.getByRole('link', { name: 'Pop out' })).toBeInTheDocument();
  });
});

describe('PreviewFrame toolbar', () => {
  it('applies the theme to the preview page and follows it', async () => {
    const screen = await render(PreviewFrame, { props: { ...props, theme: 'dark' } });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    await expect.poll(() => iframe.contentDocument!.documentElement.style.colorScheme).toBe('dark');
    expect(iframe.style.colorScheme).toBe('dark');
    expect(iframe.contentDocument!.documentElement.style.backgroundColor).toBe('rgb(13, 17, 23)');
    await screen.rerender({ theme: 'light' });
    await expect.poll(() => iframe.contentDocument!.documentElement.style.colorScheme).toBe('light');
    expect(iframe.style.colorScheme).toBe('light');
    await expect.poll(() => iframe.contentDocument!.documentElement.style.backgroundColor).toBe('rgb(255, 255, 255)');
  });

  it('fills the preview page with its own body color, so a page taller than its content is one color', async () => {
    const screen = await render(PreviewFrame, { props: { ...props, theme: 'dark' } });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    doc.body.style.background = 'rgb(21, 19, 29)';
    const target = doc.createElement('div');
    target.setAttribute('data-zukan-preview', '');
    doc.body.append(target);
    await expect.poll(() => doc.documentElement.style.backgroundColor).toBe('rgb(21, 19, 29)');
  });

  it("keeps the page's own html background", async () => {
    const screen = await render(PreviewFrame, { props: { ...props, theme: 'dark' } });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.documentElement.style.backgroundColor).toBe('rgb(13, 17, 23)');
    const doc = iframe.contentDocument!;
    const style = doc.createElement('style');
    style.textContent = 'html{background:#222}';
    doc.head.append(style);
    const target = doc.createElement('div');
    target.setAttribute('data-zukan-preview', '');
    doc.body.append(target);
    await expect.poll(() => doc.documentElement.style.backgroundColor).toBe('');
    expect(doc.defaultView!.getComputedStyle(doc.documentElement).backgroundColor).toBe('rgb(34, 34, 34)');
  });

  it('has no theme buttons of its own', async () => {
    const screen = await render(PreviewFrame, { props });
    await expect.element(screen.getByRole('button', { name: 'Dark', exact: true })).not.toBeInTheDocument();
  });

  it('links to the preview in a new tab', async () => {
    const screen = await render(PreviewFrame, {
      props: { ...props, src: './#/preview/ui/Card?section=One', tabHref: './#/preview/ui/Card?section=One' }
    });
    const link = screen.getByRole('link', { name: 'Open in new tab' });
    await expect.element(link).toHaveAttribute('href', './#/preview/ui/Card?section=One');
    await expect.element(link).toHaveAttribute('target', '_blank');
  });

  it('loads the iframe lazily', async () => {
    const screen = await render(PreviewFrame, { props });
    expect(screen.container.querySelector('iframe')!.getAttribute('loading')).toBe('lazy');
  });
});

describe('PreviewFrame storage', () => {
  it('remembers the width per preview in sessionStorage', async () => {
    const screen = await render(PreviewFrame, { props });
    await screen.getByRole('button', { name: 'Mobile (375px)', exact: true }).click();
    await expect.poll(() => sessionStorage.getItem('svelte-zukan:width:about:blank')).toBe('375');
    await screen.getByRole('button', { name: 'Full width', exact: true }).click();
    await expect.poll(() => sessionStorage.getItem('svelte-zukan:width:about:blank')).toBeNull();
  });

  it('starts from a stored width', async () => {
    sessionStorage.setItem('svelte-zukan:width:about:blank', '768');
    const screen = await render(PreviewFrame, { props });
    screen.container.style.width = '1000px';
    await expect.poll(() => iframeWidth(screen.container)).toBe(768);
  });
});

describe('PreviewFrame tools', () => {
  const addPreview = (iframe: HTMLIFrameElement, height = '120px') => {
    const doc = iframe.contentDocument!;
    const target = doc.createElement('div');
    target.setAttribute('data-zukan-preview', '');
    target.style.height = height;
    doc.body.append(target);
    return doc;
  };

  it('outlines the elements of the preview page', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = addPreview(iframe);
    const toggle = screen.getByRole('button', { name: 'Show outlines' });
    await toggle.click();
    await expect.element(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => doc.head.querySelector('style')?.textContent ?? '').toContain('outline');
    await toggle.click();
    await expect.poll(() => doc.head.querySelector('style')).toBeNull();
  });

  it('expands over the page and leaves with Escape', async () => {
    const screen = await render(PreviewFrame, { props });
    const preview = screen.container.querySelector('.preview')!;
    await screen.getByRole('button', { name: 'Expand' }).click();
    expect(preview.classList.contains('expanded')).toBe(true);
    // the name says the state already; aria-pressed as well would be read as "Exit expanded view, pressed"
    await expect
      .element(screen.getByRole('button', { name: 'Exit expanded view (Esc)' }))
      .not.toHaveAttribute('aria-pressed');
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => preview.classList.contains('expanded')).toBe(false);
    await expect.element(screen.getByRole('button', { name: 'Expand' })).toHaveFocus();
  });

  it('expanding leaves the focus inside the preview where it is, and leaving leaves it where it went', async () => {
    const screen = await render(PreviewFrame, { props });
    const input = screen.getByRole('spinbutton', { name: 'Width in pixels' });
    input.element().focus();
    // a click that takes no focus, as F on the catalog page
    (screen.getByRole('button', { name: 'Expand' }).element() as HTMLElement).click();
    await expect.element(screen.getByRole('button', { name: 'Exit expanded view (Esc)' })).toBeInTheDocument();
    await expect.element(input).toHaveFocus();
    const mobile = screen.getByRole('button', { name: 'Mobile (375px)', exact: true });
    mobile.element().focus();
    (screen.getByRole('button', { name: 'Exit expanded view (Esc)' }).element() as HTMLElement).click();
    await expect.element(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
    await expect.element(mobile).toHaveFocus();
  });

  // as in Firefox before 125, where `matches` throws on the unknown `:popover-open`
  it('leaves the expanded view with Escape in a browser without popovers', async () => {
    const showPopover = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'showPopover')!;
    const matches = Element.prototype.matches;
    delete (HTMLElement.prototype as Partial<HTMLElement>).showPopover;
    Element.prototype.matches = function (this: Element, selector: string) {
      if (selector.includes(':popover-open'))
        throw new DOMException(`'${selector}' is not a valid selector`, 'SyntaxError');
      return matches.call(this, selector);
    } as Element['matches'];
    try {
      const screen = await render(PreviewFrame, { props });
      const preview = screen.container.querySelector('.preview')!;
      await screen.getByRole('button', { name: 'Expand' }).click();
      await userEvent.keyboard('{Escape}');
      await expect.poll(() => preview.classList.contains('expanded')).toBe(false);
    } finally {
      Object.defineProperty(HTMLElement.prototype, 'showPopover', showPopover);
      Element.prototype.matches = matches;
    }
  });

  it('Escape in the width field cancels the edit and stays in the expanded view', async () => {
    const screen = await render(PreviewFrame, { props });
    const preview = screen.container.querySelector('.preview')!;
    await screen.getByRole('button', { name: 'Expand' }).click();
    const input = screen.getByRole('spinbutton', { name: 'Width in pixels' });
    const shown = (input.element() as HTMLInputElement).value;
    await userEvent.fill(input, '300');
    await userEvent.keyboard('{Escape}');
    await expect.element(input).toHaveValue(Number(shown));
    expect(preview.classList.contains('expanded')).toBe(true);
  });

  it('Escape on a checkbox in the expanded view still leaves it', async () => {
    const screen = await render(PreviewFrame, { props });
    const preview = screen.container.querySelector('.preview')!;
    await screen.getByRole('button', { name: 'Expand' }).click();
    const box = document.createElement('input');
    box.type = 'checkbox';
    preview.append(box);
    box.focus();
    expect(document.activeElement).toBe(box);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => preview.classList.contains('expanded')).toBe(false);
  });

  it('keeps Tab inside the expanded preview, but not out of a dialog opened over it', async () => {
    const outside = document.createElement('button');
    const dialog = document.createElement('dialog');
    document.body.prepend(outside, dialog);
    try {
      const screen = await render(PreviewFrame, { props });
      const preview = screen.container.querySelector('.preview')!;
      await screen.getByRole('button', { name: 'Expand' }).click();
      for (let i = 0; i < 20; i++) {
        await userEvent.keyboard('{Tab}');
        expect(document.activeElement === document.body || preview.contains(document.activeElement)).toBe(true);
      }
      expect(outside.inert).toBe(true);
      expect(dialog.inert).toBe(false);
      await userEvent.keyboard('{Escape}');
      await expect.poll(() => outside.inert).toBe(false);
    } finally {
      outside.remove();
      dialog.remove();
    }
  });

  it("passes the catalog's shortcuts on from inside the preview, but not while typing there", async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    doc.body.innerHTML = '<button>in</button><input><div contenteditable>e</div>';
    doc.addEventListener('keydown', (e) => e.key === 'x' && e.preventDefault());
    const keys: string[] = [];
    const listener = (e: KeyboardEvent) =>
      keys.push(`${e.key}${e.shiftKey ? '+shift' : ''}:${(e.target as Element).tagName}`);
    addEventListener('keydown', listener);
    try {
      const preview = screen.container.querySelector('.preview')!;
      await screen.getByRole('button', { name: 'Expand' }).click();
      doc.querySelector('button')!.focus();
      await userEvent.keyboard('{Shift>}J{/Shift}x');
      doc.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true, isComposing: true }));
      await userEvent.keyboard('{Escape}');
      await expect.poll(() => preview.classList.contains('expanded')).toBe(false);
      doc.querySelector('input')!.focus();
      await userEvent.keyboard('k');
      doc.querySelector<HTMLElement>('[contenteditable]')!.focus();
      await userEvent.keyboard('k');
      expect(keys.filter((k) => k !== 'Shift:IFRAME' && k !== 'Shift+shift:IFRAME')).toEqual([
        'J+shift:IFRAME',
        'Escape:IFRAME'
      ]);
    } finally {
      removeEventListener('keydown', listener);
    }
  });

  it('passes Escape on from a checkbox inside the preview, but no other shortcut, and not from a text field', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    doc.body.innerHTML = '<input type="checkbox"><input type="text">';
    const keys: string[] = [];
    const listener = (e: KeyboardEvent) => keys.push(`${e.key}:${(e.target as Element).tagName}`);
    addEventListener('keydown', listener);
    try {
      const preview = screen.container.querySelector('.preview')!;
      await screen.getByRole('button', { name: 'Expand' }).click();
      doc.querySelector<HTMLElement>('[type=text]')!.focus();
      await userEvent.keyboard('{Escape}');
      doc.querySelector<HTMLElement>('[type=checkbox]')!.focus();
      await userEvent.keyboard('j');
      expect(preview.classList.contains('expanded')).toBe(true);
      await userEvent.keyboard('{Escape}');
      await expect.poll(() => preview.classList.contains('expanded')).toBe(false);
      expect(keys).toEqual(['Escape:IFRAME']);
    } finally {
      removeEventListener('keydown', listener);
    }
  });

  it('leaves Escape to a dialog open inside the preview, so closing it does not leave the expanded view', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    doc.body.innerHTML = '<dialog><button>ok</button></dialog>';
    const preview = screen.container.querySelector('.preview')!;
    await screen.getByRole('button', { name: 'Expand' }).click();
    doc.querySelector('dialog')!.showModal();
    doc.querySelector('button')!.focus();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => doc.querySelector('dialog')!.open).toBe(false);
    expect(preview.classList.contains('expanded')).toBe(true);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => preview.classList.contains('expanded')).toBe(false);
  });

  describe('Escape past what it does not close inside the preview', () => {
    const expanded = async (html: string) => {
      const screen = await render(PreviewFrame, { props });
      const iframe = screen.container.querySelector('iframe')!;
      await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
      const doc = iframe.contentDocument!;
      doc.body.innerHTML = html;
      const preview = screen.container.querySelector('.preview')!;
      await screen.getByRole('button', { name: 'Expand' }).click();
      return { doc, isExpanded: () => preview.classList.contains('expanded') };
    };

    it('leaves the expanded view with a non-modal dialog open', async () => {
      const { doc, isExpanded } = await expanded('<button>out</button><dialog><button>in</button></dialog>');
      doc.querySelector('dialog')!.show();
      doc.querySelector('button')!.focus();
      await userEvent.keyboard('{Escape}');
      await expect.poll(isExpanded).toBe(false);
      expect(doc.querySelector('dialog')!.open).toBe(true);
    });

    it('leaves the expanded view with the focus inside a non-modal dialog', async () => {
      const { doc, isExpanded } = await expanded('<dialog><button>in</button></dialog>');
      doc.querySelector('dialog')!.show();
      doc.querySelector('button')!.focus();
      await userEvent.keyboard('{Escape}');
      await expect.poll(isExpanded).toBe(false);
    });

    it.each(['manual', 'nonsense'])('leaves the expanded view with a popover="%s" open', async (value) => {
      const { doc, isExpanded } = await expanded(`<button>out</button><div popover="${value}">tip</div>`);
      doc.querySelector<HTMLElement>('[popover]')!.showPopover();
      doc.querySelector('button')!.focus();
      await userEvent.keyboard('{Escape}');
      await expect.poll(isExpanded).toBe(false);
      expect(doc.querySelector('[popover]')!.matches(':popover-open')).toBe(true);
    });

    it.each(['popover', 'popover="auto"', 'popover="AUTO"', 'popover="hint"'])(
      'leaves Escape to an open element with %s, so closing it does not leave the expanded view',
      async (attribute) => {
        const { doc, isExpanded } = await expanded(`<button>out</button><div ${attribute}>tip</div>`);
        doc.querySelector<HTMLElement>('[popover]')!.showPopover();
        doc.querySelector('button')!.focus();
        await userEvent.keyboard('{Escape}');
        await expect.poll(() => doc.querySelector('[popover]')!.matches(':popover-open')).toBe(false);
        expect(isExpanded()).toBe(true);
      }
    );
  });

  it('passes ⌘K and Ctrl K on from a text field inside the preview, but no other key', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    doc.body.innerHTML = '<input>';
    const keys: string[] = [];
    const listener = (e: KeyboardEvent) => {
      if (e.key.length === 1) keys.push(`${e.metaKey ? 'meta+' : ''}${e.ctrlKey ? 'ctrl+' : ''}${e.key}`);
    };
    addEventListener('keydown', listener);
    try {
      doc.querySelector('input')!.focus();
      await userEvent.keyboard('k{Control>}k{/Control}{Meta>}k{/Meta}');
      expect(keys).toEqual(['ctrl+k', 'meta+k']);
    } finally {
      removeEventListener('keydown', listener);
    }
  });

  it('passes no letter shortcut on from a dialog inside the preview, but ⌘K and Ctrl K', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    doc.body.innerHTML = '<dialog><button>ok</button></dialog>';
    const keys: string[] = [];
    const listener = (e: KeyboardEvent) => {
      if (e.key.length === 1) keys.push(`${e.metaKey ? 'Meta+' : e.ctrlKey ? 'Control+' : ''}${e.key}`);
    };
    addEventListener('keydown', listener);
    try {
      doc.querySelector('dialog')!.showModal();
      doc.querySelector('button')!.focus();
      await userEvent.keyboard('jt?');
      await userEvent.keyboard('{Control>}k{/Control}{Meta>}k{/Meta}');
      expect(keys).toEqual(['Control+k', 'Meta+k']);
    } finally {
      removeEventListener('keydown', listener);
    }
  });

  it('passes no letter shortcut on from a shadow root inside a dialog in the preview, but Ctrl K', async () => {
    const screen = await render(PreviewFrame, { props });
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    const doc = iframe.contentDocument!;
    const view = iframe.contentWindow as Window & typeof globalThis;
    view.customElements.define(
      'zukan-field',
      class extends view.HTMLElement {
        connectedCallback() {
          this.attachShadow({ mode: 'open' }).innerHTML = '<button>ok</button>';
        }
      }
    );
    doc.body.innerHTML = '<dialog><zukan-field></zukan-field></dialog>';
    const keys: string[] = [];
    const listener = (e: KeyboardEvent) => {
      if (e.key.length === 1) keys.push(`${e.ctrlKey ? 'Control+' : ''}${e.key}`);
    };
    addEventListener('keydown', listener);
    try {
      doc.querySelector('dialog')!.showModal();
      doc.querySelector('zukan-field')!.shadowRoot!.querySelector('button')!.focus();
      await userEvent.keyboard('j');
      await userEvent.keyboard('{Control>}k{/Control}');
      expect(keys).toEqual(['Control+k']);
    } finally {
      removeEventListener('keydown', listener);
    }
  });

  it('shows a tooltip with the name of a toolbar control on hover, without a native title', async () => {
    const screen = await render(PreviewFrame, { props: { ...props, shareUrl: () => '' } });
    const tip = screen.container.querySelector<HTMLElement>('.tip')!;
    expect(screen.container.querySelectorAll('.toolbar [title]')).toHaveLength(0);
    expect(tip.getAttribute('aria-hidden')).toBe('true');
    await screen.getByRole('button', { name: 'Measure elements on hover' }).hover();
    await expect.poll(() => tip.matches(':popover-open') && tip.textContent).toBe('Measure elements on hover');
    await screen.getByRole('spinbutton', { name: 'Width in pixels' }).hover();
    await expect.poll(() => tip.matches(':popover-open')).toBe(false);
    // it follows a state change, as the title did
    await screen.getByRole('button', { name: 'Background: Theme' }).hover();
    await expect.poll(() => tip.matches(':popover-open') && tip.textContent).toBe('Background: Theme');
    await screen.getByRole('button', { name: 'Background: Theme' }).click();
    await expect.poll(() => tip.textContent).toBe('Background: Checkerboard');
    // the clicked Background button losing focus does not hide the next button's tip
    await screen.getByRole('button', { name: 'Show outlines' }).hover();
    await screen.getByRole('button', { name: 'Show outlines' }).click();
    await expect.poll(() => tip.matches(':popover-open') && tip.textContent).toBe('Show outlines');
  });

  it.each(['<input>', '<textarea></textarea>', '<div contenteditable>e</div>'])(
    'passes only ⌘K and Ctrl K on from %s in the preview, as a field on the catalog page gives no other modified key',
    async (html) => {
      const screen = await render(PreviewFrame, { props });
      const iframe = screen.container.querySelector('iframe')!;
      await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
      const doc = iframe.contentDocument!;
      doc.body.innerHTML = html;
      const keys: string[] = [];
      const listener = (e: KeyboardEvent) =>
        keys.push(`${e.metaKey ? 'meta+' : ''}${e.ctrlKey ? 'ctrl+' : ''}${e.key}`);
      addEventListener('keydown', listener);
      try {
        doc.body.querySelector<HTMLElement>('*')!.focus();
        await userEvent.keyboard('{Meta>}a{/Meta}{Control>}c{/Control}{Control>}k{/Control}{Meta>}k{/Meta}');
        expect(keys).toEqual(['ctrl+k', 'meta+k']);
      } finally {
        removeEventListener('keydown', listener);
      }
    }
  );

  it('keeps the tooltip while the pointer moves onto it, with no gap to cross, until it leaves', async () => {
    const screen = await render(PreviewFrame, { props });
    const tip = screen.container.querySelector<HTMLElement>('.tip')!;
    const button = screen.getByRole('button', { name: 'Measure elements on hover' });
    await button.hover();
    await expect.poll(() => tip.matches(':popover-open')).toBe(true);
    const r = button.element().getBoundingClientRect();
    const box = tip.getBoundingClientRect();
    expect(box.top <= r.bottom && box.bottom >= r.top).toBe(true);
    await userEvent.hover(tip, { timeout: 2000 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(tip.matches(':popover-open')).toBe(true);
    await screen.getByRole('spinbutton', { name: 'Width in pixels' }).hover();
    await expect.poll(() => tip.matches(':popover-open')).toBe(false);
  });

  it('shows the tooltip on keyboard focus and keeps it inside the viewport', async () => {
    const screen = await render(PreviewFrame, { props: { ...props, shareUrl: () => '' } });
    const tip = screen.container.querySelector<HTMLElement>('.tip')!;
    // the pointer is left where the previous test put it; keep it off the buttons
    await screen.getByRole('spinbutton', { name: 'Width in pixels' }).hover();
    screen.getByRole('button', { name: 'Mobile (375px)', exact: true }).element().focus();
    await userEvent.tab();
    await expect.poll(() => tip.matches(':popover-open') && tip.textContent).toBe('Tablet (768px)');
    await userEvent.tab({ shift: true });
    await expect.poll(() => tip.textContent).toBe('Mobile (375px)');
    expect(tip.getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
    const link = screen.getByRole('link', { name: 'Open in new tab' });
    link.element().focus();
    // a programmatic focus after keyboard use is still :focus-visible
    await expect.poll(() => tip.textContent).toBe('Open in new tab');
    expect(tip.getBoundingClientRect().right).toBeLessThanOrEqual(document.documentElement.clientWidth);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => tip.matches(':popover-open')).toBe(false);
  });

  describe('a tooltip', () => {
    const open = (tip: HTMLElement) => tip.matches(':popover-open');
    const over = (el: Element, pointerType = 'mouse') =>
      el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType }));
    /** renders with the pointer, which the previous test left where it was, off the controls */
    async function mount() {
      const screen = await render(PreviewFrame, { props });
      await screen.getByRole('spinbutton', { name: 'Width in pixels' }).hover();
      return { screen, tip: screen.container.querySelector<HTMLElement>('.tip')! };
    }

    it('is centred below its control, inside the window at the left edge, and above it near the bottom', async () => {
      await page.viewport(1280, 800);
      try {
        await placed();
      } finally {
        await page.viewport(414, 896);
      }
    });

    async function placed() {
      const { screen, tip } = await mount();
      const at = async (name: string) => {
        const el = screen.getByRole('button', { name, exact: true }).element();
        over(el);
        await expect.poll(() => open(tip) && tip.textContent).toBe(name);
        return { r: el.getBoundingClientRect(), t: tip.getBoundingClientRect() };
      };
      const { clientWidth } = document.documentElement;
      screen.container.style.width = `${clientWidth}px`;
      const middle = await at('Show outlines');
      expect(middle.t.left + middle.t.width / 2).toBeCloseTo(middle.r.left + middle.r.width / 2, 0);
      expect(middle.t.top).toBeCloseTo(middle.r.bottom, 0);
      // the first control is at the left edge, with 6px kept clear
      const first = await at('Mobile (375px)');
      expect(first.r.left + first.r.width / 2 - first.t.width / 2).toBeLessThan(6);
      expect(first.t.left).toBe(6);
      screen.container.style.paddingTop = `${innerHeight - 40}px`;
      try {
        // the pointer goes with the toolbar, off its controls
        await screen.getByRole('spinbutton', { name: 'Width in pixels' }).hover();
        const low = await at('Show outlines');
        expect(low.t.bottom).toBeCloseTo(low.r.top, 0);
      } finally {
        screen.container.style.paddingTop = '';
      }
    }

    it('is not shown for a touch', async () => {
      const { screen, tip } = await mount();
      over(screen.getByRole('button', { name: 'Show outlines' }).element(), 'touch');
      await new Promise((r) => setTimeout(r, 300));
      expect(open(tip)).toBe(false);
    });

    it('that the pointer leaves before it shows never shows', async () => {
      const { screen, tip } = await mount();
      const button = screen.getByRole('button', { name: 'Show outlines' }).element();
      over(button);
      button.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body }));
      await new Promise((r) => setTimeout(r, 300));
      expect(open(tip)).toBe(false);
    });

    it('goes when the focus leaves its control', async () => {
      const { screen, tip } = await mount();
      screen.getByRole('button', { name: 'Mobile (375px)', exact: true }).element().focus();
      await userEvent.tab();
      await expect.poll(() => open(tip) && tip.textContent).toBe('Tablet (768px)');
      (document.activeElement as HTMLElement).blur();
      await expect.poll(() => open(tip)).toBe(false);
    });
  });

  it('wraps a tooltip wider than a narrow screen inside it', async () => {
    await page.viewport(360, 800);
    try {
      const screen = await render(PreviewFrame, { props });
      const tip = screen.container.querySelector<HTMLElement>('.tip')!;
      await screen.getByRole('button', { name: 'Desktop (1280px)', exact: true }).click();
      const zoom = screen.container.querySelector<HTMLElement>('.zoom')!;
      await userEvent.hover(zoom);
      await expect.poll(() => tip.matches(':popover-open') && tip.textContent).toBe(messages.en.scaledToFit);
      const { left, right, top } = tip.getBoundingClientRect();
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(document.documentElement.clientWidth);
      // below the control, or above it near the bottom of the screen: never over it
      const r = zoom.getBoundingClientRect();
      expect(top >= r.bottom || tip.getBoundingClientRect().bottom <= r.top).toBe(true);
    } finally {
      await page.viewport(414, 896);
    }
  });

  it('shows a skeleton until the preview is measured', async () => {
    const screen = await render(PreviewFrame, { props });
    await expect.element(screen.getByRole('status', { name: 'Loading the preview' })).toBeInTheDocument();
    const iframe = screen.container.querySelector('iframe')!;
    await expect.poll(() => iframe.contentDocument?.readyState).toBe('complete');
    addPreview(iframe);
    await expect.element(screen.getByRole('status', { name: 'Loading the preview' })).not.toBeInTheDocument();
    expect(screen.container.querySelector('.frame')!.getAttribute('aria-busy')).toBe('false');
  });
});
