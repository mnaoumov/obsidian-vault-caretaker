# The Problems view and the editor underlines

## Problems view

A side view listing every problem, grouped by note and sorted by position: severity, the message, the change that caused it when known, and its quick fixes. Clicking a row opens the note with the range selected. Filters by kind and by folder; an ignore list of paths and globs in the settings.

## In the editor

A CodeMirror extension underlines each problem of the open note and offers its quick fixes on hover and through a command at the cursor. It reads the engine's results for the note and never runs a check of its own.

## The view as built

The Problems side view is implemented in `src/problems-view.ts`, opened from the ribbon or `Open problems` command. It subscribes to the link engine, groups problems by note and source position, shows severity and cause, and opens the selected range. Each group is a collapsible header with its count (`aria-expanded`); a group of more than `PROBLEMS_COLLAPSE_THRESHOLD` (10) starts collapsed, Expand all / Collapse all override that, and a group's own toggle is kept across live re-renders. A Group by select switches to one group per row kind (`groupListedProblems(..., 'kind')`, headings from `PROBLEM_KIND_LABELS`), where each row names its note. Rendering is paged rather than windowed: `PROBLEMS_PAGE_SIZE` (100) groups and 100 rows per group, each with a Show more button, so one render's DOM is bounded whatever the vault holds.

## Navigation, planned notes and the ignore list

Frontmatter links have a property key rather than a metadata range, so navigation opens the start of that note. Each link to a missing file is labelled by `src/missing-targets.ts`'s `MissingTargetClassifier`: `near-miss` when `src/broken-link-candidates.ts`'s `BrokenLinkCandidateFinder` (whose `NearMiss` evidence matches a name a few edits away) finds any candidate, `planned` when it finds none. Git renames are left out there, since they load only on demand. The view caches the classes per missing path and finds them again after a vault create, delete or rename, or when a note's aliases or title change (not on other edits), once the vault is quiet (see [startup-scans.md](startup-scans.md)). A **Hide planned notes** checkbox, view state like the other filters, passes `isPlanned` to `groupListedProblems`, and the summary counts what it hid. Kind and folder filters combine with the persisted **Ignore paths in Problems** setting, in `obsidian-lib`'s `PathSettings` syntax (plain paths and folders, globs, `/regular expressions/`, case-insensitive), matched by `isIgnoredPath` through `isPathMatchedByEntries` in `src/path-rule-cache.ts`, the one path matcher of the plugin. Entries saved before that syntax (case-sensitive, a glob with no `/` anchored at the root, `[` literal) are converted once at load by `PluginSettingsComponent.onLoadRecord` with `src/legacy-path-entries.ts`, for `ignoredPaths` and the path part of `severityOverrides`, while the saved data has no `pathEntrySyntaxVersion`. Filtering hides panel rows without suppressing engine evidence or automatic repairs.

## The editor underlines as built

Editor diagnostics are implemented in `src/editor-problems.ts`. Each editor projects the link engine's ranges, subscribes to affected-note changes and unsubscribes on destruction. Edits clear stale marks until the next snapshot. CodeMirror's base theme paints a hover tooltip's box (`.cm-tooltip`, the parent of the element `create` returns) in its light colors in both of Obsidian's color schemes, and Obsidian restyles only the autocomplete one, so `src/styles/main.scss` sets the box's border, background and text from Obsidian's variables; do the same for any new CodeMirror tooltip or panel. Hover tooltips and the `Quick fixes at cursor` command reuse `ProblemFixes`; frontmatter without source ranges stays in the panel. Panel filters do not suppress editor evidence.
