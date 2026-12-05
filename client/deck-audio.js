import { atWork } from './deck-details.js';

const tracks = { day:'01-chart-table.mp3', night:'02-lantern-watch.mp3', knot:'03-leave-port.mp3' };
const levels = {step:.15,call:.37,hammock:.26,bell:.4,page:.24,tie:.32,slip:.24,secured:.36,workbench:.22};

export function deckAudio(mute, slider, initialNight) {
  const key = 'shipAudio';
  let settings = { muted:false, volume:.4 };
  try {
    const saved = JSON.parse(window.shipAudioSettings || localStorage.getItem(key) || '{}');
    if (typeof saved.muted === 'boolean') settings.muted = saved.muted;
    if (Number.isFinite(saved.volume)) settings.volume = Math.max(0, Math.min(1,saved.volume));
  } catch {}
  let ctx, master, playing, desired = initialNight ? 'night' : 'day', nextStep = 0;
  const buffers = new Map();
  const workSounds = { editing:'workbench', reading:'page', searching:'page', running:'workbench' };
  const lastWork = new WeakMap();
  let nextWork = 0, nextScan = 0;
  function buffer(name) {
    if (!buffers.has(name)) {
      const file = tracks[name] || name+'.wav';
      buffers.set(name, fetch('assets/audio/'+file).then(async response => {
        if (!response.ok) throw new Error('Audio unavailable');
        return ctx.decodeAudioData(await response.arrayBuffer());
      }).catch(() => { buffers.delete(name); return null; }));
    }
    return buffers.get(name);
  }
  async function playTrack(name) {
    const data = await buffer(name);
    if (!data || desired !== name || playing?.name === name || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (playing) {
      playing.gain.gain.setTargetAtTime(0,now,.21);
      playing.source.stop(now+1.25);
    }
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = data;
    source.loop = true;
    gain.gain.setValueAtTime(0,now);
    gain.gain.setTargetAtTime(.68,now,.30);
    source.connect(gain).connect(master);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    source.start();
    playing = { name, source, gain };
  }
  function reflect() {
    const label = settings.muted ? '음소거 해제' : '음소거';
    mute.title = label;
    mute.setAttribute('aria-label',label);
    mute.setAttribute('aria-pressed',String(settings.muted));
    mute.textContent = settings.muted ? '소리 꺼짐' : '소리 켜짐';
    slider.value = String(Math.round(settings.volume*100));
    if (master) master.gain.setTargetAtTime(settings.muted ? 0 : settings.volume,ctx.currentTime,.025);
  }
  function save() {
    reflect();
    const value = JSON.stringify(settings);
    if (window.webkit?.messageHandlers?.shipAudio) window.webkit.messageHandlers.shipAudio.postMessage(value);
    else try { localStorage.setItem(key,value); } catch {}
  }
  function start() {
    if (!ctx) {
      if (!window.AudioContext) return;
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = settings.muted ? 0 : settings.volume;
      master.connect(ctx.destination);
      ctx.onstatechange = () => { if (ctx.state === 'running') playTrack(desired); };
    }
    if (ctx.state === 'running') {
      if (!playing) playTrack(desired);
    } else ctx.resume().catch(() => {});
  }
  reflect();
  mute.onclick = () => { settings.muted = !settings.muted; save(); };
  slider.oninput = () => { settings.volume = Number(slider.value)/100; save(); };
  for (const event of ['pointerdown','keydown']) window.addEventListener(event,start,{capture:true});
  if (location.protocol === 'ship:' && !settings.muted && settings.volume > 0) start();

  async function effect(name) {
    if (ctx?.state !== 'running' || settings.muted || !settings.volume) return;
    const data = await buffer(name);
    if (!data || ctx.state !== 'running' || settings.muted) return;
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = data;
    gain.gain.value = levels[name];
    if (name === 'step') source.playbackRate.value = .92 + Math.random()*.16;
    source.connect(gain).connect(master);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    source.start();
  }
  return {
    scene(night,knotOpen) {
      const name = knotOpen ? 'knot' : night ? 'night' : 'day';
      if (name === desired) return;
      desired = name;
      if (ctx?.state === 'running') playTrack(name);
    },
    crewSounds(now,office) {
      if (now < nextScan || document.hidden || ctx?.state !== 'running') return;
      nextScan = now+120;
      for (const c of [office.captain,...office.chars.values()]) {
        const p = office.toScreen(c.x,c.y);
        if (p.x<0 || p.y<0 || p.x>office.view.w || p.y>office.view.h) continue;
        if (c.walking) {
          if (now >= nextStep) {
            nextStep = now+360;
            effect('step');
          }
          lastWork.delete(c);
        } else {
          const action = atWork(c) && workSounds[c.agent.activity];
          if (action && action !== lastWork.get(c) && now >= nextWork) {
            nextWork = now+1800;
            effect(action);
          }
          lastWork.set(c,action);
        }
      }
    },
    effect,
  };
}
