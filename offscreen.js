// Hidden page for what the service worker cannot do: draw PDFs to find their printed area.
import { combineDocuments } from './src/combine.js';
import { getFile, putFile } from './src/store.js';

async function combine(orderId) {
  const doc1 = await getFile(orderId, 'doc1');
  const doc2 = await getFile(orderId, 'doc2');
  await putFile(orderId, 'combined', await combineDocuments(doc1, doc2));
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!message.combine) return false;
  combine(message.combine).then(() => reply({}), (error) => reply({ error: error.message }));
  return true;
});
