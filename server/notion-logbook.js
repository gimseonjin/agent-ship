import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir, tmpdir } from 'node:os';

export function notionView(input) {
  const value = String(input || '').trim();
  let id = value.replace(/^view:\/\//i, '');
  if (/^https:\/\//i.test(value)) {
    const url = new URL(value);
    if (!/(^|\.)notion\.(so|com|site)$/i.test(url.hostname)) throw new Error('Invalid Notion host');
    id = url.searchParams.get('v') || '';
  }
  if (!/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(id)) throw new Error('Invalid Notion view');
  const hex = id.replaceAll('-', '').toLowerCase();
  return 'view://' + [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

const priorityOrder = new Map(['긴급', '높음', '보통', '낮음'].map((name, index) => [name, index]));

export function journalItems(rows, userId) {
  const byUrl = new Map(rows.map(row => [row.url, row]));
  const mine = rows.filter(row => row.상태 !== '완료' &&
    JSON.parse(row.담당자 || '[]').includes('user://' + userId));
  const children = new Map();
  for (const row of rows) {
    for (const url of JSON.parse(row['상위 항목'] || '[]')) {
      if (!children.has(url)) children.set(url, []);
      children.get(url).push(row);
    }
  }
  function fields(row) {
    return { url: row.url, title: row.제목, status: row.상태, priority: row.우선순위, due: row['date:마감일:start'] };
  }
  function descendants(url, ancestors) {
    const path = new Set(ancestors).add(url);
    return (children.get(url) || []).filter(row => !path.has(row.url)).map(row => ({
      ...fields(row), children: descendants(row.url, path),
    })).sort(compareTasks);
  }
  function compareTasks(a, b) {
    return Number(b.status === '진행 중') - Number(a.status === '진행 중') ||
      (priorityOrder.get(a.priority) ?? 4) - (priorityOrder.get(b.priority) ?? 4) ||
      (a.due || '9999').localeCompare(b.due || '9999') || a.title.localeCompare(b.title, 'ko');
  }
  return mine.map(row => ({
    ...fields(row),
    parents: JSON.parse(row['상위 항목'] || '[]').map(url => ({ url, title: byUrl.get(url)?.제목 || '상위 이슈' })),
    ...(row.상태 === '보류' && children.has(row.url) && { children: descendants(row.url, []) }),
  })).sort(compareTasks);
}

const cacheFile = join(homedir(), 'Library', 'Application Support', 'Agent Ship', 'notion-logbook.json');

export async function readSavedLogbook(file = cacheFile) {
  try {
    const book = JSON.parse(await readFile(file, 'utf8'));
    const board = book.view ? { view: notionView(book.view) } : {};
    if (board.view && !book.updated) return board;
    if (Number.isFinite(book.updated) && Array.isArray(book.items) && book.items.every(
      item => item && typeof item.title === 'string' && typeof item.url === 'string')) {
      return { ...board, items: book.items, updated: book.updated };
    }
    return { error: 'cache-read' };
  } catch (error) { return error.code === 'ENOENT' ? {} : { error: 'cache-read' }; }
}

export async function refreshSavedLogbook(previous, load = loadLogbook, file = cacheFile) {
  let next;
  try { next = { ...(previous.view && { view: previous.view }), ...await load(previous.view) }; }
  catch (error) { return { ...previous, loading: false, error: ['quota','schema'].includes(error.code) ? error.code : 'network' }; }

  return writeLogbook(next, file);
}

export async function configureLogbook(previous, input, file = cacheFile) {
  let view;
  try { view = input.trim() ? notionView(input) : ''; }
  catch { return { ...previous, error:'invalid-view' }; }
  if (view && view === previous.view) return { ...previous, error:undefined };
  const saved = await writeLogbook(view ? { view } : { items:[], updated:0 }, file);
  return saved.error ? { ...previous, error:saved.error } : saved;
}

async function writeLogbook(next, file) {
  const temporary = file + '.' + randomUUID();
  try {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(temporary, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
    await rename(temporary, file);
    return next;
  } catch {
    return { ...next, error: 'cache-write' };
  } finally { await rm(temporary, { force: true }).catch(() => {}); }
}

export async function loadLogbook(input) {
  const view = notionView(input);
  const child = spawn('codex', ['app-server'], { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'ignore'] });
  const lines = createInterface({ input: child.stdout });
  const stop = () => child.kill();
  process.once('exit', stop);
  const timer = setTimeout(stop, 45000);
  let sequence = 0, pending;
  const fail = () => pending?.reject(new Error('Notion connection unavailable'));
  child.on('error', fail);
  child.on('exit', fail);
  child.stdin.on('error', fail);
  lines.on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (!pending || message.id !== pending.id) return;
    if (message.error) fail();
    else pending.resolve(message.result);
  });
  function call(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      pending = { id, resolve, reject };
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }
  try {
    await call('initialize', { clientInfo: { name: 'agent_ship', version: '1' }, capabilities: { experimentalApi: true } });
    const { thread } = await call('thread/start', { ephemeral: true, cwd: tmpdir(), sandbox: 'read-only', approvalPolicy: 'never' });
    async function notion(tool, args) {
      const response = await call('mcpServer/tool/call', { threadId: thread.id, server: 'codex_apps', tool, arguments: args });
      const raw = response.content?.[0]?.text || '';
      let data = response.structuredContent;
      if (!data) { try { data = JSON.parse(raw); } catch { /* MCP errors can be plain text. */ } }
      if (response.isError || !data || data.error) {
        const quota = /usage_limit_reached|rate_limited|Query Data Source allowance/i.test(raw + JSON.stringify(data?.error));
        throw Object.assign(new Error('Notion request failed'), { code: quota ? 'quota' : 'network' });
      }
      return data;
    }
    const { user } = await notion('notion.notion-get-self', {});
    const rows = [];
    let cursor;
    do {
      const page = await notion('notion.query-data-sources', { data: { mode: 'view',
        view_url: view, page_size: 100, ...(cursor && { start_cursor: cursor }) } });
      rows.push(...page.results);
      cursor = page.has_more ? page.next_cursor : null;
    } while (cursor);
    if (rows.length && !rows.some(row => '제목' in row)) {
      throw Object.assign(new Error('Board fields unavailable'), {code:'schema'});
    }
    return { items: journalItems(rows, user.id), updated: Date.now() };
  } finally {
    clearTimeout(timer);
    process.removeListener('exit', stop);
    lines.close();
    child.stdin.end();
    stop();
  }
}
