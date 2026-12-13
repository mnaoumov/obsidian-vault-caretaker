import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

describe('Code that is closed although a plain scan sees open backticks', () => {
  it('matches what Obsidian renders as code, and reports only the stray backtick', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil }, obsidianModule: { Component, MarkdownRenderer } }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const content = [
          'Path `F:\\` and `\\` here.',
          '',
          'Text <!-- a ` b --> more.',
          '',
          '<!--',
          '` hidden',
          '',
          '` hidden',
          '-->',
          '',
          '1. Step',
          '',
          '    ```js',
          '    a',
          '',
          '    b',
          '    ```',
          '',
          '> ```',
          '> q',
          '>',
          '> r',
          '> ```',
          '',
          'Text',
          '',
          '    indented ` code',
          '',
          'Stray ` tick.',
          ''
        ].join('\n');
        const file = await app.vault.create('syntax-closed-code.md', content);
        const component = new Component();
        component.load();
        try {
          function syntaxProblems(): string[] {
            return (plugin.linkEngine?.getProblems(file.path) ?? []).flatMap((problem) => problem.syntax ?? [])
              .map((syntax) => `${syntax.code}:${String(syntax.position.start.line)}`);
          }
          await waitUntil({ predicate: () => syntaxProblems().length > 0, timeoutInMilliseconds: 8000 });
          const el = createDiv();
          await MarkdownRenderer.render(app, content, el, file.path, component);
          return {
            blocks: Array.from(el.querySelectorAll(':scope pre > code'), (code) => code.textContent.trim()),
            problems: syntaxProblems(),
            spans: Array.from(el.querySelectorAll(':scope :not(pre) > code'), (code) => code.textContent)
          };
        } finally {
          component.unload();
          await app.vault.delete(file);
        }
      }
    });
    // A backslash inside a code span is literal, an HTML comment hides its backticks, and a fence inside a list item or
    // a quote, like an indented block, is code.
    expect(result.spans).toEqual(['F:\\', '\\']);
    expect(result.blocks).toEqual(['a\n\nb', 'q\n\nr', 'indented ` code']);
    expect(result.problems).toEqual(['unclosed-code-span:28']);
  });
});
