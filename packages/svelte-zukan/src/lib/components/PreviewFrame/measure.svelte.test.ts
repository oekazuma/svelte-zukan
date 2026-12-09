import { afterEach, expect, it } from 'vitest';
import { startMeasure } from './measure.js';

const frame = document.createElement('iframe');

afterEach(() => frame.remove());

/** hovers an element styled with `css` in a frame of 300 × `height`; 216 is a preview fitted to a 200px tall element */
function hover(css: string, className = '', height = 216) {
  frame.style.cssText = `width:300px;height:${height}px;border:0`;
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const target = doc.createElement('div');
  target.style.cssText = css;
  target.className = className;
  doc.body.append(target);
  const stop = startMeasure(doc);
  const move = (el: Element) => el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
  move(target);
  const layer = doc.documentElement.querySelector('[aria-hidden="true"]')!;
  const [margin, border, padding, label] = [...layer.children].map((el) => el.getBoundingClientRect());
  return {
    label,
    boxes: { margin, border, padding },
    target: target.getBoundingClientRect(),
    text: layer.lastElementChild!.textContent,
    view: doc.documentElement,
    shown: () => layer.isConnected,
    move: () => move(target),
    stop
  };
}

it("labels the element with its tag, its own classes and its size, leaving out Svelte's scoping class", () => {
  const { text } = hover(
    'position:absolute;top:60px;width:100.5px;height:50px',
    'card svelte-1abc2de svelte-ui-card x-svelte-y'
  );
  expect(text).toBe('div.card.svelte-ui-card.x-svelte-y  100.5 × 50');
});

it('draws the margin, border and padding boxes around the element', () => {
  const { boxes, target: r } = hover(
    'position:absolute;top:60px;left:20px;width:100px;height:50px;margin:10px 6px 4px 2px;' +
      'border:solid black;border-width:5px 3px 1px 7px;padding:8px 4px 2px 6px'
  );
  const rect = ({ left, top, width, height }: DOMRect) => ({ left, top, width, height });
  expect(rect(boxes.margin)).toEqual({ left: r.left - 2, top: r.top - 10, width: r.width + 8, height: r.height + 14 });
  expect(rect(boxes.border)).toEqual(rect(r));
  expect(rect(boxes.padding)).toEqual({ left: r.left + 7, top: r.top + 5, width: r.width - 10, height: r.height - 6 });
});

it('hides over the root element and once the pointer leaves, and for good once stopped', () => {
  const { shown, move, view, stop } = hover('height:50px');
  expect(shown()).toBe(true);
  view.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
  expect(shown()).toBe(false);
  move();
  view.dispatchEvent(new PointerEvent('pointerleave'));
  expect(shown()).toBe(false);
  move();
  expect(shown()).toBe(true);
  stop();
  expect(shown()).toBe(false);
  move();
  expect(shown()).toBe(false);
});

it('puts the size label above the element when there is room for it', () => {
  const { label } = hover('position:absolute;top:60px;width:100px;height:100px');
  expect(label.bottom).toBeLessThanOrEqual(60);
  expect(label.top).toBeGreaterThanOrEqual(0);
});

it('keeps the size label inside the frame when the element leaves no room above or below it', () => {
  const { label, view } = hover('height:200px');
  expect(label.top).toBeGreaterThanOrEqual(0);
  expect(label.bottom).toBeLessThanOrEqual(view.clientHeight);
});

it('keeps the size label inside the frame at its right edge', () => {
  const { label, view } = hover('position:absolute;top:60px;right:0;width:40px;height:20px');
  expect(label.left).toBeGreaterThanOrEqual(0);
  expect(label.right).toBeLessThanOrEqual(view.clientWidth);
});

it('wraps a size label wider than the frame inside it, above the element', () => {
  const { label, view } = hover(
    'position:absolute;top:100px;left:20px;width:100px;height:20px',
    'flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm font-medium'
  );
  expect(label.left).toBeGreaterThanOrEqual(0);
  expect(label.right).toBeLessThanOrEqual(view.clientWidth);
  expect(label.top).toBeGreaterThanOrEqual(0);
  expect(label.bottom).toBeLessThanOrEqual(100);
});

it('keeps a label that wraps past the height of a short frame inside it, leaving out classes from the end', () => {
  const classes = Array.from({ length: 30 }, (_, i) => `class-${i}`).join(' ');
  const { label, view } = hover('position:absolute;top:10px;left:20px;width:100px;height:20px', classes, 80);
  expect(label.top).toBeGreaterThanOrEqual(0);
  expect(label.bottom).toBeLessThanOrEqual(view.clientHeight);
  const text = view.querySelector('[aria-hidden="true"]')!.lastElementChild!.textContent;
  expect(text).toMatch(/^div\.class-0\..+… {2}100 × 20$/);
  expect(text).not.toContain('class-29');
});
