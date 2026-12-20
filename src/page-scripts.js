// Functions in this file are injected into the order page with
// chrome.scripting.executeScript. Each one is serialised on its own, so it must
// not use anything declared outside its own body.
//
// Only the Print and Shipping Label buttons of an order are ever clicked. When a
// button cannot be identified with certainty nothing is clicked.

/**
 * Checks an opened order page and, for action "press", presses one header button.
 * `button` is the one to press, `required` lists all that must be there first.
 * Both are names of button lists in PAGE_TEXT.
 */
export function orderPage(action, orderId, button, required, text) {
  const clean = (node) => (node?.textContent || node?.value || node?.title || '').replace(/\s+/g, ' ').trim();
  if (document.querySelector('#login-form')) return { page: 'login' };
  if (!/\/sales\/order\/view\//.test(location.pathname)) return { page: 'elsewhere' };

  const titles = [document.title, ...[...document.querySelectorAll('h1')].map(clean)];
  if (!titles.some((t) => t.split(/\D+/).includes(orderId))) return { page: 'other-order' };

  // The status may have changed since the order was opened.
  const status = clean(document.querySelector('#order_status'));
  if (status && status.toLowerCase() !== text.orderStatus.toLowerCase()) return { page: 'other-status', status };

  const buttons = [...document.querySelectorAll(
    '.page-actions button, .page-actions a, .page-actions input[type="button"], header button, header a')]
    .filter((b) => !b.disabled && b.getClientRects().length > 0);
  // Only an exact name counts: "Print & ship" could do more than print.
  const named = (list) => buttons.filter((b) => text[list].includes(clean(b).toLowerCase()));
  const missing = required.filter((list) => named(list).length !== 1);
  if (missing.length) {
    return { page: 'order', found: false, missing: missing.map((list) => text[list][0]), seen: buttons.map(clean).filter(Boolean) };
  }
  const [target] = named(button);
  // What the button does, as far as the page shows it. Creating a waybill is never triggered.
  // Magento wraps the real handler in a separate global function, with the slashes of addresses escaped.
  const wrapped = String(target.onclick ?? '').match(/\beventListener\w+/)?.[0];
  const does = [target.getAttribute('onclick'), target.onclick, wrapped && window[wrapped], target.href, target.dataset.url, target.dataset.mageInit]
    .filter(Boolean).join(' ').replace(/\\u002F|\\\//gi, '/');
  if (/order_shipment\/(new|start|save)|create_?label|label\/(create|generate|save|new)|shipment\/(create|new|save)/i.test(does)) {
    return { page: 'order', found: true, creates: true };
  }
  // Magento loads this function separately, in a background tab even after the page itself. Until then a press does nothing.
  if (/\bsetLocation\(/.test(does) && typeof window.setLocation !== 'function') return { page: 'order', starting: true };
  if (action === 'press') target.click();
  return { page: 'order', found: true };
}

/**
 * The parts of an order that its documents depend on, as plain text per part.
 * Returns null when the page does not have the expected layout.
 */
export function orderDetails() {
  const parts = {
    products: '.edit-order-table',
    totals: '.order-subtotal-table tbody',
    'billing address': '.order-billing-address address',
    'shipping address': '.order-shipping-address address',
    payment: '.order-payment-method .order-payment-method-title',
    shipping: '.order-shipping-method .admin__page-section-item-content',
  };
  const details = {};
  for (const [name, selector] of Object.entries(parts)) {
    details[name] = [...document.querySelectorAll(selector)].map((node) => {
      const copy = node.cloneNode(true);
      // Invoicing or shipping an order changes these, but not what was ordered.
      copy.querySelectorAll('script, style, .col-status, .qty-table tr:not(:first-child)').forEach((n) => n.remove());
      return copy.textContent.replace(/\s+/g, ' ').trim();
    }).join(' | ');
  }
  return details.products ? details : null;
}

/**
 * Prepares a page so that the PDF produced by its Print button can be picked up,
 * whichever way the page delivers it. The result is left in window.__indigoCapture.
 * Called again for the next document from the same page, it starts with a clean state.
 * The tab is closed afterwards, so nothing is restored.
 * With `pdfOnly`, an address that the button would go to is read here, so that the page stays open.
 */
export function armCapture(pdfOnly) {
  if (window.__indigoRearm) {
    window.__indigoRearm(pdfOnly);
    return;
  }
  let state;
  let readHere;
  window.__indigoRearm = (only) => {
    readHere = only;
    // What the previous document still has open must not be taken for the next one.
    document.querySelectorAll('iframe[name^="indigo-capture-"]').forEach((frame) => frame.remove());
    state = { pdf: null, problem: null, blobUrls: [], openedUrl: null };
    window.__indigoCapture = state;
    window.__indigoPrint = null;
  };
  window.__indigoRearm(pdfOnly);

  // An answer belongs to the document that was being fetched when it was asked for.
  const take = async (blob, state) => {
    if (state.pdf || !blob.size) return false;
    const start = await blob.slice(0, 1024).text();
    if (!start.includes('%PDF-')) return false;
    const reader = new FileReader();
    reader.onload = () => { state.pdf ??= reader.result.slice(reader.result.indexOf(',') + 1); };
    reader.readAsDataURL(blob);
    return true;
  };

  // Questions are never answered on the person's behalf.
  window.confirm = (question) => {
    state.problem = `The site asked “${question}”. It was not confirmed.`;
    return false;
  };
  window.alert = (text) => { state.problem = `The site says: ${text}`; };

  const { fetch: pageFetch } = window;
  const mayBePdf = (type) => /pdf|octet-stream|force-download|x-download/i.test(type ?? '');
  window.fetch = async (...args) => {
    const asked = state;
    const response = await pageFetch(...args);
    if (mayBePdf(response.headers.get('content-type'))) response.clone().blob().then((blob) => take(blob, asked)).catch(() => {});
    return response;
  };

  const { send } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.send = function (...args) {
    const asked = state;
    this.addEventListener('load', () => {
      if (this.responseType === 'blob' || this.responseType === 'arraybuffer') {
        if (this.response) take(new Blob([this.response]), asked).catch(() => {});
      }
    });
    return send.apply(this, args);
  };

  const { createObjectURL } = URL;
  URL.createObjectURL = (object) => {
    const url = createObjectURL.call(URL, object);
    if (object instanceof Blob) {
      state.blobUrls.push(url);
      take(object, state).catch(() => {});
    }
    return url;
  };

  const { setLocation } = window;
  if (typeof setLocation === 'function') {
    window.setLocation = async (url) => {
      if (!readHere) {
        setLocation(url);
        return;
      }
      const asked = state;
      asked.openedUrl = new URL(url, location.href).href;
      try {
        const response = await pageFetch(url, { credentials: 'include' });
        if (!await take(await response.blob(), asked)) asked.problem = `The site answered without a PDF (HTTP ${response.status}).`;
      } catch (error) {
        asked.problem = `The request failed: ${error.message}`;
      }
    };
  }

  // Popups are blocked here because no person clicked, so new windows are
  // replaced by a hidden frame. Requests made by it belong to this same tab.
  const hiddenFrame = () => {
    const frame = document.createElement('iframe');
    frame.name = `indigo-capture-${Math.random().toString(36).slice(2)}`;
    frame.style.cssText = 'position:fixed;width:1px;height:1px;left:-10px;border:0';
    document.body.append(frame);
    return frame;
  };
  const takeInline = (url) => {
    if (!/^(blob|data):/.test(url)) return false;
    if (!state.blobUrls.includes(url)) {
      const asked = state;
      pageFetch(url).then((r) => r.blob()).then((blob) => take(blob, asked)).catch(() => {});
    }
    return true;
  };
  const openInFrame = (frame, url) => {
    state.openedUrl = new URL(url, location.href).href;
    frame.src = url;
  };
  window.open = (url) => {
    const frame = hiddenFrame();
    if (url && !takeInline(String(url))) openInFrame(frame, url);
    return frame.contentWindow;
  };

  const { click } = HTMLAnchorElement.prototype;
  HTMLAnchorElement.prototype.click = function () {
    if (takeInline(this.href)) return;
    if (this.target && this.target !== '_self') openInFrame(hiddenFrame(), this.href);
    else click.call(this);
  };
  document.addEventListener('click', (event) => {
    const link = event.target.closest?.('a[href]');
    if (!link) return;
    if (takeInline(link.href)) event.preventDefault();
    else if (link.target === '_blank') {
      event.preventDefault();
      openInFrame(hiddenFrame(), link.href);
    }
  }, true);

  // A PDF returned by a form post cannot be requested again by address, so the
  // form is sent from here, where the answer can be read.
  const sendForm = async (form, submitter) => {
    const asked = state;
    const method = (submitter?.getAttribute('formmethod') ?? form.getAttribute('method') ?? 'get').toUpperCase();
    const url = new URL(submitter?.getAttribute('formaction') ?? form.getAttribute('action') ?? '', location.href);
    const data = new FormData(form, submitter);
    const options = { method, credentials: 'include' };
    if (method === 'GET') url.search = new URLSearchParams(data);
    else options.body = form.enctype === 'multipart/form-data' ? data : new URLSearchParams(data);
    try {
      const response = await pageFetch(url, options);
      if (!await take(await response.blob(), asked)) {
        asked.problem = `The site answered the print request without a PDF (HTTP ${response.status}).`;
      }
    } catch (error) {
      asked.problem = `The print request failed: ${error.message}`;
    }
  };
  HTMLFormElement.prototype.submit = function () { sendForm(this, null); };
  window.addEventListener('submit', (event) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    sendForm(event.target, event.submitter);
  });
}

/**
 * Runs at the start of every document in the tab. Instead of opening the print
 * dialog, window.print() reports which page was to be printed.
 */
export function interceptPrint() {
  const intercept = (view) => {
    if (!view || view.__indigoIntercepted) return;
    view.__indigoIntercepted = true;
    const report = () => {
      const own = /^https?:/.test(view.location.href);
      view.top.__indigoPrint = { url: own ? view.location.href : null, html: own ? null : view.document.documentElement.outerHTML };
    };
    view.print = () => { try { report(); } catch { /* a frame of another site */ } };
    view.close = () => {};
    const { execCommand } = view.Document.prototype;
    view.Document.prototype.execCommand = function (name, ...rest) {
      return /^print$/i.test(name) ? (view.print(), true) : execCommand.call(this, name, ...rest);
    };
    // Empty frames that a page fills by itself never start a document of their
    // own, so they are prepared at the moment the page reaches into them.
    for (const type of [view.HTMLIFrameElement, view.HTMLFrameElement]) {
      for (const name of ['contentWindow', 'contentDocument']) {
        const { get } = Object.getOwnPropertyDescriptor(type.prototype, name);
        Object.defineProperty(type.prototype, name, {
          configurable: true,
          enumerable: true,
          get() {
            const result = get.call(this);
            try { intercept(name === 'contentWindow' ? result : result?.defaultView); } catch { /* another site */ }
            return result;
          },
        });
      }
    }
  };
  intercept(window);
}

export function readCapture() {
  const clean = (node) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const popup = [...document.querySelectorAll('.modal-popup._show, .modal-slide._show, dialog[open], [role="dialog"]')]
    .find((n) => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden');
  return {
    ...window.__indigoCapture,
    print: window.__indigoPrint ?? null,
    popup: popup ? {
      title: clean(popup.querySelector('.modal-title, h1, h2')),
      buttons: [...popup.querySelectorAll('button, a.action-default')].map(clean).filter(Boolean),
    } : null,
  };
}

/** Replaces the page by a print document that only existed inside a frame. */
export function showDocument(html) {
  document.open();
  document.write(html);
  document.close();
}

/** Waits for fonts and pictures, then tells what kind of page is about to be saved. */
export async function printPage(orderId) {
  await document.fonts.ready;
  await Promise.all([...document.images].filter((i) => !i.complete).map((i) =>
    new Promise((resolve) => { i.onload = resolve; i.onerror = resolve; setTimeout(resolve, 5000); })));
  return {
    login: [...document.querySelectorAll('input[type="password"]')].some((i) => i.getClientRects().length),
    mentionsOrder: document.documentElement.textContent.split(/\D+/).includes(orderId),
  };
}
