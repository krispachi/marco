import * as vscode from 'vscode';
import type { ConverterSettings } from './types';

/**
 * Prefix of every setting, as declared in package.json. If the prefix changes,
 * update package.json (settings, commands and menus) together with this constant.
 */
export const CONFIG_SECTION = 'marco';

export function getConfiguration(resource?: vscode.Uri): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration(CONFIG_SECTION, resource);
}

/** Reads all settings. Defaults come from package.json, so they are not repeated here. */
export function readSettings(resource?: vscode.Uri): ConverterSettings {
  const config = getConfiguration(resource);
  const get = <T>(key: string): T => config.get<T>(key) as T;

  return {
    outputDirectory: get('outputDirectory'),
    afterExport: get('afterExport'),
    convertOnSave: get('convertOnSave'),
    convertOnSaveFormats: get('convertOnSaveFormats'),
    style: {
      theme: get('style.theme'),
      fontFamily: get('style.fontFamily'),
      fontSize: get('style.fontSize'),
      lineHeight: get('style.lineHeight'),
      paragraphSpacing: get('style.paragraphSpacing'),
      textColor: get('style.textColor'),
      headingColor: get('style.headingColor'),
      linkColor: get('style.linkColor'),
      codeFontFamily: get('style.codeFontFamily'),
      codeFontSize: get('style.codeFontSize'),
      codeTheme: get('style.codeTheme'),
      customCss: get('style.customCss'),
      stylesheets: get('style.stylesheets'),
      fontFiles: get('style.fontFiles'),
    },
    pdf: {
      format: get('pdf.format'),
      width: get('pdf.width'),
      height: get('pdf.height'),
      landscape: get('pdf.landscape'),
      // Merge with the defaults so a user who only sets { "top": "30mm" } keeps the other sides.
      margin: { top: '2.54cm', right: '2.54cm', bottom: '2.54cm', left: '2.54cm', ...get<object>('pdf.margin') },
      printBackground: get('pdf.printBackground'),
      displayHeaderFooter: get('pdf.displayHeaderFooter'),
      headerTemplate: get('pdf.headerTemplate'),
      footerTemplate: get('pdf.footerTemplate'),
    },
    image: {
      width: get('image.width'),
      quality: get('image.quality'),
    },
    markdown: {
      breaks: get('markdown.breaks'),
      typographer: get('markdown.typographer'),
      emoji: get('markdown.emoji'),
      math: get('markdown.math'),
      mathMacros: { ...get<Record<string, string>>('markdown.mathMacros') },
      mermaid: get('markdown.mermaid'),
      mermaidTheme: get('markdown.mermaidTheme'),
      tocMinLevel: get('markdown.tocMinLevel'),
      tocMaxLevel: get('markdown.tocMaxLevel'),
    },
    html: {
      embedImages: get('html.embedImages'),
    },
    docx: {
      math: get('docx.math'),
      mermaid: get('docx.mermaid'),
      header: get('docx.header'),
      footer: get('docx.footer'),
    },
    browser: {
      preferred: get('browser.preferred'),
      executablePath: get('browser.executablePath'),
      blockRemoteResources: get('browser.blockRemoteResources'),
      timeout: get('browser.timeout'),
    },
  };
}

interface SettingSchema {
  type?: string | string[];
  enum?: unknown[];
  scope?: string;
  default?: unknown;
}

/**
 * Lists the settings contributed in package.json, keyed without the prefix
 * (for example "style.linkColor"). Used by settings export, import and reset,
 * so new settings are picked up automatically.
 */
export function contributedSettings(extension: vscode.Extension<unknown>): Map<string, SettingSchema> {
  const result = new Map<string, SettingSchema>();
  const configuration = extension.packageJSON?.contributes?.configuration;
  const sections: Array<{ properties?: Record<string, SettingSchema> }> = Array.isArray(configuration)
    ? configuration
    : [configuration ?? {}];

  for (const section of sections) {
    for (const [fullKey, schema] of Object.entries(section.properties ?? {})) {
      if (fullKey.startsWith(`${CONFIG_SECTION}.`)) {
        result.set(fullKey.slice(CONFIG_SECTION.length + 1), schema);
      }
    }
  }
  return result;
}

/** Machine settings, such as the browser path, only make sense on the computer they were set on. */
export function isPortableSetting(schema: SettingSchema): boolean {
  return schema.scope !== 'machine' && schema.scope !== 'machine-overridable';
}

/** A light type check for imported values, based on the schema in package.json. */
export function isValidSettingValue(schema: SettingSchema, value: unknown): boolean {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const typeMatches = types.some((type) => {
    switch (type) {
      case 'string':
        return typeof value === 'string';
      case 'boolean':
        return typeof value === 'boolean';
      case 'number':
      case 'integer':
        return typeof value === 'number' && Number.isFinite(value);
      case 'array':
        return Array.isArray(value);
      case 'object':
        return typeof value === 'object' && value !== null && !Array.isArray(value);
      default:
        return false;
    }
  });
  if (!typeMatches) {
    return false;
  }
  return !schema.enum || schema.enum.includes(value);
}
