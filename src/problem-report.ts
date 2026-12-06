import type { App } from 'obsidian';

import { generateMarkdownLink } from '@mnaoumov/obsidian-lib/link';
import {
  createFolderSafe,
  readSafe
} from '@mnaoumov/obsidian-lib/vault';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import type { CheckScope } from './check-scope.ts';
import type { LinkProblem } from './link-model.ts';
import type { ProblemSeverity } from './problem-severity.ts';

import { describeScope } from './check-scope.ts';
import {
  describeLocation,
  groupProblems,
  PROBLEM_KIND_LABELS
} from './problem-filter.ts';
import {
  DEFAULT_SEVERITY_SETTINGS,
  getProblemSeverity,
  PROBLEM_SEVERITY_LABELS
} from './problem-severity.ts';

/**
The most problems one section lists. Obsidian renders a note whole, and a report of every problem in a big vault can
grow large enough to crash it when opened, so a longer section only counts the rest.
*/
export const REPORT_SECTION_LIMIT = 1000;

/**
Marks a note as a report, so an export never replaces a note somebody wrote.
*/
const REPORT_MARKER = 'problems-report: true';

/**
What an export writes.
*/
export interface BuildProblemReportParams {
  readonly app: App;
  readonly createdAt: Date;
  /**
  The level each problem is reported at.

  @default Each check's default level.
  */
  readonly getSeverity?: (problem: LinkProblem) => ProblemSeverity;
  readonly problems: readonly LinkProblem[];
  readonly reportPath: string;
  readonly scope: CheckScope;
}

/**
What an export writes, and where.
*/
export type WriteProblemReportParams = BuildProblemReportParams;

/**
Builds the report: one section per kind, its true count in the heading.
*/
export function buildProblemReport(params: BuildProblemReportParams): string {
  const { app, createdAt, problems, reportPath, scope } = params;
  const getSeverity = params.getSeverity ?? ((problem: LinkProblem): ProblemSeverity => getProblemSeverity(problem, DEFAULT_SEVERITY_SETTINGS));
  const lines = [
    '---',
    REPORT_MARKER,
    '---',
    '',
    '# Problems report',
    '',
    `${String(problems.length)} problem(s) in ${describeScope(scope)}, exported ${createdAt.toLocaleString()}.`,
    ''
  ];
  for (const [kind, kindProblems] of groupProblems(problems, { folder: '', ignoredPaths: [], kind: '' }, 'kind')) {
    lines.push(`## ${PROBLEM_KIND_LABELS[kind as LinkProblem['row']['kind']]} (${String(kindProblems.length)})`, '');
    for (const problem of kindProblems.slice(0, REPORT_SECTION_LIMIT)) {
      const severity = PROBLEM_SEVERITY_LABELS[getSeverity(problem)];
      lines.push(`1. ${severity}: ${formatSource(app, problem.row.sourcePath, reportPath)}, ${formatCode(describeLocation(problem.row))}: ${formatCode(problem.message)}`);
    }
    if (kindProblems.length > REPORT_SECTION_LIMIT) {
      lines.push('', `${String(kindProblems.length - REPORT_SECTION_LIMIT)} more not listed, to keep this note small enough to open.`);
    }
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/**
Writes the report, replacing only an earlier report.

@throws An error when the path holds a note that is not a report.
*/
export async function writeProblemReport(params: WriteProblemReportParams): Promise<void> {
  const { app, reportPath } = params;
  const text = buildProblemReport(params);
  const file = app.vault.getFileByPath(reportPath);
  if (file) {
    const content = ensureNonNullable(await readSafe(app, file));
    if (content.trim() && !content.startsWith(`---\n${REPORT_MARKER}\n`)) {
      throw new Error(`${reportPath} is not a problems report, so it was not replaced. Choose another report note in the settings.`);
    }
    await app.vault.modify(file, text);
    return;
  }
  if (reportPath.includes('/')) {
    await createFolderSafe(app, reportPath.slice(0, reportPath.lastIndexOf('/')));
  }
  await app.vault.create(reportPath, text);
}

/**
A code span that holds any text: longer fences than the text's own backticks, on one line.
*/
function formatCode(text: string): string {
  const singleLine = text.replaceAll(/\s+/gu, ' ');
  const longest = Math.max(0, ...[...singleLine.matchAll(/`+/gu)].map((match) => match[0].length));
  const fence = '`'.repeat(longest + 1);
  return longest > 0 ? `${fence} ${singleLine} ${fence}` : `${fence}${singleLine}${fence}`;
}

/**
Links a note. Any other file is only named: a link would make the report itself a note that uses the attachment, and a
name Obsidian cannot link to would break.
*/
function formatSource(app: App, path: string, reportPath: string): string {
  const file = app.vault.getFileByPath(path);
  return file?.extension === 'md' && !/[#^[\]|]/u.test(path)
    ? generateMarkdownLink({ app, sourcePathOrFile: reportPath, targetPathOrFile: file })
    : formatCode(path);
}
