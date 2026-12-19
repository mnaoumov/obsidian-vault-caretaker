import {
  describe,
  expect,
  it
} from 'vitest';

import type {
  CompiledFrontmatterSchema,
  FrontmatterSchemaViolation
} from './frontmatter-schema.ts';

import {
  collectSchemaReferences,
  compileFrontmatterSchema,
  describeSchemaFailure,
  getAssignmentsFor,
  getFrontmatterSchemasValidationMessage,
  getSchemaId,
  isSchemaFilePath,
  parseFrontmatterSchemaAssignment,
  parseFrontmatterSchemaAssignments,
  parseSchemaText,
  toFrontmatterSchemaViolations
} from './frontmatter-schema.ts';

const TITLE_SCHEMA = parseSchemaText(`
type: object
required: [title]
properties:
  title:
    type: string
    minLength: 1
`);

async function compileOne(schema: unknown): Promise<CompiledFrontmatterSchema> {
  const path = 'Meta/note.schema.yaml';
  return await compileFrontmatterSchema(path, new Map([[path, schema]]));
}

async function keywordsOf(schema: unknown, frontmatter: unknown): Promise<readonly string[]> {
  const violations = await validateWith(schema, frontmatter);
  return violations.map((violation) => violation.keyword);
}

async function validateWith(schema: unknown, frontmatter: unknown): Promise<readonly FrontmatterSchemaViolation[]> {
  const compiled = await compileOne(schema);
  return compiled.validate(frontmatter);
}

describe('parseFrontmatterSchemaAssignment', () => {
  it('reads a pattern and a schema file, or a schema file alone for every note', () => {
    expect(parseFrontmatterSchemaAssignment('Notes/**: Meta/note.schema.yaml')).toEqual({ pattern: 'Notes/**', schemaPath: 'Meta/note.schema.yaml' });
    expect(parseFrontmatterSchemaAssignment('Meta/base.json')).toEqual({ pattern: null, schemaPath: 'Meta/base.json' });
    expect(parseFrontmatterSchemaAssignment('  ')).toBeNull();
  });

  it('refuses a line with no schema file, a file that is not a schema, or an empty pattern', () => {
    expect(parseFrontmatterSchemaAssignment('Notes:')).toContain('End "Notes:"');
    expect(parseFrontmatterSchemaAssignment('Notes: Meta/schema.md')).toContain('is not a schema file');
    expect(parseFrontmatterSchemaAssignment(': Meta/base.yaml')).toContain('Start ": Meta/base.yaml"');
    expect(typeof parseFrontmatterSchemaAssignment('/(/: Meta/base.yaml')).toBe('string');
    expect(getFrontmatterSchemasValidationMessage(['Meta/base.yml', 'Notes: x.txt'])).toContain('"x.txt"');
    expect(getFrontmatterSchemasValidationMessage(['Meta/base.yml', ''])).toBe('');
  });

  it('skips the lines that do not parse', () => {
    expect(parseFrontmatterSchemaAssignments(['a.yaml', 'bad', 'Notes: b.json'])).toEqual([{ pattern: null, schemaPath: 'a.yaml' }, { pattern: 'Notes', schemaPath: 'b.json' }]);
  });
});

describe('getAssignmentsFor', () => {
  it('keeps the lines whose pattern covers the note, in setting order', () => {
    const assignments = parseFrontmatterSchemaAssignments(['base.yaml', 'Notes: notes.yaml', 'Other/**: other.yaml']);
    expect(getAssignmentsFor('Notes/a.md', assignments).map((assignment) => assignment.schemaPath)).toEqual(['base.yaml', 'notes.yaml']);
    expect(getAssignmentsFor('Root.md', assignments).map((assignment) => assignment.schemaPath)).toEqual(['base.yaml']);
  });
});

describe('isSchemaFilePath', () => {
  it('accepts .json, .yaml and .yml in any letter case', () => {
    expect(isSchemaFilePath('a.JSON')).toBe(true);
    expect(isSchemaFilePath('a/b.yml')).toBe(true);
    expect(isSchemaFilePath('a.md')).toBe(false);
    expect(isSchemaFilePath('yaml')).toBe(false);
  });
});

describe('compileFrontmatterSchema', () => {
  it('passes frontmatter with a title', async () => {
    expect(await validateWith(TITLE_SCHEMA, { title: 'A note' })).toEqual([]);
  });

  it('reports a missing title on the title key', async () => {
    expect(await validateWith(TITLE_SCHEMA, {})).toEqual([{
      key: 'title',
      keyword: 'required',
      message: 'properties: Instance does not have required property "title".',
      schemaPath: 'Meta/note.schema.yaml'
    }]);
  });

  it('treats a note with no frontmatter as an empty object', async () => {
    expect(await keywordsOf(TITLE_SCHEMA, undefined)).toEqual(['required']);
  });

  it('reports a title that is not a string, without the error of the properties keyword above it', async () => {
    expect(await validateWith(TITLE_SCHEMA, { title: 5 })).toEqual([{
      key: 'title',
      keyword: 'type',
      message: 'title: Instance type "number" is invalid. Expected "string".',
      schemaPath: 'Meta/note.schema.yaml'
    }]);
    expect(await keywordsOf(TITLE_SCHEMA, { title: '' })).toEqual(['minLength']);
  });

  it('sums up an anyOf and an extra property in one error each', async () => {
    const schema = { additionalProperties: false, properties: { status: { anyOf: [{ type: 'string' }, { type: 'number' }] } } };
    const violations = await validateWith(schema, { extra: 1, status: true });
    expect(violations.map((violation) => [violation.key, violation.keyword])).toEqual([['status', 'anyOf'], ['extra', 'additionalProperties']]);
  });

  it('names the nested location in the message and the top property as the key', async () => {
    const schema = { properties: { tags: { items: { type: 'string' }, type: 'array' } } };
    expect(await validateWith(schema, { tags: ['a', 3] })).toEqual([{
      key: 'tags',
      keyword: 'type',
      message: 'tags.1: Instance type "number" is invalid. Expected "string".',
      schemaPath: 'Meta/note.schema.yaml'
    }]);
  });

  it('follows a relative $ref to another schema file of the vault', async () => {
    const base = parseSchemaText('properties:\n  tags:\n    $ref: tags.schema.json\n');
    const tags = parseSchemaText('{"type": "array", "items": {"type": "string"}}');
    expect(collectSchemaReferences(base, 'Meta/base.yaml')).toEqual(['Meta/tags.schema.json']);
    const schema = await compileFrontmatterSchema('Meta/base.yaml', new Map([['Meta/base.yaml', base], ['Meta/tags.schema.json', tags]]));
    expect(schema.schemaPaths).toEqual(['Meta/base.yaml', 'Meta/tags.schema.json']);
    expect(schema.validate({ tags: 'one' }).map((violation) => violation.keyword)).toEqual(['type']);
    expect(schema.validate({ tags: ['one'] })).toEqual([]);
  });

  it('collects no reference for a fragment of the same file or an absolute address', () => {
    const schema = { $defs: { a: { type: 'string' } }, properties: { a: { $ref: '#/$defs/a' }, b: { $ref: 'https://example.com/s.json' }, c: { $ref: '../Shared/c%20d.yaml#/x' } } };
    expect(collectSchemaReferences(schema, 'Meta/base.yaml')).toEqual(['Shared/c d.yaml']);
  });

  it('gives a path with spaces an id that resolves back to it', () => {
    expect(getSchemaId('My Meta/a b.yaml')).toBe('https://vault.invalid/My%20Meta/a%20b.yaml');
  });

  it('accepts a boolean schema', async () => {
    expect(await validateWith(true, { any: 1 })).toEqual([]);
    expect(await keywordsOf(false, {})).toEqual(['not']);
  });

  it('refuses a file that holds no schema', async () => {
    await expect(compileOne(['not', 'a', 'schema'])).rejects.toThrow('is not a JSON Schema');
  });

  it('describes a failure as one problem with no key', () => {
    expect(describeSchemaFailure('Meta/a.yaml', new Error('first line\nsecond line'))).toEqual({
      key: null,
      keyword: 'schema',
      message: 'This property schema cannot be used, so no note is checked against it: first line',
      schemaPath: 'Meta/a.yaml'
    });
  });

  it('refuses a referenced file that holds no schema', async () => {
    const schemas = new Map<string, unknown>([['a.yaml', { $ref: 'b.yaml' }], ['b.yaml', [1]]]);
    await expect(compileFrontmatterSchema('a.yaml', schemas)).rejects.toThrow('b.yaml is not a JSON Schema');
  });

  it('describes a failure that is not an Error', () => {
    expect(describeSchemaFailure('a.yaml', 'plain').message).toContain('against it: plain');
  });

  it('collects no reference for the vault root itself', () => {
    expect(collectSchemaReferences({ $ref: '/' }, 'Meta/base.yaml')).toEqual([]);
  });
});

describe('toFrontmatterSchemaViolations', () => {
  it('keeps one of each message, and names no key where neither the location nor the message names one', () => {
    const violations = toFrontmatterSchemaViolations([
      { error: 'Instance does not have required property "title".', instanceLocation: '#', keyword: 'required', keywordLocation: '#/allOf/0/required' },
      { error: 'Instance does not have required property "title".', instanceLocation: '#', keyword: 'required', keywordLocation: '#/allOf/1/required' },
      { error: 'Something is missing.', instanceLocation: '#', keyword: 'required', keywordLocation: '#/required' },
      { error: 'Object has too few properties.', instanceLocation: '#', keyword: 'minProperties', keywordLocation: '#/minProperties' },
      { error: 'Not a date.', instanceLocation: '#/due%20date', keyword: 'format', keywordLocation: '#/properties/due%20date/format' },
      { error: 'Bad.', instanceLocation: '#/a~1b/%E0%A4%A', keyword: 'type', keywordLocation: '#/x' }
    ], 's.yaml');
    expect(violations.map((violation) => [violation.key, violation.message])).toEqual([
      ['title', 'properties: Instance does not have required property "title".'],
      [null, 'properties: Something is missing.'],
      [null, 'properties: Object has too few properties.'],
      ['due date', 'due date: Not a date.'],
      ['a/b', 'a/b.%E0%A4%A: Bad.']
    ]);
  });
});
