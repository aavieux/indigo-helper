// Разделът за видео: видео от една снимка на продукт, показано до снимката и запазено
// в Изтегляния, когато бъде одобрено.
//
// Two ways, chosen in Settings:
// - website ('web', the default): opens Google AI Studio with the prompt and the photo filled in.
//   The admin makes the video there, downloads it, and drops it into the video box here.
// - API key ('api'): the extension asks Google itself. The call runs here, not in the background
//   worker, because Chrome may stop a worker during a long wait, so this tab must stay open.
import { GENERATION_TIMEOUT_MINUTES, KEEP_VIDEO_DAYS, MAX_VIDEO_MB, VIDEO_FILE_TYPES } from './src/config.js';
import { GoogleError, downloadVideo, forgetJob, startVideo, waitForVideo } from './src/gemini.js';
import { readLocalFile, saveVideo, videoPath } from './src/browser.js';
import { publishToShop } from './src/publish.js';
import * as store from './src/store.js';
import { deletePrompt, loadPrompts, loadSettings, modelInfo, money, savePrompt, usableModels, videoCost } from './src/video-settings.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const product = {
  productId: params.get('product') ?? '',
  sku: params.get('sku') ?? '',
  name: params.get('name') ?? '',
  pageUrl: params.get('page') ?? '',
  // The original first; the version shown on the page if the original cannot be had.
  photos: [...new Set([params.get('photo'), params.get('shown')].filter(Boolean))],
};
const ACCEPTED_PHOTOS = /^image\/(jpeg|png|webp|heic|heif|gif|bmp|tiff)$/;
// Records still being worked on; the newest of them is shown when the tab opens.
const OPEN = ['waiting', 'draft', 'generating', 'unknown'];

let photo = null; // { url, blob, base64, mimeType }
let current = null; // the video record on screen
let busy = false;
let videoUrl = null;
let mode = 'web';
let masterPrompt = '';
let customPrompt = '';
let model = null; // API mode: the model chosen in Settings, if the key may use it
let info = null; // API mode: what the extension knows about that model

function say(text, warning = false) {
  $('note').textContent = text;
  $('note').classList.toggle('warning', warning);
}

function showStage(text, waiting = false) {
  $('video').hidden = true;
  $('stage').hidden = false;
  $('stage-note').textContent = text;
  $('stage').classList.toggle('waiting', waiting);
}

const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const blockClose = (event) => { event.preventDefault(); event.returnValue = ''; };
const field = (id) => document.getElementById(id) ?? { disabled: false };

function setBusy(on) {
  busy = on;
  for (const id of ['generate', 'regenerate', 'approve', 'reject', 'resume', 'pick', 'use-master', 'ratio', 'seconds', 'resolution', 'saved-list', 'save-prompt', 'delete-prompt']) {
    field(id).disabled = on;
  }
  $('prompt').disabled = on || $('use-master').checked;
  if (on) addEventListener('beforeunload', blockClose);
  else {
    removeEventListener('beforeunload', blockClose);
    updateCost();
    showSaved($('saved-list').value);
    showLatest();
  }
}

// ---------- The prompt ----------

/** Shows the master prompt (read only) or this video's own prompt (editable). */
function showPrompt() {
  const master = $('use-master').checked;
  $('prompt').value = master ? masterPrompt : customPrompt; // the own prompt is kept while the master one is shown
  $('prompt').disabled = master || busy;
  $('prompt-hint').textContent = master
    ? 'Използва се основният промпт от Настройки. Изключете „Основен промпт“, за да напишете друг само за това видео.'
    : 'Собствен промпт само за това видео. Основният промпт в Настройки не се променя.';
  $('save-row').hidden = master;
  if (!master && !busy) $('prompt').focus();
}

const promptNow = () => ($('use-master').checked ? masterPrompt : $('prompt').value).trim();

function restorePrompt(record) {
  if (!record?.prompt) return;
  const own = record.usedMaster === false;
  $('use-master').checked = !own;
  if (own) customPrompt = record.prompt;
  showPrompt();
}

/** Fills the list of saved prompts, keeping `selected` chosen. */
async function showSaved(selected = '') {
  const prompts = await loadPrompts();
  $('saved-list').replaceChildren(new Option(prompts.length ? 'Зареди запазен промпт…' : 'Още няма запазени промптове', ''),
    ...prompts.map((p) => new Option(p.name, p.name)));
  $('saved-list').value = prompts.some((p) => p.name === selected) ? selected : '';
  $('saved-list').disabled = busy || !prompts.length;
  $('delete-prompt').disabled = busy || !$('saved-list').value;
}

async function loadSaved() {
  const name = $('saved-list').value;
  $('delete-prompt').disabled = !name;
  if (!name) return;
  const saved = (await loadPrompts()).find((p) => p.name === name);
  if (!saved) return showSaved();
  customPrompt = saved.text;
  $('use-master').checked = false; // a saved prompt is an own prompt
  $('prompt-name').value = saved.name;
  showPrompt();
  say(`Зареден е промптът „${saved.name}“.`);
}

async function saveCurrent() {
  const name = $('prompt-name').value.trim();
  const text = $('prompt').value.trim();
  if (!text) return say('Промптът е празен, няма какво да се запази.', true);
  if (!name) { $('prompt-name').focus(); return say('Напишете име на промпта.', true); }
  const existed = (await loadPrompts()).some((p) => p.name.toLocaleLowerCase('bg') === name.toLocaleLowerCase('bg'));
  await savePrompt(name, text);
  await showSaved(name);
  say(existed ? `Промптът „${name}“ е обновен.` : `Промптът „${name}“ е запазен.`);
}

async function deleteSaved() {
  const name = $('saved-list').value;
  if (!name || !confirm(`Да се изтрие ли запазеният промпт „${name}“?`)) return;
  await deletePrompt(name);
  await showSaved();
  say(`Промптът „${name}“ е изтрит. Текстът в полето остава.`);
}

// ---------- API mode: cost ----------

function chosen() {
  return { model, ratio: field('ratio').value, seconds: Number(field('seconds').value), resolution: field('resolution').value };
}

const lengthOk = (seconds) => info && Number.isInteger(seconds) && seconds >= info.minSeconds && seconds <= info.maxSeconds;

/** Why no video can be made with the saved key and model, or '' when one can. */
function keyProblem(key, models, settings) {
  if (!key) return 'Още няма ключ на Google. Добавете го в Настройки.';
  if (!models) return 'Отворете Настройки и натиснете „Провери ключа“, за да се разбере кои модели може да ползва ключът.';
  if (!usableModels(models).some((m) => m.id === settings.model)) {
    return `Този ключ не може да ползва ${settings.model}. Изберете друг модел в Настройки.`;
  }
  return '';
}

async function updateCost() {
  if (mode !== 'api') return;
  const settings = chosen();
  const { settings: saved } = await loadSettings();
  const spent = await store.spentThisMonth();
  const cost = videoCost(settings);
  if (!info) {
    $('cost').textContent = 'Цената не е известна, докато не се избере модел в Настройки.';
    $('cost').classList.add('warning');
    return;
  }
  if (!lengthOk(settings.seconds)) {
    $('cost').textContent = `Дължината трябва да е от ${info.minSeconds} до ${info.maxSeconds} цели секунди.`;
    $('cost').classList.add('warning');
    return;
  }
  const over = spent + cost > saved.monthlyLimit + 1e-9;
  $('cost').textContent = `Това видео: около ${money(cost)} (${settings.seconds} s, ${settings.resolution}). `
    + `Този месец: ${money(spent)} от ${money(saved.monthlyLimit)}${over ? '. Това видео би минало лимита.' : '.'}`;
  $('cost').classList.toggle('warning', over);
}

// ---------- The photo ----------

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

async function loadPhoto() {
  for (const url of product.photos) {
    try {
      const response = await fetch(url, { credentials: 'omit' });
      if (!response.ok) continue;
      const blob = await response.blob();
      if (!ACCEPTED_PHOTOS.test(blob.type)) continue;
      return { url, blob, mimeType: blob.type, base64: await toBase64(blob) };
    } catch { /* try the next one */ }
  }
  return null;
}

const photoName = () => `${product.sku || 'photo'}.${photo.mimeType.split('/')[1].replace('jpeg', 'jpg')}`;

const newRecord = (extra) => ({
  id: crypto.randomUUID(), productId: product.productId, sku: product.sku, name: product.name,
  pageUrl: product.pageUrl, photoUrl: photo?.url ?? '', prompt: promptNow(), usedMaster: $('use-master').checked,
  cost: 0, charged: false, createdAt: Date.now(), interactionId: null, video: null, error: null, ...extra,
});

// ---------- Website mode ----------

/** Opens AI Studio in a new tab, where the extension fills in the prompt and attaches the photo. */
async function openStudio() {
  if (busy) return;
  if (!photo) return say('Снимката не се зареди, затова няма какво да се прикачи.', true);
  if (!promptNow()) return say('Първо напишете промпт.', true);
  setBusy(true);
  try {
    const record = newRecord({ settings: { mode: 'web' }, status: 'waiting' });
    await store.putVideo(record);
    const { error } = await chrome.runtime.sendMessage({
      openStudio: { prompt: record.prompt, photo: { base64: photo.base64, mimeType: photo.mimeType, name: photoName() } },
    }) ?? {};
    if (error) throw new Error(error);
    say('AI Studio се отвори в нов раздел с промпта и снимката. Направете видеото там, изтеглете го и го пуснете в полето за видео тук.');
    show(record);
  } catch (error) {
    say(`AI Studio не можа да се отвори: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
}

/** A video file dropped or chosen: it becomes the video this product is waiting for, then goes to review. */
async function takeVideo(file, downloadId = null) {
  if (busy || !file) return;
  const extension = VIDEO_FILE_TYPES[file.type];
  if (!extension) return say(`„${file.name}“ не е видео MP4, WebM или MOV.`, true);
  if (file.size > MAX_VIDEO_MB * 1024 * 1024) return say(`„${file.name}“ е по-голям от ${MAX_VIDEO_MB} MB.`, true);
  if (!/^\d+$/.test(product.productId)) return;
  setBusy(true);
  try {
    // The waiting one on screen, else the newest one still waiting, else a new entry.
    const waiting = (await store.videosOfProduct(product.productId))
      .filter((v) => v.status === 'waiting').sort((a, b) => b.createdAt - a.createdAt);
    const record = current?.status === 'waiting' ? current : waiting[0] ?? newRecord({ settings: { mode: 'web' } });
    Object.assign(record, { video: new Blob([file], { type: file.type }), status: 'draft', fileName: file.name, droppedAt: Date.now(), downloadId });
    await store.putVideo(record);
    say('Видеото е получено. Сравнете го със снимката, после го одобрете или откажете.');
    show(record);
  } catch (error) {
    say(`Видеото не можа да се запази: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
}

function acceptDrops() {
  const hasFile = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');
  let depth = 0;
  const end = () => { depth = 0; $('stage').classList.remove('dropping'); };
  addEventListener('dragenter', (event) => {
    if (!hasFile(event)) return;
    depth += 1;
    $('stage').classList.add('dropping');
  });
  addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) end(); });
  addEventListener('dragover', (event) => { if (hasFile(event)) event.preventDefault(); });
  addEventListener('drop', (event) => {
    if (!hasFile(event)) return;
    event.preventDefault(); // otherwise Chrome opens the file instead
    end();
    takeVideo(event.dataTransfer.files[0]);
  });
  $('pick').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', () => { takeVideo($('file').files[0]); $('file').value = ''; });
}

// ---------- The latest download ----------
// Instead of dragging the file in, the video tab offers the newest video in Chrome's downloads
// (for example the one just downloaded from AI Studio). Reading it needs "Allow access to file URLs".

const DAY = 24 * 60 * 60 * 1000;
let latest = null; // the offered download

const isVideoDownload = (item) => Boolean(VIDEO_FILE_TYPES[item.mime]) || /\.(mp4|webm|mov)$/i.test(item.filename);
const baseName = (path) => String(path).split(/[\\/]/).pop();
const videoType = (item) => (VIDEO_FILE_TYPES[item.mime] ? item.mime
  : { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }[item.filename.split('.').pop().toLowerCase()]);

function sourceOf(item) {
  for (const address of [item.referrer, item.finalUrl, item.url]) {
    try {
      const url = new URL(String(address).replace(/^blob:/, ''));
      if (/^https?:$/.test(url.protocol)) return url.hostname;
    } catch { /* not an address */ }
  }
  return '';
}

function ago(time) {
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 1) return 'току-що';
  if (minutes < 60) return `преди ${minutes} мин.`;
  const hours = Math.round(minutes / 60);
  return `преди ${hours} ч.`;
}

const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;

/** Shows the newest finished video download of the last day, when this product can take a video. */
let latestCheck = 0;
async function showLatest() {
  const check = ++latestCheck; // only the newest check may change what is shown
  let found = null;
  try {
  const canTake = !busy && /^\d+$/.test(product.productId) && (!current || ['waiting', 'rejected', 'approved'].includes(current.status));
  if (canTake && chrome.downloads?.search) {
    const items = await chrome.downloads.search({ orderBy: ['-startTime'], limit: 50, state: 'complete', exists: true });
    found = items.find((item) => item.byExtensionId !== chrome.runtime.id && isVideoDownload(item)
      && Date.now() - Date.parse(item.endTime ?? item.startTime) < DAY) ?? null;
    // Not the one already taken for this product.
    if (found && (await store.videosOfProduct(product.productId)).some((v) => v.downloadId === found.id && v.fileName === baseName(found.filename))) found = null;
  }
  } catch (error) {
    found = null; // the offer is a convenience; dropping the file always works
    console.warn('Indigo\'s Dashboard: downloads could not be read', error);
  }
  if (check !== latestCheck) return;
  latest = found;
  $('latest').hidden = !found;
  if (!found) return;
  const finished = Date.parse(found.endTime ?? found.startTime);
  const source = sourceOf(found);
  $('latest-name').textContent = baseName(found.filename);
  $('latest-name').title = found.filename;
  $('latest-meta').textContent = [ago(finished), source && `от ${source}`, found.fileSize > 0 && megabytes(found.fileSize)].filter(Boolean).join(' · ')
    + (current?.status === 'waiting' && finished < current.createdAt ? ' · изтеглено преди отварянето на AI Studio' : '');
}

async function attachLatest() {
  if (busy || !latest) return;
  if (!(await chrome.extension.isAllowedFileSchemeAccess())) {
    $('latest-access').hidden = false;
    return say('Chrome още не разрешава на разширението да чете файлове. Вижте указанието по-горе.', true);
  }
  $('latest-access').hidden = true;
  const item = latest;
  try {
    const blob = await readLocalFile(item.filename);
    await takeVideo(new File([blob], baseName(item.filename), { type: videoType(item) }), item.id);
  } catch (error) {
    say(`„${baseName(item.filename)}“ не можа да се прикачи: ${error.message} Пуснете файла с мишката.`, true);
  }
}

function watchDownloads() {
  if (!chrome.downloads?.onChanged) return;
  chrome.downloads.onChanged.addListener((change) => { if (change.state?.current === 'complete') showLatest(); });
  chrome.downloads.onErased?.addListener(() => showLatest());
  // "Преди 2 мин." stays correct.
  setInterval(() => { if (!$('latest').hidden) showLatest(); }, 60000);
  $('latest-attach').addEventListener('click', attachLatest);
  $('open-extension').addEventListener('click', () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }));
}

// ---------- API mode ----------

/**
 * Follows one video from the first answer to a stored draft. `first` returns Google's
 * first answer: a new job, or (for Check again) the job that was already asked for.
 */
async function follow(record, key, first) {
  setBusy(true);
  showStage('Снимката се изпраща на Google…');
  say('Оставете този раздел отворен, докато видеото стане готово.');
  try {
    const interaction = await first();
    if (interaction?.id && record.interactionId !== interaction.id) {
      record.interactionId = interaction.id;
      await store.putVideo(record);
    }
    const done = await waitForVideo(key, interaction, {
      timeoutMinutes: GENERATION_TIMEOUT_MINUTES,
      onProgress: (seconds) => showStage(`Google прави видеото… ${clock(seconds)}\nОставете този раздел отворен.`),
    });
    const video = await downloadVideo(key, done);
    Object.assign(record, { video, status: 'draft', charged: true, error: null });
    await store.putVideo(record);
    forgetJob(key, done);
    say('Видеото е готово. Сравнете го със снимката, после го одобрете или откажете.');
    show(record);
  } catch (error) {
    // Unless Google clearly refused the request before making anything, it may have been charged.
    const maybe = error instanceof GoogleError ? error.charged !== false : Boolean(record.interactionId);
    Object.assign(record, { status: maybe ? 'unknown' : 'failed', charged: maybe, error: error.message });
    await store.putVideo(record).catch(() => {});
    say(maybe ? `${error.message} Брои се към месечния лимит, защото Google може да го е таксувал.` : error.message, true);
    show(record);
  } finally {
    setBusy(false);
  }
}

async function generate() {
  if (busy) return;
  setBusy(true); // before anything else, so a double click never sends twice
  const stop = (text) => { setBusy(false); say(text, true); };
  const options = chosen();
  const prompt = promptNow();
  const { key, settings, models } = await loadSettings();
  const problem = keyProblem(key, models, settings);
  if (problem) return stop(problem);
  if (settings.model !== model) return stop('Моделът е сменен в Настройки. Презаредете този раздел.');
  if (!photo) return stop('Снимката не се зареди, затова няма какво да се изпрати.');
  if (!prompt) return stop('Първо напишете промпт.');
  if (!lengthOk(options.seconds)) return stop(`Дължината трябва да е от ${info.minSeconds} до ${info.maxSeconds} цели секунди.`);
  const cost = videoCost(options);
  if (!Number.isFinite(cost)) return stop('Цената на това качество не е известна, затова нищо не е изпратено.');

  let record;
  try {
    // One check at a time across tabs, so two tabs cannot both fit under the limit.
    record = await navigator.locks.request('indigo-video-start', async () => {
      const spent = await store.spentThisMonth();
      if (spent + cost > settings.monthlyLimit + 1e-9) {
        throw new Error(`Не е изпратено: това видео (около ${money(cost)}) би минало месечния лимит. `
          + `Използвани са ${money(spent)} от ${money(settings.monthlyLimit)}. Увеличете лимита в Настройки или изчакайте следващия месец.`);
      }
      const entry = newRecord({ settings: options, cost, charged: true, status: 'generating' });
      await store.putVideo(entry); // counted before sending, so the limit holds even if this tab crashes
      return entry;
    });
  } catch (error) {
    setBusy(false);
    say(error.message, true);
    return;
  }
  await follow(record, key, () => startVideo(key, { image: photo.base64, mimeType: photo.mimeType, prompt, ...options }));
}

async function resume(record) {
  const { key } = await loadSettings();
  if (!key) return say('Няма ключ на Google. Добавете го в Настройки.', true);
  if (!record?.interactionId) return say('Google не каза коя задача е това, затова не може да се провери.', true);
  return follow(record, key, async () => ({ id: record.interactionId, status: 'in_progress' }));
}

// ---------- Review ----------

const EMPTY = {
  web: 'Още няма видео.\n\nНатиснете „Отвори в AI Studio“ или пуснете видео файл тук.',
  api: 'Още няма видео.',
};

function show(record) {
  current = record;
  if (videoUrl) URL.revokeObjectURL(videoUrl);
  videoUrl = null;
  if (record?.video) {
    videoUrl = URL.createObjectURL(record.video);
    $('video').src = videoUrl;
    $('video').hidden = false;
    $('stage').hidden = true;
  } else if (record) {
    const text = {
      waiting: 'Очаква се видеото.\n\nКогато AI Studio го направи, изтеглете го там и го пуснете тук или натиснете „Избери видео файл“.',
      generating: 'Прави се…',
      approved: `Одобрено и запазено като ${record.approvedAs}.`,
      rejected: 'Отказано. Видеото е изтрито.\n\nМожете да пуснете друго видео тук.',
      failed: 'Не беше направено видео.',
      unknown: 'Не пристигна видео. Натиснете „Провери отново“, за да попитате Google.',
    }[record.status] ?? EMPTY[mode];
    showStage(record.expired && record.status !== 'approved' ? `Видеото беше премахнато след ${KEEP_VIDEO_DAYS} дни.` : text,
      ['waiting', 'rejected'].includes(record.status));
  } else {
    showStage(EMPTY[mode], mode === 'web');
  }
  $('review').hidden = record?.status !== 'draft' || !record.video;
  $('resume').hidden = !(record?.status === 'unknown' && record.interactionId);
  $('latest-access').hidden = true;
  restorePrompt(record);
  showLatest();
}

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

async function approve() {
  if (busy || current?.status !== 'draft' || !current.video) return;
  setBusy(true);
  try {
    const now = new Date();
    const approvedToday = (await store.videosOfProduct(product.productId))
      .filter((v) => v.status === 'approved' && v.sku === current.sku && sameDay(new Date(v.approvedAt), now)).length;
    const { settings: saved } = await loadSettings();
    const path = videoPath(current.sku, now, approvedToday + 1, VIDEO_FILE_TYPES[current.video.type] ?? 'mp4', saved.folder);
    await saveVideo(path, current.video);
    Object.assign(current, { status: 'approved', approvedAt: now.getTime(), approvedAs: path });
    await store.putVideo(current);
    const published = await publishToShop(current);
    Object.assign(current, { published: published.done });
    await store.putVideo(current);
    say(`Одобрено и запазено в Изтегляния: ${path}. ${published.message}`);
  } catch (error) {
    say(error.message, true);
  } finally {
    setBusy(false);
    show(current);
  }
}

async function reject() {
  if (busy || current?.status !== 'draft') return;
  Object.assign(current, { status: 'rejected', video: null });
  await store.putVideo(current);
  say('Отказано. Нищо не е запазено.');
  show(current);
}

// ---------- Start ----------

$('name').textContent = product.name || 'Видео на продукт';
$('sku').textContent = [product.sku && `SKU ${product.sku}`, product.productId && `продукт ${product.productId}`].filter(Boolean).join(' · ');
document.title = `Видео · ${product.sku || 'продукт'}`;
const { key, settings, models } = await loadSettings();
mode = settings.mode === 'api' ? 'api' : 'web';
masterPrompt = settings.prompt;
customPrompt = ''; // an own prompt starts empty
const problem = mode === 'api' ? keyProblem(key, models, settings) : '';

if (mode === 'api') {
  if (!problem) {
    model = settings.model;
    info = modelInfo(model);
  }
  // Only what the chosen model can do.
  for (const ratio of info?.ratios ?? []) $('ratio').add(new Option(ratio === '9:16' ? '9:16 вертикално' : ratio === '16:9' ? '16:9 хоризонтално' : ratio, ratio));
  for (const resolution of Object.keys(info?.pricePerSecond ?? {})) $('resolution').add(new Option(resolution, resolution));
  $('seconds').min = info?.minSeconds ?? '';
  $('seconds').max = info?.maxSeconds ?? '';
  $('ratio').value = settings.ratio;
  $('seconds').value = settings.seconds;
  $('resolution').value = settings.resolution;
  $('api-options').hidden = false;
  $('cost').hidden = false;
  $('model-name').hidden = !info;
  $('model-name').textContent = info ? `Модел: ${info.label}` : '';
  $('generate').textContent = 'Направи видео';
  $('regenerate').textContent = 'Направи ново';
  $('regenerate-hint').textContent = 'Прави ново видео с промпта и настройките горе и струва отново. Това видео остава тук, докато не бъде одобрено или отказано.';
  for (const id of ['ratio', 'seconds', 'resolution']) $(id).addEventListener('input', updateCost);
} else {
  $('api-options').remove(); // AI Studio has its own settings for shape, length and quality
  $('cost').remove();
  $('model-name').remove();
}

showPrompt();
$('use-master').addEventListener('change', showPrompt);
$('saved-list').addEventListener('change', loadSaved);
$('save-prompt').addEventListener('click', saveCurrent);
$('delete-prompt').addEventListener('click', deleteSaved);
$('prompt-name').addEventListener('keydown', (event) => { if (event.key === 'Enter') saveCurrent(); });
await showSaved();
$('prompt').addEventListener('input', () => { if (!$('use-master').checked) customPrompt = $('prompt').value; });
const makeVideo = () => (mode === 'web' ? openStudio() : generate());
$('generate').addEventListener('click', makeVideo);
$('regenerate').addEventListener('click', makeVideo);
$('approve').addEventListener('click', approve);
$('reject').addEventListener('click', reject);
$('resume').addEventListener('click', () => resume(current));
acceptDrops();
watchDownloads();
show(null);

if (!/^\d+$/.test(product.productId) || !product.sku || !product.photos.length) {
  setBusy(true);
  removeEventListener('beforeunload', blockClose);
  say('В този раздел липсва продуктът. Отворете го с бутона „Направи видео“ на страница на продукт.', true);
} else {
  await store.forgetOldVideos(KEEP_VIDEO_DAYS);
  const stale = Date.now() - GENERATION_TIMEOUT_MINUTES * 60 * 1000;
  const videos = await store.videosOfProduct(product.productId);
  // A tab closed in the middle of a video leaves it "being made". After the time limit it is checked like any other.
  for (const video of videos) {
    if (video.status === 'generating' && video.createdAt < stale) {
      video.status = 'unknown';
      await store.putVideo(video);
    }
  }
  // A product that is waiting for its video, or has one to review, shows it at once.
  const open = videos.filter((v) => OPEN.includes(v.status)).sort((a, b) => b.createdAt - a.createdAt)[0];
  if (open) show(open);
  await updateCost();
  if (problem) {
    say(`${problem} После презаредете този раздел.`, true);
    $('generate').disabled = true;
  }

  photo = await loadPhoto();
  if (photo) {
    $('photo').src = URL.createObjectURL(photo.blob);
    await $('photo').decode().catch(() => {});
    const size = `${$('photo').naturalWidth}×${$('photo').naturalHeight}`;
    $('photo-note').textContent = photo.url === product.photos[0]
      ? `Оригинална снимка, ${size}. Тя се ${mode === 'web' ? 'прикачва в AI Studio' : 'изпраща на Google'}.`
      : `Оригиналът не се зареди; ползва се голямата снимка от страницата (${size}).`;
  } else {
    $('photo-note').textContent = 'Снимката не се зареди.';
    $('photo-note').classList.add('warning');
    $('generate').disabled = true;
  }
}
