import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { LinkProblem } from './link-model.ts';

import {
  decodeLink,
  getMissingFilePath,
  getMissingPath,
  MissingTargetClassifier
} from './missing-targets.ts';

interface ProblemOptions {
  readonly extra?: Partial<LinkProblem>;
  readonly row?: Partial<LinkProblem['row']>;
}

function classify(classifier: MissingTargetClassifier, problems: readonly LinkProblem[]): (null | string)[] {
  const paths = problems.map((item) => ensureNonNullable(getMissingFilePath(item)));
  for (const step of classifier.classify(paths)) {
    expect(step).toBeUndefined();
  }
  return paths.map((path) => classifier.getClass(path));
}

function problem(link: string, options: ProblemOptions = {}): LinkProblem {
  const { extra = {}, row = {} } = options;
  return {
    cause: null,
    message: `Cannot resolve ${link}`,
    row: { id: link, key: null, kind: 'link', link, position: null, sourcePath: 'Folder/Source.md', target: null, targetPath: null, ...row },
    status: 'standing',
    ...extra
  };
}

describe('missing link targets', () => {
  it('resolves the vault path a link names, relative or not, adding .md to a name with no extension', () => {
    expect(getMissingPath(problem('Note').row)).toBe('Note.md');
    expect(getMissingPath(problem('./Sub/Image.png').row)).toBe('Folder/Sub/Image.png');
    expect(getMissingPath(problem('../Other%20Note#Heading').row)).toBe('Other Note.md');
    expect(getMissingPath(problem('../../Out').row)).toBeNull();
    expect(getMissingPath(problem('#Heading').row)).toBeNull();
    expect(getMissingPath(problem('a:b').row)).toBeNull();
    expect(decodeLink('%E0%A4%A')).toBe('%E0%A4%A');
  });

  it('takes only links to a missing file, not missing headings, findings or misplaced attachments', () => {
    expect(getMissingFilePath(problem('Note'))).toBe('Note.md');
    expect(getMissingFilePath(problem('Note#Gone', { row: { targetPath: 'Note.md' } }))).toBeNull();
    expect(getMissingFilePath(problem('Note', { row: { kind: 'syntax' } }))).toBeNull();
    expect(getMissingFilePath(problem('Note', { extra: { misplacedAttachment: { attachmentPath: 'a.png', properAttachmentFolderPath: '/' } } }))).toBeNull();
  });

  it('tells a near miss from a planned note, and keeps its answers until the vault changes', async () => {
    const app = App.createConfigured__().asOriginalType__();
    await app.vault.create('Meeting notes.md', '');
    const classifier = new MissingTargetClassifier(app);
    const typo = problem('Meeting nots');
    const planned = problem('Someday project');
    expect(classify(classifier, [typo, planned, typo])).toEqual(['near-miss', 'planned', 'near-miss']);

    const getFiles = vi.spyOn(app.vault, 'getFiles');
    classify(classifier, [typo, planned]);
    expect(getFiles).not.toHaveBeenCalled();

    await app.vault.create('Someday projects.md', '');
    const paths = new Set(['Someday project.md']);
    expect(classify(classifier, [planned])).toEqual(['planned']);
    expect(classifier.needsClassifying(paths)).toBe(false);
    classifier.invalidate();
    expect(classifier.needsClassifying(paths)).toBe(true);
    expect(classifier.needsClassifying(new Set())).toBe(false);
    expect(classifier.hasUnknown(paths)).toBe(false);
    expect(classifier.hasUnknown(new Set(['New.md']))).toBe(true);

    // The outdated answer stays available until every one is found again, and a run dropped halfway changes nothing.
    const steps = classifier.classify(paths);
    steps.next();
    expect(classifier.getClass('Someday project.md')).toBe('planned');
    steps.return();
    expect(classifier.needsClassifying(paths)).toBe(true);
    expect(classify(classifier, [planned])).toEqual(['near-miss']);
    expect(classifier.needsClassifying(paths)).toBe(false);
  });

  it('stays outdated when the vault changes while it classifies', async () => {
    const app = App.createConfigured__().asOriginalType__();
    await app.vault.create('Note.md', '');
    const classifier = new MissingTargetClassifier(app);
    const paths = new Set(['Someday project.md']);
    const steps = classifier.classify(paths);
    steps.next();
    classifier.invalidate();
    while (!steps.next().done) {
      expect(classifier.needsClassifying(paths)).toBe(true);
    }
    expect(classifier.getClass('Someday project.md')).toBe('planned');
    expect(classifier.needsClassifying(paths)).toBe(true);
  });

  it('forgets its answers when a note gains or loses aliases or a title, and only then', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const note = await app.vault.create('Project.md', '---\ntitle: Alpha\n---\n');
    const classifier = new MissingTargetClassifier(app);
    const planned = problem('Roadmap');
    expect(classify(classifier, [planned])).toEqual(['planned']);
    const getFiles = vi.spyOn(app.vault, 'getFiles');

    expect(classifier.onMetadataChanged(note.path, { title: 'Alpha' })).toBe(false);
    expect(classifier.onMetadataChanged('Other.md', undefined)).toBe(false);
    classify(classifier, [planned]);
    expect(getFiles).not.toHaveBeenCalled();

    vi.spyOn(app.metadataCache, 'getFileCache').mockReturnValue({ frontmatter: { aliases: ['Roadmap'], title: 'Alpha' } });
    expect(classifier.onMetadataChanged(note.path, { aliases: ['Roadmap'], title: 'Alpha' })).toBe(true);
    expect(classify(classifier, [planned])).toEqual(['near-miss']);

    vi.spyOn(app.metadataCache, 'getFileCache').mockReturnValue({});
    classifier.onMetadataChanged(note.path, undefined);
    expect(classify(classifier, [planned])).toEqual(['planned']);
  });
});
