// The settings of Download merged, kept in chrome.storage.local (readable only by the extension's own pages).
import { KEEP_DAYS, ROOT_FOLDER } from './config.js';

export const MERGE_DEFAULTS = { folder: ROOT_FOLDER, keepDays: KEEP_DAYS };

export async function loadMergeSettings() {
  const { mergeSettings = {} } = await chrome.storage.local.get('mergeSettings');
  return { ...MERGE_DEFAULTS, ...mergeSettings };
}

export const saveMergeSettings = (settings) => chrome.storage.local.set({ mergeSettings: settings });

/** A folder inside Downloads, one or more levels: letters, digits, spaces, - _ . and / between levels. '' when it is not allowed. */
export function cleanFolder(text) {
  const folder = String(text ?? '').trim().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
  if (!folder || folder.split('/').some((part) => !part.trim() || part === '.' || part === '..' || /[:*?"<>|]/.test(part))) return '';
  return folder;
}
