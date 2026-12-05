import { configureLogbook, readSavedLogbook, refreshSavedLogbook } from './notion-logbook.js';
import { createInterface } from 'node:readline';
import { githubSnapshot } from './github.js';
import { loadConfig, configPath } from './config.js';
import { fetchSeoulWeather } from '../client/seoul-weather.js';
import { Store } from './store.js';
import { dirname } from 'node:path';
import { refreshChatTitles } from './chat-titles.js';
import { Watcher } from './watcher.js';

process.stdin.on('end', () => process.exit(0));
process.stdin.resume();

const cfg = loadConfig(configPath());
const store = new Store({
  userId: cfg.user.id, userName: cfg.user.name,
  idleAfterMs: cfg.idleAfterSeconds * 1000,
  restAfterMs: cfg.restAfterMinutes * 60_000,
  goneAfterMs: cfg.goneAfterMinutes * 60_000,
});
const watcher = new Watcher(store, {
  sources: cfg.agents.filter(source => source.enabled),
  activeWindowMs: cfg.activeWindowMinutes * 60_000,
});

await watcher.start();
const codex = watcher.sources.find(source => source.type === 'codex');
if (codex) {
  const home = dirname(codex.path);
  refreshChatTitles(store, home);
  setInterval(() => refreshChatTitles(store, home), 3000);
}
let logbook = await readSavedLogbook();
let syncing = false;
let github = null;
let weather = null;
let timer;
function publish() {
  timer = undefined;
  process.stdout.write(JSON.stringify({ ...store.snapshot(), weather, github, logbook }) + '\n');
}
store.on('change', () => { timer ??= setTimeout(publish, 150); });
publish();

async function refreshWeather() {
  try { weather = await fetchSeoulWeather(); }
  catch { return; }
  timer ??= setTimeout(publish, 150);
}
refreshWeather();
setInterval(refreshWeather, 15 * 60_000);

async function refreshGithub() {
  try {
    github = await githubSnapshot(store.snapshot().agents);
    timer ??= setTimeout(publish, 150);
  } finally {
    setTimeout(refreshGithub, 60000);
  }
}
refreshGithub();

async function changeLogbook(board) {
  if (board === undefined && !logbook.view) return;
  if (syncing) return;
  syncing = true;
  logbook = { ...logbook, loading: true };
  timer ??= setTimeout(publish, 150);
  try { logbook = board === undefined ? await refreshSavedLogbook(logbook) : await configureLogbook(logbook, board); }
  finally { syncing = false; logbook.loading = false; }
  timer ??= setTimeout(publish, 150);
}
createInterface({ input: process.stdin }).on('line', command => {
  if (command === 'refreshLogbook') return void changeLogbook();
  try {
    const { board } = JSON.parse(command);
    if (typeof board === 'string' && board.length <= 4096) changeLogbook(board);
  } catch { /* Ignore malformed pipe messages. */ }
});
