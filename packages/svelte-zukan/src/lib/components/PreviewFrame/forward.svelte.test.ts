import { afterEach, expect, it } from 'vitest';
import { forwardEvents, typesText } from './forward.js';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** a frame whose keys and pointer actions go to its element, which records the keys it gets */
function setup(html: string) {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const doc = frame.contentDocument!;
  doc.body.innerHTML = html;
  const stop = forwardEvents(frame.contentWindow!, frame);
  cleanups.push(() => (stop(), frame.remove()));
  const keys: string[] = [];
  frame.addEventListener('keydown', (e) => keys.push(e.key));
  const press = (target: Element, key: string, init: KeyboardEventInit = {}) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  return { frame, doc, keys, press, stop };
}

it('takes text fields, selects and editable elements for fields where Escape cancels the edit', () => {
  const root = document.createElement('div');
  document.body.append(root);
  cleanups.push(() => root.remove());
  const element = (html: string) => {
    root.innerHTML = html;
    return root.firstElementChild as HTMLElement;
  };
  for (const html of ['<input>', '<input type="search">', '<textarea></textarea>', '<select></select>'])
    expect(typesText(element(html)), html).toBe(true);
  expect(typesText(element('<div contenteditable></div>'))).toBe(true);
  for (const type of ['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image'])
    expect(typesText(element(`<input type="${type}">`)), type).toBe(false);
  expect(typesText(element('<button></button>'))).toBe(false);
});

it('passes on no letter typed in a select or in a non-modal dialog', () => {
  const { doc, keys, press } = setup('<select><option>a</option></select><dialog><button>b</button></dialog>');
  press(doc.querySelector('select')!, 'j');
  const dialog = doc.querySelector('dialog')!;
  dialog.show();
  press(dialog.querySelector('button')!, 'j');
  press(doc.body, 'k');
  expect(keys).toEqual(['k']);
});

it("prevents the frame's own default for a key the catalog took, and only for that one", () => {
  const { frame, doc, press } = setup('');
  frame.addEventListener('keydown', (e) => {
    if (e.key === 'k') e.preventDefault();
  });
  expect(press(doc.body, 'k', { metaKey: true })).toBe(false);
  expect(press(doc.body, 'j')).toBe(true);
});

it('passes on nothing once stopped', () => {
  const { frame, doc, keys, press, stop } = setup('');
  const pointers: string[] = [];
  frame.addEventListener('pointerdown', (e) => pointers.push(e.type));
  stop();
  press(doc.body, 'k');
  doc.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect([...keys, ...pointers]).toEqual([]);
});

it('passes on every pointer action, even one the page stops', () => {
  const { frame, doc } = setup('<button>b</button>');
  const types = ['pointerdown', 'wheel', 'touchmove'];
  const got: string[] = [];
  for (const type of types) frame.addEventListener(type, (e) => got.push(e.type));
  const button = doc.querySelector('button')!;
  for (const type of types) {
    button.addEventListener(type, (e) => e.stopPropagation());
    button.dispatchEvent(new Event(type, { bubbles: true }));
  }
  expect(got).toEqual(types);
});
