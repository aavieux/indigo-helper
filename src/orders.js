// The work behind the Download merged button.
import { KEEP_DAYS } from './config.js';
import { combineInHiddenPage, isPdf } from './browser.js';
import { fetchBothDocuments } from './sources.js';
import * as store from './store.js';

/**
 * Fetches both documents as they are now, combines them and stores the result for
 * the viewer. Throws when either document is missing, and then changes nothing.
 * Returns what the person should check, or an empty string.
 */
export async function mergeCurrentOrder(id, url, report) {
  await store.forgetOldOrders(KEEP_DAYS);
  const before = (await store.getOrder(id))?.details;

  report('Fetching both documents…');
  const { details, print, label } = await fetchBothDocuments({ id, url }, () => report('Waiting for the Indigo tab…'));

  report('Combining…');
  await store.putFile(id, 'doc1', print);
  await store.putFile(id, 'doc2', label);
  await combineInHiddenPage(id);
  if (!isPdf(await store.getFile(id, 'combined'))) throw new Error('The merged file is not a valid PDF. Try again.');

  const changed = before && details ? Object.keys(details).filter((part) => details[part] !== before[part]) : [];
  const notice = changed.length
    ? `This order was edited since its documents were last fetched (${changed.join(', ')}). Check that the shipping label still matches.`
    : '';
  await store.putOrder({ id, details, notice, fetchedAt: Date.now() });
  return notice;
}
