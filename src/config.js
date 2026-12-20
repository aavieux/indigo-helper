// Folder inside the browser's Downloads folder. Each order gets a subfolder.
export const ROOT_FOLDER = 'Indigo Downloads';
export const FILE_NAME = 'combined.pdf';

// The extension's own copies of an order's documents are deleted after this many days.
export const KEEP_DAYS = 30;

// What to look for on the order page. Compared case-insensitively.
export const PAGE_TEXT = {
  orderStatus: 'Изпълнява се', // only orders with exactly this status; also in order-page.js
  printLabels: ['print', 'печат', 'принтирай', 'принтиране', 'отпечатай', 'отпечатване'],
  labelButtons: ['shipping label', 'товарителница'],
};
