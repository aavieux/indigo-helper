// Where the two documents come from: the Print and Shipping Label buttons of an order.
import { PAGE_TEXT } from './config.js';
import { orderDetails, orderPage } from './page-scripts.js';
import { capturePdf, pollPage, run, withTab } from './browser.js';

const actOnOrder = (tabId, order, action, button) =>
  run(tabId, orderPage, action, order.id, button, ['printLabels', 'labelButtons'], PAGE_TEXT);

/** Waits for the opened order and makes sure that both buttons are there and `buttons` are safe to press. */
async function orderReady(tabId, order, buttons) {
  let seen = null;
  let openedAt = 0;
  const ready = await pollPage(tabId, () => actOnOrder(tabId, order, 'read', buttons[0]), (state) => {
    seen = state;
    if (state.page === 'login') throw new Error('You are not signed in to the Indigo admin. Sign in, then try again.');
    if (state.page === 'elsewhere') throw new Error('The order link has expired. Refresh this page and try again.');
    if (state.page === 'other-status') {
      throw new Error(`The order status is now “${state.status}”, not “${PAGE_TEXT.orderStatus}”. Nothing was fetched.`);
    }
    if (state.starting) return undefined; // the button does not work yet
    if (state.found) return state;
    openedAt ||= Date.now();
    return Date.now() - openedAt > 4000 ? state : undefined; // the header may still be filling
  }, 25000);
  if (seen?.page === 'other-order') throw new Error(`The opened page is not for order ${order.id}.`);
  if (!ready) throw new Error('The order page did not load.');
  if (!ready.found) {
    throw new Error(`Nothing was downloaded: no single button named “${ready.missing.join('” and “')}”. Buttons seen: ${ready.seen.join(', ')}.`);
  }
  for (const button of buttons) {
    const { creates } = await actOnOrder(tabId, order, 'read', button);
    if (creates) throw new Error('Not pressed: this button would create something instead of only downloading it.');
  }
}

const sameBytes = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);

/**
 * Both documents of { id, url }, taken one after the other from a single tab with the order.
 * Returns { details, print, label }: what the order contained (null if unknown) and the two PDFs.
 */
export function fetchBothDocuments(order, onWaiting) {
  const capture = (tabId, button, pdfOnly) =>
    capturePdf(tabId, order.id, () => actOnOrder(tabId, order, 'press', button), { onWaiting, pdfOnly });
  return withTab(order.url, async (tabId) => {
    await orderReady(tabId, order, ['labelButtons', 'printLabels']);
    const details = await run(tabId, orderDetails) ?? null;

    // The label goes first: Print may replace the page, the label normally does not.
    const label = await capture(tabId, 'labelButtons', true);
    const page = await actOnOrder(tabId, order, 'read', 'printLabels').catch(() => null);
    if (!page?.found) {
      await chrome.tabs.update(tabId, { url: order.url });
      await orderReady(tabId, order, ['printLabels']);
      const again = await run(tabId, orderDetails) ?? null;
      if (JSON.stringify(again) !== JSON.stringify(details)) {
        throw new Error('The order was edited while its documents were being fetched. Try again.');
      }
    }
    const print = await capture(tabId, 'printLabels', false);
    if (sameBytes(print, label)) throw new Error('Print and Shipping Label gave the same file, so nothing was merged. Try again.');
    return { details, print, label };
  });
}
