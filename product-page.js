// Adds a "Направи видео" button to the top-right corner of the big photo on a product
// page of the shop. It stops at once on every other page of indigo.bg.
// The button opens the video tab for the photo that is showing at the moment of the click.
{
  const product = globalThis.indigoProduct;

  if (product && document.body?.classList.contains('catalog-product-view')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'indigo-video-button';
    button.textContent = 'Направи видео';
    button.title = 'Направи видео от тази снимка с Google (Indigo\'s Dashboard)';

    const note = document.createElement('p');
    note.className = 'indigo-video-note';
    note.setAttribute('role', 'status');

    const say = (text) => {
      note.textContent = text;
      clearTimeout(say.timer);
      if (text) say.timer = setTimeout(() => { note.textContent = ''; }, 8000);
    };

    // Presses on the button are not swipes or clicks on the gallery.
    for (const type of ['pointerdown', 'mousedown', 'touchstart']) button.addEventListener(type, (event) => event.stopPropagation());
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation(); // the gallery would otherwise open full screen
      const found = product.read();
      const missing = [
        !found?.productId && 'номер на продукта',
        !found?.sku && 'SKU',
        !found?.photo.shown && 'снимка',
      ].filter(Boolean);
      if (missing.length) {
        say(`Не е намерено на тази страница: ${missing.join(', ')}.`);
        return;
      }
      try {
        chrome.runtime.sendMessage({ openVideo: found });
        say('');
      } catch {
        say('Разширението беше обновено. Презаредете страницата.');
      }
    });

    // The gallery is drawn by the page's own scripts, and may be redrawn; keep the button in it.
    // The shop puts labels such as "НОВО" on the top-right corner of the photo. The button goes below them.
    const avoidLabels = (frame) => {
      button.style.removeProperty('top');
      const area = frame.closest('#gallery')?.parentElement ?? frame;
      const mine = button.getBoundingClientRect();
      let lowest = 0;
      for (const node of area.querySelectorAll('*')) {
        if (node === button || node === note || node.contains(button) || node.closest('#gallery-thumbs') || node.tagName === 'IMG') continue;
        if (!/absolute|fixed/.test(getComputedStyle(node).position) || !node.textContent.trim()) continue;
        const box = node.getBoundingClientRect();
        const overlaps = box.width && box.height && box.left < mine.right && box.right > mine.left && box.top < mine.bottom && box.bottom > mine.top;
        if (overlaps && box.height < 120) lowest = Math.max(lowest, box.bottom - frame.getBoundingClientRect().top);
      }
      if (lowest) {
        button.style.setProperty('top', `${Math.round(lowest + 8)}px`, 'important');
        note.style.setProperty('top', `${Math.round(lowest + 48)}px`, 'important');
      }
    };

    const place = () => {
      const frame = product.photoFrame();
      if (!frame) return false;
      if (button.parentElement !== frame) frame.append(button, note);
      avoidLabels(frame);
      return true;
    };
    addEventListener('resize', () => { if (button.parentElement) avoidLabels(button.parentElement); });
    place();
    const lost = () => !button.isConnected || !button.getClientRects().length;
    new MutationObserver(() => { if (lost()) place(); })
      .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
    // In case the photo is not there yet.
    let tries = 0;
    const timer = setInterval(() => { if (place() || ++tries > 40) clearInterval(timer); }, 500);
  }
}
