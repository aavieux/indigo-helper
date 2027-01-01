// The work of the "Download merged" button on an order page, and opening the video tab
// from the "Make video" button on a product page.
import { mergeCurrentOrder } from './src/orders.js';
import { AI_STUDIO_URL } from './src/config.js';

// The Google key is in chrome.storage.local. Only the extension's own pages may read it,
// not the scripts it runs inside indigo.bg. Set on every start, as Chrome does not keep it.
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'merge') return;
  let open = true;
  port.onDisconnect.addListener(() => { open = false; });
  const send = (message) => { if (open) port.postMessage(message); };

  // Only one merge at a time, across all order pages.
  port.onMessage.addListener(({ id }) => navigator.locks.request('indigo-job', { ifAvailable: true }, async (lock) => {
    try {
      if (!lock) throw new Error('В момента се подготвя друг документ. Опитайте отново, когато приключи.');
      if (!/^\d+$/.test(id)) throw new Error('Номерът на поръчката не беше намерен на тази страница.');
      const notice = await mergeCurrentOrder(id, port.sender.url, (text) => send({ progress: text }));
      const { tab } = port.sender;
      await chrome.tabs.create({
        url: chrome.runtime.getURL(`viewer.html?order=${id}`), windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id,
      });
      send({ done: `Отворено в нов раздел. ${notice}`.trim() });
    } catch (error) {
      send({ error: error.message });
    }
  }));
});

const isShop = (url) => { try { return /(^|\.)indigo\.bg$/.test(new URL(url).hostname); } catch { return false; } };

// "Make video" on a product page: open the video tab beside it, as Download merged does.
chrome.runtime.onMessage.addListener((message, sender) => {
  const found = message?.openVideo;
  if (!found || !sender.tab || !isShop(sender.url)) return false;
  // Only what the video tab needs, and only photos of the shop itself.
  if (!/^\d+$/.test(found.productId) || !isShop(found.photo?.shown) || !isShop(found.photo?.original)) return false;
  const query = new URLSearchParams({
    product: found.productId, sku: found.sku, name: found.name, page: found.pageUrl,
    photo: found.photo.original, shown: found.photo.shown,
  });
  const { tab } = sender;
  chrome.tabs.create({
    url: chrome.runtime.getURL(`video.html?${query}`), windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id,
  });
  return false;
});

// Website mode. The video tab asks for AI Studio to be opened with a prompt and a photo.
// They wait in session storage (readable only by the extension) until the AI Studio tab
// asks for them, once; so the photo and prompt go only to the tab opened for them.
const studioKey = (tabId) => `studio-${tabId}`;
// Every AI Studio tab opened by a video tab, with that video tab: { opener }.
const studioTabKey = (tabId) => `studioTab-${tabId}`;

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.openStudio) {
    if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('video.html'))) return false;
    (async () => {
      const from = sender.tab;
      const tab = await chrome.tabs.create({
        url: AI_STUDIO_URL, ...(from ? { windowId: from.windowId, index: from.index + 1, openerTabId: from.id } : {}),
      });
      await chrome.storage.session.set({
        [studioKey(tab.id)]: { ...message.openStudio, createdAt: Date.now() },
        [studioTabKey(tab.id)]: { opener: from?.id ?? null, windowId: from?.windowId ?? null },
      });
      reply({});
    })().catch((error) => reply({ error: error.message }));
    return true;
  }
  // "Към Indigo's Dashboard" on AI Studio: back to the video tab that opened it.
  if (message?.studioBack) {
    if (!sender.tab) return false;
    chrome.storage.session.get(studioTabKey(sender.tab.id)).then(async (data) => {
      const { opener } = data[studioTabKey(sender.tab.id)] ?? {};
      const tab = opener ? await chrome.tabs.get(opener).catch(() => null) : null;
      if (tab) {
        await chrome.tabs.update(tab.id, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
      }
      reply({ found: Boolean(tab) });
    }, () => reply({ found: false }));
    return true;
  }
  if (message?.studioJob) {
    let host = '';
    try { host = new URL(sender.url).hostname; } catch { /* no address */ }
    if (!sender.tab || host !== 'aistudio.google.com') return false;
    const key = studioKey(sender.tab.id);
    chrome.storage.session.get(key).then(async (data) => {
      if (data[key] && message.studioJob === 'take') await chrome.storage.session.remove(key);
      reply(data[key] ?? null);
    }, () => reply(null));
    return true;
  }
  return false;
});

chrome.tabs.onRemoved.addListener((tabId) => { chrome.storage.session.remove([studioKey(tabId), studioTabKey(tabId)]).catch(() => {}); });

// A video downloaded from AI Studio: tell the AI Studio tabs the extension opened, so they can say
// that the admin may go back to the video tab (which offers the download for attaching).
const fromStudio = (item) => [item.url, item.finalUrl, item.referrer]
  .some((address) => /^(blob:)?https:\/\/aistudio\.google\.com\//.test(address ?? ''));
const isVideoFile = (item) => /^video\//.test(item.mime ?? '') || /\.(mp4|webm|mov)$/i.test(item.filename ?? '');

chrome.downloads.onChanged.addListener(async (change) => {
  if (change.state?.current !== 'complete') return;
  const [item] = await chrome.downloads.search({ id: change.id });
  if (!item || item.byExtensionId === chrome.runtime.id || !isVideoFile(item) || !fromStudio(item)) return;
  const name = String(item.filename).split(/[\\/]/).pop();
  const all = await chrome.storage.session.get(null);
  for (const key of Object.keys(all).filter((k) => k.startsWith('studioTab-'))) {
    chrome.tabs.sendMessage(Number(key.slice('studioTab-'.length)), { studioDownloaded: { name } }).catch(() => {});
  }
});

// The toolbar icon opens the extension's page on its first tab (Обединяване на поръчки).
chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: chrome.runtime.getURL('settings.html#merge') }));
