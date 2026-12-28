import { GlobalCommandHandler } from '@mnaoumov/obsidian-lib/command-handlers/global-command-handler';

/**
Imports the settings `Consistent Attachments and Links` keeps in this vault.
*/
export class ImportConsistentAttachmentsAndLinksSettingsCommandHandler extends GlobalCommandHandler {
  public constructor(private readonly importSettings: () => Promise<void>) {
    super({ icon: 'import', id: 'import-consistent-attachments-and-links-settings', name: 'Import settings from Consistent Attachments and Links' });
  }

  protected override async execute(): Promise<void> {
    await this.importSettings();
  }
}
