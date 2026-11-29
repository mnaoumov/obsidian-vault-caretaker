import {
  describe,
  expect,
  it
} from 'vitest';

import { createDesktopGitRunner } from './desktop-git-runner.ts';

/**
 * The test spawns a real `git` process, whose start-up alone can pass Vitest's 5 s default when the machine is
 * loaded (several suites on two processors), though the command itself takes milliseconds.
 */
const GIT_PROCESS_TIMEOUT_IN_MILLISECONDS = 60_000;

describe('Desktop git history transport', { timeout: GIT_PROCESS_TIMEOUT_IN_MILLISECONDS }, () => {
  it('runs git in the requested checkout and returns its output', async () => {
    const run = createDesktopGitRunner(import.meta.dirname);
    expect(await run(['rev-parse', '--is-inside-work-tree'])).toBe('true\n');
  });
});
