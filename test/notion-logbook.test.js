import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSavedLogbook, refreshSavedLogbook } from '../server/notion-logbook.js';

test('a failed manual refresh preserves the last complete snapshot across restarts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ship-book-'));
  try {
    const file = join(dir, 'book.json');
    const first = { items: [{ title: '항해 일정', url: 'https://app.notion.com/p/example' }], updated: 1234 };
    assert.deepEqual(await readSavedLogbook(file), {});
    assert.deepEqual(await refreshSavedLogbook({}, async () => first, file), first);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    const limited = await refreshSavedLogbook(first, async () => { throw Object.assign(new Error(), { code: 'quota' }); }, file);
    assert.equal(limited.error, 'quota');
    assert.deepEqual(limited.items, first.items);
    assert.deepEqual(await readSavedLogbook(file), first);
    const empty = { items: [], updated: 4567 };
    await refreshSavedLogbook(limited, async () => empty, file);
    assert.deepEqual(await readSavedLogbook(file), empty);
  } finally { await rm(dir, { recursive:true, force:true }); }
});

test('my unfinished children resolve their parent even when assigned to someone else', async () => {
  const {journalItems} = await import('../server/notion-logbook.js');
  const rows = [
    {url:'parent',제목:'부모',담당자:'["user://other"]'},
    {url:'a',제목:'아이',상태:'보류',담당자:'["user://me"]','상위 항목':'["parent"]'},
    {url:'b',제목:'완료 항목',상태:'완료',담당자:'["user://me"]'},
  ];
  const items = journalItems(rows,'me');
  assert.equal(items.length,1);
  assert.deepEqual(items[0].parents,[{url:'parent',title:'부모'}]);
});

test('each Mac can choose, switch and disconnect its board without reusing another board’s tasks', async () => {
  const { configureLogbook, notionView } = await import('../server/notion-logbook.js');
  const dir = await mkdtemp(join(tmpdir(), 'ship-board-'));
  const file = join(dir, 'book.json');
  const first = 'a'.repeat(32), second = 'b'.repeat(32);
  try {
    const configured = await configureLogbook({}, 'https://www.notion.so/board?v='+first, file);
    assert.equal(configured.view, notionView(first));
    assert.deepEqual(await readSavedLogbook(file), configured);
    const cached = await refreshSavedLogbook(configured, async view => {
      assert.equal(view, configured.view);
      return { items:[{title:'내 작업',url:'example'}],updated:10 };
    }, file);
    assert.equal((await configureLogbook(cached, 'https://example.org/?v='+first, file)).error, 'invalid-view');
    assert.deepEqual(await readSavedLogbook(file), cached);
    const next = await configureLogbook(cached, second, file);
    assert.deepEqual(await readSavedLogbook(file), {view:notionView(second)});
    await configureLogbook(next, '', file);
    assert.equal((await readSavedLogbook(file)).view, undefined);
    assert.deepEqual((await readSavedLogbook(file)).items, []);
  } finally { await rm(dir, {recursive:true, force:true}); }
});
