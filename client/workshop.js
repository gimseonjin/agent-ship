// The workbench terminal: xterm.js on the page, a login shell in the Mac app.
// The shell keeps running when the window closes, so reopening returns to it.
export function setupWorkshop(dialog, sound) {
  const bridge = window.webkit?.messageHandlers?.shipTerminal;
  const status = dialog.querySelector('#workshop-status');
  const screen = dialog.querySelector('#terminal');
  let term, fit, running = false, starting = null;

  const call = (message) => bridge.postMessage(message);
  const size = () => ({ cols: term.cols, rows: term.rows });

  async function create() {
    const [{ Terminal }, { FitAddon }] = await Promise.all([import('./vendor/xterm/xterm.js'), import('./vendor/xterm/addon-fit.js')]);
    term = new Terminal({
      cursorBlink: true,
      fontFamily: '"SF Mono", Menlo, "D2Coding", monospace',
      fontSize: 13,
      scrollback: 5000,
      macOptionIsMeta: true,
      theme: { background: '#0c1b1f', foreground: '#f2ead3', cursor: '#e3c781', selectionBackground: '#3d6a6488' },
    });
    fit = new FitAddon();
    term.loadAddon(fit);
    term.open(screen);
    term.onData((data) => { if (running) call({ op: 'input', data }); });
    // `code [folder]` in the shell arrives as OSC 7717 with a base64 path: open VS Code over the deck.
    term.parser.registerOscHandler(7717, (data) => {
      try {
        const path = new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
        if (path.startsWith('/')) call({ op: 'code', path });
      } catch { /* Not ours to read. */ }
      return true;
    });
    new ResizeObserver(() => {
      if (!dialog.open) return;
      fit.fit();
      if (running) call({ op: 'resize', ...size() });
    }).observe(screen);
  }

  async function start() {
    status.textContent = '셸 여는 중…';
    try {
      await call({ op: 'start', ...size() });
      running = true;
      status.textContent = '';
    } catch (e) {
      status.textContent = String(e?.message || e || '셸을 열지 못했습니다.');
    }
  }

  window.shipTerminal = {
    output(data) {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      term?.write(bytes);
    },
    close() { if (dialog.open) dialog.close(); },
    focus() { if (dialog.open) term?.focus(); },
    exit() {
      running = false;
      term?.write('\r\n\x1b[2m[셸이 끝났습니다. 공방을 다시 열면 새 셸이 시작됩니다.]\x1b[0m\r\n');
      status.textContent = '셸 종료됨';
    },
  };

  // The app turns Escape into close(); the browser's own cancel stays off.
  dialog.addEventListener('cancel', (e) => e.preventDefault());
  dialog.addEventListener('close', () => { if (bridge) call({ op: 'open', open: false }); });

  return {
    available: Boolean(bridge),
    async open() {
      if (!bridge) return;
      sound.effect('workbench');
      dialog.showModal();
      call({ op: 'open', open: true });
      if (!term) {
        starting ??= create();
        await starting;
      }
      fit.fit();
      if (!running) await start();
      else call({ op: 'resize', ...size() });
      term.focus();
    },
  };
}
