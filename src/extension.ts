import * as vscode from 'vscode';
import { selectBrowserCommand } from './browser/select';
import { readSettings } from './config';
import { activeMarkdownUri, VISUAL_EDITOR_VIEW_TYPE } from './documents';
import { VisualEditorProvider } from './editor/provider';
import { Exporter, formatLabel } from './export/exporter';
import { PreviewManager } from './preview/panel';
import { ReviewManager, reviewBeforePdf } from './preview/review';
import { Assets } from './render/assets';
import { removeDataCommand } from './settings/cleanup';
import { exportSettingsCommand, importSettingsCommand } from './settings/transfer';
import type { ExportFormat } from './types';

const ALL_FORMATS: ExportFormat[] = ['pdf', 'docx', 'html', 'png', 'jpeg'];

export function activate(context: vscode.ExtensionContext): void {
  const assets = new Assets(context.extensionUri.fsPath);
  const exporter = new Exporter(assets);
  const review = new ReviewManager(context.extensionUri, assets, exporter);
  const preview = new PreviewManager(context.extensionUri, assets, exporter, review);
  context.subscriptions.push(exporter, review, preview, VisualEditorProvider.register(context, assets));

  // Commands from the Explorer receive the clicked file and the whole selection,
  // so several Markdown files can be exported at once.
  const exportCommand = (formats: ExportFormat[]) => async (uri?: vscode.Uri, selection?: vscode.Uri[]) => {
    const targets = selection && selection.length > 1 ? selection : [uri instanceof vscode.Uri ? uri : undefined];
    // A single PDF export may open the review panel first (setting "pdf.reviewBeforeExport").
    const single = targets.length === 1 ? targets[0] ?? activeMarkdownUri() : undefined;
    if (single && formats.length === 1 && formats[0] === 'pdf' && reviewBeforePdf(single)) {
      await review.open(single);
      return;
    }
    for (const target of targets) {
      await exporter.run(target, formats, 'command');
    }
  };

  const register = (id: string, handler: (...args: any[]) => unknown) =>
    context.subscriptions.push(vscode.commands.registerCommand(id, handler));

  register('marco.exportPdf', exportCommand(['pdf']));
  register('marco.reviewPdf', async (uri?: vscode.Uri) => {
    const target = uri instanceof vscode.Uri ? uri : activeMarkdownUri();
    if (!target) {
      vscode.window.showErrorMessage(vscode.l10n.t('Open a Markdown file to export it.'));
      return;
    }
    await review.open(target);
  });
  register('marco.exportDocx', exportCommand(['docx']));
  register('marco.exportHtml', exportCommand(['html']));
  register('marco.exportPng', exportCommand(['png']));
  register('marco.exportJpeg', exportCommand(['jpeg']));
  register('marco.exportAs', async (uri?: vscode.Uri, selection?: vscode.Uri[]) => {
    const picked = await vscode.window.showQuickPick(
      ALL_FORMATS.map((format) => ({ label: formatLabel(format), format })),
      { canPickMany: true, title: vscode.l10n.t('Export as'), placeHolder: vscode.l10n.t('Select one or more formats') },
    );
    if (picked && picked.length > 0) {
      await exportCommand(picked.map((item) => item.format))(uri, selection);
    }
  });
  register('marco.openPreview', (uri?: vscode.Uri) => preview.show(uri));
  register('marco.openEditor', async (uri?: vscode.Uri) => {
    const target = uri instanceof vscode.Uri ? uri : activeMarkdownUri();
    if (!target) {
      vscode.window.showErrorMessage(vscode.l10n.t('Open a Markdown file to edit it visually.'));
      return;
    }
    await vscode.commands.executeCommand('vscode.openWith', target, VISUAL_EDITOR_VIEW_TYPE);
  });
  register('marco.selectBrowser', selectBrowserCommand);
  register('marco.exportSettings', () => exportSettingsCommand(context.extension));
  register('marco.importSettings', () => importSettingsCommand(context.extension));
  register('marco.removeData', () => removeDataCommand(context));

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
