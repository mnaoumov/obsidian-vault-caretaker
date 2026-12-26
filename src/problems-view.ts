import type { WorkspaceLeaf } from 'obsidian';

import { confirm } from '@mnaoumov/obsidian-lib/modals/confirm';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { yieldToEventLoop } from '@mnaoumov/typescript-lib/event-loop-turn';
import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import {
  Component,
  ItemView,
  MarkdownView,
  Menu,
  setIcon
} from 'obsidian';

import type { CheckScope } from './check-scope.ts';
import type { LinkProblem } from './link-model.ts';
import type { MissingTargetClass } from './missing-targets.ts';
import type { Plugin } from './plugin.ts';
import type { ProblemGrouping } from './problem-filter.ts';
import type { UnambiguousFixPlan } from './problem-fixes.ts';
import type { ListedProblem } from './problem-list.ts';

import {
  describeScope,
  VAULT_SCOPE
} from './check-scope.ts';
import {
  MISSING_TARGET_CLASS_LABELS,
  MissingTargetClassifier
} from './missing-targets.ts';
import { CheckMode } from './plugin-settings.ts';
import {
  describeLocation,
  groupListedProblems,
  PROBLEM_KIND_LABELS
} from './problem-filter.ts';
import { describePlanExtent } from './problem-fixes.ts';
import { ProblemList } from './problem-list.ts';
import {
  isProblemSeverity,
  PROBLEM_SEVERITY_LABELS,
  ProblemSeverity,
  REPORTED_SEVERITIES
} from './problem-severity.ts';

/**
The workspace persists this view type across reloads.
*/
export const PROBLEMS_VIEW_TYPE = 'vault-caretaker-problems';

/**
A group with more problems than this starts collapsed, so one noisy note cannot push every other note off screen.
*/
export const PROBLEMS_COLLAPSE_THRESHOLD = 10;

/**
How many groups, and how many rows inside one group, are rendered before a Show more button.

Paging bounds the DOM of one render whatever the vault holds: a result the size of the 27 MB consistency report
renders the same few hundred elements as a small one, and the rest is one click away.
*/
export const PROBLEMS_PAGE_SIZE = 100;

/**
How many fixes the Fix all preview lists by name before counting the rest.
*/
export const FIX_PREVIEW_LIMIT = 50;

/**
The shortest time between two renders the engine's changes cause; a change within it renders once at its end.

A whole-vault check publishes note after note, and each render passes over every problem, so rendering per change made
the check quadratic in the vault's size.
*/
export const PROBLEMS_RENDER_THROTTLE_IN_MILLISECONDS = 250;

/**
When one block of the view's work stops taking up more: reading changed notes, classifying missing targets and drawing
groups share it, and what is left goes on in the next task. The step running then still ends, so a block stays under the
50 ms that make a long task.
*/
export const PROBLEMS_BLOCK_IN_MILLISECONDS = 10;

/**
How long the vault's names and the missing targets must stay unchanged before the view classifies missing targets again.

Classifying indexes every file of the vault, so doing it per event made a bulk rename of 2,750 files hold the main
thread for 13 minutes. While a burst lasts, the known classes stay and a new missing target has no label. The
classifying itself runs in blocks of {@link PROBLEMS_BLOCK_IN_MILLISECONDS}.
*/
export const PROBLEMS_CLASSIFY_QUIET_IN_MILLISECONDS = 2000;

/**
One drawn group. It is drawn again only when its {@link GroupSection.signature} changes.
*/
interface GroupSection {
  /**
  Holds the listeners of the group's elements.
  */
  readonly component: Component;
  readonly element: HTMLElement;
  /**
  The rows' problems, replaced when a note judged again lists the same ones, so a click acts on the current ones.
  */
  readonly rows: RowProblem[];
  /**
  Everything the group shows.
  */
  readonly signature: string;
}

/**
What drawing one group needs.
*/
interface GroupToDraw {
  readonly isExpanded: boolean;
  readonly key: string;
  readonly limit: number;
  readonly problems: readonly ListedProblem[];
  readonly title: string;
}

/**
What an export of the view writes.
*/
interface ShownProblems {
  readonly problems: readonly LinkProblem[];
  readonly scope: CheckScope;
}

class RowProblem {
  public constructor(public problem: LinkProblem) {}
}

/**
A live, keyboard-accessible projection of the shared diagnostics snapshot.
*/
export class ProblemsView extends ItemView {
  /**
  An Expand all or Collapse all choice, which overrides the size-based default until a group is toggled.
  */
  private allExpanded: boolean | null = null;
  /**
  What the last check covered, or the whole vault.
  */
  private checkScope = VAULT_SCOPE;
  /**
  Each group's explicit toggle, keyed by grouping and group key, kept across live re-renders.
  */
  private readonly expanded = new Map<string, boolean>();
  private folder = '';
  private folderInputEl: HTMLInputElement | null = null;
  private grouping: ProblemGrouping = 'file';
  private groupLimit = PROBLEMS_PAGE_SIZE;
  private readonly groupsEl = createDiv();
  /**
  Hides links to a missing file with no candidate, so a vault of intentional unresolved links does not bury the breaks.
  */
  private hidePlanned = false;
  private isClassifying = false;
  /**
  Whether the next task goes on with work the last block left.
  */
  private isContinuing = false;
  /**
  Whether the next block of a list read in blocks draws it.
  */
  private isDrawDue = false;
  private isOpen = false;
  /**
  Whether the changes of the engine caused the render in progress, rather than the user.
  */
  private isRenderOfChange = false;
  /**
  Whether something changed while the view was not shown, so it renders as soon as it is.
  */
  private isStale = false;
  private kind = '';
  private lastRenderAt = -Infinity;
  private listFooterEl: HTMLElement | null = null;
  private listHeaderEl: HTMLElement | null = null;
  private readonly missingTargetClassifier = new MissingTargetClassifier(this.app, (): readonly string[] => this.owner.pluginSettings.folderNoteFileNames);
  private pendingClassifyTimeoutId: null | number = null;
  private pendingRenderTimeoutId: null | number = null;
  private readonly problemList = new ProblemList({
    getIgnoredPaths: (): readonly string[] => this.owner.pluginSettings.ignoredPaths,
    getLevel: (problem): ProblemSeverity => this.owner.getProblemSeverity(problem),
    getPaths: (): Iterable<string> => this.owner.getProblemPaths(),
    getProblems: (path): readonly LinkProblem[] => this.owner.getProblemsOfPath(path)
  });

  /**
  The groups the last block left to draw.
  */
  private remainingGroups: null | ReadonlyMap<string, readonly ListedProblem[]> = null;

  private readonly rowLimits = new Map<string, number>();
  private readonly sections = new Map<string, GroupSection>();
  /**
  The one level to show, or every level.
  */
  private severity: '' | ProblemSeverity = '';
  /**
  Holds the listeners of the elements above and below the groups, drawn again on every render.
  */
  private readonly surroundings = this.addChild(new Component());
  /**
  Holds the listener on the document the view is in, which changes when the view moves to another window.
  */
  private readonly visibilityListeners = this.addChild(new Component());

  public constructor(leaf: WorkspaceLeaf, private readonly owner: Plugin) {
    super(leaf);
  }

  public override getDisplayText(): string {
    return 'Problems';
  }

  public override getIcon(): string {
    return 'list-checks';
  }

  /**
  The problems the current filters show (every page, collapsed groups included), and the part of the vault they cover.
  */
  public getShown(): ShownProblems {
    this.problemList.update();
    return { problems: [...this.getShownGroups().values()].flat().map(({ problem }) => problem), scope: this.checkScope };
  }

  public override getViewType(): string {
    return PROBLEMS_VIEW_TYPE;
  }

  public override async onOpen(): Promise<void> {
    for (const key of this.sections.keys()) {
      this.removeSection(key);
    }
    this.contentEl.empty();
    this.contentEl.addClass('vault-caretaker-view');
    const controls = this.contentEl.createDiv({ cls: 'vault-caretaker-filters' });
    const kind = controls.createEl('select', { attr: { 'aria-label': 'Problem kind' } });
    for (const value of ['', 'link', 'embed', 'frontmatter', 'reference', 'syntax', 'schema', 'html', 'external-url', 'misplaced-attachment', 'path', 'spelling', 'community-plugin']) {
      kind.createEl('option', { text: value || 'All kinds', value });
    }
    kind.value = this.kind;
    this.registerDomEvent(kind, 'change', () => {
      this.kind = kind.value;
      this.groupLimit = PROBLEMS_PAGE_SIZE;
      this.render();
    });
    const severity = controls.createEl('select', { attr: { 'aria-label': 'Severity' } });
    severity.createEl('option', { text: 'All severities', value: '' });
    for (const value of REPORTED_SEVERITIES) {
      severity.createEl('option', { text: PROBLEM_SEVERITY_LABELS[value], value });
    }
    severity.value = this.severity;
    this.registerDomEvent(severity, 'change', () => {
      const value = severity.value;
      this.severity = isProblemSeverity(value) ? value : '';
      this.groupLimit = PROBLEMS_PAGE_SIZE;
      this.render();
    });
    const folder = controls.createEl('input', { attr: { 'aria-label': 'Folder', 'placeholder': 'Folder (including subfolders)', 'type': 'text' } });
    folder.value = this.folder;
    this.folderInputEl = folder;
    this.registerDomEvent(folder, 'input', () => {
      this.folder = folder.value;
      this.groupLimit = PROBLEMS_PAGE_SIZE;
      this.render();
    });
    const grouping = controls.createEl('select', { attr: { 'aria-label': 'Group by' } });
    grouping.createEl('option', { text: 'Group by file', value: 'file' });
    grouping.createEl('option', { text: 'Group by kind', value: 'kind' });
    grouping.value = this.grouping;
    this.registerDomEvent(grouping, 'change', () => {
      this.grouping = grouping.value === 'kind' ? 'kind' : 'file';
      this.groupLimit = PROBLEMS_PAGE_SIZE;
      this.render();
    });
    const hidePlannedLabel = controls.createEl('label', { cls: 'vault-caretaker-hide-planned' });
    const hidePlanned = hidePlannedLabel.createEl('input', { type: 'checkbox' });
    hidePlanned.checked = this.hidePlanned;
    hidePlannedLabel.appendText('Hide planned notes');
    hidePlannedLabel.setAttribute('aria-label', 'Hide links to notes that do not exist yet and have no similar note');
    this.registerDomEvent(hidePlanned, 'change', () => {
      this.hidePlanned = hidePlanned.checked;
      this.groupLimit = PROBLEMS_PAGE_SIZE;
      this.render();
    });
    const classifier = this.missingTargetClassifier;
    const invalidate = (): void => {
      classifier.invalidate();
      this.scheduleClassify();
    };
    this.registerEvent(this.app.vault.on('create', invalidate));
    this.registerEvent(this.app.vault.on('delete', invalidate));
    this.registerEvent(this.app.vault.on('rename', invalidate));
    this.registerEvent(this.app.metadataCache.on('changed', (file, _data, cache) => {
      if (classifier.onMetadataChanged(file.path, cache.frontmatter)) {
        this.scheduleClassify();
      }
    }));
    for (const [text, isExpanded] of [['Expand all', true], ['Collapse all', false]] as const) {
      const button = controls.createEl('button', { cls: 'vault-caretaker-toggle-all', text });
      this.registerDomEvent(button, 'click', () => {
        this.allExpanded = isExpanded;
        this.expanded.clear();
        this.render();
      });
    }
    const fixAll = controls.createEl('button', {
      attr: { 'aria-label': 'Apply the one quick fix of every shown problem that has exactly one, after a preview' },
      cls: 'vault-caretaker-fix-all',
      text: 'Fix all unambiguous'
    });
    this.registerDomEvent(fixAll, 'click', () => {
      invokeAsyncSafely(() => this.fixAllUnambiguous(fixAll));
    });
    const exportButton = controls.createEl('button', {
      attr: { 'aria-label': 'Write the shown problems to a note' },
      cls: 'vault-caretaker-export',
      text: 'Export'
    });
    this.registerDomEvent(exportButton, 'click', () => {
      invokeAsyncSafely(() => this.owner.exportProblems());
    });
    const listEl = this.contentEl.createDiv({ attr: { 'aria-live': 'polite' } });
    this.listHeaderEl = listEl.createDiv({ cls: 'vault-caretaker-list-header' });
    listEl.append(this.groupsEl);
    this.listFooterEl = listEl.createDiv();
    const subscription = this.owner.linkEngine?.onChanged(({ sourcePaths }) => {
      this.problemList.markChanged(sourcePaths);
      this.scheduleRender();
    });
    this.isOpen = true;
    this.register(() => {
      this.isOpen = false;
      this.cancelPendingRender();
      this.cancelPendingClassify();
    });
    if (subscription) {
      this.register(() => this.owner.linkEngine?.offref(subscription));
    }
    this.watchVisibility();
    this.register(this.contentEl.onWindowMigrated(() => {
      this.watchVisibility();
      this.renderIfStale();
    }));
    this.problemList.reset();
    this.render();
    await noopAsync();
  }

  /**
  Obsidian calls this when the view gets a size again too: its tab is selected, or its sidebar expands.
  */
  public override onResize(): void {
    super.onResize();
    this.renderIfStale();
  }

  /**
  Reads every problem again, after a change the engine does not publish such as a settings change, and renders now, or,
  while the view is not shown, once it is.
  */
  public refresh(): void {
    this.problemList.reset();
    this.renderWhenShown();
  }

  /**
  Renders now when the last render is old enough, otherwise once at the end of the throttle window. While the view is
  not shown, only marks it stale.
  */
  public scheduleRender(): void {
    if (this.pendingRenderTimeoutId !== null) {
      return;
    }
    // Asking whether the view is shown makes the browser lay the page out, so it is asked once per render, not per change.
    const wait = this.lastRenderAt + PROBLEMS_RENDER_THROTTLE_IN_MILLISECONDS - Date.now();
    if (wait <= 0) {
      this.renderChange();
      return;
    }
    this.pendingRenderTimeoutId = window.setTimeout(() => {
      this.pendingRenderTimeoutId = null;
      this.renderChange();
    }, wait);
  }

  /**
  Narrows the list to what a check covered, clearing the folder filter, which could hide its result.
  */
  public setScope(scope: CheckScope): void {
    this.checkScope = scope;
    this.folder = '';
    if (this.folderInputEl) {
      this.folderInputEl.value = '';
    }
    this.groupLimit = PROBLEMS_PAGE_SIZE;
    this.render();
  }

  private cancelPendingClassify(): void {
    if (this.pendingClassifyTimeoutId === null) {
      return;
    }
    window.clearTimeout(this.pendingClassifyTimeoutId);
    this.pendingClassifyTimeoutId = null;
  }

  private cancelPendingRender(): void {
    if (this.pendingRenderTimeoutId === null) {
      return;
    }
    window.clearTimeout(this.pendingRenderTimeoutId);
    this.pendingRenderTimeoutId = null;
  }

  /**
  Classifies missing targets until the deadline.

  @returns Whether every one is classified.
  */
  private classifyBlock(steps: Generator<void, void>, deadline: number): boolean {
    do {
      if (steps.next().done) {
        return true;
      }
    } while (performance.now() < deadline);
    return false;
  }

  /**
  Classifies the missing targets in blocks and renders their labels at the end. When the first block is enough, the
  render in progress shows them.
  */
  private async classifyInBlocks(deadline: number): Promise<void> {
    const steps = this.missingTargetClassifier.classify(this.problemList.getMissingPaths());
    if (this.classifyBlock(steps, deadline)) {
      return;
    }
    this.isClassifying = true;
    try {
      do {
        await yieldToEventLoop();
        if (!this.isOpen) {
          steps.return();
          return;
        }
      } while (!this.classifyBlock(steps, performance.now() + PROBLEMS_BLOCK_IN_MILLISECONDS));
    } finally {
      this.isClassifying = false;
    }
    this.renderWhenShown();
  }

  /**
  Classifies the missing targets now, or, when the engine is publishing new ones, once it is quiet.
  */
  private classifyWhenNeeded(deadline: number): void {
    const missingPaths = this.problemList.getMissingPaths();
    if (this.isRenderOfChange && this.missingTargetClassifier.hasUnknown(missingPaths)) {
      this.scheduleClassify();
      return;
    }
    if (this.pendingClassifyTimeoutId === null && !this.isClassifying && this.missingTargetClassifier.needsClassifying(missingPaths)) {
      invokeAsyncSafely(() => this.classifyInBlocks(deadline));
    }
  }

  private continueInNextTask(): void {
    if (this.isContinuing) {
      return;
    }
    this.isContinuing = true;
    invokeAsyncSafely(async () => {
      await yieldToEventLoop();
      this.isContinuing = false;
      if (this.isOpen) {
        this.continueUpdate();
      }
    });
  }

  /**
  Goes on reading the changed paths, and renders once all are read, or once the throttle allows showing a part of them.
  */
  private continueUpdate(): void {
    if (!this.isViewShown()) {
      this.isStale = true;
      return;
    }
    const deadline = performance.now() + PROBLEMS_BLOCK_IN_MILLISECONDS;
    if (this.remainingGroups) {
      this.drawGroups(this.remainingGroups, deadline);
      return;
    }
    if (!this.isDrawDue) {
      const isListRead = this.problemList.update(deadline);
      this.isDrawDue = isListRead || Date.now() - this.lastRenderAt >= PROBLEMS_RENDER_THROTTLE_IN_MILLISECONDS;
      // Drawing groups the whole list first, so it gets a block of its own when reading took this one.
      if (!this.isDrawDue || performance.now() >= deadline) {
        this.continueInNextTask();
        return;
      }
    }
    this.renderBlock();
  }

  private describeEmptyList(isListRead: boolean): string {
    if (!isListRead) {
      return 'Listing the problems...';
    }
    return this.isUnchecked() ? 'Nothing has been checked yet.' : 'No problems match these filters.';
  }

  /**
  The row's text: where the problem is and what it is.
  */
  private describeRow(problem: LinkProblem): string {
    const line = describeLocation(problem.row);
    // Grouped by kind, the heading no longer names the note, so each row does.
    return `${this.grouping === 'kind' ? `${problem.row.sourcePath}, ${line}` : line}: ${problem.message}`;
  }

  /**
  Draws the list, replacing only the groups that changed.
  */
  private draw(deadline: number, isListRead: boolean): void {
    const { listFooterEl, listHeaderEl } = this;
    if (!listFooterEl || !listHeaderEl) {
      return;
    }
    const groups = this.getShownGroups();
    this.surroundings.unload();
    this.surroundings.load();
    listHeaderEl.empty();
    listFooterEl.empty();
    const unit = this.grouping === 'kind' ? 'kind(s)' : 'file(s)';
    this.drawHeader(listHeaderEl, groups, unit);
    this.drawGroups(groups, deadline);
    this.renderShowMore(listFooterEl, this.surroundings, groups.size - this.groupLimit, unit, () => {
      this.groupLimit += PROBLEMS_PAGE_SIZE;
    });
    if (groups.size === 0) {
      listFooterEl.createEl('p', { text: this.describeEmptyList(isListRead) });
    }
  }

  /**
  Draws the groups until the deadline, and the rest in the next tasks, without grouping the whole list again.
  */
  private drawGroups(groups: ReadonlyMap<string, readonly ListedProblem[]>, deadline: number): void {
    const { groupsEl } = this;
    const page: GroupToDraw[] = [];
    for (const [key, problems] of groups) {
      if (page.length === this.groupLimit) {
        break;
      }
      page.push(this.getGroupToDraw(key, problems));
    }
    const pageKeys = new Set(page.map((group) => group.key));
    for (const key of this.sections.keys()) {
      if (!pageKeys.has(key)) {
        this.removeSection(key);
      }
    }
    let hasDrawn = false;
    let nextEl = groupsEl.firstElementChild;
    for (const group of page) {
      const signature = this.getSignature(group);
      let section = this.sections.get(group.key);
      if (section?.signature === signature) {
        for (const [index, row] of section.rows.entries()) {
          row.problem = ensureNonNullable(group.problems[index]).problem;
        }
      } else {
        if (hasDrawn && performance.now() >= deadline) {
          this.remainingGroups = groups;
          this.continueInNextTask();
          return;
        }
        if (section?.element === nextEl) {
          nextEl = nextEl.nextElementSibling;
        }
        this.removeSection(group.key);
        section = this.renderGroup(group, signature);
        this.sections.set(group.key, section);
        hasDrawn = true;
      }
      if (section.element === nextEl) {
        nextEl = nextEl.nextElementSibling;
      } else {
        groupsEl.insertBefore(section.element, nextEl);
      }
    }
    this.remainingGroups = null;
  }

  private drawHeader(listHeaderEl: HTMLElement, groups: ReadonlyMap<string, readonly ListedProblem[]>, unit: string): void {
    let total = 0;
    for (const problems of groups.values()) {
      total += problems.length;
    }
    const hiddenCount = this.hidePlanned ? this.problemList.paths.reduce((count, { problems }) => count + problems.filter((listedProblem) => this.isPlanned(listedProblem)).length, 0) : 0;
    listHeaderEl.createEl('p', {
      cls: 'vault-caretaker-summary',
      text: `${String(total)} problem(s) in ${String(groups.size)} ${unit}${hiddenCount > 0 ? `, ${String(hiddenCount)} planned note link(s) hidden` : ''}`
    });
    this.renderCheckStatus(listHeaderEl);
    const htmlStatus = this.owner.htmlCheckComponent?.statusMessage;
    if (htmlStatus && (this.kind === '' || this.kind === 'html')) {
      listHeaderEl.createEl('p', { cls: 'vault-caretaker-status', text: htmlStatus });
    }
  }

  /**
  Plans the one fix of every problem the filters show (every page, collapsed groups included), previews the plan and
  applies it as one Undo step once confirmed.
  */
  private async fixAllUnambiguous(button: HTMLButtonElement): Promise<void> {
    const problemFixes = this.owner.problemFixes;
    if (!problemFixes) {
      return;
    }
    button.disabled = true;
    try {
      const { problems } = this.getShown();
      const plan = await problemFixes.planUnambiguousFixes(problems);
      if (plan.fixes.length === 0) {
        this.owner.showMessage('No shown problem has exactly one quick fix: choose each fix by hand.');
        return;
      }
      const isConfirmed = await confirm({
        app: this.app,
        cssClasses: ['vault-caretaker-fix-all-preview'],
        message: renderFixPreview(plan, problems.length),
        okButtonText: `Apply ${String(plan.fixes.length)} fix(es)`,
        title: 'Fix all unambiguous problems'
      });
      if (isConfirmed) {
        await problemFixes.applyPlan(plan);
      }
    } catch (error) {
      this.owner.showProblemError(error);
    } finally {
      button.disabled = false;
    }
  }

  private getGroupToDraw(key: string, problems: readonly ListedProblem[]): GroupToDraw {
    const groupKey = `${this.grouping}:${key}`;
    return {
      isExpanded: this.expanded.get(groupKey) ?? this.allExpanded ?? problems.length <= PROBLEMS_COLLAPSE_THRESHOLD,
      key: groupKey,
      limit: this.rowLimits.get(groupKey) ?? PROBLEMS_PAGE_SIZE,
      problems,
      title: this.grouping === 'kind' ? PROBLEM_KIND_LABELS[key as LinkProblem['row']['kind']] : key
    };
  }

  private getMissingTargetClass({ missingPath }: ListedProblem): MissingTargetClass | null {
    return missingPath === null ? null : this.missingTargetClassifier.getClass(missingPath);
  }

  private getShownGroups(): Map<string, readonly ListedProblem[]> {
    return groupListedProblems(this.problemList.paths, {
      folder: this.folder,
      ...(this.hidePlanned && { isPlanned: (listedProblem: ListedProblem): boolean => this.isPlanned(listedProblem) }),
      kind: this.kind,
      scope: this.checkScope,
      severity: this.severity
    }, this.grouping);
  }

  /**
  Everything a group shows, so an unchanged group is left as it is.
  */
  private getSignature({ isExpanded, limit, problems, title }: GroupToDraw): string {
    const rows = isExpanded
      ? problems.slice(0, limit).map((listedProblem) => [
        this.describeRow(listedProblem.problem),
        listedProblem.level,
        this.getMissingTargetClass(listedProblem),
        describeCause(listedProblem.problem),
        hasQuickFixes(listedProblem.problem) && listedProblem.problem.row.link
      ])
      : null;
    return JSON.stringify([title, problems.length, rows]);
  }

  private isPlanned(listedProblem: ListedProblem): boolean {
    return this.getMissingTargetClass(listedProblem) === 'planned';
  }

  private isUnchecked(): boolean {
    return this.owner.pluginSettings.checkMode === CheckMode.OnDemand && this.owner.lastCheck === null;
  }

  private isViewShown(): boolean {
    return this.contentEl.isShown() && !this.contentEl.ownerDocument.hidden;
  }

  private async openProblem(problem: LinkProblem): Promise<void> {
    const file = this.app.vault.getFileByPath(problem.row.sourcePath);
    if (!file) {
      // A folder's name problem, or a config file outside the vault's file index, has nothing to open; its quick fixes are on the row.
      return;
    }
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file, { active: true });
    const view = leaf.view;
    if (!(view instanceof MarkdownView)) {
      return;
    }
    const position = problem.row.position;
    // Frontmatter links have keys instead of source ranges in Obsidian's metadata.
    const start = position ? { ch: position.start.col, line: position.start.line } : { ch: 0, line: 0 };
    const end = position ? { ch: position.end.col, line: position.end.line } : start;
    view.editor.setSelection(start, end);
    view.editor.scrollIntoView({ from: start, to: end }, true);
  }

  private removeSection(key: string): void {
    const section = this.sections.get(key);
    if (!section) {
      return;
    }
    this.sections.delete(key);
    this.removeChild(section.component);
    section.element.remove();
  }

  /**
  Renders what the user asked for: as much as fits one block now, and the rest in the next tasks.
  */
  private render(): void {
    this.isRenderOfChange = false;
    this.renderBlock();
  }

  private renderBlock(): void {
    this.cancelPendingRender();
    this.isStale = false;
    this.isDrawDue = false;
    const deadline = performance.now() + PROBLEMS_BLOCK_IN_MILLISECONDS;
    const isListRead = this.problemList.update(deadline);
    if (isListRead) {
      this.classifyWhenNeeded(deadline);
    }
    this.draw(deadline, isListRead);
    this.lastRenderAt = Date.now();
    if (isListRead) {
      return;
    }

    // The next render draws the rest, from the whole list.
    this.remainingGroups = null;
    this.continueInNextTask();
  }

  /**
  Renders a change of the engine, or, while the view is not shown, marks it stale. A scan publishes new missing targets
  batch after batch, so they are classified once it is quiet rather than on every render.
  */
  private renderChange(): void {
    if (!this.isViewShown()) {
      this.isStale = true;
      return;
    }
    this.isRenderOfChange = true;
    this.renderBlock();
  }

  /**
  Says what was checked and when while checks run on demand, so an unchecked vault never reads as clean, and offers the
  way back from a narrowed list.
  */
  private renderCheckStatus(list: HTMLElement): void {
    if (this.owner.pluginSettings.checkMode === CheckMode.OnDemand) {
      const { lastCheck } = this.owner;
      const status = list.createEl('p', {
        cls: 'vault-caretaker-status',
        text: lastCheck
          ? `Checks run on demand. Last check: ${describeScope(lastCheck.scope)}, ${String(lastCheck.noteCount)} note(s)${lastCheck.changedNotePaths.length > 0 ? ` (${String(lastCheck.changedNotePaths.length)} changed during the check)` : ''}, ${lastCheck.finishedAt.toLocaleString()}. `
          : 'Checks run on demand, and none has run yet. '
      });
      const check = status.createEl('button', { cls: 'vault-caretaker-check-vault', text: 'Check entire vault' });
      this.surroundings.registerDomEvent(check, 'click', () => {
        invokeAsyncSafely(() => this.owner.runCheck(VAULT_SCOPE));
      });
    }
    if (this.checkScope.kind === 'vault') {
      return;
    }
    const scopeEl = list.createEl('p', { cls: 'vault-caretaker-status', text: `Showing only ${describeScope(this.checkScope)}. ` });
    const showAll = scopeEl.createEl('button', { cls: 'vault-caretaker-show-all', text: 'Show all problems' });
    this.surroundings.registerDomEvent(showAll, 'click', () => {
      this.setScope(VAULT_SCOPE);
    });
  }

  private renderGroup(group: GroupToDraw, signature: string): GroupSection {
    const { isExpanded, key, limit, problems, title } = group;
    const component = this.addChild(new Component());
    const element = createEl('section', { cls: 'vault-caretaker-group' });
    const rows: RowProblem[] = [];
    const header = element.createEl('button', {
      attr: { 'aria-expanded': String(isExpanded), 'aria-label': `${title}, ${String(problems.length)} problem(s)` },
      cls: 'vault-caretaker-group-header'
    });
    setIcon(header.createSpan({ cls: 'vault-caretaker-group-icon' }), isExpanded ? 'chevron-down' : 'chevron-right');
    header.createSpan({ cls: 'vault-caretaker-group-title', text: title });
    header.createSpan({ cls: 'vault-caretaker-group-count', text: String(problems.length) });
    component.registerDomEvent(header, 'click', () => {
      this.expanded.set(key, !isExpanded);
      this.render();
    });
    if (isExpanded) {
      const body = element.createDiv({ cls: 'vault-caretaker-group-body' });
      for (const listedProblem of problems.slice(0, limit)) {
        const row = new RowProblem(listedProblem.problem);
        rows.push(row);
        this.renderProblem(body, component, listedProblem, row);
      }
      this.renderShowMore(body, component, problems.length - limit, 'problem(s)', () => {
        this.rowLimits.set(key, limit + PROBLEMS_PAGE_SIZE);
      });
    }
    return { component, element, rows, signature };
  }

  private renderIfStale(): void {
    if (this.isStale) {
      this.renderWhenShown();
    }
  }

  private renderProblem(parent: HTMLElement, component: Component, listedProblem: ListedProblem, rowProblem: RowProblem): void {
    const { level, problem } = listedProblem;
    const row = parent.createDiv({ cls: 'vault-caretaker-row' });
    row.createSpan({ cls: `vault-caretaker-severity is-${level.toLowerCase()}`, text: PROBLEM_SEVERITY_LABELS[level] });
    const missingTargetClass = this.getMissingTargetClass(listedProblem);
    if (missingTargetClass) {
      row.createSpan({ cls: `vault-caretaker-missing-target is-${missingTargetClass}`, text: MISSING_TARGET_CLASS_LABELS[missingTargetClass] });
    }
    const open = row.createEl('button', { cls: 'vault-caretaker-open', text: this.describeRow(problem) });
    component.registerDomEvent(open, 'click', () => {
      invokeAsyncSafely(() => this.openProblem(rowProblem.problem));
    });
    row.createEl('small', { text: describeCause(problem) });
    if (!hasQuickFixes(problem)) {
      return;
    }
    const fix = row.createEl('button', { attr: { 'aria-label': `Quick fixes for ${problem.row.link}` }, text: 'Quick fixes' });
    component.registerDomEvent(fix, 'click', ($event) => {
      invokeAsyncSafely(async () => {
        fix.disabled = true;
        try {
          const fixes = await this.owner.problemFixes?.getFixes(rowProblem.problem) ?? [];
          const menu = new Menu();
          for (const action of fixes) {
            menu.addItem((item) =>
              item.setTitle(action.label).onClick(() => {
                invokeAsyncSafely(async () => {
                  try {
                    await action.run();
                  } catch (error) {
                    this.owner.showProblemError(error);
                  }
                });
              })
            );
          }
          menu.showAtMouseEvent($event);
        } catch (error) {
          this.owner.showProblemError(error);
        } finally {
          fix.disabled = false;
        }
      });
    });
  }

  private renderShowMore(parent: HTMLElement, component: Component, remaining: number, unit: string, showMore: () => void): void {
    if (remaining <= 0) {
      return;
    }
    const button = parent.createEl('button', {
      cls: 'vault-caretaker-more',
      text: `Show ${String(Math.min(remaining, PROBLEMS_PAGE_SIZE))} more (${String(remaining)} ${unit} not shown)`
    });
    component.registerDomEvent(button, 'click', () => {
      showMore();
      this.render();
    });
  }

  private renderWhenShown(): void {
    if (this.isViewShown()) {
      this.render();
    } else {
      this.isStale = true;
    }
  }

  /**
  Classifies missing targets again once nothing has asked for it for the quiet time, however long the burst lasts.
  */
  private scheduleClassify(): void {
    this.cancelPendingClassify();
    this.pendingClassifyTimeoutId = window.setTimeout(() => {
      this.pendingClassifyTimeoutId = null;
      this.renderWhenShown();
    }, PROBLEMS_CLASSIFY_QUIET_IN_MILLISECONDS);
  }

  private watchVisibility(): void {
    this.visibilityListeners.unload();
    this.visibilityListeners.load();
    this.visibilityListeners.registerDomEvent(this.contentEl.ownerDocument, 'visibilitychange', () => {
      this.renderIfStale();
    });
  }
}

/**
The preview of a batch fix: what it changes, line by line, and how many shown problems it leaves for an explicit choice.
*/
export function renderFixPreview(plan: UnambiguousFixPlan, shownCount: number): DocumentFragment {
  const fragment = createFragment();
  const left = shownCount - plan.fixes.length;
  fragment.createEl('p', {
    text: `${String(plan.fixes.length)} fix(es) ${describePlanExtent(plan)}. ${String(left)} shown problem(s) need a choice and are left as they are. ${describeUndoReach(plan)}`
  });
  const list = fragment.createEl('ol', { cls: 'vault-caretaker-fix-all-list' });
  for (const fix of plan.fixes.slice(0, FIX_PREVIEW_LIMIT)) {
    list.createEl('li', { text: `${fix.problem.row.sourcePath}, ${describeLocation(fix.problem.row)}: ${fix.label}` });
  }
  if (plan.fixes.length > FIX_PREVIEW_LIMIT) {
    fragment.createEl('p', { text: `And ${String(plan.fixes.length - FIX_PREVIEW_LIMIT)} more.` });
  }
  return fragment;
}

function describeCause({ cause }: LinkProblem): string {
  return cause ? `Broke after ${cause.kind}: ${cause.oldPath ? `${cause.oldPath} → ` : ''}${cause.path}` : 'Standing problem';
}

function describeUndoReach(plan: UnambiguousFixPlan): string {
  const reverted: string[] = [];
  if (plan.edits.length > 0) {
    reverted.push('note');
  }
  if (plan.moves.length > 0) {
    reverted.push('move');
  }
  if (plan.renames.length > 0) {
    reverted.push('rename');
  }
  if (plan.pluginRemovals.length > 0) {
    reverted.push('removed plugin id');
  }
  if (reverted.length === 0) {
    return 'Storing a name in Unicode NFC has no Undo.';
  }
  const reach = `One Undo reverts every ${reverted.join(' and ')}`;
  return plan.normalizations.length > 0 ? `${reach}, but not the names stored in Unicode NFC.` : `${reach}.`;
}

/**
HTML is only reported: deleting markup on a lexical candidate could lose content. A schema rule offers no value.
*/
function hasQuickFixes(problem: LinkProblem): boolean {
  return !problem.html && !problem.schemaViolation;
}
