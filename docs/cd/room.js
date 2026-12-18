// Only the standalone, opt-in snapshot uses public song links.
const staticRoom = !!document.querySelector('script[data-cd-source="netease"]');
const asset = name => new URL(name, import.meta.url).href;
const streamURL = id => staticRoom
  ? 'https://music.163.com/song/media/outer/url?id=' + id + '.mp3'
  : asset('play/' + id);

async function createAudio() {
  if (!staticRoom) {
    const audio = document.createElement('audio');
    audio.preload = 'none';
    room.append(audio);
    return audio;
  }
  // Keep the music-only policy separate from the rest of the reader. Browsers
  // supporting credentialless frames use a fresh context without existing logins.
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.credentialless = true;
  frame.referrerPolicy = 'no-referrer';
  frame.srcdoc = `<!doctype html><meta name="referrer" content="no-referrer">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; media-src https://music.163.com https://*.music.126.net; upgrade-insecure-requests">
    <audio preload="none"></audio>`;
  const ready = new Promise(resolve => { frame.onload = resolve; });
  room.append(frame);
  await ready;
  return frame.contentDocument.querySelector('audio');
}

const { icon, esc } = Blog;
const pick = (zh, en) => Blog.lang === 'zh' ? zh : en;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const marker = document.createElement('button');
marker.type = 'button';
marker.id = 'cd-marker';
marker.innerHTML = '<span class="cd-silver" aria-hidden="true"></span>';
marker.setAttribute('aria-haspopup', 'dialog');
document.querySelector('.reading-layout').prepend(marker);

const room = document.createElement('dialog');
room.id = 'cd-room';
const action = (name, glyph) => `<button type="button" data-cd="${name}">${icon(glyph)}</button>`;
room.innerHTML = `
  <header class="cd-header">
    <div class="cd-heading"><i class="cd-silver" aria-hidden="true"></i><span id="cd-title" lang="en">Interlude</span></div>
    <div class="cd-crates">
      <button type="button" data-crate="added" hidden><span lang="en">Collection</span></button>
      <button type="button" data-crate="recent"><span lang="en">Recently Played</span></button>
      <button type="button" data-crate="favorites"><span aria-hidden="true">❤️</span></button>
    </div>
    <div class="cd-tools">
      ${action('wall', 'grid-2x2')}
      <button type="button" data-theme-button></button>
      ${action('close', 'x')}
    </div>
  </header>
  <div class="cd-stage" tabindex="0" role="group"></div>
  <footer class="cd-player">
    <div class="cd-caption" aria-live="polite" aria-atomic="true"><h2></h2><p></p></div>
    <div class="cd-transport">
      ${action('shuffle', 'shuffle')}${action('prev', 'skip-back')}${action('play', 'play')}
      ${action('next', 'skip-forward')}${action('repeat', 'repeat')}
    </div>
    <div class="cd-clock">
      <span>0:00</span><input type="range" min="0" max="1000" value="0" disabled><span>0:00</span>
    </div>
  </footer>
  <div class="cd-message" role="status"></div>`;
room.setAttribute('aria-labelledby', 'cd-title');
document.body.append(room);
const find = s => room.querySelector(s);
const button = name => find('[data-cd="' + name + '"]');
const crates = room.querySelectorAll('[data-crate]');
const stage = find('.cd-stage');
const audio = await createAudio();
const timeline = find('input');
const message = find('.cd-message');
const position = { added: 0, recent: 0, favorites: 0 };
let library, crate = 'recent', wall = false, slots = [], cells = [];
let readerTitle;
let fadeTimer, messageTimer, drag, wheel = 0, lastWheel = 0, wheelLock = 0;
const tracks = () => library[crate];
const current = () => position[crate];
const song = () => tracks()[current()];
const wrap = n => (n % tracks().length + tracks().length) % tracks().length;
const choose = list => list[Math.floor(Math.random() * list.length)];
const isPlaying = () => !audio.paused && !audio.ended;

function label(element, text) {
  element.title = text;
  element.setAttribute('aria-label', text);
}
function glyph(element, name) {
  if (element.dataset.glyph === name) return;
  element.dataset.glyph = name;
  element.innerHTML = icon(name);
  Blog.icons();
}
function repeatControl() {
  const control = button('repeat');
  control.setAttribute('aria-label', pick('单曲循环', 'Repeat track'));
  control.setAttribute('aria-pressed', String(audio.loop));
  control.title = audio.loop
    ? pick('单曲循环中，点击恢复顺序播放', 'Repeating this track. Click to play in order')
    : pick('顺序播放中，点击开启单曲循环', 'Playing in order. Click to repeat this track');
  glyph(control, audio.loop ? 'repeat-1' : 'repeat');
}
function labels() {
  const title = find('#cd-title').textContent;
  label(marker, pick('打开 ' + title, 'Open ' + title));
  if (room.open) {
    if (document.title !== title + ' · Zachy Notes') readerTitle = document.title;
    document.title = title + ' · Zachy Notes';
  }
  const added = find('[data-crate=added]');
  added.hidden = !library?.added?.length;
  added.title = pick('最近收藏', 'Recently Added');
  find('[data-crate=recent]').title = pick('最近在听', 'Recently Played');
  label(find('[data-crate=favorites]'), pick('我喜欢', 'Liked Songs'));
  for (const b of crates) b.setAttribute('aria-pressed', b.dataset.crate === crate);
  label(button('close'), pick('返回书页', 'Back to reading'));
  label(button('shuffle'), pick('随机播放一首', 'Play a random track'));
  label(button('prev'), pick('上一首', 'Previous track'));
  label(button('next'), pick('下一首', 'Next track'));
  repeatControl();
  label(button('wall'), wall ? pick('回到唱片架', 'Show CD shelf') : pick('封面墙', 'Show cover wall'));
  glyph(button('wall'), wall ? 'library' : 'grid-2x2');
  stage.setAttribute('aria-label', wall ? pick('封面墙', 'Cover wall') : pick('唱片轮盘，左右拖动或按方向键选曲', 'Drag or use arrow keys to browse CDs'));
  timeline.setAttribute('aria-label', pick('播放进度', 'Playback position'));
  playbackState();
}

function notice(text = '', duration = 4200) {
  clearTimeout(messageTimer);
  message.textContent = text;
  if (text) messageTimer = setTimeout(() => message.textContent = '', duration);
}
function playbackState() {
  const active = isPlaying();
  const external = library && song().linkOnly;
  const hint = external ? pick('去网易云音乐听', 'Open in NetEase Music')
    : active ? pick('暂停', 'Pause') : pick('播放', 'Play');
  marker.classList.toggle('cd-spinning', active);
  room.classList.toggle('cd-spinning', active);
  label(button('play'), hint);
  glyph(button('play'), external ? 'external-link' : active ? 'pause' : 'play');
  if (slots[current()]) slots[current()].setAttribute('aria-label', hint + ' ' + song().title);
}
const time = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
function clock() {
  const length = Number.isFinite(audio.duration) ? audio.duration : 0;
  const t = length ? audio.currentTime : 0;
  timeline.disabled = !length;
  timeline.value = length ? Math.round(1000 * t / length) : 0;
  timeline.style.setProperty('--elapsed', timeline.value / 10 + '%');
  timeline.setAttribute('aria-valuetext', time(t) + ' / ' + time(length));
  timeline.previousElementSibling.textContent = time(t);
  timeline.nextElementSibling.textContent = time(length);
}
timeline.oninput = () => {
  if (Number.isFinite(audio.duration)) audio.currentTime = audio.duration * timeline.value / 1000;
  clock();
};
audio.ontimeupdate = audio.ondurationchange = audio.onemptied = clock;
audio.onplay = audio.onpause = playbackState;
audio.onwaiting = () => room.classList.add('cd-loading');
audio.onplaying = () => { room.classList.remove('cd-loading'); notice(); };
audio.onended = () => {
  // Native looping normally seeks without firing ended. Ignore late events
  // after a restart or a manual track change, and never advance in loop mode.
  if (!audio.ended) return;
  if (audio.loop) {
    audio.currentTime = 0;
    play();
    return;
  }
  const next = nextPlayable(1);
  if (next !== undefined) select(next, true);
};
function officialURL() { return 'https://music.163.com/song?id=' + song().id; }
audio.onerror = () => {
  room.classList.remove('cd-loading');
  playbackState();
  if (!library || !audio.getAttribute('src')) return;
  notice();
  const link = document.createElement('a');
  link.href = officialURL();
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = pick('暂时无法播放，去网易云音乐听 ↗', 'Unavailable. Open on NetEase Music ↗');
  message.append(link);
};

function play() {
  if (song().linkOnly) return;
  const src = streamURL(song().id);
  if (audio.getAttribute('src') !== src || audio.error) audio.src = src;
  audio.play().catch(error => {
    if (error.name === 'AbortError' || audio.getAttribute('src') !== src) return;
    if (!audio.error) notice(pick('请再点一次播放。', 'Press play to resume.'));
    playbackState();
  });
}
function toggle() {
  if (song().linkOnly) window.open(officialURL(), '_blank', 'noopener,noreferrer');
  else if (isPlaying()) audio.pause();
  else play();
}
function select(index, start) {
  const old = current();
  if (old !== index) slots[old].setAttribute('aria-label', tracks()[old].title);
  position[crate] = index;
  notice();
  if (audio.getAttribute('src') && audio.getAttribute('src') !== streamURL(song().id)) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    room.classList.remove('cd-loading');
  }
  if (wall && !cells.includes(index)) {
    const cell = cells.indexOf(old);
    cells[cell < 0 ? 0 : cell] = index;
  }
  layout();
  find('.cd-caption h2').textContent = song().title;
  find('.cd-caption p').textContent = song().artist;
  if (song().linkOnly) {
    const link = document.createElement('a');
    link.href = officialURL();
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = pick('网易云音乐 ↗', 'NetEase Music ↗');
    find('.cd-caption p').append(' · ',link);
  }
  playbackState();
  if (start) play();
}
function turn(delta, start = isPlaying()) {
  if (library) select(wrap(current() + delta), start);
}
function nextPlayable(step) {
  for (let i=1; i<=tracks().length; i++) {
    const index = wrap(current() + step * i);
    if (!tracks()[index].linkOnly) return index;
  }
}

// Every box has a hinged booklet, an inner tray and a separately rotating disc.
// The same buttons move between shelf and wall, keeping keyboard focus and audio.
function jewel(track, index) {
  const slot = document.createElement('button');
  slot.type = 'button';
  slot.className = 'cd-case';
  slot.setAttribute('aria-label', track.title);
  slot.innerHTML = `
    <span class="cd-box" aria-hidden="true">
      <span class="cd-tray">
        <span class="cd-well">
          <span class="cd-disc cd-silver">
            <span class="cd-ink">
              <span class="cd-inscription">${esc(track.title)}</span>
            </span>
          </span>
          <span class="cd-hub"></span>
        </span>
      </span>
      <span class="cd-spine"><span>${esc(track.album)}</span></span>
      <span class="cd-lid">
        <span class="cd-cover"><img alt="" decoding="async" draggable="false"></span>
        <span class="cd-cover cd-inside"><img alt="" decoding="async" draggable="false"></span>
      </span>
    </span>`;
  slot.onclick = e => {
    if (e.detail && performance.now() < suppressClick) return;
    if (wall) {
      wall = false;
      labels();
      select(index, true);
      stage.focus({ preventScroll: true });
    } else if (index === current()) toggle();
    else select(index, true);
  };
  return slot;
}
function mount() {
  cells = [];
  slots = tracks().map(jewel);
  stage.replaceChildren(...slots);
  labels();
}
function setCrate(key) {
  if (key === crate || !library) return;
  const active = isPlaying();
  crate = key;
  mount();
  select(current(), active);
  if (!reduced.matches) stage.animate([{opacity:.15, transform:'translateY(12px)'}, {opacity:1, transform:'none'}], {duration:450, easing:'ease-out'});
}

function place(index, x, y, scale, yaw, layer) {
  const box = slots[index];
  if (!box.dataset.loaded) {
    for (const img of box.querySelectorAll('img')) img.src = asset('art/' + tracks()[index].id + '.jpg');
    box.dataset.loaded = 'true';
  }
  box.classList.toggle('cd-open', index === current() && !wall);
  box.classList.toggle('cd-chosen', index === current());
  box.classList.add('cd-visible');
  box.removeAttribute('aria-hidden');
  box.tabIndex = wall ? 0 : -1;
  box.style.zIndex = layer;
  box.classList.toggle('cd-right', yaw < 0);
  box.style.setProperty('--yaw', yaw + 'deg');
  box.style.transform = `translate3d(${x}px,${y}px,0) scale(${scale})`;
}
function layout() {
  clearTimeout(fadeTimer);
  if (!room.open || !slots.length) return;
  const w = stage.clientWidth, h = stage.clientHeight;
  const portrait = w < 700 && h > w * .84;
  const size = portrait ? Math.min(w * .68, h * .46)
    : Math.min(w * (w < 620 ? .395 : w < 940 ? .305 : .233), h * .71, 510);
  stage.style.setProperty('--case', size + 'px');
  stage.classList.toggle('cd-wall', wall);
  stage.classList.toggle('cd-vertical', portrait);
  const placed = new Set();
  function show(i, ...args) { placed.add(i); place(i, ...args); }
  if (wall) {
    const gap = Math.min(18, .017 * w);
    const cols = w < 600 ? 3 : w < 950 ? 5 : 7;
    // Keep at least one spare cover for the cross-fade, even on tall tablets.
    const rows = Math.max(1, Math.min(6, Math.floor((tracks().length - 1) / cols), Math.round(cols * h / (w * .87))));
    const count = Math.min(cols * rows, tracks().length);
    const width = Math.min((w * .925 - (cols-1) * gap)/cols, (h * .94 - (rows-1) * gap)/rows/.88);
    cells = cells.slice(0, count);
    for (let n = 0; cells.length < count; n++) {
      const i = wrap(current() + n);
      if (!cells.includes(i)) cells.push(i);
    }
    if (!cells.includes(current())) cells[0] = current();
    cells.forEach((i, n) => {
      const x = (n % cols - (cols - 1) / 2) * (width + gap);
      const y = (Math.floor(n / cols) - (rows - 1) / 2) * (width * .88 + gap);
      show(i, x, y, width / size, 0, 1);
    });
    if (!reduced.matches && !document.hidden && cells.length < slots.length) fadeTimer = setTimeout(exchange, 3100 + Math.random() * 1900);
  } else {
    show(current(), size * .448, 0, 1, -8, 20);
    const free = w / 2 - size;
    const sides = Math.min(Math.floor(slots.length / 2), portrait || w < 620 ? 1 : w < 940 ? 3 : 5);
    for (let n = 1; n <= sides; n++) {
      const x = portrait ? size * .54 + w * .17
        : w < 620 ? size * 1.27
        : size + free * [0, .235, .54, .742, .91, 1.057][n];
      const yaw = [0, 57, 66, 71, 75, 77][n];
      for (const sign of [-1, 1]) {
        const i = wrap(current() + n * sign);
        if (!placed.has(i)) show(i, sign * x, size * .012 * n, .86 - n * .055, -sign * yaw, 15 - n);
      }
    }
  }
  slots.forEach((box, i) => {
    if (placed.has(i)) return;
    box.classList.remove('cd-visible','cd-open','cd-chosen');
    box.setAttribute('aria-hidden', 'true');
    box.tabIndex = -1;
  });
}

// Fade in one new cover at a time. Never displace the playing/hovered CD.
function exchange() {
  const before = choose(cells.filter(i => i !== current() && !slots[i].matches(':hover,:focus')));
  const after = choose(slots.map((_, i) => i).filter(i => !cells.includes(i)));
  if (before !== undefined && after !== undefined) {
    const next = slots[after], old = slots[before];
    next.style.transform = old.style.transform;
    next.style.setProperty('--yaw', '0deg');
    cells[cells.indexOf(before)] = after;
    next.getBoundingClientRect();
  }
  layout();
}

let suppressClick = 0;
stage.onpointerdown = e => {
  if (!library || wall || e.button !== 0 || !e.isPrimary) return;
  drag = { id: e.pointerId, x: e.clientX, sliding: false, start: current(), delta: 0 };
};
stage.onpointermove = e => {
  if (!drag || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.x;
  if (!drag.sliding && Math.abs(dx) < 7) return;
  if (!drag.sliding) {
    stage.setPointerCapture(e.pointerId);
    stage.classList.add('cd-drag');
    drag.sliding = true;
  }
  const step = Math.max(76, stage.clientWidth * .105);
  const delta = Math.round(dx/step);
  if (delta !== drag.delta) {
    drag.delta = delta;
    position[crate] = wrap(drag.start - delta);
    layout();
  }
  stage.style.transform = `translateX(${(dx - step * delta) * .62}px)`;
};
function drop(e) {
  if (drag?.id !== e.pointerId) return;
  if (drag.sliding) {
    const index = current();
    position[crate] = drag.start;
    stage.classList.remove('cd-drag');
    stage.style.transform = '';
    suppressClick = performance.now() + 250;
    select(e.type === 'pointercancel' ? drag.start : index, isPlaying());
  }
  drag = null;
}
stage.onpointerup = stage.onpointercancel = stage.onlostpointercapture = drop;
stage.onpointerleave = () => { if (drag && !drag.sliding) drag = null; };
stage.addEventListener('wheel', e => {
  if (e.ctrlKey || wall || drag) return;
  e.preventDefault();
  const now = performance.now();
  const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  if (now - lastWheel > 160 || Math.sign(delta) !== Math.sign(wheel)) wheel = 0;
  lastWheel = now;
  if (now < wheelLock) return;
  wheel += delta * (e.deltaMode ? 25 : 1);
  if (Math.abs(wheel) >= 45) { turn(Math.sign(wheel)); wheelLock = now + 420; wheel = 0; }
}, {passive: false});

for (const b of crates) b.onclick = () => setCrate(b.dataset.crate);
button('play').onclick = () => { if (library) toggle(); };
for (const [name,step] of [['prev',-1],['next',1]]) {
  button(name).onclick = () => {
    if (library) select(nextPlayable(step) ?? wrap(current()+step), true);
  };
}
button('shuffle').onclick = () => {
  if (!library) return;
  const choices = tracks().map((_,i) => i).filter(i => i !== current() && !tracks()[i].linkOnly);
  if (choices.length) select(choose(choices),true);
  else if (!song().linkOnly) play();
  else notice(pick('这一组请在网易云音乐中收听', 'Open these songs in NetEase Music'));
};
button('repeat').onclick = event => {
  audio.loop = !audio.loop;
  repeatControl();
  notice(audio.loop ? pick('单曲循环', 'Repeat track') : pick('顺序播放', 'Play in order'), 1400);
  // After a pointer click, Space should control playback. Preserve keyboard activation.
  if (event.detail) stage.focus({ preventScroll: true });
};
button('wall').onclick = () => { wall = !wall; labels(); layout(); };
find('[data-theme-button]').onclick = Blog.setTheme;
room.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target === timeline || !library) return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    turn(e.key === 'ArrowRight' ? 1 : -1);
  } else if (e.code === 'Space' && !e.target.closest('button:focus-visible')) {
    e.preventDefault();
    toggle();
  } else if (e.key.toLowerCase() === 't') Blog.setTheme();
});

const musicURL = () => new URL(location.href).searchParams.get('screen') === 'music';
function bookURL() {
  const url = new URL(location.href);
  url.searchParams.delete('screen');
  return url;
}
function showRoom() {
  if (room.open) return;
  const rect = document.querySelector('.reader').getBoundingClientRect();
  room.style.setProperty('--page', [rect.top, innerWidth - rect.right, innerHeight - rect.bottom, rect.left]
    .map(v => Math.max(0, v) + 'px').join(' '));
  document.body.classList.add('cd-reading');
  room.showModal();
  stage.focus({preventScroll:true});
  labels();
  if (library) return layout();
  fetch(asset('collection.json'), {cache:'no-store', credentials:'omit'}).then(r => {
    if (!r.ok) throw Error();
    return r.json();
  }).then(data => {
    library = data;
    if (data.added?.length) crate = 'added';
    for (const key of Object.keys(position)) {
      if (data[key]?.length) position[key] = Math.max(0,data[key].findIndex(t => !t.linkOnly));
    }
    mount();
    select(current(), false);
  }).catch(() => notice(pick('暂时无法打开唱片，请稍后再试。','CDs unavailable. Try again later.')));
}
function hideRoom() {
  clearTimeout(fadeTimer);
  if (readerTitle) document.title = readerTitle;
  document.body.classList.remove('cd-reading');
  room.close();
  marker.focus({preventScroll:true});
}
function leave() {
  if (history.state?.cdReturn) history.back();
  else {
    history.replaceState(history.state, '', bookURL());
    hideRoom();
  }
}
marker.onclick = () => {
  const url = bookURL();
  url.searchParams.set('screen', 'music');
  history.pushState({ ...history.state, cdReturn:true }, '', url);
  showRoom();
};
button('close').onclick = leave;
room.oncancel = e => { e.preventDefault(); leave(); };
// A Back/Forward through our modal must not re-render or re-paginate the article.
window.addEventListener('popstate', e => {
  if (musicURL()) { e.stopImmediatePropagation(); showRoom(); }
  else if (room.open) { e.stopImmediatePropagation(); hideRoom(); }
}, true);
new ResizeObserver(layout).observe(stage);
document.addEventListener('visibilitychange', layout);
reduced.addEventListener('change', layout);
document.addEventListener('blog:render', labels);
Blog.applyTheme();
labels();
if (musicURL()) showRoom();
