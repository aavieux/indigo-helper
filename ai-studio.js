// Runs on Google AI Studio. Only in a tab that the video tab opened: it fills in the prompt and
// attaches the product photo, then shows the admin what to press: the settings and Run, the download
// button of the new video, and finally that they can go back to the video tab.
// Everything that depends on the markup of AI Studio is in this file.
{
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const visible = (el) => el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

  /** The banner that tells the admin what was done, or what to do. */
  const banner = (text, failed = false) => {
    let box = document.querySelector('.indigo-studio-banner');
    if (!box) {
      box = document.createElement('div');
      box.className = 'indigo-studio-banner';
      box.setAttribute('role', 'status');
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = '×';
      close.title = 'Затвори';
      close.addEventListener('click', () => box.remove());
      box.append(document.createElement('span'), close);
      document.documentElement.append(box);
    }
    box.firstChild.textContent = text;
    box.classList.toggle('failed', failed);
  };

  async function job(take) {
    try { return await chrome.runtime.sendMessage({ studioJob: take ? 'take' : 'peek' }); } catch { return null; }
  }

  // Found on AI Studio's page (January 2027). Each has a general fallback in case Google changes the page.
  const PROMPT_BOX = 'textarea[formcontrolname="promptText"], textarea[aria-label="Enter a prompt"]';
  const FILE_FIELD = 'input[type="file"][data-test-upload-file-input]';
  const RUN_BUTTON = 'button[mattooltipclass="run-button-tooltip"], button.ctrl-enter-submits.ms-button-primary';

  /** The box the prompt is typed into: AI Studio's prompt box, else the largest visible text box. */
  function promptBox() {
    const own = [...document.querySelectorAll(PROMPT_BOX)].find(visible);
    if (own) return own;
    const boxes = [...document.querySelectorAll('textarea, [contenteditable="true"], [role="textbox"]')].filter(visible);
    return boxes.sort((a, b) => (b.offsetWidth * b.offsetHeight) - (a.offsetWidth * a.offsetHeight))[0] ?? null;
  }

  /** Types the text the way a person would, so the page's own code notices it. */
  function fillPrompt(box, text) {
    box.focus();
    if (box instanceof HTMLTextAreaElement || box instanceof HTMLInputElement) {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'value').set;
      setter.call(box, text);
    } else {
      document.execCommand('selectAll', false);
      document.execCommand('insertText', false, text);
    }
    box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    box.dispatchEvent(new Event('change', { bubbles: true }));
  }

  const photoFile = ({ base64, mimeType, name }) =>
    new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type: mimeType });

  /** Attaches the photo: through the page's own file field if it has one, otherwise as a paste into the prompt box. */
  function attachPhoto(box, file) {
    const files = new DataTransfer();
    files.items.add(file);
    const input = document.querySelector(FILE_FIELD) ?? [...document.querySelectorAll('input[type="file"]')]
      .find((i) => !i.accept || /image|\*/.test(i.accept));
    if (input) {
      input.files = files.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return 'file field';
    }
    box.focus();
    box.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: files }));
    return 'paste';
  }

  // ---------- Guiding the admin: settings and Run, then download, then back ----------
  // Each step marks what to press next, and ends as soon as the admin does it.

  const SETTINGS_PANEL = 'ms-run-settings';
  const DOWNLOAD = /download|изтегл|file_download|save_alt/i;

  /**
   * Keeps `apply` applied while the page redraws itself, until `stop()` is called (or after 20 minutes).
   * `apply` returns nothing; it checks by itself whether its mark is still there.
   */
  function keep(apply) {
    let done = false;
    const observer = new MutationObserver(() => { if (!done) apply(); });
    observer.observe(document.body, { childList: true, subtree: true });
    apply();
    const stop = () => { done = true; observer.disconnect(); };
    setTimeout(stop, 20 * 60 * 1000);
    return stop;
  }

  /** Step 1: the settings panel (steady ring and a note) and the Run button (pulsing). Ends when Run is pressed. */
  function guideRun() {
    let pressed = false;
    const unmark = () => {
      document.querySelectorAll('.indigo-hint').forEach((el) => el.classList.remove('indigo-hint'));
      document.querySelectorAll('.indigo-settings-hint').forEach((el) => el.classList.remove('indigo-settings-hint'));
      document.querySelectorAll('.indigo-settings-note').forEach((el) => el.remove());
    };
    const onRun = () => {
      if (pressed) return;
      pressed = true;
      stop();
      unmark();
      guideDownload();
    };
    const stop = keep(() => {
      const panel = [...document.querySelectorAll(SETTINGS_PANEL)].find(visible);
      if (panel && !panel.classList.contains('indigo-settings-hint')) panel.classList.add('indigo-settings-hint');
      if (panel && !panel.querySelector('.indigo-settings-note')) {
        const note = document.createElement('div');
        note.className = 'indigo-settings-note';
        note.textContent = 'Проверете настройките: формат, продължителност и резолюция.';
        const header = panel.querySelector('.overlay-header');
        if (header) header.after(note);
        else panel.prepend(note);
      }
      const run = [...document.querySelectorAll(RUN_BUTTON)].find(visible);
      if (run && !run.classList.contains('indigo-hint')) {
        run.classList.add('indigo-hint');
        run.title = 'Натиснете Run, за да се направи видеото (Indigo\'s Dashboard)';
        run.addEventListener('click', onRun, { once: true });
      }
    });
    // Run can also be started from the keyboard.
    document.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && promptBox()?.contains(event.target)) onRun();
    }, true);
  }

  /** The download button that belongs to a video: the nearest button named download. */
  function downloadButtonNear(video) {
    const named = (b) => DOWNLOAD.test([b.getAttribute('aria-label'), b.getAttribute('mattooltip'), b.title,
      b.textContent, b.hasAttribute('download') ? 'download' : ''].join(' '));
    for (let node = video.parentElement, level = 0; node && level < 8; node = node.parentElement, level += 1) {
      const buttons = [...node.querySelectorAll('button, a[download], [role="button"]')].filter(named);
      if (buttons.length) return buttons.find(visible) ?? buttons[0];
    }
    return null;
  }

  /** Step 2: when the new video is there, marks its download button. Ends when the download has finished. */
  function guideDownload() {
    const before = new Set(document.querySelectorAll('video'));
    let marked = null;
    let told = false;
    const stop = keep(() => {
      const video = [...document.querySelectorAll('video')].find((v) => !before.has(v) && (v.currentSrc || v.src || v.querySelector('source')));
      if (!video) return;
      const button = downloadButtonNear(video);
      if (button && button !== marked) {
        marked?.classList.remove('indigo-hint');
        button.classList.add('indigo-hint');
        button.title = 'Изтеглете видеото (Indigo\'s Dashboard)';
        marked = button;
      }
      if (!button && !told) {
        told = true; // the page shows no download button we recognise: say it once, quietly
        setTimeout(() => { if (!marked) toast('Видеото е готово. Изтеглете го от AI Studio.'); }, 4000);
      }
    });
    chrome.runtime.onMessage.addListener((message) => {
      if (!message?.studioDownloaded) return;
      stop();
      document.querySelectorAll('.indigo-hint').forEach((el) => el.classList.remove('indigo-hint'));
      toast('Видеото е изтеглено. Върнете се в Indigo\'s Dashboard, за да го прикачите. Този раздел може да бъде затворен.', true);
    });
  }

  /** A small message in the corner, which slides in; optionally with a button back to the video tab. */
  function toast(text, back = false) {
    document.querySelector('.indigo-studio-toast')?.remove();
    const box = document.createElement('div');
    box.className = 'indigo-studio-toast';
    box.setAttribute('role', 'status');
    const words = document.createElement('p');
    words.textContent = text;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'indigo-toast-close';
    close.textContent = '×';
    close.title = 'Затвори';
    close.addEventListener('click', () => box.remove());
    box.append(words, close);
    if (back) {
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'indigo-toast-back';
      go.textContent = 'Към Indigo\'s Dashboard';
      go.addEventListener('click', async () => {
        const { found } = await chrome.runtime.sendMessage({ studioBack: true }).catch(() => ({})) ?? {};
        if (!found) words.textContent = 'Разделът на Indigo\'s Dashboard вече е затворен. Отворете отново „Направи видео“ на продукта.';
      });
      words.after(go);
    }
    document.documentElement.append(box);
    requestAnimationFrame(() => box.classList.add('shown'));
  }

  (async () => {
    // Only tabs opened by the video tab have a job waiting.
    let waiting = null;
    for (let i = 0; i < 10 && !waiting; i += 1) {
      waiting = await job(false);
      if (!waiting) await sleep(500);
    }
    if (!waiting) return;

    banner('Indigo\'s Dashboard: изчакване AI Studio да се зареди… Влезте в профила си, ако Google поиска.');
    let box = null;
    for (let i = 0; i < 240 && !box; i += 1) { // up to 2 minutes, for signing in
      box = promptBox();
      if (!box) await sleep(500);
    }
    if (!box) {
      banner('Indigo\'s Dashboard не намери полето за промпт. Поставете промпта и прикачете снимката ръчно.', true);
      return;
    }
    const filled = await job(true); // taken once, so a reload does not fill it in again
    if (!filled) return;
    await sleep(800); // let the page finish drawing
    fillPrompt(box, filled.prompt);
    const how = attachPhoto(box, photoFile(filled.photo));
    document.querySelector('.indigo-studio-banner')?.remove();
    guideRun();
    console.debug('Indigo\'s Dashboard: photo attached by', how);
  })();
}
