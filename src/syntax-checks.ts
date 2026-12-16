import type {
  Loc,
  Pos
} from 'obsidian';
import type {
  Document,
  Node,
  YAMLError
} from 'yaml';

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import {
  isMap,
  isNode,
  isScalar,
  isSeq,
  parseDocument,
  Scalar,
  visit
} from 'yaml';

import {
  isNoteSeverityError,
  NOTE_SETTINGS_PROPERTY,
  parseNoteSeverityProperty
} from './problem-severity.ts';

/**
A paragraph outside fenced code, and the code spans inside it, as offsets into the note's text.
*/
export interface ProseSegment {
  readonly codeSpans: readonly TextRange[];
  readonly end: number;
  readonly start: number;
}

/**
The prose of a note, from {@link readProseText}.
*/
export interface ProseText {
  /**
  Turns an offset into the note's text into a line, a column and the offset.
  */
  readonly locate: (offset: number) => Loc;
  readonly segments: readonly ProseSegment[];
}

/**
An edit that repairs a syntax issue, applied to the text the issue was found in: the `length` characters at `offset`
(none for a plain insertion) are replaced with `insert`.
*/
export interface SyntaxFix {
  readonly insert: string;
  readonly label: string;
  readonly length: number;
  readonly offset: number;
}

/**
A place where the text silently means something other than it appears to.
*/
export interface SyntaxIssue {
  readonly code: SyntaxIssueCode;
  readonly fix: null | SyntaxFix;
  readonly message: string;
  readonly position: Pos;
}

/**
The kinds of syntax issues the checks report.
*/
export type SyntaxIssueCode =
  | 'duplicate-frontmatter-key'
  | 'duplicate-reference-definition'
  | 'frontmatter-parse-error'
  | 'frontmatter-parse-warning'
  | 'invalid-severity-property'
  | 'unclosed-code-fence'
  | 'unclosed-code-span'
  | 'unclosed-comment'
  | 'unclosed-link-destination'
  | 'unquoted-frontmatter-link'
  | 'unterminated-quote';

/**
A stretch of a note's text, from `start` up to but not including `end`.
*/
export interface TextRange {
  readonly end: number;
  readonly start: number;
}

interface Fence extends Range {
  readonly isEndedByQuote: boolean;
  readonly marker: string;
  readonly quoteDepth: number;
}

interface Line {
  readonly end: number;
  readonly start: number;
  readonly text: string;
}

interface QuotePrefix {
  readonly depth: number;
  readonly rest: string;
}

interface Range {
  readonly end: number;
  readonly start: number;
}

interface Segment extends Range {
  readonly codeSpans: readonly Range[];
  readonly htmlComments: readonly Range[];
  readonly unclosedCodeSpans: readonly Range[];
}

interface SegmentsResult {
  readonly segments: readonly Segment[];
  readonly unclosedFences: readonly Fence[];
}

const COMMENT_MARKER = '%%';
const REFERENCE_DEFINITION_PATTERN = /^ {0,3}\[(?<label>(?:[^\\[\]]|\\.){1,999})\]:/u;
const ESCAPED_END_PATTERN = /(?:^|[^\\])\\(?:\\\\)*$/u;
// A fence may follow list markers, since a list item can open with one; the indentation is judged by the caller.
const FENCE_LINE_PATTERN = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(?<marker>`{3,}|~{3,})/u;
const FENCE_CLOSER_PATTERN = /^[ \t]*(?<marker>`{3,}|~{3,})[ \t]*$/u;
const HTML_COMMENT_CLOSER = '-->';
const HTML_COMMENT_OPENER = '<!--';
const INDENTED_CODE_WIDTH = 4;
const LINK_DESTINATION_OPENER = '](';
const LIST_CONTINUATION_WIDTH = 2;
const LIST_MARKER_PATTERN = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/u;
const QUOTE_MARKER_PATTERN = /^ {0,3}>[ \t]?/u;
const TAB_WIDTH = 4;
const KEY_LINE_PATTERN = /^[ \t]*[^\s#"'-][^#]*?:(?:[ \t]|$)/u;
const LIST_LINE_PATTERN = /^[ \t]*-[ \t]+\S/u;
const QUOTE_OPENER_PATTERN = /^(?<prefix>[ \t]*(?:-[ \t]+)*(?:[^\s#"'-][^#]*?:[ \t]+)?)(?<quote>["'])/u;
const UNQUOTED_LINK_PATTERN = /^\[\[(?<target>[^[\]\r\n"\\]+)\]\]$/u;

/**
Applies a syntax fix to the text it was computed from.
*/
export function applySyntaxFix(content: string, fix: SyntaxFix): string {
  return content.slice(0, fix.offset) + fix.insert + content.slice(fix.offset + fix.length);
}

/**
Checks the frontmatter and the Markdown body of one note, in source order.
*/
export function findSyntaxIssues(content: string): SyntaxIssue[] {
  const lines = splitLines(content);
  const locate = createLocator(lines);
  const issues: SyntaxIssue[] = [];
  const closeLine = findFrontmatterCloseLine(lines);
  if (closeLine !== null) {
    issues.push(...findFrontmatterIssues(content, lines.slice(1, closeLine), locate));
  }
  issues.push(...findBodyIssues(content, lines.slice(closeLine === null ? 0 : closeLine + 1), locate));
  return issues.sort((left, right) => left.position.start.offset - right.position.start.offset);
}

/**
Reads the prose of a note: each paragraph outside fenced code, with its code spans, and a way to turn an offset into a
line and column. Other checks use it to skip what Obsidian shows as code.
*/
export function readProseText(content: string): ProseText {
  const lines = splitLines(content);
  return { locate: createLocator(lines), segments: readSegments(content, lines).segments };
}

function createLocator(lines: readonly Line[]): (offset: number) => Loc {
  return (offset: number): Loc => {
    let line = 0;
    while ((lines[line + 1]?.start ?? Infinity) <= offset) {
      line++;
    }
    return { col: offset - ensureNonNullable(lines[line]).start, line, offset };
  };
}

/**
Builds the fix that wraps a plain value in double quotes: the `length` characters of the frontmatter text at `start`. It
is offered only when the quoted text parses with no error and with fewer warnings, so it never trades one problem for
another.
*/
function createQuoteFix(yamlText: string, start: number, length: number, base: number): null | SyntaxFix {
  const text = yamlText.slice(start, start + length);
  if (text.includes('\n')) {
    return null;
  }
  const insert = `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
  const before = parseDocument(yamlText, { prettyErrors: false });
  const after = parseDocument(yamlText.slice(0, start) + insert + yamlText.slice(start + length), { prettyErrors: false });
  const isBetter = after.errors.length === 0
    && after.warnings.length < before.errors.length + before.warnings.length;
  return isBetter ? { insert, label: `Quote ${text}`, length, offset: base + start } : null;
}

/**
Builds the fix for a plain value that opens with a character YAML reserves (`@` or a backtick) or a directive (`%`),
which YAML refuses: the value is quoted up to the end of its line, leaving a trailing comment outside the quotes.
*/
function createReservedIndicatorFix(yamlText: string, start: number, base: number): null | SyntaxFix {
  const lineEnd = yamlText.indexOf('\n', start);
  const rest = yamlText.slice(start, lineEnd === -1 ? yamlText.length : lineEnd).replace(/\r$/u, '');
  const value = rest.replace(/[ \t]+#.*$/u, '').trimEnd();
  return createQuoteFix(yamlText, start, value.length, base);
}

/**
Reports a fence opener with no closer, which turns the rest of the note into code (CommonMark runs it to the end of the
document), hiding every link and heading after it. The fix appends the matching closer on a line of its own.

The idea comes from `VCoder IDE` (https://github.com/weank1984/obsidian-vcoder-ide, MIT), whose note diagnostics
report unclosed code fences; no code is copied from it.
*/
function createUnclosedFenceIssue(content: string, fence: Fence, locate: (offset: number) => Loc): SyntaxIssue {
  const position = { end: locate(fence.end), start: locate(fence.start) };
  if (fence.isEndedByQuote) {
    // Where the closer belongs inside the quote is the writer's call, so there is no fix.
    return {
      code: 'unclosed-code-fence',
      fix: null,
      message: `The code block opened with ${fence.marker} is not closed before its quote ends. Reading view ends it with the quote, but the editor shows the rest of the note as code.`,
      position
    };
  }
  const newline = content.includes('\r\n') ? '\r\n' : '\n';
  const hasTrailingNewline = content.endsWith('\n');
  return {
    code: 'unclosed-code-fence',
    fix: {
      insert: hasTrailingNewline ? `${fence.marker}${newline}` : `${newline}${fence.marker}`,
      label: `Close the code block with ${fence.marker} at the end of the note`,
      length: 0,
      offset: content.length
    },
    message: `The code block opened with ${fence.marker} is never closed, so the rest of the note is code and its links and headings are ignored.`,
    position
  };
}

function findBodyIssues(content: string, lines: readonly Line[], locate: (offset: number) => Loc): SyntaxIssue[] {
  const { segments, unclosedFences } = readSegments(content, lines);
  const issues: SyntaxIssue[] = [];
  const comments: Range[] = [];
  let openComment: null | number = null;
  for (const segment of segments) {
    const text = content.slice(segment.start, segment.end);
    for (const match of text.matchAll(/%%/gu)) {
      const offset = segment.start + match.index;
      if (isInside(offset, segment.codeSpans) || isInside(offset, segment.htmlComments)) {
        continue;
      }
      if (openComment === null) {
        openComment = offset;
      } else {
        comments.push({ end: offset + COMMENT_MARKER.length, start: openComment });
        openComment = null;
      }
    }
  }
  if (openComment !== null) {
    comments.push({ end: content.length, start: openComment });
    issues.push({
      code: 'unclosed-comment',
      fix: null,
      message: 'The comment opened with %% is never closed, so everything after it is hidden.',
      position: { end: locate(openComment + COMMENT_MARKER.length), start: locate(openComment) }
    });
  }
  for (const fence of unclosedFences) {
    if (!isInside(fence.start, comments)) {
      issues.push(createUnclosedFenceIssue(content, fence, locate));
    }
  }
  issues.push(...findDuplicateReferenceDefinitions(content, segments, comments, locate));
  for (const segment of segments) {
    for (const span of segment.unclosedCodeSpans) {
      if (isInside(span.start, comments)) {
        continue;
      }
      issues.push({
        code: 'unclosed-code-span',
        fix: null,
        message: 'The code span opened here has no closing backticks in its paragraph, so the backticks show literally.',
        position: { end: locate(span.end), start: locate(span.start) }
      });
    }
    const text = content.slice(segment.start, segment.end);
    for (const match of text.matchAll(/\]\(/gu)) {
      const offset = segment.start + match.index;
      if (
        isInside(offset, segment.codeSpans) || isInside(offset, segment.htmlComments) || isInside(offset, comments) || !text.slice(0, match.index).includes('[')
        || isLinkDestinationClosed(text, match.index + match[0].length)
      ) {
        continue;
      }
      const lineEnd = text.indexOf('\n', match.index);
      issues.push({
        code: 'unclosed-link-destination',
        fix: null,
        message: 'The link destination is never closed with ), so the link shows as plain text.',
        position: { end: locate(lineEnd === -1 ? segment.end : segment.start + lineEnd), start: locate(offset) }
      });
    }
  }
  return issues;
}

function findClosingQuote(text: string, from: number, quote: string): number {
  for (let index = from; index < text.length; index++) {
    const char = text[index];
    if (quote === '"' && char === '\\') {
      index++;
      continue;
    }
    if (char !== quote) {
      continue;
    }
    if (quote === '\'' && text[index + 1] === '\'') {
      index++;
      continue;
    }
    return index;
  }
  return -1;
}

/**
Reports a reference definition whose label an earlier definition already took. Labels match case-insensitively with
whitespace collapsed, and the first definition wins, so this one is silently ignored (verified live on 1.15.1). A
definition can only open a paragraph, and definitions can follow one another, so each paragraph is read from its start
until its first line that is not a definition.

The idea comes from `Cairn Vault Linter` (https://github.com/tutivsoft-com/tool-app-Obsidian-Cairn-Vault-Linter, MIT),
which reports duplicate references; no code is copied from it.
*/
function findDuplicateReferenceDefinitions(
  content: string,
  segments: readonly Segment[],
  comments: readonly Range[],
  locate: (offset: number) => Loc
): SyntaxIssue[] {
  const issues: SyntaxIssue[] = [];
  const firstLines = new Map<string, number>();
  for (const segment of segments) {
    let lineStart = segment.start;
    for (const rawLine of content.slice(segment.start, segment.end).split('\n')) {
      const text = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      const match = REFERENCE_DEFINITION_PATTERN.exec(text);
      const label = match?.groups?.['label'];
      if (!match || label === undefined || label.startsWith('^') || !label.trim() || !text.slice(match[0].length).trim() || isInside(lineStart, comments)) {
        break;
      }
      const key = label.trim().replaceAll(/\s+/gu, ' ').toUpperCase().toLowerCase();
      const firstLine = firstLines.get(key);
      const position = { end: locate(lineStart + text.length), start: locate(lineStart + text.indexOf('[')) };
      if (firstLine === undefined) {
        firstLines.set(key, position.start.line + 1);
      } else {
        issues.push({
          code: 'duplicate-reference-definition',
          fix: null,
          message: `The reference [${label}] is already defined on line ${String(firstLine)}, so this definition is ignored and its links use the first one.`,
          position
        });
      }
      lineStart += rawLine.length + 1;
    }
  }
  return issues;
}

function findFrontmatterCloseLine(lines: readonly Line[]): null | number {
  if (lines[0]?.text.trimEnd() !== '---') {
    return null;
  }
  const index = lines.findIndex((line, lineIndex) => lineIndex > 0 && line.text.trimEnd() === '---');
  return index === -1 ? null : index;
}

function findFrontmatterIssues(content: string, lines: readonly Line[], locate: (offset: number) => Loc): SyntaxIssue[] {
  const first = lines[0];
  const last = lines.at(-1);
  if (!first || !last) {
    return [];
  }
  const quoteIssues = findUnterminatedQuotes(lines, locate);
  // An unterminated quote is the cause of the parse error that usually follows it, and carries the fix.
  if (quoteIssues.length > 0) {
    return quoteIssues;
  }
  const yamlText = content.slice(first.start, last.end);
  // Obsidian parses frontmatter with the same `yaml` package and its default unique keys, so a repeated key rejects the
  // whole block: no property applies and the Properties panel shows "Invalid properties" (verified live on 1.15.1).
  const document = parseDocument(yamlText, { prettyErrors: false });
  const error = document.errors[0];
  if (!error) {
    return [
      ...findParseWarnings(document, yamlText, first.start, locate),
      ...findUnquotedLinks(document, yamlText, first.start, locate),
      ...findInvalidSeverityProperty(document, first.start, locate)
    ];
  }
  const { end, start } = getYamlErrorRange(error, yamlText, first.start);
  if (error.code === 'DUPLICATE_KEY') {
    const key = /^(?<key>[^:\r\n]*?)[ \t]*:/u.exec(content.slice(start, last.end))?.groups?.['key'];
    return [{
      code: 'duplicate-frontmatter-key',
      fix: null,
      message: `The key ${key ? `"${key}" ` : ''}appears more than once, so Obsidian rejects the frontmatter and none of its properties apply.`,
      position: { end: locate(end), start: locate(start) }
    }];
  }
  return [{
    code: 'frontmatter-parse-error',
    fix: error.code === 'BAD_SCALAR_START' ? createReservedIndicatorFix(yamlText, error.pos[0], first.start) : null,
    message: `The frontmatter does not parse, so none of its properties apply: ${error.message.split('\n', 1).join('')}`,
    position: { end: locate(end), start: locate(start) }
  }];
}

/**
Reports a {@link NOTE_SETTINGS_PROPERTY} value that does not parse, at the key or level at fault, so a note that meant
to quiet a check is told why it did not.
*/
function findInvalidSeverityProperty(document: Document, base: number, locate: (offset: number) => Loc): SyntaxIssue[] {
  const contents = document.contents;
  if (!isMap(contents)) {
    return [];
  }
  // An empty value has no node of its own, and sets nothing.
  const value = contents.items.find((item) => isScalar(item.key) && item.key.value === NOTE_SETTINGS_PROPERTY)?.value;
  if (!isNode(value)) {
    return [];
  }
  const data = document.toJS() as Record<string, unknown>;
  const error = parseNoteSeverityProperty(data[NOTE_SETTINGS_PROPERTY]);
  if (!isNoteSeverityError(error)) {
    return [];
  }
  const node = findNodeAtPath(value, error.path, error.isKey);
  // A parsed node always carries its source range.
  const [start, end] = ensureNonNullable(node.range);
  return [{
    code: 'invalid-severity-property',
    fix: null,
    message: `${NOTE_SETTINGS_PROPERTY} sets no level, so the settings apply to this note: ${error.message}`,
    position: { end: locate(base + end), start: locate(base + start) }
  }];
}

/**
Finds the node a key path names under a mapping node, the key itself when `isKey` is set, and the deepest node it
reaches when the path leaves the mappings.
*/
function findNodeAtPath(root: Node, path: readonly string[], isKey: boolean): Node {
  let node = root;
  for (const [index, key] of path.entries()) {
    const pair = isMap(node) ? node.items.find((item) => isScalar(item.key) && String(item.key.value) === key) : undefined;
    const keyNode = pair?.key;
    if (!isNode(keyNode)) {
      return node;
    }
    if (index === path.length - 1 && isKey) {
      return keyNode;
    }
    // An empty value parses to a node with no width, which would mark nothing, so the key stands for it.
    const value = pair?.value;
    node = isNode(value) && value.range?.[0] !== value.range?.[1] ? value : keyNode;
  }
  return node;
}

/**
Reports every warning the `yaml` parser raises on frontmatter that otherwise parses. Obsidian's metadata worker prints
the same warnings to the console and still applies the properties, but a value is read differently from how it reads:
an unknown tag such as `!2021-02-05` in `title: !2021-02-05 Note` is dropped, so the title becomes `Note`. For a tag on
a plain value of one line, the fix quotes the tag and the value together, so the text is kept as written.
*/
function findParseWarnings(document: Document, yamlText: string, base: number, locate: (offset: number) => Loc): SyntaxIssue[] {
  return document.warnings.map((warning): SyntaxIssue => {
    const { end, start } = getYamlErrorRange(warning, yamlText, base);
    const position = { end: locate(end), start: locate(start) };
    if (warning.code !== 'TAG_RESOLVE_FAILED') {
      return {
        code: 'frontmatter-parse-warning',
        fix: null,
        message: `The frontmatter parses with a warning, so a value may not be read as written: ${warning.message.split('\n', 1).join('')}`,
        position
      };
    }
    const tag = yamlText.slice(warning.pos[0], warning.pos[1]);
    const scalar = findTaggedScalar(document, yamlText, warning.pos[1]);
    const valueEnd = scalar?.type === Scalar.PLAIN ? ensureNonNullable(scalar.range)[1] : null;
    const fix = valueEnd === null ? null : createQuoteFix(yamlText, warning.pos[0], valueEnd - warning.pos[0], base);
    const value = JSON.stringify(scalar?.value ?? null);
    return {
      code: 'frontmatter-parse-warning',
      fix,
      message: `YAML reads ${tag} as a tag it does not know and drops it, so the value is ${value} rather than the text written here.`,
      position
    };
  });
}

/**
Finds the scalar that a tag ending at `tagEnd` applies to: the first scalar starting after it, with only spaces between.
*/
function findTaggedScalar(document: Document, yamlText: string, tagEnd: number): null | Scalar {
  let found: null | Scalar = null;
  visit(document, {
    Scalar(_key, node) {
      // A parsed node always carries its source range.
      const nodeStart = ensureNonNullable(node.range)[0];
      if (nodeStart >= tagEnd && !yamlText.slice(tagEnd, nodeStart).trim()) {
        found = node;
      }
      return found === null ? visit.SKIP : visit.BREAK;
    }
  });
  return found;
}

/**
Reports a frontmatter value written as a bare wikilink, such as `related: [[Note]]`. YAML reads the brackets as a flow
list holding a flow list, so the property holds the nested list `[["Note"]]` rather than a link, and the note silently
stops linking. The fix wraps the link in double quotes. The parsed document is walked, rather than the lines, so a
link inside a block scalar or a quoted string is never reported; a link holding `"` or `\` is left alone, because
quoting it would need escapes.

The idea and the shapes it accepts (a value or a list item that is exactly one wikilink) come from
`Frontmatter Link Repair` (https://github.com/theluckystrike/frontmatter-link-repair, MIT), which quotes such links in
bulk; its line scanner is not copied.
*/
function findUnquotedLinks(document: Document, yamlText: string, base: number, locate: (offset: number) => Loc): SyntaxIssue[] {
  const issues: SyntaxIssue[] = [];
  visit(document, {
    Seq(key, node) {
      const inner = node.items[0];
      const isLinkShape = key !== 'key' && node.flow && node.items.length === 1 && isSeq(inner) && inner.flow;
      // A parsed node always carries its source range.
      const [start, end] = ensureNonNullable(node.range);
      const text = yamlText.slice(start, end);
      const target = isLinkShape ? UNQUOTED_LINK_PATTERN.exec(text)?.groups?.['target'] : undefined;
      // The inner list of a match holds one scalar, so it can never match again and its children need no skipping.
      if (target !== undefined) {
        issues.push({
          code: 'unquoted-frontmatter-link',
          fix: { insert: `"${text}"`, label: `Quote ${text}`, length: text.length, offset: base + start },
          message: `The value ${text} is not quoted, so YAML reads it as a nested list and the property does not link to ${target}.`,
          position: { end: locate(base + end), start: locate(base + start) }
        });
      }
    }
  });
  return issues;
}

function findUnterminatedQuotes(lines: readonly Line[], locate: (offset: number) => Loc): SyntaxIssue[] {
  const issues: SyntaxIssue[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const groups = line && QUOTE_OPENER_PATTERN.exec(line.text)?.groups;
    const prefix = groups?.['prefix'];
    const quote = groups?.['quote'];
    if (!line || prefix === undefined || quote === undefined || !prefix.trim() || findClosingQuote(line.text, prefix.length + 1, quote) !== -1) {
      continue;
    }
    let swallowed = 0;
    let next = index + 1;
    for (; next < lines.length; next++) {
      const text = ensureNonNullable(lines[next]).text;
      if (KEY_LINE_PATTERN.test(text) || LIST_LINE_PATTERN.test(text)) {
        swallowed++;
      }
      if (findClosingQuote(text, 0, quote) !== -1) {
        break;
      }
    }
    if (swallowed > 0) {
      const lineNumber = locate(line.start).line + 1;
      issues.push({
        code: 'unterminated-quote',
        fix: { insert: quote, label: `Close the quote at the end of line ${String(lineNumber)}`, length: 0, offset: line.start + line.text.trimEnd().length },
        message: `The quoted value is not closed on its line, so it swallows ${String(swallowed)} property line(s) after it.`,
        position: { end: locate(line.end), start: locate(line.start + prefix.length) }
      });
    }
    index = next;
  }
  return issues;
}

function getIndentWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    if (char === ' ') {
      width++;
    } else if (char === '\t') {
      width += TAB_WIDTH - (width % TAB_WIDTH);
    } else {
      break;
    }
  }
  return width;
}

function getYamlErrorRange(error: YAMLError, yamlText: string, base: number): Range {
  const start = base + Math.min(error.pos[0], yamlText.length);
  // Keep the range at least one character wide where the text allows, so the editor can underline it.
  const end = Math.max(base + Math.min(error.pos[1], yamlText.length), Math.min(start + 1, base + yamlText.length));
  return { end, start };
}

function isFenceCloser(text: string, marker: string): boolean {
  const closer = FENCE_CLOSER_PATTERN.exec(text)?.groups?.['marker'];
  return closer !== undefined && closer.startsWith(marker.charAt(0)) && closer.length >= marker.length;
}

function isInside(offset: number, ranges: readonly Range[]): boolean {
  return ranges.some((range) => range.start <= offset && offset < range.end);
}

/**
Tells whether `offset` sits inside the destination of an inline link, in either form: `](<a`b>)` or `](a`b)`. The
link's `](` is searched only after `from`, since text before it lies inside a code span or a comment. The destination
must close after `offset`, or no link forms and the backtick is prose.
*/
function isInsideLinkDestination(text: string, offset: number, from: number): boolean {
  const opener = text.lastIndexOf(LINK_DESTINATION_OPENER, offset);
  if (opener < from || !text.slice(from, opener).includes('[')) {
    return false;
  }
  const destinationStart = opener + LINK_DESTINATION_OPENER.length;
  // With no `<`, `>` or line break before `offset`, the `>` that closes the destination comes after `offset`.
  const pathBeforeOffset = text[destinationStart] === '<' ? /[<>\n]/u : /\s/u;
  const before = text.slice(text[destinationStart] === '<' ? destinationStart + 1 : destinationStart, offset);
  return !pathBeforeOffset.test(before) && isLinkDestinationClosed(text, destinationStart);
}

function isLinkDestinationClosed(text: string, from: number): boolean {
  let index = from;
  while (text[index] === ' ' || text[index] === '\t') {
    index++;
  }
  if (text[index] === '<') {
    const close = text.indexOf('>', index);
    const lineEnd = text.indexOf('\n', index);
    return close !== -1 && (lineEnd === -1 || close < lineEnd) && text.includes(')', close);
  }
  let depth = 0;
  for (; index < text.length; index++) {
    switch (text[index]) {
      case '\t':
      case '\n':
      case ' ': {
        // A title may follow the destination; it still needs the closing parenthesis.
        return text.includes(')', index);
      }
      case '(': {
        depth++;
        break;
      }
      case ')': {
        if (depth === 0) {
          return true;
        }
        depth--;
        break;
      }
      case '\\': {
        index++;
        break;
      }
      default: {
        break;
      }
    }
  }
  return false;
}

/**
Reads the code spans of one paragraph as CommonMark does, left to right. A backslash escapes a backtick only outside a
code span, so it can shorten an opening run but never a closing one: `` `F:\` `` is a closed span. An HTML comment
(`<!-- -->`) that opens before a backtick run hides it, and one that opens inside a code span is code.
*/
function readCodeSpans(content: string, segment: Range): Pick<Segment, 'codeSpans' | 'htmlComments' | 'unclosedCodeSpans'> {
  const text = content.slice(segment.start, segment.end);
  const codeSpans: Range[] = [];
  const htmlComments: Range[] = [];
  const unclosedCodeSpans: Range[] = [];
  const pattern = /`+|<!--/gu;
  // Backslashes before this offset sit inside a span or a comment, where they escape nothing.
  let boundary = 0;
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    const isEscaped = ESCAPED_END_PATTERN.test(text.slice(boundary, match.index));
    const runEnd = match.index + match[0].length;
    if (match[0] === HTML_COMMENT_OPENER) {
      const close = text.indexOf(HTML_COMMENT_CLOSER, runEnd);
      if (!isEscaped && close !== -1) {
        boundary = close + HTML_COMMENT_CLOSER.length;
        htmlComments.push({ end: segment.start + boundary, start: segment.start + match.index });
        pattern.lastIndex = boundary;
      }
      continue;
    }
    // A backtick after an odd run of backslashes is escaped: it is literal and cannot open a code span.
    const start = match.index + (isEscaped ? 1 : 0);
    const length = runEnd - start;
    if (length === 0) {
      continue;
    }
    const closePattern = /`+/gu;
    closePattern.lastIndex = runEnd;
    let close = closePattern.exec(text);
    while (close !== null && close[0].length !== length) {
      close = closePattern.exec(text);
    }
    if (close === null) {
      // A run with no closer is literal. Inside a link destination it is part of the path, so nothing is wrong.
      if (!isInsideLinkDestination(text, start, boundary)) {
        unclosedCodeSpans.push({ end: segment.start + runEnd, start: segment.start + start });
      }
      continue;
    }
    boundary = close.index + length;
    codeSpans.push({ end: segment.start + boundary, start: segment.start + start });
    pattern.lastIndex = boundary;
  }
  return { codeSpans, htmlComments, unclosedCodeSpans };
}

/**
Reads the fence marker a line opens with, after any list markers, or `null`. A backtick fence opener cannot
contain a backtick in its info string.
*/
function readFenceOpener(rest: string): null | string {
  const marker = FENCE_LINE_PATTERN.exec(rest)?.groups?.['marker'];
  return marker === undefined || (marker.startsWith('`') && rest.slice(rest.indexOf(marker) + marker.length).includes('`')) ? null : marker;
}

/**
Reads the blockquote markers a line opens with, at most `maxDepth` of them.
*/
function readQuotePrefix(text: string, maxDepth = Infinity): QuotePrefix {
  let depth = 0;
  let length = 0;
  while (depth < maxDepth) {
    const match = QUOTE_MARKER_PATTERN.exec(text.slice(length));
    if (!match) {
      break;
    }
    depth++;
    length += match[0].length;
  }
  return { depth, rest: text.slice(length) };
}

/**
Splits a note into paragraphs, leaving out what Obsidian shows as code or hides: fenced code blocks (also inside a
blockquote or a list item, at any indentation), indented code blocks and HTML comment blocks. Containers are tracked
only as far as these need: the blockquote depth of each line, and whether a list is open, so an indented line inside a
list item is read as its content rather than as indented code.
*/
function readSegments(content: string, lines: readonly Line[]): SegmentsResult {
  const ranges: Range[] = [];
  const unclosedFences: Fence[] = [];
  let fence: Fence | null = null;
  let isInHtmlComment = false;
  let isInList = false;
  let isAfterBlank = true;
  let start = -1;
  let end = -1;
  function flush(): void {
    if (start !== -1) {
      ranges.push({ end, start });
    }
    start = -1;
  }
  for (const line of lines) {
    if (fence !== null) {
      const inner = readQuotePrefix(line.text, fence.quoteDepth);
      if (inner.depth === fence.quoteDepth) {
        if (isFenceCloser(inner.rest, fence.marker)) {
          fence = null;
        }
        continue;
      }
      // The blockquote holding the fence has ended. Reading view ends the fence with it, but the editor keeps it open.
      unclosedFences.push({ ...fence, isEndedByQuote: true });
      fence = null;
    }
    if (isInHtmlComment) {
      isInHtmlComment = !line.text.includes(HTML_COMMENT_CLOSER);
      continue;
    }
    const { depth, rest } = readQuotePrefix(line.text);
    if (!rest.trim()) {
      flush();
      isAfterBlank = true;
      continue;
    }
    const indent = getIndentWidth(rest);
    const isListItem = indent < INDENTED_CODE_WIDTH && LIST_MARKER_PATTERN.test(rest);
    isInList = isListItem || (isInList && !(isAfterBlank && indent < LIST_CONTINUATION_WIDTH));
    isAfterBlank = false;
    const isIndented = indent >= INDENTED_CODE_WIDTH && !isInList;
    // An indented line cannot interrupt a paragraph, so only one after a break starts indented code.
    if (isIndented && start === -1) {
      continue;
    }
    const marker = isIndented ? null : readFenceOpener(rest);
    if (marker) {
      flush();
      fence = { end: line.end, isEndedByQuote: false, marker, quoteDepth: depth, start: line.end - rest.length + rest.indexOf(marker) };
      continue;
    }
    if (!isIndented && rest.trimStart().startsWith(HTML_COMMENT_OPENER)) {
      flush();
      isInHtmlComment = !rest.slice(rest.indexOf(HTML_COMMENT_OPENER) + HTML_COMMENT_OPENER.length).includes(HTML_COMMENT_CLOSER);
      continue;
    }
    if (start === -1) {
      start = line.start;
    }
    end = line.end;
  }
  flush();
  if (fence !== null) {
    unclosedFences.push(fence);
  }
  return { segments: ranges.map((range) => ({ ...range, ...readCodeSpans(content, range) })), unclosedFences };
}

function splitLines(content: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (const segment of content.split('\n')) {
    const text = segment.endsWith('\r') ? segment.slice(0, -1) : segment;
    lines.push({ end: start + text.length, start, text });
    start += segment.length + 1;
  }
  return lines;
}
