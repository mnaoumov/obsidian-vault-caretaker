import type { App } from 'obsidian';

import { ComponentEx } from '@mnaoumov/obsidian-lib/components/component-ex';

import type { LinkEngine } from './link-engine.ts';

import { NOTE_SEVERITY_PROPERTY } from './problem-severity.ts';

/**
Lifecycle dependencies for per-note severity levels.
*/
export interface NoteSeverityComponentConstructorParams {
  readonly app: App;
  readonly engine: LinkEngine;
}

/**
Re-publishes a note's problems when its {@link NOTE_SEVERITY_PROPERTY} property changes, so the levels it sets apply at
once. Only that note is published again, and nothing is judged again, because a level is read when problems are listed.
*/
export class NoteSeverityComponent extends ComponentEx {
  private readonly app: App;
  private readonly engine: LinkEngine;
  /**
  The property's value per note, as JSON, for the notes that have it.
  */
  private readonly values = new Map<string, string>();

  public constructor(params: NoteSeverityComponentConstructorParams) {
    super();
    this.app = params.app;
    this.engine = params.engine;
  }

  public override onload(): void {
    this.registerEvent(this.app.metadataCache.on('changed', (file, _data, cache) => {
      const value: unknown = cache.frontmatter?.[NOTE_SEVERITY_PROPERTY];
      const json = value === undefined ? undefined : JSON.stringify(value);
      if (json === this.values.get(file.path)) {
        return;
      }
      if (json === undefined) {
        this.values.delete(file.path);
      } else {
        this.values.set(file.path, json);
      }
      this.engine.refreshSeverities([file.path]);
    }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      const json = this.values.get(oldPath);
      if (json === undefined) {
        return;
      }

      this.values.delete(oldPath);
      this.values.set(file.path, json);
    }));
    this.registerEvent(this.app.vault.on('delete', (file) => {
      this.values.delete(file.path);
    }));
  }
}
