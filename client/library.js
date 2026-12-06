import { openEpub, renderChapter } from './epub.js';

// Books live on this Mac: in the app they go to Application Support through
// the native bridge, in a browser they go to IndexedDB.
function nativeStore(bridge) {
  const call = (message) => bridge.postMessage(message);
  return {
    async index() { const text = await call({ op: 'index' }); return text ? JSON.parse(text) : null; },
    saveIndex: (index) => call({ op: 'saveIndex', json: JSON.stringify(index) }),
    async add(id, blob) {
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
      await call({ op: 'add', id, data });
    },
    async read(id) {
      const data = await call({ op: 'read', id });
      if (!data) throw new Error('책 파일을 찾지 못했습니다.');
      return (await fetch('data:application/epub+zip;base64,' + data)).arrayBuffer();
    },
    remove: (id) => call({ op: 'remove', id }),
  };
}

function browserStore() {
  const db = new Promise((resolve, reject) => {
    const req = indexedDB.open('agent-ship-library', 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('books'); req.result.createObjectStore('meta'); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const run = async (store, mode, fn) => {
    const tx = (await db).transaction(store, mode);
    const req = fn(tx.objectStore(store));
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  };
  return {
    index: () => run('meta', 'readonly', (s) => s.get('index')),
    saveIndex: (index) => run('meta', 'readwrite', (s) => s.put(index, 'index')),
    async add(id, blob) { const data = await blob.arrayBuffer(); await run('books', 'readwrite', (s) => s.put(data, id)); },
    async read(id) {
      const data = await run('books', 'readonly', (s) => s.get(id));
      if (!data) throw new Error('책 파일을 찾지 못했습니다.');
      return data;
    },
    remove: (id) => run('books', 'readwrite', (s) => s.delete(id)),
  };
}

const $ = (sel, root = document) => root.querySelector(sel);

export function setupLibrary(dialog, sound) {
  const bridge = window.webkit?.messageHandlers?.shipLibrary;
  const store = bridge ? nativeStore(bridge) : browserStore();
  const shelf = $('#shelf', dialog);
  const page = $('#book-page', dialog);
  const toc = $('#book-toc', dialog);
  const note = $('#library-note', dialog);
  const prev = $('#prev-chapter', dialog);
  const next = $('#next-chapter', dialog);
  const pos = $('#chapter-pos', dialog);
  let index = { books: [], fontSize: 18 };
  let loaded = false;
  let book = null, entry = null, chapter = 0;
  let urls = [];
  let saveTimer;
  let turn = 0;

  const say = (text) => { note.textContent = text; };
  const save = () => store.saveIndex(index).catch(() => say('읽은 위치를 저장하지 못했습니다.'));
  const percent = (b) => b.chapters ? Math.round(100 * Math.min(1, (b.chapter + (b.scroll || 0)) / b.chapters)) : 0;

  function drawShelf() {
    shelf.replaceChildren(...index.books.map((b) => {
      const row = document.createElement('div');
      row.className = 'shelf-book';
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'shelf-open';
      open.setAttribute('aria-pressed', String(b.id === entry?.id));
      const title = document.createElement('b');
      title.textContent = b.title;
      const meta = document.createElement('small');
      meta.textContent = [b.author, `${percent(b)}% 읽음`].filter(Boolean).join(' · ');
      open.append(title, meta);
      open.onclick = () => openBook(b.id);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'shelf-remove';
      remove.textContent = '×';
      remove.title = remove.ariaLabel = `${b.title} 내리기`;
      remove.onclick = () => {
        if (!remove.classList.contains('armed')) {
          remove.classList.add('armed');
          remove.textContent = '내리기';
          setTimeout(() => { remove.classList.remove('armed'); remove.textContent = '×'; }, 3000);
          return;
        }
        removeBook(b.id);
      };
      row.append(open, remove);
      return row;
    }));
    if (!index.books.length) {
      const empty = document.createElement('p');
      empty.className = 'shelf-empty';
      empty.textContent = '서가가 비어 있습니다. EPUB 책을 실어 주세요.';
      shelf.append(empty);
    }
  }

  function blankPage(text) {
    urls.forEach(URL.revokeObjectURL);
    urls = [];
    book = entry = null;
    toc.replaceChildren();
    toc.disabled = prev.disabled = next.disabled = true;
    pos.textContent = '';
    const p = document.createElement('p');
    p.className = 'page-empty';
    p.textContent = text;
    page.replaceChildren(p);
  }

  async function showChapter(n, { scroll = 0, anchor } = {}) {
    if (!book) return;
    const mine = ++turn;
    chapter = Math.max(0, Math.min(book.spine.length - 1, n));
    const old = urls;
    urls = [];
    let nodes;
    try { nodes = await renderChapter(book, chapter, urls); }
    catch (e) { if (mine === turn) say(e.message); return; }
    if (mine !== turn) { urls.forEach(URL.revokeObjectURL); return; }
    old.forEach(URL.revokeObjectURL);
    page.replaceChildren(nodes);
    toc.value = String(chapter);
    prev.disabled = chapter === 0;
    next.disabled = chapter === book.spine.length - 1;
    pos.textContent = `${chapter + 1} / ${book.spine.length}`;
    const target = anchor && [...page.querySelectorAll('[data-anchor]')].find((e) => e.dataset.anchor === anchor);
    if (target) target.scrollIntoView();
    else page.scrollTop = scroll * Math.max(0, page.scrollHeight - page.clientHeight);
    remember();
  }

  function remember() {
    if (!entry) return;
    const room = page.scrollHeight - page.clientHeight;
    entry.chapter = chapter;
    entry.scroll = room > 0 ? Math.min(1, page.scrollTop / room) : 0;
    entry.read = Date.now();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { save(); drawShelf(); }, 500);
  }

  async function openBook(id) {
    const found = index.books.find((b) => b.id === id);
    if (!found) return;
    say(`${found.title} 펼치는 중…`);
    try { book = await openEpub(await store.read(id)); }
    catch (e) { blankPage('이 책을 펼칠 수 없습니다.'); say(e.message); return; }
    entry = found;
    entry.chapters = book.spine.length;
    sound.effect('page');
    toc.replaceChildren(...book.spine.map((_, i) => new Option(book.labelOf(i), String(i))));
    toc.disabled = false;
    drawShelf();
    say('');
    await showChapter(entry.chapter || 0, { scroll: entry.scroll || 0 });
    page.focus({ preventScroll: true });
  }

  async function addFiles(files) {
    let last;
    for (const file of files) {
      if (!/\.epub$/i.test(file.name) && file.type !== 'application/epub+zip') { say(`${file.name}: EPUB 파일만 실을 수 있습니다.`); continue; }
      say(`${file.name} 싣는 중…`);
      try {
        const parsed = await openEpub(await file.arrayBuffer());
        const id = (crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2)).toLowerCase();
        await store.add(id, file);
        index.books.unshift({ id, title: parsed.title, author: parsed.author, added: Date.now(), chapter: 0, scroll: 0, chapters: parsed.spine.length });
        await store.saveIndex(index);
        last = id;
        say(`《${parsed.title}》을 서가에 꽂았습니다.`);
      } catch (e) { say(`${file.name}: ${e.message}`); }
    }
    drawShelf();
    if (last) openBook(last);
  }

  async function removeBook(id) {
    try {
      await store.remove(id);
      index.books = index.books.filter((b) => b.id !== id);
      await store.saveIndex(index);
      if (entry?.id === id) blankPage('서가에서 책을 골라 주세요.');
      drawShelf();
      say('책을 서가에서 내렸습니다.');
    } catch (e) { say(e.message || '책을 내리지 못했습니다.'); }
  }

  function setFont(size) {
    index.fontSize = Math.max(14, Math.min(28, size));
    page.style.fontSize = index.fontSize + 'px';
    save();
  }

  $('#book-file', dialog).onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
  toc.onchange = () => showChapter(Number(toc.value));
  prev.onclick = () => { sound.effect('page'); showChapter(chapter - 1); };
  next.onclick = () => { sound.effect('page'); showChapter(chapter + 1); };
  $('#font-down', dialog).onclick = () => setFont(index.fontSize - 2);
  $('#font-up', dialog).onclick = () => setFont(index.fontSize + 2);
  page.addEventListener('scroll', () => { if (entry) remember(); }, { passive: true });
  page.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-href]');
    if (!link || !book) return;
    e.preventDefault();
    const [file, anchor] = link.dataset.href.split('#');
    const at = book.spine.indexOf(file);
    if (at === chapter && anchor) [...page.querySelectorAll('[data-anchor]')].find((n) => n.dataset.anchor === anchor)?.scrollIntoView();
    else if (at >= 0) showChapter(at, { anchor });
  });
  dialog.addEventListener('keydown', (e) => {
    if (!book || e.target.closest('select, input, button')) return;
    if (e.key === 'ArrowRight' && !next.disabled) { e.preventDefault(); next.click(); }
    if (e.key === 'ArrowLeft' && !prev.disabled) { e.preventDefault(); prev.click(); }
  });
  dialog.addEventListener('dragover', (e) => { e.preventDefault(); dialog.classList.add('dropping'); });
  dialog.addEventListener('dragleave', (e) => { if (e.target === dialog) dialog.classList.remove('dropping'); });
  dialog.addEventListener('drop', (e) => {
    e.preventDefault();
    dialog.classList.remove('dropping');
    addFiles([...(e.dataTransfer?.files || [])]);
  });
  dialog.addEventListener('close', () => { if (entry) { clearTimeout(saveTimer); remember(); clearTimeout(saveTimer); save(); } });

  return {
    async open() {
      sound.effect('page');
      dialog.showModal();
      if (loaded) return;
      loaded = true;
      try { index = { ...index, ...(await store.index()) }; }
      catch { say('서가를 불러오지 못했습니다.'); }
      page.style.fontSize = index.fontSize + 'px';
      drawShelf();
      if (index.books.length) {
        const recent = [...index.books].sort((a, b) => (b.read || b.added) - (a.read || a.added))[0];
        openBook(recent.id);
      } else blankPage('「책 싣기」로 EPUB 파일을 고르거나, 이 창에 끌어다 놓으세요.');
    },
  };
}
