// Webview side of Inkwell's PDF tab. Pages are drawn lazily near the viewport, and a
// rebuilt PDF replaces the old one only once the visible pages are drawn, so it never flickers.
const vscode = acquireVsCodeApi();
const pdfjs = await import(document.body.dataset.pdfjs);
const workerText = await (await fetch(document.body.dataset.worker)).text();
pdfjs.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([workerText], { type: 'text/javascript' }));

const root = document.scrollingElement;
let doc;
let scale = 1;
let container = document.getElementById('pages');
let observer;
let latest;
let busy = Promise.resolve();
// Page elements to their drawing state.
const slotOf = new WeakMap();
const GAP = 10;

function widthScale(page) {
  const width = Math.max(200, document.documentElement.clientWidth - 2 * GAP);
  return width / page.getViewport({ scale: 1 }).width;
}

async function draw(slot) {
  if (slot.canvas || slot.drawing) return;
  slot.drawing = true;
  const page = await slot.doc.getPage(slot.number);
  const ratio = window.devicePixelRatio || 1;
  const viewport = page.getViewport({ scale: slot.scale * ratio });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  slot.canvas = canvas;
  slot.drawing = false;
  slot.element.replaceChildren(canvas, ...[...slot.element.children].filter(child => child.classList.contains('mark')));
}

function release(slot) {
  if (!slot.canvas) return;
  slot.canvas.remove();
  slot.canvas = undefined;
}

async function layout(next) {
  const first = await next.getPage(1);
  const nextScale = widthScale(first);
  const element = document.createElement('div');
  element.id = 'pages';
  const slots = [];
  for (let number = 1; number <= next.numPages; number += 1) {
    const page = number === 1 ? first : await next.getPage(number);
    const viewport = page.getViewport({ scale: nextScale });
    const div = document.createElement('div');
    div.className = 'page';
    div.style.width = `${Math.floor(viewport.width)}px`;
    div.style.height = `${Math.floor(viewport.height)}px`;
    const slot = { doc: next, number, scale: nextScale, element: div };
    slotOf.set(div, slot);
    div.addEventListener('dblclick', event => {
      const box = div.getBoundingClientRect();
      vscode.postMessage({ type: 'sync', page: number, x: (event.clientX - box.left) / nextScale, y: (event.clientY - box.top) / nextScale });
    });
    element.append(div);
    slots.push(slot);
  }
  // Draw what will be on screen before swapping, at the same scroll position.
  const top = root.scrollTop;
  const bottom = top + root.clientHeight;
  let offset = GAP;
  const onScreen = [];
  for (const slot of slots) {
    const height = parseFloat(slot.element.style.height);
    if (offset + height >= top && offset <= bottom) onScreen.push(slot);
    offset += height + GAP;
  }
  await Promise.all(onScreen.map(draw));
  observer?.disconnect();
  container.replaceWith(element);
  container = element;
  root.scrollTop = top;
  const previous = doc;
  doc = next;
  scale = nextScale;
  observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const slot = slotOf.get(entry.target);
      if (entry.isIntersecting) void draw(slot);
      else release(slot);
    }
  }, { rootMargin: '150% 0px' });
  for (const slot of slots) observer.observe(slot.element);
  if (previous && previous !== next) void previous.destroy();
}

async function show(encoded) {
  latest = encoded;
  try {
    const data = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    const next = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
    if (latest !== encoded) { void next.destroy(); return; }
    await layout(next);
  } catch (error) {
    // A PDF caught mid-write fails to parse; the next change event brings the complete file.
    console.warn('Inkwell PDF did not render yet:', error?.message || error);
  }
}

function scrollTo({ page, y, height }) {
  const element = container.children[page - 1];
  if (!element) return;
  root.scrollTo({ top: element.offsetTop + y * scale - root.clientHeight / 3, behavior: 'smooth' });
  const mark = document.createElement('div');
  mark.className = 'mark';
  mark.style.top = `${y * scale}px`;
  mark.style.height = `${Math.max(height, 8) * scale}px`;
  element.append(mark);
  requestAnimationFrame(() => mark.classList.add('fade'));
  setTimeout(() => mark.remove(), 2600);
}

window.addEventListener('message', event => {
  const message = event.data;
  if (message?.type === 'pdf') busy = busy.then(() => show(message.data));
  else if (message?.type === 'scroll') busy = busy.then(() => scrollTo(message));
});

let width = document.documentElement.clientWidth;
window.addEventListener('resize', () => {
  if (Math.abs(document.documentElement.clientWidth - width) < 4 || !doc) return;
  width = document.documentElement.clientWidth;
  clearTimeout(window.resizeTimer);
  window.resizeTimer = setTimeout(() => { busy = busy.then(() => doc && layout(doc)); }, 150);
});

vscode.postMessage({ type: 'ready' });
