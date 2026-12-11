'use strict';
/* Cifras do Louvor — app de cifras e repertórios para ministério de louvor.
   Tudo roda no navegador; os dados ficam no localStorage do aparelho. */

// ============================================================ utilidades
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

// ============================================================ teoria musical
const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const IDX = { C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, 'E#': 5, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11 };
const SUFFIX = '(?:maj|min|dim|aug|sus|add|m|M|º|°|ø|\\+|-|\\d|\\(|\\)|#|b|,|\\.|/(?=\\d))*';
const CHORD_RE = new RegExp('^([A-G])([#b]?)(' + SUFFIX + ')(?:/([A-G])([#b]?))?$');
// tokens que podem aparecer numa linha de acordes sem serem acordes
const FILLER_RE = /^(\|+|:?\|\|?:?|-+|\.+|\/|%|x?\d+x?|\(?\d+x\)?|\(|\)|→|>)$/i;
const SECTION_WORDS = /^\s*(intro(du[cç][aã]o)?|refr[aã]o|coro|verso|estrofe|ponte|pr[eé][- ]?refr[aã]o|final|solo|interl[uú]dio|tag|outro|parte|instrumental)(\s*\d+)?\s*:?\s*$/i;

const stripParens = t => t.replace(/^\(+/, '').replace(/\)+$/, '');
const isChord = t => CHORD_RE.test(t);
function isChordToken(tok) {
  const core = stripParens(tok);
  return core.length > 0 && isChord(core);
}

function isChordLine(line) {
  const toks = line.trim().split(/\s+/);
  if (!toks[0]) return false;
  let chords = 0;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (i === 0 && /:$/.test(t) && toks.length > 1) continue; // "Intro:" seguido de acordes
    if (isChordToken(t)) chords++;
    else if (!FILLER_RE.test(t)) return false;
  }
  return chords > 0;
}

function parseKey(key) {
  const m = String(key || '').trim().match(CHORD_RE);
  if (!m) return null;
  const idx = IDX[m[1] + m[2]];
  const minor = /^m(?!aj)/.test(m[3]);
  return { idx, minor };
}

// tonalidades maiores que costumam usar bemóis: F, Bb, Eb, Ab, Db
function prefersFlats(key, semis) {
  const k = parseKey(key);
  if (!k) return false;
  const target = (k.idx + semis + 120) % 12;
  const major = k.minor ? (target + 3) % 12 : target;
  return [5, 10, 3, 8, 1].includes(major);
}

function transposeNote(note, semis, flats) {
  const i = IDX[note];
  if (i === undefined) return note;
  return (flats ? FLAT : SHARP)[(i + semis + 120) % 12];
}

function transposeChord(tok, semis, flats) {
  if (!semis) return tok;
  const pre = tok.match(/^\(*/)[0];
  const post = tok.match(/\)*$/)[0];
  const core = tok.slice(pre.length, tok.length - post.length);
  const m = core.match(CHORD_RE);
  if (!m) return tok;
  let out = transposeNote(m[1] + m[2], semis, flats) + m[3];
  if (m[4]) out += '/' + transposeNote(m[4] + m[5], semis, flats);
  return pre + out + post;
}

function transposeKey(key, semis, flats) {
  if (!key) return '';
  return transposeChord(key.trim(), semis, flats);
}

const tokens = line => [...line.matchAll(/\S+/g)].map(m => ({ t: m[0], i: m.index }));

// transpõe uma linha de acordes preservando as colunas (para alinhar com a letra)
function transposeLine(line, semis, flats) {
  if (!semis) return line;
  let out = '';
  for (const { t, i } of tokens(line)) {
    const nt = isChordToken(t) ? transposeChord(t, semis, flats) : t;
    if (i > out.length) out = out.padEnd(i, ' ');
    else if (out.length) out += ' ';
    out += nt;
  }
  return out;
}

function detectKey(text) {
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/\t/g, '    ');
    const inl = line.match(/\[([^\]\s]+)\]/);
    if (inl && isChordToken(inl[1])) return stripParens(inl[1]).replace(/[0-9(].*$/, '').replace(/(maj|sus|add|dim|aug|M|º|°|\+|-).*$/, '').split('/')[0];
    if (isChordLine(line)) {
      const first = tokens(line).find(x => isChordToken(x.t));
      if (first) {
        const m = stripParens(first.t).match(CHORD_RE);
        return m[1] + m[2] + (/^m(?!aj)/.test(m[3]) ? 'm' : '');
      }
    }
  }
  return '';
}

// ============================================================ renderização da cifra
function classify(line) {
  if (!line.trim()) return 'blank';
  const br = line.match(/^\s*\[([^\]]+)\]\s*$/);
  if (br) return isChordToken(br[1].trim()) ? 'inline' : 'section';
  if (isChordLine(line)) return 'chords';
  if (SECTION_WORDS.test(line)) return 'section';
  if (/\[([^\]\s]+)\]/.test(line) && [...line.matchAll(/\[([^\]\s]+)\]/g)].some(m => isChordToken(m[1]))) return 'inline';
  return 'lyric';
}

// "[G]Santo, [D]santo" -> ["G      D", "Santo, santo"]
function inlineToPair(line) {
  let chords = '', lyric = '', last = 0, m;
  const re = /\[([^\]\s]+)\]/g;
  while ((m = re.exec(line))) {
    if (!isChordToken(m[1])) continue;
    lyric += line.slice(last, m.index);
    last = re.lastIndex;
    let col = lyric.length;
    if (chords.length && chords.length >= col) { col = chords.length + 1; lyric = lyric.padEnd(col, ' '); }
    chords = chords.padEnd(col, ' ') + m[1];
  }
  lyric += line.slice(last);
  return [chords, lyric];
}

function chordSpan(t) {
  return isChordToken(t) ? `<b class="ch">${esc(t)}</b>` : `<span class="mu">${esc(t)}</span>`;
}

function chordLineHTML(line) {
  let html = '', pos = 0;
  for (const { t, i } of tokens(line)) {
    html += ' '.repeat(Math.max(0, i - pos)) + chordSpan(t);
    pos = i + t.length;
  }
  return html;
}

// acorde + letra em "segmentos" que quebram linha juntos (bom no celular)
function pairHTML(chordLine, lyric) {
  const toks = tokens(chordLine);
  const last = toks.length ? toks[toks.length - 1].i + 1 : 0;
  const L = lyric.padEnd(Math.max(lyric.length, last), ' ');
  const starts = [...new Set([0, ...toks.map(t => t.i)])].sort((a, b) => a - b);
  let html = '<div class="ln pr">';
  starts.forEach((s, k) => {
    const e = k + 1 < starts.length ? starts[k + 1] : L.length;
    const tok = toks.find(t => t.i === s);
    const pieces = (L.slice(s, e).match(/\S*\s*/g) || []).filter(Boolean);
    if (!pieces.length) pieces.push(' ');
    pieces.forEach((p, j) => {
      const c = j === 0 && tok ? chordSpan(tok.t) : '';
      html += `<span class="sg"><span class="c">${c}</span><span class="l">${esc(p)}</span></span>`;
    });
  });
  return html + '</div>';
}

const lyricHTML = l => `<div class="ln">${esc(l)}</div>`;

function renderSong(text, semis, flats, showChords) {
  const lines = String(text || '').replace(/\r/g, '').replace(/\t/g, '    ').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const type = classify(line);
    if (type === 'blank') { out.push('<div class="ln blank"></div>'); continue; }
    if (type === 'section') {
      out.push(`<div class="ln sec">${esc(line.trim().replace(/^\[|\]$/g, '').replace(/:$/, ''))}</div>`);
      continue;
    }
    if (type === 'inline') {
      const [c, l] = inlineToPair(line);
      if (showChords) out.push(l.trim() ? pairHTML(transposeLine(c, semis, flats), l) : `<div class="ln cl">${chordLineHTML(transposeLine(c, semis, flats))}</div>`);
      else if (l.trim()) out.push(lyricHTML(l));
      continue;
    }
    if (type === 'chords') {
      const tl = transposeLine(line, semis, flats);
      const next = lines[i + 1];
      if (next !== undefined && classify(next.replace(/\t/g, '    ')) === 'lyric') {
        i++;
        out.push(showChords ? pairHTML(tl, next) : lyricHTML(next));
      } else if (showChords) {
        out.push(`<div class="ln cl">${chordLineHTML(tl)}</div>`);
      }
      continue;
    }
    out.push(lyricHTML(line));
  }
  // evita várias linhas em branco seguidas (útil no modo só letra)
  return out.join('').replace(/(<div class="ln blank"><\/div>){2,}/g, '<div class="ln blank"></div>');
}

// ============================================================ dados
const DB_KEY = 'cifras.v1';
const PREFS_KEY = 'cifras.prefs';

const EXAMPLE = `[Intro]
G  D/F#  Em  C  (2x)

[Verso 1]
G                 D/F#
Esta é uma música de exemplo
Em               C
Feita só para testar o app
G               D/F#
Troque o tom, aumente a letra
Em          C          D
Veja os acordes acompanhar

[Refrão]
C          G
Cante, toque, louve
D               Em
Com todo o coração
C          G
Cante, toque, louve
D                 G
Esta é só uma canção

[Final]
C  D  G`;

const EXAMPLE_INLINE = `{Formato ChordPro: acordes entre colchetes}
[Verso]
[A]Linha de exemplo [E/G#]com acordes
[F#m]Dentro do [D]texto da letra

[Refrão]
[D]Também [A]funciona
[E]Transpondo [A]junto`;

function seed() {
  const now = Date.now();
  return {
    songs: [
      { id: uid(), title: 'Música de exemplo', artist: 'Ministério de Louvor', key: 'G', bpm: '72', tags: 'exemplo', content: EXAMPLE, tp: 0, createdAt: now, updatedAt: now },
      { id: uid(), title: 'Exemplo em ChordPro', artist: 'Ministério de Louvor', key: 'A', bpm: '', tags: 'exemplo', content: EXAMPLE_INLINE.replace(/^\{.*\}\n/, ''), tp: 0, createdAt: now, updatedAt: now },
    ],
    sets: [],
  };
}

function loadDB() {
  try {
    const d = JSON.parse(localStorage.getItem(DB_KEY));
    if (d && Array.isArray(d.songs)) { d.sets = d.sets || []; return d; }
  } catch (e) { /* ignora */ }
  return seed();
}
let db = loadDB();
const saveDB = () => localStorage.setItem(DB_KEY, JSON.stringify(db));
saveDB();

const prefs = Object.assign(
  { fontSize: 18, theme: 'dark', accidentals: 'auto', showChords: true, scrollSpeed: 3 },
  (() => { try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch (e) { return {}; } })()
);
const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));

const getSong = id => db.songs.find(s => s.id === id);
const getSet = id => db.sets.find(s => s.id === id);
const byTitle = (a, b) => a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' });

function useFlats(song, semis) {
  if (prefs.accidentals === 'flat') return true;
  if (prefs.accidentals === 'sharp') return false;
  if (song.key) return prefersFlats(song.key, semis);
  return /\b[A-G]b/.test(song.content);
}

function applyTheme() {
  document.documentElement.dataset.theme = prefs.theme;
  document.documentElement.style.setProperty('--song-size', prefs.fontSize + 'px');
  $('meta[name="theme-color"]').content = prefs.theme === 'light' ? '#f6f5f2' : '#14161c';
}

// ============================================================ shell / navegação
const view = $('#view');

function setShell({ title, back, actions = '', tab, wide = false, songMode = false }) {
  $('#title').textContent = title;
  document.title = title === 'Cifras do Louvor' ? title : `${title} · Cifras do Louvor`;
  const bb = $('#backBtn');
  bb.hidden = !back;
  bb.onclick = () => { location.hash = back; };
  $('#topActions').innerHTML = actions;
  $('#tabbar').hidden = songMode;
  document.body.classList.toggle('song-mode', songMode);
  view.classList.toggle('wide', wide);
  $$('#tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
}

function route() {
  stopScroll();
  releaseWakeLock();
  $('.controls')?.remove();
  $('.fab')?.remove();
  $('.picker')?.remove();
  const h = location.hash.slice(1) || '/';
  const [path, qs] = h.split('?');
  const q = new URLSearchParams(qs || '');
  const [p0, p1] = path.split('/').filter(Boolean);
  window.scrollTo(0, 0);
  switch (p0) {
    case undefined: return viewSongs();
    case 'song': return viewSong(p1, q);
    case 'edit': return viewEdit(p1);
    case 'new': return viewEdit(null);
    case 'sets': return viewSets();
    case 'set': return viewSet(p1);
    case 'settings': return viewSettings();
    default: location.hash = '#/';
  }
}
window.addEventListener('hashchange', route);

// ============================================================ lista de músicas
function viewSongs() {
  setShell({ title: 'Cifras do Louvor', tab: 'songs' });
  view.innerHTML = `
    <div class="stack">
      <input class="search" id="q" type="search" placeholder="Buscar por título, artista ou trecho da letra…" autocomplete="off">
      <ul class="list" id="songList"></ul>
    </div>`;
  const fab = document.createElement('button');
  fab.className = 'fab'; fab.textContent = '+'; fab.title = 'Nova música';
  fab.onclick = () => { location.hash = '#/new'; };
  document.body.appendChild(fab);

  const input = $('#q');
  input.value = viewSongs.lastQuery || '';
  const draw = () => {
    viewSongs.lastQuery = input.value;
    const q = norm(input.value.trim());
    const songs = db.songs.slice().sort(byTitle).filter(s => !q ||
      norm(s.title).includes(q) || norm(s.artist).includes(q) || norm(s.tags).includes(q) || norm(s.content).includes(q));
    $('#songList').innerHTML = songs.length ? songs.map(s => {
      const flats = useFlats(s, s.tp || 0);
      return `<li><a class="item" href="#/song/${s.id}">
        <div class="info"><div class="t">${esc(s.title)}</div><div class="s">${esc(s.artist || '—')}</div></div>
        ${s.key ? `<span class="badge">${esc(transposeKey(s.key, s.tp || 0, flats))}</span>` : ''}
      </a></li>`;
    }).join('') : `<li class="empty">${db.songs.length ? 'Nenhuma música encontrada.' : 'Nenhuma música ainda. Toque em + para adicionar.'}</li>`;
  };
  input.oninput = draw;
  draw();
}

// ============================================================ visualizar cifra
function viewSong(id, q) {
  const song = getSong(id);
  if (!song) { location.hash = '#/'; return; }
  const setId = q.get('set');
  const set = setId ? getSet(setId) : null;
  const pos = set ? Number(q.get('i') || 0) : -1;
  const item = set ? set.items[pos] : null;
  const back = set ? `#/set/${set.id}` : '#/';
  const getSemis = () => (item ? item.tp || 0 : song.tp || 0);
  const setSemis = v => {
    v = ((v % 12) + 18) % 12 - 6; // mantém entre -6 e +5
    if (item) item.tp = v; else song.tp = v;
    saveDB();
  };

  setShell({
    title: song.title, back, songMode: true,
    actions: `<a class="icon-btn" href="#/edit/${song.id}" title="Editar">✏️</a>`,
  });

  view.innerHTML = `
    <div class="song-head">
      <h2>${esc(song.title)}</h2>
      <div class="meta">
        ${song.artist ? `<span>${esc(song.artist)}</span>` : ''}
        <span id="keyInfo"></span>
        ${song.bpm ? `<span>♩ ${esc(song.bpm)} BPM</span>` : ''}
      </div>
    </div>
    <div class="song" id="songBody"></div>`;

  const keys = song.key ? Array.from({ length: 12 }, (_, k) => k - 6) : [];
  const controls = document.createElement('div');
  controls.className = 'controls';
  controls.innerHTML = `
    <div class="bar">
      <div class="group" title="Tom">
        <button class="icon-btn" data-act="down" aria-label="Meio tom abaixo">−</button>
        ${song.key
          ? `<select class="key" id="keySel" aria-label="Tom">${keys.map(k => `<option value="${k}">${esc(transposeKey(song.key, k, useFlats(song, k)))}</option>`).join('')}</select>`
          : `<span class="lbl" id="semiLbl">Tom</span>`}
        <button class="icon-btn" data-act="up" aria-label="Meio tom acima">+</button>
      </div>
      <div class="group" title="Tamanho da letra">
        <button class="icon-btn" data-act="smaller" aria-label="Diminuir letra">A−</button>
        <button class="icon-btn" data-act="bigger" aria-label="Aumentar letra">A+</button>
      </div>
      <div class="group">
        <button class="icon-btn" data-act="chords" id="chordsBtn" title="Mostrar/ocultar acordes">🎸</button>
      </div>
      <div class="group" title="Rolagem automática">
        <button class="icon-btn" data-act="slower" aria-label="Mais devagar">−</button>
        <button class="icon-btn" data-act="scroll" id="scrollBtn" aria-label="Rolagem automática">▶</button>
        <span class="lbl" id="speedLbl"></span>
        <button class="icon-btn" data-act="faster" aria-label="Mais rápido">+</button>
      </div>
    </div>
    ${set ? `<div class="setnav">
      <button class="btn sm" data-act="prev" ${pos <= 0 ? 'disabled' : ''}>‹ ${pos > 0 ? esc(getSong(set.items[pos - 1].songId)?.title || '') : ''}</button>
      <span class="pos">${pos + 1}/${set.items.length}</span>
      <button class="btn sm" data-act="next" ${pos >= set.items.length - 1 ? 'disabled' : ''}>${pos < set.items.length - 1 ? esc(getSong(set.items[pos + 1].songId)?.title || '') : ''} ›</button>
    </div>` : ''}`;
  document.body.appendChild(controls);

  const draw = () => {
    const semis = getSemis();
    const flats = useFlats(song, semis);
    $('#songBody').innerHTML = renderSong(song.content, semis, flats, prefs.showChords);
    const sel = $('#keySel');
    if (sel) sel.value = String(semis);
    const lbl = $('#semiLbl');
    if (lbl) lbl.textContent = semis ? (semis > 0 ? '+' : '') + semis : 'Tom';
    $('#keyInfo').innerHTML = song.key
      ? (semis ? `Tom: <b>${esc(transposeKey(song.key, semis, flats))}</b> <span class="small">(original ${esc(song.key)})</span>` : `Tom: <b>${esc(song.key)}</b>`)
      : '';
    $('#chordsBtn').classList.toggle('on', prefs.showChords);
    $('#speedLbl').textContent = prefs.scrollSpeed;
  };

  controls.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    switch (b.dataset.act) {
      case 'up': setSemis(getSemis() + 1); break;
      case 'down': setSemis(getSemis() - 1); break;
      case 'bigger': prefs.fontSize = Math.min(40, prefs.fontSize + 2); break;
      case 'smaller': prefs.fontSize = Math.max(10, prefs.fontSize - 2); break;
      case 'chords': prefs.showChords = !prefs.showChords; break;
      case 'faster': prefs.scrollSpeed = Math.min(10, prefs.scrollSpeed + 1); break;
      case 'slower': prefs.scrollSpeed = Math.max(1, prefs.scrollSpeed - 1); break;
      case 'scroll': scrollRAF ? stopScroll() : startScroll(); return;
      case 'prev': location.hash = `#/song/${set.items[pos - 1].songId}?set=${set.id}&i=${pos - 1}`; return;
      case 'next': location.hash = `#/song/${set.items[pos + 1].songId}?set=${set.id}&i=${pos + 1}`; return;
    }
    savePrefs(); applyTheme(); draw();
  });
  const sel = $('#keySel');
  if (sel) sel.onchange = () => { setSemis(Number(sel.value)); draw(); };

  draw();
  requestWakeLock();
}

// ---- rolagem automática
let scrollRAF = null, lastT = 0, acc = 0;
function startScroll() {
  lastT = performance.now(); acc = 0;
  const step = t => {
    const dt = Math.min(0.1, (t - lastT) / 1000);
    lastT = t;
    acc += prefs.scrollSpeed * 10 * dt;
    if (acc >= 1) { const px = Math.floor(acc); acc -= px; window.scrollBy(0, px); }
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) { stopScroll(); return; }
    scrollRAF = requestAnimationFrame(step);
  };
  scrollRAF = requestAnimationFrame(step);
  const b = $('#scrollBtn'); if (b) { b.textContent = '⏸'; b.classList.add('on'); }
}
function stopScroll() {
  if (scrollRAF) cancelAnimationFrame(scrollRAF);
  scrollRAF = null;
  const b = $('#scrollBtn'); if (b) { b.textContent = '▶'; b.classList.remove('on'); }
}

// ---- manter a tela ligada enquanto a cifra está aberta
let wakeLock = null;
async function requestWakeLock() {
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* sem suporte */ }
}
function releaseWakeLock() { wakeLock?.release?.().catch(() => {}); wakeLock = null; }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && location.hash.startsWith('#/song/')) requestWakeLock();
});

// ============================================================ editor
function viewEdit(id) {
  const existing = id ? getSong(id) : null;
  if (id && !existing) { location.hash = '#/'; return; }
  const s = existing || { title: '', artist: '', key: '', bpm: '', tags: '', content: '' };
  setShell({
    title: existing ? 'Editar música' : 'Nova música',
    back: existing ? `#/song/${existing.id}` : '#/',
    tab: 'songs', wide: true,
  });
  view.innerHTML = `
    <form class="stack" id="form">
      <div class="grid2">
        <label class="field">Título<input name="title" required value="${esc(s.title)}" placeholder="Nome da música"></label>
        <label class="field">Artista / ministério<input name="artist" value="${esc(s.artist)}"></label>
      </div>
      <div class="grid3">
        <label class="field">Tom original<input name="key" value="${esc(s.key)}" placeholder="ex.: G, Am, Bb"></label>
        <label class="field">BPM<input name="bpm" inputmode="numeric" value="${esc(s.bpm)}"></label>
        <label class="field">Tags<input name="tags" value="${esc(s.tags)}" placeholder="adoração, ceia…"></label>
      </div>
      <div class="editor-grid">
        <div class="stack">
          <label class="field">Cifra (cole aqui)
            <textarea class="code" name="content" spellcheck="false" placeholder="Cole a cifra aqui…">${esc(s.content)}</textarea>
          </label>
          <div class="help">
            Aceita os dois formatos mais comuns:<br>
            • <b>Acordes em cima da letra</b> (como em sites de cifra) — basta colar.<br>
            • <b>ChordPro</b>: <code>[G]Santo, [D]santo</code><br>
            Seções: <code>[Intro]</code>, <code>[Refrão]</code>, <code>Verso 2:</code> etc.
          </div>
        </div>
        <div class="preview"><div class="muted small" style="margin-bottom:8px">Pré-visualização</div><div class="song" id="pv"></div></div>
      </div>
      <div class="row">
        <button class="btn primary" type="submit">Salvar</button>
        <a class="btn" href="${existing ? `#/song/${existing.id}` : '#/'}" style="text-decoration:none">Cancelar</a>
        <span class="grow"></span>
        ${existing ? '<button class="btn danger" type="button" id="delBtn">Excluir</button>' : ''}
      </div>
    </form>`;

  const form = $('#form');
  const pv = () => {
    const c = form.content.value;
    $('#pv').innerHTML = c.trim() ? renderSong(c, 0, false, true) : '<span class="muted">A cifra aparece aqui.</span>';
  };
  form.content.oninput = pv;
  pv();

  form.onsubmit = e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    for (const k in data) data[k] = data[k].trim ? (k === 'content' ? data[k].replace(/\s+$/, '') : data[k].trim()) : data[k];
    if (!data.key) data.key = detectKey(data.content);
    if (existing) {
      if (existing.key !== data.key) existing.tp = 0;
      Object.assign(existing, data, { updatedAt: Date.now() });
      saveDB(); toast('Música salva');
      location.hash = `#/song/${existing.id}`;
    } else {
      const song = { id: uid(), tp: 0, createdAt: Date.now(), updatedAt: Date.now(), ...data };
      db.songs.push(song);
      saveDB(); toast('Música adicionada');
      location.hash = `#/song/${song.id}`;
    }
  };
  $('#delBtn')?.addEventListener('click', () => {
    const used = db.sets.filter(st => st.items.some(it => it.songId === existing.id));
    const msg = `Excluir "${existing.title}"?` + (used.length ? `\nEla também sai de ${used.length} repertório(s).` : '');
    if (!confirm(msg)) return;
    db.songs = db.songs.filter(x => x.id !== existing.id);
    used.forEach(st => { st.items = st.items.filter(it => it.songId !== existing.id); });
    saveDB(); toast('Música excluída');
    location.hash = '#/';
  });
}

// ============================================================ repertórios
const fmtDate = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) : 'Sem data';

function viewSets() {
  setShell({ title: 'Repertórios', tab: 'sets' });
  const sets = db.sets.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  view.innerHTML = `
    <ul class="list">
      ${sets.length ? sets.map(st => `
        <li><a class="item" href="#/set/${st.id}">
          <div class="info"><div class="t">${esc(st.name || 'Repertório')}</div>
          <div class="s">${esc(fmtDate(st.date))} · ${st.items.length} música(s)</div></div>
          <span class="muted">›</span>
        </a></li>`).join('')
        : '<li class="empty">Nenhum repertório ainda.<br>Crie um para o próximo culto com o botão +.</li>'}
    </ul>`;
  const fab = document.createElement('button');
  fab.className = 'fab'; fab.textContent = '+'; fab.title = 'Novo repertório';
  fab.onclick = () => {
    const today = new Date();
    const sunday = new Date(today); sunday.setDate(today.getDate() + ((7 - today.getDay()) % 7));
    const date = sunday.toISOString().slice(0, 10);
    const st = { id: uid(), name: 'Culto de domingo', date, notes: '', items: [] };
    db.sets.push(st); saveDB();
    location.hash = `#/set/${st.id}`;
  };
  document.body.appendChild(fab);
}

function viewSet(id) {
  const st = getSet(id);
  if (!st) { location.hash = '#/sets'; return; }
  setShell({
    title: st.name || 'Repertório', back: '#/sets', tab: 'sets',
    actions: `<button class="icon-btn" id="shareBtn" title="Compartilhar">📤</button>`,
  });
  view.innerHTML = `
    <div class="stack">
      <div class="grid2">
        <label class="field">Nome<input id="stName" value="${esc(st.name)}"></label>
        <label class="field">Data<input id="stDate" type="date" value="${esc(st.date)}"></label>
      </div>
      <label class="field">Observações (escala, ensaio…)<textarea id="stNotes" rows="2">${esc(st.notes)}</textarea></label>
      <div class="row">
        <button class="btn primary" id="playBtn">▶ Abrir repertório</button>
        <button class="btn" id="addBtn">+ Adicionar música</button>
      </div>
      <ul class="list" id="items"></ul>
      <div class="row"><span class="grow"></span><button class="btn danger sm" id="delSet">Excluir repertório</button></div>
    </div>`;

  const persist = () => { st.name = $('#stName').value.trim(); st.date = $('#stDate').value; st.notes = $('#stNotes').value; saveDB(); $('#title').textContent = st.name || 'Repertório'; };
  ['stName', 'stDate', 'stNotes'].forEach(i => { $('#' + i).oninput = persist; });

  const drawItems = () => {
    st.items = st.items.filter(it => getSong(it.songId));
    $('#items').innerHTML = st.items.length ? st.items.map((it, i) => {
      const s = getSong(it.songId);
      const k = s.key ? transposeKey(s.key, it.tp || 0, useFlats(s, it.tp || 0)) : '';
      return `<li class="item" data-i="${i}">
        <span class="num">${i + 1}</span>
        <div class="info" data-open="${i}"><div class="t">${esc(s.title)}</div><div class="s">${esc(s.artist || '')}</div></div>
        ${k ? `<span class="badge">${esc(k)}</span>` : ''}
        <button class="icon-btn" data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Subir">↑</button>
        <button class="icon-btn" data-down="${i}" ${i === st.items.length - 1 ? 'disabled' : ''} aria-label="Descer">↓</button>
        <button class="icon-btn" data-rm="${i}" aria-label="Remover">✕</button>
      </li>`;
    }).join('') : '<li class="empty">Nenhuma música neste repertório.</li>';
  };
  $('#items').onclick = e => {
    const t = e.target.closest('[data-up],[data-down],[data-rm],[data-open]');
    if (!t) return;
    const d = t.dataset;
    if (d.open !== undefined) { location.hash = `#/song/${st.items[d.open].songId}?set=${st.id}&i=${d.open}`; return; }
    if (d.up !== undefined) { const i = +d.up; [st.items[i - 1], st.items[i]] = [st.items[i], st.items[i - 1]]; }
    if (d.down !== undefined) { const i = +d.down; [st.items[i + 1], st.items[i]] = [st.items[i], st.items[i + 1]]; }
    if (d.rm !== undefined) st.items.splice(+d.rm, 1);
    saveDB(); drawItems();
  };
  $('#playBtn').onclick = () => {
    if (!st.items.length) { toast('Adicione músicas primeiro'); return; }
    location.hash = `#/song/${st.items[0].songId}?set=${st.id}&i=0`;
  };
  $('#addBtn').onclick = () => openPicker(song => {
    st.items.push({ songId: song.id, tp: song.tp || 0 });
    saveDB(); drawItems(); toast(`"${song.title}" adicionada`);
  });
  $('#delSet').onclick = () => {
    if (!confirm(`Excluir o repertório "${st.name}"? As músicas continuam salvas.`)) return;
    db.sets = db.sets.filter(x => x.id !== st.id); saveDB();
    location.hash = '#/sets';
  };
  $('#shareBtn').onclick = async () => {
    const lines = [`${st.name} — ${fmtDate(st.date)}`, ''];
    st.items.forEach((it, i) => {
      const s = getSong(it.songId);
      const k = s.key ? ` (${transposeKey(s.key, it.tp || 0, useFlats(s, it.tp || 0))})` : '';
      lines.push(`${i + 1}. ${s.title}${k}${s.artist ? ' — ' + s.artist : ''}`);
    });
    if (st.notes) lines.push('', st.notes);
    const text = lines.join('\n');
    try {
      if (navigator.share) await navigator.share({ title: st.name, text });
      else { await navigator.clipboard.writeText(text); toast('Lista copiada — cole no WhatsApp'); }
    } catch (e) { /* cancelado */ }
  };
  drawItems();
}

function openPicker(onPick) {
  const el = document.createElement('div');
  el.className = 'picker';
  el.innerHTML = `<div class="sheet">
    <div class="row"><strong class="grow">Adicionar música</strong><button class="icon-btn" data-close aria-label="Fechar">✕</button></div>
    <input class="search" type="search" placeholder="Buscar…" autocomplete="off">
    <ul class="list"></ul>
  </div>`;
  document.body.appendChild(el);
  const input = $('input', el);
  const draw = () => {
    const q = norm(input.value.trim());
    const songs = db.songs.slice().sort(byTitle).filter(s => !q || norm(s.title + ' ' + s.artist).includes(q));
    $('.list', el).innerHTML = songs.map(s => `<li class="item" data-id="${s.id}">
      <div class="info"><div class="t">${esc(s.title)}</div><div class="s">${esc(s.artist || '')}</div></div>
      ${s.key ? `<span class="badge">${esc(transposeKey(s.key, s.tp || 0, useFlats(s, s.tp || 0)))}</span>` : ''}</li>`).join('')
      || '<li class="empty">Nenhuma música.</li>';
  };
  input.oninput = draw;
  el.onclick = e => {
    if (e.target === el || e.target.closest('[data-close]')) { el.remove(); return; }
    const li = e.target.closest('[data-id]');
    if (li) onPick(getSong(li.dataset.id));
  };
  draw();
  input.focus();
}

// ============================================================ ajustes / backup
function viewSettings() {
  setShell({ title: 'Ajustes', tab: 'settings' });
  view.innerHTML = `
    <div class="stack">
      <div class="card stack">
        <h2>Aparência</h2>
        <label class="field">Tema
          <select id="theme"><option value="dark">Escuro (palco)</option><option value="light">Claro</option></select>
        </label>
        <label class="field">Sustenidos ou bemóis ao transpor
          <select id="acc"><option value="auto">Automático pelo tom</option><option value="sharp">Sempre sustenido (♯)</option><option value="flat">Sempre bemol (♭)</option></select>
        </label>
      </div>
      <div class="card stack">
        <h2>Backup e compartilhamento</h2>
        <p class="muted small" style="margin:0">As músicas ficam salvas neste aparelho. Exporte um arquivo para fazer backup ou enviar para outro integrante do ministério, que pode importar no app dele.</p>
        <div class="row">
          <button class="btn primary" id="exp">⬇ Exportar backup</button>
          <label class="btn">⬆ Importar arquivo<input type="file" id="imp" accept=".json,application/json" hidden></label>
        </div>
        <p class="muted small" style="margin:0">${db.songs.length} música(s) · ${db.sets.length} repertório(s)</p>
      </div>
      <p class="muted small" style="text-align:center">Cifras do Louvor · feito para servir 🙏</p>
    </div>`;
  $('#theme').value = prefs.theme;
  $('#acc').value = prefs.accidentals;
  $('#theme').onchange = e => { prefs.theme = e.target.value; savePrefs(); applyTheme(); };
  $('#acc').onchange = e => { prefs.accidentals = e.target.value; savePrefs(); };
  $('#exp').onclick = () => {
    const blob = new Blob([JSON.stringify({ app: 'cifras-do-louvor', version: 1, exportedAt: new Date().toISOString(), ...db }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `cifras-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('#imp').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.songs)) throw new Error('formato');
      let added = 0, updated = 0;
      for (const s of data.songs) {
        if (!s || !s.id || !s.title) continue;
        const cur = getSong(s.id);
        if (!cur) { db.songs.push(s); added++; }
        else if ((s.updatedAt || 0) > (cur.updatedAt || 0)) { Object.assign(cur, s); updated++; }
      }
      for (const st of data.sets || []) {
        if (!st || !st.id) continue;
        const cur = getSet(st.id);
        if (!cur) db.sets.push({ items: [], ...st }); else Object.assign(cur, st);
      }
      saveDB();
      toast(`${added} nova(s), ${updated} atualizada(s)`);
      viewSettings();
    } catch (err) {
      toast('Arquivo inválido');
    }
  };
}

// ============================================================ início
applyTheme();
route();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
