// Everything that talks to Google. Used only from the extension's own pages
// (video.html, settings.html), never from the shop's pages, so the key stays out of reach of indigo.bg.
import { GOOGLE_API, VIDEO_MODEL_NAME } from './config.js';

/**
 * kind: 'key' (wrong key), 'limit' (Google's quota or spending cap), 'refused' (Google would not use the photo),
 *       'offline' (no connection), 'other'.
 * charged: false when Google certainly made no video; 'maybe' when it may have.
 */
export class GoogleError extends Error {
  constructor(message, { kind = 'other', charged = false } = {}) {
    super(message);
    this.kind = kind;
    this.charged = charged;
  }
}

// A key must never end up in a message, even if Google repeats it.
const hide = (text, key) => (key ? String(text).split(key).join('•••') : String(text));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const REFUSED = /safety|blocked|prohibited|policy|responsible ai|recogni[sz]able|minor|child|person|people|violat/i;

function explain(status, body, key) {
  const error = body?.error ?? {};
  const message = hide(error.message ?? '', key);
  const all = `${message} ${error.status ?? ''} ${JSON.stringify(error.details ?? '')}`;
  if (status === 401 || /API_KEY_INVALID|API key not valid|API key expired|UNAUTHENTICATED/i.test(all)) {
    return new GoogleError('Google не прие API ключа. Проверете го в Настройки.', { kind: 'key' });
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|spend|billing/i.test(all)) {
    return new GoogleError(`Достигнат е лимитът на Google за този ключ (таван на разходите или квота). ${message}`.trim(), { kind: 'limit' });
  }
  if (status === 403) {
    return new GoogleError(`Google отказа ключа за това: ${message || 'няма права'}. Проверете ключа и проекта му.`, { kind: 'key' });
  }
  if (REFUSED.test(all)) {
    return new GoogleError(`Google отказа тази снимка: ${message}`, { kind: 'refused' });
  }
  return new GoogleError(`Google отговори с грешка ${status}${message ? `: ${message}` : ''}.`);
}

async function call(key, path, { method = 'GET', body, charged = false } = {}) {
  let response;
  try {
    response = await fetch(`${GOOGLE_API}${path}`, {
      method,
      headers: { 'x-goog-api-key': key, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new GoogleError('Няма връзка с Google. Проверете интернет връзката.', { kind: 'offline', charged });
  }
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  if (!response.ok) {
    // The status and Google's own message are kept, so decisions never depend on the wording shown to the admin.
    throw Object.assign(explain(response.status, json, key), { status: response.status, googleMessage: hide(json?.error?.message ?? '', key) });
  }
  return json;
}

/**
 * Checks the key and returns the video models Google lets it use: [{ id, label }].
 * Free: it makes no video. Google does not say which qualities or lengths a key may use.
 */
export async function testKey(key) {
  if (!key) throw new GoogleError('Първо въведете ключ.', { kind: 'key' });
  const models = [];
  let pageToken = '';
  do {
    const page = await call(key, `/models?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
    for (const model of page?.models ?? []) {
      const id = String(model.name ?? '').replace(/^models\//, '');
      if (VIDEO_MODEL_NAME.test(id)) models.push({ id, label: model.displayName || id });
    }
    pageToken = page?.nextPageToken ?? '';
  } while (pageToken);
  if (!models.length) {
    throw new GoogleError('Ключът работи, но Google не му предлага видео модел Gemini Omni. '
      + 'Omni не е достъпен в безплатния план: включете плащане за проекта на ключа в Google AI Studio.', { kind: 'key' });
  }
  return models;
}

/** The request body for one video. Exported so it can be checked without calling Google. */
export function videoRequest({ model, image, mimeType, prompt, ratio, seconds, resolution }, background = true) {
  return {
    model,
    input: [
      { type: 'image', data: image, mime_type: mimeType },
      { type: 'text', text: prompt },
    ],
    generation_config: { video_config: { task: 'image_to_video' } },
    response_format: { type: 'video', aspect_ratio: ratio, duration: `${seconds}s`, resolution },
    ...(background ? { background: true, store: true } : {}),
  };
}

/**
 * Asks Google for a video and returns the interaction Google created ({ id, status, ... }).
 * Asked to work in the background, so a long wait can be picked up again by id.
 * If Google does not accept background work, the request is sent once more without it:
 * a rejected request made no video, so this cannot pay twice.
 */
export async function startVideo(key, options) {
  try {
    return await call(key, '/interactions', { method: 'POST', body: videoRequest(options, true), charged: 'maybe' });
  } catch (error) {
    if (error.kind === 'other' && error.status === 400 && /\b(background|store)\b/i.test(error.googleMessage ?? '')) {
      return call(key, '/interactions', { method: 'POST', body: videoRequest(options, false), charged: 'maybe' });
    }
    throw error;
  }
}

const FINISHED_BADLY = ['failed', 'cancelled', 'incomplete', 'requires_action', 'requires_continuation'];

/**
 * Waits until the interaction is finished and returns it. Connection problems while
 * waiting are retried, because asking about a video does not make a new one.
 */
export async function waitForVideo(key, interaction, { timeoutMinutes, onProgress = () => {} }) {
  const started = Date.now();
  const deadline = started + timeoutMinutes * 60 * 1000;
  let current = interaction;
  for (;;) {
    if (current?.status === 'completed' || findVideo(current)) return current;
    if (FINISHED_BADLY.includes(current?.status)) {
      const reason = hide(current.error?.message ?? current.status_details ?? current.status, key);
      throw new GoogleError(REFUSED.test(JSON.stringify(current.error ?? '') + reason)
        ? `Google отказа тази снимка: ${reason}`
        : `Google не успя да направи видеото (${reason}).`, { kind: REFUSED.test(reason) ? 'refused' : 'other', charged: 'maybe' });
    }
    if (Date.now() > deadline) {
      throw new GoogleError(`Няма видео след ${timeoutMinutes} минути. Не беше поискано отново, защото Google може вече да го е таксувал. Натиснете „Провери отново“ по-късно.`, { kind: 'other', charged: 'maybe' });
    }
    onProgress(Math.round((Date.now() - started) / 1000));
    await sleep(5000);
    if (!current?.id) throw new GoogleError('Google не каза коя задача да се чака.', { charged: 'maybe' });
    try {
      current = await call(key, `/interactions/${encodeURIComponent(current.id)}`);
    } catch (error) {
      if (error.kind !== 'offline' && !(error.status >= 500)) throw Object.assign(error, { charged: 'maybe' });
      // offline or Google busy: keep waiting
    }
  }
}

/** The first video anywhere in Google's answer: { data } (base64) or { uri }, with its mime type. */
export function findVideo(node, seen = new Set()) {
  if (!node || typeof node !== 'object' || seen.has(node)) return null;
  seen.add(node);
  const isVideo = node.type === 'video' || /^video\//.test(node.mime_type ?? node.mimeType ?? '');
  if (isVideo && (node.data || node.uri)) return { data: node.data, uri: node.uri, mimeType: node.mime_type ?? node.mimeType ?? 'video/mp4' };
  for (const value of Object.values(node)) {
    const found = findVideo(value, seen);
    if (found) return found;
  }
  return null;
}

const isMp4 = (bytes) => new TextDecoder('latin1').decode(bytes.subarray(4, 8)) === 'ftyp';

/** Turns the finished interaction into an MP4 Blob. */
export async function downloadVideo(key, interaction) {
  const found = findVideo(interaction);
  if (!found) throw new GoogleError('Google приключи, но в отговора няма видео.', { charged: 'maybe' });
  let bytes;
  if (found.data) {
    bytes = Uint8Array.from(atob(found.data), (c) => c.charCodeAt(0));
  } else {
    let response;
    try {
      response = await fetch(found.uri, { headers: { 'x-goog-api-key': key } });
    } catch {
      throw new GoogleError('Видеото е готово, но изтеглянето не успя. Проверете интернета и натиснете „Провери отново“.', { kind: 'offline', charged: 'maybe' });
    }
    if (!response.ok) throw new GoogleError(`Видеото е готово, но Google не го предаде (грешка ${response.status}).`, { charged: 'maybe' });
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  if (!isMp4(bytes)) throw new GoogleError('Google изпрати нещо, което не е MP4 видео.', { charged: 'maybe' });
  return new Blob([bytes], { type: 'video/mp4' });
}

/** Asks Google to forget the job once the video is safely stored here. Failing is harmless. */
export async function forgetJob(key, interaction) {
  if (!interaction?.id) return;
  await call(key, `/interactions/${encodeURIComponent(interaction.id)}`, { method: 'DELETE' }).catch(() => {});
}
