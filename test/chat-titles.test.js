import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../server/store.js';
import { refreshChatTitles } from '../server/chat-titles.js';
import { sailorTitle } from '../client/office.js';

test('same-project sailors use current chat names, including changes without new activity', t => {
  const home = mkdtempSync(join(tmpdir(), 'ship-titles-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const store = new Store();
  for (const id of ['one', 'two']) {
    store.ensure(id, { sessionId: id, source: 'codex', project: 'test', name: 'Codex', title: 'First prompt' });
  }
  writeFileSync(join(home, 'session_index.jsonl'), '{"id":"two","thread_name":"인덱스 제목"}\n{"id":');
  const db = new DatabaseSync(join(home, 'state_5.sqlite'));
  t.after(() => db.close());
  db.exec("CREATE TABLE threads(id TEXT, name TEXT, title TEXT); INSERT INTO threads VALUES ('one','첫 대화','initial'),('two',NULL,'initial')");
  refreshChatTitles(store, home);
  assert.deepEqual([...store.agents.values()].map(sailorTitle), ['첫 대화', '인덱스 제목']);
  db.exec("UPDATE threads SET name='바뀐 제목' WHERE id='one'");
  refreshChatTitles(store, home);
  assert.equal(sailorTitle(store.get('one')), '바뀐 제목');
});

test('sailor title: Claude sessions and subagents use their titles', () => {
  const claude = { kind: 'main', source: 'claude-code', name: 'Claude', sessionId: '63786e83-38df-4e74-a6e7-f7615b08977b' };
  assert.equal(sailorTitle({ ...claude, title: 'EPUB 책 읽기 기능' }), 'EPUB 책 읽기 기능');
  assert.equal(sailorTitle(claude), 'Claude · 5b08977b');
  const sub = { kind: 'subagent', source: 'claude-code', name: 'Explore', sessionId: 'x' };
  assert.equal(sailorTitle({ ...sub, title: '서고 코드 찾기' }), '서고 코드 찾기');
  assert.equal(sailorTitle(sub), 'Explore');
  assert.equal(sailorTitle({ name: '캡틴 · 나', activity: 'captain' }), '캡틴 · 나');
});
