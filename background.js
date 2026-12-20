// The work of the "Download merged" button on an order page.
import { mergeCurrentOrder } from './src/orders.js';

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'merge') return;
  let open = true;
  port.onDisconnect.addListener(() => { open = false; });
  const send = (message) => { if (open) port.postMessage(message); };

  // Only one merge at a time, across all order pages.
  port.onMessage.addListener(({ id }) => navigator.locks.request('indigo-job', { ifAvailable: true }, async (lock) => {
    try {
      if (!lock) throw new Error('Another document is being prepared. Try again when it has finished.');
      if (!/^\d+$/.test(id)) throw new Error('The order number was not found on this page.');
      const notice = await mergeCurrentOrder(id, port.sender.url, (text) => send({ progress: text }));
      const { tab } = port.sender;
      await chrome.tabs.create({
        url: chrome.runtime.getURL(`viewer.html?order=${id}`), windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id,
      });
      send({ done: `Opened in a new tab. ${notice}`.trim() });
    } catch (error) {
      send({ error: error.message });
    }
  }));
});
