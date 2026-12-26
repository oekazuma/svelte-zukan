import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { normalizePath } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { extractProps } from './props.js';

const ts = (script: string, rest = '') => `<script lang="ts">\n${script}\n</script>\n${rest}`;

const descriptionOf = (comment: string) =>
  extractProps(ts(`  let { a }: {\n    /**${comment}*/\n    a: string;\n  } = $props();`), 'A.svelte')!.props[0]
    .description;

describe('extractProps', () => {
  it('reads a type literal: types, defaults, required, bindable and JSDoc', () => {
    const found = extractProps(
      ts(`  let {
    label,
    /** ignored: the type's comment wins */
    size = 'md',
    value = $bindable(0),
    open = $bindable(),
    items = makeItems(3),
    'data-id': id = 'a',
    ...rest
  }: {
    /** the visible text */
    label: string;
    /** one of the \`sizes\`
     * @default 'md'
     */
    size?: 'sm' | 'md' | 'lg';
    value?: number;
    open?: boolean;
    items?: string[];
    'data-id'?: string;
    onclick?(event: MouseEvent): void;
  } = $props();`),
      'A.svelte'
    );
    expect(found).toEqual({
      typeName: null,
      files: [],
      props: [
        {
          name: 'label',
          type: 'string',
          default: null,
          required: true,
          bindable: false,
          description: 'the visible text'
        },
        {
          name: 'size',
          type: "'sm' | 'md' | 'lg'",
          default: "'md'",
          required: false,
          bindable: false,
          description: 'one of the <code>sizes</code>'
        },
        { name: 'value', type: 'number', default: '0', required: false, bindable: true, description: null },
        { name: 'open', type: 'boolean', default: null, required: false, bindable: true, description: null },
        {
          name: 'items',
          type: 'string[]',
          default: 'makeItems(3)',
          required: false,
          bindable: false,
          description: null
        },
        { name: 'data-id', type: 'string', default: "'a'", required: false, bindable: false, description: null },
        {
          name: 'onclick',
          type: 'onclick?(event: MouseEvent): void',
          default: null,
          required: false,
          bindable: false,
          description: null
        }
      ]
    });
  });

  it('shows raw HTML in JSDoc as text and resolves {@link} tags', () => {
    const description = (comment: string) => descriptionOf(` ${comment} `);
    expect(description('a <div> & <img src=x onerror=alert(1)> **b**')).toBe(
      'a &lt;div&gt; &amp; &lt;img src=x onerror=alert(1)&gt; <strong>b</strong>'
    );
    expect(description('<a href="?a=1&b=2&copy=3"> <!-- x < y < z > y -->')).toBe(
      '&lt;a href="?a=1&amp;b=2&amp;copy=3"&gt; &lt;!-- x &lt; y &lt; z &gt; y --&gt;'
    );
    // marked leaves the text after `<pre>` unescaped, as it would be inside a raw HTML block
    expect(description('<pre><img src=x onerror=alert(1) **x**</pre>')).toBe(
      '&lt;pre&gt;&lt;img src=x onerror=alert(1) <strong>x</strong>&lt;/pre&gt;'
    );
    expect(description('see {@link Foo}, {@link Foo.bar the bar}, {@linkcode Baz|baz} and {@linkplain Qux}')).toBe(
      'see <code>Foo</code>, the bar, <code>baz</code> and Qux'
    );
    expect(description('{@link  Foo}, {@link Foo | the foo}, {@link Foo the foo }.')).toBe(
      '<code>Foo</code>, the foo, the foo.'
    );
    expect(description('{@link https://example.com/docs MDN} or {@link https://example.com}')).toBe(
      '<a href="https://example.com/docs">MDN</a> or <a href="https://example.com">https://example.com</a>'
    );
    expect(description('{@link http://example.com} or {@link HTTPS://example.com}')).toBe(
      '<a href="http://example.com">http://example.com</a> or <a href="HTTPS://example.com">HTTPS://example.com</a>'
    );
    expect(description('{@link javascript://%0aalert(1) click} {@link file:///etc/passwd}')).toBe(
      'click <code>file:///etc/passwd</code>'
    );
    expect(description('{@link javascript:alert(1)//https://example.com click}')).toBe('click');
    expect(description('**Deprecated**: use b')).toBe('<strong>Deprecated</strong>: use b');
    expect(description('* text @deprecated')).toBe('text @deprecated');
    expect(description('* @deprecated')).toBe(null);
    expect(description('*Optional* label')).toBe('<em>Optional</em> label');
  });

  it('follows a type alias, an interface and what it extends, declared in the component', () => {
    const found = extractProps(
      ts(`  interface Base { id: string }
  interface Extra extends Base { /** shown */ hint?: string }
  type Props = Extra & { count: number };
  let { id, count = 1, hint }: Props = $props();`),
      'B.svelte'
    );
    expect(found?.props.map((p) => [p.name, p.type, p.default, p.required, p.description])).toEqual([
      ['hint', 'string', null, false, 'shown'],
      ['id', 'string', null, true, null],
      ['count', 'number', '1', false, null]
    ]);
    expect(found?.typeName).toBeNull();
  });

  it('reads a generic type alias and interface with the type arguments in place of their parameters', () => {
    const alias = extractProps(
      ts(`  type WithRef<T> = T & { ref?: HTMLElement | null };
  let { ref, label }: WithRef<{ label: string }> = $props();`),
      'G.svelte'
    );
    expect(alias?.typeName).toBeNull();
    expect(alias?.props.map((p) => [p.name, p.type])).toEqual([
      ['label', 'string'],
      ['ref', 'HTMLElement | null']
    ]);
    const iface = extractProps(
      ts(`  interface Base<V> { value?: V; pick?: <V>(v: V) => V; each?: <U>(v: V, u: U) => void }
  interface ListProps<T, K = keyof T> extends Base<T | null> { items: T[]; key?: K; map?: Record<string, T> }
  let { items, key, map, value, pick, each }: ListProps<string> = $props();`),
      'H.svelte'
    );
    expect(iface?.typeName).toBeNull();
    expect(iface?.props.map((p) => [p.name, p.type])).toEqual([
      ['items', 'string[]'],
      ['key', 'keyof string'],
      ['map', 'Record<string, string>'],
      ['value', 'string | null'],
      ['pick', '<V>(v: V) => V'],
      ['each', '<U>(v: string | null, u: U) => void']
    ]);
    const union = extractProps(
      ts(`  interface ListProps<T> { items: T[]; map?: Record<string, T> }
  let { items, map }: ListProps<'a' | 'b'> = $props();`),
      'I.svelte'
    );
    expect(union?.props.map((p) => [p.name, p.type])).toEqual([
      ['items', "('a' | 'b')[]"],
      ['map', "Record<string, 'a' | 'b'>"]
    ]);
  });

  it('reads a generic type given itself as an argument, Omit and Pick of a type parameter, and parenthesizes', () => {
    const typesOf = (s: string) => extractProps(ts(s), 'X.svelte')?.props.map((p) => [p.name, p.type]);
    expect(
      typesOf('  type And<A, B> = A & B;\n  let { x, y, z }: And<And<{ x: 1 }, { y: 2 }>, { z: 3 }> = $props();')
    ).toEqual([
      ['x', '1'],
      ['y', '2'],
      ['z', '3']
    ]);
    expect(typesOf('  type W<T> = T & { ref?: string };\n  let { x, ref }: W<W<{ x: 1 }>> = $props();')).toEqual([
      ['x', '1'],
      ['ref', 'string']
    ]);
    expect(typesOf('  type R<T> = T & R<T>;\n  let { x }: R<{ x: 1 }> = $props();')).toEqual([['x', '1']]);

    const base = '  type Base = { a: string; b?: number };\n';
    const without = extractProps(
      ts(`${base}  type Without<T, K extends keyof T> = Omit<T, K>;\n  let { a, b }: Without<Base, 'a'> = $props();`),
      'X.svelte'
    );
    expect(without?.typeName).toBeNull();
    expect(without?.props.map((p) => [p.name, p.type])).toEqual([
      ['b', 'number'],
      ['a', null]
    ]);
    expect(
      typesOf(
        `${base}  type Without<T, K extends keyof T = 'a'> = Omit<T, K>;\n  let { a, b }: Without<Base> = $props();`
      )
    ).toEqual([
      ['b', 'number'],
      ['a', null]
    ]);
    expect(
      typesOf(`${base}  type Only<T, K extends keyof T> = Pick<T, K>;\n  let { a, b }: Only<Base, 'a'> = $props();`)
    ).toEqual([
      ['a', 'string'],
      ['b', null]
    ]);
    expect(
      typesOf(
        `${base}  interface Without<T, K extends keyof T> extends Omit<T, K> {}\n  let { a, b }: Without<Base, 'a'> = $props();`
      )
    ).toEqual([
      ['b', 'number'],
      ['a', null]
    ]);

    // invalid, but typed while editing
    expect(typesOf('  type P<T = T> = { v?: T };\n  let { v }: P = $props();')).toEqual([['v', 'T']]);
    expect(typesOf('  interface P<T = U, U = T> { v?: T }\n  let { v }: P = $props();')).toEqual([['v', 'U']]);
    expect(typesOf('  type P<T> = { v?: T };\n  let { v }: P = $props();')).toEqual([['v', 'T']]);

    const check = '  type P<T> = { v?: T extends string ? 1 : 2 };\n';
    expect(typesOf(`${check}  let { v }: P<() => void> = $props();`)).toEqual([
      ['v', '(() => void) extends string ? 1 : 2']
    ]);
    expect(typesOf(`${check}  let { v }: P<number extends 1 ? 'a' : 'b'> = $props();`)).toEqual([
      ['v', "(number extends 1 ? 'a' : 'b') extends string ? 1 : 2"]
    ]);
    expect(
      typesOf(`  type P<T> = { v?: 1 extends T ? 1 : 2 };\n  let { v }: P<number extends 1 ? 'a' : 'b'> = $props();`)
    ).toEqual([['v', "1 extends (number extends 1 ? 'a' : 'b') ? 1 : 2"]]);
  });

  it.each([
    ['T | null', "'x' | 'y'", "'x' | 'y' | null"],
    ['T', '() => void', '() => void'],
    ['1 extends 2 ? T : 3', '() => void', '1 extends 2 ? () => void : 3'],
    ['1 extends 2 ? T : 3', 'A extends B ? 1 : 2', '1 extends 2 ? A extends B ? 1 : 2 : 3'],
    ['1 extends T ? 1 : 2', 'string', '1 extends string ? 1 : 2']
  ])('puts a type argument without parentheses where it needs none: `%s` of `%s`', (type, argument, expected) => {
    const found = extractProps(
      ts(`  type P<T> = { v?: ${type} };\n  let { v }: P<${argument}> = $props();`),
      'P.svelte'
    );
    expect(found?.props[0].type).toBe(expected);
  });

  it("lists a name declared twice once: the interface's own member, or the first side of an intersection", () => {
    const narrowed = extractProps(
      ts(`  interface Base { /** any look */ variant?: string; id: string }
  interface Props extends Base { variant?: 'a' | 'b' }
  let { variant = 'a', id }: Props = $props();`),
      'N.svelte'
    );
    expect(narrowed?.props.map((p) => [p.name, p.type, p.default])).toEqual([
      ['variant', "'a' | 'b'", "'a'"],
      ['id', 'string', null]
    ]);
    const both = extractProps(
      ts(`  type A = { size?: number };
  type B = { size?: 'sm'; tone?: string };
  let props: A & B = $props();`),
      'O.svelte'
    );
    expect(both?.props.map((p) => [p.name, p.type])).toEqual([
      ['size', 'number'],
      ['tone', 'string']
    ]);
  });

  it('makes a prop of an intersection required when any side requires it, typed from that side', () => {
    const rows = (type: string) =>
      extractProps(
        ts(`  type Base = { /** the target */ href?: string; size?: 'sm' | 'md'; tone?: string };
  let props: ${type} = $props();`),
        'R.svelte'
      )?.props.map((p) => [p.name, p.type, p.required]);
    const narrowed = [
      ['href', 'string', true],
      ['size', "'sm'", true],
      ['tone', 'string', false]
    ];
    expect(rows("Base & { href: string; size: 'sm' }")).toEqual(narrowed);
    expect(rows("{ href: string; size: 'sm' } & Base")).toEqual(narrowed);
    expect(rows("Pick<Base & { href: string }, 'href'>")).toEqual([narrowed[0]]);
    // several required sides: the first read, as for several optional ones
    expect(rows("Base & { size: 'sm' } & { size: 'md' }")?.[1]).toEqual(['size', "'sm'", true]);

    const described = extractProps(
      ts(`  type Base = { /** the target */ href?: string };
  let { href = '/' }: Base & { href: string } = $props();`),
      'S.svelte'
    );
    expect(described?.props).toEqual([
      { name: 'href', type: 'string', default: "'/'", required: false, bindable: false, description: 'the target' }
    ]);
  });

  it('keeps what TypeScript makes of a name an interface or Omit declares again', () => {
    const required = (type: string) =>
      extractProps(
        ts(`  interface Req { x: string }
  interface Opt { x?: string }
  interface Overrides extends Req { x?: string }
  interface TwoBases extends Opt, Req {}
  interface Merged { x?: string }
  interface Merged { x: string }
  let props: ${type} = $props();`),
        'T.svelte'
      )?.props.map((p) => p.required);
    expect(required('Overrides')).toEqual([false]);
    expect(required('TwoBases')).toEqual([false]);
    expect(required('Merged')).toEqual([false]);
    expect(required('Overrides & { x?: string }')).toEqual([false]);
    expect(required('Overrides & { x: string }')).toEqual([true]);
    expect(required("Omit<Req, 'x'> & { x?: string }")).toEqual([false]);

    const inherited = extractProps(
      ts(`  type Both = { x?: string } & { x: string };
  interface Inherits extends Both {}
  let props: Inherits = $props();`),
      'I.svelte'
    );
    expect(inherited?.props.map((p) => p.required)).toEqual([true]);
  });

  it('names a type it can not see and lists what is destructured', () => {
    const found = extractProps(
      ts(`  import type { ButtonProps } from './types';
  let { variant = 'primary', disabled }: ButtonProps = $props();`),
      'C.svelte'
    );
    expect(found).toMatchObject({
      typeName: 'ButtonProps',
      props: [
        { name: 'variant', type: null, default: "'primary'", required: false, bindable: false, description: null },
        { name: 'disabled', type: null, default: null, required: false, bindable: false, description: null }
      ]
    });
  });

  it('reads a parenthesized type, and names a union it can not list', () => {
    expect(extractProps(ts('  let { a }: ({ a: number }) = $props();'), 'P.svelte')?.props[0].type).toBe('number');
    const union = extractProps(
      ts(`  type Props = { href: string } | { onclick: () => void };
  let { href, onclick }: Props = $props();`),
      'U.svelte'
    );
    expect(union?.typeName).toBe('{ href: string } | { onclick: () => void }');
    expect(union?.props.map((p) => [p.name, p.type])).toEqual([
      ['href', null],
      ['onclick', null]
    ]);
    expect(extractProps(ts('  let { a }: Foo.Props = $props();'), 'Q.svelte')?.typeName).toBe('Foo.Props');
  });

  it('is not misled by a <style> written in the script', () => {
    const source = ts(
      "  // <style> is below\n  const css = '<style>';\n  let { a }: { a: number } = $props();",
      '<style lang="scss">\n  $x: 1;\n</style>'
    );
    expect(extractProps(source, 'S.svelte')?.props[0].type).toBe('number');
  });

  it('collapses whitespace outside strings only and drops comments', () => {
    const found = extractProps(
      ts(`  let { a = 'x   y', b = \`x
    y\`, c = '\\n  ', onpick, size = // fallback
    'md' }: {
    a?: 'x   y' | "p  q";
    b?: string;
    c?: string /* the indentation */ | number;
    onpick: (
      // the picked item
      item: string
    ) => void;
    size?: string;
  } = $props();`),
      'W.svelte'
    );
    expect(found?.props.map((p) => [p.name, p.type, p.default])).toEqual([
      ['a', `'x   y' | "p  q"`, "'x   y'"],
      ['b', 'string', '`x\n    y`'],
      ['c', 'string | number', "'\\n  '"],
      ['onpick', '(item: string) => void', null],
      ['size', 'string', "'md'"]
    ]);
  });

  it("drops a type's trailing commas, which Prettier writes on broken lines", () => {
    const found = extractProps(
      ts(`  let { onpick, pair, map, mark, nested }: {
    onpick: (
      item: string,
      index: number, // the position
    ) => void;
    pair?: [
      string,
      number,
    ];
    map?: Record<
      string,
      number,
    >;
    mark?: 'a,)' | \`b,]\`;
    nested?: Map<
      [
        string,
      ],
      number,
    >;
  } = $props();`),
      'W.svelte'
    );
    expect(found?.props.map((p) => [p.name, p.type])).toEqual([
      ['onpick', '(item: string, index: number) => void'],
      ['pair', '[string, number]'],
      ['map', 'Record<string, number>'],
      ['mark', "'a,)' | `b,]`"],
      ['nested', 'Map<[string], number>']
    ]);
  });

  it('keeps a comma that a comment with a closing bracket in it follows', () => {
    const found = extractProps(
      ts(`  let { pair, trio }: {
    pair?: [
      string, // (see f)
      number
    ];
    trio?: [string, /* a */ number /* b */];
  } = $props();`),
      'W.svelte'
    );
    expect(found?.props.map((p) => [p.name, p.type])).toEqual([
      ['pair', '[string, number]'],
      ['trio', '[string, number]']
    ]);
  });

  it('shows a mapped type as written', () => {
    const found = extractProps(ts("  let { a }: { a?: { [K in 'x' | 'y']?: string } } = $props();"), 'M.svelte');
    expect(found?.props[0].type).toBe("{ [K in 'x' | 'y']?: string }");
  });

  it('keeps a regex literal as written', () => {
    const found = extractProps(
      ts(String.raw`  let { p = /https?:\/\//, q = 'x', r = /\/*/, s = /'*/, t = 4 / 2 // half
  }: { p?: RegExp; q?: string; r?: RegExp; s?: RegExp; t?: number } = $props();`),
      'R.svelte'
    );
    expect(found?.props.map((p) => [p.name, p.default])).toEqual([
      ['p', String.raw`/https?:\/\//`],
      ['q', "'x'"],
      ['r', String.raw`/\/*/`],
      ['s', "/'*/"],
      ['t', '4 / 2']
    ]);
    // a regex in a template literal must not leave the template's backtick unmatched
    const template = extractProps(
      ts("  let { u = `https://a.b/${/x/.test('x')}` }: { u?: string } = $props();"),
      'T.svelte'
    );
    expect(template?.props[0].default).toBe("`https://a.b/${/x/.test('x')}`");
  });

  it('keeps the lines of a block default, dedented, but for a template literal in it', () => {
    const found = extractProps(
      ts(`  let { format = (n: number) => {
    const s = n.toFixed(2)
    return \`\${s}
  units\`
  } }: { format?: (n: number) => string } = $props();`),
      'F.svelte'
    );
    expect(found?.props[0].default).toBe('(n: number) => {\n  const s = n.toFixed(2)\n  return `${s}\n  units`\n}');
    const blank = extractProps(
      ts('  let { run = () => {\n    a();\n \n    b();\n  } }: { run?: () => void } = $props();'),
      'B.svelte'
    );
    expect(blank?.props[0].default).toBe('() => {\n  a();\n\n  b();\n}');
  });

  it('keeps the lines a string continued with a backslash goes on to in a block default', () => {
    const found = extractProps(
      ts(`  let { label = () => {
    return 'a\\
  b'
  } }: { label?: () => string } = $props();`),
      'L.svelte'
    );
    expect(found?.props[0].default).toBe("() => {\n  return 'a\\\n  b'\n}");
  });

  it('drops import() from a type, but not after typeof', () => {
    const found = extractProps(
      ts(
        "  let { config, children, icon }: { config?: typeof import('./config').default; children?: import('svelte').Snippet; icon?: import('svelte').Snippet | import('svelte').Component } = $props();"
      ),
      'C.svelte'
    );
    expect(found?.props.map((p) => p.type)).toEqual([
      "typeof import('./config').default",
      'Snippet',
      'Snippet | Component'
    ]);
  });

  it('merges the declarations of an interface declared twice', () => {
    const found = extractProps(
      ts(`  interface Props { a: string }
  interface Props { b: number }
  let { a, b }: Props = $props();`),
      'M.svelte'
    );
    expect(found?.props.map((p) => [p.name, p.type])).toEqual([
      ['a', 'string'],
      ['b', 'number']
    ]);
    // a later declaration narrowing what the first one extends wins, as in TypeScript
    const narrowed = extractProps(
      ts(`  interface Base { variant: string }
  interface Props extends Base { a: string }
  interface Props { variant: 'x' | 'y' }
  let { a, variant }: Props = $props();`),
      'M.svelte'
    );
    expect(narrowed?.props.map((p) => [p.name, p.type])).toEqual([
      ['a', 'string'],
      ['variant', "'x' | 'y'"]
    ]);
  });

  it('reads the props next to a self-closing component named Style and a preprocessed style', () => {
    const rest = '<Style />\n<style lang="scss">\n  $a: red;\n  .x {\n    color: $a;\n  }\n</style>\n';
    expect(
      extractProps(ts('  let { a }: { a: string } = $props();', rest), 'A.svelte')?.props.map((p) => [p.name, p.type])
    ).toEqual([['a', 'string']]);
  });

  it('skips a computed key of the destructuring', () => {
    const found = extractProps(
      ts(`  const key = 'x';
  let { [key]: x, a, ...rest }: { x: string; a: number } = $props();`),
      'K.svelte'
    );
    expect(found?.props.map((p) => p.name)).toEqual(['x', 'a']);
  });

  it('reads untyped props and a module script declaration', () => {
    expect(extractProps('<script>\n  let { a = 1, b } = $props();\n</script>', 'D.svelte')?.props).toEqual([
      { name: 'a', type: null, default: '1', required: false, bindable: false, description: null },
      { name: 'b', type: null, default: null, required: false, bindable: false, description: null }
    ]);
    const mod = '<script module lang="ts">\n  export type Props = { x: number };\n</script>\n';
    expect(extractProps(mod + ts('  let { x }: Props = $props();'), 'E.svelte')?.props[0].type).toBe('number');
  });

  it('returns null without $props or when the file does not parse', () => {
    expect(extractProps(ts('  let a = 1;'), 'F.svelte')).toBeNull();
    expect(extractProps('<p>static</p>', 'G.svelte')).toBeNull();
    expect(extractProps('<script lang="ts">\n  let {', 'H.svelte')).toBeNull();
  });

  it('is not misled by another call before $props()', () => {
    const found = extractProps(ts('  const id = createId();\n  let { a }: { a: string } = $props();'), 'C.svelte');
    expect(found?.props.map((p) => [p.name, p.type])).toEqual([['a', 'string']]);
  });

  it('handles CRLF and a preprocessed <style>', () => {
    const source = ts(
      '  let { a }: {\r\n    /** one\r\n     * two */\r\n    a: number;\r\n  } = $props();',
      '<style lang="scss">\n  $x: 1;\n  .a { b: $x; }\n</style>'
    );
    expect(extractProps(source, 'I.svelte')?.props[0]).toMatchObject({
      name: 'a',
      type: 'number',
      description: 'one\ntwo'
    });
  });

  it('handles a byte order mark', () => {
    const found = extractProps('\uFEFF' + ts("  let { label = 'hi' }: { label?: string } = $props();"), 'BOM.svelte');
    expect(found?.props.map((p) => [p.type, p.default])).toEqual([['string', "'hi'"]]);
  });

  it('drops the leading | or & of a type broken over lines', () => {
    const found = extractProps(
      ts(`  type Base = { id: string };
  let { size, sizes, both }:
    | {
        size?:
          | 'small'
          | 'medium';
        sizes?: Array<
          | 'x'
          | 'y'
        >;
        both?: (
          | 'x'
          | 'y'
        )[];
      }
    | Base = $props();`),
      'A.svelte'
    )!;
    expect(found.typeName).toBe(
      "{ size?: 'small' | 'medium'; sizes?: Array<'x' | 'y'>; both?: ('x' | 'y')[]; } | Base"
    );
    const inner = extractProps(
      ts(`  let { size, both }: {
    size?:
      | 'small'
      | 'medium';
    both?: (
      & { a: 1 }
      & { b: 2 }
    )[];
    nested?: Record<string, (
      | 'x'
      | 'y'
    )[]>;
  } = $props();`),
      'A.svelte'
    )!;
    expect(inner.props.map((p) => p.type)).toEqual([
      "'small' | 'medium'",
      '({ a: 1 } & { b: 2 })[]',
      "Record<string, ('x' | 'y')[]>"
    ]);
  });

  it('drops the white space inside brackets and before a separator of a type, but not of a default', () => {
    const found = extractProps(
      ts(`  type Wrap<T> = { w?: Array< T > };
  let { a, b, c, d, e, f, g, n = 1 < 2, w }: {
    a?: Array< 'a' | 'b' >;
    b?: Map<
      string,
      | 'x'
      | 'y'
    >;
    c?: (
      value: 'a' | 'b'
    ) => void;
    d?: [ string , number ];
    e(): void ;
    f?: 'a ( b' | \`< \${string} >\`;
    g?: { a(): void ; b: 1 };
    n?: boolean;
  } & Wrap< 'p' | 'q' > = $props();`),
      'A.svelte'
    )!;
    expect(found.props.map((p) => [p.name, p.type, p.default])).toEqual([
      ['a', "Array<'a' | 'b'>", null],
      ['b', "Map<string, 'x' | 'y'>", null],
      ['c', "(value: 'a' | 'b') => void", null],
      ['d', '[string, number]', null],
      ['e', 'e(): void', null],
      ['f', "'a ( b' | `< ${string} >`", null],
      ['g', '{ a(): void; b: 1 }', null],
      ['n', 'boolean', '1 < 2'],
      ['w', "Array<'p' | 'q'>", null]
    ]);
    expect(extractProps(ts("  let { a }: Array< 'a' | 'b' > | null = $props();"), 'A.svelte')!.typeName).toBe(
      "Array<'a' | 'b'> | null"
    );
  });

  it('reads a JSDoc written on the line of the member before', () => {
    const descriptions = (script: string) =>
      extractProps(ts(script), 'A.svelte')!.props.map((p) => [p.name, p.description]);
    expect(descriptions('  let { a, b }: { /** a */ a: string, /** b */ b: number } = $props();')).toEqual([
      ['a', 'a'],
      ['b', 'b']
    ]);
    expect(descriptions('  let { a, b }: {\n    a: string; /** b */\n    b: number;\n  } = $props();')).toEqual([
      ['a', null],
      ['b', 'b']
    ]);
    expect(descriptions('  let { a, b }: {\n    a: string, // note\n    b: number\n  } = $props();')).toEqual([
      ['a', null],
      ['b', null]
    ]);
    expect(descriptions('  let { a, b }: { a: string;/** b */b: number } = $props();')).toEqual([
      ['a', null],
      ['b', 'b']
    ]);
    expect(descriptions('  let { /** a */ a, /** b */ b }: { a: string; b: number } = $props();')).toEqual([
      ['a', 'a'],
      ['b', 'b']
    ]);
    expect(
      descriptions('  interface Props { /** a */ a: string; /** b */ b: number }\n  let { a, b }: Props = $props();')
    ).toEqual([
      ['a', 'a'],
      ['b', 'b']
    ]);
  });

  it('takes only a comment that starts with /** for a description', () => {
    expect(descriptionOf(' the text ')).toBe('the text');
    const found = extractProps(
      ts('  let { a, b }: {\n    /* internal */\n    a: string;\n    //* note\n    b: string;\n  } = $props();'),
      'A.svelte'
    )!;
    expect(found.props.map((p) => p.description)).toEqual([null, null]);
  });

  it('drops the language of a fenced code block in JSDoc', () => {
    const description = (...lines: string[]) => descriptionOf(`\n${lines.map((l) => `     * ${l}\n`).join('')}     `);
    expect(description('use:', '```svelte', '<A />', '```')).toBe('use:\n<code>&lt;A /&gt;</code>');
    expect(description('```js', 'x', '```', 'or', '```ts', 'y', '```')).toBe('<code>x</code>\nor\n<code>y</code>');
    expect(description('- use:', '', '  ```svelte', '  <A />', '  ```')).not.toContain('svelte');
    expect(description('````md', '```', 'x', '```', '````')).not.toContain('md');
  });

  it('keeps the text of a code span of three backticks in JSDoc', () => {
    expect(descriptionOf(' use ```a``` here ')).toBe('use <code>a</code> here');
    expect(descriptionOf(' ```a``` is code ')).toBe('<code>a</code> is code');
  });

  it.each([
    ['as', '  let { a, b = 1 } = $props() as { a: string; b?: number };'],
    ['as unknown as', '  let { a, b = 1 } = $props() as unknown as { a: string; b?: number };'],
    ['satisfies', '  let { a, b = 1 } = $props() satisfies { a: string; b?: number };'],
    ['a type assertion', '  let { a, b = 1 } = <{ a: string; b?: number }>$props();'],
    ['!', '  let { a, b = 1 }: { a: string; b?: number } = $props()!;'],
    ['as, under a type on the variable', '  let { a, b = 1 }: { a: string; b?: number } = $props() as never;']
  ])('reads the props of $props() wrapped in %s', (_, script) => {
    const found = extractProps(ts(script), 'A.svelte')!;
    expect(found.props.map((p) => [p.name, p.type, p.default, p.required])).toEqual([
      ['a', 'string', null, true],
      ['b', 'number', '1', false]
    ]);
  });

  it('sees $bindable() inside a TypeScript wrapper', () => {
    const found = extractProps(
      ts(
        '  let { a = $bindable(1)!, b = $bindable() as string, c = $bindable(2) satisfies number, d = 3 as number }: { a?: number; b?: string; c?: number; d?: number } = $props();'
      ),
      'A.svelte'
    )!;
    expect(found.props.map((p) => [p.name, p.default, p.bindable])).toEqual([
      ['a', '1', true],
      ['b', null, true],
      ['c', '2', true],
      ['d', '3 as number', false]
    ]);
  });

  it('separates the members of an object type written without semicolons', () => {
    const typeOf = (script: string) => extractProps(ts(script), 'A.svelte')!.props[0].type;
    expect(typeOf('  let { a }: {\n    a: {\n      id: string\n      label: string\n    }\n  } = $props()')).toBe(
      '{ id: string; label: string }'
    );
    expect(
      typeOf(
        "  import type { Snippet } from 'svelte'\n  let { a }: {\n    a: Snippet<[{\n      index: number\n      value: string\n    }]>\n  } = $props()"
      )
    ).toBe('Snippet<[{ index: number; value: string }]>');
    expect(typeOf('  let { a }: {\n    a(o: {\n      x: string\n      y: number\n    }): void\n  } = $props()')).toBe(
      'a(o: { x: string; y: number }): void'
    );
    expect(
      typeOf(
        '  let { a }: {\n    a: {\n      x: string // the x\n      y: {\n        z: 1\n      }\n      w: 2\n    }\n  } = $props()'
      )
    ).toBe('{ x: string; y: { z: 1 }; w: 2 }');
    expect(
      typeOf(
        '  let { a }: {\n    a: {\n      x: {\n        y: 1\n        z: 2\n      }\n      w: 3\n    }\n  } = $props()'
      )
    ).toBe('{ x: { y: 1; z: 2 }; w: 3 }');
    expect(typeOf('  let { a }: {\n    a: { x: string, y: number; z: boolean }\n  } = $props()')).toBe(
      '{ x: string, y: number; z: boolean }'
    );
  });

  it('separates the members of an object type in a type name and a default', () => {
    const found = extractProps(
      ts(
        '  let { a = {} as {\n    x: string\n    y: number\n  } }: {\n    x: string\n    y: number\n  } | null = $props()'
      ),
      'A.svelte'
    )!;
    expect(found.typeName).toBe('{ x: string; y: number } | null');
    expect(found.props[0].default).toBe('{} as { x: string; y: number }');
  });

  it('keeps the lines of a class default, whose fields need no semicolons', () => {
    const found = extractProps(
      ts('  let { a = class {\n    x = 1\n    y = 2\n  } }: { a?: unknown } = $props()'),
      'A.svelte'
    )!;
    expect(found.props[0].default).toBe('class {\n  x = 1\n  y = 2\n}');
  });

  it('reads an @ line in a JSDoc code block as code, and one outside it as a tag', () => {
    const description = (...lines: string[]) => descriptionOf(`\n${lines.map((l) => `     * ${l}\n`).join('')}     `);
    expect(description('Styles:', '```css', '@media print { a {} }', '```', 'More text.')).toBe(
      'Styles:\n<code>@media print { a {} }</code>\nMore text.'
    );
    expect(description('Styles:', '```css', '@apply flex;', '@layer base;', '```', '@default 1')).toBe(
      'Styles:\n<code>@apply flex; @layer base;</code>'
    );
    const indented = description('Use:', '', '    @decorator', '    class A {}', '', 'More text.');
    expect(indented).toContain('@decorator');
    expect(indented).toContain('More text.');
    expect(description('Ask', '@username', 'for help')).toBe('Ask');
    expect(description('Ask', '', '@username', 'for help')).toBe('Ask');
    expect(description('Ask', '    @default 1')).toBe('Ask');
    expect(description('@deprecated')).toBe(null);
  });

  it('reads an @ line in a code block in a JSDoc list as code, and one outside it as a tag', () => {
    const description = (...lines: string[]) => descriptionOf(`\n${lines.map((l) => `     * ${l}\n`).join('')}     `);
    const list = ['Intro:', '', '- example:', '', '  ```css', '  @media print { a {} }', '  ```', ''];
    const kept = description(...list, 'More text.');
    expect(kept).toContain('@media print');
    expect(kept).toContain('More text.');
    const nested = description('- a', '  - b', '', '    ```', '    @media', '    ```', '', 'More text.');
    expect(nested).toContain('@media');
    expect(nested).toContain('More text.');
    const second = description('- a', '- b:', '', '  ```css', '  @media print {}', '  ```', '', 'More text.');
    expect(second).toContain('@media print');
    expect(second).toContain('More text.');
    const tagged = description(...list, '@default 1');
    expect(tagged).toContain('@media print');
    expect(tagged).not.toContain('@default');
    const next = description('- example:', '', '  ```', '  @media', '  ```', '@default 1');
    expect(next).toContain('@media');
    expect(next).not.toContain('@default');
    expect(description('- item', '  @tag', '  more')).toBe('- item');
    expect(description('- one', '- two', '@tag', 'more')).toBe('- one\n- two');
  });

  it('stops at a tag in an indented JSDoc comment without stars', () => {
    const found = extractProps(
      ts('  let { a }: {\n    /**\n      Text\n\n      @default 1\n    */\n    a: string;\n  } = $props();'),
      'A.svelte'
    )!;
    expect(found.props[0].description).toBe('Text');
  });

  it.each([
    ['no space after a star', '\n     * the size\n     *of it\n     *@default 1\n     ', 'the size\nof it'],
    ['a blank line', '\n     * the size\n     *\n     * of it\n     ', 'the size\n\nof it'],
    ['stars further in', '\n        * the size\n        * @default 1\n        ', 'the size'],
    ['a star after spaces on its first line', '   * the size ', 'the size'],
    ['a tab on its first line', '\t@default 1 ', null],
    ['no stars and bold text', '\n    the **size** of it\n    ', 'the <strong>size</strong> of it'],
    ['no stars and lines further in than the first', ' The size.\n\n          @default 1\n    ', 'The size.']
  ])('reads a JSDoc comment with %s', (_, comment, expected) => {
    expect(descriptionOf(comment)).toBe(expected);
  });

  it.each([
    [
      'names Omit over keys it can not read',
      "  import type { K } from './gone';\n  let { c }: Omit<{ a: 1; b: 2; c: 3 }, 'a' | K> = $props();",
      "Omit<{ a: 1; b: 2; c: 3 }, 'a' | K>",
      [['c', null]]
    ],
    ['does not name Omit of every member', "  let { a }: Omit<{ a: 1 }, 'a'> = $props();", null, [['a', null]]],
    [
      'reads an interface again beside Omit of it',
      "  interface A { x: 1; y: 2 }\n  let { x }: Omit<A, 'x'> & A = $props();",
      null,
      [
        ['y', '2'],
        ['x', '1']
      ]
    ],
    [
      "reads the component's own Pick as declared",
      "  type Pick<T, K> = { first: T; second: K };\n  let { first }: Pick<{ a: 1 }, 'a'> = $props();",
      null,
      [
        ['first', '{ a: 1 }'],
        ['second', "'a'"]
      ]
    ]
  ])('%s', (_, script, typeName, props) => {
    const found = extractProps(ts(script), 'O.svelte')!;
    expect(found.typeName).toBe(typeName);
    expect(found.props.map((p) => [p.name, p.type])).toEqual(props);
  });

  it('does not take a <style> in an attribute for a style block', () => {
    const source = ts('  let { a }: { a: number } = $props();', '<p data-x="<style>">x</p>\n<style>p{}</style>');
    expect(extractProps(source, 'Y.svelte')?.props[0].type).toBe('number');
  });
});

describe('extractProps with imported types', () => {
  let tmp: string;
  beforeEach(() => {
    tmp = normalizePath(realpathSync(mkdtempSync(join(tmpdir(), 'zukan-props-'))));
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));
  const write = (rel: string, content: string) => {
    mkdirSync(dirname(join(tmp, rel)), { recursive: true });
    writeFileSync(join(tmp, rel), content);
    return `${tmp}/${rel}`;
  };
  const component = (script: string) => write('lib/Button.svelte', ts(script));
  const read = (file: string) => extractProps(readFileSync(file, 'utf8'), file);

  it('follows a type imported from a relative .ts file, under an alias, with its JSDoc', () => {
    const types = write(
      'lib/types.ts',
      "import type { Base } from './base';\nexport interface ButtonProps extends Base {\n  /** the look */\n  variant?: 'primary' | 'ghost';\n}\n"
    );
    const base = write('lib/base.ts', 'export type Base = { id: string };\n');
    const file = component(
      "  import type { ButtonProps as P } from './types.js';\n  let { variant = 'primary', id }: P = $props();"
    );
    const found = read(file)!;
    expect(found.props.map((p) => [p.name, p.type, p.default, p.required, p.description])).toEqual([
      ['variant', "'primary' | 'ghost'", "'primary'", false, 'the look'],
      ['id', 'string', null, true, null]
    ]);
    expect(found.typeName).toBeNull();
    expect(found.files.sort()).toEqual([base, types].sort());
  });

  it("reads another component's <script module> with a byte order mark", () => {
    write(
      'lib/Field.svelte',
      "\uFEFF<script module lang=\"ts\">\n  export type FieldProps = { size: 'a' | 'b' };\n</script>\n"
    );
    const file = component(
      "  import type { FieldProps } from './Field.svelte';\n  let { size }: FieldProps = $props();"
    );
    expect(read(file)!.props[0].type).toBe("'a' | 'b'");
  });

  it("reads another component's <script module> and an index.ts", () => {
    write('lib/Field.svelte', '<script module lang="ts">\n  export type FieldProps = { label: string };\n</script>\n');
    write('lib/shared/index.ts', 'export type Extra = { hint?: string };\n');
    const file = component(
      "  import type { FieldProps } from './Field.svelte';\n  import type { Extra } from './shared';\n  let { label, hint }: FieldProps & Extra = $props();"
    );
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([
      ['label', 'string'],
      ['hint', 'string']
    ]);
  });

  it('names what it can not read: a package type or manifest, a missing file, a broken file, an empty path', () => {
    const broken = write('lib/broken.ts', 'export type Broken = {');
    write('node_modules/half/package.json', '');
    const file = component(
      "  import type { HTMLButtonAttributes } from 'svelte/elements';\n  import type { Gone } from './gone';\n  import type { Broken } from './broken';\n  import type { Half } from 'half';\n  import type { Empty } from '';\n  let { a }: HTMLButtonAttributes & Gone & Broken & Half & Empty = $props();"
    );
    const found = read(file)!;
    expect(found.typeName).toBe('HTMLButtonAttributes, Gone, Broken, Half, Empty');
    expect(found.props.map((p) => p.name)).toEqual(['a']);
    // fixing the broken file or creating the missing one refreshes the props
    expect(found.files.sort()).toEqual(
      [broken, ...['gone.ts', 'gone.d.ts', 'gone/index.ts', 'gone/index.d.ts'].map((f) => `${tmp}/lib/${f}`)].sort()
    );
  });

  it('reads a .ts file with </script> in a comment or a string', () => {
    write(
      'lib/types.ts',
      "/** wraps in `</script>` */\nexport type Props = { a: string; b?: '</script>' | '</SCRIPT>' };\n"
    );
    const file = component("  import type { Props } from './types';\n  let { a, b }: Props = $props();");
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([
      ['a', 'string'],
      ['b', "'</script>' | '</SCRIPT>'"]
    ]);
  });

  it('reads the .d.svelte.ts that svelte-package 4 writes in a directory of its own', () => {
    write(
      'node_modules/my-ui/package.json',
      JSON.stringify({
        exports: {
          '.': { types: './dist/types/index.d.ts', svelte: './dist/src/index.js' },
          './Card.svelte': { types: './dist/types/Card.d.svelte.ts', svelte: './dist/src/Card.svelte' }
        }
      })
    );
    write('node_modules/my-ui/dist/types/index.d.ts', "export { default as Section } from './Section.svelte';\n");
    write('node_modules/my-ui/dist/src/Section.svelte', '<script>\n  let { title } = $props();\n</script>\n');
    write(
      'node_modules/my-ui/dist/types/Section.d.svelte.ts',
      `type $$ComponentProps = {
    /** the heading */
    title: string;
};
declare const Section: import("svelte").Component<$$ComponentProps, {}, "">;
type Section = ReturnType<typeof Section>;
export default Section;
`
    );
    write('node_modules/my-ui/dist/types/Card.d.svelte.ts', 'export type CardProps = { padded?: boolean };\n');
    const file = component(
      "  import type { ComponentProps } from 'svelte';\n  import type { Section } from 'my-ui';\n  import type { CardProps } from 'my-ui/Card.svelte';\n  let { title, padded }: ComponentProps<typeof Section> & CardProps = $props();"
    );
    expect(read(file)!.props.map((p) => [p.name, p.type, p.required, p.description])).toEqual([
      ['title', 'string', true, 'the heading'],
      ['padded', 'boolean', false, null]
    ]);
  });

  it('reads the .svelte.d.ts that svelte-package 3 writes, and a .svelte.ts module', () => {
    write(
      'node_modules/my-ui/package.json',
      JSON.stringify({ exports: { '.': { types: './dist/index.d.ts', svelte: './dist/index.js' } } })
    );
    write(
      'node_modules/my-ui/dist/index.d.ts',
      "export { default as Button, type ButtonProps } from './Button.svelte';\nexport { default as Section } from './Section.svelte';\n"
    );
    write(
      'node_modules/my-ui/dist/Button.svelte',
      "<script>\n  let { variant = 'primary', label } = $props();\n</script>\n"
    );
    write(
      'node_modules/my-ui/dist/Button.svelte.d.ts',
      `export type ButtonProps = {
    /** the look */
    variant?: 'primary' | 'secondary';
    label: string;
};
declare const Button: import("svelte").Component<ButtonProps, {}, "">;
type Button = ReturnType<typeof Button>;
export default Button;
`
    );
    write('node_modules/my-ui/dist/Section.svelte', '<script>\n  let { title, children } = $props();\n</script>\n');
    // as svelte-package 3 writes the types of a `Section.svelte`
    write(
      'node_modules/my-ui/dist/Section.svelte.d.ts',
      `import { type Snippet } from 'svelte';
type $$ComponentProps = {
    title: string;
    children?: Snippet;
};
declare const Section: import("svelte").Component<$$ComponentProps, {}, "">;
type Section = ReturnType<typeof Section>;
export default Section;
`
    );
    const stateful = write('lib/stateful.svelte.ts', 'export interface Props { /** st */ s: string }\n');
    const file = component(
      "  import type { ComponentProps } from 'svelte';\n  import type { ButtonProps, Section } from 'my-ui';\n  import type { Props } from './stateful.svelte';\n  let { variant, label, s, title, children }: ButtonProps & Props & ComponentProps<typeof Section> = $props();"
    );
    const found = read(file)!;
    expect(found.typeName).toBe('ButtonProps, ComponentProps<typeof Section>');
    expect(found.props.map((p) => [p.name, p.type, p.description])).toEqual([
      ['s', 'string', 'st'],
      ['variant', "'primary' | 'secondary'", 'the look'],
      ['label', 'string', null],
      ['title', 'string', null],
      ['children', 'Snippet', null]
    ]);
    // creating the first one would refresh the props: TypeScript reads it before the module
    expect(found.files).toEqual([`${tmp}/lib/stateful.d.svelte.ts`, stateful]);
  });

  it('reads the .d.ts of a .js subpath of a package without exports', () => {
    write('node_modules/noexp/package.json', JSON.stringify({ types: 'dist/index.d.ts' }));
    write('node_modules/noexp/dist/types.d.ts', 'export interface NProps { /** n */ n?: number }\n');
    const file = component("  import type { NProps } from 'noexp/dist/types.js';\n  let { n }: NProps = $props();");
    expect(read(file)!.props.map((p) => [p.name, p.type, p.description])).toEqual([['n', 'number', 'n']]);
  });

  it('follows a type exported under another name', () => {
    write(
      'lib/types.ts',
      "type Inner = {\n  /** the text */\n  label: string;\n};\nexport { Inner as Props };\nimport type { Base } from './base';\nexport type { Base as Extra };\n"
    );
    write('lib/base.ts', 'export type Base = { tone?: string };\n');
    const file = component(
      "  import type { Props, Extra } from './types';\n  let { label, tone }: Props & Extra = $props();"
    );
    const found = read(file)!;
    expect(found.typeName).toBeNull();
    expect(found.props.map((p) => [p.name, p.type, p.description])).toEqual([
      ['label', 'string', 'the text'],
      ['tone', 'string', null]
    ]);
  });

  it('reads an index.d.ts of a folder', () => {
    write('lib/types/index.d.ts', 'export interface Props { size?: number }\n');
    const file = component("  import type { Props } from './types';\n  let { size }: Props = $props();");
    const found = read(file)!;
    expect(found.props.map((p) => [p.name, p.type])).toEqual([['size', 'number']]);
    // creating a file that comes first refreshes the props too
    expect(found.files.sort()).toEqual(
      ['types.ts', 'types.d.ts', 'types/index.ts', 'types/index.d.ts'].map((f) => `${tmp}/lib/${f}`).sort()
    );
    const slash = component("  import type { Props } from './types/';\n  let { size }: Props = $props();");
    expect(read(slash)!.props.map((p) => [p.name, p.type])).toEqual([['size', 'number']]);
  });

  it("follows '.' and '..' to the index of the folder, not a file next to it", () => {
    write('lib/tabs.ts', 'export type TabProps = { value: number };\n');
    const index = write('lib/tabs/index.ts', 'export type TabProps = {\n  /** the value */\n  value: string;\n};\n');
    const parent = write('lib/index.ts', 'export type Base = { id?: number };\n');
    const file = write(
      'lib/tabs/Tab.svelte',
      ts(
        "  import type { TabProps } from '.';\n  import type { Base } from '..';\n  let { value, id }: TabProps & Base = $props();"
      )
    );
    const found = read(file)!;
    expect(found.props.map((p) => [p.name, p.type, p.required, p.description])).toEqual([
      ['value', 'string', true, 'the value'],
      ['id', 'number', false, null]
    ]);
    expect(found.typeName).toBeNull();
    expect(found.files.sort()).toEqual([index, parent].sort());
  });

  it('types the destructured props of a package type, and only those', () => {
    write('node_modules/ui/package.json', JSON.stringify({ exports: { './elements': { types: './elements.d.ts' } } }));
    write(
      'node_modules/ui/elements.d.ts',
      `export interface DOMAttributes<T extends EventTarget> {
  children?: import('svelte').Snippet;
  onclick?: (e: MouseEvent & { currentTarget: T }) => void;
}
export interface HTMLAttributes<T extends EventTarget> extends DOMAttributes<T> {
  class?: string | undefined | null;
  title?: string | undefined | null;
}
export interface HTMLButtonAttributes extends HTMLAttributes<HTMLButtonElement> {
  /** blocks the button */
  disabled?: boolean | undefined | null;
}
`
    );
    const file = component(
      "  import type { HTMLButtonAttributes } from 'ui/elements';\n  let {\n    label,\n    /** the label */\n    children,\n    /** ignored: the package's comment wins */\n    disabled = false,\n    class: className,\n    ...rest\n  }: HTMLButtonAttributes & { label: string } = $props();"
    );
    const found = read(file)!;
    expect(found.typeName).toBe('HTMLButtonAttributes');
    expect(found.props).toEqual([
      { name: 'label', type: 'string', default: null, required: true, bindable: false, description: null },
      {
        name: 'disabled',
        type: 'boolean | undefined | null',
        default: 'false',
        required: false,
        bindable: false,
        description: 'blocks the button'
      },
      {
        name: 'class',
        type: 'string | undefined | null',
        default: null,
        required: false,
        bindable: false,
        description: null
      },
      { name: 'children', type: 'Snippet', default: null, required: false, bindable: false, description: 'the label' }
    ]);
    // a package does not change while the dev server runs
    expect(found.files).toEqual([]);
  });

  it('reads a generic helper type over a package type, with its default', () => {
    write('node_modules/ui/package.json', JSON.stringify({ exports: { './elements': { types: './elements.d.ts' } } }));
    write(
      'node_modules/ui/elements.d.ts',
      `export interface HTMLButtonAttributes {
  children?: import('svelte').Snippet;
  disabled?: boolean | undefined | null;
}
`
    );
    write(
      'lib/utils.ts',
      'export type WithElementRef<T, U extends HTMLElement = HTMLElement> = T & { ref?: U | null };\n'
    );
    const file = component(
      "  import type { HTMLButtonAttributes } from 'ui/elements';\n  import type { WithElementRef } from './utils';\n  let { ref = $bindable(null), disabled, children }: WithElementRef<HTMLButtonAttributes, HTMLButtonElement> = $props();"
    );
    const found = read(file)!;
    expect(found.typeName).toBe('HTMLButtonAttributes');
    expect(found.props.map((p) => [p.name, p.type])).toEqual([
      ['ref', 'HTMLButtonElement | null'],
      ['children', 'Snippet'],
      ['disabled', 'boolean | undefined | null']
    ]);
    const defaulted = component(
      "  import type { HTMLButtonAttributes } from 'ui/elements';\n  import type { WithElementRef } from './utils';\n  let { ref }: WithElementRef<HTMLButtonAttributes> = $props();"
    );
    expect(read(defaulted)!.props.map((p) => [p.name, p.type])).toEqual([['ref', 'HTMLElement | null']]);
  });

  it('reads a workspace package afresh and reports its files, like the project files', () => {
    write(
      'packages/ui/package.json',
      JSON.stringify({ name: '@acme/ui', exports: { '.': { types: './src/index.ts' } } })
    );
    const types = write('packages/ui/src/index.ts', 'export type UiProps = { size?: number };\n');
    mkdirSync(join(tmp, 'node_modules/@acme'), { recursive: true });
    // a junction, as pnpm links a workspace package on Windows
    symlinkSync(join(tmp, 'packages/ui'), join(tmp, 'node_modules/@acme/ui'), 'junction');
    const file = component("  import type { UiProps } from '@acme/ui';\n  let { size }: UiProps = $props();");
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([['size', 'number']]);
    writeFileSync(types, 'export type UiProps = { size?: string };\n');
    const found = read(file)!;
    expect(found.props.map((p) => [p.name, p.type])).toEqual([['size', 'string']]);
    expect(found.files).toEqual([types]);
  });

  it('reports the declared types of a workspace package before they are built', () => {
    write('packages/ui/package.json', JSON.stringify({ name: 'ui', types: './dist/index.d.ts' }));
    mkdirSync(join(tmp, 'node_modules'));
    symlinkSync(join(tmp, 'packages/ui'), join(tmp, 'node_modules/ui'), 'junction');
    const file = component("  import type { Props } from 'ui';\n  let { size }: Props = $props();");
    expect(read(file)!.files).toEqual([`${tmp}/packages/ui/dist/index.d.ts`]);
  });

  it("takes a package's required member over the component's optional one, in the component's place", () => {
    write('node_modules/plain/package.json', JSON.stringify({ types: './index.d.ts' }));
    write('node_modules/plain/index.d.ts', 'export type Props = { /** the size */ size: number; hidden: string };\n');
    const file = component(
      "  import type { Props } from 'plain';\n  let props: Props & { size?: number; tone?: string } = $props();"
    );
    expect(read(file)!.props.map((p) => [p.name, p.type, p.required, p.description])).toEqual([
      ['size', 'number', true, 'the size'],
      ['tone', 'string', false, null]
    ]);
  });

  it("lists a package's interface once, its own member before the one it extends, for a component's own base", () => {
    write('node_modules/plain/package.json', JSON.stringify({ types: './index.d.ts' }));
    write('node_modules/plain/index.d.ts', 'export type Attrs = { title?: string };\n');
    const file = component(
      "  import type { Attrs } from 'plain';\n  interface Own { /** the heading */ title?: string }\n  interface P extends Attrs, Own {}\n  let props: P = $props();"
    );
    expect(read(file)!.props.map((p) => [p.name, p.description])).toEqual([['title', 'the heading']]);
  });

  it('reads the required side of ComponentProps<typeof Inner> & { … }', () => {
    write(
      'lib/Inner.svelte',
      "<script lang=\"ts\">\n  let { href, size }: { href?: string; size?: 'sm' | 'md' } = $props();\n</script>\n"
    );
    const file = component(
      "  import type { ComponentProps } from 'svelte';\n  import Inner from './Inner.svelte';\n  let props: ComponentProps<typeof Inner> & { href: string; size: 'sm' } = $props();"
    );
    expect(read(file)!.props.map((p) => [p.name, p.type, p.required])).toEqual([
      ['href', 'string', true],
      ['size', "'sm'", true]
    ]);
  });

  it('reads the types entry of a package root and leaves a package without types untyped', () => {
    write('node_modules/plain/package.json', JSON.stringify({ types: './index.d.ts' }));
    write('node_modules/plain/index.d.ts', 'export type Props = { size?: number; color?: string };\n');
    write('node_modules/js-only/package.json', JSON.stringify({ exports: { '.': './index.js' } }));
    const file = component(
      "  import type { Props } from 'plain';\n  import type { Other } from 'js-only';\n  let {\n    size,\n    /** the space between */\n    gap\n  }: Props & Other = $props();"
    );
    const found = read(file)!;
    expect(found.typeName).toBe('Props, Other');
    expect(found.props.map((p) => [p.name, p.type, p.description])).toEqual([
      ['size', 'number', null],
      ['gap', null, 'the space between']
    ]);
    expect(found.files).toEqual([]);
  });

  it('reads the declaration file next to a JavaScript entry of exports, as TypeScript does', () => {
    write('node_modules/conds/package.json', JSON.stringify({ exports: { '.': { import: './dist/index.mjs' } } }));
    write('node_modules/conds/dist/index.d.mts', 'export type CondsProps = { open?: boolean };\n');
    write('node_modules/single/package.json', JSON.stringify({ exports: './index.js', types: './other.d.ts' }));
    write('node_modules/single/index.d.ts', 'export type SingleProps = { count?: number };\n');
    const file = component(
      "  import type { CondsProps } from 'conds';\n  import type { SingleProps } from 'single';\n  let { open, count }: CondsProps & SingleProps = $props();"
    );
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([
      ['open', 'boolean'],
      ['count', 'number']
    ]);
  });

  it.each([
    ['only conditions', { types: './index.d.ts', default: './index.js' }],
    ['null', null]
  ])('reads the types of a package whose exports are %s', (_, exports) => {
    write('node_modules/plain/package.json', JSON.stringify({ exports, types: './index.d.ts' }));
    write('node_modules/plain/index.d.ts', 'export type Props = { size?: number };\n');
    const file = component("  import type { Props } from 'plain';\n  let { size }: Props = $props();");
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([['size', 'number']]);
  });

  it.each([
    ['an array', { '.': [{ types: './index.d.ts', default: './index.js' }, './index.js'] }],
    ['an array at the top', [{ types: './index.d.ts' }, './index.js']],
    ['an array under a condition', { '.': { types: ['./index.d.ts', './other.d.ts'] } }],
    ['an array that starts with a condition not read', { '.': [{ node: './node.js' }, './index.js'] }],
    ['an array that starts with a target that is not there', { '.': ['not-a-path', './index.js'] }],
    ['a pattern with an array', { './*': ['./*.mjs', './*.js'], '.': ['./index.js'] }]
  ])('reads the types of a package whose exports are %s', (_, exports) => {
    write('node_modules/plain/package.json', JSON.stringify({ exports }));
    write('node_modules/plain/index.d.ts', 'export type Props = { size?: number };\n');
    const file = component("  import type { Props } from 'plain';\n  let { size }: Props = $props();");
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([['size', 'number']]);
  });

  it('reads the types and subpaths of a package whose exports are an empty string, as without exports', () => {
    write('node_modules/plain/package.json', JSON.stringify({ exports: '', types: './types.d.ts' }));
    write('node_modules/plain/types.d.ts', 'export type Props = { size?: number };\n');
    write('node_modules/plain/sub.d.ts', 'export type Sub = { gap?: string };\n');
    const file = component(
      "  import type { Props } from 'plain';\n  import type { Sub } from 'plain/sub';\n  let { size, gap }: Props & Sub = $props();"
    );
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([
      ['size', 'number'],
      ['gap', 'string']
    ]);
  });

  it('reads a package whose package.json is null as one without fields', () => {
    write('node_modules/plain/package.json', 'null');
    write('node_modules/plain/index.d.ts', 'export type Props = { size?: number };\n');
    const file = component("  import type { Props } from 'plain';\n  let { size }: Props = $props();");
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([['size', 'number']]);
  });

  it('reads `pkg/` as the root of the package', () => {
    write('node_modules/plain/package.json', JSON.stringify({ types: './types.d.ts' }));
    write('node_modules/plain/types.d.ts', 'export type Props = { size?: number };\n');
    write('node_modules/@scope/kit/package.json', JSON.stringify({ exports: { '.': { types: './types.d.ts' } } }));
    write('node_modules/@scope/kit/types.d.ts', 'export type Kit = { gap?: string };\n');
    const file = component(
      "  import type { Props } from 'plain/';\n  import type { Kit } from '@scope/kit/';\n  let { size, gap }: Props & Kit = $props();"
    );
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([
      ['size', 'number'],
      ['gap', 'string']
    ]);
  });

  it('reads a subpath from the first file there is of a pattern with an array', () => {
    write('node_modules/plain/package.json', JSON.stringify({ exports: { './*': ['./missing/*.js', './dist/*.js'] } }));
    write('node_modules/plain/dist/card.d.ts', 'export type Props = { size?: number };\n');
    const file = component("  import type { Props } from 'plain/card';\n  let { size }: Props = $props();");
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([['size', 'number']]);
  });

  it('does not read a file of a package that its exports leave out', () => {
    write('node_modules/plain/package.json', JSON.stringify({ exports: { '.': './index.d.ts' } }));
    write('node_modules/plain/hidden.d.ts', 'export type Props = { size?: number };\n');
    const file = component("  import type { Props } from 'plain/hidden';\n  let { size }: Props = $props();");
    const found = read(file)!;
    expect(found.typeName).toBe('Props');
    expect(found.props.map((p) => [p.name, p.type])).toEqual([['size', null]]);
  });

  it('does not read a subpath that its exports block with null, though a shorter pattern matches it', () => {
    write(
      'node_modules/plain/package.json',
      JSON.stringify({ exports: { './*': './dist/*.d.ts', './internal/*': null } })
    );
    write('node_modules/plain/dist/internal/card.d.ts', 'export type Props = { size?: number };\n');
    const file = component("  import type { Props } from 'plain/internal/card';\n  let { size }: Props = $props();");
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([['size', null]]);
  });

  it('reads a package whose name ends in .js', () => {
    write('node_modules/chart.js/package.json', JSON.stringify({ types: './dist/index.d.ts' }));
    write('node_modules/chart.js/dist/index.d.ts', "export * from './types';\n");
    write('node_modules/chart.js/dist/types.d.ts', 'export type ChartProps = { width?: number };\n');
    write('node_modules/map.js/package.json', '{}');
    write('node_modules/map.js/index.d.ts', 'export type MapProps = { zoom?: number };\n');
    const file = component(
      "  import type { ChartProps } from 'chart.js';\n  import type { MapProps } from 'map.js';\n  let { width, zoom }: ChartProps & MapProps = $props();"
    );
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([
      ['width', 'number'],
      ['zoom', 'number']
    ]);
  });

  it('resolves a pattern in exports and an .mjs re-export of a declaration file', () => {
    write(
      'node_modules/kit/package.json',
      JSON.stringify({
        exports: { './*': { types: './dist/*.d.ts' }, './forms/*.js': { types: './dist/forms/*/index.d.mts' } }
      })
    );
    write('node_modules/kit/dist/card.d.ts', 'export type CardProps = { padded?: boolean };\n');
    write('node_modules/kit/dist/forms/field/index.d.mts', "export type { FieldProps } from './props.mjs';\n");
    write('node_modules/kit/dist/forms/field/props.d.mts', 'export type FieldProps = { label?: string };\n');
    const file = component(
      "  import type { CardProps } from 'kit/card';\n  import type { FieldProps } from 'kit/forms/field.js';\n  let { padded, label }: CardProps & FieldProps = $props();"
    );
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([
      ['padded', 'boolean'],
      ['label', 'string']
    ]);
  });

  it('takes an exact entry of exports over a pattern, and the longest pattern that matches', () => {
    write(
      'node_modules/kit/package.json',
      JSON.stringify({
        exports: { './props': './own.d.ts', './icons/*': './icons/*.d.ts', './*': './dist/*.d.ts' }
      })
    );
    write('node_modules/kit/own.d.ts', 'export type Own = { own?: string };\n');
    write('node_modules/kit/dist/props.d.ts', 'export type Own = { own?: never };\n');
    write('node_modules/kit/icons/x.d.ts', 'export type Icon = { icon?: string };\n');
    write('node_modules/kit/dist/icons/x.d.ts', 'export type Icon = { icon?: never };\n');
    write('node_modules/kit/dist/buttons/props.d.ts', 'export type Button = { button?: string };\n');
    const file = component(
      "  import type { Own } from 'kit/props';\n  import type { Icon } from 'kit/icons/x';\n  import type { Button } from 'kit/buttons/props';\n  let { own, icon, button }: Own & Icon & Button = $props();"
    );
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([
      ['own', 'string'],
      ['icon', 'string'],
      ['button', 'string']
    ]);
  });

  it('follows the re-exports of a barrel', () => {
    const button = write('lib/button.ts', 'export type ButtonProps = { label: string };\n');
    const extra = write('lib/extra.ts', 'export type Extra = { hint?: string };\n');
    const inner = write('lib/inner.ts', 'export type Inner = { size: number };\n');
    const index = write(
      'lib/types/index.ts',
      "export type { ButtonProps } from '../button';\nexport * from '../extra';\nexport type { Inner as Sized } from '../inner';\n"
    );
    const file = component(
      "  import type { ButtonProps, Extra, Sized } from './types';\n  let { label, hint, size }: ButtonProps & Extra & Sized = $props();"
    );
    const found = read(file)!;
    expect(found.props.map((p) => [p.name, p.type])).toEqual([
      ['label', 'string'],
      ['hint', 'string'],
      ['size', 'number']
    ]);
    expect(found.typeName).toBeNull();
    expect(found.files.sort()).toEqual(
      [button, extra, inner, index, `${tmp}/lib/types.ts`, `${tmp}/lib/types.d.ts`].sort()
    );
  });

  it('takes through `export *` only a name the file exports, not one it imports for itself', () => {
    write('lib/private.ts', 'export type Props = { wrong: string };\n');
    write('lib/first.ts', "import type { Props } from './private';\nexport type First = Props & { first: boolean };\n");
    write('lib/second.ts', 'export type Props = { right: string };\n');
    write('lib/other.ts', 'export type Other = { other: string };\nexport type Props = { wrong: string };\n');
    write(
      'lib/types/index.ts',
      "export type { Other } from '../other';\nexport * from '../first';\nexport * from '../second';\n"
    );
    const file = component("  import type { Props } from './types';\n  let { right }: Props = $props();");
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([['right', 'string']]);
  });

  it('takes through `export *` a component the file declares', () => {
    write('lib/lib/index.ts', "export * from './button';\n");
    write(
      'lib/lib/button.ts',
      "import type { Component } from 'svelte';\nexport declare const Button: Component<{ label: string }>;\n"
    );
    const file = component(
      "  import type { ComponentProps } from 'svelte';\n  import { Button } from './lib';\n  let { label }: ComponentProps<typeof Button> = $props();"
    );
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([['label', 'string']]);
  });

  it('follows imports seven files deep, `export * as` included, and no further', () => {
    for (let i = 1; i < 8; i++) write(`lib/t${i}.ts`, `export type { Props } from './t${i + 1}';\n`);
    write('lib/t8.ts', 'export type Props = { a: string };\n');
    write('lib/ns.ts', "export * as Far from './t2';\nexport * as Near from './t3';\n");
    const typeName = (from: string, name: string, type = name) =>
      read(component(`  import type { ${name} } from '${from}';\n  let { a }: ${type} = $props();`))!.typeName;
    expect(typeName('./t2', 'Props')).toBeNull();
    expect(typeName('./t1', 'Props')).toBe('Props');
    expect(typeName('./ns', 'Near', 'Near.Props')).toBeNull();
    expect(typeName('./ns', 'Far', 'Far.Props')).toBe('Far.Props');
  });

  it('reads @types/<name> for a package without types of its own, installed or not', () => {
    write('node_modules/untyped/package.json', JSON.stringify({ main: './index.js' }));
    write('node_modules/@types/untyped/package.json', JSON.stringify({ types: './index.d.ts' }));
    write('node_modules/@types/untyped/index.d.ts', 'export type UProps = { u?: number };\n');
    write('node_modules/@types/scope__lib/package.json', '{}');
    write('node_modules/@types/scope__lib/index.d.ts', 'export type SProps = { s?: string };\n');
    const file = component(
      "  import type { UProps } from 'untyped';\n  import type { SProps } from '@scope/lib';\n  let { u, s }: UProps & SProps = $props();"
    );
    const found = read(file)!;
    expect(found.typeName).toBe('UProps, SProps');
    expect(found.props.map((p) => [p.name, p.type])).toEqual([
      ['u', 'number'],
      ['s', 'string']
    ]);
    expect(found.files).toEqual([]);
  });

  it('reads the .d.ts next to main, and a folder subpath of a package without exports', () => {
    write('node_modules/mainonly/package.json', JSON.stringify({ main: 'lib/index.js' }));
    write('node_modules/mainonly/lib/index.d.ts', 'export type MProps = { m?: number };\n');
    write('node_modules/folders/package.json', '{}');
    write('node_modules/folders/sub/index.d.ts', 'export type FProps = { f?: boolean };\n');
    const file = component(
      "  import type { MProps } from 'mainonly';\n  import type { FProps } from 'folders/sub';\n  let { m, f }: MProps & FProps = $props();"
    );
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([
      ['m', 'number'],
      ['f', 'boolean']
    ]);
  });

  it('reads an interface exported as the default', () => {
    write('lib/props.ts', 'export default interface Props {\n  /** d */\n  d: string;\n}\n');
    const file = component("  import type Props from './props';\n  let { d }: Props = $props();");
    const found = read(file)!;
    expect(found.typeName).toBeNull();
    expect(found.props.map((p) => [p.name, p.type, p.description])).toEqual([['d', 'string', 'd']]);
  });

  it('reads a type through a namespace import', () => {
    write('lib/types.ts', 'export type Props = { n: number };\n');
    write('node_modules/ns/package.json', JSON.stringify({ types: './index.d.ts' }));
    write('node_modules/ns/index.d.ts', 'export type Attrs = { title?: string };\n');
    const file = component(
      "  import type * as T from './types';\n  import type * as E from 'ns';\n  interface Props extends T.Props { k: string }\n  let { k, n, title }: Props & E.Attrs = $props();"
    );
    const found = read(file)!;
    expect(found.typeName).toBe('E.Attrs');
    expect(found.props.map((p) => [p.name, p.type])).toEqual([
      ['k', 'string'],
      ['n', 'number'],
      ['title', 'string']
    ]);
  });

  describe('through a Vite alias', () => {
    const aliased = (file: string, alias: { find: string | RegExp; replacement: string }[]) =>
      extractProps(readFileSync(file, 'utf8'), file, { alias, root: tmp })!;

    it("reads a SvelteKit-style `$lib` as the project's own file, not as a package", () => {
      const utils = write(
        'src/lib/utils.ts',
        'export type WithElementRef<T, U extends HTMLElement = HTMLElement> = T & { ref?: U | null };\n'
      );
      const file = component(
        "  import type { WithElementRef } from '$lib/utils.js';\n  let { ref, class: className, children, extra }: WithElementRef<{ class?: string; children?: () => void; /** all of it */ extra: number }, HTMLButtonElement> = $props();"
      );
      const found = aliased(file, [{ find: '$lib', replacement: `${tmp}/src/lib` }]);
      expect(found.typeName).toBeNull();
      expect(found.props.map((p) => [p.name, p.type, p.description])).toEqual([
        ['class', 'string', null],
        ['children', '() => void', null],
        ['extra', 'number', 'all of it'],
        ['ref', 'HTMLButtonElement | null', null]
      ]);
      expect(found.files).toEqual([utils]);
    });

    it('lists every member of an aliased type, as for a relative import', () => {
      write('src/lib/types.ts', 'export type Props = { a: string; b: number };\n');
      const file = component("  import type { Props } from '$lib/types';\n  let { a }: Props = $props();");
      const found = aliased(file, [{ find: '$lib', replacement: `${tmp}/src/lib` }]);
      expect(found.props.map((p) => [p.name, p.type])).toEqual([
        ['a', 'string'],
        ['b', 'number']
      ]);
    });

    it('matches a string on a whole path segment, and the first alias that matches wins', () => {
      write('src/lib/types.ts', 'export type Props = { a: string };\n');
      write('other/types.ts', 'export type Props = { b: string };\n');
      const file = component("  import type { Props } from '$lib/types';\n  let { a }: Props = $props();");
      const found = aliased(file, [
        { find: '$li', replacement: `${tmp}/other` },
        { find: '$lib', replacement: `${tmp}/src/lib` },
        { find: /^\$lib\//, replacement: `${tmp}/other/` }
      ]);
      expect(found.props.map((p) => p.name)).toEqual(['a']);
    });

    it('fills in the groups of a pattern', () => {
      write('src/parts/types.ts', 'export type Props = { a: string };\n');
      const file = component("  import type { Props } from '~/parts/types';\n  let { a }: Props = $props();");
      const found = aliased(file, [{ find: /^~\/(.+)$/, replacement: `${tmp}/src/$1` }]);
      expect(found.props.map((p) => [p.name, p.type])).toEqual([['a', 'string']]);
    });

    it('reads `/src` from the root first, as Vite does, and then as a path', () => {
      write('src/types.ts', 'export type Props = { a: string };\n');
      write('elsewhere/types.ts', 'export type Other = { b: string };\n');
      const file = component(
        "  import type { Props } from '@/types';\n  import type { Other } from 'out/types';\n  let { a, b }: Props & Other = $props();"
      );
      const found = aliased(file, [
        { find: '@', replacement: '/src' },
        { find: 'out', replacement: `${tmp}/elsewhere` }
      ]);
      expect(found.props.map((p) => [p.name, p.type])).toEqual([
        ['a', 'string'],
        ['b', 'string']
      ]);
    });

    it('takes an alias to a package name, or into node_modules, as a package', () => {
      write('node_modules/real/package.json', JSON.stringify({ types: './index.d.ts' }));
      const dts = write('node_modules/real/index.d.ts', 'export type Attrs = { title?: string; lang?: string };\n');
      const file = component(
        "  import type { Attrs } from 'fake';\n  import type { Attrs as Direct } from 'direct';\n  let { title }: Attrs & Direct = $props();"
      );
      const found = aliased(file, [
        { find: 'fake', replacement: 'real' },
        { find: 'direct', replacement: dts }
      ]);
      expect(found.typeName).toBe('Attrs, Direct');
      expect(found.props.map((p) => [p.name, p.type])).toEqual([['title', 'string']]);
      expect(found.files).toEqual([]);
    });

    it('reports the files an alias may point to before they exist', () => {
      const file = component("  import type { Props } from '$lib/types';\n  let { a }: Props = $props();");
      const found = aliased(file, [{ find: '$lib', replacement: `${tmp}/src/lib` }]);
      expect(found.files).toContain(`${tmp}/src/lib/types.ts`);
      expect(found.typeName).toBe('Props');
    });
  });

  describe('through the `imports` of package.json', () => {
    const lib = JSON.stringify({ imports: { '#lib': './src/lib/index.ts', '#lib/*': './src/lib/*' } });

    it("reads SvelteKit's `#lib` as the project's own file, not as a package", () => {
      write('package.json', lib);
      const utils = write('src/lib/utils.ts', 'export type Props = { a: string; b: number };\n');
      const index = write('src/lib/index.ts', 'export type Index = { c: boolean };\n');
      const file = write(
        'src/lib/Button.svelte',
        ts(
          "  import type { Props } from '#lib/utils.js';\n  import type { Index } from '#lib';\n  let { a }: Props & Index = $props();"
        )
      );
      const found = read(file)!;
      expect(found.typeName).toBeNull();
      expect(found.props.map((p) => [p.name, p.type])).toEqual([
        ['a', 'string'],
        ['b', 'number'],
        ['c', 'boolean']
      ]);
      expect(found.files.sort()).toEqual([index, utils].sort());
    });

    it('takes the first target of an array', () => {
      write(
        'package.json',
        JSON.stringify({ imports: { '#types': [{ types: './t.d.ts', default: './t.js' }, './other.js'] } })
      );
      write('t.d.ts', 'export type Local = { a: string };\n');
      const file = component("  import type { Local } from '#types';\n  let { a }: Local = $props();");
      expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([['a', 'string']]);
    });

    it('takes the types condition, or a package the import maps to as a package', () => {
      write(
        'package.json',
        JSON.stringify({ imports: { '#types': { types: './t.d.ts', default: './t.js' }, '#dep': 'dep' } })
      );
      write('t.d.ts', 'export type Local = { a: string };\n');
      write('node_modules/dep/package.json', JSON.stringify({ types: './index.d.ts' }));
      write('node_modules/dep/index.d.ts', 'export type Attrs = { title?: string; lang?: string };\n');
      const file = component(
        "  import type { Local } from '#types';\n  import type { Attrs } from '#dep';\n  let { a, title }: Local & Attrs = $props();"
      );
      const found = read(file)!;
      expect(found.typeName).toBe('Attrs');
      expect(found.props.map((p) => [p.name, p.type])).toEqual([
        ['a', 'string'],
        ['title', 'string']
      ]);
    });

    it('uses the nearest package.json, and names a type it does not map', () => {
      write('package.json', lib);
      write('src/lib/types.ts', 'export type Props = { outer: string };\n');
      const file = component("  import type { Props } from '#lib/types.js';\n  let { a }: Props = $props();");
      for (const manifest of ['{}', '{ "imports": null }']) {
        write('lib/package.json', manifest);
        const found = read(file)!;
        expect(found.typeName).toBe('Props');
        expect(found.props.map((p) => [p.name, p.type])).toEqual([['a', null]]);
      }
    });

    it('names a type when there is no package.json', () => {
      const file = component("  import type { Props } from '#lib/types.js';\n  let { a }: Props = $props();");
      expect(read(file)!.typeName).toBe('Props');
    });

    it('gives way to an alias of the same name', () => {
      write('package.json', lib);
      write('other/types.ts', 'export type Props = { a: string };\n');
      const file = component("  import type { Props } from '#lib/types';\n  let { a }: Props = $props();");
      const found = extractProps(readFileSync(file, 'utf8'), file, {
        alias: [{ find: '#lib', replacement: `${tmp}/other` }]
      })!;
      expect(found.props.map((p) => [p.name, p.type])).toEqual([['a', 'string']]);
    });
  });

  describe('through a namespace re-export', () => {
    it('reads `P.Props` from `export * as P`', () => {
      const p = write('lib/p.ts', 'export type Props = { /** n */ n: number };\n');
      const barrel = write('lib/barrel.ts', "export * as P from './p';\n");
      const file = component("  import type { P } from './barrel';\n  let { n }: P.Props = $props();");
      const found = read(file)!;
      expect(found.typeName).toBeNull();
      expect(found.props.map((x) => [x.name, x.type, x.description])).toEqual([['n', 'number', 'n']]);
      expect(found.files.sort()).toEqual([barrel, p].sort());
    });

    it('follows it through `export *`, a renamed re-export and a nested qualified name', () => {
      write('lib/p.ts', 'export type Inner = { n: number };\nexport type { Inner as Props };\n');
      write('lib/ns.ts', "export * as Q from './p';\n");
      write('lib/star.ts', "export * from './ns';\n");
      write('lib/renamed.ts', "export { Q as P } from './star';\n");
      const file = component(
        "  import type { P } from './renamed';\n  import type * as All from './ns';\n  let { n }: P.Props & All.Q.Inner = $props();"
      );
      const found = read(file)!;
      expect(found.typeName).toBeNull();
      expect(found.props.map((x) => [x.name, x.type])).toEqual([['n', 'number']]);
    });

    it('reads a namespace import that is exported again', () => {
      write('lib/p.ts', 'export type Props = { n: number };\n');
      write('lib/barrel.ts', "import * as P from './p';\nexport { P };\n");
      const file = component("  import type { P } from './barrel';\n  let { n }: P.Props = $props();");
      expect(read(file)!.props.map((x) => [x.name, x.type])).toEqual([['n', 'number']]);
    });

    it('takes a member of a namespace as a value in `ComponentProps<typeof P.Root>`', () => {
      write('lib/Root.svelte', ts('  let { n }: { n: number } = $props();'));
      write('lib/p.ts', "export { default as Root } from './Root.svelte';\n");
      write('lib/barrel.ts', "export * as P from './p';\n");
      const file = component(
        "  import type { ComponentProps } from 'svelte';\n  import { P } from './barrel';\n  let { n }: ComponentProps<typeof P.Root> = $props();"
      );
      expect(read(file)!.props.map((x) => [x.name, x.type])).toEqual([['n', 'number']]);
    });

    it('names what it can not find, and is not lost in a cycle of re-exports', () => {
      write('lib/a.ts', "export * from './b';\nexport * as N from './a';\n");
      write('lib/b.ts', "export * from './a';\n");
      const file = component(
        "  import type { N } from './a';\n  import type { Missing } from './b';\n  let { x }: N.N.N.N.N.N.N.N.Props & N.Props & Missing = $props();"
      );
      const found = read(file)!;
      expect(found.typeName).toBe('N.N.N.N.N.N.N.N.Props, N.Props, Missing');
      expect(found.props.map((x) => [x.name, x.type])).toEqual([['x', null]]);
    });

    it('does not take a type for a namespace', () => {
      write('lib/p.ts', 'export type P = { n: number };\n');
      const file = component("  import type { P } from './p';\n  let { n }: P.n = $props();");
      expect(read(file)!.typeName).toBe('P.n');
    });

    // the layout of bits-ui: a chain of barrels, then the types, then what they are built from
    it('reads `Accordion.TriggerProps` of a package laid out like bits-ui', () => {
      write(
        'node_modules/lib/package.json',
        JSON.stringify({ exports: { '.': { types: './dist/index.d.ts', svelte: './dist/index.js' } } })
      );
      write('node_modules/lib/dist/index.d.ts', 'export { Accordion } from "./bits/index.js";\n');
      write('node_modules/lib/dist/bits/index.d.ts', 'export { Accordion } from "./accordion/index.js";\n');
      write('node_modules/lib/dist/bits/accordion/index.d.ts', 'export * as Accordion from "./exports.js";\n');
      write(
        'node_modules/lib/dist/bits/accordion/exports.d.ts',
        'export type { AccordionTriggerProps as TriggerProps } from "./types.js";\n'
      );
      write(
        'node_modules/lib/dist/bits/accordion/types.d.ts',
        'import type { WithChild } from "../../internal/types.js";\nexport type AccordionTriggerProps = WithChild & { /** the level */ level?: number };\n'
      );
      write(
        'node_modules/lib/dist/internal/types.d.ts',
        'export type WithChild = { /** the ref */ ref?: HTMLElement | null };\n'
      );
      const file = component(
        "  import { Accordion as Primitive } from 'lib';\n  let { ref, level, other }: Primitive.TriggerProps = $props();"
      );
      const found = read(file)!;
      expect(found.typeName).toBe('Primitive.TriggerProps');
      expect(found.props.map((x) => [x.name, x.type, x.description])).toEqual([
        ['ref', 'HTMLElement | null', 'the ref'],
        ['level', 'number', 'the level'],
        ['other', null, null]
      ]);
      expect(found.files).toEqual([]);
    });
  });

  describe("a package's generic types", () => {
    const generics = `export interface Base<T> {
  onclick?: (e: T) => void;
  class?: string;
  hidden?: boolean;
}
export type WithChild<Props = {}, Slots = { _default: never }, Ref = HTMLElement> = Omit<Props, 'child'> & {
  children?: Slots extends { _default: never } ? Snippet : Snippet<[Slots]>;
  ref?: Ref | null;
};
export type Without<T, U> = Omit<T, keyof U>;
`;
    beforeEach(() => {
      write('node_modules/lib/package.json', JSON.stringify({ types: './index.d.ts' }));
    });

    it('take their arguments and defaults, and list only what is destructured', () => {
      write(
        'node_modules/lib/index.d.ts',
        `${generics}export type Props = WithChild<{ /** the way */ orientation?: 'x' | 'y'; child?: string; other?: 1 }>;\n`
      );
      const file = component(
        "  import type { Props, Base } from 'lib';\n  let { orientation, child, children, ref, onclick }: Props & Base<HTMLDivElement> = $props();"
      );
      const found = read(file)!;
      expect(found.typeName).toBe('Props, Base<HTMLDivElement>');
      expect(found.props.map((p) => [p.name, p.type, p.description])).toEqual([
        ['orientation', "'x' | 'y'", 'the way'],
        ['children', 'Snippet', null],
        ['ref', 'HTMLElement | null', null],
        ['onclick', '(e: HTMLDivElement) => void', null],
        ['child', null, null]
      ]);
    });

    it('keep a condition that an argument leaves open', () => {
      write('node_modules/lib/index.d.ts', generics);
      const file = component(
        "  import type { WithChild } from 'lib';\n  let { children }: WithChild<{}, { x: 1 }> = $props();"
      );
      expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([
        ['children', '{ x: 1 } extends { _default: never } ? Snippet : Snippet<[{ x: 1 }]>']
      ]);
    });

    it('take a type of the project as an argument, which is listed in full', () => {
      write('node_modules/lib/index.d.ts', generics);
      const file = component(
        "  import type { WithChild } from 'lib';\n  let { ref }: WithChild<{ mine: string }> = $props();"
      );
      const found = read(file)!;
      expect(found.typeName).toBe('WithChild<{ mine: string }>');
      expect(found.props.map((p) => [p.name, p.type])).toEqual([
        ['mine', 'string'],
        ['ref', 'HTMLElement | null']
      ]);
    });

    it('read `Omit` with `keyof`', () => {
      write(
        'node_modules/lib/index.d.ts',
        `${generics}export type Props = Without<Base<HTMLElement>, { hidden?: string }> & { hidden?: 'own' };\n`
      );
      const file = component("  import type { Props } from 'lib';\n  let { class: c, hidden }: Props = $props();");
      expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([
        ['class', 'string'],
        ['hidden', "'own'"]
      ]);
    });

    // the real layout: `class` is in `svelte/elements`, under the attributes of the library, under its barrels
    it('reach the deepest member of a package laid out like bits-ui', () => {
      write('node_modules/lib/package.json', JSON.stringify({ types: './dist/index.d.ts' }));
      write('node_modules/lib/dist/index.d.ts', 'export { Accordion } from "./bits/index.js";\n');
      write('node_modules/lib/dist/bits/index.d.ts', 'export { Accordion } from "./accordion/index.js";\n');
      write('node_modules/lib/dist/bits/accordion/index.d.ts', 'export * as Accordion from "./exports.js";\n');
      write(
        'node_modules/lib/dist/bits/accordion/exports.d.ts',
        'export type { AccordionTriggerProps as TriggerProps } from "./types.js";\n'
      );
      write(
        'node_modules/lib/dist/bits/accordion/types.d.ts',
        'import type { BitsButton } from "../../attributes.js";\nexport type AccordionTriggerProps = BitsButton;\n'
      );
      write(
        'node_modules/lib/dist/attributes.d.ts',
        'import type { HTMLButtonAttributes } from "elements";\ntype Primitive<T> = Omit<T, "style">;\nexport type BitsButton = Primitive<HTMLButtonAttributes>;\n'
      );
      write('node_modules/elements/package.json', JSON.stringify({ types: './index.d.ts' }));
      write('node_modules/elements/index.d.ts', 'export interface HTMLButtonAttributes { class?: string }\n');
      const file = component(
        "  import { Accordion } from 'lib';\n  let { class: c }: Accordion.TriggerProps = $props();"
      );
      expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([['class', 'string']]);
    });
  });

  describe('a conditional type', () => {
    const conditional = (type: string) =>
      read(
        component(
          `  type Own = { a: string; child?: number };\n  type WithoutChild<T> = ${type};\n  let { a, child }: WithoutChild<Own> = $props();`
        )
      )!;

    it('reads `T extends … ? Omit<T, …> : T` as the `Omit`', () => {
      const found = conditional("T extends { child?: any } ? Omit<T, 'child'> : T");
      expect(found.typeName).toBeNull();
      expect(found.props.map((p) => [p.name, p.type])).toEqual([
        ['a', 'string'],
        ['child', null]
      ]);
    });

    it.each([
      'T extends string ? { b: 1 } : T',
      "T extends string ? Omit<T, 'child'> : { b: 1 }",
      "T extends string ? Omit<{ b: 1 }, 'child'> : T",
      "T extends string ? Pick<T, 'a'> : T",
      'keyof T extends string ? Own : T'
    ])('names any other: %s', (type) => {
      const found = conditional(type);
      expect(found.typeName).toBe(type.replaceAll('T', 'Own'));
      expect(found.props.map((p) => p.type)).toEqual([null, null]);
    });
  });

  it('reads `Omit` with `keyof` of a type of the project, and names it when that type can not be read in full', () => {
    const file = component(
      '  type Base = { a: string; b: number };\n  type Own = { a: 1; [key: `data-${string}`]: unknown };\n  let { b }: Omit<Base, keyof Own> = $props();'
    );
    const found = read(file)!;
    expect(found.typeName).toBeNull();
    expect(found.props.map((p) => [p.name, p.type])).toEqual([['b', 'number']]);
    const open = component(
      '  type Base = { a: string; b: number };\n  type Own = { a: 1 } | { b: 2 };\n  let { b }: Omit<Base, keyof Own> = $props();'
    );
    const named = read(open)!;
    expect(named.typeName).toBe('Omit<Base, keyof Own>');
    expect(named.props.map((p) => [p.name, p.type])).toEqual([['b', null]]);
  });

  it.each([
    ['Pick', 'label, size', ['label', 'size']],
    ['Omit', 'k: own', ['k']]
  ])('names `%s` with `keyof` of a type that has a computed key', (utility, pattern, names) => {
    const file = component(
      `  const k = 'size';\n  type Own = { [k]: string; label: string };\n  type All = { k: number; size: string; label: string };\n  let { ${pattern} }: ${utility}<All, keyof Own> = $props();`
    );
    const found = read(file)!;
    expect(found.typeName).toBe(`${utility}<All, keyof Own>`);
    expect(found.props.map((p) => [p.name, p.type])).toEqual(names.map((name) => [name, null]));
  });

  it('reads `keyof` of a type with a string in brackets as a key', () => {
    const file = component(
      "  type Own = { ['size']: string };\n  type All = { size: string; label: string };\n  let { label }: Omit<All, keyof Own> = $props();"
    );
    expect(read(file)!.props.map((p) => [p.name, p.type])).toEqual([['label', 'string']]);
  });

  it('expands Omit and Pick over a type it reads, and names them over a package type', () => {
    write('lib/types.ts', 'export type Base = { a: string; b?: number; c: boolean };\n');
    const file = component(
      "  import type { Base } from './types';\n  interface Props extends Omit<Base, 'a' | 'c'> {}\n  let { a, b, c, x }: Props & Omit<Base, 'a'> & Pick<{ x: 1; y: 2 }, 'x'> = $props();"
    );
    const found = read(file)!;
    expect(found.typeName).toBeNull();
    expect(found.props.map((p) => [p.name, p.type, p.required])).toEqual([
      ['b', 'number', false],
      ['c', 'boolean', true],
      ['x', '1', true],
      ['a', null, false]
    ]);
    write('node_modules/ui/package.json', JSON.stringify({ types: './index.d.ts' }));
    write('node_modules/ui/index.d.ts', 'export interface Attrs { title?: string; type?: string }\n');
    const pkg = component(
      "  import type { Attrs } from 'ui';\n  let { title, label }: Omit<Attrs, 'type'> & { label: string } = $props();"
    );
    const named = read(pkg)!;
    expect(named.typeName).toBe("Omit<Attrs, 'type'>");
    expect(named.props.map((p) => [p.name, p.type])).toEqual([
      ['label', 'string'],
      ['title', 'string']
    ]);
    const kept = read(
      component("  import type { Attrs } from 'ui';\n  let { title, type }: Omit<Attrs, 'type'> = $props();")
    )!;
    expect(kept.typeName).toBe("Omit<Attrs, 'type'>");
    expect(kept.props.map((p) => [p.name, p.type])).toEqual([
      ['title', 'string'],
      ['type', null]
    ]);
    const picked = read(
      component("  import type { Attrs } from 'ui';\n  let { title, type }: Pick<Attrs, 'type'> = $props();")
    )!;
    expect(picked.typeName).toBe("Pick<Attrs, 'type'>");
    expect(picked.props.map((p) => [p.name, p.type])).toEqual([
      ['type', 'string'],
      ['title', null]
    ]);
  });

  it('types the destructured members of Omit over svelte/elements', () => {
    const file = join(import.meta.dirname, 'A.svelte');
    const found = extractProps(
      ts(
        "  import type { HTMLButtonAttributes } from 'svelte/elements';\n  let { kind, disabled, class: c, ...rest }: Omit<HTMLButtonAttributes, 'type'> & { kind: 'a' } = $props();"
      ),
      file
    )!;
    expect(found.typeName).toBe("Omit<HTMLButtonAttributes, 'type'>");
    expect(found.props.map((p) => [p.name, p.type])).toEqual([
      ['kind', "'a'"],
      ['disabled', 'boolean | undefined | null'],
      ['class', 'ClassValue | undefined | null']
    ]);
    const inherited = extractProps(
      ts(
        "  import type { HTMLAttributes } from 'svelte/elements';\n  interface P extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {\n    title: number;\n  }\n  let { title, children }: P = $props();"
      ),
      file
    )!;
    expect(inherited.props.map((p) => [p.name, p.type])).toEqual([
      ['title', 'number'],
      ['children', 'Snippet']
    ]);
  });

  it('keeps what Omit over a union and a type it reads can list', () => {
    write('lib/types.ts', 'export type Base = { a: string; b?: number };\n');
    const found = read(
      component(
        "  import type { Base } from './types';\n  let { a, b }: Omit<Base & ({ c: 1 } | { d: 2 }), 'a'> = $props();"
      )
    )!;
    expect(found.typeName).toBe("Omit<Base & ({ c: 1 } | { d: 2 }), 'a'>");
    expect(found.props.map((p) => [p.name, p.type])).toEqual([
      ['b', 'number'],
      ['a', null]
    ]);
  });

  it('reads ComponentProps<typeof X> of a component typed with $props() as T', () => {
    write('lib/Field.svelte', ts('  let { label } = $props() as { label: string };'));
    const found = read(
      component(
        "  import type { ComponentProps } from 'svelte';\n  import Field from './Field.svelte';\n  let { label }: ComponentProps<typeof Field> = $props();"
      )
    )!;
    expect(found.props.map((p) => [p.name, p.type])).toEqual([['label', 'string']]);
  });

  it('reads ComponentProps<typeof X> of a source component', () => {
    const field = write(
      'lib/Field.svelte',
      ts("  let { label, size = 'md' }: { /** l */ label: string; size?: 'sm' | 'md' } = $props();")
    );
    const file = component(
      "  import type { ComponentProps } from 'svelte';\n  import Field from './Field.svelte';\n  let { label, size }: ComponentProps<typeof Field> = $props();"
    );
    const found = read(file)!;
    expect(found.typeName).toBeNull();
    expect(found.props.map((p) => [p.name, p.type, p.description])).toEqual([
      ['label', 'string', 'l'],
      ['size', "'sm' | 'md'", null]
    ]);
    expect(found.files).toContain(field);
  });

  it('reads `typeof X` as the props of X only in ComponentProps, and only when X has a component type', () => {
    write('lib/Field.svelte', ts('  let { label }: { label: string } = $props();'));
    write('lib/made.ts', 'export const Made = make();\n');
    const found = read(
      component(
        "  import type { ComponentEvents, ComponentProps } from 'svelte';\n  import Field from './Field.svelte';\n  import { Made } from './made';\n  type Own<T> = { own: T };\n  let { label }: Own<typeof Field> & ComponentEvents<typeof Field> & ComponentProps<typeof Made> = $props();"
      )
    )!;
    expect(found.typeName).toBe('ComponentEvents<typeof Field>, ComponentProps<typeof Made>');
    expect(found.props.map((p) => [p.name, p.type])).toEqual([
      ['own', 'typeof Field'],
      ['label', null]
    ]);
  });

  it('stops at types that refer to each other', () => {
    write('lib/a.ts', "import type { B } from './b';\nexport type A = B & { a: number };\n");
    write('lib/b.ts', "import type { A } from './a';\nexport type B = A & { b: number };\n");
    const file = component("  import type { A } from './a';\n  let { a, b }: A = $props();");
    const found = read(file)!;
    expect(found.props.map((p) => p.name).sort()).toEqual(['a', 'b']);
    expect(found.typeName).toBeNull();
    const interfaces = extractProps(
      ts('  interface A extends B { a: 1 }\n  interface B extends A { b: 1 }\n  let { a }: A = $props();'),
      'I.svelte'
    );
    expect(interfaces?.props.map((p) => p.name)).toEqual(['a', 'b']);
  });
});
