import { parse, type AST } from 'svelte/compiler';
import type { ZukanSection } from '../types.js';

type Node = { type: string; start: number; end: number } & Record<string, unknown>;
type Ast = AST.Root;

const isSection = (n: Node, names: ReadonlySet<string>) => n.type === 'Component' && names.has(n.name as string);

function walk(value: unknown, visit: (node: Node) => void) {
  if (Array.isArray(value)) return value.forEach((v) => walk(v, visit));
  if (!value || typeof value !== 'object') return;
  if ('type' in value) visit(value as Node);
  for (const [key, child] of Object.entries(value)) {
    if (key !== 'metadata' && key !== 'parent') walk(child, visit);
  }
}

/**
 * `kept(i)`: line `i` begins inside a string, where its indentation is part of the string. `midLine`: the
 * text starts after other code on its first line, so that line has no indentation to compare
 */
function dedent(text: string, kept: (i: number) => boolean, indent: string, midLine: boolean) {
  const lines = text.split('\n');
  let prefix: string | undefined;
  for (const [i, line] of lines.entries()) {
    if (!line.trim() || kept(i) || (midLine && !i)) continue;
    const lead = line.match(/^[ \t]*/)![0];
    if (prefix === undefined) prefix = lead;
    else {
      let j = 0;
      while (j < prefix.length && prefix[j] === lead[j]) j++;
      prefix = prefix.slice(0, j);
    }
  }
  return lines
    .map((line, i) =>
      kept(i) ? line : !line.trim() ? '' : indent + (midLine && !i ? line.trimStart() : line.slice(prefix!.length))
    )
    .join('\n');
}

/** the names a pattern declares: `x`, `{ a, b: [c] }`, `d = 1`, `...e` */
function patternNames(p: Node | null | undefined, names: string[] = []) {
  if (!p) return names;
  if (p.type === 'Identifier') names.push(p.name as string);
  else if (p.type === 'ObjectPattern')
    for (const prop of p.properties as Node[])
      patternNames((prop.type === 'Property' ? prop.value : prop.argument) as Node, names);
  else if (p.type === 'ArrayPattern') for (const e of p.elements as (Node | null)[]) patternNames(e, names);
  else if (p.type === 'AssignmentPattern') patternNames(p.left as Node, names);
  else if (p.type === 'RestElement') patternNames(p.argument as Node, names);
  return names;
}

function declaredNames(node: Node) {
  if (node.type === 'ImportDeclaration')
    return (node.specifiers as { local: Node }[]).flatMap((s) => patternNames(s.local));
  if (node.type === 'VariableDeclaration')
    return (node.declarations as { id: Node }[]).flatMap((d) => patternNames(d.id));
  return patternNames(node.id as Node);
}

/** the parameter names a node declares for itself: `<V>(v: V) => V`, `{ [K in keyof T]: … }`, `infer U` */
export const ownParams = (n: Node) =>
  [...(((n.typeParameters as Node | undefined)?.params as Node[] | undefined) ?? []), n.typeParameter as Node]
    .filter((p) => p?.type === 'TSTypeParameter')
    .map((p) => p.name as string);

/**
 * the `infer` names of an extends clause. As in TypeScript, those in the clause of a conditional type inside it are that
 * type's own, while those in its branches are not
 */
function inferredIn(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  const n = value as Node;
  if (n.type === 'TSInferType') return ownParams(n);
  return Object.entries(n).flatMap(([key, child]) =>
    key === 'extendsType' && n.type === 'TSConditionalType' ? [] : inferredIn(child)
  );
}

/** the names `node` declares for what is under its `key` */
function namesFor(node: Node, key: string): string[] {
  switch (node.type) {
    case 'EachBlock':
      // `{:else}` does not see the item
      return key === 'expression' || key === 'fallback'
        ? []
        : patternNames(node.context as Node, node.index ? [node.index as string] : []);
    case 'AwaitBlock':
      return key === 'value' || key === 'then'
        ? patternNames(node.value as Node)
        : key === 'error' || key === 'catch'
          ? patternNames(node.error as Node)
          : [];
    case 'SnippetBlock':
      return key === 'expression' ? [] : (node.parameters as Node[]).flatMap((p) => patternNames(p));
    case 'ArrowFunctionExpression':
    case 'FunctionDeclaration':
    case 'TSDeclareFunction':
    case 'TSDeclareMethod':
      return (node.params as Node[]).flatMap((p) => patternNames(p));
    // its own name is for what is inside it, unlike a declaration's
    case 'FunctionExpression':
      return [...patternNames(node.id as Node | null), ...(node.params as Node[]).flatMap((p) => patternNames(p))];
    case 'ClassExpression':
      return patternNames(node.id as Node | null);
    case 'TSFunctionType':
    case 'TSConstructorType':
    case 'TSMethodSignature':
    case 'TSCallSignatureDeclaration':
    case 'TSConstructSignatureDeclaration':
    case 'TSIndexSignature':
      return (node.parameters as Node[]).flatMap((p) => patternNames(p));
    case 'CatchClause':
      return patternNames(node.param as Node);
    case 'ForStatement':
    case 'ForInStatement':
    case 'ForOfStatement': {
      const head = (node.init ?? node.left) as Node | null;
      return head?.type === 'VariableDeclaration' ? declaredNames(head) : [];
    }
  }
  // `let:item` and `let:item={alias}` of an element or a component
  return ((node.attributes as Node[] | undefined) ?? []).flatMap((a) =>
    a.type === 'LetDirective' ? (a.expression ? patternNames(a.expression as Node) : [a.name as string]) : []
  );
}

/**
 * The variables `value` reads. A name the template or a function declares (an `{#each}` item, a snippet parameter,
 * `{@const}`) hides a script variable of the same name under it. A type parameter (`typeParams`) names only a type, so
 * it hides a reference to a type, and `typeof T` or `T` in code still reads the variable.
 */
function identifiersOf(
  value: unknown,
  hidden: ReadonlySet<string> = new Set(),
  names = new Set<string>(),
  typeParams: ReadonlySet<string> = new Set()
) {
  if (Array.isArray(value)) {
    // `{@const}` and a declaration in a block are seen by everything next to them
    const local = (value as (Node | null)[]).flatMap((n) =>
      n?.type === 'ConstTag'
        ? declaredNames(n.declaration as Node)
        : n?.type === 'SnippetBlock'
          ? [(n.expression as Node).name as string]
          : n && ['VariableDeclaration', 'FunctionDeclaration', 'ClassDeclaration'].includes(n.type)
            ? declaredNames(n)
            : []
    );
    const inner = local.length ? new Set([...hidden, ...local]) : hidden;
    for (const v of value) identifiersOf(v, inner, names, typeParams);
    return names;
  }
  if (!value || typeof value !== 'object') return names;
  const n = value as Node;
  const add = (name: string) => {
    if (!hidden.has(name)) names.add(name);
  };
  if (n.type === 'Identifier') add(n.name as string);
  else if (['Component', 'UseDirective', 'TransitionDirective', 'AnimateDirective'].includes(n.type))
    add((n.name as string).split('.')[0]);
  // `style:color` alone reads the variable `color`
  else if (n.type === 'StyleDirective' && n.value === true) add(n.name as string);
  for (const [key, child] of Object.entries(n)) {
    if (key === 'metadata' || key === 'parent') continue;
    if (key === 'typeName' && n.type === 'TSTypeReference' && typeParams.has((child as Node).name as string)) continue;
    // `obj.label`, `{ label: 1 }`, `import { format as fmt }`, `import.meta`, `NS.Type`, `enum E { A }`,
    // `outer: for (…) break outer` and `[x: number]` name no variable
    if (key === 'property' && n.type === 'MemberExpression' && !n.computed) continue;
    // a snippet's name declares it, and the list around it sees that name
    if (key === 'expression' && n.type === 'SnippetBlock') continue;
    if (
      n.type === 'MetaProperty' ||
      (key === 'imported' && n.type === 'ImportSpecifier') ||
      (key === 'right' && n.type === 'TSQualifiedName') ||
      (key === 'id' && n.type === 'TSEnumMember') ||
      (key === 'label' &&
        ['LabeledStatement', 'BreakStatement', 'ContinueStatement', 'TSNamedTupleMember'].includes(n.type))
    )
      continue;
    if (
      key === 'key' &&
      ['Property', 'MethodDefinition', 'PropertyDefinition', 'TSPropertySignature', 'TSMethodSignature'].includes(
        n.type
      ) &&
      !n.computed &&
      !n.shorthand
    )
      continue;
    const local = typeof n.type === 'string' ? namesFor(n, key) : [];
    // `infer U` is seen only by the branch taken when it matched, not by the rest of its own clause
    const params = [
      ...ownParams(n),
      ...(n.type === 'TSConditionalType' && key === 'trueType' ? inferredIn(n.extendsType) : [])
    ];
    identifiersOf(
      child,
      local.length ? new Set([...hidden, ...local]) : hidden,
      names,
      params.length ? new Set([...typeParams, ...params]) : typeParams
    );
  }
  return names;
}

const RUNE_NAMES = new Set(['state', 'derived', 'effect', 'props', 'bindable', 'inspect', 'host']);

/** `let x = $state(0)`, `$derived.by(...)`, `$props()` */
function isRuneDeclaration(node: Node) {
  if (node.type !== 'VariableDeclaration') return false;
  return (node.declarations as { init: Node | null }[]).every(({ init }) => {
    let callee = init?.type === 'CallExpression' ? (init.callee as Node) : null;
    if (callee?.type === 'MemberExpression') callee = callee.object as Node;
    return callee?.type === 'Identifier' && (callee.name as string).startsWith('$');
  });
}

// `import { Section as Example } from 'svelte-zukan'` names the tag `Example`, `import * as Z` names it `Z.Section`
function sectionNames(ast: Ast) {
  const names = new Set<string>();
  for (const n of [...(ast.module?.content.body ?? []), ...(ast.instance?.content.body ?? [])] as unknown as Node[]) {
    if (n.type !== 'ImportDeclaration' || (n.source as { value: string }).value !== 'svelte-zukan') continue;
    // `import { 'Section' as X }` names it with a string literal
    for (const s of n.specifiers as { type: string; imported?: Node; local: Node }[])
      if (s.type === 'ImportSpecifier' && (s.imported?.name ?? s.imported?.value) === 'Section')
        names.add(s.local.name as string);
      else if (s.type === 'ImportNamespaceSpecifier') names.add(`${s.local.name}.Section`);
  }
  return names.size ? names : new Set(['Section']);
}

function scriptTagOf(script: { attributes: unknown[] } | null | undefined, module: boolean, source: string) {
  // as written: `generics='T extends "a"'` can not be put back in double quotes
  const attr = (name: string) => {
    const a = (script?.attributes as Node[] | undefined)?.find((a) => a.name === name);
    return a ? ` ${source.slice(a.start, a.end)}` : '';
  };
  return `<script${module ? ' module' : ''}${attr('lang')}${attr('generics')}>`;
}

/** the names the `generics` of a script tag read, such as `Item` of `T extends Item` */
function genericsUses(script: { attributes: unknown[] } | null | undefined) {
  const value = (script?.attributes as Node[] | undefined)?.find((a) => a.name === 'generics')?.value;
  if (!Array.isArray(value)) return [];
  // Svelte keeps the attribute as text, and does not check that it parses
  try {
    const alias = parse(`<script lang="ts">type _<${(value[0] as Node).data}> = 0;</script>`, { modern: true })
      .instance!.content.body[0] as unknown as Node;
    return [...identifiersOf(alias.typeParameters, undefined, undefined, new Set(ownParams(alias)))];
  } catch {
    return [];
  }
}

function lineOf(source: string, pos: number) {
  return source.slice(0, pos).split('\n').length;
}

function sectionsFrom(ast: Ast, source: string, filename: string): ZukanSection[] {
  const fail = (pos: number, message: string): never => {
    throw new Error(`${filename}:${lineOf(source, pos)} ${message}`);
  };
  const names = sectionNames(ast);
  const top = (ast.fragment.nodes as unknown as Node[]).filter((n) => isSection(n, names));
  const topSet = new Set<Node>(top);
  const hint = `(if this is your own component named "Section", import it under another name)`;
  walk(
    top.map((s) => s.fragment),
    (n) => {
      if (isSection(n, names)) fail(n.start, `<${n.name}> must not be nested ${hint}`);
    }
  );
  walk(ast.fragment.nodes, (n) => {
    if (isSection(n, names) && !topSet.has(n))
      fail(n.start, `<${n.name}> must be at the top level of the file ${hint}`);
  });
  if (!top.length) return [];

  // a template literal, a string continued with `\` past a line break and an attribute's text, whose next line's
  // indentation is in the string
  const strings: Node[] = [];
  walk([ast.module, ast.instance, ast.fragment], (n) => {
    if (n.type === 'TemplateElement' || (n.type === 'Literal' && typeof n.value === 'string')) strings.push(n);
    else if ((n.type === 'Attribute' || n.type === 'StyleDirective') && Array.isArray(n.value))
      strings.push(...(n.value as Node[]).filter((v) => v.type === 'Text'));
  });
  const lineStartOf = (pos: number) => source.lastIndexOf('\n', pos - 1) + 1;
  /**
   * `source.slice(start, end)` dedented, except the lines a line break in a string starts; from the start of the line
   * when only indentation precedes `start` there
   */
  const codeOf = (start: number, end: number, indent = '') => {
    const midLine = !!source.slice(lineStartOf(start), start).trim();
    if (!midLine) start = lineStartOf(start);
    const breaks = [...source.slice(start, end).matchAll(/\n/g)].map((m) => start + m.index);
    const kept = (i: number) => i > 0 && strings.some((q) => q.start <= breaks[i - 1] && breaks[i - 1] < q.end);
    return dedent(source.slice(start, end), kept, indent, midLine);
  };
  const scriptDefs = (script: typeof ast.instance, kind: 'module' | 'script') => {
    // a tab-indented script gets tabs in the code view too, never spaces mixed with its own tabs. The `*` lines of a
    // comment are indented by a space even in such a script
    const content = script?.content as unknown as Node | undefined;
    const lead = content && source.slice(content.start, content.end).match(/^[ \t]+(?=[^\s*])/m)?.[0];
    const indent = lead?.startsWith('\t') ? '\t' : '  ';
    const tagUses = genericsUses(script);
    return ((script?.content.body ?? []) as unknown as Node[])
      .filter(
        (n) =>
          (n.type === 'ExportNamedDeclaration' && n.declaration) ||
          [
            'ImportDeclaration',
            'VariableDeclaration',
            'FunctionDeclaration',
            'TSDeclareFunction',
            'ClassDeclaration',
            'TSTypeAliasDeclaration',
            'TSInterfaceDeclaration',
            'TSEnumDeclaration'
          ].includes(n.type)
      )
      .map((node) => ({
        kind,
        names: declaredNames((node.type === 'ExportNamedDeclaration' ? node.declaration : node) as Node),
        // as Svelte decides: `$state` is a store only when `state` is not itself declared with a rune, while `$s` is a
        // store whatever `s` is declared with
        store: (name: string) =>
          !RUNE_NAMES.has(name) ||
          !isRuneDeclaration((node.type === 'ExportNamedDeclaration' ? node.declaration : node) as Node),
        // a block shows its tag, so each definition in it needs what the tag reads
        uses: new Set([...tagUses, ...identifiersOf(node)]),
        text: codeOf(node.start, node.end, indent)
      }));
  };
  const snippetDefs = (ast.fragment.nodes as unknown as Node[])
    .filter((n) => n.type === 'SnippetBlock')
    .map((node) => ({
      kind: 'snippet' as const,
      names: [(node.expression as { name: string }).name],
      store: () => false,
      uses: identifiersOf(node),
      text: codeOf(node.start, node.end)
    }));
  const defs = [...scriptDefs(ast.module, 'module'), ...scriptDefs(ast.instance, 'script'), ...snippetDefs];
  const moduleTag = scriptTagOf(ast.module, true, source);
  const scriptTag = scriptTagOf(ast.instance, false, source);
  const block = (tag: string, list: typeof defs) =>
    list.length ? `${tag}\n${list.map((d) => d.text).join('\n')}\n</script>` : '';

  const titles = new Set<string>();
  return top.map((section) => {
    const name = section.name as string;
    const attr = (section.attributes as Node[]).find((a) => a.name === 'title');
    const value = attr?.value as Node[] | true | undefined;
    if (!attr) fail(section.start, `<${name}> needs a title`);
    // `title` alone (value `true`) and `title=""` (no Text node) are both empty
    if (value === true || (Array.isArray(value) && !value.length))
      fail(section.start, `<${name}> title must not be empty`);
    if (!Array.isArray(value) || value.length !== 1 || value[0].type !== 'Text')
      fail(section.start, `<${name}> title must be a static string`);
    const title = (value as unknown as { data: string }[])[0].data;
    if (!title.trim()) fail(section.start, `<${name}> title must not be empty`);
    if (titles.has(title)) fail(section.start, `duplicate <${name}> title "${title}"`);
    titles.add(title);

    const nodes = (section.fragment as { nodes: Node[] }).nodes;
    const end = nodes.at(-1)?.end ?? 0;
    const body = nodes.length
      ? codeOf(nodes[0].start + source.slice(nodes[0].start, end).match(/^(?:[ \t]*\n)*/)![0].length, end).trimEnd()
      : '';

    const refs = identifiersOf(nodes);
    const used = new Set<(typeof defs)[number]>();
    for (let grew = true; grew;) {
      grew = false;
      for (const def of defs) {
        if (used.has(def) || !def.names.some((n) => refs.has(n) || (def.store(n) && refs.has('$' + n)))) continue;
        used.add(def);
        def.uses.forEach((n) => refs.add(n));
        grew = true;
      }
    }
    const usedOf = (kind: (typeof defs)[number]['kind']) => defs.filter((d) => d.kind === kind && used.has(d));
    const snippets = usedOf('snippet').map((d) => d.text);
    const code = [block(moduleTag, usedOf('module')), block(scriptTag, usedOf('script')), ...snippets, body]
      .filter(Boolean)
      .join('\n\n');
    return { title, code };
  });
}

/**
 * `parse` drops one leading byte order mark and reports offsets into the rest, so none may be left for it to drop.
 * Windows checkouts are often CRLF; the code view joins its parts with \n.
 */
export const normalizeSource = (source: string) => source.replace(/^\uFEFF+/, '').replace(/\r\n?/g, '\n');

/**
 * Runs before vite-plugin-svelte preprocesses the file, so a `<style>` that does not parse as CSS (e.g. SCSS) is
 * retried with its contents blanked out. Same length, newlines kept: offsets and line numbers still point into
 * `source`. Comments and `<script>` are matched in the same pass and left alone, so a `<style>` written inside them
 * does not start a style block. As in Svelte, `<Style>` is a component, and a self-closing tag has no content. Only a
 * retry, because the regex would also pair a `<style>` in an attribute or an expression with the file's real `</style>`.
 */
export function parseSvelte(source: string, filename: string): Ast {
  try {
    return parse(source, { modern: true, filename });
  } catch {
    return parse(
      source.replace(
        /<!--[\s\S]*?-->|<script(?=[\s>])[^>]*(?<!\/)>[\s\S]*?<\/script\s*>|(<style(?=[\s>])[^>]*(?<!\/)>)([\s\S]*?)(<\/style\s*>)/g,
        (match, open?: string, css?: string, close?: string) =>
          open === undefined ? match : open + css!.replace(/[^\r\n]/g, ' ') + close
      ),
      { modern: true, filename }
    );
  }
}

function parseZukan(source: string, filename: string): Ast {
  try {
    return parseSvelte(source, filename);
  } catch (e) {
    throw new Error(
      `svelte-zukan: could not parse ${filename} (catalog files must be plain Svelte markup; preprocessor languages are only supported inside <style>): ${(e as Error).message}`,
      { cause: e }
    );
  }
}

export function extractSections(source: string, filename: string): ZukanSection[] {
  const lf = normalizeSource(source);
  return sectionsFrom(parseZukan(lf, filename), lf, filename);
}
