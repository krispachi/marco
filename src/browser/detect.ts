import { constants as fsConstants } from 'node:fs';
import { access } from 'node:fs/promises';
import * as path from 'node:path';
import type { BrowserKind } from '../types';

export interface BrowserInfo {
  kind: BrowserKind;
  name: string;
  executablePath: string;
}

export const BROWSER_NAMES: Record<BrowserKind, string> = {
  chrome: 'Google Chrome',
  edge: 'Microsoft Edge',
  brave: 'Brave',
  chromium: 'Chromium',
  vivaldi: 'Vivaldi',
  firefox: 'Firefox',
};

/** Order used when the preferred browser is "auto". Chromium-based browsers come first. */
export const AUTO_ORDER: BrowserKind[] = ['chrome', 'edge', 'chromium', 'brave', 'vivaldi', 'firefox'];

/** Only Chromium-based browsers support custom PDF header and footer templates. */
export function supportsHeaderFooter(kind: BrowserKind): boolean {
  return kind !== 'firefox';
}

type Env = Record<string, string | undefined>;

/**
 * Returns the usual install locations of a browser on the given platform.
 * On Linux, browsers are found through PATH instead, see linuxCommands().
 */
export function candidatePaths(kind: BrowserKind, platform: NodeJS.Platform = process.platform, env: Env = process.env): string[] {
  if (platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter((root): root is string => !!root);
    const relative: Record<BrowserKind, string[]> = {
      chrome: ['Google\\Chrome\\Application\\chrome.exe'],
      edge: ['Microsoft\\Edge\\Application\\msedge.exe'],
      brave: ['BraveSoftware\\Brave-Browser\\Application\\brave.exe'],
      chromium: ['Chromium\\Application\\chrome.exe'],
      vivaldi: ['Vivaldi\\Application\\vivaldi.exe'],
      firefox: ['Mozilla Firefox\\firefox.exe'],
    };
    return roots.flatMap((root) => relative[kind].map((file) => path.win32.join(root, file)));
  }

  if (platform === 'darwin') {
    const apps: Record<BrowserKind, string> = {
      chrome: 'Google Chrome.app/Contents/MacOS/Google Chrome',
      edge: 'Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      brave: 'Brave Browser.app/Contents/MacOS/Brave Browser',
      chromium: 'Chromium.app/Contents/MacOS/Chromium',
      vivaldi: 'Vivaldi.app/Contents/MacOS/Vivaldi',
      firefox: 'Firefox.app/Contents/MacOS/firefox',
    };
    const roots = ['/Applications', env.HOME ? path.posix.join(env.HOME, 'Applications') : undefined].filter(
      (root): root is string => !!root,
    );
    return roots.map((root) => path.posix.join(root, apps[kind]));
  }

  return linuxCommands(kind)
    .flatMap((command) => searchPathEntries(env).map((dir) => path.posix.join(dir, command)))
    .concat(kind === 'chromium' ? ['/snap/bin/chromium'] : []);
}

export function linuxCommands(kind: BrowserKind): string[] {
  const commands: Record<BrowserKind, string[]> = {
    chrome: ['google-chrome-stable', 'google-chrome'],
    edge: ['microsoft-edge-stable', 'microsoft-edge'],
    brave: ['brave-browser', 'brave'],
    chromium: ['chromium', 'chromium-browser'],
    vivaldi: ['vivaldi-stable', 'vivaldi'],
    firefox: ['firefox'],
  };
  return commands[kind];
}

function searchPathEntries(env: Env): string[] {
  return (env.PATH ?? '').split(':').filter(Boolean);
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file, process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function findInstalled(kind: BrowserKind): Promise<BrowserInfo | undefined> {
  for (const candidate of candidatePaths(kind)) {
    if (await isExecutable(candidate)) {
      return { kind, name: BROWSER_NAMES[kind], executablePath: candidate };
    }
  }
  return undefined;
}

/** Finds every supported browser installed on this machine, in AUTO_ORDER. */
export async function detectBrowsers(): Promise<BrowserInfo[]> {
  const found = await Promise.all(AUTO_ORDER.map(findInstalled));
  return found.filter((browser): browser is BrowserInfo => browser !== undefined);
}

/** Guesses the browser family of a custom executable from its file name. */
export function guessKind(executablePath: string): BrowserKind {
  const name = path.basename(executablePath).toLowerCase();
  if (name.includes('firefox')) return 'firefox';
  if (name.includes('msedge') || name.includes('edge')) return 'edge';
  if (name.includes('brave')) return 'brave';
  if (name.includes('vivaldi')) return 'vivaldi';
  if (name.includes('chromium')) return 'chromium';
  return 'chrome';
}

/**
 * Resolves the browser to use. A custom executable path always wins, then the
 * preferred browser, then the first browser found in AUTO_ORDER.
 * Returns an error message key when nothing usable is found.
 */
export async function resolveBrowser(
  preferred: 'auto' | BrowserKind,
  executablePath: string,
): Promise<{ browser?: BrowserInfo; problem?: 'customPathMissing' | 'preferredMissing' | 'noneFound' }> {
  const customPath = executablePath.trim();
  if (customPath) {
    if (await isExecutable(customPath)) {
      const kind = preferred === 'auto' ? guessKind(customPath) : preferred;
      return { browser: { kind, name: BROWSER_NAMES[kind], executablePath: customPath } };
    }
    return { problem: 'customPathMissing' };
  }

  if (preferred !== 'auto') {
    const browser = await findInstalled(preferred);
    return browser ? { browser } : { problem: 'preferredMissing' };
  }

  for (const kind of AUTO_ORDER) {
    const browser = await findInstalled(kind);
    if (browser) {
      return { browser };
    }
  }
  return { problem: 'noneFound' };
}
