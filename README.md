<p align="center">
  <img src="icons/logo.png" alt="Indigo Fashion" width="160">
</p>

# Indigo's Dashboard

A Chrome extension for the Indigo shop. It does two things:

- **Download merged** on an order in the Indigo admin puts the order's receipt and its Speedy label on one sheet.
- **Make video** on a product photo in the shop makes a short video from that photo with Google, to review and save.

| | Button on the order page | Place on the sheet |
|---|---|---|
| Document 1 | **Print** | right |
| Document 2 | **Shipping Label** | left |

The sheet is A4 landscape. The empty paper around each document is cut off, and both are shown as
large as fits, without margins and with 3 mm between them. Height left over stays at the bottom. If a
document has several pages, page 1 sits beside page 1, page 2 beside page 2, and so on.

## Install

1. Open `chrome://extensions` and switch on **Developer mode**.
2. Press **Load unpacked** and choose this folder.

## Use

Sign in to the Indigo admin and open an order. **Download merged** is after Shipping Label, only
while the order status is **Изпълнява се**. It fetches both documents at that moment and shows the
merged sheet in a new tab, with **Print** and **Download**. Print with Scale set to
**Fit to printable area**: the sheet has no margins, so at Actual size the printer would cut off its edges.

Nothing is saved until Download is pressed. The file then goes to the browser's Downloads folder:

```
Indigo Downloads/
  1000012345/
    combined.pdf
```

- If either button is missing or gives no document, nothing is merged and the reason is shown.
- Only Print and Shipping Label are ever pressed. A button that would create a label is not pressed.
- If the order was edited since its documents were last fetched, it says what changed, because the
  label may have been made before the edit.
- Chrome shows a bar saying that the extension "started debugging this browser" while it works,
  because saving the print page as a PDF needs that permission. Do not press Cancel on it.
- The extension keeps its own copies for 30 days after an order was last fetched. They are deleted
  the next time the button is used after that. Files in Downloads are never deleted. Download merged
  sends nothing anywhere other than the Indigo admin.

## Product videos

The extension's pages are in Bulgarian. Settings: `chrome://extensions` > Indigo's Dashboard > Details >
**Extension options**, or click the extension's icon. The settings page has a tab per feature and a tab
about the extension (За разширението).

### Make a video (Google AI Studio, no key)

1. Open a product in the shop (not the admin) and choose the photo. **Направи видео** is in the
   top-right corner of the big photo.
2. The video tab opens beside it with the original photo. **Основен промпт** is on: the master prompt
   from Settings is used, greyed out. Switch it off to write a prompt only for this video.
3. **Отвори в AI Studio** opens Google AI Studio with the prompt filled in and the photo attached
   (`ai-studio.js`). Make the video there, download it.
4. The product now waits for its video. Drop the downloaded file into the video box, or press
   **Избери видео файл**. Closing the tab is fine: the product keeps waiting.
5. Compare the video with the photo (the checklist is a reminder) and press **Одобри** or **Откажи**.

An approved video is saved in Downloads (the folder is set in Settings):

```
Indigo Videos/
  22NSN-4962-21/
    22NSN-4962-21-2027-01-01-1.mp4
```

Putting the video on the shop is a placeholder for now (`src/publish.js`): Magento only shows YouTube or
Vimeo videos, and this is where that step goes once the shop's video player is connected.

### Automatic, with a Google API key (optional)

In Settings > Видео от снимка, choose **Автоматично с API ключ на Google**. Then the extension sends the
photo to Google itself when **Направи видео** is pressed; photos are sent to Google only then.

- Use a key made only for this, in its own Google project with billing and a spending cap. It is kept in
  this browser only; only the extension's own pages can read it, never the scripts inside indigo.bg.
- **Провери ключа** (free, makes no video) asks Google which video models the key may use; only those can
  be chosen. A new key is also tested on save. Omni is not on Google's free tier.
- The cost is shown before each video (prices in `src/config.js`), and a video that would go over the
  monthly limit is not sent. A video that may have been charged is never asked for again automatically;
  **Провери отново** asks Google about the same job, which costs nothing.

## Code

There is no build step. After a change, press reload on `chrome://extensions`.

- `order-page.js`, `order-page.css`: the button
- `background.js`, `src/orders.js`: the work behind the button
- `src/sources.js`: the steps on the order page
- `src/page-scripts.js`: everything that depends on the markup of the order page
- `src/browser.js`: tabs, capturing the PDF behind a button, saving to Downloads
- `src/combine.js`, `offscreen.html`, `offscreen.js`: the side-by-side layout, made in a hidden page
- `viewer.html`, `viewer.css`, `viewer.js`: the tab that shows the merged sheet
- `src/store.js`: storage (database version 2 adds videos and keeps the orders of version 1)
- `src/config.js`: folder names, order status, button names, and the video models with their prices, shapes and lengths
- `product-page.js`, `product-page.css`, `src/product.js`: the Make video button, and reading the product
  from the shop's page (all markup of the product page is in `src/product.js`)
- `video.html`, `video.css`, `video.js`: the tab that makes, shows and saves a video
- `ai-studio.js`, `ai-studio.css`: fills in the prompt and the photo on Google AI Studio
- `settings.html`, `settings.js`: the options page (tabs: merge, video, about)
- `src/video-settings.js`, `src/merge-settings.js`: the stored settings of each feature
- `src/publish.js`: placeholder for putting an approved video on the shop
- `src/gemini.js`: everything that talks to Google
- `lib/`: [pdf-lib](https://pdf-lib.js.org) 1.17.1 and [PDF.js](https://mozilla.github.io/pdf.js/) 4
