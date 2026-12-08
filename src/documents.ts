import * as path from 'node:path';
import * as vscode from 'vscode';

/** View type of the visual Markdown editor. */
export const VISUAL_EDITOR_VIEW_TYPE = 'marco.editor';

/**
 * The Markdown file the user is working on: the active text editor, or the file open
 * in the visual editor (which is not a text editor, so VS Code does not report it as one).
 */
export function activeMarkdownUri(): vscode.Uri | undefined {
  const textEditor = vscode.window.activeTextEditor;
  if (textEditor) {
    return textEditor.document.uri;
  }
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  return input instanceof vscode.TabInputCustom && input.viewType === VISUAL_EDITOR_VIEW_TYPE ? input.uri : undefined;
}

/** Opens a link clicked in a webview: web and mail links outside, file links in VS Code. */
export async function openLink(documentUri: vscode.Uri | undefined, href: string): Promise<void> {
  if (/^(https?|mailto):/i.test(href)) {
    await vscode.env.openExternal(vscode.Uri.parse(href));
    return;
  }
  if (!documentUri || !href || /^[a-z][a-z0-9+.-]*:/i.test(href)) {
    return;
  }
  const [file, fragment] = href.split('#');
  if (!file) {
    return;
  }
  let decoded = file;
  try {
    decoded = decodeURI(file);
  } catch {
    // Use the text as written.
  }
  const target = vscode.Uri.file(path.resolve(path.dirname(documentUri.fsPath), decoded));
  await vscode.commands.executeCommand('vscode.open', fragment ? target.with({ fragment }) : target);
}
