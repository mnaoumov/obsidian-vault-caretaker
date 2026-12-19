import type {
  OutputUnit,
  Schema
} from '@cfworker/json-schema';

import { pathsValidator } from '@mnaoumov/obsidian-lib/path-settings';
import { parse } from 'yaml';

import { isPathMatchedByEntries } from './path-rule-cache.ts';

/**
The JSON Schema draft every schema is read as: the one OpenAPI 3.1 uses for its data models.
*/
export const FRONTMATTER_SCHEMA_DRAFT = '2020-12';

/**
The base every schema file's id is made from, so a relative `$ref` names another vault file. The `.invalid` top-level
domain is reserved and never resolves, so nothing is ever fetched from it.
*/
const VAULT_SCHEMA_BASE_URL = 'https://vault.invalid/';

/**
The keyword of a violation that says a schema file cannot be used at all.
*/
export const SCHEMA_FAILURE_KEYWORD = 'schema';

/**
The extensions a schema file may have; JSON is read as YAML, which it is a subset of.
*/
export const FRONTMATTER_SCHEMA_EXTENSIONS: readonly string[] = ['json', 'yaml', 'yml'];

/**
Keywords that only say a subschema failed; the subschema's own error says what and where, so these are dropped.
*/
const PASS_THROUGH_KEYWORDS: ReadonlySet<string> = new Set([
  '$dynamicRef',
  '$recursiveRef',
  '$ref',
  'additionalItems',
  'allOf',
  'dependencies',
  'dependentSchemas',
  'else',
  'if',
  'items',
  'patternProperties',
  'prefixItems',
  'properties',
  'then'
]);

/**
Keywords whose own error is the useful one: the errors of their subschemas are each alternative failing, or the `false`
schema that refuses an extra property, so those are dropped.
*/
const SUMMARY_KEYWORDS: ReadonlySet<string> = new Set([
  'additionalProperties',
  'anyOf',
  'contains',
  'not',
  'oneOf',
  'propertyNames',
  'unevaluatedItems',
  'unevaluatedProperties'
]);

/**
Root keywords whose error names the property at fault in its message rather than in its location.
*/
const PROPERTY_IN_MESSAGE_KEYWORDS: ReadonlySet<string> = new Set(['additionalProperties', 'required', 'unevaluatedProperties']);

/**
A loaded schema file and every file its relative `$ref`s reach, ready to validate frontmatter.
*/
export interface CompiledFrontmatterSchema {
  /**
  Every schema file it was built from, the main one first: a change to any of them builds it again.
  */
  readonly schemaPaths: readonly string[];
  readonly validate: (frontmatter: unknown) => readonly FrontmatterSchemaViolation[];
}

/**
One line of the schema setting: the notes it covers and the schema file they are held to.
*/
export interface FrontmatterSchemaAssignment {
  /**
  A path, folder, glob or `/regular expression/` in the `PathSettings` syntax; `null` for every note.
  */
  readonly pattern: null | string;
  /**
  The vault path of the schema file.
  */
  readonly schemaPath: string;
}

/**
What a schema found wrong in one note's frontmatter, or wrong with the schema itself.
*/
export interface FrontmatterSchemaViolation {
  /**
  The top-level property at fault, `null` when the error is about the frontmatter as a whole or the schema file.
  */
  readonly key: null | string;
  /**
  The JSON Schema keyword that failed, such as `required` or `type`; `schema` when the schema itself could not be used.
  */
  readonly keyword: string;
  readonly message: string;
  /**
  The schema file whose rule failed.
  */
  readonly schemaPath: string;
}

/**
The relative `$ref`s of a schema that name another vault file, as vault paths without a fragment. A reference to the
schema's own fragments, or to an absolute address, names no vault file.
*/
export function collectSchemaReferences(schema: unknown, schemaPath: string): readonly string[] {
  const paths = new Set<string>();
  const baseUrl = getSchemaId(schemaPath);
  visit(schema);
  return [...paths];

  function visit(value: unknown): void {
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item);
      }
      return;
    }
    if (typeof value !== 'object' || value === null) {
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if ((key === '$ref' || key === '$dynamicRef') && typeof child === 'string') {
        const path = toVaultPath(new URL(child, baseUrl));
        if (path !== null && path !== schemaPath) {
          paths.add(path);
        }
      } else {
        visit(child);
      }
    }
  }
}

/**
Builds a validator from loaded schema files. The validator library is loaded here, at the first call, because its top
level reads `self.location`, which the build's check of a mobile load does not offer.

@param mainPath - The schema file the setting names.
@param schemas - Every file reached from it, by vault path, as {@link parseSchemaText} read them.
*/
export async function compileFrontmatterSchema(mainPath: string, schemas: ReadonlyMap<string, unknown>): Promise<CompiledFrontmatterSchema> {
  const mainSchema = schemas.get(mainPath);
  if (!isSchema(mainSchema)) {
    throw new Error(`${mainPath} is not a JSON Schema: it must hold an object or a boolean.`);
  }
  const { Validator } = await import('@cfworker/json-schema');
  const validator = new Validator(withId(mainSchema, mainPath), FRONTMATTER_SCHEMA_DRAFT, false);
  for (const [path, schema] of schemas) {
    if (path === mainPath) {
      continue;
    }
    if (!isSchema(schema)) {
      throw new Error(`${path} is not a JSON Schema: it must hold an object or a boolean.`);
    }
    validator.addSchema(withId(schema, path));
  }
  return {
    schemaPaths: [mainPath, ...[...schemas.keys()].filter((path) => path !== mainPath)],
    validate: (frontmatter): readonly FrontmatterSchemaViolation[] => {
      const result = validator.validate(frontmatter ?? {});
      return result.valid ? [] : toFrontmatterSchemaViolations(result.errors, mainPath);
    }
  };
}

/**
Explains why a schema file cannot be used, as the one problem listed on it.
*/
export function describeSchemaFailure(schemaPath: string, error: unknown): FrontmatterSchemaViolation {
  const reason = error instanceof Error ? error.message : String(error);
  return {
    key: null,
    keyword: SCHEMA_FAILURE_KEYWORD,
    message: `This property schema cannot be used, so no note is checked against it: ${reason.split('\n', 1).join('')}`,
    schemaPath
  };
}

/**
The schema assignments that cover a note, in setting order.
*/
export function getAssignmentsFor(notePath: string, assignments: readonly FrontmatterSchemaAssignment[]): readonly FrontmatterSchemaAssignment[] {
  return assignments.filter((assignment) => assignment.pattern === null || isPathMatchedByEntries(notePath, [assignment.pattern]));
}

/**
The message for the first line of the schema setting that does not parse, or an empty string.
*/
export function getFrontmatterSchemasValidationMessage(lines: readonly string[]): string {
  for (const line of lines) {
    const parsed = parseFrontmatterSchemaAssignment(line);
    if (typeof parsed === 'string') {
      return parsed;
    }
  }
  return '';
}

/**
The id a schema file is given, so relative `$ref`s in it resolve to other vault files.
*/
export function getSchemaId(schemaPath: string): string {
  return new URL(schemaPath.split('/').map((segment) => encodeURIComponent(segment)).join('/'), VAULT_SCHEMA_BASE_URL).href;
}

/**
Whether a vault path has a schema file extension.
*/
export function isSchemaFilePath(path: string): boolean {
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return path.includes('.') && FRONTMATTER_SCHEMA_EXTENSIONS.includes(extension);
}

/**
Parses one line of the schema setting: `<path, folder, glob or /regular expression/>: <schema file>`, or a schema file
alone for every note.

@returns `null` for a blank line, the assignment, or the message saying what is wrong with the line.
*/
export function parseFrontmatterSchemaAssignment(line: string): FrontmatterSchemaAssignment | null | string {
  if (line.trim() === '') {
    return null;
  }
  const colonIndex = line.lastIndexOf(':');
  const pattern = colonIndex === -1 ? null : line.slice(0, colonIndex).trim();
  const schemaPath = line.slice(colonIndex + 1).trim();
  if (!schemaPath) {
    return `End "${line}" with the schema file, such as Notes/**: Meta/note.schema.yaml.`;
  }
  if (!isSchemaFilePath(schemaPath)) {
    return `"${schemaPath}" is not a schema file: name a .json, .yaml or .yml file of the vault.`;
  }
  if (pattern === '') {
    return `Start "${line}" with a path, folder or glob before the colon, or leave the colon out to cover every note.`;
  }
  if (pattern !== null) {
    const patternError = pathsValidator([pattern]);
    if (patternError) {
      return patternError;
    }
  }
  return { pattern, schemaPath };
}

/**
Parses every line of the schema setting, skipping blank lines and lines that do not parse.
*/
export function parseFrontmatterSchemaAssignments(lines: readonly string[]): readonly FrontmatterSchemaAssignment[] {
  const assignments: FrontmatterSchemaAssignment[] = [];
  for (const line of lines) {
    const parsed = parseFrontmatterSchemaAssignment(line);
    if (parsed && typeof parsed !== 'string') {
      assignments.push(parsed);
    }
  }
  return assignments;
}

/**
Reads a schema file's text: YAML, of which JSON is a subset.
*/
export function parseSchemaText(text: string): unknown {
  return parse(text) as unknown;
}

/**
Keeps the validator's errors that say what is wrong and where: a keyword that only passes a subschema's failure on is
dropped, and so are the errors under a keyword whose own error sums them up, and repeats of one message.

@param units - The validator's errors, each followed by the errors of its subschemas.
@param schemaPath - The schema file they come from.
*/
export function toFrontmatterSchemaViolations(units: readonly OutputUnit[], schemaPath: string): readonly FrontmatterSchemaViolation[] {
  const violations: FrontmatterSchemaViolation[] = [];
  const seen = new Set<string>();
  let summaryPrefix: null | string = null;
  let isAfterSummary = false;
  for (const unit of units) {
    if (summaryPrefix !== null && unit.keywordLocation.startsWith(summaryPrefix)) {
      continue;
    }
    summaryPrefix = null;
    if (unit.keyword === 'false' && isAfterSummary) {
      continue;
    }
    isAfterSummary = false;
    if (PASS_THROUGH_KEYWORDS.has(unit.keyword)) {
      continue;
    }
    if (SUMMARY_KEYWORDS.has(unit.keyword)) {
      summaryPrefix = `${unit.keywordLocation}/`;
      isAfterSummary = true;
    }
    const message = `${getLocationLabel(unit)}: ${unit.error}`;
    if (seen.has(message)) {
      continue;
    }
    seen.add(message);
    violations.push({ key: getKey(unit), keyword: unit.keyword, message, schemaPath });
  }
  return violations;
}

function decodePointerSegment(segment: string): string {
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // A segment that is not percent-encoded is used as written.
  }
  return decoded.replaceAll('~1', '/').replaceAll('~0', '~');
}

function getKey(unit: OutputUnit): null | string {
  const segments = unit.instanceLocation.replace(/^#\/?/, '');
  if (segments) {
    return decodePointerSegment(segments.split('/', 1).join(''));
  }
  if (PROPERTY_IN_MESSAGE_KEYWORDS.has(unit.keyword)) {
    return /"(?<name>[^"]+)"/.exec(unit.error)?.groups?.['name'] ?? null;
  }
  return null;
}

function getLocationLabel(unit: OutputUnit): string {
  const segments = unit.instanceLocation.replace(/^#\/?/, '');
  return segments ? segments.split('/').map((segment) => decodePointerSegment(segment)).join('.') : 'properties';
}

function isSchema(value: unknown): value is boolean | Schema {
  return typeof value === 'boolean' || (typeof value === 'object' && value !== null && !Array.isArray(value));
}

function toVaultPath(url: URL): null | string {
  if (!url.href.startsWith(VAULT_SCHEMA_BASE_URL)) {
    return null;
  }
  const path = url.pathname.slice(1).split('/').map((segment) => decodePointerSegment(segment)).join('/');
  return path || null;
}

/**
The schema with the id its vault path gives it; a boolean schema becomes its object form, which can hold an id.
*/
function withId(schema: boolean | Schema, schemaPath: string): Schema {
  const objectSchema: Schema = typeof schema === 'boolean' ? (schema ? {} : { not: {} }) : schema;
  return { ...objectSchema, $id: getSchemaId(schemaPath) };
}
