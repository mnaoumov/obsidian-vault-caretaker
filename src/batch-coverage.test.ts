import type { App as AppOriginal } from 'obsidian';

import {
  PathCompatibilityPlatform,
  PathCompatibilityViolationType
} from '@mnaoumov/obsidian-lib/path-compatibility';
import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { LinkProblem } from './link-model.ts';
import type { NameSpellingKind } from './name-spelling.ts';
import type { PathRepairScope } from './problem-fixes.ts';
import type { ProblemCheck } from './problem-severity.ts';
import type { SyntaxIssueCode } from './syntax-checks.ts';

import { isFixableCheck } from './check-fix-mode.ts';
import { ProblemFixes } from './problem-fixes.ts';
import {
  getProblemCheck,
  NOTE_SETTINGS_PROPERTY,
  PROBLEM_CHECKS
} from './problem-severity.ts';
import { findSyntaxIssues } from './syntax-checks.ts';
import { UnicodeNormalizationOutcome } from './unicode-name-normalizer.ts';

type Sample = (app: AppOriginal) => Promise<LinkProblem>;

interface Setup {
  readonly app: AppOriginal;
  readonly fixes: ProblemFixes;
}

const WINDOWS: PathRepairScope = { forbiddenCharacterReplacement: '-', maxVaultRootPathLength: 10, platforms: [PathCompatibilityPlatform.Windows], shouldNormalizeUnicodeNames: false };

/**
One note text per syntax code that holds an issue of that code.
*/
const SYNTAX_SAMPLES: Readonly<Record<SyntaxIssueCode, string>> = {
  'duplicate-frontmatter-key': '---\na: [[X]]\na: [[Y]]\n---\n',
  'duplicate-reference-definition': '[x][r]\n\n[r]: first.md\n[R]:  second.md\n',
  'frontmatter-parse-error': '---\nhandle: @someone # who\n---\n',
  'frontmatter-parse-warning': '---\ntitle: !2021-02-05 Card list # note\ntags: [a]\n---\nBody\n',
  'invalid-severity-property': `---\n${NOTE_SETTINGS_PROPERTY}: loud\n---\n`,
  'unclosed-code-fence': '```\ncode\n',
  'unclosed-code-span': 'a `b\n',
  'unclosed-comment': '%%\nx\n',
  'unclosed-link-destination': '[a](b\\)\n',
  'unquoted-frontmatter-link': '---\nrelated: [[Note]]\n---\nBody\n',
  'unterminated-quote': '---\ntitle: "Unclosed\ntags: [a]\nrelated: "[[Note]]"\n---\nBody\n'
};

function nameSpellingSample(kind: NameSpellingKind): Sample {
  return async (app) => {
    await app.vault.create('Plna.md', '');
    return castTo<LinkProblem>({ cause: null, message: '', nameSpelling: { kind, offsets: [0], replacements: ['Plan'], word: 'Plna' }, row: { id: 'spelling:Plna', key: null, kind: 'spelling', link: 'Plna.md', position: null, sourcePath: 'Plna.md', target: null, targetPath: null }, status: 'standing' });
  };
}

function pathSample(path: string, type: PathCompatibilityViolationType): Sample {
  return async (app) => {
    await app.vault.create(path, '');
    const violation = type === PathCompatibilityViolationType.NameCollision
      ? { collidingNames: [path, path.toLowerCase()], platform: PathCompatibilityPlatform.Windows, type }
      : { characters: [':'], platform: PathCompatibilityPlatform.Windows, type };
    return castTo<LinkProblem>({ cause: null, message: '', pathViolation: violation, row: { id: `path:${path}`, key: null, kind: 'path', link: path, position: null, sourcePath: path, target: null, targetPath: null }, status: 'standing' });
  };
}

function syntaxSample(code: SyntaxIssueCode): Sample {
  return async (app) => {
    const path = `${code}.md`;
    const text = SYNTAX_SAMPLES[code];
    await app.vault.create(path, text);
    const issue = ensureNonNullable(findSyntaxIssues(text).find((candidate) => candidate.code === code), `The sample of ${code} holds no such issue`);
    return castTo<LinkProblem>({ cause: null, message: issue.message, row: { id: `syntax:${code}`, key: null, kind: 'syntax', link: '', position: issue.position, sourcePath: path, target: null, targetPath: null }, status: 'standing', syntax: issue });
  };
}

/**
One problem of every check. A new check fails to compile here until it has a sample, so the test below judges it too.
*/
const SAMPLES: Readonly<Record<ProblemCheck, Sample>> = {
  'broken-fragment': async (app) => {
    await app.vault.create('Target.md', '');
    return castTo<LinkProblem>({ cause: null, message: '', row: { id: 'fragment', key: null, kind: 'link', link: 'Target#Nowhere', position: null, sourcePath: 'Note.md', target: null, targetPath: 'Target.md' }, status: 'standing' });
  },
  'broken-link': async () => {
    await noopAsync();
    return castTo<LinkProblem>({ cause: null, message: '', row: { id: 'link', key: null, kind: 'link', link: 'Nowhere', position: null, sourcePath: 'Note.md', target: null, targetPath: null }, status: 'standing' });
  },
  'duplicate-frontmatter-key': syntaxSample('duplicate-frontmatter-key'),
  'duplicate-reference-definition': syntaxSample('duplicate-reference-definition'),
  'frontmatter-parse-error': syntaxSample('frontmatter-parse-error'),
  'frontmatter-parse-warning': syntaxSample('frontmatter-parse-warning'),
  'frontmatter-schema': async () => {
    await noopAsync();
    return castTo<LinkProblem>({
      cause: null,
      message: '',
      row: { id: 'schema', key: 'title', kind: 'schema', link: 'Meta/note.schema.yaml', position: null, sourcePath: 'Note.md', target: null, targetPath: null },
      schemaViolation: { key: 'title', keyword: 'required', message: 'properties: Instance does not have required property "title".', schemaPath: 'Meta/note.schema.yaml' },
      status: 'standing'
    });
  },
  'html': async () => {
    await noopAsync();
    return castTo<LinkProblem>({ cause: null, html: { kind: 'unclosed' }, message: '', row: { id: 'html', key: null, kind: 'html', link: '<b>', position: null, sourcePath: 'Note.md', target: null, targetPath: null }, status: 'standing' });
  },
  'incompatible-path': pathSample('Bad:name.md', PathCompatibilityViolationType.ForbiddenCharacter),
  'invalid-severity-property': syntaxSample('invalid-severity-property'),
  'misplaced-attachment': async (app) => {
    await app.vault.createFolder('A');
    await app.vault.create('A/one.png', '');
    app.vault.setConfig('attachmentFolderPath', 'Files');
    return castTo<LinkProblem>({ cause: null, message: '', misplacedAttachment: { attachmentPath: 'A/one.png', properAttachmentFolderPath: 'Files' }, row: { id: 'misplaced', key: null, kind: 'misplaced-attachment', link: 'A/one.png', position: null, sourcePath: 'Note.md', target: null, targetPath: 'A/one.png' }, status: 'standing' });
  },
  'missing-community-plugin': async (app) => {
    await noopAsync();
    app.plugins.enabledPlugins.add('gone');
    return castTo<LinkProblem>({ cause: null, message: '', missingCommunityPluginId: 'gone', row: { id: 'community-plugin:gone', key: 'gone', kind: 'community-plugin', link: 'gone', position: null, sourcePath: '.obsidian/community-plugins.json', target: null, targetPath: null }, status: 'standing' });
  },
  'missing-html-resource': async () => {
    await noopAsync();
    return castTo<LinkProblem>({ cause: null, html: { kind: 'missing', src: 'gone.png' }, message: '', row: { id: 'html', key: null, kind: 'html', link: '<img src="gone.png">', position: null, sourcePath: 'Note.md', target: null, targetPath: null }, status: 'standing' });
  },
  'misspelled-name': nameSpellingSample('misspelled'),
  'mixed-script-name': nameSpellingSample('mixed-script'),
  'name-collision': pathSample('Collide.md', PathCompatibilityViolationType.NameCollision),
  'unaccented-name': nameSpellingSample('accent'),
  'unclosed-code-fence': syntaxSample('unclosed-code-fence'),
  'unclosed-code-span': syntaxSample('unclosed-code-span'),
  'unclosed-comment': syntaxSample('unclosed-comment'),
  'unclosed-link-destination': syntaxSample('unclosed-link-destination'),
  'unicode-not-normalized': pathSample('й.md', PathCompatibilityViolationType.UnicodeNotNormalized),
  'unquoted-frontmatter-link': syntaxSample('unquoted-frontmatter-link'),
  'unterminated-quote': syntaxSample('unterminated-quote')
};

async function setup(): Promise<Setup> {
  const app = App.createConfigured__().asOriginalType__();
  // Obsidian's adapter keeps each name as stored on disk here; the mock has no such index.
  Object.assign(app.vault.adapter, { files: {} });
  await app.vault.create('Note.md', '');
  vi.spyOn(app.metadataCache, 'getFileCache').mockReturnValue({});
  vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation((path) => app.vault.getFileByPath(path) ?? app.vault.getFileByPath(`${path}.md`));
  const fixes = new ProblemFixes({
    addAcceptedWord: vi.fn(),
    addExternalUrlIgnorePattern: vi.fn(),
    app,
    getNameSuggestions: (): readonly string[] => ['Plan'],
    getPathRepairScope: (): PathRepairScope => WINDOWS,
    getProblems: (): readonly LinkProblem[] => [],
    normalizeUnicodeName: vi.fn().mockResolvedValue(UnicodeNormalizationOutcome.Normalized),
    notify: vi.fn(),
    repairs: castTo({}),
    shouldUseGitHistory: (): boolean => false
  });
  return { app, fixes };
}

describe('Fix all unambiguous covers every check whose quick fix needs no choice', () => {
  it.each(PROBLEM_CHECKS)('%s', async (check) => {
    const { app, fixes } = await setup();
    const problem = await SAMPLES[check](app);
    expect(getProblemCheck(problem)).toBe(check);
    const offeredFixes = await fixes.getFixes(problem);
    const offered = offeredFixes.map((fix) => fix.label);
    const plan = await fixes.planUnambiguousFixes([problem]);
    const planned = plan.fixes.map((fix) => fix.label);
    const [onlyFix] = offered;
    const isBatched = isFixableCheck(check) && planned.length === 1 && planned[0] === onlyFix;
    expect(offered.length !== 1 || isBatched, `${check} offers one quick fix, ${String(onlyFix)}, which Fix all unambiguous does not plan, or the check is missing from FIXABLE_CHECKS`).toBe(true);
    expect(!isFixableCheck(check) || offered.length > 0, `${check} takes a fix mode, but its sample offers no quick fix`).toBe(true);
  });
});
