// The deck calendar: a month of the Mac's own calendar events, read through
// the app's EventKit bridge. Times are the Mac's local time.

const DAY = 86_400_000;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

// Six Sunday-first weeks that cover the month, as local midnights.
export function monthGrid(year, month) {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - first.getDay());
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

// Events that touch the local day starting at `day`, all-day ones first. An
// all-day event's end is the next midnight, so it does not spill a day over.
export function eventsOn(events, day) {
  const from = day.getTime();
  const to = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
  return events
    .filter((e) => e.start < to && (e.end > from || (e.end === e.start && e.start >= from)))
    .sort((a, b) => (b.allDay - a.allDay) || (a.start - b.start) || a.title.localeCompare(b.title));
}

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const clock = (ms) => new Date(ms).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });

export function timeLabel(e, day) {
  if (e.allDay) return '하루 종일';
  const from = day.getTime(), to = from + DAY;
  const start = e.start < from ? '…' : clock(e.start);
  const end = e.end > to ? '…' : clock(e.end);
  return e.end === e.start ? start : `${start} – ${end}`;
}

export function setupCalendar(dialog, sound) {
  const bridge = window.webkit?.messageHandlers?.shipCalendar;
  const $ = (sel) => dialog.querySelector(sel);
  const grid = $('#cal-grid'), title = $('#cal-month'), dayTitle = $('#cal-day'), agenda = $('#cal-agenda'), note = $('#cal-note');
  const today = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  let shown = today(), picked = today(), events = [], turn = 0;

  async function load() {
    const days = monthGrid(shown.getFullYear(), shown.getMonth());
    const from = days[0].getTime(), to = new Date(days[41].getFullYear(), days[41].getMonth(), days[41].getDate() + 1).getTime();
    const mine = ++turn;
    note.textContent = '일정 불러오는 중…';
    draw();
    // The first time, macOS asks for calendar access and the reply waits on it.
    const slow = setTimeout(() => { if (mine === turn) note.textContent = 'macOS가 캘린더 접근을 묻고 있다면 「허용」을 눌러 주세요.'; }, 1500);
    try {
      const list = JSON.parse(await bridge.postMessage({ op: 'events', from, to }));
      clearTimeout(slow);
      if (mine !== turn) return;
      events = list;
      note.textContent = '';
    } catch (e) {
      clearTimeout(slow);
      if (mine !== turn) return;
      events = [];
      note.textContent = String(e?.message || e) === 'denied'
        ? '캘린더 접근이 막혀 있습니다. 시스템 설정 › 개인정보 보호 및 보안 › 캘린더에서 Agent Ship을 켜 주세요.'
        : String(e?.message || e || '일정을 읽지 못했습니다.');
    }
    draw();
  }

  function draw() {
    const days = monthGrid(shown.getFullYear(), shown.getMonth());
    title.textContent = `${shown.getFullYear()}년 ${shown.getMonth() + 1}월`;
    const now = today();
    grid.replaceChildren(
      ...WEEKDAYS.map((w, i) => Object.assign(document.createElement('b'), { textContent: w, className: `cal-weekday${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}` })),
      ...days.map((d) => {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'cal-cell';
        if (d.getMonth() !== shown.getMonth()) cell.classList.add('other');
        if (d.getDay() === 0) cell.classList.add('sun');
        if (d.getDay() === 6) cell.classList.add('sat');
        if (sameDay(d, now)) cell.classList.add('today');
        cell.setAttribute('aria-pressed', String(sameDay(d, picked)));
        const list = eventsOn(events, d);
        cell.ariaLabel = `${d.getMonth() + 1}월 ${d.getDate()}일, 일정 ${list.length}개`;
        const num = document.createElement('span');
        num.className = 'cal-num';
        num.textContent = d.getDate();
        cell.append(num);
        for (const e of list.slice(0, 3)) {
          const chip = document.createElement('span');
          chip.className = 'cal-chip';
          chip.style.setProperty('--c', e.color || '#31574e');
          chip.textContent = e.title || '(제목 없음)';
          cell.append(chip);
        }
        if (list.length > 3) cell.append(Object.assign(document.createElement('small'), { textContent: `+${list.length - 3}개 더` }));
        cell.onclick = () => { picked = d; draw(); };
        return cell;
      }),
    );
    drawDay();
  }

  function drawDay() {
    dayTitle.textContent = picked.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
    const list = eventsOn(events, picked);
    if (!list.length) {
      agenda.replaceChildren(Object.assign(document.createElement('p'), { className: 'cal-empty', textContent: note.textContent ? '' : '잔잔한 바다입니다. 일정이 없습니다.' }));
      return;
    }
    agenda.replaceChildren(...list.map((e) => {
      const row = document.createElement('div');
      row.className = 'cal-event';
      row.style.setProperty('--c', e.color || '#31574e');
      const time = Object.assign(document.createElement('small'), { textContent: timeLabel(e, picked) });
      const name = Object.assign(document.createElement('b'), { textContent: e.title || '(제목 없음)' });
      const meta = Object.assign(document.createElement('small'), { textContent: [e.calendar, e.location].filter(Boolean).join(' · ') });
      row.append(time, name);
      if (meta.textContent) row.append(meta);
      return row;
    }));
  }

  const move = (months) => {
    shown = new Date(shown.getFullYear(), shown.getMonth() + months, 1);
    if (picked.getMonth() !== shown.getMonth() || picked.getFullYear() !== shown.getFullYear()) picked = new Date(shown);
    sound.effect('page');
    load();
  };
  $('#cal-prev').onclick = () => move(-1);
  $('#cal-next').onclick = () => move(1);
  $('#cal-today').onclick = () => { shown = picked = today(); load(); };
  dialog.addEventListener('keydown', (e) => {
    if (e.target.closest('select, input')) return;
    if (e.key === 'PageUp') { e.preventDefault(); move(-1); }
    if (e.key === 'PageDown') { e.preventDefault(); move(1); }
  });

  window.shipCalendar = { changed() { if (dialog.open) load(); } };

  return {
    available: Boolean(bridge),
    open() {
      if (!bridge) return;
      sound.effect('page');
      shown = new Date(picked.getFullYear(), picked.getMonth(), 1);
      dialog.showModal();
      load();
    },
  };
}
