import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { readZip, resolvePath } from '../client/epub.js';

function zip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, text, method] of files) {
    const raw = Buffer.from(text), body = method === 8 ? deflateRawSync(raw) : raw, fileName = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(fileName.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(method, 10);
    central.writeUInt32LE(body.length, 20); central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(fileName.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, fileName, body);
    centrals.push(central, fileName);
    offset += 30 + fileName.length + body.length;
  }
  const dir = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

test('epub: reads stored and deflated zip entries', async () => {
  const chapter = '<p>항해 일지 첫 장</p>'.repeat(40);
  const book = await readZip(zip([['mimetype', 'application/epub+zip', 0], ['OEBPS/한글 1장.xhtml', chapter, 8]]));
  assert.deepEqual(book.names(), ['mimetype', 'OEBPS/한글 1장.xhtml']);
  assert.equal(await book.text('mimetype'), 'application/epub+zip');
  assert.equal(await book.text('OEBPS/한글 1장.xhtml'), chapter);
  await assert.rejects(book.text('missing.xhtml'));
});

test('epub: rejects files that are not zip archives', async () => {
  await assert.rejects(readZip(Buffer.from('not a book')), /EPUB/);
});

test('epub: resolves book paths relative to their document', () => {
  assert.equal(resolvePath('OEBPS/content.opf', 'Text/ch%201.xhtml'), 'OEBPS/Text/ch 1.xhtml');
  assert.equal(resolvePath('OEBPS/Text/ch1.xhtml', '../Images/cover.jpg'), 'OEBPS/Images/cover.jpg');
  assert.equal(resolvePath('OEBPS/Text/ch1.xhtml', '../../../etc/passwd'), 'etc/passwd');
  assert.equal(resolvePath('OEBPS/Text/ch1.xhtml', 'ch2.xhtml#island'), 'OEBPS/Text/ch2.xhtml#island');
});
