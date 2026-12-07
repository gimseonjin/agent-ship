import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sailorTitle } from '../client/office.js';
import { Store } from '../server/store.js';
import { ClaudeSession, claudeFileInfo, findLaunch } from '../server/parsers/claude.js';
import { CodexSession, codexSessionId } from '../server/parsers/codex.js';
import { classifyCommand, classifyTool } from '../server/activity.js';

const ts = (s) => new Date(Date.UTC(2026, 9, 25, 6, 0, s)).toISOString();

test('claude: file paths map to sessions and subagent files', () => {
  assert.deepEqual(claudeFileInfo('/h/.claude/projects/-a-b/abc.jsonl'), { sessionId: 'abc', subFile: null });
  assert.deepEqual(claudeFileInfo('/h/.claude/projects/-a-b/abc/subagents/agent-1.jsonl'), { sessionId: 'abc', subFile: 'agent-1' });
});

test('claude: tool calls become activities, Task spawns a subagent', () => {
  const store = new Store();
  const s = new ClaudeSession(store, 'abc');
  const asst = (t, content, stop = 'tool_use') => s.handle({ type: 'assistant', timestamp: ts(t), cwd: '/u/dev/web', message: { content, stop_reason: stop } });
  s.handle({ type: 'user', timestamp: ts(0), cwd: '/u/dev/web', message: { content: 'Add dark mode' } });
  const a = store.get('claude-code:abc');
  assert.equal(a.activity, 'thinking');
  assert.equal(a.project, 'web');

  asst(1, [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/u/dev/web/src/app.ts' } }]);
  assert.equal(a.activity, 'reading');
  assert.match(a.detail, /app\.ts/);

  asst(2, [{ type: 'tool_use', id: 't2', name: 'mcp__figma__get_tokens', input: {} }]);
  assert.equal(a.activity, 'mcp');
  assert.equal(a.detail, 'figma › get_tokens');

  asst(3, [{ type: 'tool_use', id: 't3', name: 'Task', input: { subagent_type: 'Explore', description: 'Find colors' } }]);
  assert.equal(a.activity, 'subagent');
  const subId = 'claude-code:abc:sub:t3';
  assert.equal(store.get(subId).name, 'Explore');

  s.handle({ type: 'assistant', timestamp: ts(4), message: { content: [{ type: 'tool_use', id: 'x', name: 'Grep', input: { pattern: 'color' } }] } }, 'agent-1');
  assert.equal(store.get(subId).activity, 'searching');

  s.handle({ type: 'user', timestamp: ts(5), message: { content: [{ type: 'tool_result', tool_use_id: 't3', content: 'done' }] } });
  assert.equal(store.get(subId), undefined);
  assert.equal(a.activity, 'thinking');

  asst(6, [{ type: 'tool_use', id: 't4', name: 'Edit', input: { file_path: '/u/dev/web/src/theme.ts' } }]);
  assert.equal(a.activity, 'editing');
  asst(7, [{ type: 'text', text: 'All done' }], 'end_turn');
  assert.equal(a.activity, 'waiting'); // old timestamp: no dwell
});

test('claude: ai-title sets the task title', () => {
  const store = new Store();
  const s = new ClaudeSession(store, 'xyz');
  s.handle({ type: 'ai-title', aiTitle: 'Fix login bug', sessionId: 'xyz' });
  assert.equal(store.get('claude-code:xyz').title, 'Fix login bug');
});

test('claude: a background Agent stays aboard under its task until its notification', () => {
  const store = new Store();
  const s = new ClaudeSession(store, 'bg');
  s.handle({ type: 'assistant', timestamp: ts(1), message: { content: [{ type: 'tool_use', id: 'tA', name: 'Agent', input: { subagent_type: 'general-purpose', description: 'Clean up worktrees', prompt: 'p' } }] } });
  s.handle({ type: 'assistant', timestamp: ts(1), message: { content: [{ type: 'tool_use', id: 'tB', name: 'Agent', input: { subagent_type: 'Explore', description: 'Find shelf code', prompt: 'p' } }] } });
  const launch = (id, agentId, t) => s.handle({ type: 'user', timestamp: ts(t), toolUseResult: { isAsync: true, status: 'async_launched', agentId },
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: 'Async agent launched successfully.' }] }] } });
  launch('tA', 'aaa111', 2);
  launch('tB', 'bbb222', 2);
  const a = 'claude-code:bg:sub:tA', b = 'claude-code:bg:sub:tB';
  assert.equal(sailorTitle(store.get(a)), 'Clean up worktrees');
  // The second subagent writes first: its file still finds its own crew member.
  s.handle({ type: 'assistant', timestamp: ts(3), message: { content: [{ type: 'tool_use', id: 'g', name: 'Grep', input: { pattern: 'shelf' } }] } }, 'agent-bbb222');
  assert.equal(store.get(b).activity, 'searching');
  assert.equal(store.agents.size, 3);
  s.handle({ type: 'queue-operation', operation: 'enqueue', timestamp: ts(4),
    content: '<task-notification>\n<task-id>aaa111</task-id>\n<tool-use-id>tA</tool-use-id>\n<status>completed</status>' });
  assert.equal(store.get(a), undefined);
  assert.equal(store.get('claude-code:bg').activity, 'subagent');
  s.handle({ type: 'user', timestamp: ts(5), message: { content: '<task-notification>\n<task-id>bbb222</task-id>\n<tool-use-id>tB</tool-use-id>' } });
  assert.equal(store.get(b), undefined);
});

test('claude: a subagent whose launch was not backfilled is named from the main log', async () => {
  const store = new Store();
  const s = new ClaudeSession(store, 'old');
  s.handle({ type: 'assistant', timestamp: ts(5), message: { content: [{ type: 'tool_use', id: 'g', name: 'Grep', input: { pattern: 'x' } }] } }, 'agent-ccc333');
  s.handle({ type: 'assistant', timestamp: ts(5), message: { content: [{ type: 'tool_use', id: 'g', name: 'Grep', input: { pattern: 'x' } }] } }, 'agent-ddd444');
  assert.deepEqual([...s.orphans], ['agent-ccc333', 'agent-ddd444']);
  const main = [
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tC', name: 'Agent', input: { subagent_type: 'Explore', description: 'Find crew names' } }] } },
    { type: 'user', toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'ccc333', description: 'Find crew names' }, message: { content: [{ type: 'tool_result', tool_use_id: 'tC' }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tD', name: 'Agent', input: { subagent_type: 'general-purpose', description: 'Old cleanup' } }] } },
    { type: 'user', toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'ddd444', description: 'Old cleanup' }, message: { content: [{ type: 'tool_result', tool_use_id: 'tD' }] } },
    { type: 'queue-operation', operation: 'enqueue', content: '<task-notification>\n<task-id>ddd444</task-id>\n<tool-use-id>tD</tool-use-id>' },
  ].map((r) => JSON.stringify(r));
  const c = await findLaunch(main, 'ccc333');
  assert.deepEqual(c, { toolUseId: 'tC', description: 'Find crew names', done: false, type: 'Explore' });
  s.recall('agent-ccc333', c);
  s.recall('agent-ddd444', await findLaunch(main, 'ddd444'));
  const sub = store.get('claude-code:old:sub:agent-ccc333');
  assert.equal(sailorTitle(sub), 'Find crew names');
  assert.equal(sub.name, 'Explore');
  assert.equal(store.get('claude-code:old:sub:agent-ddd444'), undefined); // already reported back
  s.handle({ type: 'queue-operation', operation: 'enqueue', content: '<task-notification><task-id>ccc333</task-id><tool-use-id>tC</tool-use-id>' });
  assert.equal(store.get('claude-code:old:sub:agent-ccc333'), undefined);
});

test('claude: custom-title names the session, agent-name only fills a gap', () => {
  const store = new Store();
  const s = new ClaudeSession(store, 'abc');
  s.handle({ type: 'agent-name', agentName: '첫 이름', sessionId: 'abc' });
  assert.equal(store.get('claude-code:abc').title, '첫 이름');
  s.handle({ type: 'custom-title', customTitle: 'EPUB 책 읽기 기능', sessionId: 'abc' });
  s.handle({ type: 'agent-name', agentName: '다른 이름', sessionId: 'abc' });
  assert.equal(store.get('claude-code:abc').title, 'EPUB 책 읽기 기능');
});

test('codex: rollout lines become activities', () => {
  const store = new Store();
  const sid = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
  assert.equal(codexSessionId(`/h/.codex/sessions/2026/10/25/rollout-2026-10-25T06-00-00-${sid}.jsonl`), sid);
  const s = new CodexSession(store, sid);
  const a = store.get(`codex:${sid}`);
  s.handle({ timestamp: ts(0), type: 'session_meta', payload: { id: sid, cwd: '/u/dev/mobile', originator: 'codex_cli_rs' } });
  assert.equal(a.project, 'mobile');
  s.handle({ timestamp: ts(1), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Fix the flaky test' }] } });
  assert.equal(a.activity, 'thinking');
  assert.equal(a.title, 'Fix the flaky test');
  s.handle({ timestamp: ts(2), type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', 'rg -n login tests'] }) } });
  assert.equal(a.activity, 'searching');
  s.handle({ timestamp: ts(3), type: 'event_msg', payload: { type: 'mcp_tool_call_begin', invocation: { server: 'github', tool: 'list_runs' } } });
  assert.equal(a.activity, 'mcp');
  s.handle({ timestamp: ts(4), type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: tests/login.spec.ts\n*** End Patch' } });
  assert.equal(a.activity, 'editing');
  assert.equal(a.detail, 'Editing login.spec.ts');
  s.handle({ timestamp: ts(5), type: 'event_msg', payload: { type: 'task_complete' } });
  assert.equal(a.activity, 'waiting');
});

test('claude: reviewing a tool result keeps the agent in place', () => {
  const store = new Store();
  const s = new ClaudeSession(store, 'stay');
  const a = store.get('claude-code:stay');
  s.handle({ type: 'assistant', timestamp: ts(1), message: { content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'npm test' } }] } });
  assert.equal(a.stay, false);
  s.handle({ type: 'user', timestamp: ts(2), message: { content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'ok' }] } });
  assert.equal(a.activity, 'thinking');
  assert.equal(a.stay, true);
  s.handle({ type: 'assistant', timestamp: ts(3), message: { content: [{ type: 'thinking', thinking: 'next' }] } });
  assert.equal(a.stay, false);
});

test('tools land in the activity that matches what the agent does', () => {
  const cases = {
    AskUserQuestion: 'waiting', ExitPlanMode: 'waiting', ToolSearch: 'thinking', Skill: 'reading', LSP: 'searching',
    SendMessage: 'talking', StructuredOutput: 'talking', Artifact: 'editing', EnterWorktree: 'running', Monitor: 'running',
  };
  for (const [tool, activity] of Object.entries(cases)) assert.equal(classifyTool(tool, {}).activity, activity, tool);
});

test('codex: exec calls are shell commands', () => {
  const store = new Store();
  const s = new CodexSession(store, 'x');
  s.handle({ timestamp: ts(1), type: 'response_item', payload: { type: 'function_call', name: 'exec', arguments: JSON.stringify({ cmd: 'rg -n foo' }) } });
  assert.equal(store.get('codex:x').activity, 'searching');
  s.handle({ timestamp: ts(2), type: 'response_item', payload: { type: 'function_call_output', output: 'x' } });
  assert.equal(store.get('codex:x').stay, true);
});

test('restart: replayed sessions keep their real age', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { Watcher } = await import('../server/watcher.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-town-test-'));
  const line = (min, sid) => JSON.stringify({
    type: 'assistant', timestamp: new Date(Date.now() - min * 60_000).toISOString(), sessionId: sid,
    message: { content: [{ type: 'tool_use', id: 't', name: 'Read', input: { file_path: '/a/b.ts' } }] },
  }) + '\n';
  fs.mkdirSync(path.join(dir, 'p'));
  fs.writeFileSync(path.join(dir, 'p', 'old.jsonl'), line(25, 'old'));   // quiet for 25 min
  fs.writeFileSync(path.join(dir, 'p', 'recent.jsonl'), line(12, 'recent')); // quiet for 12 min
  const store = new Store({ goneAfterMs: 20 * 60_000 });
  const w =new Watcher(store, { sources: [{ type: 'claude-code', path: dir }] });
  await w.scan();
  await w.poll();
  try {
    assert.equal(store.get('claude-code:old'), undefined, 'a session older than goneAfter must not come back');
    const a = store.get('claude-code:recent');
    assert.ok(a, 'a recent session is shown');
    assert.ok(Date.now() - a.lastEventAt > 11 * 60_000, 'its last activity keeps the log time, not the restart time');
    assert.equal(a.activity, 'idle', 'quiet for 12 minutes mid-turn means idle');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('shell commands are classified', () => {
  assert.equal(classifyCommand('cat src/a.ts').activity, 'reading');
  assert.equal(classifyCommand(['bash', '-lc', 'grep -r foo .']).activity, 'searching');
  assert.equal(classifyCommand('npm test').activity, 'running');
  assert.equal(classifyCommand("sed -i 's/a/b/' x").activity, 'running');
});

test('store: quiet agents go idle, then leave', () => {
  const store = new Store({ idleAfterMs: 1000, goneAfterMs: 5000 });
  store.ensure('a', {}, 0);
  store.setActivity('a', 'editing', 'x', 0);
  store.tick(2000);
  assert.equal(store.get('a').activity, 'idle');
  store.tick(6000);
  assert.equal(store.get('a'), undefined);
});

test('store: a finished turn waits for the user, then rests', () => {
  const store = new Store({ idleAfterMs: 1000, restAfterMs: 3000, goneAfterMs: 10_000 });
  store.ensure('a', {}, 0);
  store.setActivity('a', 'waiting', 'Done', 0);
  store.tick(2000);
  assert.equal(store.get('a').activity, 'waiting');
  store.tick(4000);
  assert.equal(store.get('a').activity, 'idle');
  assert.equal(store.get('a').since, 0);
});

test('desktop: long session keeps its identity and the live activity without printing tool input', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { Watcher } = await import('../server/watcher.js');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ship-desktop-'));
  try {
    const records = [
      { type: 'session_meta', payload: { id: 'desk', originator: 'Codex Desktop', cwd: '/work/chart' } },
      { type: 'token_usage_record', payload: { padding: 'x'.repeat(1500) } },
      { type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', input: 'await tools.example()' } },
    ];
    await fs.writeFile(path.join(dir, 'desk.jsonl'), records.map(record =>
      JSON.stringify({ timestamp: new Date().toISOString(), ...record })).join('\n') + '\n');
    const store = new Store();
    const watcher = new Watcher(store, { sources: [{ type: 'codex', path: dir }], backfillBytes: 400 });
    await watcher.scan();
    await watcher.poll();
    const a = store.get('codex:desk');
    assert.equal(a.name, 'Codex Desktop');
    assert.equal(a.project, 'chart');
    assert.equal(a.activity, 'running');
    assert.equal(a.detail, 'Codex 도구 실행');
  } finally {
    await fs.rm(dir, { recursive: true });
  }
});

test('Codex child keeps its own identity and activity when the parent history is copied', () => {
  const store = new Store({goneAfterMs:5000});
  const s = new CodexSession(store, 'child', 1000);
  s.handle({type:'session_meta',timestamp:new Date(1000).toISOString(),payload:{
    id:'child',agent_nickname:'Hooke',source:{subagent:{thread_spawn:{parent_thread_id:'parent'}}},
    subagent_history_start_ordinal:3,
  }});
  s.handle({type:'session_meta',payload:{id:'parent',cwd:'/other',originator:'Codex Desktop'}});
  s.handle({type:'response_item',payload:{type:'function_call',name:'from_parent'}});
  s.handle({type:'event_msg',timestamp:new Date(7000).toISOString(),payload:{type:'exec_command_begin',command:['rg','files']}});
  store.tick(8000);
  const child=store.get('codex:child');
  assert.equal(child.kind,'subagent');
  assert.equal(child.parentId,'codex:parent');
  assert.deepEqual(store.get(child.parentId).subagents,[child.id]);
  assert.equal(child.name,'Hooke');
  assert.equal(child.activity,'searching');
  assert.equal(child.history.length,1);
});

test('호출 질문과 마지막 답변은 해당 선원의 대기 중에만 남는다', () => {
  const store = new Store();
  const session = new CodexSession(store, 'captain');
  const a = store.get(session.id);
  session.handle({type:'response_item',payload:{type:'function_call',name:'request_user_input_async',
    call_id:'q',arguments:JSON.stringify({questions:[{title:'어느 항구로 갈까요?'}]})}});
  session.handle({type:'response_item',payload:{type:'function_call_output',call_id:'q',output:'{"accepted":true}'}});
  assert.equal(a.activity,'waiting');
  assert.equal(a.waitNote,'어느 항구로 갈까요?');
  session.handle({type:'event_msg',payload:{type:'task_started'}});
  assert.equal(a.waitNote,'');
  session.handle({type:'event_msg',payload:{type:'task_complete',last_agent_message:'항해 준비를 마쳤습니다.'}});
  assert.equal(a.waitNote,'항해 준비를 마쳤습니다.');
  assert.ok(a.history.every(h => !('waitNote' in h)));
  const claude = new ClaudeSession(store,'mate');
  claude.handle({type:'assistant',message:{content:[{type:'tool_use',name:'AskUserQuestion',input:{questions:[{question:'돛을 올릴까요?'}]}}]}});
  assert.equal(store.get(claude.id).waitNote,'돛을 올릴까요?');
});
