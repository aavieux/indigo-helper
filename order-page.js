// Adds "Download merged" after Shipping Label in the header of an order in the
// Indigo admin, or after Print when the order has no Shipping Label button.
// Only orders with the status below get the button.
{
  const ORDER_STATUS = 'изпълнява се'; // the same as orderStatus in src/config.js
  const PRINT_LABELS = ['print', 'печат'];
  const SHIPPING_LABELS = ['shipping label', 'товарителница'];

  const orderNumber = () => {
    for (const title of [...document.querySelectorAll('h1')].map((h) => h.textContent).concat(document.title)) {
      const match = title.match(/#\s*(\d{6,})(?![\d-])/);
      if (match) return match[1];
    }
    return '';
  };

  /** Returns false while the page does not show the status or the Print button yet. */
  const addButton = () => {
    const status = document.querySelector('#order_status')?.textContent.replace(/\s+/g, ' ').trim().toLowerCase();
    if (!status) return false;
    if (status !== ORDER_STATUS) return true; // nothing to add
    const named = (labels) => [...document.querySelectorAll('.page-actions button, .page-actions a')]
      .find((b) => labels.includes(b.textContent.trim().toLowerCase()));
    const print = named(PRINT_LABELS);
    if (!print) return false;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'action-default scalable indigo-merge'; // Magento's own button style
    button.textContent = 'Изтегли обединено';
    const note = document.createElement('p');
    note.className = 'indigo-merge-note';
    note.setAttribute('role', 'status');
    (named(SHIPPING_LABELS) ?? print).after(button);
    (print.closest('.page-main-actions') ?? print.closest('.page-actions')).after(note);

    const finish = (text, failed) => {
      button.disabled = false;
      button.textContent = 'Изтегли обединено';
      note.textContent = text;
      note.classList.toggle('failed', failed);
    };
    button.addEventListener('click', () => {
      button.disabled = true;
      button.textContent = 'Започване…';
      note.textContent = '';
      let port;
      try {
        port = chrome.runtime.connect({ name: 'merge' });
      } catch {
        finish('Разширението беше обновено. Презаредете страницата.', true);
        return;
      }
      let ended = false;
      port.onMessage.addListener(({ progress, done, error }) => {
        if (progress) {
          button.textContent = progress;
          return;
        }
        ended = true;
        finish(done ?? error, Boolean(error));
        port.disconnect();
      });
      port.onDisconnect.addListener(() => {
        if (!ended) finish('Разширението спря, преди файлът да е готов. Опитайте отново.', true);
      });
      port.postMessage({ id: orderNumber() });
    });
    return true;
  };

  if (!addButton()) {
    const observer = new MutationObserver(() => { if (addButton()) observer.disconnect(); });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => observer.disconnect(), 20000);
  }
}
