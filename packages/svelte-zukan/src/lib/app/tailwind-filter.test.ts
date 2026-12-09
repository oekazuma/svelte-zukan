import { describe, expect, it } from 'vitest';
import { countTokens, filterVariables, groupVariables } from './tailwind-filter.js';

describe('groupVariables', () => {
  it('groups by namespace in Tailwind order, the longest namespace first, unknown ones last', () => {
    const groups = groupVariables(
      [
        ['--text-shadow-sm', 'x'],
        ['--font-weight-bold', '700'],
        ['--spacing', '0.25rem'],
        ['--color-red-500', 'red'],
        ['--brand', 'x'],
        ['--font-sans', 'x'],
        ['--text-sm', 'x'],
        ['--color-white', '#fff']
      ],
      null
    );
    expect(groups.map((g) => [g.title, g.variables.map(([name]) => name)])).toEqual([
      ['--color-*', ['--color-red-500', '--color-white']],
      ['--font-*', ['--font-sans']],
      ['--text-*', ['--text-sm']],
      ['--font-weight-*', ['--font-weight-bold']],
      ['--spacing', ['--spacing']],
      ['--text-shadow-*', ['--text-shadow-sm']],
      [null, ['--brand']]
    ]);
  });

  it('knows every namespace of Tailwind CSS theme', () => {
    const namespaces = [
      'color',
      'font',
      'text',
      'font-weight',
      'tracking',
      'leading',
      'breakpoint',
      'container',
      'spacing',
      'radius',
      'shadow',
      'inset-shadow',
      'drop-shadow',
      'text-shadow',
      'blur',
      'perspective',
      'aspect',
      'ease',
      'animate',
      'default'
    ];
    const variables = [...namespaces].reverse().map((ns): [string, string] => [`--${ns}-x`, 'x']);
    expect(groupVariables(variables, null).map((g) => g.title)).toEqual(
      namespaces.map((ns) => (ns === 'spacing' ? '--spacing' : `--${ns}-*`))
    );
  });

  it('reads the namespace after the prefix', () => {
    expect(
      groupVariables(
        [
          ['--tw-color-red-500', 'red'],
          ['--color-x', 'x']
        ],
        'tw'
      ).map((g) => g.title)
    ).toEqual(['--tw-color-*', null]);
  });
});

describe('filterVariables', () => {
  it('matches a name or a value, ignoring case and the spaces around the query', () => {
    const variables = { '--color-red': 'red', '--spacing': '0.25rem' };
    expect(filterVariables(variables, ' RED ')).toEqual([['--color-red', 'red']]);
    expect(filterVariables(variables, '0.25')).toEqual([['--spacing', '0.25rem']]);
    expect(filterVariables(variables, '  ')).toEqual(Object.entries(variables));
  });
});

describe('countTokens', () => {
  it('counts a token that two categories list once', () => {
    const p4 = { class: 'p-4', cssVariable: null, value: '1rem' };
    expect(
      countTokens([
        { id: 'spacing', title: 'Spacing', tokens: [{ class: null, cssVariable: '--spacing', value: '0.25rem' }, p4] },
        { id: 'padding', title: 'Padding', tokens: [p4, { class: 'p-5', cssVariable: null, value: '1.25rem' }] }
      ])
    ).toBe(3);
  });
});
