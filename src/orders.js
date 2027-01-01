// The work behind the Download merged button.
import { loadMergeSettings } from './merge-settings.js';
import { combineInHiddenPage, isPdf } from './browser.js';
import { fetchBothDocuments } from './sources.js';
import * as store from './store.js';

// The parts of an order as the admin calls them. The stored names stay in English, as in version 1.0.0.
const PART_NAMES = {
  products: 'продукти', totals: 'суми', 'billing address': 'адрес за фактура',
  'shipping address': 'адрес за доставка', payment: 'плащане', shipping: 'доставка',
};

/**
 * Fetches both documents as they are now, combines them and stores the result for
 * the viewer. Throws when either document is missing, and then changes nothing.
 * Returns what the person should check, or an empty string.
 */
export async function mergeCurrentOrder(id, url, report) {
  await store.forgetOldOrders((await loadMergeSettings()).keepDays);
  const before = (await store.getOrder(id))?.details;

  report('Взимане на двата документа…');
  const { details, print, label } = await fetchBothDocuments({ id, url }, () => report('Изчакване на раздела на Indigo…'));

  report('Обединяване…');
  await store.putFile(id, 'doc1', print);
  await store.putFile(id, 'doc2', label);
  await combineInHiddenPage(id);
  if (!isPdf(await store.getFile(id, 'combined'))) throw new Error('Обединеният файл не е валиден PDF. Опитайте отново.');

  const changed = before && details ? Object.keys(details).filter((part) => details[part] !== before[part]) : [];
  const notice = changed.length
    ? `Поръчката е променена, откакто документите ѝ бяха взети за последно (${changed.map((part) => PART_NAMES[part] ?? part).join(', ')}). Проверете дали товарителницата още отговаря.`
    : '';
  await store.putOrder({ id, details, notice, fetchedAt: Date.now() });
  return notice;
}
