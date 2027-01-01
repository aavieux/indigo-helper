// The Google key and the video settings, kept in chrome.storage.local.
// background.js makes this storage readable only by the extension's own pages.
import { DEFAULT_MODEL, VIDEO_DEFAULTS, VIDEO_MODELS } from './config.js';

// Which key a list of models belongs to, without keeping a second copy of the key.
async function fingerprint(key) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(hash).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * { key, settings, models }. `models` are the video models Google said the key may use, the last
 * time this key was tested; null if this key was never tested.
 */
export async function loadSettings() {
  const { googleKey = '', videoSettings = {}, keyModels = null } = await chrome.storage.local.get(['googleKey', 'videoSettings', 'keyModels']);
  const models = googleKey && keyModels?.key === await fingerprint(googleKey) ? keyModels.models : null;
  return { key: googleKey, settings: { ...VIDEO_DEFAULTS, ...videoSettings }, models };
}

/** Saves what is given: { key }, { settings } and/or { key, models } (the models Google lists for that key). */
export async function saveSettings({ key, settings, models }) {
  const values = {};
  if (key !== undefined) values.googleKey = key;
  if (settings !== undefined) values.videoSettings = settings;
  if (models !== undefined) values.keyModels = { key: await fingerprint(key), models, checkedAt: Date.now() };
  await chrome.storage.local.set(values);
}

/** What the extension knows about a model: prices, shapes and lengths. */
export const modelInfo = (model) => VIDEO_MODELS[model] ?? null;

/** The models a key may use that the extension can also price. */
export const usableModels = (models) => (models ?? []).filter((m) => modelInfo(m.id));

/** What Google charges for a video with these settings, in dollars. NaN when the price is not known. */
export const videoCost = ({ model = DEFAULT_MODEL, seconds, resolution }) => seconds * (modelInfo(model)?.pricePerSecond[resolution] ?? NaN);

export const money = (dollars) => `$${(Math.round(dollars * 1000) / 1000).toFixed(dollars < 1 ? 3 : 2)}`;

// ---------- Saved prompts ----------
// Own prompts the admin saved under a name, to use again for other videos: [{ name, text, savedAt }].

export async function loadPrompts() {
  const { savedPrompts = [] } = await chrome.storage.local.get('savedPrompts');
  return savedPrompts.sort((a, b) => a.name.localeCompare(b.name, 'bg'));
}

/** Saves a prompt under a name; a prompt with the same name (any capitals) is replaced. */
export async function savePrompt(name, text) {
  const prompts = (await loadPrompts()).filter((p) => p.name.toLocaleLowerCase('bg') !== name.toLocaleLowerCase('bg'));
  prompts.push({ name, text, savedAt: Date.now() });
  await chrome.storage.local.set({ savedPrompts: prompts });
}

export async function deletePrompt(name) {
  await chrome.storage.local.set({ savedPrompts: (await loadPrompts()).filter((p) => p.name !== name) });
}
