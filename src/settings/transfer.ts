import * as os from 'node:os';
import * as vscode from 'vscode';
import { contributedSettings, getConfiguration, isPortableSetting, isValidSettingValue } from '../config';
import { SETTINGS_FILE_TYPE } from '../constants';

// Settings files contain only this extension's configuration, never document content
// or anything about the user. Keys are stored without the "mdConverter." prefix so
// that a file keeps working if the prefix is renamed one day.
interface SettingsFile {
  type: string;
  version: number;
  exportedAt: string;
  settings: Record<string, unknown>;
}

const FILE_VERSION = 1;

export async function exportSettingsCommand(extension: vscode.Extension<unknown>): Promise<void> {
  const config = getConfiguration();
  const settings: Record<string, unknown> = {};

  for (const [key, schema] of contributedSettings(extension)) {
    if (!isPortableSetting(schema)) {
      continue;
    }
    // Export what the user currently sees: workspace values win over user values.
    const inspected = config.inspect(key);
    const value = inspected?.workspaceValue ?? inspected?.globalValue;
    if (value !== undefined) {
      settings[key] = value;
    }
  }

  if (Object.keys(settings).length === 0) {
    vscode.window.showInformationMessage(
      vscode.l10n.t('All settings still have their default values, so there is nothing to export.'),
    );
    return;
  }

  const defaultFolder = vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(os.homedir());
  const target = await vscode.window.showSaveDialog({
    title: vscode.l10n.t('Export Settings'),
    defaultUri: vscode.Uri.joinPath(defaultFolder, `${SETTINGS_FILE_TYPE}.json`),
    filters: { JSON: ['json'] },
  });
  if (!target) {
    return;
  }

  const file: SettingsFile = {
    type: SETTINGS_FILE_TYPE,
    version: FILE_VERSION,
    exportedAt: new Date().toISOString(),
    settings,
  };
  await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(JSON.stringify(file, null, 2) + '\n'));
  vscode.window.showInformationMessage(
    vscode.l10n.t('Exported {0} setting(s) to {1}.', Object.keys(settings).length, target.fsPath),
  );
}

export async function importSettingsCommand(extension: vscode.Extension<unknown>): Promise<void> {
  const files = await vscode.window.showOpenDialog({
    title: vscode.l10n.t('Import Settings'),
    canSelectMany: false,
    filters: { JSON: ['json'] },
  });
  if (!files || files.length === 0) {
    return;
  }

  let file: SettingsFile;
  try {
    file = JSON.parse(new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(files[0])));
  } catch {
    vscode.window.showErrorMessage(vscode.l10n.t('This file is not valid JSON.'));
    return;
  }
  if (file?.type !== SETTINGS_FILE_TYPE || typeof file.settings !== 'object' || file.settings === null) {
    vscode.window.showErrorMessage(vscode.l10n.t('This file was not created by "Export Settings".'));
    return;
  }
  if (typeof file.version === 'number' && file.version > FILE_VERSION) {
    vscode.window.showErrorMessage(
      vscode.l10n.t('This file was made by a newer version of the extension. Update the extension and try again.'),
    );
    return;
  }

  const merge = vscode.l10n.t('Merge');
  const replace = vscode.l10n.t('Replace');
  const mode = await vscode.window.showInformationMessage(
    vscode.l10n.t('How should the imported settings be applied to your user settings?'),
    {
      modal: true,
      detail: vscode.l10n.t(
        'Merge keeps your other settings. Replace first resets every setting of this extension to its default value.',
      ),
    },
    merge,
    replace,
  );
  if (!mode) {
    return;
  }

  const schemas = contributedSettings(extension);
  const config = getConfiguration();
  const target = vscode.ConfigurationTarget.Global;

  if (mode === replace) {
    for (const [key, schema] of schemas) {
      if (isPortableSetting(schema) && config.inspect(key)?.globalValue !== undefined) {
        await config.update(key, undefined, target);
      }
    }
  }

  let applied = 0;
  const skipped: string[] = [];
  for (const [key, value] of Object.entries(file.settings)) {
    const schema = schemas.get(key);
    if (!schema || !isPortableSetting(schema) || !isValidSettingValue(schema, value)) {
      skipped.push(key);
      continue;
    }
    await config.update(key, value, target);
    applied++;
  }

  const summary = vscode.l10n.t('Imported {0} setting(s).', applied);
  if (skipped.length > 0) {
    vscode.window.showWarningMessage(
      `${summary} ${vscode.l10n.t('Skipped because they are unknown or invalid: {0}', skipped.join(', '))}`,
    );
  } else {
    vscode.window.showInformationMessage(summary);
  }
}
