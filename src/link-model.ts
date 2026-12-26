import type { PathCompatibilityViolation } from '@mnaoumov/obsidian-lib/path-compatibility';
import type { Pos } from 'obsidian';

import type { FrontmatterSchemaViolation } from './frontmatter-schema.ts';
import type { HtmlFinding } from './html-resources.ts';
import type { NameSpellingFinding } from './name-spelling.ts';
import type { SyntaxIssue } from './syntax-checks.ts';
import type { ReportableUrlStatus } from './url-checker.ts';

/**
What checking one external address found, on the problem that reports it.
*/
export interface ExternalUrlFinding {
  /**
  Why, in a sentence: the HTTP status, the network error, or why it was not checked.
  */
  readonly detail: string;
  /**
  Where a permanent redirect leads; `null` unless the status is `moved`.
  */
  readonly movedTo: null | string;
  readonly status: ReportableUrlStatus;
  /**
  The address exactly as written in the note.
  */
  readonly url: string;
}

/**
The operation against which a snapshot is compared.
*/
export interface LinkChange {
  /**
  The operations represented by a single batch comparison.
  */
  readonly changes?: readonly LinkChange[];
  readonly kind: 'batch' | 'changed' | 'delete' | 'rename' | 'resolved';
  readonly oldPath?: string;
  readonly path: string;
}

/**
Published only after every affected note has been recomputed.
*/
export interface LinkEngineChange {
  readonly newProblems: readonly LinkProblem[];
  readonly sourcePaths: readonly string[];
}

/**
Typed event contract for diagnostics consumers.
*/
export interface LinkEngineEventMap {
  readonly changed: [change: LinkEngineChange];
}

/**
An unresolved row; a new break keeps its cause until it is repaired.
*/
export interface LinkProblem {
  readonly cause: LinkChange | null;
  /**
  Present only on an external address problem, whose row has the external-url kind and no target.
  */
  readonly externalUrl?: ExternalUrlFinding;
  /**
  Present only on an HTML problem, whose row has the html kind and no target.
  */
  readonly html?: HtmlFinding;
  readonly message: string;
  /**
  Present only on a misplaced-attachment problem, whose row is the reference that reaches the attachment.
  */
  readonly misplacedAttachment?: MisplacedAttachment;
  /**
  Present only on a community-plugin problem: the id that is enabled but has no installed plugin. Its row is keyed by the
  config file that lists the id, and has no position.
  */
  readonly missingCommunityPluginId?: string;
  /**
  Present only on a spelling problem, whose row names the file or folder and has no position.
  */
  readonly nameSpelling?: NameSpellingFinding;
  /**
  Present only on a path problem, whose row names the file or folder and has no position.
  */
  readonly pathViolation?: PathCompatibilityViolation;
  readonly row: LinkRow;
  /**
  Present only on a frontmatter schema problem, whose row has the schema kind, the property at fault as its key and no
  position.
  */
  readonly schemaViolation?: FrontmatterSchemaViolation;
  readonly status: 'new' | 'standing';
  /**
  Present only on a syntax problem, whose row has the syntax kind and no target.
  */
  readonly syntax?: SyntaxIssue;
}

/**
One metadata reference and its current resolution.
*/
export interface LinkRow {
  readonly id: string;
  readonly key: null | string;
  readonly kind: 'community-plugin' | 'embed' | 'external-url' | 'frontmatter' | 'html' | 'link' | 'misplaced-attachment' | 'path' | 'reference' | 'schema' | 'spelling' | 'syntax';
  readonly link: string;
  /**
  Frontmatter metadata supplies a key rather than an exact text range.
  */
  readonly position: null | Pos;
  readonly sourcePath: string;
  readonly target: LinkTarget | null;
  /**
  Retains the file endpoint when only its heading or block is missing.
  */
  readonly targetPath: null | string;
}

/**
A resolved endpoint, including a subpath when one is present.
*/
export interface LinkTarget {
  readonly kind: 'block' | 'file' | 'heading';
  readonly path: string;
  readonly subpath: string;
}

/**
A reference to an attachment outside the attachment folder of the note that makes it.
*/
export interface MisplacedAttachment {
  /**
  The attachment's current vault-relative path.
  */
  readonly attachmentPath: string;
  /**
  The folder the referencing note's configuration puts the attachment in, `/` for the vault root.
  */
  readonly properAttachmentFolderPath: string;
}
