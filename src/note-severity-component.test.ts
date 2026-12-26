import type {
  App as AppOriginal,
  PluginManifest
} from 'obsidian';

import { noop } from '@mnaoumov/typescript-lib/function';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { LinkEngine } from './link-engine.ts';
import { NoteSeverityComponent } from './note-severity-component.ts';
import { Plugin } from './plugin.ts';
import { ProblemSeverity } from './problem-severity.ts';

const manifest: PluginManifest = { author: 'test', description: 'test', id: 'vault-caretaker', minAppVersion: '1.15.1', name: 'Vault Caretaker', version: '0.0.0' };

describe('NoteSeverityComponent', () => {
  it('reads a note\'s levels once, until its metadata changes', async () => {
    const app: AppOriginal = App.createConfigured__().asOriginalType__();
    const note = await app.vault.create('Note.md', '');
    const engine = new LinkEngine({ app, notify: noop });
    const refreshSeverities = vi.spyOn(engine, 'refreshSeverities');
    const component = new NoteSeverityComponent({ app, engine });
    component.load();
    const off = { frontmatter: { vaultCaretaker: { checkSeverities: { 'broken-link': 'off' } } } };
    const getCache = vi.spyOn(app.metadataCache, 'getCache').mockReturnValue(off);
    expect(component.getLevels(note.path)?.get('broken-link')).toBe(ProblemSeverity.Off);
    expect(component.getLevels(note.path)?.get('broken-link')).toBe(ProblemSeverity.Off);
    expect(getCache).toHaveBeenCalledOnce();

    // An edit elsewhere in the note publishes nothing.
    app.metadataCache.trigger('changed', note, '', off);
    expect(refreshSeverities).not.toHaveBeenCalled();

    // The property was there before this component saw the note change; its removal still counts.
    getCache.mockReturnValue({});
    app.metadataCache.trigger('changed', note, '', {});
    expect(refreshSeverities).toHaveBeenCalledExactlyOnceWith([note.path]);
    expect(component.getLevels(note.path)).toBeNull();

    // A renamed or deleted note leaves no levels behind for the next note of that name.
    getCache.mockReturnValue(off);
    expect(component.getLevels('Old.md')).not.toBeNull();
    getCache.mockReturnValue(null);
    app.vault.trigger('rename', note, 'Old.md');
    expect(component.getLevels('Old.md')).toBeNull();
    getCache.mockReturnValue(off);
    expect(component.getLevels(note.path)).not.toBeNull();
    getCache.mockReturnValue(null);
    app.vault.trigger('delete', note);
    expect(component.getLevels(note.path)).toBeNull();
    component.unload();
  });

  it('is not asked before the plugin loads, when the plugin lists nothing', () => {
    const plugin = new Plugin(App.createConfigured__().asOriginalType__(), manifest);
    expect([...plugin.getProblemPaths()]).toEqual([]);
    expect(plugin.getProblemsOfPath('Note.md')).toEqual([]);
    expect(plugin.getProblemSeverity({ cause: null, message: '', row: { id: '', key: null, kind: 'link', link: 'Gone', position: null, sourcePath: 'Note.md', target: null, targetPath: null }, status: 'standing' })).toBe(ProblemSeverity.Error);
  });
});
