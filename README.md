<p align="center">
  <img src="icons/logo.png" alt="Indigo Fashion" width="160">
</p>

# Indigo's Dashboard

A Chrome extension that adds a **Download merged** button to an order in the Indigo admin. It puts
the order's receipt and its Speedy label on one sheet.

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
  the next time the button is used after that. Files in Downloads are never deleted. Nothing is sent
  anywhere other than the Indigo admin.

## Code

There is no build step. After a change, press reload on `chrome://extensions`.

- `order-page.js`, `order-page.css`: the button
- `background.js`, `src/orders.js`: the work behind the button
- `src/sources.js`: the steps on the order page
- `src/page-scripts.js`: everything that depends on the markup of the order page
- `src/browser.js`: tabs, capturing the PDF behind a button, saving to Downloads
- `src/combine.js`, `offscreen.html`, `offscreen.js`: the side-by-side layout, made in a hidden page
- `viewer.html`, `viewer.css`, `viewer.js`: the tab that shows the merged sheet
- `src/store.js`: storage
- `src/config.js`: folder name, order status and button names
- `lib/`: [pdf-lib](https://pdf-lib.js.org) 1.17.1 and [PDF.js](https://mozilla.github.io/pdf.js/) 4
