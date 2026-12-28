/**
 * @file
 *
 * The global setup of the speed benchmark (`src/speed-budget.desktop-performance.integration.test.ts`): a generated vault
 * of the owner vault's size and shape, populated before Obsidian opens it, plus the released `Consistent Attachments and
 * Links` 5.6.0, seeded but left disabled, which the benchmark enables only to time its consistency check against this
 * plugin's whole-vault check. Its feature surface, the checker included, loads only beside its dependency, `Advanced
 * Rename and Delete Handler` (API `^1`, at least 3.0.1), so the released 3.5.1 is seeded and enabled, its handlers off.
 *
 * The owner vault, read on 2026-12-12: 37,753 notes holding 108.7 MB of text, about 39,600 attachments, every one under a
 * `!!files` folder, and about 3.6 Markdown links per note. The corpus here: 37,750 notes and 108.65 MB from
 * `generatePerformanceVault`, then, for every prose note, one image in its folder's `!!files` embedded from it, a PDF for
 * every tenth linked from it, and two Markdown links to other prose notes. The attachment folder setting is
 * `./!!files`, so no attachment is misplaced, as in the owner vault.
 */

import type { PopulateFilesParams } from 'obsidian-integration-testing';

import { generatePerformanceVault } from '@mnaoumov/obsidian-dev-toolkit/test-runners/performance-vault';
import { getReleasedPluginPopulate } from '@mnaoumov/obsidian-dev-toolkit/test-runners/released-plugin';
import { createSetup } from 'obsidian-integration-testing/vitest-global-setup-plugin';

import {
  ADVANCED_RENAME_AND_DELETE_HANDLER_PLUGIN_ID,
  getAdvancedRenameAndDeleteHandlerPopulate
} from './helpers/advanced-rename-and-delete-handler-seed.ts';
import {
  CONSISTENT_ATTACHMENTS_AND_LINKS_PLUGIN_ID,
  SPEED_BUDGET_NOTE_COUNT,
  SPEED_BUDGET_TOTAL_BYTES
} from './helpers/speed-budget-vault.ts';

const CONSISTENT_ATTACHMENTS_AND_LINKS_REPO = 'dy-sh/obsidian-consistent-attachments-and-links';

/**
 * The release every reference time in `docs/speed-budget.md` was measured with, pinned so the runs stay comparable.
 */
const CONSISTENT_ATTACHMENTS_AND_LINKS_VERSION = '5.6.0';

const PROSE_FOLDER_PREFIX = 'big/';
const PDF_INTERVAL = 10;
const FIRST_LINK_OFFSET = 31;
const SECOND_LINK_MULTIPLIER = 7;
const SECOND_LINK_OFFSET = 11;

// The smallest valid PNG (1x1, transparent) and a minimal PDF: the checks read the paths, never the bytes.
const PNG_BYTES = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

async function populate(): Promise<PopulateFilesParams> {
  const notes = generatePerformanceVault({ noteCount: SPEED_BUDGET_NOTE_COUNT, totalBytes: SPEED_BUDGET_TOTAL_BYTES });
  const files: PopulateFilesParams = {
    ...(await getAdvancedRenameAndDeleteHandlerPopulate()),
    ...(await getReleasedPluginPopulate({
      pluginId: CONSISTENT_ATTACHMENTS_AND_LINKS_PLUGIN_ID,
      repo: CONSISTENT_ATTACHMENTS_AND_LINKS_REPO,
      version: CONSISTENT_ATTACHMENTS_AND_LINKS_VERSION
    })),
    '.obsidian/app.json': JSON.stringify({ attachmentFolderPath: './!!files' })
  };
  const prosePaths = Object.keys(notes).filter((path) => path.startsWith(PROSE_FOLDER_PREFIX));
  const proseIndexes = new Map(prosePaths.map((path, index) => [path, index]));
  for (const [path, text] of Object.entries(notes)) {
    const index = proseIndexes.get(path);
    if (index === undefined) {
      files[path] = text;
      continue;
    }
    const slashIndex = path.lastIndexOf('/');
    const folder = path.slice(0, slashIndex);
    const baseName = path.slice(slashIndex + 1, -'.md'.length);
    const lines = [text, '', `![](!!files/${baseName}.png)`];
    files[`${folder}/!!files/${baseName}.png`] = PNG_BYTES;
    if (index % PDF_INTERVAL === 0) {
      lines.push(`[Scan](!!files/${baseName}.pdf)`);
      files[`${folder}/!!files/${baseName}.pdf`] = PDF_BYTES;
    }
    const first = prosePaths[(index + FIRST_LINK_OFFSET) % prosePaths.length] ?? path;
    const second = prosePaths[(index * SECOND_LINK_MULTIPLIER + SECOND_LINK_OFFSET) % prosePaths.length] ?? path;
    lines.push(`See [one](../${first.slice(PROSE_FOLDER_PREFIX.length)}) and [another](../${second.slice(PROSE_FOLDER_PREFIX.length)}).`, '');
    files[path] = lines.join('\n');
  }
  return files;
}

export const { setup, teardown } = createSetup({
  enableCommunityPlugins: [ADVANCED_RENAME_AND_DELETE_HANDLER_PLUGIN_ID],
  populate
});
