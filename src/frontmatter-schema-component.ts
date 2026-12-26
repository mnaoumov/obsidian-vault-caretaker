import type {
  App,
  TAbstractFile,
  TFile
} from 'obsidian';

import { ComponentEx } from '@mnaoumov/obsidian-lib/components/component-ex';
import {
  isFileSystemTimeoutError,
  retryOnFileSystemTimeout
} from '@mnaoumov/obsidian-lib/file-system-timeout';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';

import type {
  CompiledFrontmatterSchema,
  FrontmatterSchemaAssignment,
  FrontmatterSchemaViolation
} from './frontmatter-schema.ts';
import type { LinkEngine } from './link-engine.ts';

import {
  collectSchemaReferences,
  compileFrontmatterSchema,
  describeSchemaFailure,
  getAssignmentsFor,
  parseFrontmatterSchemaAssignments,
  parseSchemaText
} from './frontmatter-schema.ts';
import { StartupScanScheduler } from './startup-scan-scheduler.ts';

/**
How long a run of schema file events waits for quiet before the schemas are loaded again.
*/
export const SCHEMA_RELOAD_DELAY_IN_MILLISECONDS = 500;

/**
How long after a schema file could not be read, because the vault was too busy, the schemas are loaded again.
*/
export const TIMED_OUT_SCHEMA_RELOAD_DELAY_IN_MILLISECONDS = 60_000;

/**
Lifecycle dependencies for frontmatter schema checks.
*/
export interface FrontmatterSchemaComponentConstructorParams {
  readonly app: App;
  readonly engine: LinkEngine;
  /**
  The lines of the schema setting, `<path or glob>: <schema file>`.
  */
  readonly getSchemaLines: () => readonly string[];
  /**
  Whether the check reports at all; nothing is loaded or judged while it is off.
  */
  readonly isEnabled: () => boolean;
  /**
  Runs the whole-vault scan after Obsidian's indexing, in batches; one of its own when absent.
  */
  readonly scheduler?: StartupScanScheduler;
}

interface LoadedSchemas {
  readonly assignments: readonly FrontmatterSchemaAssignment[];
  /**
  Each schema file the setting names, built, or `null` when it cannot be used.
  */
  readonly compiled: ReadonlyMap<string, CompiledFrontmatterSchema | null>;
}

/**
Holds each note's frontmatter to the JSON Schemas the settings assign to it, from the metadata cache, so no note is
read. In continuous mode every note is judged at layout ready and on each metadata change; a schema file that changes
loads the schemas again and judges every note again.
*/
export class FrontmatterSchemaComponent extends ComponentEx {
  private active = false;
  private readonly app: App;
  private readonly engine: LinkEngine;
  private readonly getSchemaLines: () => readonly string[];
  private readonly isEnabled: () => boolean;
  private loaded: null | Promise<LoadedSchemas> = null;
  /**
  On demand, the paths that listed a schema problem before a refresh dropped it, kept until a refresh judges them again,
  so a second refresh before the first one's load ends loses none of them.
  */
  private readonly pathsToJudgeAgain = new Set<string>();
  private reloadTimer: null | number = null;
  private scanGeneration = 0;
  private readonly scheduler: StartupScanScheduler;
  /**
  Every file the loaded schemas were built from or looked for, so an edit, create, rename or delete of one reloads them.
  */
  private schemaFilePaths = new Set<string>();

  public constructor(params: FrontmatterSchemaComponentConstructorParams) {
    super();
    this.app = params.app;
    this.engine = params.engine;
    this.getSchemaLines = params.getSchemaLines;
    this.isEnabled = params.isEnabled;
    this.scheduler = params.scheduler ?? new StartupScanScheduler({ app: params.app });
  }

  /**
  Judges one note now, whatever the check mode.
  */
  public async check(path: string): Promise<void> {
    if (!this.active) {
      return;
    }
    const schemas = await this.getLoaded();
    // The component may unload while the schemas load.
    if (this.isInactive()) {
      return;
    }
    this.judge(path, schemas);
  }

  public override onload(): void {
    this.active = true;
    this.register(() => {
      this.active = false;
      this.cancelReload();
    });
    this.registerEvent(this.app.metadataCache.on('changed', (file) => {
      // Until the first scan starts, the scan still to come judges the note.
      if (this.getSchemaLines().length === 0 || (this.scheduler.isAwaitingFirstScan && this.engine.isContinuous('schema')) || !this.engine.isWatched(file.path, 'schema')) {
        return;
      }
      invokeAsyncSafely(() => this.check(file.path));
    }));
    this.registerEvent(this.app.vault.on('modify', (file) => {
      this.onFileEvent(file.path);
    }));
    this.registerEvent(this.app.vault.on('create', (file) => {
      this.onFileEvent(file.path);
    }));
    this.registerEvent(this.app.vault.on('delete', (file) => {
      this.onFileEvent(file.path);
    }));
    this.registerEvent(this.app.vault.on('rename', (file: TAbstractFile, oldPath: string) => {
      this.onFileEvent(oldPath, file.path);
    }));
    this.app.workspace.onLayoutReady(() => {
      this.refresh();
    });
  }

  /**
  Loads the schemas again and judges again: every note in continuous mode, otherwise the notes that list a schema
  problem. Called at start, after a settings or mode change, and after a schema file changed.
  */
  public refresh(): void {
    this.scanGeneration++;
    this.loaded = null;
    const generation = this.scanGeneration;
    for (const path of this.engine.clearSchemaViolations()) {
      this.pathsToJudgeAgain.add(path);
    }
    if (!this.active || !this.isEnabled()) {
      this.pathsToJudgeAgain.clear();
      this.schemaFilePaths = new Set();
      return;
    }
    if (!this.engine.isContinuous('schema')) {
      invokeAsyncSafely(async () => {
        const schemas = await this.getLoaded();
        if (this.scanGeneration !== generation || !this.active) {
          return;
        }
        const paths = [...this.pathsToJudgeAgain];
        this.pathsToJudgeAgain.clear();
        for (const path of paths) {
          this.judge(path, schemas);
        }
      });
      return;
    }
    // The scan judges every note, those included.
    this.pathsToJudgeAgain.clear();
    invokeAsyncSafely(() => this.scan(generation));
  }

  private cancelReload(): void {
    if (this.reloadTimer === null) {
      return;
    }

    window.clearTimeout(this.reloadTimer);
    this.reloadTimer = null;
  }

  private getLoaded(): Promise<LoadedSchemas> {
    this.loaded ??= this.loadSchemas();
    return this.loaded;
  }

  private isInactive(): boolean {
    return !this.active;
  }

  /**
  Publishes a note's violations of every schema that covers it; a path that is no longer a note lists nothing.
  */
  private judge(path: string, schemas: LoadedSchemas): void {
    const file = this.app.vault.getFileByPath(path);
    if (file?.extension !== 'md') {
      // A schema file's own failure is published by the load, never cleared here.
      if (!schemas.compiled.has(path)) {
        this.engine.setSchemaViolations(path, []);
      }
      return;
    }
    const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const violations: FrontmatterSchemaViolation[] = [];
    for (const assignment of getAssignmentsFor(path, schemas.assignments)) {
      const schema = schemas.compiled.get(assignment.schemaPath);
      if (!schema) {
        continue;
      }
      try {
        violations.push(...schema.validate(frontmatter));
      } catch (error) {
        // A `$ref` the load could not follow (an absolute address) is found only while validating.
        this.engine.setSchemaViolations(assignment.schemaPath, [describeSchemaFailure(assignment.schemaPath, error)]);
      }
    }
    this.engine.setSchemaViolations(path, violations);
  }

  /**
  Reads every schema file the setting names and the files their relative `$ref`s reach, and builds each one. A schema
  that cannot be built is listed as one problem on its file.
  */
  private async loadSchemas(): Promise<LoadedSchemas> {
    const assignments = parseFrontmatterSchemaAssignments(this.getSchemaLines());
    const compiled = new Map<string, CompiledFrontmatterSchema | null>();
    const filePaths = new Set<string>();
    let hasTimedOut = false;
    const texts = new Map<string, unknown>();
    for (const schemaPath of new Set(assignments.map((assignment) => assignment.schemaPath))) {
      try {
        const schemas = await this.readSchemaSet(schemaPath, texts, filePaths);
        compiled.set(schemaPath, await compileFrontmatterSchema(schemaPath, schemas));
        this.engine.setSchemaViolations(schemaPath, []);
      } catch (error) {
        compiled.set(schemaPath, null);
        if (isFileSystemTimeoutError(error)) {
          // The vault was too busy, which says nothing about the schema, so nothing is listed and the load runs again.
          hasTimedOut = true;
          continue;
        }
        this.engine.setSchemaViolations(schemaPath, [describeSchemaFailure(schemaPath, error)]);
      }
    }
    this.schemaFilePaths = filePaths;
    if (hasTimedOut && this.active) {
      this.scheduleReload(TIMED_OUT_SCHEMA_RELOAD_DELAY_IN_MILLISECONDS);
    }
    return { assignments, compiled };
  }

  private onFileEvent(...paths: readonly string[]): void {
    if (!this.active || paths.every((path) => !this.schemaFilePaths.has(path))) {
      return;
    }
    this.scheduleReload(SCHEMA_RELOAD_DELAY_IN_MILLISECONDS);
  }

  private async readSchemaFile(path: string, filePaths: Set<string>): Promise<unknown> {
    filePaths.add(path);
    const file: null | TFile = this.app.vault.getFileByPath(path);
    if (!file) {
      throw new Error(`The schema file ${path} does not exist.`);
    }
    const text = await retryOnFileSystemTimeout({
      operationFunction: () => this.app.vault.cachedRead(file),
      operationName: `Read the schema file ${path}`
    });
    try {
      return parseSchemaText(text);
    } catch (error) {
      throw new Error(`${path} does not parse as JSON or YAML: ${String(error)}`, { cause: error });
    }
  }

  /**
  The schema file and every vault file its relative `$ref`s reach, each read once per load.
  */
  private async readSchemaSet(schemaPath: string, texts: Map<string, unknown>, filePaths: Set<string>): Promise<ReadonlyMap<string, unknown>> {
    const schemas = new Map<string, unknown>();
    const queue = [schemaPath];
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      if (schemas.has(path)) {
        continue;
      }
      let schema = texts.get(path);
      if (!texts.has(path)) {
        schema = await this.readSchemaFile(path, filePaths);
        texts.set(path, schema);
      }
      filePaths.add(path);
      schemas.set(path, schema);
      queue.push(...collectSchemaReferences(schema, path));
    }
    return schemas;
  }

  private async scan(generation: number): Promise<void> {
    const isCancelled = (): boolean => !this.active || this.scanGeneration !== generation || !this.engine.isContinuous('schema');
    const schemas = await this.getLoaded();
    if (isCancelled() || schemas.assignments.length === 0) {
      return;
    }
    await this.scheduler.schedule({
      isCancelled,
      items: () => this.app.vault.getMarkdownFiles(),
      // Judging reads only the metadata cache, so the scheduler's check before each batch is soon enough to stop.
      processBatch: (files) => {
        for (const file of files) {
          this.judge(file.path, schemas);
        }
      }
    });
  }

  private scheduleReload(delayInMilliseconds: number): void {
    this.cancelReload();
    this.reloadTimer = window.setTimeout(() => {
      this.reloadTimer = null;
      this.refresh();
    }, delayInMilliseconds);
  }
}
