import type {
  Loc,
  Pos
} from 'obsidian';
import type {
  Document,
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
  NOTE_SEVERITY_PROPERTY,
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
  readonly marker: string;
}

interface Line {
  readonly end: number;
  readonly start: number;
  readonly text: string;
}

interface Range {
  readonly end: number;
  readonly start: number;
}

interface Segment extends Range {
  readonly codeSpans: readonly Range[];
  readonly unclosedCodeSpans: readonly Range[];
}

interface SegmentsResult {
  readonly segments: readonly Segment[];
  readonly unclosedFence: Fence | null;
}

const COMMENT_MARKER = '%%';
const REFERENCE_DEFINITION_PATTERN = /^ {0,3}\[(?<label>(?:[^\\[\]]|\\.){1,999})\]:/u;
const ESCAPED_END_PATTERN = /(?:^|[^\\])\\(?:\\\\)*$/u;
const FENCE_PATTERN = /^ {0,3}(?<marker>`{3,}|~{3,})/u;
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
    position: { end: locate(fence.end), start: locate(fence.start) }
  };
}

function findBodyIssues(content: string, lines: readonly Line[], locate: (offset: number) => Loc): SyntaxIssue[] {
  const { segments, unclosedFence } = readSegments(content, lines);
  const issues: SyntaxIssue[] = [];
  const comments: Range[] = [];
  let openComment: null | number = null;
  for (const segment of segments) {
    const text = content.slice(segment.start, segment.end);
    for (const match of text.matchAll(/%%/gu)) {
      const offset = segment.start + match.index;
      if (isInside(offset, segment.codeSpans)) {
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
  if (unclosedFence && !isInside(unclosedFence.start, comments)) {
    issues.push(createUnclosedFenceIssue(content, unclosedFence, locate));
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
        isInside(offset, segment.codeSpans) || isInside(offset, comments) || !text.slice(0, match.index).includes('[')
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
Reports a {@link NOTE_SEVERITY_PROPERTY} value that does not parse, at the value, so a note that meant to quiet a
check is told why it did not.
*/
function findInvalidSeverityProperty(document: Document, base: number, locate: (offset: number) => Loc): SyntaxIssue[] {
  const contents = document.contents;
  if (!isMap(contents)) {
    return [];
  }
  // An empty value has no node of its own, and sets nothing.
  const value = contents.items.find((item) => isScalar(item.key) && item.key.value === NOTE_SEVERITY_PROPERTY)?.value;
  if (!isNode(value)) {
    return [];
  }
  const data = document.toJS() as Record<string, unknown>;
  const reason = parseNoteSeverityProperty(data[NOTE_SEVERITY_PROPERTY]);
  if (typeof reason !== 'string') {
    return [];
  }
  // A parsed node always carries its source range.
  const [start, end] = ensureNonNullable(value.range);
  return [{
    code: 'invalid-severity-property',
    fix: null,
    message: `${NOTE_SEVERITY_PROPERTY} sets no level, so the settings apply to this note: ${reason}`,
    position: { end: locate(base + end), start: locate(base + start) }
  }];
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

function getYamlErrorRange(error: YAMLError, yamlText: string, base: number): Range {
  const start = base + Math.min(error.pos[0], yamlText.length);
  // Keep the range at least one character wide where the text allows, so the editor can underline it.
  const end = Math.max(base + Math.min(error.pos[1], yamlText.length), Math.min(start + 1, base + yamlText.length));
  return { end, start };
}

function isInside(offset: number, ranges: readonly Range[]): boolean {
  return ranges.some((range) => range.start <= offset && offset < range.end);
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

function readCodeSpans(content: string, segment: Range): Pick<Segment, 'codeSpans' | 'unclosedCodeSpans'> {
  const text = content.slice(segment.start, segment.end);
  const runs: Range[] = [];
  for (const match of text.matchAll(/`+/gu)) {
    // A backtick after an odd run of backslashes is escaped: it is literal and cannot open a code span.
    const start = match.index + (ESCAPED_END_PATTERN.test(text.slice(0, match.index)) ? 1 : 0);
    if (start < match.index + match[0].length) {
      runs.push({ end: segment.start + match.index + match[0].length, start: segment.start + start });
    }
  }
  const codeSpans: Range[] = [];
  const unclosedCodeSpans: Range[] = [];
  for (let index = 0; index < runs.length; index++) {
    const run = ensureNonNullable(runs[index]);
    const length = run.end - run.start;
    const closeIndex = runs.findIndex((candidate, candidateIndex) => candidateIndex > index && candidate.end - candidate.start === length);
    const close = runs[closeIndex];
    if (close) {
      codeSpans.push({ end: close.end, start: run.start });
      index = closeIndex;
    } else {
      unclosedCodeSpans.push(run);
    }
  }
  return { codeSpans, unclosedCodeSpans };
}

function readSegments(content: string, lines: readonly Line[]): SegmentsResult {
  const ranges: Range[] = [];
  let fence: Fence | null = null;
  let start = -1;
  let end = -1;
  function flush(): void {
    if (start !== -1) {
      ranges.push({ end, start });
    }
    start = -1;
  }
  for (const line of lines) {
    const marker = FENCE_PATTERN.exec(line.text)?.groups?.['marker'];
    if (fence !== null) {
      if (marker?.startsWith(fence.marker.charAt(0)) && marker.length >= fence.marker.length && !line.text.slice(line.text.indexOf(marker) + marker.length).trim()) {
        fence = null;
      }
      continue;
    }
    // A backtick fence opener cannot contain a backtick in its info string.
    if (marker && !(marker.startsWith('`') && line.text.slice(line.text.indexOf(marker) + marker.length).includes('`'))) {
      flush();
      fence = { end: line.end, marker, start: line.start + line.text.indexOf(marker) };
      continue;
    }
    if (!line.text.trim()) {
      flush();
      continue;
    }
    if (start === -1) {
      start = line.start;
    }
    end = line.end;
  }
  flush();
  return { segments: ranges.map((range) => ({ ...range, ...readCodeSpans(content, range) })), unclosedFence: fence };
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
