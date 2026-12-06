// A small EPUB reader: unzip with the browser's own inflate, then follow
// container.xml -> OPF -> spine. Book markup is rebuilt from an allowlist, so
// no script, style or remote load from a book reaches the page.

const utf8 = new TextDecoder();

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function readZip(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('EPUB 압축 파일이 아닙니다.');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new Error('너무 큰 EPUB(ZIP64)은 아직 읽을 수 없습니다.');
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('EPUB 목차가 손상됐습니다.');
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = utf8.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name, { method, size, local });
    at += 46 + nameLength + extra + comment;
  }
  return {
    names: () => [...entries.keys()],
    has: (name) => entries.has(name),
    async bytes(name) {
      const e = entries.get(name);
      if (!e) throw new Error(`책 안에 ${name} 파일이 없습니다.`);
      const start = e.local + 30 + view.getUint16(e.local + 26, true) + view.getUint16(e.local + 28, true);
      const raw = bytes.subarray(start, start + e.size);
      if (e.method === 0) return raw;
      if (e.method === 8) return inflate(raw);
      throw new Error(`지원하지 않는 압축 방식(${e.method})입니다.`);
    },
    async text(name) { return utf8.decode(await this.bytes(name)); },
  };
}

export function resolvePath(base, href) {
  const url = new URL(href, 'https://book.invalid/' + base);
  return decodeURIComponent(url.pathname.slice(1) + url.hash);
}

const xml = (text) => {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) return new DOMParser().parseFromString(text, 'text/html');
  return doc;
};
const byTag = (node, tag) => [...node.getElementsByTagName('*')].filter((e) => e.localName === tag);
const firstText = (node, tag) => byTag(node, tag)[0]?.textContent.trim() || '';

export async function openEpub(buffer) {
  const zip = await readZip(buffer);
  const container = xml(await zip.text('META-INF/container.xml'));
  const opfPath = byTag(container, 'rootfile')[0]?.getAttribute('full-path');
  if (!opfPath) throw new Error('EPUB 패키지 정보를 찾지 못했습니다.');
  const opf = xml(await zip.text(opfPath));
  const manifest = new Map();
  for (const item of byTag(opf, 'item')) {
    manifest.set(item.getAttribute('id'), {
      path: resolvePath(opfPath, item.getAttribute('href')),
      type: item.getAttribute('media-type') || '',
      props: item.getAttribute('properties') || '',
    });
  }
  const spineNode = byTag(opf, 'spine')[0];
  const spine = byTag(opf, 'itemref')
    .filter((ref) => ref.getAttribute('linear') !== 'no')
    .map((ref) => manifest.get(ref.getAttribute('idref'))?.path)
    .filter(Boolean);
  if (!spine.length) throw new Error('읽을 본문이 없는 EPUB입니다.');

  let toc = [];
  const nav = [...manifest.values()].find((m) => m.props.split(/\s+/).includes('nav'));
  const ncx = manifest.get(spineNode?.getAttribute('toc')) || [...manifest.values()].find((m) => m.type === 'application/x-dtbncx+xml');
  try {
    if (nav) {
      const doc = xml(await zip.text(nav.path));
      const tocNav = byTag(doc, 'nav').find((n) => /toc/.test(n.getAttribute('epub:type') || n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '')) || byTag(doc, 'nav')[0];
      toc = tocNav ? byTag(tocNav, 'a').map((a) => ({ label: a.textContent.trim(), href: resolvePath(nav.path, a.getAttribute('href') || '') })) : [];
    } else if (ncx) {
      const doc = xml(await zip.text(ncx.path));
      toc = byTag(doc, 'navPoint').map((p) => ({
        label: firstText(p, 'text'),
        href: resolvePath(ncx.path, byTag(p, 'content')[0]?.getAttribute('src') || ''),
      }));
    }
  } catch { toc = []; }
  toc = toc.filter((t) => t.label && spine.includes(t.href.split('#')[0]));

  const meta = byTag(opf, 'metadata')[0] || opf;
  return {
    title: firstText(meta, 'title') || '제목 없는 책',
    author: firstText(meta, 'creator'),
    spine,
    toc,
    labelOf(index) {
      let label = '';
      for (const t of toc) {
        const at = spine.indexOf(t.href.split('#')[0]);
        if (at <= index && at >= 0) label = t.label;
        if (at > index) break;
      }
      return label || `${index + 1}장`;
    },
    zip,
    manifest,
  };
}

const KEEP = new Set(('a abbr article aside b bdi bdo blockquote br caption cite code col colgroup dd del details dfn div dl dt em ' +
  'figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark nav ol p pre q rp rt ruby s samp section ' +
  'small span strong sub summary sup table tbody td tfoot th thead time tr u ul var image svg').split(' '));
const DROP = new Set('script style link meta iframe object embed form input button textarea select audio video source canvas noscript template title head'.split(' '));
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };

// Rebuild one spine document as safe page nodes. Images become blob URLs the
// caller must revoke; internal links carry data-href for the reader to follow.
export async function renderChapter(book, index, urls) {
  const path = book.spine[index];
  const source = new DOMParser().parseFromString(await book.zip.text(path),
    /\.x?html?$/i.test(path) && !/\.html?$/i.test(path) ? 'application/xhtml+xml' : 'text/html');
  const body = source.querySelector('parsererror')
    ? new DOMParser().parseFromString(await book.zip.text(path), 'text/html').body
    : (source.body || byTag(source, 'body')[0] || source.documentElement);
  const out = document.createDocumentFragment();
  const pending = [];

  const copy = (node, parent) => {
    if (node.nodeType === 3) { parent.append(node.data); return; }
    if (node.nodeType !== 1) return;
    const tag = node.localName.toLowerCase();
    if (DROP.has(tag)) return;
    if (!KEEP.has(tag)) { for (const child of node.childNodes) copy(child, parent); return; }
    if (tag === 'svg') {
      const img = byTag(node, 'image')[0];
      const href = img?.getAttribute('href') || img?.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
      if (href) copy(Object.assign(document.createElement('img'), { _src: href }), parent);
      return;
    }
    const el = document.createElement(tag === 'image' ? 'img' : tag);
    const id = node.getAttribute('id');
    if (id) el.dataset.anchor = id;
    if (tag === 'img' || tag === 'image') {
      const src = node._src || node.getAttribute('src') || node.getAttribute('href') || node.getAttributeNS?.('http://www.w3.org/1999/xlink', 'href');
      el.alt = node.getAttribute('alt') || '';
      if (src && !/^[a-z]+:/i.test(src)) {
        const target = resolvePath(path, src);
        if (book.zip.has(target)) {
          pending.push(book.zip.bytes(target).then((data) => {
            const url = URL.createObjectURL(new Blob([data], { type: MIME[target.split('.').pop().toLowerCase()] || '' }));
            urls.push(url);
            el.src = url;
          }, () => {}));
        }
      }
    } else if (tag === 'a') {
      const href = node.getAttribute('href');
      if (href && !/^[a-z]+:/i.test(href)) el.dataset.href = href.startsWith('#') ? path + href : resolvePath(path, href);
      else if (href) el.title = href;
    } else if (tag === 'td' || tag === 'th') {
      for (const name of ['colspan', 'rowspan']) if (node.hasAttribute(name)) el.setAttribute(name, node.getAttribute(name));
    } else if (tag === 'ol' && node.hasAttribute('start')) el.setAttribute('start', node.getAttribute('start'));
    parent.append(el);
    for (const child of node.childNodes) copy(child, el);
  };
  for (const child of body.childNodes) copy(child, out);
  await Promise.all(pending);
  return out;
}
