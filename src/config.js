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

// ---------- Product videos ----------

// Folder inside Downloads for approved videos. Each product (SKU) gets a subfolder.
export const VIDEO_FOLDER = 'Indigo Videos';

export const GOOGLE_API = 'https://generativelanguage.googleapis.com/v1beta';

// The video models the extension knows how to price. Which of them a key may use is asked from
// Google with Test key (Google does not say which qualities or lengths a key may use, only which models).
// A model the key offers but that is not listed here cannot be chosen, because its cost would be unknown.
// Prices: US dollars per second of video, from Google's price list (checked 1 January 2027).
// Google can change them, so check https://ai.google.dev/gemini-api/docs/pricing now and then.
export const VIDEO_MODELS = {
  'gemini-omni-1.2-flash': {
    label: 'Gemini Omni 1.2 Flash',
    pricePerSecond: { '360p': 0.023, '720p': 0.07, '1080p': 0.104, '4k': 0.209 },
    ratios: ['9:16', '16:9'],
    minSeconds: 3,
    maxSeconds: 15,
  },
};
export const DEFAULT_MODEL = 'gemini-omni-1.2-flash';

// Google's names for video models, to pick them out of the list of models a key may use.
export const VIDEO_MODEL_NAME = /omni/i;

// Used until the admin saves their own settings.
export const VIDEO_DEFAULTS = {
  mode: 'web', // 'web': by hand in Google AI Studio, no key needed; 'api': automatic with a Google API key
  prompt: 'A short, calm fashion video made from this product photo. The model moves naturally: a slight turn, '
    + 'a small step or a gentle movement of the arms, so the garment can be seen from the front and a little from '
    + 'the side. Keep the garment exactly as in the photo: the same colour, pattern, fabric, cut, length, buttons, '
    + 'logo and fit. Keep the face, hair and hands natural and unchanged. Soft studio light, plain background as in '
    + 'the photo, the camera still or moving in very slowly. No text, no music notes, no other people.',
  model: DEFAULT_MODEL,
  ratio: '9:16',
  seconds: 5,
  resolution: '360p',
  monthlyLimit: 20,
  folder: VIDEO_FOLDER,
};

// Website mode: the page of Google AI Studio that the extension opens and fills in.
// New prompt with the Gemini Omni video model chosen (the model is taken from the address when AI Studio allows it).
export const AI_STUDIO_URL = 'https://aistudio.google.com/prompts/new_chat?model=gemini-omni-1.2-flash';

// Video files that can be dropped into the video tab, with the extension they are saved with.
export const VIDEO_FILE_TYPES = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };
export const MAX_VIDEO_MB = 500;

// Videos made by the extension are kept this many days; after that only their details stay (for the monthly total).
export const KEEP_VIDEO_DAYS = 30;

// Stop waiting for Google after this long. The video is not asked for again, because it may already be paid for.
export const GENERATION_TIMEOUT_MINUTES = 10;
