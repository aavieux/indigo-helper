// Reads the product from a product page of the shop (indigo.bg, Hyvä theme).
// Loaded as a plain content script before product-page.js, so it cannot use import.
// Everything that depends on the markup of the product page is in this file.
globalThis.indigoProduct = (() => {
  const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
  const sameAddress = (a, b) => {
    try {
      const x = new URL(a, location.href);
      const y = new URL(b, location.href);
      return x.host === y.host && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, '');
    } catch { return false; }
  };
  const fileStem = (url) => String(url ?? '').split(/[?#]/)[0].split('/').pop().replace(/\.\w+$/, '');

  /** The original upload of a photo: Magento keeps resized copies under /cache/<code>/. */
  function originalPhoto(url) {
    return url
      .replace(/\/media\/catalog\/product\/cache\/[0-9a-f]{16,}\//i, '/media/catalog/product/')
      .replace(/\.webp(?=$|[?#])/i, '.jpg');
  }

  /** The photo now shown as the big one in the gallery (not a thumbnail). */
  function shownPhoto() {
    const gallery = document.querySelector('#gallery');
    if (!gallery) return null;
    let best = null;
    let bestArea = 0;
    for (const img of gallery.querySelectorAll('img')) {
      if (img.closest('#gallery-thumbs')) continue;
      const src = img.currentSrc || img.src;
      if (!/\/media\/catalog\/product\//.test(src)) continue;
      const box = img.getBoundingClientRect();
      const area = box.width * box.height;
      if (area > bestArea && getComputedStyle(img).visibility !== 'hidden') {
        best = { img, src };
        bestArea = area;
      }
    }
    return best;
  }

  function structuredData() {
    const items = [];
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const data = JSON.parse(script.textContent);
        items.push(...(Array.isArray(data) ? data : [data]), ...(data['@graph'] ?? []));
      } catch { /* not valid JSON */ }
    }
    return items;
  }

  /**
   * { productId, sku, name, pageUrl, photo: { shown, original } } or null on pages that are not a product.
   * Missing parts are empty strings; the caller says what is missing.
   */
  function read() {
    if (!document.body?.classList.contains('catalog-product-view')) return null;
    const form = document.querySelector('#product_addtocart_form');
    const productId = clean((form ?? document).querySelector('input[name="product"]')?.value);
    const pageUrl = document.querySelector('link[rel="canonical"]')?.href || location.href.split(/[?#]/)[0];
    const shown = shownPhoto()?.src ?? '';

    let sku = '';
    let name = '';
    const items = structuredData();
    const group = items.find((i) => i['@type'] === 'ProductGroup');
    const single = items.find((i) => i['@type'] === 'Product');
    if (group) {
      // One product page per colour; the group lists all colours. Take the one of this page.
      const variants = group.hasVariant ?? [];
      const variant = variants.find((v) => sameAddress(v.url, pageUrl))
        ?? variants.find((v) => shown && fileStem(shown).startsWith(fileStem(v.image).replace(/-\d+$/, '')))
        ?? (variants.length === 1 ? variants[0] : null);
      sku = clean(variant?.sku ?? group.sku ?? group.productGroupID);
      name = clean(variant?.name ?? group.name);
    } else if (single) {
      sku = clean(single.sku);
      name = clean(single.name);
    }
    name ||= clean(document.querySelector('h1')?.textContent);

    return { productId, sku, name, pageUrl, photo: { shown, original: shown ? originalPhoto(shown) : '' } };
  }

  /**
   * The element the button is placed in: the frame around the big photo. Each photo has a
   * frame of its own that is hidden when another photo is chosen, so this is the frame
   * that holds all of them.
   */
  function photoFrame() {
    const shown = shownPhoto();
    const gallery = document.querySelector('#gallery');
    if (!shown || !gallery) return null;
    const photos = [...gallery.querySelectorAll('img')].filter((img) => !img.closest('#gallery-thumbs'));
    for (let node = shown.img.parentElement; node && node !== gallery; node = node.parentElement) {
      if (getComputedStyle(node).position !== 'static' && photos.every((img) => node.contains(img))) return node;
    }
    return gallery;
  }

  return { read, originalPhoto, photoFrame };
})();
