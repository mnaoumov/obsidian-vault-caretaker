import { GlobalCommandHandler } from '@mnaoumov/obsidian-lib/command-handlers/global-command-handler';

/**
Renames every file and folder whose name an enabled platform cannot store, after a review.
*/
export class FixIncompatiblePathsCommandHandler extends GlobalCommandHandler {
  public constructor(private readonly fixIncompatiblePaths: () => Promise<void>) {
    super({ icon: 'wrench', id: 'fix-incompatible-paths', name: 'Fix incompatible paths' });
  }

  protected override async execute(): Promise<void> {
    await this.fixIncompatiblePaths();
  }
}
