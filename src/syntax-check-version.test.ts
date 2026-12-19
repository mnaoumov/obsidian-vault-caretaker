import { createHash } from 'node:crypto';
import {
  existsSync,
  readFileSync
} from 'node:fs';
import {
  dirname,
  join,
  relative
} from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  describe,
  expect,
  expectTypeOf,
  it
} from 'vitest';

import {
  SYNTAX_CHECK_FINGERPRINT,
  SYNTAX_CHECK_VERSION
} from './syntax-check-version.ts';
import { findSyntaxIssues } from './syntax-checks.ts';

const SOURCE_FOLDER = dirname(fileURLToPath(import.meta.url));
const ROOT_FOLDER = dirname(SOURCE_FOLDER);
const ENTRY_PATH = join(SOURCE_FOLDER, 'syntax-checks.ts');
/**
A value import or re-export of a local module; a type-only one cannot change what the checks answer, so it is left out.
*/
const LOCAL_IMPORT_PATTERN = /(?:import|export)\s+(?<typeOnly>type\s+)?[^;']*?from\s+'(?<specifier>\.{1,2}\/[^']+\.ts)'/gu;

/**
The packages whose own code decides what the syntax checks answer.
*/
const JUDGING_PACKAGES = ['yaml'];

interface PackageManifest {
  readonly version?: string;
}

/**
Collects the syntax checks' module and every local module it imports, directly or not.
*/
function collectSourcePaths(): string[] {
  const seen = new Set<string>();
  const queue = [ENTRY_PATH];
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    if (seen.has(path)) {
      continue;
    }
    seen.add(path);
    const text = readFileSync(path, 'utf-8');
    for (const match of text.matchAll(LOCAL_IMPORT_PATTERN)) {
      const specifier = match.groups?.['specifier'];
      if (specifier !== undefined && match.groups?.['typeOnly'] === undefined) {
        queue.push(join(dirname(path), specifier));
      }
    }
  }
  return [...seen].sort();
}

function computeFingerprint(): string {
  const hash = createHash('sha256');
  for (const path of collectSourcePaths()) {
    hash.update(relative(ROOT_FOLDER, path).replaceAll('\\', '/'));
    // Line endings depend on the checkout, never on the code.
    hash.update(readFileSync(path, 'utf-8').replaceAll('\r\n', '\n'));
  }
  for (const packageName of JUDGING_PACKAGES) {
    const manifestPath = join(ROOT_FOLDER, 'node_modules', packageName, 'package.json');
    const manifest: PackageManifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf-8')) as PackageManifest : {};
    hash.update(`${packageName}@${manifest.version ?? 'missing'}`);
  }
  return hash.digest('hex').slice(0, 16);
}

describe('SYNTAX_CHECK_VERSION', () => {
  it('is confirmed against the current sources of the syntax checks', () => {
    const fingerprint = computeFingerprint();
    expect(
      fingerprint,
      `The syntax checks' sources changed. If findSyntaxIssues can answer differently for the same text, raise SYNTAX_CHECK_VERSION (now ${String(SYNTAX_CHECK_VERSION)}) in src/syntax-check-version.ts, so every kept result is judged again. Either way, set SYNTAX_CHECK_FINGERPRINT to '${fingerprint}'.`
    ).toBe(SYNTAX_CHECK_FINGERPRINT);
  });

  it('keys a kept result by the text alone, since no setting changes what the syntax checks answer', () => {
    // A setting read by findSyntaxIssues would have to be part of the kept result's key, and a change of it would have to
    // drop the kept results; while it takes the text only, no setting change re-reads a note for syntax.
    expectTypeOf(findSyntaxIssues).parameters.toEqualTypeOf<[content: string]>();
  });
});
