import { noop } from '@mnaoumov/typescript-lib/function';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  BURST_EVENT_COUNT,
  CHANGE_QUIET_IN_MILLISECONDS,
  LinkEngineComponent
} from './link-engine-component.ts';
import { LinkEngine } from './link-engine.ts';

describe('LinkEngineComponent', () => {
  it('observes metadata changes, coalesces file operations until resolved and unregisters on unload', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const file = await app.vault.create('Source.md', '');
    const folder = await app.vault.createFolder('Folder');
    const layouts: (() => void)[] = [];
    vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation((callback) => {
      layouts.push(callback);
    });
    const engine = new LinkEngine({ app, notify: noop });
    engine.initialize();
    vi.spyOn(engine, 'initializeInBatches').mockResolvedValue(true);
    const updateMany = vi.spyOn(engine, 'updateMany').mockImplementation(noop);
    const component = new LinkEngineComponent({ app, engine });
    component.load();
    ensureNonNullable(layouts[0])();
    expect(vi.mocked(engine.initializeInBatches)).toHaveBeenCalledOnce();
    // The changes of one task are compared together once it ends, each path once.
    app.metadataCache.trigger('changed', file, '', {});
    app.metadataCache.trigger('resolve', file);
    app.metadataCache.trigger('resolve', file);
    expect(updateMany).not.toHaveBeenCalled();
    expect(component.pendingChangeCount).toBe(2);
    await nextTask();
    expect(updateMany.mock.calls).toEqual([[[{ kind: 'changed', path: file.path }, { kind: 'resolved', path: file.path }]]]);
    app.vault.trigger('rename', folder, 'OldFolder');
    app.vault.trigger('delete', folder);
    app.vault.trigger('rename', file, 'OldSource.md');
    app.metadataCache.trigger('changed', file, '', {});
    app.metadataCache.trigger('resolve', file);
    app.vault.trigger('delete', file);
    await nextTask();
    expect(updateMany).toHaveBeenCalledOnce(); // File operations wait for final link resolution.
    app.metadataCache.trigger('resolved');
    expect(updateMany).toHaveBeenCalledWith([
      { kind: 'rename', oldPath: 'OldSource.md', path: file.path },
      { kind: 'changed', path: file.path },
      { kind: 'resolved', path: file.path },
      { kind: 'delete', path: file.path }
    ]);
    app.metadataCache.trigger('changed', file, '', {});
    component.unload();
    app.metadataCache.trigger('changed', file, '', {});
    await nextTask();
    expect(updateMany).toHaveBeenCalledTimes(2);
  });

  it('compares a run of changes in one task once, and before a file operation that follows them', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const files = [];
    // With the change and the rename below, one event short of a burst.
    for (let index = 0; index < BURST_EVENT_COUNT - 3; index++) {
      files.push(await app.vault.create(`Note ${String(index)}.md`, ''));
    }
    vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation(noop);
    const engine = new LinkEngine({ app, notify: noop });
    engine.initialize();
    const update = vi.spyOn(engine, 'update').mockImplementation(noop);
    const updateMany = vi.spyOn(engine, 'updateMany').mockImplementation(noop);
    const component = new LinkEngineComponent({ app, engine });
    component.load();
    for (const file of files) {
      app.metadataCache.trigger('resolve', file);
    }
    await nextTask();
    expect(update).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledOnce();
    expect(vi.mocked(updateMany).mock.calls[0]?.[0]).toHaveLength(files.length);
    const first = ensureNonNullable(files[0]);
    app.metadataCache.trigger('changed', first, '', {});
    app.vault.trigger('rename', first, 'Old.md');
    app.metadataCache.trigger('resolved');
    expect(updateMany).toHaveBeenLastCalledWith([
      { kind: 'changed', path: first.path },
      { kind: 'rename', oldPath: 'Old.md', path: first.path }
    ]);
    await nextTask();
    expect(updateMany).toHaveBeenCalledTimes(2);
    component.unload();
  });

  it('does not initialize a plugin that was unloaded before layout ready', () => {
    const app = App.createConfigured__().asOriginalType__();
    const layouts: (() => void)[] = [];
    vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation((callback) => {
      layouts.push(callback);
    });
    const engine = new LinkEngine({ app, notify: noop });
    vi.spyOn(engine, 'initializeInBatches');
    const component = new LinkEngineComponent({ app, engine });
    component.load();
    component.unload();
    ensureNonNullable(layouts[0])();
    expect(vi.mocked(engine.initializeInBatches)).not.toHaveBeenCalled();
  });

  it('queues a burst of outside changes, ignores resolved cycles inside it, and compares once in slices after it is quiet', async () => {
    vi.useFakeTimers();
    try {
      const app = App.createConfigured__().asOriginalType__();
      const files = [];
      for (let index = 0; index < BURST_EVENT_COUNT; index++) {
        files.push(await app.vault.create(`Note ${String(index)}.md`, ''));
      }
      vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation(noop);
      const engine = new LinkEngine({ app, notify: noop });
      engine.initialize();
      const updateMany = vi.spyOn(engine, 'updateMany').mockImplementation(noop);
      const updateManyInSlices = vi.spyOn(engine, 'updateManyInSlices').mockResolvedValue();
      const dropVanishedSources = vi.spyOn(engine, 'dropVanishedSources').mockReturnValue([]);
      const component = new LinkEngineComponent({ app, engine });
      component.load();
      expect(component.pendingChangeCount).toBe(0);
      for (const file of files) {
        app.vault.trigger('rename', file, `Old/${file.path}`);
      }
      expect(component.pendingChangeCount).toBe(BURST_EVENT_COUNT + 1);
      app.metadataCache.trigger('resolved');
      app.metadataCache.trigger('changed', ensureNonNullable(files[0]), '', {});
      await vi.advanceTimersByTimeAsync(0);
      expect(updateMany).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(CHANGE_QUIET_IN_MILLISECONDS - 1);
      app.metadataCache.trigger('resolve', ensureNonNullable(files[1]));
      // Obsidian re-resolves the same notes many times after an outside batch; each path waits in the queue once.
      for (let index = 0; index < BURST_EVENT_COUNT; index++) {
        app.metadataCache.trigger('resolve', ensureNonNullable(files[1]));
        app.metadataCache.trigger('changed', ensureNonNullable(files[0]), '', {});
      }
      expect(component.pendingChangeCount).toBe(BURST_EVENT_COUNT + 3);
      await vi.advanceTimersByTimeAsync(CHANGE_QUIET_IN_MILLISECONDS - 1);
      expect(updateManyInSlices).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(updateManyInSlices).toHaveBeenCalledOnce();
      expect(vi.mocked(updateManyInSlices).mock.calls[0]?.[0]).toHaveLength(BURST_EVENT_COUNT + 2);
      expect(dropVanishedSources).toHaveBeenCalledOnce();
      expect(component.pendingChangeCount).toBe(0);
      // After the burst, edits go to the engine again at the end of their task.
      app.metadataCache.trigger('changed', ensureNonNullable(files[0]), '', {});
      await vi.advanceTimersByTimeAsync(0);
      expect(updateMany).toHaveBeenCalledExactlyOnceWith([{ kind: 'changed', path: ensureNonNullable(files[0]).path }]);
      component.unload();
    } finally {
      vi.useRealTimers();
    }
  });

  it('arms one quiet timer per burst, however many events it holds', async () => {
    vi.useFakeTimers();
    try {
      const app = App.createConfigured__().asOriginalType__();
      const file = await app.vault.create('Note.md', '');
      vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation(noop);
      const engine = new LinkEngine({ app, notify: noop });
      engine.initialize();
      const updateManyInSlices = vi.spyOn(engine, 'updateManyInSlices').mockResolvedValue();
      const component = new LinkEngineComponent({ app, engine });
      component.load();
      const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
      for (let index = 0; index < BURST_EVENT_COUNT * 10; index++) {
        app.vault.trigger('rename', file, 'Old.md');
      }
      expect(setTimeoutSpy).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(CHANGE_QUIET_IN_MILLISECONDS);
      expect(updateManyInSlices).toHaveBeenCalledOnce();
      component.unload();
    } finally {
      vi.useRealTimers();
    }
  });

  it('queues nothing before the engine has a snapshot to compare with', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const file = await app.vault.create('Note.md', '');
    vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation(noop);
    const engine = new LinkEngine({ app, notify: noop });
    const component = new LinkEngineComponent({ app, engine });
    component.load();
    app.metadataCache.trigger('changed', file, '', {});
    app.vault.trigger('rename', file, 'Old.md');
    app.vault.trigger('delete', file);
    expect(component.pendingChangeCount).toBe(0);
    component.unload();
  });

  it('hands the changes of a task to a burst that began in the same task, each path once', async () => {
    vi.useFakeTimers();
    try {
      const app = App.createConfigured__().asOriginalType__();
      const files = [];
      for (let index = 0; index < BURST_EVENT_COUNT - 1; index++) {
        files.push(await app.vault.create(`Note ${String(index)}.md`, ''));
      }
      vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation(noop);
      const engine = new LinkEngine({ app, notify: noop });
      engine.initialize();
      const updateMany = vi.spyOn(engine, 'updateMany').mockImplementation(noop);
      const updateManyInSlices = vi.spyOn(engine, 'updateManyInSlices').mockResolvedValue();
      vi.spyOn(engine, 'dropVanishedSources').mockReturnValue([]);
      const component = new LinkEngineComponent({ app, engine });
      component.load();
      for (const file of files) {
        app.metadataCache.trigger('resolve', file);
      }
      // The event that makes the burst queues its path, which the task's deferred changes already hold.
      app.metadataCache.trigger('resolve', ensureNonNullable(files[0]));
      await vi.advanceTimersByTimeAsync(0);
      expect(updateMany).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(CHANGE_QUIET_IN_MILLISECONDS);
      expect(updateManyInSlices).toHaveBeenCalledExactlyOnceWith(files.map((file) => ({ kind: 'resolved', path: file.path })));
      component.unload();
    } finally {
      vi.useRealTimers();
    }
  });

  it('compares a rename that no resolved event follows once the events are quiet', async () => {
    vi.useFakeTimers();
    try {
      const app = App.createConfigured__().asOriginalType__();
      const file = await app.vault.create('Source.md', '');
      vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation(noop);
      const engine = new LinkEngine({ app, notify: noop });
      engine.initialize();
      const updateMany = vi.spyOn(engine, 'updateMany').mockImplementation(noop);
      const component = new LinkEngineComponent({ app, engine });
      component.load();
      // Steady edits slower than a burst go straight to the engine, however many there are.
      for (let index = 0; index < BURST_EVENT_COUNT * 2; index++) {
        app.metadataCache.trigger('resolve', file);
        await vi.advanceTimersByTimeAsync(100);
      }
      const steadyCount = BURST_EVENT_COUNT * 2;
      expect(updateMany).toHaveBeenCalledTimes(steadyCount);
      app.vault.trigger('delete', file);
      await vi.advanceTimersByTimeAsync(CHANGE_QUIET_IN_MILLISECONDS);
      expect(updateMany).toHaveBeenLastCalledWith([{ kind: 'delete', path: file.path }]);
      // A queued change that a resolved event already compared leaves nothing for the timer.
      app.vault.trigger('delete', file);
      app.metadataCache.trigger('resolved');
      await vi.advanceTimersByTimeAsync(CHANGE_QUIET_IN_MILLISECONDS);
      expect(updateMany).toHaveBeenCalledTimes(steadyCount + 2);
      // An unloaded component compares nothing.
      app.vault.trigger('delete', file);
      component.unload();
      await vi.advanceTimersByTimeAsync(CHANGE_QUIET_IN_MILLISECONDS);
      expect(updateMany).toHaveBeenCalledTimes(steadyCount + 2);
    } finally {
      vi.useRealTimers();
    }
  });
});

async function nextTask(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
