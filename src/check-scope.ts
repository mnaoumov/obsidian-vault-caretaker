/**
What one check covers, and what the Problems view is narrowed to after it.
*/
export interface CheckScope {
  readonly kind: 'file' | 'folder' | 'vault';
  /**
  The vault-relative path; empty for the vault.
  */
  readonly path: string;
}

/**
The whole vault.
*/
export const VAULT_SCOPE: CheckScope = { kind: 'vault', path: '' };

/**
A folder as a scope; the vault's root folder is the whole vault.
*/
export function createFolderScope(folderPath: string): CheckScope {
  return folderPath === '/' ? VAULT_SCOPE : { kind: 'folder', path: folderPath };
}

/**
Names a scope in a sentence.
*/
export function describeScope(scope: CheckScope): string {
  return scope.kind === 'vault' ? 'the entire vault' : scope.path;
}

/**
Whether a scope covers a file or folder. A folder covers its own name too.
*/
export function isInScope(path: string, scope: CheckScope): boolean {
  switch (scope.kind) {
    case 'file': {
      return path === scope.path;
    }
    case 'folder': {
      return path === scope.path || path.startsWith(`${scope.path}/`);
    }
    default: {
      return true;
    }
  }
}
