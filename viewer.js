// Shows the merged file of one order. Nothing is saved until Download is pressed.
import { FILE_NAME, ROOT_FOLDER } from './src/config.js';
import { isPdf, saveToOrderFolder } from './src/browser.js';
import { getFile, getOrder } from './src/store.js';

const $ = (id) => document.getElementById(id);
const id = new URLSearchParams(location.search).get('order') ?? '';

function say(text, warning = false) {
  $('note').textContent = text;
  $('note').classList.toggle('warning', warning);
}

function print() {
  try {
    $('sheet').contentWindow.focus();
    $('sheet').contentWindow.print();
  } catch {
    say('Click the document and press Ctrl+P to print it.', true);
  }
}

document.title = `Order ${id}`;
$('title').textContent = `Order ${id}`;

// Read once, so that what is downloaded is always what is shown.
const bytes = await getFile(id, 'combined');
if (isPdf(bytes)) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  // The whole A4 landscape sheet (1123 x 794 pixels at 100%) with some room around it.
  // Chrome's own "view=Fit" has no effect here.
  const { clientWidth, clientHeight } = $('sheet');
  const zoom = Math.floor(Math.max(25, Math.min(150, 100 * Math.min((clientWidth - 40) / 1123, (clientHeight - 30) / 794))));
  $('sheet').src = `${url}#toolbar=0&navpanes=0&zoom=${zoom}`;
  const order = await getOrder(id);
  if (order?.notice) say(order.notice, true);

  $('print').disabled = false;
  $('print').addEventListener('click', print);
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
      event.preventDefault();
      print();
    }
  });

  $('download').disabled = false;
  $('download').addEventListener('click', async () => {
    $('download').disabled = true;
    try {
      await saveToOrderFolder(id, bytes);
      say(`Saved in Downloads: ${ROOT_FOLDER}/${id}/${FILE_NAME}`);
    } catch (error) {
      say(error.message, true);
    } finally {
      $('download').disabled = false;
    }
  });
} else {
  say('There is no merged file for this order any more. Press Download merged on the order page again.', true);
}
