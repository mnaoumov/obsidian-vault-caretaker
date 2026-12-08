import type { Nodes } from 'mdast';
import type { ReferenceLinkCache } from 'obsidian';

import { editMarkdown } from '@mnaoumov/obsidian-markdown-parser/mdast';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

/**
Unwraps reference use sites through the Obsidian Markdown tree, preserving inline formatting and code, and removes the
definition. Obsidian comments are read as comments, so a use site hidden in one is left as written.
*/
export function removeReference(content: string, definition: ReferenceLinkCache): string {
  const identifier = normalizeIdentifier(definition.id);
  return editMarkdown(content, (tree, editor) => {
    function visit(node: Nodes): void {
      if ((node.type === 'linkReference' || node.type === 'imageReference') && normalizeIdentifier(node.identifier) === identifier) {
        const position = ensureNonNullable(node.position);
        const start = ensureNonNullable(position.start.offset);
        const end = ensureNonNullable(position.end.offset);
        let text = node.type === 'imageReference' ? node.alt ?? '' : '';
        if (node.type === 'linkReference') {
          const first = node.children.at(0)?.position?.start.offset;
          const last = node.children.at(-1)?.position?.end.offset;
          text = first === undefined || last === undefined ? '' : content.slice(first, last);
        }
        editor.replaceRange(start, end, text);
        return;
      }
      if ('children' in node) {
        for (const child of node.children) {
          visit(child);
        }
      }
    }
    visit(tree);
    editor.replaceRange(definition.position.start.offset, definition.position.end.offset, '');
  });
}

function normalizeIdentifier(identifier: string): string {
  return identifier.trim().replaceAll(/\s+/gu, ' ').toLowerCase();
}
