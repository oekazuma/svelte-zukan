import axeSource from 'axe-core/axe.min.js?raw';
import { afterEach, expect, it } from 'vitest';
import { findTarget, messageOf, runAxe } from './run-axe.js';

const frames: HTMLIFrameElement[] = [];

afterEach(() => {
  for (const frame of frames.splice(0)) frame.remove();
});

/** a page of its own, as a preview is, for axe-core to load into */
async function preview(html: string) {
  const frame = document.createElement('iframe');
  frame.srcdoc = `<!doctype html><html lang="en"><head><title>t</title></head><body><div data-zukan-preview>${html}</div></body></html>`;
  frames.push(frame);
  const loaded = new Promise((r) => frame.addEventListener('load', r, { once: true }));
  document.body.append(frame);
  await loaded;
  return frame.contentDocument!;
}

const src = () => Promise.resolve(URL.createObjectURL(new Blob([axeSource], { type: 'text/javascript' })));

it('lists every element that breaks a rule or needs a review, and asks for no landmark around a component', async () => {
  const doc = await preview(
    '<img id="a" src="data:,"><img id="b" src="data:,">' +
      '<p id="c" style="background:linear-gradient(red, blue);color:#fff">c</p>' +
      '<p id="d" style="background:linear-gradient(red, blue);color:#fff">d</p>'
  );
  const { violations, review } = await runAxe(doc, src);
  expect(violations.map((v) => v.id)).toEqual(['image-alt']);
  expect(violations[0].targets).toEqual(['#a', '#b']);
  expect(review.find((v) => v.id === 'color-contrast')?.targets).toEqual(['#c', '#d']);
});

it('finds no element for a target that is gone', async () => {
  const doc = await preview('<p id="a">a</p>');
  expect(findTarget(doc, '#a')?.el.id).toBe('a');
  expect(findTarget(doc, '#gone')).toBeNull();
  expect(findTarget(doc, '#gone >>> p')).toBeNull();
});

it('gives the message of an error from another page, and anything else as it reads', () => {
  expect(messageOf({ message: 'from the preview' })).toBe('from the preview');
  expect(messageOf('boom')).toBe('boom');
  expect(messageOf(null)).toBe('null');
});
