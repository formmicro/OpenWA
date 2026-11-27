import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import ts from 'typescript';
import { decl, readAllSheets, type Rule } from './test-helpers/css-rules.ts';

// The brand colour is a theme's choice, so nothing may assume which one it is. What reads on a brand fill depends on
// it (dark text on a light brand, white on a deep one), so that text is --primary-foreground, restated by whoever
// changes --primary. A colour of the brand is written as a token, and the brand does not say that something works:
// that is --success.

const SRC = dirname(fileURLToPath(import.meta.url));
const APP_CSS = readFileSync(join(SRC, 'App.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const sheets = readAllSheets();

const BRAND_FILL = /^var\(--primary(?:-hover)?\)$/;
// Fills that never hold text or an icon: progress bars and the track of a switch.
const BARE_FILLS = /(?:-progress-fill|-progress-bar|\.toggle-slider)$/;

const fillOf = (rule: Rule): string => decl(rule.body, 'background') ?? decl(rule.body, 'background-color') ?? '';

// The colour a selector draws in: its own rule's, else that of the rule it refines, so a hover rule that only repaints
// the fill is paired with the colour its base rule sets.
function colourOf(rules: Rule[], selector: string): string | undefined {
  let at = selector;
  while (at && !/\s$/.test(at)) {
    for (const rule of rules) {
      const colour = rule.selectors.includes(at) ? decl(rule.body, 'color') : undefined;
      if (colour) return colour;
    }
    const base = at.replace(/(?:\.[\w-]+|:[\w-]+(?:\([^)]*\))?)$/, '');
    if (base === at) break;
    at = base;
  }
  return undefined;
}

test('text on a brand fill is drawn in --primary-foreground', () => {
  let checked = 0;
  const offenders: string[] = [];
  for (const [file, rules] of sheets) {
    for (const rule of rules.filter(r => BRAND_FILL.test(fillOf(r)))) {
      for (const selector of rule.selectors.filter(s => !BARE_FILLS.test(s))) {
        checked++;
        const colour = colourOf(rules, selector);
        if (colour !== 'var(--primary-foreground)') offenders.push(`${file}: ${selector} draws ${colour ?? 'nothing'}`);
      }
    }
  }
  assert.ok(checked > 15, `the scan saw ${checked} brand fills`);
  assert.deepEqual(offenders, []);
});

test('an inline style that fills with the brand draws in --primary-foreground', () => {
  const sources = (readdirSync(SRC, { recursive: true }) as string[]).filter(f => f.endsWith('.tsx'));
  let checked = 0;
  const offenders: string[] = [];
  for (const name of sources) {
    const text = readFileSync(join(SRC, name), 'utf8');
    const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const walk = (node: ts.Node): void => {
      if (ts.isObjectLiteralExpression(node)) {
        const values: Record<string, string> = {};
        for (const p of node.properties) {
          if (ts.isPropertyAssignment(p) && ts.isStringLiteralLike(p.initializer))
            values[p.name.getText(file)] = p.initializer.text;
        }
        if (BRAND_FILL.test(values.backgroundColor ?? values.background ?? '')) {
          checked++;
          if (values.color !== 'var(--primary-foreground)')
            offenders.push(`${name}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`);
        }
      }
      ts.forEachChild(node, walk);
    };
    walk(file);
  }
  assert.ok(checked > 0, 'the scan saw no inline brand fill');
  assert.deepEqual(offenders, []);
});

const blockAfter = (anchor: string): string => {
  const from = APP_CSS.indexOf(anchor);
  assert.notEqual(from, -1, `App.css no longer contains "${anchor}"`);
  return APP_CSS.slice(from, APP_CSS.indexOf('}', from));
};
const LIGHT = blockAfter(':root {');
const THEMES = [':root {', "[data-theme='dark'] {", ":root:not([data-theme='light']) {"];
// A token as a theme resolves it: its own block's declaration, else the light one, following var() aliases in the
// same theme, as the cascade does on the root element.
const token = (block: string, name: string): string => {
  const find = (css: string) => [...css.matchAll(new RegExp(`(?:^|[;{])\\s*${name}:\\s*([^;]+);`, 'g'))].at(-1)?.[1];
  const raw = (find(block) ?? find(LIGHT))?.trim();
  assert.ok(raw, `${name} is not set`);
  const alias = /^var\((--[\w-]+)\)$/.exec(raw);
  return alias ? token(block, alias[1]) : raw;
};
const rgb = (hex: string): number[] => {
  assert.match(hex, /^#[0-9a-f]{6}$/i, `${hex} is not a six-digit hex colour`);
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
};
const luminance = (c: number[]): number => {
  const [r, g, b] = c.map(v => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: number[], b: number[]): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('--primary-foreground clears 4.5:1 on the brand fill and its hover in every theme', () => {
  for (const anchor of THEMES) {
    const block = blockAfter(anchor);
    for (const fill of ['--primary', '--primary-hover']) {
      const ratio = contrast(rgb(token(block, '--primary-foreground')), rgb(token(block, fill)));
      assert.ok(ratio >= 4.5, `${anchor} --primary-foreground on ${fill} is ${ratio.toFixed(2)}:1`);
    }
  }
});

test('no stylesheet writes a brand colour as a literal outside the token definitions', () => {
  const literals = THEMES.flatMap(anchor => {
    const block = blockAfter(anchor);
    return ['--primary', '--primary-hover'].flatMap(name => {
      const hex = token(block, name);
      return [hex, `rgba?\\(\\s*${rgb(hex).join('[,\\s]+')}\\b`];
    });
  });
  const written = new RegExp(literals.join('|'), 'i');
  const offenders: string[] = [];
  for (const [file, rules] of sheets) {
    for (const rule of rules) {
      // A custom property is where a colour is defined; everything else reads one.
      const reads = rule.body.replace(/(^|;)\s*--[\w-]+\s*:[^;]*/g, '$1');
      if (written.test(reads)) offenders.push(`${file}: ${rule.selectors.join(', ')}`);
    }
  }
  assert.deepEqual(offenders, []);
});

const SAYS_IT_WORKS =
  /\.(?:connected|ready|success|completed|registered)(?![\w-])|\.(?:status-badge|toggle-status)\.active(?![\w-])|\.pi-badge\.on(?![\w-])/;

test('a state that says something works is not drawn in the brand colour', () => {
  let checked = 0;
  const offenders: string[] = [];
  for (const [file, rules] of sheets) {
    for (const rule of rules) {
      for (const selector of rule.selectors.filter(s => SAYS_IT_WORKS.test(s))) {
        checked++;
        if (/var\(--primary(?:-[a-z]+)?\)/.test(rule.body)) offenders.push(`${file}: ${selector}`);
      }
    }
  }
  assert.ok(checked > 10, `the scan saw ${checked} state rules`);
  assert.deepEqual(offenders, []);
});
