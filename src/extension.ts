import * as vscode from 'vscode';
import { selectBrowserCommand } from './browser/select';
import { readSettings } from './config';
import { Exporter, formatLabel } from './export/exporter';
import { PreviewManager } from './preview/panel';
import { Assets } from './render/assets';
import { removeDataCommand } from './settings/cleanup';
import { exportSettingsCommand, importSettingsCommand } from './settings/transfer';
import type { ExportFormat } from './types';

const ALL_FORMATS: ExportFormat[] = ['pdf', 'docx', 'html', 'png', 'jpeg'];

export function activate(context: vscode.ExtensionContext): void {
  const assets = new Assets(context.extensionUri.fsPath);
  const exporter = new Exporter(assets);
  const preview = new PreviewManager(context.extensionUri, assets, exporter);
  context.subscriptions.push(exporter, preview);

  // Commands from the Explorer receive the clicked file and the whole selection,
  // so several Markdown files can be exported at once.
  const exportCommand = (formats: ExportFormat[]) => async (uri?: vscode.Uri, selection?: vscode.Uri[]) => {
    const targets = selection && selection.length > 1 ? selection : [uri instanceof vscode.Uri ? uri : undefined];
    for (const target of targets) {
      await exporter.run(target, formats, 'command');
    }
  };

  const register = (id: string, handler: (...args: any[]) => unknown) =>
    context.subscriptions.push(vscode.commands.registerCommand(id, handler));

  register('mdConverter.exportPdf', exportCommand(['pdf']));
  register('mdConverter.exportDocx', exportCommand(['docx']));
  register('mdConverter.exportHtml', exportCommand(['html']));
  register('mdConverter.exportPng', exportCommand(['png']));
  register('mdConverter.exportJpeg', exportCommand(['jpeg']));
  register('mdConverter.exportAs', async (uri?: vscode.Uri, selection?: vscode.Uri[]) => {
    const picked = await vscode.window.showQuickPick(
      ALL_FORMATS.map((format) => ({ label: formatLabel(format), format })),
      { canPickMany: true, title: vscode.l10n.t('Export as'), placeHolder: vscode.l10n.t('Select one or more formats') },
    );
    if (picked && picked.length > 0) {
      await exportCommand(picked.map((item) => item.format))(uri, selection);
    }
  });
  register('mdConverter.openPreview', (uri?: vscode.Uri) => preview.show(uri));
  register('mdConverter.selectBrowser', selectBrowserCommand);
  register('mdConverter.exportSettings', () => exportSettingsCommand(context.extension));
  register('mdConverter.importSettings', () => importSettingsCommand(context.extension));
  register('mdConverter.removeData', () => removeDataCommand(context));

  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((document) => {
      if (document.languageId !== 'markdown' || document.uri.scheme !== 'file') {
        return;
      }
      const settings = readSettings(document.uri);
      if (settings.convertOnSave && settings.convertOnSaveFormats.length > 0) {
        void exporter.run(document.uri, settings.convertOnSaveFormats, 'save');
      }
    }),
  );
}

export function deactivate(): void {
  // Nothing to do: browsers are closed as soon as each export finishes.
}
