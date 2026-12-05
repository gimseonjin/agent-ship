import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function refreshChatTitles(store, home) {
  const agents = [...store.agents.values()].filter(a => a.source === 'codex');
  if (!agents.length) return;
  const ids = new Set(agents.map(a => a.sessionId));
  const indexed = new Map();
  try {
    const lines = readFileSync(join(home, 'session_index.jsonl'), 'utf8').split('\n');
    for (const line of lines) {
      if (!line) continue;
      try {
        const row = JSON.parse(line);
        if (ids.has(row.id) && row.thread_name?.trim()) indexed.set(row.id, row.thread_name.trim());
      } catch { /* The last record may still be appending. */ }
    }
  } catch { /* The index is optional in older Codex installations. */ }

  let db;
  try {
    const file = readdirSync(home).filter(name => /^state_\d+\.sqlite$/.test(name))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
    if (!file) return;
    db = new DatabaseSync(join(home, file), { readOnly: true });
    const query = db.prepare('SELECT name, title FROM threads WHERE id = ?');
    for (const id of ids) {
      const row = query.get(id);
      const title = row?.name?.trim() || indexed.get(id) || row?.title?.trim();
      if (title) indexed.set(id, title);
    }
  } catch { /* The JSONL index also works during a database migration. */ }
  finally {
    db?.close();
    for (const a of agents) {
      const chatTitle = indexed.get(a.sessionId);
      if (chatTitle && a.chatTitle !== chatTitle) store.ensure(a.id, { chatTitle });
    }
  }
}
