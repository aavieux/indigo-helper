// Tab handling, PDF capture and saving to disk.
import { armCapture, interceptPrint, printPage, readCapture, showDocument } from './page-scripts.js';
import { FILE_NAME, ROOT_FOLDER, VIDEO_FOLDER } from './config.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function run(tabId, func, ...args) {
  const [result] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func, args });
  return result?.result;
}

/** Opens a background tab, hands it to `work`, and closes it afterwards. */
export async function withTab(url, work) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    return await work(tab.id);
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

/**
 * Runs `read` in the tab until `accept` returns a value other than undefined.
 * Errors from a page that is still loading are expected and retried.
 * Returns undefined on timeout.
 */
export async function pollPage(tabId, read, accept, timeout) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    await sleep(350);
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error('Разделът беше затворен, преди да приключи.');
    if (tab.status !== 'complete') continue;
    const state = await read().catch(() => null);
    if (!state) continue;
    const accepted = await accept(state);
    if (accepted !== undefined) return accepted;
  }
  return undefined;
}

export function isPdf(bytes) {
  return bytes instanceof Uint8Array && new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-');
}

const bytesFrom = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** Saves the page shown in the tab as a PDF, as Chrome's "Save as PDF" does. */
async function pageToPdf(tabId, orderId, requireOrder) {
  const page = await run(tabId, printPage, orderId);
  if (page.login) throw new Error('Бутонът Print отведе до страница за вход.');
  if (requireOrder && !page.mentionsOrder) throw new Error(`Бутонът Print отвори страница, в която няма поръчка ${orderId}.`);
  const { data } = await chrome.debugger.sendCommand({ tabId }, 'Page.printToPDF', {
    printBackground: true, preferCSSPageSize: true, paperWidth: 8.27, paperHeight: 11.69,
  });
  return bytesFrom(data);
}

/**
 * Arms the tab, runs `press` (which clicks Print) and returns the bytes of the
 * PDF. Only responses that belong to this tab, or to a tab it opened, count.
 * When Print leads to a web page instead of a PDF, that page is saved as a PDF,
 * unless `pdfOnly` is set.
 */
export async function capturePdf(tabId, orderId, press, { onWaiting, pdfOnly }) {
  const tabs = new Set([tabId]);
  const pdfUrls = new Set();
  const pending = new Set();
  const ownDownloads = [];
  let bytes = null;
  let problem = null;
  let lastActivity = Date.now();
  let failedStatus = 0; // HTTP error of a page opened by the button
  let openedPage = false; // Print replaced the page in this tab by another web page

  const onTab = (tab) => { if (tabs.has(tab.openerTabId)) tabs.add(tab.id); };
  const onRequest = (details) => {
    if (!tabs.has(details.tabId)) return;
    pending.add(details.requestId);
    lastActivity = Date.now();
  };
  const onRequestEnd = (details) => { if (pending.delete(details.requestId)) lastActivity = Date.now(); };
  const onHeaders = (details) => {
    if (!tabs.has(details.tabId)) return;
    if (details.statusCode >= 400 && /_frame$/.test(details.type)) failedStatus = details.statusCode;
    if (details.statusCode >= 300) return;
    const header = (name) => details.responseHeaders?.find((h) => h.name.toLowerCase() === name)?.value ?? '';
    const type = header('content-type');
    const attachment = /attachment/i.test(header('content-disposition'));
    const looksLikePdf = /application\/(x-)?pdf/i.test(type) || (attachment && !/html|json/i.test(type));
    if (!looksLikePdf) {
      if (details.type === 'main_frame' && details.tabId === tabId && !attachment && /html/i.test(type)) openedPage = true;
      return;
    }
    if (pdfUrls.has(details.url)) return;
    pdfUrls.add(details.url);
    if (bytes) return; // already done; this belongs to the next document
    if (details.method !== 'GET') return; // read inside the page instead
    fetch(details.url, { credentials: 'include' })
      .then(async (response) => {
        const body = new Uint8Array(await response.arrayBuffer());
        if (isPdf(body)) bytes ??= body;
        else problem = `Сайтът даде файл, който не е PDF (${type || 'неизвестен вид'}).`;
      })
      .catch((error) => { problem = `Изтеглянето на PDF не успя: ${error.message}`; });
  };
  const onDownload = (item) => { if (item.byExtensionId !== chrome.runtime.id) ownDownloads.push(item); };

  const urls = ['https://*.indigo.bg/*'];
  const requests = { urls, types: ['main_frame', 'sub_frame', 'xmlhttprequest'] };
  chrome.tabs.onCreated.addListener(onTab);
  chrome.webRequest.onBeforeRequest.addListener(onRequest, requests);
  chrome.webRequest.onCompleted.addListener(onRequestEnd, requests);
  chrome.webRequest.onErrorOccurred.addListener(onRequestEnd, requests);
  chrome.webRequest.onHeadersReceived.addListener(onHeaders, { urls }, ['responseHeaders']);
  chrome.downloads.onCreated.addListener(onDownload);

  let blobUrls = [];
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
    await chrome.debugger.sendCommand({ tabId }, 'Page.enable');
    await chrome.debugger.sendCommand({ tabId }, 'Page.addScriptToEvaluateOnNewDocument', { source: `(${interceptPrint})()` });
    await run(tabId, interceptPrint);
    await run(tabId, armCapture, pdfOnly);
    await press();

    const started = Date.now();
    let asked = false;
    let followed = false;
    while (!bytes) {
      await sleep(250);
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) throw new Error('Разделът беше затворен, преди да пристигне PDF.');
      const page = await run(tabId, readCapture).catch(() => null); // fails once the tab shows the PDF itself
      if (page?.blobUrls) {
        blobUrls = page.blobUrls;
        if (page.pdf) bytes ??= bytesFrom(page.pdf);
        problem ??= page.problem;
      }
      if (bytes) break;

      const elapsed = Date.now() - started;
      if (problem && elapsed > 5000) throw new Error(problem);

      // A real PDF is preferred, so a web page is only used once the site has gone quiet.
      const idle = !pending.size || (page?.print && elapsed > 6000); // do not wait for unrelated requests for ever
      const quiet = tab.status === 'complete' && idle && !pdfUrls.size && Date.now() - lastActivity > 1500 && elapsed > 1500;
      if (quiet && page?.popup && !page.print && !page.openedUrl) {
        const { title, buttons } = page.popup;
        throw new Error(`Сайтът отвори прозорец${title ? ` „${title}“` : ''}, който не беше пипан. Бутоните му: ${buttons.join(', ') || 'няма'}.`);
      }
      if (quiet && pdfOnly && elapsed > 8000) {
        // The address without Magento's secret key, to tell what the button led to.
        const opened = page?.openedUrl ?? (openedPage ? tab.url : null);
        const path = opened && new URL(opened).pathname.replace(/\/key\/.*/, '');
        throw new Error(path
          ? `Shipping Label не даде PDF. Отвори ${path}${failedStatus ? `, грешка ${failedStatus}` : ''}. Проверете дали поръчката има товарителница на Speedy.`
          : `Shipping Label не даде документ${failedStatus ? ` (грешка ${failedStatus})` : ''}. Опитайте отново.`);
      }
      if (quiet && page && !pdfOnly) {
        const { print, openedUrl } = page;
        if (print?.html) {
          await run(tabId, showDocument, print.html);
          bytes = await pageToPdf(tabId, orderId, false);
        } else if (print?.url && print.url.split('#')[0] === tab.url.split('#')[0]) {
          bytes = await pageToPdf(tabId, orderId, false);
        } else if (openedPage) {
          bytes = await pageToPdf(tabId, orderId, true);
        } else if ((print?.url || openedUrl) && !followed) {
          // The print page was opened in a separate window or frame: show it in this tab instead.
          followed = true;
          lastActivity = Date.now();
          await chrome.tabs.update(tabId, { url: print?.url ?? openedUrl });
        }
      }
      if (!bytes && !asked && elapsed > 20000) {
        // The site may be showing a dialog, for example to choose a paper size.
        asked = true;
        await chrome.tabs.update(tabId, { active: true });
        onWaiting();
      }
      if (!bytes && elapsed > 90000) throw new Error('След натискане на Print не пристигна документ.');
    }
    return bytes;
  } finally {
    chrome.webRequest.onBeforeRequest.removeListener(onRequest);
    chrome.webRequest.onCompleted.removeListener(onRequestEnd);
    chrome.webRequest.onErrorOccurred.removeListener(onRequestEnd);
    await chrome.debugger.detach({ tabId }).catch(() => {}); // the next document attaches again
    for (const id of tabs) if (id !== tabId) chrome.tabs.remove(id).catch(() => {});
    // The site's own download of the same PDF would be a loose duplicate in
    // Downloads. It can start slightly after the capture, hence the delay.
    setTimeout(() => {
      chrome.tabs.onCreated.removeListener(onTab);
      chrome.webRequest.onHeadersReceived.removeListener(onHeaders);
      chrome.downloads.onCreated.removeListener(onDownload);
      if (!bytes) return;
      for (const item of ownDownloads) {
        if ([item.url, item.finalUrl].some((url) => pdfUrls.has(url) || blobUrls.includes(url))) discard(item.id);
      }
    }, 1500);
  }
}

async function discard(downloadId) {
  await chrome.downloads.cancel(downloadId).catch(() => {});
  await chrome.downloads.removeFile(downloadId).catch(() => {});
  await chrome.downloads.erase({ id: downloadId }).catch(() => {});
}

/** Combines the two stored documents of an order in a hidden page, which stores the result. */
export async function combineInHiddenPage(orderId) {
  const close = () => chrome.offscreen.closeDocument().catch(() => {});
  await close();
  await chrome.offscreen.createDocument({
    url: 'offscreen.html', reasons: ['DOM_PARSER'], justification: 'Drawing PDFs to place them on one sheet',
  });
  try {
    const { error } = await chrome.runtime.sendMessage({ combine: orderId });
    if (error) throw new Error(error);
  } finally {
    await close();
  }
}

/** Saves the merged file to its order folder in Downloads, replacing an older copy. Not available in the service worker. */
export async function saveToOrderFolder(orderId, bytes, folder = ROOT_FOLDER) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  try {
    const id = await chrome.downloads.download({
      url,
      filename: `${folder}/${orderId}/${FILE_NAME}`,
      conflictAction: 'overwrite',
      saveAs: false,
    });
    for (;;) {
      const [item] = await chrome.downloads.search({ id });
      if (!item || item.state === 'interrupted') throw new Error(`${FILE_NAME} не можа да се запази в Изтегляния (${item?.error ?? 'премахнат'}).`);
      if (item.state === 'complete') return;
      await sleep(100);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The Downloads path of the n-th approved video of a product on a day: Indigo Videos/<SKU>/<SKU>-<date>-<n>.<extension> */
export function videoPath(sku, date, number, extension = 'mp4', folder = VIDEO_FOLDER) {
  const safe = String(sku).replace(/[\\/:*?"<>|\s]+/g, '_'); // characters Windows does not allow in names
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return `${folder}/${safe}/${safe}-${day}-${number}.${extension}`;
}

/** Saves an approved video to Downloads and waits until it is really written. Not available in the service worker. */
export async function saveVideo(path, blob) {
  const url = URL.createObjectURL(blob);
  try {
    const id = await chrome.downloads.download({ url, filename: path, conflictAction: 'uniquify', saveAs: false });
    for (;;) {
      const [item] = await chrome.downloads.search({ id });
      if (!item || item.state === 'interrupted') throw new Error(`Видеото не можа да се запази в Изтегляния (${item?.error ?? 'премахнато'}).`);
      if (item.state === 'complete') return item.filename;
      await sleep(100);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * The file:// address of a file on this computer, from the path Chrome gives for a download.
 * Works for Windows paths (C:\Users\…\video.mp4) and Mac/Linux paths (/Users/…/video.mp4),
 * with spaces, Cyrillic, # and ? in names.
 */
export function fileUrl(path) {
  const parts = String(path).replace(/\\/g, '/').split('/');
  const drive = /^[A-Za-z]:$/.test(parts[0]) ? parts.shift() : null;
  const encoded = parts.map((part) => encodeURIComponent(part)).join('/');
  return drive ? `file:///${drive}/${encoded}` : `file://${encoded}`;
}

/** Reads a file on this computer. Needs "Allow access to file URLs" for the extension. Not available in the service worker. */
export function readLocalFile(path) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest(); // fetch() does not support file:// addresses
    request.open('GET', fileUrl(path));
    request.responseType = 'blob';
    request.onload = () => (request.response?.size ? resolve(request.response) : reject(new Error('Файлът е празен или не може да се прочете.')));
    request.onerror = () => reject(new Error('Файлът не може да се прочете. Може да е преместен или изтрит.'));
    request.send();
  });
}
