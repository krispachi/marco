import * as vscode from 'vscode';
import { contributedSettings, getConfiguration } from '../config';
import { EXTENSION_TITLE } from '../constants';

/**
 * Resets every setting of this extension and deletes the folders VS Code gave it
 * for storage. Nothing else is touched: other settings and the user's files stay
 * as they are. Meant to be run before uninstalling for a clean removal.
 */
export async function removeDataCommand(context: vscode.ExtensionContext): Promise<void> {
  const remove = vscode.l10n.t('Remove');
  const choice = await vscode.window.showWarningMessage(
    vscode.l10n.t('Remove all {0} settings and data?', EXTENSION_TITLE),
    {
      modal: true,
      detail: vscode.l10n.t(
        'All settings of this extension are reset to their defaults, in user settings and in the open workspace, and its stored data is deleted. Other settings and your files are not affected. Consider running "Export Settings" first if you want to restore them later.',
      ),
    },
    remove,
  );
  if (choice !== remove) {
    return;
  }

  const failures: string[] = [];

  for (const key of contributedSettings(context.extension).keys()) {
    const scopes: Array<[vscode.ConfigurationTarget, vscode.Uri | undefined]> = [
      [vscode.ConfigurationTarget.Global, undefined],
    ];
    if (vscode.workspace.workspaceFolders) {
      scopes.push([vscode.ConfigurationTarget.Workspace, undefined]);
      for (const folder of vscode.workspace.workspaceFolders) {
        scopes.push([vscode.ConfigurationTarget.WorkspaceFolder, folder.uri]);
      }
    }

    for (const [target, resource] of scopes) {
      const config = getConfiguration(resource);
      const inspected = config.inspect(key);
      const value =
        target === vscode.ConfigurationTarget.Global
          ? inspected?.globalValue
          : target === vscode.ConfigurationTarget.Workspace
            ? inspected?.workspaceValue
            : inspected?.workspaceFolderValue;
      if (value === undefined) {
        continue;
      }
      try {
        await config.update(key, undefined, target);
      } catch {
        failures.push(key);
      }
    }
  }

  for (const folder of [context.globalStorageUri, context.storageUri]) {
    if (!folder) {
      continue;
    }
    try {
      await vscode.workspace.fs.delete(folder, { recursive: true, useTrash: false });
    } catch (error) {
      if (!(error instanceof vscode.FileSystemError && error.code === 'FileNotFound')) {
        failures.push(folder.fsPath);
      }
    }
  }

  if (failures.length > 0) {
    vscode.window.showWarningMessage(vscode.l10n.t('Some items could not be removed: {0}', [...new Set(failures)].join(', ')));
    return;
  }

  const openExtensions = vscode.l10n.t('Open Extensions View');
  const next = await vscode.window.showInformationMessage(
    vscode.l10n.t('All settings and data were removed. You can now uninstall the extension if you like.'),
    openExtensions,
  );
  if (next === openExtensions) {
    await vscode.commands.executeCommand('workbench.extensions.search', `@installed ${context.extension.id}`);
  }
}
