<p align="center">
  <img src="icons/logo.png" alt="Indigo Fashion" width="160">
</p>

# Indigo's Dashboard

A Chrome extension for the Indigo Fashion shop, version 1.1.0. Its pages and buttons are in Bulgarian.
It does two things:

1. **Изтегли обединено** on an order in the Indigo admin puts the order's receipt and its Speedy label on
   one sheet, ready to print.
2. **Направи видео** on a product photo in the shop makes a short video from that photo with Google, to
   review and save.

The extension's buttons on the websites show its icon left of their text.

## Install

1. Open `chrome://extensions` and switch on **Developer mode**.
2. Press **Load unpacked** and choose this folder.
3. Optional, for attaching a downloaded video with one click: press **Details** on the extension and switch
   on **Allow access to file URLs**.

After an update of the files, press reload on the extension's card in `chrome://extensions`.

## Settings

Click the extension's icon in the toolbar, or open `chrome://extensions` > Indigo's Dashboard > Details >
**Extension options**. The page has three tabs:

- **Обединяване на поръчки**: the folder in Downloads for merged files (default `Indigo Downloads`), and
  how many days the extension keeps its own copies of an order's documents (default 30).
- **Видео от снимка**: how videos are made (Google AI Studio, or automatically with an API key), the
  master prompt, and the folder in Downloads for approved videos (default `Indigo Videos`). With an API
  key also: the key, the default model, shape, length and quality, and the monthly limit.
- **За разширението**: what the extension does.

## 1. Изтегли обединено (merged order)

| | Button on the order page | Place on the sheet |
|---|---|---|
| Document 1 | **Print** | right |
| Document 2 | **Shipping Label** | left |

The sheet is A4 landscape. The empty paper around each document is cut off, and both are shown as
large as fits, without margins and with 3 mm between them. Height left over stays at the bottom. If a
document has several pages, page 1 sits beside page 1, page 2 beside page 2, and so on.

Sign in to the Indigo admin and open an order. **Изтегли обединено** is after Shipping Label, only
while the order status is **Изпълнява се**. It fetches both documents at that moment and shows the
merged sheet in a new tab, with **Печат** and **Изтегли**. Print with Scale set to
**Fit to printable area**: the sheet has no margins, so at Actual size the printer would cut off its edges.

Nothing is saved until **Изтегли** is pressed. The file then goes to the browser's Downloads folder:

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
- The extension keeps its own copies of an order's documents (for the merged-sheet tab and the "order
  changed" warning) for the number of days set in Settings. They are deleted the next time the button
  is used after that. Files in Downloads are never deleted.
- This feature sends nothing anywhere other than the Indigo admin.

## 2. Направи видео (product video)

### With Google AI Studio (default, no key)

1. Open a product in the shop (not the admin) and choose the photo. **Направи видео** is in the
   top-right corner of the big photo.
2. The video tab opens beside it with the original photo (not the shop's resized copy).
   - **Основен промпт** on: the master prompt from Settings is used, greyed out.
   - Switched off: write a prompt only for this video. What was written comes back when switching again.
   - **Зареди запазен промпт…** loads a saved prompt. **Запази промпта** saves the own prompt under a name
     (the same name replaces it); **Изтрий** deletes the chosen one. Saved prompts are kept in this browser.
3. **Отвори в AI Studio** opens Google AI Studio with Gemini Omni chosen, the prompt filled in and the
   photo attached. AI Studio then shows what to press next, each mark disappearing once it is done:
   - the **Run settings** panel, ringed, with a note to check the shape, length and resolution;
   - **Run**, with the extension's icon and a pulsing ring;
   - when the video is ready, its **download** button, marked the same way;
   - once downloaded, a small message that the tab can be closed, with **Към Indigo's Dashboard**.
4. The product now waits for its video. Back in the video tab, **Последно изтеглено видео** offers the
   newest downloaded video: press **Прикачи** (needs *Allow access to file URLs*, see Install). It can
   also be dropped into the video box, or chosen with **Избери видео файл**. Closing the tab is fine: the
   product keeps waiting.
5. Compare the video with the photo (the list is a reminder) and press **Одобри** or **Откажи**.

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
photo to Google itself when **Направи видео** is pressed in the video tab; photos are sent to Google only then.

- Use a key made only for this, in its own Google project with billing and a spending cap. It is kept in
  this browser only; only the extension's own pages can read it, never the scripts inside indigo.bg.
- **Провери ключа** (free, makes no video) asks Google which video models the key may use; only those can
  be chosen. A new key is also tested on save. Gemini Omni is not on Google's free tier.
- The cost is shown before each video (prices in `src/config.js`, because Google can change them), and a
  video that would go over the monthly limit is not sent. A video that may have been charged is never
  asked for again automatically; **Провери отново** asks Google about the same job, which costs nothing.

## Code

There is no build step. After a change, press reload on `chrome://extensions`.

Merged order:

- `order-page.js`, `order-page.css`: the button
- `background.js`, `src/orders.js`: the work behind the button
- `src/sources.js`: the steps on the order page
- `src/page-scripts.js`: everything that depends on the markup of the order page
- `src/combine.js`, `offscreen.html`, `offscreen.js`: the side-by-side layout, made in a hidden page
- `viewer.html`, `viewer.css`, `viewer.js`: the tab that shows the merged sheet
- `src/merge-settings.js`: its settings

Product video:

- `product-page.js`, `product-page.css`, `src/product.js`: the button, and reading the product from the
  shop's page (all markup of the product page is in `src/product.js`)
- `video.html`, `video.css`, `video.js`: the tab that makes, shows and saves a video
- `ai-studio.js`, `ai-studio.css`: fills in AI Studio and marks what to press (all markup of AI Studio is here)
- `src/video-settings.js`: its settings and the saved prompts
- `src/gemini.js`: everything that talks to Google (API mode)
- `src/publish.js`: placeholder for putting an approved video on the shop

Shared:

- `background.js`: opening tabs, the toolbar icon, and handing the prompt and photo to AI Studio
- `settings.html`, `settings.js`: the options page (tabs: merge, video, about)
- `src/browser.js`: tabs, capturing the PDF behind a button, saving to Downloads, reading a downloaded file
- `src/store.js`: storage (database version 2 adds videos and keeps the orders of version 1)
- `src/config.js`: folder names, order status, button names, and the video models with their prices, shapes and lengths
- `icons/`: the extension's icons (`icon.svg` is the source); `logo.png` is the shop's logo
- `lib/`: [pdf-lib](https://pdf-lib.js.org) 1.17.1 and [PDF.js](https://mozilla.github.io/pdf.js/) 4
