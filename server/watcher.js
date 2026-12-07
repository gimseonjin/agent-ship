import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { ClaudeSession, claudeFileInfo, findLaunch } from './parsers/claude.js';
import { CodexSession, codexSessionId } from './parsers/codex.js';

const MAX_DEPTH = 6;
const isSubagentLog = (file) => Number(path.basename(path.dirname(file)) === 'subagents');

async function listJsonl(dir, depth = 0, out = []) {
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth < MAX_DEPTH) await listJsonl(p, depth + 1, out);
    else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

// Polls the configured log directories, tails every recently-modified JSONL
// file and feeds each new line to the matching session parser. Polling (rather
// than fs.watch) behaves the same on macOS, Linux, WSL and network drives.
export class Watcher {
  constructor(store, { sources, pollMs = 750, scanMs = 3000, activeWindowMs = 60 * 60_000, backfillBytes = 512 * 1024 }) {
    this.store = store;
    this.sources = sources;
    this.pollMs = pollMs;
    this.scanMs = scanMs;
    this.activeWindowMs = activeWindowMs;
    this.backfillBytes = backfillBytes;
    this.files = new Map();    // path -> { type, offset, partial }
    this.sessions = new Map(); // key -> session parser
    this.timers = [];
    this.busy = false;
  }

  async start() {
    await this.scan();
    await this.poll();
    this.timers.push(setInterval(() => this.scan(), this.scanMs));
    this.timers.push(setInterval(() => this.poll(), this.pollMs));
    this.timers.push(setInterval(() => this.store.tick(), 5000));
  }

  stop() {
    this.timers.forEach(clearInterval);
    this.timers = [];
  }

  async scan() {
    const now = Date.now();
    for (const src of this.sources) {
      // Main logs first, so a subagent's file meets the launch its parent backfilled.
      const files = (await listJsonl(src.path)).sort((a, b) => isSubagentLog(a) - isSubagentLog(b));
      for (const file of files) {
        if (this.files.has(file)) continue;
        let st;
        try { st = await fs.stat(file); } catch { continue; }
        if (now - st.mtimeMs > this.activeWindowMs) continue;
        const offset = Math.max(0, st.size - this.backfillBytes);
        this.files.set(file, { type: src.type, offset, skipFirst: offset > 0 });
      }
    }
  }

  async poll() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const [file, f] of this.files) await this.readNew(file, f);
    } finally {
      this.busy = false;
    }
  }

  async readNew(file, f) {
    let st;
    try { st = await fs.stat(file); } catch { this.files.delete(file); return; }
    if (st.size < f.offset) { f.offset = 0; f.tail = undefined; f.skipFirst = false; }
    if (st.size === f.offset) return;
    const fh = await fs.open(file, 'r');
    try {
      if (f.skipFirst && f.type === 'codex') {
        // Large rollouts are tailed, but the desktop origin and project live in the header.
        const header = Buffer.alloc(Math.min(st.size, 256 * 1024));
        const { bytesRead } = await fh.read(header, 0, header.length, 0);
        const end = header.subarray(0, bytesRead).indexOf(10);
        if (end >= 0) {
          let rec;
          try { rec = JSON.parse(header.toString('utf8', 0, end)); } catch {}
          if (rec?.payload?.subagent_history_start_ordinal > 1) {
            // Ordinals count lines from the start, including the child's own header.
            f.offset = 0;
            f.skipFirst = false;
          } else if (rec?.type === 'session_meta') this.dispatch(file, f.type, rec);
        }
      }
      while (f.offset < st.size) {
        const buf = Buffer.alloc(Math.min(st.size - f.offset, 512 * 1024));
        const { bytesRead } = await fh.read(buf, 0, buf.length, f.offset);
        if (!bytesRead) break;
        f.offset += bytesRead;
        const bytes = Buffer.concat([f.tail || Buffer.alloc(0), buf.subarray(0, bytesRead)]);
        const end = bytes.lastIndexOf(10);
        f.tail = Buffer.from(bytes.subarray(end + 1));
        if (end < 0) continue;
        const lines = bytes.toString('utf8', 0, end).split('\n');
        if (f.skipFirst) { lines.shift(); f.skipFirst = false; }
        for (const line of lines) {
          if (!line.trim()) continue;
          let rec;
          try { rec = JSON.parse(line); } catch { continue; }
          this.dispatch(file, f.type, rec);
        }
      }
      // Right away, before any snapshot goes out: a session whose backfilled
      // lines are already older than goneAfter never shows up after a restart.
      this.store.tick();
    } finally {
      await fh.close();
    }
  }

  async recall(mainFile, fileKey, session) {
    const agentId = fileKey.replace(/^agent-/, '');
    let launch = null;
    const stream = createReadStream(mainFile, { encoding: 'utf8' });
    try { launch = await findLaunch(createInterface({ input: stream, crlfDelay: Infinity }), agentId); }
    catch { return; } finally { stream.destroy(); }
    session.recall(fileKey, launch);
  }

  dispatch(file, type, rec) {
    if (type === 'claude-code') {
      const { sessionId, subFile } = claudeFileInfo(file);
      const key = `claude-code:${sessionId}`;
      let s = this.sessions.get(key);
      if (!s || !this.store.get(key)) this.sessions.set(key, (s = new ClaudeSession(this.store, sessionId, Date.parse(rec.timestamp) || Date.now())));
      s.handle(rec, subFile);
      for (const key of s.orphans) {
        s.orphans.delete(key);
        if (key.startsWith('agent-')) this.recall(path.join(path.dirname(path.dirname(path.dirname(file))), `${sessionId}.jsonl`), key, s);
      }
    } else if (type === 'codex') {
      const sessionId = codexSessionId(file);
      const key = `codex:${sessionId}`;
      let s = this.sessions.get(key);
      if (!s || !this.store.get(key)) {
        const previous = s;
        s = new CodexSession(this.store, sessionId, Date.parse(rec.timestamp) || Date.now());
        this.sessions.set(key, s);
        if (previous?.meta && rec.type !== 'session_meta') {
          s.handle(previous.meta);
          s.inherited = previous.inherited;
        }
      }
      s.handle(rec);
    }
  }
}
