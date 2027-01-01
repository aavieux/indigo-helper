// The options page: one tab per feature, and one about the extension.
// Video: the models on offer are the ones Google says the key may use (asked with Test key, and when a new key is saved).
import { testKey } from './src/gemini.js';
import { cleanFolder, loadMergeSettings, saveMergeSettings } from './src/merge-settings.js';
import { FILE_NAME } from './src/config.js';
import { loadSettings, modelInfo, money, saveSettings, usableModels } from './src/video-settings.js';
import { spentThisMonth } from './src/store.js';

const $ = (id) => document.getElementById(id);
const say = (id, text, warning = false) => {
  $(id).textContent = text;
  $(id).classList.toggle('warning', warning);
};

// ---------- Tabs ----------

const TABS = ['merge', 'video', 'about'];
function showTab() {
  const wanted = location.hash.slice(1);
  const tab = TABS.includes(wanted) ? wanted : 'merge';
  for (const name of TABS) {
    $(`panel-${name}`).hidden = name !== tab;
    $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  }
}
addEventListener('hashchange', showTab);
showTab();
$('version').textContent = `Версия ${chrome.runtime.getManifest().version}`;

// ---------- Обединяване на поръчки ----------

const merge = await loadMergeSettings();
$('merge-folder').value = merge.folder;
$('merge-days').value = merge.keepDays;
const showMergePath = () => {
  const folder = cleanFolder($('merge-folder').value);
  say('merge-path', folder ? `Например: Изтегляния/${folder}/1000012345/${FILE_NAME}` : 'Папката не е позволена.', !folder);
};
showMergePath();
$('merge-folder').addEventListener('input', showMergePath);
$('merge-save').addEventListener('click', async () => {
  const folder = cleanFolder($('merge-folder').value);
  const keepDays = Number($('merge-days').value);
  if (!folder) return say('merge-note', 'Напишете име на папка (без : * ? " < > |).', true);
  if (!Number.isInteger(keepDays) || keepDays < 1 || keepDays > 365) return say('merge-note', 'Дните трябва да са цяло число от 1 до 365.', true);
  await saveMergeSettings({ folder, keepDays });
  $('merge-folder').value = folder;
  say('merge-note', 'Запазено.');
});

// ---------- Видео от снимка ----------

let { key: savedKey, settings, models } = await loadSettings();
let testedKey = models ? savedKey : null; // the key the model list belongs to

const chosenMode = () => document.querySelector('input[name="mode"]:checked')?.value ?? 'web';
const showMode = () => { $('api-settings').hidden = chosenMode() !== 'api'; };

/** Fills the model list from what the key may use, and the shape, length and quality from the chosen model. */
function showModels(wanted = $('model').value || settings.model) {
  const usable = usableModels(models);
  $('model').replaceChildren(...usable.map((m) => new Option(m.label || m.id, m.id)));
  if (!models) $('model').add(new Option('Първо проверете ключа', ''));
  else if (!usable.length) $('model').add(new Option('Няма модел с известна цена', ''));
  $('model').value = usable.some((m) => m.id === wanted) ? wanted : usable[0]?.id ?? '';
  const unknown = (models ?? []).filter((m) => !modelInfo(m.id)).map((m) => m.id);
  say('model-note', !models
    ? 'Още не се знае кои модели може да ползва ключът.'
    : unknown.length
      ? `Google предлага и ${unknown.join(', ')}, но цената му не е в разширението (src/config.js), затова не може да се избере.`
      : '', !models || !usable.length);
  showOptions();
}

function showOptions() {
  const info = modelInfo($('model').value);
  const keep = { ratio: $('ratio').value || settings.ratio, resolution: $('resolution').value || settings.resolution };
  $('ratio').replaceChildren(...(info?.ratios ?? []).map((r) => new Option(r === '9:16' ? '9:16 вертикално (телефон, Reels)' : r === '16:9' ? '16:9 хоризонтално' : r, r)));
  $('resolution').replaceChildren(...Object.entries(info?.pricePerSecond ?? {}).map(([r, price]) => new Option(`${r} · ${money(price)} на секунда`, r)));
  if (info?.ratios.includes(keep.ratio)) $('ratio').value = keep.ratio;
  if (info?.pricePerSecond[keep.resolution]) $('resolution').value = keep.resolution;
  $('seconds').min = info?.minSeconds ?? '';
  $('seconds').max = info?.maxSeconds ?? '';
  $('range').textContent = info ? `(${info.minSeconds}–${info.maxSeconds})` : '';
  for (const id of ['ratio', 'seconds', 'resolution']) $(id).disabled = !info;
}

async function test(key) {
  models = await testKey(key);
  testedKey = key;
  return models;
}

for (const radio of document.querySelectorAll('input[name="mode"]')) {
  radio.checked = radio.value === (settings.mode === 'api' ? 'api' : 'web');
  radio.addEventListener('change', showMode);
}
showMode();
$('prompt').value = settings.prompt;
$('video-folder').value = settings.folder;
$('key').value = savedKey;
$('seconds').value = settings.seconds;
$('limit').value = settings.monthlyLimit;
showModels(settings.model);
$('ratio').value = settings.ratio;
$('resolution').value = settings.resolution;
say('spent', `Похарчено този месец от този браузър: ${money(await spentThisMonth())}.`);
if (savedKey && !models) say('key-note', 'Натиснете „Провери ключа“, за да се разбере кои модели може да ползва ключът.', true);

$('model').addEventListener('change', showOptions);

$('show').addEventListener('click', () => {
  const hidden = $('key').type === 'password';
  $('key').type = hidden ? 'text' : 'password';
  $('show').textContent = hidden ? 'Скрий' : 'Покажи';
});

$('test').addEventListener('click', async () => {
  const key = $('key').value.trim();
  $('test').disabled = true;
  say('key-note', 'Питане на Google…');
  try {
    await test(key);
    if (key === savedKey) await saveSettings({ key, models });
    const usable = usableModels(models);
    say('key-note', usable.length
      ? `Ключът работи. Може да ползва: ${usable.map((m) => m.label || m.id).join(', ')}.${key === savedKey ? '' : ' Натиснете „Запази“, за да го запазите.'}`
      : 'Ключът работи, но цената на нито един от видео моделите му не е известна на разширението.', !usable.length);
    showModels();
  } catch (error) {
    if (key === testedKey) { models = null; testedKey = null; showModels(); }
    say('key-note', error.message, true);
  } finally {
    $('test').disabled = false;
  }
});

$('remove').addEventListener('click', async () => {
  $('key').value = '';
  savedKey = '';
  models = null;
  testedKey = null;
  await saveSettings({ key: '' });
  showModels();
  say('key-note', 'Ключът е премахнат от този браузър.');
});

$('save').addEventListener('click', async () => {
  const mode = chosenMode();
  const key = $('key').value.trim();
  const folder = cleanFolder($('video-folder').value);
  $('save').disabled = true;
  try {
    if (!$('prompt').value.trim()) return say('note', 'Основният промпт не може да е празен.', true);
    if (!folder) return say('note', 'Напишете име на папка за видеата (без : * ? " < > |).', true);
    if (mode === 'api' && !key) return say('note', 'Автоматичният начин има нужда от ключ на Google. Добавете ключ или изберете AI Studio.', true);
    // A new key is tested first, so the models on offer always belong to the saved key.
    if (key && key !== testedKey) {
      say('note', 'Проверка на новия ключ…');
      try {
        await test(key);
        showModels();
      } catch (error) {
        return say('note', `Не е запазено: ${error.message}`, true);
      }
    }
    const info = modelInfo($('model').value);
    const seconds = Number($('seconds').value);
    const limit = Number($('limit').value);
    if (mode === 'api') {
      if (!info) return say('note', 'Изберете модел, който ключът може да ползва.', true);
      if (!Number.isInteger(seconds) || seconds < info.minSeconds || seconds > info.maxSeconds) {
        return say('note', `Дължината трябва да е цяло число от ${info.minSeconds} до ${info.maxSeconds} секунди.`, true);
      }
      if (!Number.isFinite(limit) || limit < 0) return say('note', 'Месечният лимит трябва да е 0 или повече.', true);
    }
    settings = {
      mode, prompt: $('prompt').value.trim(), folder,
      model: $('model').value || settings.model, ratio: $('ratio').value || settings.ratio,
      seconds: info && Number.isInteger(seconds) ? seconds : settings.seconds, resolution: $('resolution').value || settings.resolution,
      monthlyLimit: Number.isFinite(limit) && limit >= 0 ? limit : settings.monthlyLimit,
    };
    await saveSettings({ key, settings, ...(key ? { models } : {}) });
    savedKey = key;
    $('video-folder').value = folder;
    say('note', 'Запазено.');
  } finally {
    $('save').disabled = false;
  }
});
