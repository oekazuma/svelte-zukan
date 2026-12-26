import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { Marked, type Token, type Tokens } from 'marked';
import { normalizePath, type Alias } from 'vite';
import type { ZukanProp } from '../types.js';
import { normalizeSource, ownParams, parseSvelte } from './extract.js';
import { findPackage } from './tailwind-load.js';

type Node = { type: string; start: number; end: number } & Record<string, unknown>;

/** the declarations and imports of one file, with its source for slicing text */
type Scope = {
  file: string;
  source: string;
  /** `replaced` gives the text of some nodes inside `n`; `type`, that `n` is a type, where `<` and `>` are brackets */
  text: (n: Node, replaced?: [Node, string][], type?: boolean) => string;
  declarations: Node[];
  /** imported names */
  imports: Map<string, { from: string; name: string }>;
  /** the names a barrel re-exports (`export type { Props } from './button'`), `*` for `export * as P from './p'` */
  reexports: Map<string, { from: string; name: string }>;
  /** the file's own exports, exported name to local name (`export type Props`, `export { Inner as Props }`) */
  exported: Map<string, string>;
  /** the sources of `export * from './button'` */
  stars: string[];
  /** the comments of the file, for `jsdocOf` */
  comments: Comment[];
  /** a file of a package, reached through a bare import such as `svelte/elements` */
  package: boolean;
};

const keyName = (key: Node) => (key.type === 'Identifier' ? (key.name as string) : String(key.value));
const propName = (member: Node) => (member.key && !member.computed ? keyName(member.key as Node) : null);

// Markdown, but HTML as text, as an editor shows it: an installed package's comment would otherwise render as markup
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const jsdoc = new Marked({
  renderer: { html: ({ text }) => escapeHtml(text) },
  // marked takes the text after `<pre>`, `<code>` or `<script>` as already escaped, as in a raw HTML block
  walkTokens: (t) => {
    if (t.type === 'text') t.escaped = false;
  }
});

/**
 * `{@link Foo}`, `{@link Foo text}`, `{@link Foo|text}`, as an editor shows them: a web URL as a link, anything else
 * as a name, so a `javascript:` target never becomes a link
 */
const resolveLinks = (text: string) =>
  text.replace(/\{@link(code|plain)?\s+([^\s|}]+)(?:\s*\|\s*|\s+)?([^}]*)\}/g, (_, kind, target, label) => {
    label = label.trim();
    if (/^https?:\/\//i.test(target)) return `[${label || target}](${target})`;
    if (label) return kind === 'code' ? `\`${label}\`` : label;
    return kind === 'plain' ? target : `\`${target}\``;
  });

/**
 * adds to `code` the lines of the code blocks in `tokens`, which start at line `at`. By line, because a list item's tokens
 * are read from its text without its indentation, so their offsets do not fit the item's source
 */
function codeLines(tokens: Token[], at: number, code: Set<number>) {
  for (const token of tokens) {
    const lines = token.raw.split('\n');
    if (token.type === 'code') lines.forEach((l, i) => l && code.add(at + i));
    else if (token.type === 'list') {
      let line = at;
      for (const item of (token as Tokens.List).items) {
        codeLines(item.tokens, line, code);
        line += item.raw.split('\n').length - 1;
      }
    }
    at += lines.length - 1;
  }
}

/** `text` up to its first block tag: an `@` line in a code block (`@media` in a fence) is code */
function beforeTag(text: string) {
  const code = new Set<number>();
  codeLines(jsdoc.lexer(text), 0, code);
  const lines = text.split('\n');
  const tag = lines.findIndex((l, i) => !code.has(i) && l.trimStart().startsWith('@'));
  return (tag === -1 ? lines : lines.slice(0, tag)).join('\n');
}

type Comment = { type: string; value: string; start: number; end: number };

/**
 * the text of the last `/** … *\/` comment between `from` (the end of the member before, or the start of the list) and
 * `node`, without its stars, up to the first block tag. By position, as TypeScript reads it: Svelte's parser attaches a
 * comment that follows a member on the same line (`a: string, /** b *\/ b: number`) to that member instead
 */
function jsdocOf(node: Node, comments: Comment[], from: number) {
  const comment = comments
    .filter((c) => c.type === 'Block' && c.value.startsWith('*') && c.start >= from && c.end <= node.start)
    .at(-1);
  if (!comment) return null;
  const lines = comment.value
    .slice(1)
    .split('\n')
    // the first line follows `/**` directly, so a `*` there is a star only before a space (`/** * text */`), and
    // otherwise text (`/** **bold** */`)
    .map((l, i) => l.replace(i ? /^\s*\* ?/ : /^\s*\*(\s|$)/, '').trimEnd());
  // a comment without stars is indented as a whole, which Markdown would take for a code block
  const width = Math.min(
    ...lines
      .slice(1)
      .map((l) => l.search(/\S/))
      .filter((w) => w !== -1)
  );
  const text = beforeTag(lines.map((l, i) => (i ? l.slice(width) : l.trimStart())).join('\n'))
    .trim()
    // inline Markdown reads a fence as a code span, which would start with its language (```svelte)
    .replace(/^([ \t]*`{3,})[^`\n]+$/gm, '$1');
  return text ? jsdoc.parseInline(resolveLinks(text), { async: false }) : null;
}

/**
 * the regex literals and template literals in a node, which `collapse` would misread when split around one another; its
 * blocks and class bodies, whose statements need not end in `;` and so must keep their line breaks; and, as nodes without
 * a type or a length, the places where a member of an object type relies on a line break that `collapse` takes away
 */
function verbatimOf(value: unknown, lf: string, out: Node[] = []): Node[] {
  if (Array.isArray(value)) for (const v of value) verbatimOf(v, lf, out);
  else if (value && typeof value === 'object' && typeof (value as Node).type === 'string') {
    const node = value as Node;
    // a string continued with `\` past a line break is one too, for `blockOf`
    if (
      (node.type === 'Literal' && (node.regex || (typeof node.value === 'string' && /\n/.test(node.raw as string)))) ||
      node.type === 'TemplateLiteral'
    )
      out.push(node);
    else {
      // and what is in it too, where `blockOf` finds the strings whose lines it must not dedent
      if (node.type === 'BlockStatement' || node.type === 'ClassBody') out.push(node);
      if (node.type === 'TSTypeLiteral')
        for (const m of (node.members as Node[]).slice(0, -1))
          if (!/[;,]/.test(lf[m.end - 1])) out.push({ type: '', start: m.end, end: m.end });
      for (const [k, v] of Object.entries(node)) if (!k.endsWith('Comments')) verbatimOf(v, lf, out);
    }
  }
  return out;
}

/**
 * a block or literal as written, its lines after the first without the indentation they share, but for those a string
 * goes on to: every line of a string or template literal (a regex has one)
 */
function blockOf(lf: string, block: Node, verbatim: Node[]) {
  let at = block.start;
  const lines = lf
    .slice(block.start, block.end)
    .split('\n')
    .map((text, i) => {
      const start = at;
      at += text.length + 1;
      return {
        text,
        kept:
          !i ||
          verbatim.some(
            (t) =>
              (t.type === 'TemplateLiteral' || (t.type === 'Literal' && !t.regex)) && t.start < start && start < t.end
          )
      };
    });
  const width = Math.min(
    ...lines.filter((l) => !l.kept && l.text.trim()).map((l) => l.text.match(/^[ \t]*/)![0].length)
  );
  return lines.map((l) => (l.kept ? l.text : l.text.slice(width))).join('\n');
}

function scopeOf(file: string, lf: string, body: Node[], comments: Comment[], pkg = false): Scope {
  const imports = new Map<string, { from: string; name: string }>();
  const reexports = new Map<string, { from: string; name: string }>();
  const exported = new Map<string, string>();
  const stars: string[] = [];
  for (const n of body) {
    const from = (n.source as { value: string } | null | undefined)?.value;
    const declaration = n.declaration as Node | null | undefined;
    if (n.type === 'ExportNamedDeclaration') {
      const id = declaration?.id as Node | undefined;
      if (id?.type === 'Identifier') exported.set(id.name as string, id.name as string);
      // `export declare const Button: Component<…>`, which `export *` passes on as well
      if (declaration?.type === 'VariableDeclaration')
        for (const d of declaration.declarations as { id: Node }[])
          if (d.id.type === 'Identifier') exported.set(d.id.name as string, d.id.name as string);
      for (const s of n.specifiers as { local: Node; exported: Node }[])
        if (from === undefined) exported.set(keyName(s.exported), keyName(s.local));
        else reexports.set(keyName(s.exported), { from, name: keyName(s.local) });
    } else if (n.type === 'ExportDefaultDeclaration')
      if (declaration?.type === 'Identifier') exported.set('default', declaration.name as string);
      else if (declaration?.type === 'TSInterfaceDeclaration')
        exported.set('default', (declaration.id as Node).name as string);
    if (from === undefined) continue;
    if (n.type === 'ImportDeclaration') {
      for (const s of n.specifiers as { type: string; imported?: Node; local: Node }[])
        if (s.type === 'ImportSpecifier' && s.imported)
          imports.set(s.local.name as string, { from, name: keyName(s.imported) });
        else if (s.type === 'ImportDefaultSpecifier') imports.set(s.local.name as string, { from, name: 'default' });
        else if (s.type === 'ImportNamespaceSpecifier') imports.set(s.local.name as string, { from, name: '*' });
    } else if (n.type === 'ExportAllDeclaration')
      if (n.exported) reexports.set(keyName(n.exported as Node), { from, name: '*' });
      else stars.push(from);
  }
  // a string keeps its spaces; a `//` comment would swallow what follows once the lines are joined. A type loses the
  // space inside brackets and before a separator, as Prettier prints it; an expression keeps it, as in `a < b`
  const collapse = (s: string, type: boolean) => {
    const out = s.replace(
      /(['"`])(?:\\[\s\S]|(?!\1)[^\\])*\1|(?:\s|\/\/.*|\/\*[\s\S]*?\*\/)+/g,
      (m, quote, at: number) =>
        quote ? m : type && (/[(<[]/.test(s.charAt(at - 1)) || /[)>\],;]/.test(s.charAt(at + m.length))) ? '' : ' '
    );
    // the trailing comma Prettier adds to a broken line now touches the bracket, with no comment left to look past
    return type ? out.replace(/(['"`])(?:\\[\s\S]|(?!\1)[^\\])*\1|,(?=[)>\]])/g, (m, quote) => (quote ? m : '')) : out;
  };
  return {
    file,
    source: lf,
    // a regex or template literal is kept as the parser found it: a `//`, `/*` or quote in it starts neither a comment
    // nor a string
    text: (n, replaced = [], type = false) => {
      let out = '';
      let at = n.start;
      const verbatim = verbatimOf(n, lf);
      const kept = verbatim.map((r): [Node, string | null] => [r, r.type ? null : ';']);
      for (const [r, s] of [...kept, ...replaced].sort((a, b) => a[0].start - b[0].start)) {
        // a type parameter inside a template literal type stays as written, and so does what is inside a block
        if (r.start < at) continue;
        out += collapse(lf.slice(at, r.start), type) + (s ?? blockOf(lf, r, verbatim));
        at = r.end;
      }
      return (out + collapse(lf.slice(at, n.end), type)).trim();
    },
    declarations: body.map((n) =>
      (n.type === 'ExportNamedDeclaration' || n.type === 'ExportDefaultDeclaration') && n.declaration
        ? (n.declaration as Node)
        : n
    ),
    imports,
    reexports,
    exported,
    stars,
    comments,
    package: pkg
  };
}

/** an expression without the TypeScript around it, which Svelte removes, and the outermost type written there */
function unwrap(n: Node | null | undefined) {
  let type: Node | undefined;
  while (n && ['TSAsExpression', 'TSSatisfiesExpression', 'TSTypeAssertion', 'TSNonNullExpression'].includes(n.type)) {
    type ??= n.typeAnnotation as Node | undefined;
    n = n.expression as Node;
  }
  return { value: n, type };
}

/** the type of `let x: T`, or else of `let x = y as T` */
const typeOfDeclarator = (declarator: Node) =>
  (((declarator.id as Node).typeAnnotation as Node | undefined)?.typeAnnotation as Node | undefined) ??
  unwrap(declarator.init as Node | null | undefined).type;

/** `let { … }: Props = $props()`, `let { … } = $props() as Props` */
function isProps(declarator: Node) {
  const init = unwrap(declarator.init as Node | null | undefined).value;
  return (
    init?.type === 'CallExpression' &&
    (init.callee as Node).type === 'Identifier' &&
    (init.callee as Node).name === '$props'
  );
}

/** the keys of `'a' | 'b'`, or null when it is anything else */
function literalKeys(type: Node | undefined): string[] | null {
  if (type?.type === 'TSLiteralType') {
    const value = (type.literal as Node).value;
    return typeof value === 'string' ? [value] : null;
  }
  if (type?.type !== 'TSUnionType') return null;
  const keys = (type.types as Node[]).map(literalKeys);
  return keys.every((k) => k !== null) ? (keys as string[][]).flat() : null;
}

const isFile = (file: string) => existsSync(file) && statSync(file).isFile();

const isRelative = (spec: string) => /^\.\.?(\/|$)/.test(spec);

/** `./props.mjs` is declared by `./props.mts` or `./props.d.mts`, as TypeScript resolves it */
function declarationsOf(file: string): string[] {
  const js = file.match(/^(.*)\.([cm]?)js$/);
  if (js) return [`${js[1]}.${js[2]}ts`, `${js[1]}.d.${js[2]}ts`];
  return /\.[cm]?ts$/.test(file) ? [file] : [];
}

/** the files `./types` may point to, in the order TypeScript with a bundler tries them */
function filesOf(base: string): string[] {
  // svelte-package writes a component's types as `Button.d.svelte.ts` in a directory of their own; before version 4, as
  // `Button.svelte.d.ts` next to a `Button.svelte` without them
  const declared = base.endsWith('.svelte')
    ? [base.replace(/svelte$/, 'd.svelte.ts'), `${base}.ts`, `${base}.d.ts`, base]
    : /\.[cm]?[jt]s$/.test(base)
      ? declarationsOf(base)
      : [`${base}.ts`, `${base}.d.ts`, `${base}/index.ts`, `${base}/index.d.ts`];
  return declared.map(normalizePath);
}

/**
 * the files that may declare a bare import: the `types` condition of the package's `exports`, its `types`, the
 * declaration next to its `main`, or those of `@types/<name>` when the package has none of its own
 */
function packageCandidates(from: string, spec: string): string[] {
  // `pkg/` is the root of the package, as in TypeScript
  const [, name, sub = ''] = spec.match(/^((?:@[^/]+\/)?[^/]+)(\/.+)?\/?$/) ?? [];
  if (!name) return [];
  const dir = findPackage(name, dirname(from));
  const own = dir ? entryOf(dir, sub) : [];
  if (own.some(isFile) || name.startsWith('@types/')) return own;
  const typed = packageCandidates(from, `@types/${name.replace(/^@([^/]+)\//, '$1__')}${sub}`);
  return typed.some(isFile) ? typed : own;
}

/**
 * the targets `path` maps to in a package's `exports` or `imports`; of the patterns (`./*`), the longest prefix wins, as
 * in Node
 */
function mapped(map: Record<string, unknown>, path: string): string[] {
  let entry = map[path];
  let star: string | null = null;
  if (entry === undefined)
    for (const key of Object.keys(map).sort((a, b) => b.indexOf('*') - a.indexOf('*'))) {
      const [prefix, suffix] = key.split('*');
      if (suffix === undefined || !path.startsWith(prefix) || !path.endsWith(suffix)) continue;
      if (path.length < prefix.length + suffix.length) continue;
      entry = map[key];
      star = path.slice(prefix.length, path.length - suffix.length);
      break;
    }
  return targetsOf(entry).map((target) => (star === null ? target : target.replaceAll('*', star)));
}

/** the targets of an entry of `exports` or `imports`, several when it has an array, which lists fallbacks */
function targetsOf(entry: unknown): string[] {
  if (typeof entry === 'string') return [entry];
  if (Array.isArray(entry)) return entry.flatMap(targetsOf);
  if (!entry || typeof entry !== 'object') return [];
  const conditions = entry as Record<string, unknown>;
  return targetsOf(conditions.types ?? conditions.import ?? conditions.default);
}

function entryOf(dir: string, sub: string): string[] {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8')) ?? {};
  } catch {
    return [];
  }
  const exports = manifest.exports;
  // a string, or only conditions, is the root entry
  const map =
    typeof exports === 'string' ||
    (exports && typeof exports === 'object' && !Object.keys(exports).some((k) => k.startsWith('.')))
      ? { '.': exports }
      : exports;
  const path = `.${sub}`;
  const targets = !exports
    ? targetsOf(sub ? path : (manifest.types ?? manifest.typings ?? manifest.main ?? 'index'))
    : typeof map === 'object'
      ? mapped(map, path)
      : [];
  // a workspace package often points at its source `.ts` rather than a built `.d.ts`
  return targets.flatMap((target) => filesOf(resolve(dir, target)));
}

/** `#lib/utils.js` as the `imports` of the nearest `package.json` map it: a path, or a package's name */
function subpathImport(from: string, spec: string) {
  for (let dir = dirname(from); ; dir = dirname(dir)) {
    const manifest = join(dir, 'package.json');
    if (isFile(manifest)) {
      let imports;
      try {
        imports = JSON.parse(readFileSync(manifest, 'utf-8')).imports;
      } catch {
        return spec;
      }
      // only the first, as in Vite
      const [target] = imports && typeof imports === 'object' ? mapped(imports, spec) : [];
      if (target === undefined) return spec;
      return isRelative(target) ? normalizePath(resolve(dir, target)) : target;
    }
    if (dir === dirname(dir)) return spec;
  }
}

/**
 * `spec` as Vite rewrites it: the first entry of `resolve.alias` that matches, a string on whole path segments, or else
 * the `imports` of `package.json`
 */
function aliasOf(spec: string, from: string, alias: Alias[]) {
  const entry = alias.find(({ find }) =>
    typeof find === 'string' ? spec === find || spec.startsWith(`${find}/`) : find.test(spec)
  );
  if (entry) return normalizePath(spec.replace(entry.find, entry.replacement));
  return spec.startsWith('#') ? subpathImport(from, spec) : spec;
}

/** the files `import … from './types'` may point to; `spec` has been through `aliasOf` */
function candidatesOf(from: string, spec: string, root: string) {
  if (!isRelative(spec) && !isAbsolute(spec)) return packageCandidates(from, spec);
  // `.`, `..` and `./dir/` name a folder only, as in TypeScript: never the `dir.ts` next to it
  const filesAt = (base: string) =>
    /(^|\/)\.\.?$|\/$/.test(spec) ? [`${base}/index.ts`, `${base}/index.d.ts`].map(normalizePath) : filesOf(base);
  // `'@': '/src'`: Vite takes a leading slash outside the root for a URL under the root first, and then for a path
  return spec.startsWith('/') && !spec.startsWith(`${root}/`)
    ? [...filesAt(join(root, spec)), ...filesAt(spec)]
    : filesAt(resolve(dirname(from), spec));
}

/** a `.ts` file parses as the module script of a component, which allows its exports */
function readScope(file: string, pkg: boolean): Scope | null {
  const source = normalizeSource(readFileSync(file, 'utf-8'));
  const wrap = (s: string) => `<script module lang="ts">\n${s}\n</script>`;
  const lf = file.endsWith('.svelte') ? source : wrap(source);
  try {
    // a `</script` in a comment or a string would end the wrapping script early; a slash of the same length (U+2215)
    // keeps the offsets, so the types are still sliced from the file as written
    const ast = parseSvelte(file.endsWith('.svelte') ? lf : wrap(source.replace(/<\/(?=script)/gi, '<\u2215')), file);
    return scopeOf(
      file,
      lf,
      [...(ast.module?.content.body ?? []), ...(ast.instance?.content.body ?? [])] as unknown as Node[],
      ast.comments as Comment[],
      pkg
    );
  } catch {
    return null;
  }
}

/**
 * Installed package files by path, across calls: a declaration file such as `svelte/elements` is large, and every
 * component typed with it reads it. They do not change while the dev server runs; an upgrade means a restart.
 */
const packageScopes = new Map<string, Scope | null>();

/**
 * what the type parameters of a declaration stand for: the arguments, read where they are written, with the types
 * being read there (`seen`), so that `W<W<T>>` is not taken for `W` referring to itself
 */
type Bindings = Map<string, { node: Node; scope: Scope; depth: number; bindings: Bindings; seen?: Set<Node> }>;

/** what `T` stands for, when `n` is a bare reference to a bound type parameter */
const paramOf = (n: Node, bindings: Bindings) =>
  n.type === 'TSTypeReference' && !n.typeArguments && (n.typeName as Node).type === 'Identifier'
    ? bindings.get((n.typeName as Node).name as string)
    : undefined;

/** how loosely a type binds: an argument put in a tighter place than it is written needs parentheses */
const looseness: Record<string, number> = {
  TSFunctionType: 0,
  TSConstructorType: 0,
  TSConditionalType: 0,
  TSUnionType: 1,
  TSIntersectionType: 2,
  TSTypeOperator: 3,
  TSArrayType: 4,
  TSIndexedAccessType: 4
};

/** `n` as written, with each bound type parameter replaced by its argument */
function print(scope: Scope, n: Node, bindings: Bindings): string {
  const replaced: [Node, string][] = [];
  const visit = (value: unknown, parent: Node, key: string, bindings: Bindings) => {
    if (Array.isArray(value)) return value.forEach((v) => visit(v, parent, key, bindings));
    if (!value || typeof value !== 'object' || typeof (value as Node).type !== 'string') return;
    const node = value as Node;
    // `{ _default: never }` as the default of `Slots`, in `Slots extends { _default: never } ? Snippet : Snippet<[Slots]>`:
    // nothing to read in a condition that holds whatever it says
    if (node.type === 'TSConditionalType') {
      const check = paramOf(node.checkType as Node, bindings);
      if (check && print(check.scope, check.node, check.bindings) === print(scope, node.extendsType as Node, bindings))
        return void replaced.push([node, print(scope, node.trueType as Node, bindings)]);
    }
    const bound = paramOf(node, bindings);
    if (bound) {
      const text = print(bound.scope, bound.node, bound.bindings);
      const loose = looseness[bound.node.type] ?? 9;
      // `T extends …` takes no function or conditional type unparenthesized, `… extends T ?` no conditional type
      const wrap =
        loose < (looseness[parent.type] ?? -1) ||
        (parent.type === 'TSConditionalType' &&
          ((key === 'checkType' && loose === 0) || (key === 'extendsType' && bound.node.type === 'TSConditionalType')));
      return void replaced.push([node, wrap ? `(${text})` : text]);
    }
    // the leading `|` of a union as Prettier breaks it (`(\n  | 'sm'\n  | 'md'\n)`), and the `&` of an intersection
    const first = (node.types as Node[] | undefined)?.[0];
    if ((node.type === 'TSUnionType' || node.type === 'TSIntersectionType') && first && first.start > node.start)
      replaced.push([{ type: '', start: node.start, end: first.start }, '']);
    const own = ownParams(node);
    if (own.length) bindings = new Map([...bindings].filter(([k]) => !own.includes(k)));
    for (const [k, v] of Object.entries(node)) if (!k.endsWith('Comments')) visit(v, node, k, bindings);
  };
  visit(n, n, '', bindings);
  return scope.text(n, replaced, true);
}

/** whether a conditional type is `T extends … ? Omit<T, …> : T` */
function isOmitOfCheck(type: Node) {
  const nameOf = (n: Node | undefined) =>
    n?.type === 'TSTypeReference' && !n.typeArguments ? ((n.typeName as Node).name as string | undefined) : undefined;
  const check = nameOf(type.checkType as Node);
  const yes = type.trueType as Node;
  return (
    !!check &&
    nameOf(type.falseType as Node) === check &&
    yes.type === 'TSTypeReference' &&
    (yes.typeName as Node).name === 'Omit' &&
    nameOf(((yes.typeArguments as Node | undefined)?.params as Node[] | undefined)?.[0]) === check
  );
}

/** `A.B.C` as its names */
const namesOf = (n: Node): string[] =>
  n.type === 'TSQualifiedName' ? [...namesOf(n.left as Node), (n.right as Node).name as string] : [n.name as string];

/**
 * imports are followed this many files deep; bits-ui takes all of it for the `class` of `Accordion.TriggerProps`: its
 * index, two barrels, the `export * as`, the types, its attributes, and `svelte/elements` under them
 */
const MAX_DEPTH = 7;

/**
 * The props of a Svelte 5 component, read from `let { … }: Type = $props()` or `let { … } = $props() as Type` in its
 * source.
 * `Type` may be a type literal, a type alias or interface declared in the component, or one imported from a relative
 * path (`./types`, `./types.js`, `../types/index.ts`, or another component's `<script module>`) or through `alias`,
 * Vite's `resolve.alias` (`$lib/types`) or the `imports` of `package.json` (`#lib/types`). A type from a package (`svelte/elements`) is named in `typeName`, and of its members only the destructured ones are listed,
 * typed from the package's declaration file when it has one; a type it can not read at all is named the same way.
 * `typeName` joins the names with commas.
 * `files` are the other files read, so that a change to them can refresh the props. `null` when the component
 * declares no props or can not be parsed.
 */
export function extractProps(
  source: string,
  filename: string,
  { alias = [], root = '' }: { alias?: Alias[]; root?: string } = {}
): { props: ZukanProp[]; typeName: string | null; files: string[] } | null {
  const lf = normalizeSource(source);
  let ast;
  try {
    ast = parseSvelte(lf, filename);
  } catch {
    return null;
  }
  const own = scopeOf(
    normalizePath(filename),
    lf,
    [...(ast.module?.content.body ?? []), ...(ast.instance?.content.body ?? [])] as unknown as Node[],
    ast.comments as Comment[]
  );

  const declarator = ((ast.instance?.content.body ?? []) as unknown as Node[])
    .filter((n) => n.type === 'VariableDeclaration')
    .flatMap((n) => n.declarations as Node[])
    .find(isProps);
  if (!declarator) return null;
  const id = declarator.id as Node;

  /** `from`: where the comments that may describe the member start (see `jsdocOf`) */
  const members: { node: Node; scope: Scope; bindings: Bindings; from: number }[] = [];
  const listOf = (list: Node[], start: number, scope: Scope, bindings: Bindings) =>
    list.map((node, i) => ({ node, scope, bindings, from: i ? list[i - 1].end : start }));
  const files = new Set<string>();
  const scopes = new Map<string, Scope | null>();
  /** may repeat: an `Omit` that can not be read takes back the names its type added */
  const typeNames: string[] = [];

  /** a type alias or interface, or with `value` a variable (`declare const Button: Component<…>`) */
  /** the default export of a source component is its `$props()` */
  const declared = (scope: Scope, name: string, value: boolean) =>
    value
      ? scope.declarations
          .flatMap((d) => (d.type === 'VariableDeclaration' ? (d.declarations as Node[]) : []))
          .find((d) =>
            name === 'default' && scope.file.endsWith('.svelte') ? isProps(d) : (d.id as Node).name === name
          )
      : scope.declarations.find(
          (d) =>
            (d.type === 'TSTypeAliasDeclaration' || d.type === 'TSInterfaceDeclaration') && (d.id as Node).name === name
        );

  /**
   * The declaration a name refers to in a scope: its own, or one it imports or re-exports. `via` is how the name
   * reached the scope: written in it (`local`), imported from it by its exported name (`import`), or through
   * `export *` (`star`), which passes on only what that file exports. `rest` are the names after it in `name.rest`,
   * each looked up in the file the one before stands for as a namespace
   */
  function lookup(
    scope: Scope,
    name: string,
    depth: number,
    via: 'local' | 'import' | 'star' = 'local',
    value = false,
    rest: string[] = []
  ): { node: Node; scope: Scope; depth: number } | null {
    const local =
      via === 'local' ? name : via === 'import' ? (scope.exported.get(name) ?? name) : scope.exported.get(name);
    const node = local === undefined ? null : declared(scope, local, value);
    if (node) return rest.length ? null : { node, scope, depth };
    if (depth >= MAX_DEPTH) return null;
    const imported = scope.reexports.get(name) ?? (local === undefined ? undefined : scope.imports.get(local));
    const next = imported ? [{ ...imported, star: false }] : scope.stars.map((from) => ({ from, name, star: true }));
    for (const { from, name: target, star } of next) {
      const spec = aliasOf(from, scope.file, alias);
      const candidates = candidatesOf(scope.file, spec, root);
      const file = candidates.find(isFile);
      const inModules = (file ?? candidates[0] ?? '').includes('/node_modules/');
      // an alias to a path (`$lib`, `#lib`) is the project's own unless it points into `node_modules`
      const pkg = scope.package || (!isRelative(spec) && !isAbsolute(spec)) || (spec !== from && inModules);
      // a workspace package links outside `node_modules`: its files are the project's own, edited while it runs
      const installed = pkg && inModules;
      // even when it does not parse, or is not there yet: fixing it, or creating one that comes before it, should
      // refresh the props
      if (!installed)
        for (const c of file ? candidates.slice(0, candidates.indexOf(file) + 1) : candidates) files.add(c);
      if (!file) continue;
      const cache = installed ? packageScopes : scopes;
      if (!cache.has(file)) cache.set(file, readScope(file, pkg));
      const found = cache.get(file);
      if (!found) continue;
      const result =
        target !== '*'
          ? lookup(found, target, depth + 1, star ? 'star' : 'import', value, rest)
          : rest.length
            ? lookup(found, rest[0], depth + 1, 'import', value, rest.slice(1))
            : null;
      if (result) return result;
    }
    return null;
  }

  /**
   * `depth` counts the files followed to reach `scope`; `seen`, the types being read, stops types that refer to
   * themselves, and only those: a type read again elsewhere (`Omit<A, 'x'> & A`) is read again
   */
  let seen = new Set<Node>();
  /** as written in the project: what a package type refers to inside its own files is behind the name already given */
  const name = (scope: Scope, type: Node, bindings: Bindings) => {
    if (!scope.package) typeNames.push(print(scope, type, bindings));
  };
  function collect(type: Node | undefined, scope: Scope, depth: number, bindings: Bindings = new Map()) {
    if (!type) return;
    if (type.type === 'TSParenthesizedType') collect(type.typeAnnotation as Node, scope, depth, bindings);
    else if (type.type === 'TSTypeLiteral')
      members.push(...listOf(type.members as Node[], type.start, scope, bindings));
    else if (type.type === 'TSIntersectionType')
      for (const t of type.types as Node[]) collect(t, scope, depth, bindings);
    else if (type.type === 'TSTypeReference') {
      const param = paramOf(type, bindings);
      if (param) {
        const outer = seen;
        seen = param.seen ?? seen;
        collect(param.node, param.scope, param.depth, param.bindings);
        seen = outer;
        return;
      }
      const typeName = type.typeName as Node;
      const ref = typeName.type === 'Identifier' ? (typeName.name as string) : null;
      const args = ((type.typeArguments as Node | undefined)?.params as Node[] | undefined) ?? [];
      const [first, second] = args;
      const from = ref === null ? undefined : scope.imports.get(ref);
      // `ComponentProps<typeof Button>`, with `Button` a source component, or declared `Component<Props>` as
      // svelte-package writes it
      const queried = first?.type === 'TSTypeQuery' ? (first.exprName as Node) : null;
      if (
        from?.from === 'svelte' &&
        from.name === 'ComponentProps' &&
        (queried?.type === 'Identifier' || queried?.type === 'TSQualifiedName')
      ) {
        const [head, ...rest] = namesOf(queried);
        const component = lookup(scope, head, depth, 'local', true, rest);
        const t = component && typeOfDeclarator(component.node);
        const callee = (t?.type === 'TSImportType' ? t.qualifier : t?.typeName) as Node | undefined;
        const props =
          component && isProps(component.node)
            ? t
            : callee?.name === 'Component'
              ? ((t!.typeArguments as Node | undefined)?.params as Node[] | undefined)?.[0]
              : undefined;
        if (component && props) {
          if (component.scope.package) name(scope, type, bindings);
          return collect(props, component.scope, component.depth);
        }
      }
      const keys =
        (ref === 'Omit' || ref === 'Pick') && !from && !declared(scope, ref, false) && second
          ? keysOf(second, scope, depth, bindings)
          : null;
      if (keys) {
        const start = members.length;
        const named = typeNames.length;
        collect(first, scope, depth, bindings);
        const picked = members
          .splice(start)
          .filter((m) => (!!m.node.key && keys.includes(keyName(m.node.key as Node))) === (ref === 'Pick'));
        members.push(...picked);
        // with anything under it that is not listed in full (a package type, a union), `Omit<…>` is named as written
        if (typeNames.length === named && picked.every((m) => !m.scope.package)) return;
        typeNames.length = named;
        return name(scope, type, bindings);
      }
      const [head, ...rest] = namesOf(typeName);
      const found = lookup(scope, head, depth, 'local', false, rest);
      if (!found || found.scope.package) name(scope, type, bindings);
      if (!found || seen.has(found.node)) return;
      const bind = (declaration: Node) => {
        const bound: Bindings = new Map();
        const params = ((declaration.typeParameters as Node | undefined)?.params as Node[] | undefined) ?? [];
        const outer = new Set(seen);
        params.forEach((p, i) => {
          const value = args[i]
            ? (paramOf(args[i], bindings) ?? { node: args[i], scope, depth, bindings, seen: outer })
            : p.default
              ? (paramOf(p.default as Node, bound) ?? {
                  node: p.default as Node,
                  scope: found.scope,
                  depth: found.depth,
                  // a default sees only the parameters before it, as in TypeScript: `<T = T>` stays as written
                  bindings: new Map(bound)
                })
              : undefined;
          if (value) bound.set(p.name as string, value);
        });
        return bound;
      };
      if (found.node.type === 'TSTypeAliasDeclaration') {
        const bound = bind(found.node);
        seen.add(found.node);
        collect(found.node.typeAnnotation as Node, found.scope, found.depth, bound);
        seen.delete(found.node);
      } else {
        // the declarations of an interface declared more than once merge, all of their own members before anything
        // they extend, so that a later declaration narrowing an inherited member wins
        const merged = found.scope.declarations.filter(
          (node) => node.type === 'TSInterfaceDeclaration' && (node.id as Node).name === (found.node.id as Node).name
        );
        const bound = new Map(merged.map((node) => [node, bind(node)]));
        // the first declaration or base that has a member is the interface's, even an optional one over a required base:
        // an error TypeScript reports but which keeps it optional, and which `skipLibCheck` hides in a package. A
        // component's own member stays beside a package's, which is listed only when destructured
        const read = new Map<string | null, boolean>();
        const addPart = (add: () => void) => {
          const start = members.length;
          add();
          const part = members.splice(start).filter(({ node, scope }) => {
            const own = read.get(propName(node));
            return own === undefined || (!own && !scope.package);
          });
          for (const { node, scope } of part) {
            const name = propName(node);
            if (name !== null) read.set(name, !scope.package || !!read.get(name));
          }
          members.push(...part);
        };
        for (const node of merged) {
          seen.add(node);
          const body = node.body as Node;
          addPart(() => members.push(...listOf(body.body as Node[], body.start, found.scope, bound.get(node)!)));
        }
        for (const node of merged)
          for (const h of (node.extends as Node[] | undefined) ?? [])
            addPart(() =>
              collect(
                {
                  ...h,
                  type: 'TSTypeReference',
                  typeName: h.expression,
                  typeArguments: h.typeArguments ?? h.typeParameters
                },
                found.scope,
                found.depth,
                bound.get(node)
              )
            );
        for (const node of merged) seen.delete(node);
      }
    }
    // `T extends { child?: any } ? Omit<T, 'child'> : T`: the same members with or without the condition
    else if (type.type === 'TSConditionalType' && isOmitOfCheck(type))
      collect(type.trueType as Node, scope, depth, bindings);
    // a union and the like: the reader gets the type as written
    else name(scope, type, bindings);
  }
  /** the keys of `'a' | 'b'` or of `keyof T`, or null when it is anything else or `T` can not be read in full */
  function keysOf(type: Node, scope: Scope, depth: number, bindings: Bindings): string[] | null {
    const param = paramOf(type, bindings);
    if (param) return keysOf(param.node, param.scope, param.depth, param.bindings);
    if (type.type !== 'TSTypeOperator' || type.operator !== 'keyof') return literalKeys(type);
    const start = members.length;
    const named = typeNames.length;
    collect(type.typeAnnotation as Node, scope, depth, bindings);
    const keyed = members.splice(start).filter((m) => m.node.key);
    // a computed key (`[k]`) is the value of a variable, so which key it is is not known
    const known = keyed.every((m) => !m.node.computed || (m.node.key as Node).type === 'Literal');
    if (known && typeNames.length === named) return keyed.map((m) => keyName(m.node.key as Node));
    typeNames.length = named;
    return null;
  }
  collect(typeOfDeclarator(declarator), own, 0);

  /** a comment on the destructured prop describes it when its type has none, as a package's member mostly does */
  const defaults = new Map<string, { value: string | null; bindable: boolean; description: string | null }>();
  if (id.type === 'ObjectPattern')
    for (const [i, p] of (id.properties as Node[]).entries()) {
      if (p.type !== 'Property' || p.computed) continue;
      const value = p.value as Node;
      let right = value.type === 'AssignmentPattern' ? (value.right as Node) : null;
      const call = unwrap(right).value;
      const bindable =
        call?.type === 'CallExpression' &&
        (call.callee as Node).type === 'Identifier' &&
        (call.callee as Node).name === '$bindable';
      if (bindable) right = ((call!.arguments as Node[])[0] as Node | undefined) ?? null;
      defaults.set(keyName(p.key as Node), {
        value: right ? own.text(right) : null,
        bindable,
        description: jsdocOf(p, own.comments, i ? (id.properties as Node[])[i - 1].end : id.start)
      });
    }

  /** `import('svelte').Snippet` reads as `Snippet`; after `typeof`, `import()` is the value itself */
  const typeText = (scope: Scope, n: Node, bindings: Bindings) =>
    print(scope, n, bindings).replace(/(?<!\btypeof\s+)import\((['"])[^'"]*\1\)\./g, '');
  // the component's own types first, so that they win over a package's member of the same name
  // a name on several sides of an intersection is listed once: the first one read, unless only a later side requires
  // it, which TypeScript makes required. Not a computed intersection of the types: the side as written reads better
  const props: ZukanProp[] = [];
  const listed = new Map<string, { at: number; optional: unknown }>();
  for (const { node: m, scope, bindings, from } of [
    ...members.filter((m) => !m.scope.package),
    ...members.filter((m) => m.scope.package)
  ]) {
    if ((m.type !== 'TSPropertySignature' && m.type !== 'TSMethodSignature') || m.computed) continue;
    const name = keyName(m.key as Node);
    const before = listed.get(name);
    if (before ? !before.optional || m.optional : scope.package && !defaults.has(name)) continue;
    const at = before?.at ?? props.length;
    listed.set(name, { at, optional: m.optional });
    const d = defaults.get(name);
    const annotation = (m.typeAnnotation as Node | undefined)?.typeAnnotation as Node | undefined;
    props[at] = {
      name,
      type:
        m.type === 'TSMethodSignature'
          ? typeText(scope, m, bindings).replace(/[;,]$/, '')
          : annotation
            ? typeText(scope, annotation, bindings)
            : null,
      default: d?.value ?? null,
      required: !m.optional && d?.value == null,
      bindable: d?.bindable ?? false,
      description: jsdocOf(m, scope.comments, from) ?? (before && props[at].description) ?? d?.description ?? null
    };
  }
  for (const [name, d] of defaults)
    if (!listed.has(name))
      props.push({
        name,
        type: null,
        default: d.value,
        required: false,
        bindable: d.bindable,
        description: d.description
      });
  return { props, typeName: typeNames.length ? [...new Set(typeNames)].join(', ') : null, files: [...files] };
}
