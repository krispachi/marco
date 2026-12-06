import * as vscode from 'vscode';
import { getConfiguration } from '../config';
import { BROWSER_NAMES, detectBrowsers, guessKind, type BrowserInfo } from './detect';

export type BrowserProblem = 'customPathMissing' | 'preferredMissing' | 'noneFound';

const DOWNLOAD_PAGES = {
  chrome: 'https://www.google.com/chrome/',
  edge: 'https://www.microsoft.com/edge/download',
  chromium: 'https://www.chromium.org/getting-involved/download-chromium/',
};

interface BrowserPickItem extends vscode.QuickPickItem {
  action: 'auto' | 'browser' | 'browse' | 'help';
  browser?: BrowserInfo;
}

export async function selectBrowserCommand(): Promise<void> {
  const detected = await detectBrowsers();

  const items: BrowserPickItem[] = [
    {
      label: vscode.l10n.t('Automatic'),
      description: vscode.l10n.t('Use the first supported browser found on this computer'),
      action: 'auto',
    },
    ...detected.map<BrowserPickItem>((browser) => ({
      label: browser.name,
      description: browser.kind === 'firefox' ? vscode.l10n.t('Custom PDF header and footer are not supported') : undefined,
      detail: browser.executablePath,
      action: 'browser',
      browser,
    })),
    { label: '', kind: vscode.QuickPickItemKind.Separator, action: 'help' },
    { label: vscode.l10n.t('Choose an executable file...'), action: 'browse' },
    { label: vscode.l10n.t('How to install a supported browser'), action: 'help' },
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: vscode.l10n.t('Browser used for PDF and image export'),
    placeHolder:
      detected.length === 0
        ? vscode.l10n.t('No supported browser was found. Choose an executable or see how to install one.')
        : vscode.l10n.t('Select a browser'),
  });
  if (!picked) {
    return;
  }

  const config = getConfiguration();
  const target = vscode.ConfigurationTarget.Global;

  switch (picked.action) {
    case 'auto':
      await config.update('browser.preferred', 'auto', target);
      await config.update('browser.executablePath', '', target);
      vscode.window.showInformationMessage(vscode.l10n.t('The browser will be detected automatically.'));
      return;

    case 'browser': {
      const browser = picked.browser!;
      await config.update('browser.preferred', browser.kind, target);
      await config.update('browser.executablePath', '', target);
      announceBrowser(browser.name, browser.kind === 'firefox');
      return;
    }

    case 'browse': {
      const files = await vscode.window.showOpenDialog({
        title: vscode.l10n.t('Select a browser executable'),
        canSelectMany: false,
        filters: process.platform === 'win32' ? { [vscode.l10n.t('Programs')]: ['exe'] } : undefined,
      });
      if (!files || files.length === 0) {
        return;
      }
      const executablePath = files[0].fsPath;
      const kind = guessKind(executablePath);
      await config.update('browser.preferred', kind, target);
      await config.update('browser.executablePath', executablePath, target);
      announceBrowser(BROWSER_NAMES[kind], kind === 'firefox');
      return;
    }

    case 'help':
      await showInstallHelp();
      return;
  }
}

function announceBrowser(name: string, isFirefox: boolean): void {
  if (isFirefox) {
    vscode.window.showWarningMessage(
      vscode.l10n.t(
        'Exports will use {0}. Firefox cannot print the custom PDF header and footer, so they will be left out. Choose a Chromium-based browser such as Chrome, Edge or Brave if you need them.',
        name,
      ),
    );
  } else {
    vscode.window.showInformationMessage(vscode.l10n.t('Exports will use {0}.', name));
  }
}

/** Explains why no browser could be used and offers a way out. */
export async function showBrowserProblem(problem: BrowserProblem, preferred: string): Promise<void> {
  const messages: Record<BrowserProblem, string> = {
    customPathMissing: vscode.l10n.t('The browser set in "Browser: Executable Path" could not be found.'),
    preferredMissing: vscode.l10n.t(
      '{0} is selected for exporting, but it was not found on this computer.',
      BROWSER_NAMES[preferred as keyof typeof BROWSER_NAMES] ?? preferred,
    ),
    noneFound: vscode.l10n.t('PDF and image export need Chrome, Edge, Brave, Chromium, Vivaldi or Firefox, but none was found.'),
  };

  const selectBrowser = vscode.l10n.t('Select Browser');
  const installHelp = vscode.l10n.t('How to Install');
  const choice = await vscode.window.showErrorMessage(messages[problem], selectBrowser, installHelp);
  if (choice === selectBrowser) {
    await selectBrowserCommand();
  } else if (choice === installHelp) {
    await showInstallHelp();
  }
}

export async function showInstallHelp(): Promise<void> {
  let detail: string;
  let pages: Array<[string, string]>;

  if (process.platform === 'win32') {
    detail = vscode.l10n.t(
      'Microsoft Edge comes with Windows and works out of the box. If it was removed, install Edge or Google Chrome, then run "Select Browser" again.',
    );
    pages = [
      ['Microsoft Edge', DOWNLOAD_PAGES.edge],
      ['Google Chrome', DOWNLOAD_PAGES.chrome],
    ];
  } else if (process.platform === 'darwin') {
    detail = vscode.l10n.t(
      'Install Google Chrome or Microsoft Edge and keep it in the Applications folder, then run "Select Browser" again.',
    );
    pages = [
      ['Google Chrome', DOWNLOAD_PAGES.chrome],
      ['Microsoft Edge', DOWNLOAD_PAGES.edge],
    ];
  } else {
    detail = vscode.l10n.t(
      'Install Chromium or Google Chrome. Chromium is usually available from your package manager, for example "sudo apt install chromium" or "sudo dnf install chromium". Then run "Select Browser" again.',
    );
    pages = [
      ['Google Chrome', DOWNLOAD_PAGES.chrome],
      ['Chromium', DOWNLOAD_PAGES.chromium],
    ];
  }

  const buttons = pages.map(([name]) => vscode.l10n.t('Download {0}', name));
  const choice = await vscode.window.showInformationMessage(
    vscode.l10n.t('Installing a browser for PDF export'),
    { modal: true, detail },
    ...buttons,
  );
  const index = choice ? buttons.indexOf(choice) : -1;
  if (index >= 0) {
    await vscode.env.openExternal(vscode.Uri.parse(pages[index][1]));
  }
}
