import type {
  App,
  CachedMetadata
} from 'obsidian';

import { ComponentEx } from '@mnaoumov/obsidian-lib/components/component-ex';

import type { LinkEngine } from './link-engine.ts';
import type { SeverityLevels } from './problem-severity.ts';

import {
  NOTE_SETTINGS_PROPERTY,
  readNoteSeverityLevels
} from './problem-severity.ts';

/**
Lifecycle dependencies for per-note severity levels.
*/
export interface NoteSeverityComponentConstructorParams {
  readonly app: App;
  readonly engine: LinkEngine;
}

/**
Reads the levels notes set for their own problems, and re-publishes a note's problems when its
{@link NOTE_SETTINGS_PROPERTY} property changes, so the levels it sets apply at once. Only that note is published again,
and nothing is judged again, because a level is read when problems are listed.
*/
export class NoteSeverityComponent extends ComponentEx {
  private readonly app: App;
  private readonly engine: LinkEngine;
  /**
  The levels per note, until its metadata changes. A level is read for every listed problem, and reading the metadata
  cache for each one is slow where another plugin wraps it.
  */
  private readonly levels = new Map<string, null | SeverityLevels>();
  /**
  The property's value per note, as JSON, for the notes that have it.
  */
  private readonly values = new Map<string, string>();

  public constructor(params: NoteSeverityComponentConstructorParams) {
    super();
    this.app = params.app;
    this.engine = params.engine;
  }

  /**
  The levels a note sets for its own problems, or `null` when it sets none.
  */
  public getLevels(path: string): null | SeverityLevels {
    const knownLevels = this.levels.get(path);
    if (knownLevels !== undefined) {
      return knownLevels;
    }
    const cache = this.app.metadataCache.getCache(path);
    if (!cache) {
      // Not indexed yet, or not a note.
      return null;
    }
    const levels = readNoteSeverityLevels(cache.frontmatter);
    this.levels.set(path, levels);
    const json = readPropertyJson(cache);
    if (json !== null) {
      this.values.set(path, json);
    }
    return levels;
  }

  public override onload(): void {
    this.registerEvent(this.app.metadataCache.on('changed', (file, _data, cache) => {
      this.levels.delete(file.path);
      const json = readPropertyJson(cache);
      if (json === (this.values.get(file.path) ?? null)) {
        return;
      }
      if (json === null) {
        this.values.delete(file.path);
      } else {
        this.values.set(file.path, json);
      }
      this.engine.refreshSeverities([file.path]);
    }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      this.levels.delete(oldPath);
      this.levels.delete(file.path);
      const json = this.values.get(oldPath);
      if (json === undefined) {
        return;
      }

      this.values.delete(oldPath);
      this.values.set(file.path, json);
    }));
    this.registerEvent(this.app.vault.on('delete', (file) => {
      this.levels.delete(file.path);
      this.values.delete(file.path);
    }));
  }
}

function readPropertyJson(cache: CachedMetadata): null | string {
  const value: unknown = cache.frontmatter?.[NOTE_SETTINGS_PROPERTY];
  return value === undefined ? null : JSON.stringify(value);
}
