import { classifyTool, questionText, short } from '../activity.js';

// Claude Code writes one JSONL file per session:
//   ~/.claude/projects/<project-dir>/<sessionId>.jsonl
// and, for subagents in newer versions, one file per subagent:
//   ~/.claude/projects/<project-dir>/<sessionId>/subagents/<agent>.jsonl
// Older versions inline subagent messages in the main file with isSidechain: true.
export function claudeFileInfo(path) {
  const parts = path.split(/[\\/]/);
  const file = parts[parts.length - 1].replace(/\.jsonl$/, '');
  const i = parts.lastIndexOf('subagents');
  if (i >= 1 && i === parts.length - 2) {
    return { sessionId: parts[i - 1], subFile: file };
  }
  return { sessionId: file, subFile: null };
}

const TALK_DWELL_MS = 4000;

// The watcher only backfills the end of a long main log, so a background
// subagent may have been launched before it. Read its launch, its type and
// whether it already reported back from the main log's lines.
export async function findLaunch(lines, agentId) {
  const types = new Map();
  let launch = null;
  for await (const line of lines) {
    if (line.includes('"subagent_type"') && line.includes('"tool_use"')) {
      try {
        for (const c of JSON.parse(line).message?.content || []) {
          if (c.type === 'tool_use' && c.input?.subagent_type) types.set(c.id, c.input.subagent_type);
        }
      } catch { /* A partly written line has nothing to learn from. */ }
    }
    if (!line.includes(agentId)) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    if (rec.toolUseResult?.agentId === agentId) {
      const result = (rec.message?.content || []).find((c) => c.type === 'tool_result');
      launch = { toolUseId: result?.tool_use_id, description: rec.toolUseResult.description, done: false };
    } else if (launch && line.includes('<task-notification>') && line.includes(`<task-id>${agentId}</task-id>`)) {
      launch.done = true;
    }
  }
  if (launch) launch.type = types.get(launch.toolUseId);
  return launch;
}

export class ClaudeSession {
  constructor(store, sessionId, ts = Date.now()) {
    this.store = store;
    this.sessionId = sessionId;
    this.id = `claude-code:${sessionId}`;
    this.toolNames = new Map();     // tool_use id -> tool name
    this.subByTool = new Map();     // Task tool_use id -> subagent id
    this.unlinked = [];             // spawned subagents with no log file yet
    this.subByFile = new Map();     // subagent file -> subagent id
    this.orphans = new Set();       // subagent files seen without their launch
    this.talkTimer = null;
    store.ensure(this.id, { source: 'claude-code', sessionId, name: 'Claude' }, ts);
  }

  handle(rec, subFile = null) {
    if (!rec || typeof rec !== 'object') return;
    const ts = Date.parse(rec.timestamp) || Date.now();

    if (rec.type === 'ai-title' && rec.aiTitle) return this.store.ensure(this.id, { title: short(rec.aiTitle, 80) });
    if (rec.type === 'summary' && rec.summary) return this.store.ensure(this.id, { title: short(rec.summary, 80) });
    // Current Claude Code names a session with custom-title (and the same text as agent-name).
    if (rec.type === 'custom-title' && rec.customTitle?.trim()) return this.store.ensure(this.id, { title: short(rec.customTitle.trim(), 80) });
    if (rec.type === 'agent-name' && rec.agentName?.trim() && !this.store.get(this.id)?.title) return this.store.ensure(this.id, { title: short(rec.agentName.trim(), 80) });
    if (rec.cwd && !subFile && !rec.isSidechain) {
      this.store.ensure(this.id, { cwd: rec.cwd, project: rec.cwd.split(/[\\/]/).filter(Boolean).pop(), branch: rec.gitBranch });
    }

    if (subFile || rec.isSidechain) return this.handleSub(subFile || `sidechain:${rec.agentId || ''}`, rec, ts);
    if (rec.type === 'queue-operation' && rec.operation === 'enqueue') return this.notified(rec.content, ts);
    if (rec.type === 'assistant') return this.handleAssistant(this.id, rec, ts, true);
    if (rec.type === 'user') return this.handleUser(rec, ts);
  }

  handleAssistant(agentId, rec, ts, isMain) {
    const msg = rec.message || {};
    if (msg.model && isMain) this.store.ensure(this.id, { model: msg.model });
    const content = Array.isArray(msg.content) ? msg.content : [];
    for (const item of content) {
      if (item.type === 'thinking' || item.type === 'redacted_thinking') {
        this.store.setActivity(agentId, 'thinking', item.thinking ? `Thinking: ${short(item.thinking, 100)}` : 'Thinking…', ts);
      } else if (item.type === 'text' && item.text?.trim()) {
        this.store.setActivity(agentId, 'talking', `Writing: ${short(item.text, 100)}`, ts);
      } else if (item.type === 'tool_use') {
        this.toolNames.set(item.id, item.name);
        const c = classifyTool(item.name, item.input || {});
        if (isMain && c.activity === 'subagent') {
          const subId = `${this.id}:sub:${item.id}`;
          const input = item.input || {};
          this.store.spawn(this.id, subId, {
            name: input.subagent_type || 'subagent',
            title: short(input.description, 80),
            detail: short(input.description || input.prompt, 100),
          }, ts);
          this.subByTool.set(item.id, subId);
          this.unlinked.push(subId);
          this.delegating(ts);
        } else {
          this.store.setActivity(agentId, c.activity, c.detail, ts, { tool: c.tool, waitNote: item.name === 'AskUserQuestion' ? questionText(item.input) : undefined });
        }
      }
    }
    if (isMain && msg.stop_reason === 'end_turn') this.endTurn(ts, content.filter(i => i.type === 'text').map(i => i.text).join(' '));
  }

  handleUser(rec, ts) {
    const content = rec.message?.content;
    if (typeof content === 'string') return this.prompt(content, ts);
    if (!Array.isArray(content)) return;
    let sawResult = false;
    for (const item of content) {
      if (item.type === 'tool_result') {
        sawResult = true;
        const subId = this.subByTool.get(item.tool_use_id);
        const launched = rec.toolUseResult?.isAsync && rec.toolUseResult.agentId;
        if (subId && launched) {
          // A background subagent only started: tie its log file to it and wait for its notification.
          this.unlinked = this.unlinked.filter((s) => s !== subId);
          this.subByFile.set(`agent-${rec.toolUseResult.agentId}`, subId);
        } else if (subId) {
          this.subByTool.delete(item.tool_use_id);
          this.unlinked = this.unlinked.filter((s) => s !== subId);
          for (const [f, s] of this.subByFile) if (s === subId) this.subByFile.delete(f);
          this.store.finish(subId, ts);
        }
      } else if (item.type === 'text') {
        this.prompt(item.text, ts);
      }
    }
    if (sawResult) {
      if (this.store.activeSubagents(this.id).length) this.delegating(ts);
      else this.store.setActivity(this.id, 'thinking', 'Looking at the results', ts, { stay: true });
    }
  }

  // Name a subagent from a launch found further back in the main log.
  recall(fileKey, launch, ts = Date.now()) {
    this.orphans.delete(fileKey);
    const subId = this.subByFile.get(fileKey);
    if (!subId || !launch || !this.store.get(subId)) return;
    if (launch.done) {
      this.subByFile.delete(fileKey);
      this.store.finish(subId, ts);
      return;
    }
    this.store.ensure(subId, { title: short(launch.description, 80), name: launch.type });
    if (launch.toolUseId) this.subByTool.set(launch.toolUseId, subId);
  }

  // A background subagent reports back through a <task-notification> naming its tool call.
  notified(content, ts) {
    const toolId = /<task-notification>[\s\S]*?<tool-use-id>([^<]+)<\/tool-use-id>/.exec(String(content || ''))?.[1];
    const subId = toolId && this.subByTool.get(toolId);
    if (!subId) return;
    this.subByTool.delete(toolId);
    for (const [f, s] of this.subByFile) if (s === subId) this.subByFile.delete(f);
    this.store.finish(subId, ts);
    if (this.store.activeSubagents(this.id).length) this.delegating(ts);
  }

  prompt(text, ts) {
    const t = String(text || '');
    if (t.startsWith('<task-notification>')) return this.notified(t, ts);
    if (/^\[Request interrupted/.test(t)) return this.store.setActivity(this.id, 'waiting', 'Interrupted by you', ts);
    if (t.startsWith('<') || !t.trim()) return; // command echoes, reminders, local output
    this.store.setActivity(this.id, 'thinking', `New request: ${short(t, 100)}`, ts);
  }

  delegating(ts) {
    const n = this.store.activeSubagents(this.id).length;
    this.store.setActivity(this.id, 'subagent', `Coordinating ${n} subagent${n === 1 ? '' : 's'}`, ts);
  }

  // Leave the reply on screen for a moment, then walk to the lounge.
  endTurn(ts, reply) {
    clearTimeout(this.talkTimer);
    const a = this.store.get(this.id);
    const delay = Date.now() - ts > TALK_DWELL_MS ? 0 : TALK_DWELL_MS;
    const mark = a?.lastEventAt;
    const go = () => {
      const cur = this.store.get(this.id);
      if (cur && cur.lastEventAt === mark && cur.subagents.length === 0) {
        this.store.setActivity(this.id, 'waiting', 'Done. Waiting for you', ts, { waitNote: reply });
      }
    };
    if (delay) this.talkTimer = setTimeout(go, delay).unref?.() ?? null;
    else go();
  }

  handleSub(fileKey, rec, ts) {
    let subId = this.subByFile.get(fileKey);
    if (!subId || !this.store.get(subId)) {
      subId = this.unlinked.shift();
      if (!subId) {
        // Subagent whose Task call we never saw (e.g. file read from the middle).
        if (rec.type !== 'assistant') return;
        subId = `${this.id}:sub:${fileKey}`;
        this.store.spawn(this.id, subId, { name: rec.agentType || 'subagent', detail: 'Working' }, ts);
        this.orphans.add(fileKey);
      }
      this.subByFile.set(fileKey, subId);
    }
    if (rec.type === 'assistant') this.handleAssistant(subId, rec, ts, false);
    else if (rec.type === 'user' && Array.isArray(rec.message?.content) && rec.message.content.some((c) => c.type === 'tool_result')) {
      this.store.setActivity(subId, 'thinking', 'Looking at the results', ts, { stay: true });
    }
  }
}
