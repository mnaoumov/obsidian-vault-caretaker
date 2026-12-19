/**
@file

The version of the syntax checks, which keys the syntax results kept across restarts.

A plugin update that leaves the syntax checks alone keeps every kept result, so the next start reads no note. Raise
{@link SYNTAX_CHECK_VERSION} whenever a change can make `findSyntaxIssues` answer differently for the same text: a new
or changed check, a changed message or position, or a `yaml` update that parses differently. Then every note is read
once more at the next start.

`src/syntax-check-version.test.ts` hashes `src/syntax-checks.ts`, the local modules it imports and the installed `yaml`
version, and fails while that hash differs from {@link SYNTAX_CHECK_FINGERPRINT}. So a change to those sources cannot
ship unnoticed: raise the version when results can change (a comment or a rename alone cannot), then record the new
fingerprint the test prints.
*/

/**
Raised whenever the syntax checks can judge the same text differently.
*/
export const SYNTAX_CHECK_VERSION = 1;

/**
The hash of the syntax checks' sources the current {@link SYNTAX_CHECK_VERSION} was confirmed against.
*/
export const SYNTAX_CHECK_FINGERPRINT = '1c77fa020abe6bcf';

/**
The version string a kept syntax result carries.
*/
export const SYNTAX_RESULT_VERSION = `syntax-${String(SYNTAX_CHECK_VERSION)}`;
