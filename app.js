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
const FILLER_RE = /^(\|+|:?\|\|?:?|-+|\.+|\/|%|x?\d+x?|\(?\s*x?\d+\s*x?\s*\)?|\(|\)|→|->|=>|>|<|\*+|~+|n\.?c\.?|vezes\)?|bis)$/i;
const SECTION_WORDS = /^\s*(intro(du[cç][aã]o)?|refr[aã]o|coro|verso|estrofe|ponte|pr[eé][- ]?refr[aã]o|final|solo|interl[uú]dio|tag|outro|parte|instrumental)(\s*\d+)?\s*:?\s*$/i;

const stripParens = t => t.replace(/^\(+/, '').replace(/\)+$/, '');
const isChord = t => CHORD_RE.test(t);
function isChordToken(tok) {
  const core = stripParens(tok);
  return core.length > 0 && isChord(core);
}

function isChordLine(line) {
  // "[Intro] A E F#m D" (Cifra Club) e anotações entre parênteses "(repete 2x)" não contam
  let s = line.trim().replace(/^\[[^\]]*\]\s*/, '');
  s = s.replace(/\(([^)]*)\)/g, (m, inner) => (isChord(inner.trim()) ? m : ' '));
  const toks = s.trim().split(/\s+/).filter(Boolean);
  if (!toks.length) return false;
  let chords = 0, other = 0;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (i === 0 && /:$/.test(t) && toks.length > 1) continue; // "Intro:" seguido de acordes
    if (isChordToken(t)) chords++;
    else if (!FILLER_RE.test(t)) other++;
  }
  if (!other) return chords > 0;
  // linha quase toda de acordes com uma palavra solta ("A E F#m D repete")
  return chords >= 3 && chords / (chords + other) >= 0.75;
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
  for (const raw of cleanText(text).split('\n')) {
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
// linha de tablatura: "E|---3---|", "e|--0--2--|", "|---5h7---|", "B --3--5--"
const TAB_RE = /^\s*(?:[A-Ga-g][#b]?\s*)?[|:]?[-–—|:0-9hpbrxsv\/\\~^().*=\s]*$/;
function isTabLine(line) {
  const t = line.trim();
  return t.length >= 6 && TAB_RE.test(t) && (t.match(/[-–—]/g) || []).length >= 4 && /[|]|-{3}/.test(t);
}
// o ministério não usa tablatura: tira as linhas de tab, o título "[Tab - Intro]" e o "Parte 1 de 2" do site de cifra
const TAB_HEAD_RE = /^\s*\[?\s*(tab|tablatura|dedilhado|riff)\b[^\]]*\]?\s*:?\s*$/i;
const TAB_PART_RE = /^\s*parte\s+\d+\s+de\s+\d+\s*$/i;
function stripTabs(text) {
  const lines = cleanText(text).split('\n');
  const out = [];
  for (const l of lines) {
    const x = l.replace(/\t/g, '    ');
    if (isTabLine(x)) { // acorde escrito logo em cima da tab também sai
      if (out.length && isChordLine(out[out.length - 1].replace(/\t/g, '    '))) out.pop();
      continue;
    }
    if (TAB_HEAD_RE.test(x) || TAB_PART_RE.test(x)) continue;
    out.push(l);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '');
}
const hasTabs = text => stripTabs(text) !== cleanText(text).replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '');
function classify(line) {
  if (!line.trim()) return 'blank';
  if (isTabLine(line)) return 'tab';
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

// modo simples: "F#m7(11)" -> "F#m", "D7M(9)" -> "D", "E/G#" -> "E", "Bº" -> "B°"
function simplifyChord(tok) {
  // só tira parênteses de fora, como em "(E7)"; o ")" de "F#m7(11)" é do próprio acorde
  const pre = tok.match(/^\(*/)[0];
  const post = ')'.repeat(Math.min(pre.length, tok.match(/\)*$/)[0].length));
  const m = tok.slice(pre.length, tok.length - post.length).match(CHORD_RE);
  if (!m) return tok;
  const suf = m[3];
  const kind = /^(dim|º|°)/.test(suf) ? '°' : (/^(m(?!aj)|min|ø)/.test(suf) ? 'm' : '');
  return pre + m[1] + m[2] + kind + post;
}

let simpleChords = false;
function chordSpan(t) {
  if (!isChordToken(t)) return `<span class="mu">${esc(t)}</span>`;
  return `<b class="ch">${esc(simpleChords ? simplifyChord(t) : t)}</b>`;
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

// texto colado de sites vem com caracteres invisíveis (espaço de largura zero) e espaço "não separável":
// sem limpar, "​Am  F7M" não é reconhecida como linha de acordes
const cleanText = t => String(t || '').replace(/\r/g, '').replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, '').replace(/[\u00A0\u2007\u202F]/g, ' ');
function renderSong(text, semis, flats, showChords, simple = prefs.simple) {
  simpleChords = !!simple;
  const lines = stripTabs(text).replace(/\t/g, '    ').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const type = classify(line);
    if (type === 'blank') { out.push('<div class="ln blank"></div>'); continue; }
    if (type === 'tab') continue;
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
  { fontSize: 18, theme: 'dark', palette: 'azul', accidentals: 'auto', showChords: true, simple: false, scrollSpeed: 3 },
  (() => { try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch (e) { return {}; } })()
);
const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));

const getSong = id => db.songs.find(s => s.id === id);
const getSet = id => db.sets.find(s => s.id === id);
const isSetMinister = st => !!(st && st.remote && (st.mine || []).includes('Ministrante'));
const canEditSet = st => !!st && (!st.remote || isLeader() || isSetMinister(st));
const saveSetCloud = st => (isLeader() ? cloudSaveSet(st) : cloudSaveSetSongs(st));
const byTitle = (a, b) => a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base' });

function useFlats(song, semis) {
  if (prefs.accidentals === 'flat') return true;
  if (prefs.accidentals === 'sharp') return false;
  if (song.key) return prefersFlats(song.key, semis);
  return /\b[A-G]b/.test(song.content);
}

const PALETTES = [
  ['azul', 'Azul noite'], ['roxo', 'Roxo'], ['verde', 'Verde'], ['vinho', 'Vinho'], ['ambar', 'Âmbar (antigo)'],
];
function applyTheme() {
  const root = document.documentElement;
  root.dataset.theme = prefs.theme;
  root.dataset.palette = prefs.palette || 'azul';
  root.style.setProperty('--song-size', prefs.fontSize + 'px');
  $('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--bg').trim() || '#14161c';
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
  document.body.style.paddingBottom = '';
  view.classList.toggle('wide', wide);
  $$('#tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
}

// música salva sem tom: usa o primeiro acorde (sem isso não dá para mostrar o tom do capotraste)
const fillKeys = () => db.songs.forEach(s => { if (!s.key) s.key = detectKey(s.content || ''); });

function route() {
  fillKeys();
  stopScroll();
  metroStop();
  cleanupPrint();
  releaseWakeLock();
  $('.controls')?.remove();
  $('.fab')?.remove();
  $('.picker')?.remove();
  leaveStage();
  const h = location.hash.slice(1) || '/';
  const [path, qs] = h.split('?');
  const q = new URLSearchParams(qs || '');
  const [p0, p1] = path.split('/').filter(Boolean);
  window.scrollTo(0, 0);
  if (cloud.user && cloud.firstAccess && cloud.sb) return viewFirstAccess();
  if (cloud.user && cloud.needBirth) return viewBirth();
  if (needProfile() || p0 === 'perfil') return viewProfile();
  switch (p0) {
    case undefined: return profile() === 'Ministrante' ? viewMinister() : viewHome();
    case 'songs': return viewSongs();
    case 'song': return viewSong(p1, q);
    case 'palco': return viewStage(q);
    case 'edit': return viewEdit(p1);
    case 'new': return viewEdit(null);
    case 'sets': return viewSets();
    case 'set': return viewSet(p1);
    case 'settings': return viewSettings();
    case 'conta': return viewAccount();
    case 'ausencias': return viewAbsences();
    default: location.hash = '#/';
  }
}
window.addEventListener('hashchange', route);

// iPhone: depois que o teclado fecha, o Safari às vezes deixa a página deslocada — o menu de baixo some
// e não dá para rolar até o fim. Força o navegador a recalcular a tela quando o teclado fecha.
const fixViewport = () => setTimeout(() => {
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return; // ainda digitando
  window.scrollTo(window.scrollX, window.scrollY);
  document.body.style.minHeight = '100.1%';
  requestAnimationFrame(() => { document.body.style.minHeight = ''; });
}, 120);
document.addEventListener('focusout', fixViewport);
if (window.visualViewport) {
  let vh = visualViewport.height;
  visualViewport.addEventListener('resize', () => { if (visualViewport.height > vh + 80) fixViewport(); vh = visualViewport.height; });
}

// ============================================================ início: versículo do dia + próxima escala
// Bíblia Portuguesa Mundial (domínio público), via bible-api.com
const VERSES = [
  'PSA 100:1-2', 'JHN 4:24', 'PSA 95:1-2', 'COL 3:16', 'PSA 23:1', 'PHP 4:4', 'PSA 96:1-2', 'ISA 40:31',
  'PSA 150:6', 'ROM 12:1', 'PSA 34:1', 'HEB 13:15', 'PSA 103:1-2', 'LAM 3:22-23', 'PSA 118:24', 'EPH 5:19-20',
  'PSA 121:1-2', 'ZEP 3:17', 'PSA 46:1', 'PHP 4:13', 'PSA 46:10', 'JOS 1:9', 'PSA 27:1', 'PRO 3:5-6',
  'PSA 37:5', 'MAT 6:33', 'PSA 63:3-4', 'ISA 41:10', 'PSA 84:10', 'JER 29:11', 'PSA 89:1', 'NEH 8:10',
  'PSA 92:1-2', '1TH 5:16-18', 'PSA 98:1', 'COL 3:23', 'PSA 105:1-2', 'ROM 8:28', 'PSA 107:1', 'MAT 11:28',
  'PSA 113:3', 'ISA 26:3', 'PSA 136:1', '2CO 12:9', 'PSA 145:3', 'ROM 12:12', 'PSA 147:1', 'JAS 4:8',
  'PSA 149:1', '1PE 2:9', 'PSA 19:14', '1PE 5:7', 'PSA 16:11', 'REV 4:11', 'PSA 33:1-3', 'HAB 3:18',
  'PSA 40:3', 'MIC 6:8', 'PSA 51:10', 'ZEC 4:6', 'PSA 57:7', 'EXO 15:2', 'PSA 66:1-2', '1CH 16:23',
  'PSA 71:23', 'ROM 11:36', 'PSA 86:12', 'HEB 13:8', 'PSA 119:105', 'ISA 43:2', 'PSA 139:23-24', 'MAT 5:16',
  'PSA 30:11-12', '1CO 10:31', 'PSA 28:7', 'REV 5:12', 'PSA 8:1', 'EPH 3:20', 'PSA 9:1-2', 'JHN 15:5',
  'PSA 31:24', 'ROM 15:13', 'PSA 62:1-2', 'PSA 145:18', 'PSA 73:26', '2CO 5:17', 'PSA 91:1-2', 'MAT 18:20',
  'PSA 115:1', 'JAS 1:17', 'PSA 138:1-2', '1JN 4:19', 'PSA 42:1-2', 'ISA 6:3', 'PSA 29:2', 'DEU 31:8',
];
const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// os textos ficam em verses.js (gerado a partir desta lista), então funciona sem internet
async function verseOfDay() {
  const list = window.VERSES_PT || [];
  if (!list.length) return null;
  const now = new Date();
  const day = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 864e5);
  return list[(day + now.getFullYear()) % list.length]; // todos veem o mesmo versículo no mesmo dia
}

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const fmtTime = iso => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const fmtDay = iso => cap(new Date(iso).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }));
const fmtShort = iso => new Date(iso).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
function daysUntil(dateStr) {
  const a = new Date(localDate() + 'T00:00:00'), b = new Date(localDate(new Date(dateStr)) + 'T00:00:00');
  const n = Math.round((b - a) / 864e5);
  return n <= 0 ? 'Hoje' : n === 1 ? 'Amanhã' : `Em ${n} dias`;
}

// ============================================================ perfil: quem tem mais de uma função escolhe ao abrir o app
// a última escolha fica salva no aparelho; troca pelo "Trocar" no Início
const PROFILE_KEY = 'cifras.profile';
const PROFILE_INFO = {
  Ministrante: ['🎤', 'Monta o repertório e conduz o culto'],
  'Backing vocal': ['🎙️', 'Letras grandes, sem cifra'],
  'Violão': ['🎸', 'Cifras no tom do culto, com capotraste'],
  Teclado: ['🎹', 'Cifras no tom do culto'],
  Baixo: ['🎸', 'Cifras no tom do culto'],
  Guitarra: ['🎸', 'Cifras no tom do culto, com capotraste'],
  Bateria: ['🥁', 'Letra, BPM e metrônomo'],
  Sonoplastia: ['🎚️', 'Ordem das músicas e letras'],
};
const LYRICS_ONLY = ['Backing vocal', 'Bateria', 'Sonoplastia'];
const pIcon = f => (PROFILE_INFO[f] || ['🎵'])[0];
function profile() {
  const f = inMinistry() ? cloud.functions || [] : [];
  if (f.length <= 1) return f[0] || null;
  const p = localStorage.getItem(PROFILE_KEY);
  return f.includes(p) ? p : null;
}
const needProfile = () => inMinistry() && (cloud.functions || []).length > 1 && !profile();
function setProfile(p) {
  localStorage.setItem(PROFILE_KEY, p);
  prefs.showChords = !LYRICS_ONLY.includes(p); // vocal e bateria abrem só com a letra (dá para ligar a cifra na música)
  savePrefs();
}
function profileLine() {
  const p = profile();
  if (!p) return '';
  return `<div class="profile-line"><span>${pIcon(p)} Perfil: <b>${esc(p)}</b></span>
    ${(cloud.functions || []).length > 1 ? '<a class="link-btn" href="#/perfil">Trocar</a>' : ''}</div>`;
}

function viewProfile() {
  if ((cloud.functions || []).length < 2 || !inMinistry()) { location.hash = '#/'; return; }
  setShell({ title: 'Escolha o perfil', tab: 'home' });
  const first = needProfile();
  $('#tabbar').hidden = first; // na abertura, só segue depois de escolher
  const cur = profile();
  const name = (cloud.user?.name || '').split(' ')[0];
  view.innerHTML = `
    <div class="stack narrow">
      <p class="greet">Olá${name ? `, <b>${esc(name)}</b>` : ''}!</p>
      <p class="muted" style="margin:0">Você tem mais de uma função no ministério. Como vai usar o app agora?</p>
      <div class="profiles">${cloud.functions.map(f => `
        <button class="profile-btn${f === cur ? ' on' : ''}" data-p="${esc(f)}">
          <span class="p-ic">${pIcon(f)}</span>
          <span class="p-tx"><b>${esc(f)}</b><span class="muted small">${esc((PROFILE_INFO[f] || ['', ''])[1])}</span></span>
          <span class="p-go">›</span>
        </button>`).join('')}</div>
      <p class="muted small" style="margin:0;text-align:center">Dá para trocar depois, no Início.</p>
    </div>`;
  $('.profiles').onclick = e => {
    const b = e.target.closest('[data-p]');
    if (!b) return;
    setProfile(b.dataset.p);
    toast(`Perfil: ${b.dataset.p}`);
    if (location.hash === '#/' || location.hash === '') route(); else location.hash = '#/';
  };
}

// ---------------------------------------------------------------- aniversários e ausências (Início)
const homeExtras = () => (inMinistry() && cloud.sb ? `<div id="bdayBox"></div>
  <a class="banner" href="#/ausencias">📅 Dias em que não posso servir <span>›</span></a>` : '');
function drawBirthdays() {
  const box = $('#bdayBox');
  if (!box) return;
  const show = list => {
    if (!$('#bdayBox')) return;
    const today = localDate();
    box.innerHTML = list.length ? `<div class="card bday"><div class="muted small">🎂 Aniversários</div>
      ${list.map(b => `<div class="b-row${b.day === today ? ' today' : ''}"><b>${esc(b.name)}</b>
        <span class="muted small">${b.day === today ? 'Hoje! 🎉' : esc(fmtShort(b.day + 'T12:00:00'))}</span></div>`).join('')}</div>` : '';
  };
  try { const c = JSON.parse(localStorage.getItem('cifras.bdays')); if (c?.on === localDate()) return show(c.list); } catch (e) { /* ignora */ }
  cloudBirthdays(7).then(list => { localStorage.setItem('cifras.bdays', JSON.stringify({ on: localDate(), list })); show(list); }).catch(() => {});
}

async function viewAbsences() {
  setShell({ title: 'Não posso servir', back: '#/', tab: 'home' });
  if (!inMinistry() || !cloud.sb) { location.hash = '#/'; return; }
  view.innerHTML = '<p class="muted">Carregando…</p>';
  let roster, list;
  try { [roster, list] = await Promise.all([cloudRoster(), cloudAbsences()]); }
  catch (err) { view.innerHTML = `<p class="msg err">${esc(cloudError(err))}</p>`; return; }
  const lead = isLeader();
  const me = roster.find(r => r.user_id === cloud.user.id);
  const mine = list.filter(a => lead || a.roster_id === me?.id);
  view.innerHTML = `
    <div class="stack narrow">
      <p class="muted" style="margin:0">Marque os dias em que você <b>não pode</b> servir (viagem, trabalho…). O líder vê na hora de montar a escala.</p>
      ${me || lead ? `<div class="card stack">
        ${lead ? `<label class="field">Quem<select id="abWho">${roster.map(r => `<option value="${r.id}" ${r.id === me?.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>` : ''}
        <label class="field">Dia<input type="date" id="abDay" min="${localDate()}"></label>
        <label class="field">Motivo (opcional)<input id="abNote" maxlength="80" placeholder="Ex.: viagem"></label>
        <p class="msg" id="abMsg"></p>
        <button class="btn primary" id="abAdd">Adicionar</button>
      </div>` : '<p class="msg err">Seu nome ainda não está ligado à lista da equipe. Fale com o líder.</p>'}
      <h2 style="margin:8px 0 0">${lead ? 'Ausências da equipe' : 'Seus dias marcados'}</h2>
      <ul class="list">${mine.length ? mine.map(a => `<li class="item">
        <div class="info"><div class="t">${esc(cap(fmtDay(a.day + 'T12:00:00')))}</div>
        <div class="s">${lead ? esc(a.roster?.name || '') : ''}${lead && a.note ? ' · ' : ''}${esc(a.note || '')}</div></div>
        <button class="icon-btn" data-del="${a.id}" aria-label="Remover">✕</button></li>`).join('')
        : '<li class="empty">Nenhum dia marcado.</li>'}</ul>
    </div>`;
  $('#abAdd')?.addEventListener('click', e => busy(e.target, $('#abMsg'), async () => {
    const day = $('#abDay').value;
    if (!day) throw Object.assign(new Error('Escolha o dia.'), { friendly: true });
    await cloudAddAbsence(lead ? $('#abWho').value : me.id, day, $('#abNote').value.trim());
    const scaled = db.sets.find(x => x.remote && x.date === day && (x.mine || []).length);
    toast(scaled ? 'Marcado. Você já está escalado nesse dia: avise na escala que não pode.' : 'Dia marcado');
    viewAbsences();
  }));
  view.querySelector('.list').onclick = async e => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    await busy(b, null, async () => { await cloudDelAbsence(b.dataset.del); viewAbsences(); });
  };
}

// ---------------------------------------------------------------- histórico das músicas
function songHistory(songId) {
  const today = localDate();
  const dates = db.sets.filter(s => s.date && s.date <= today && (!inMinistry() || s.remote) && s.items.some(it => it.songId === songId))
    .map(s => s.date).sort();
  const last = dates[dates.length - 1] || null;
  const d90 = localDate(new Date(Date.now() - 90 * 864e5));
  return { last, days: last ? Math.round((Date.parse(today) - Date.parse(last)) / 864e5) : null, n90: dates.filter(d => d >= d90).length };
}
function historyLabel(h) {
  if (!h.last) return 'nunca tocada';
  const ago = h.days === 0 ? 'tocada hoje' : h.days === 1 ? 'tocada ontem' : h.days < 14 ? `tocada há ${h.days} dias`
    : h.days < 60 ? `tocada há ${Math.round(h.days / 7)} semanas` : `tocada há ${Math.round(h.days / 30)} meses`;
  return ago + (h.n90 > 1 ? ` · ${h.n90}x em 3 meses` : '');
}

// ---------------------------------------------------------------- tela de quem ministra
const setTime = st => new Date(st.startsAt || st.date + 'T12:00:00').getTime();
const songKey = (s, tp) => (s.key ? transposeKey(s.key, tp || 0, useFlats(s, tp || 0)) : '');

// ---------------------------------------------------------------- tom de cada ministro
const mkeysOf = songId => (db.mkeys || []).filter(x => x.song === songId).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
const ministerKey = (songId, rosterId) => ((db.mkeys || []).find(x => x.song === songId && x.roster === rosterId) || {}).key || '';
function semisTo(song, key) { // semitons do tom original até "key" (entre -6 e +5)
  const a = parseKey(song.key), b = parseKey(key);
  if (!a || !b) return null;
  return (((b.idx - a.idx) % 12) + 18) % 12 - 6;
}
// quem ministra o culto: o primeiro Ministrante da escala; sem escala ainda, quem está montando (se ministra)
function setMinisterOf(team) {
  const p = (team || []).find(x => x.rosterId && x.status !== 'declined' && x.functions.includes('Ministrante'));
  if (p) return { roster: p.rosterId, name: p.name };
  if (cloud.myRoster && (cloud.functions || []).includes('Ministrante')) return { roster: cloud.myRoster, name: cloud.myName || 'você' };
  return null;
}
// guarda o tom escolhido no culto como o tom desse ministro (aprende sozinho)
function learnMinisterKey(min, it) {
  if (!min || !cloud.sb || !inMinistry()) return Promise.resolve(false);
  const s = getSong(it.songId);
  if (!s || !s.remote || !s.key) return Promise.resolve(false);
  const k = transposeKey(s.key, it.tp || 0, useFlats(s, it.tp || 0));
  const old = ministerKey(s.id, min.roster);
  if (old === k) return Promise.resolve(false);
  // já tinha um tom guardado: pergunta se a troca é só para este culto
  if (old && !confirm(`Guardar ${k} como o tom de ${min.name} em "${s.title}"?\n\nOK: sim, daqui pra frente\nCancelar: só neste culto (o tom guardado continua ${old})`)) return Promise.resolve(false);
  return cloudSetMinisterKey(s.id, min.roster, min.name, k).then(() => true).catch(() => false);
}

const APP_URL = 'https://ivopires77.github.io/cifras-do-louvor/';
function setShareText(st, team) {
  const lines = [`*${st.name}* — ${cap(fmtDay(st.startsAt || st.date + 'T12:00:00'))}`];
  const times = [
    st.startsAt ? `⛪ Culto ${fmtTime(st.startsAt)}` : '',
    st.arrivalAt ? `🕐 Chegada ${fmtTime(st.arrivalAt)}` : '',
    st.rehearsalAt ? `🎤 Ensaio ${fmtShort(st.rehearsalAt)} ${fmtTime(st.rehearsalAt)}` : '',
  ].filter(Boolean);
  if (times.length) lines.push(times.join(' · '));
  if (st.items.length) lines.push('', '🎵 *Repertório*');
  st.items.forEach((it, i) => {
    const s = getSong(it.songId);
    if (!s) return;
    const k = songKey(s, it.tp);
    lines.push(`${i + 1}. ${s.title}${k ? ` (${k})` : ''}${s.artist ? ' — ' + s.artist : ''}`);
    if (it.note) lines.push(`   📝 ${it.note}`);
    if (st.remote && s.remote) lines.push(`   🎸 Cifra: ${APP_URL}#/song/${s.id}?set=${st.id}&i=${i}`);
    if (listenLink(s)) lines.push(`   ${listenIcon(listenLink(s))} ${listenLink(s)}`);
  });
  const people = (team || []).filter(p => p.status !== 'declined');
  if (people.length) {
    lines.push('', '🎶 *Escala*');
    for (const f of FUNCTIONS) {
      const names = people.filter(p => p.functions.includes(f)).map(p => p.name);
      if (names.length) lines.push(`${pIcon(f)} ${f}: ${names.join(', ')}`);
    }
  }
  if (st.notes) lines.push('', st.notes);
  const auto = st.youtube ? '' : setPlaylist(st).url;
  if (st.youtube || auto) lines.push('', `▶️ Playlist: ${st.youtube || auto}`);
  if (st.remote) lines.push('', `📱 No app: ${APP_URL}#/set/${st.id}`);
  if ((st.message || '').trim()) lines.push('', `📌 *Observação:* ${st.message.trim()}`);
  return lines.join('\n');
}
const whatsUrl = text => 'https://wa.me/?text=' + encodeURIComponent(text);
async function shareSet(st, team) {
  const text = setShareText(st, team);
  try {
    if (navigator.share) await navigator.share({ title: st.name, text });
    else { await navigator.clipboard.writeText(text); toast('Lista copiada — cole no WhatsApp'); }
  } catch (e) { /* cancelado */ }
}

function viewMinister() {
  setShell({ title: 'Ministrar', tab: 'home' });
  const h = new Date().getHours();
  const hello = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  const first = (cloud.user?.name || '').split(' ')[0];
  view.innerHTML = `
    <div class="stack narrow">
      <p class="greet">${hello}${first ? `, <b>${esc(first)}</b>` : ''}!</p>
      ${profileLine()}
      <face-id></face-id>
      <div id="minBox"></div>
      <div class="card verse" id="verseCard">
        <div class="row"><span class="muted small grow">📖 Versículo do dia</span><button class="link-btn" id="shareVerse" hidden>Compartilhar</button></div>
        <p class="v-text muted">Carregando…</p>
      </div>
      ${homeExtras()}
    </div>`;
  drawVerse();
  drawBirthdays();
  drawMinister();
  // o app pode ter ficado aberto em segundo plano: busca o repertório atualizado
  if (cloud.sb && Date.now() - (cloud.lastSync || 0) > 60e3) {
    syncSongs().then(() => { if ($('#minBox')) drawMinister(); }).catch(() => {});
  }
}

function drawMinister() {
  const box = $('#minBox');
  if (!box) return;
  const since = Date.now() - 3 * 3600e3; // inclui o culto que está acontecendo
  const mine = db.sets.filter(st => isSetMinister(st) && setTime(st) >= since).sort((a, b) => setTime(a) - setTime(b));
  if (!mine.length) {
    box.innerHTML = `<div class="card"><div class="muted small">🎤 Ministração</div>
      <p style="margin:8px 0 0">Você não está escalado para ministrar nos próximos cultos.</p>
      <p class="muted small" style="margin:6px 0 0">Quando o líder te escalar como Ministrante, o culto aparece aqui para você montar o repertório.</p></div>
      <div id="nextBox" style="margin-top:12px"></div>`;
    drawNext();
    return;
  }
  const st = mine[0];
  const items = st.items.filter(it => getSong(it.songId));
  const when = st.startsAt || st.date + 'T12:00:00';
  box.innerHTML = `
    <div class="card next scaled">
      <div class="row"><span class="muted small grow">🎤 Você ministra</span><span class="countdown">${daysUntil(when)}</span></div>
      <h2 class="n-date">${esc(fmtDay(when))}${st.startsAt ? ' · ' + fmtTime(st.startsAt) : ''}</h2>
      <div class="muted">${esc(st.name)}</div>
      <div class="n-times">
        ${st.arrivalAt ? `<span>🕐 Chegada <b>${fmtTime(st.arrivalAt)}</b></span>` : ''}
        ${st.rehearsalAt ? `<span>🎤 Ensaio <b>${esc(fmtShort(st.rehearsalAt))} ${fmtTime(st.rehearsalAt)}</b></span>` : ''}
      </div>
      <div class="prep" id="prep"></div>
      <div class="muted small" style="margin:14px 0 6px">🎵 Repertório${items.length ? ` · ${items.length} música(s)` : ''}</div>
      ${items.length ? `<ol class="m-list">${items.map((it, i) => {
        const s = getSong(it.songId);
        const k = songKey(s, it.tp);
        return `<li data-open="${st.items.indexOf(it)}"><span class="num">${i + 1}</span>
          <span class="grow"><b>${esc(s.title)}</b>${s.bpm ? `<span class="muted small"> · ${esc(s.bpm)} bpm</span>` : ''}</span>
          ${k ? `<span class="badge">${esc(k)}</span>` : ''}</li>`;
      }).join('')}</ol>`
        : '<p class="muted" style="margin:0">Nenhuma música ainda. Monte o repertório para a equipe poder ensaiar.</p>'}
      ${st.notes ? `<div class="m-notes"><div class="muted small">📝 Roteiro</div><div>${esc(st.notes).replace(/\n/g, '<br>')}</div></div>` : ''}
      <div class="row" style="margin-top:12px">
        <a class="btn ${items.length ? '' : 'primary'} grow" href="#/set/${st.id}">✏️ ${items.length ? 'Editar repertório' : 'Montar repertório'}</a>
        ${items.length ? `<a class="btn primary grow" href="#/palco?set=${st.id}&i=${st.items.indexOf(items[0])}">🎤 Palco</a>` : ''}
      </div>
      ${items.length ? `<div class="row" style="margin-top:8px">
        <button class="btn grow" id="minShare">📤 Enviar lista</button>
        ${st.youtube ? `<a class="btn grow" href="${esc(st.youtube)}" target="_blank" rel="noopener">▶️ Playlist</a>` : ''}
      </div>` : ''}
      <div class="team" id="minTeam"><div class="muted small" style="margin:12px 0 0">Carregando equipe…</div></div>
    </div>
    ${mine.length > 1 ? `<div class="card"><div class="muted small">Próximos cultos em que você ministra</div>
      ${mine.slice(1).map(o => `<a class="m-other" href="#/set/${o.id}"><b>${esc(fmtShort(o.startsAt || o.date + 'T12:00:00'))}</b>
        <span class="muted small">${esc(o.name)} · ${o.items.length ? o.items.length + ' música(s)' : 'sem músicas'}</span><span class="p-go">›</span></a>`).join('')}
    </div>` : ''}`;
  $('.m-list', box)?.addEventListener('click', e => {
    const li = e.target.closest('[data-open]');
    if (li) location.hash = `#/song/${st.items[li.dataset.open].songId}?set=${st.id}&i=${li.dataset.open}`;
  });
  $('#minShare')?.addEventListener('click', () => shareAndMark(st));
  drawPrep(st, items, null);
  $('#prep').onclick = e => {
    const b = e.target.closest('[data-do]');
    if (!b) return;
    const act = b.dataset.do;
    if (act === 'songs') location.hash = `#/set/${st.id}`;
    if (act === 'times') openTimes(st);
    if (act === 'ready') notifyReady(st, b).then(() => drawMinister());
  };
  drawPushCard(box);
  cloudEventTeam(st.id).then(team => {
    drawPrep(st, items, team);
    const el = $('#minTeam');
    if (!el) return;
    const ok = team.filter(p => p.status === 'confirmed').length;
    const no = team.filter(p => p.status === 'declined').length;
    el.innerHTML = `<div class="muted small" style="margin:14px 0 4px">🎶 Equipe · ${ok} de ${team.length} confirmaram${no ? ` · <b class="no-txt">${no} não pode${no > 1 ? 'm' : ''}</b>` : ''}</div>
      ${team.map(p => `<div class="t-row${p.me ? ' me' : ''}">
        <span class="t-st ${p.status}">${p.status === 'confirmed' ? '✓' : p.status === 'declined' ? '✕' : '•'}</span>
        <b>${esc(p.name)}</b><span class="muted small">${esc(p.functions.join(' · '))}</span></div>`).join('')}`;
  }).catch(() => { const el = $('#minTeam'); if (el) el.innerHTML = ''; });
}

// ---------------------------------------------------------------- aviso "repertório pronto"
const readyLabel = st => st.readyAt ? `avisada ${fmtShort(st.readyAt)} às ${fmtTime(st.readyAt)}` : '';
async function notifyReady(st, btn, before) {
  if (!st.items.length) { toast('Adicione músicas primeiro'); return; }
  if (st.readyAt && !confirm('A equipe já foi avisada. Avisar de novo (por exemplo, porque o repertório mudou)?')) return;
  await busy(btn, null, async () => {
    if (before) await before(); // grava o que ainda não foi salvo antes de avisar
    const r = await cloudNotifyReady(st.id);
    st.readyAt = new Date().toISOString(); saveDB();
    toast(r.people ? `Equipe avisada: ${r.delivered} de ${r.people} receberam no celular` : 'Ninguém da equipe para avisar ainda — monte a escala');
  });
}

// ---------------------------------------------------------------- preparação do culto (checklist de quem ministra)
const SENT_KEY = 'cifras.sentList';
const sentList = () => { try { return JSON.parse(localStorage.getItem(SENT_KEY)) || {}; } catch (e) { return {}; } };
async function shareAndMark(st) {
  await shareSet(st);
  const m = sentList(); m[st.id] = Date.now(); localStorage.setItem(SENT_KEY, JSON.stringify(m));
  if ($('#prep')) drawMinister();
}

function drawPrep(st, items, team) {
  const el = $('#prep');
  if (!el) return;
  const ok = team ? team.filter(p => p.status === 'confirmed').length : 0;
  const steps = [
    { done: items.length > 0, label: 'Montar repertório', info: items.length ? `${items.length} música(s)` : 'nenhuma música ainda', act: 'songs', btn: items.length ? 'Editar' : 'Montar' },
    { done: !!st.rehearsalAt, label: 'Marcar ensaio', info: st.rehearsalAt ? `${fmtShort(st.rehearsalAt)} às ${fmtTime(st.rehearsalAt)}` : 'sem data', act: 'times', btn: st.rehearsalAt ? 'Mudar' : 'Marcar' },
    { done: !!st.arrivalAt, label: 'Chegada na igreja', info: st.arrivalAt ? `às ${fmtTime(st.arrivalAt)}` : 'sem horário', act: 'times', btn: st.arrivalAt ? 'Mudar' : 'Definir' },
    { done: !!st.readyAt, label: 'Avisar a equipe que está pronto', info: st.readyAt ? readyLabel(st) : 'aviso no celular de cada um', act: items.length ? 'ready' : '', btn: st.readyAt ? 'De novo' : 'Avisar' },
    { done: !!team && team.length > 0 && ok === team.length, label: 'Equipe confirmada', info: team ? `${ok} de ${team.length}` : '…', act: '', btn: '' },
  ];
  const left = steps.filter(x => !x.done).length;
  el.innerHTML = `<div class="muted small" style="margin:14px 0 4px">✅ Preparação · ${left ? `falta${left > 1 ? 'm' : ''} ${left}` : 'tudo pronto 🙌'}</div>
    ${steps.map(x => `<div class="p-step${x.done ? ' done' : ''}">
      <span class="p-ck">${x.done ? '✓' : ''}</span>
      <span class="grow"><b>${esc(x.label)}</b><span class="muted small"> · ${esc(x.info)}</span></span>
      ${x.act ? `<button class="btn sm${x.done ? '' : ' primary'}" data-do="${x.act}">${esc(x.btn)}</button>` : ''}
    </div>`).join('')}`;
}

// ensaio (dia e hora) e chegada (hora, no dia do culto)
function openTimes(st, after = drawMinister) {
  const lead = isLeader();
  const el = document.createElement('div');
  el.className = 'picker';
  const pad = n => String(n).padStart(2, '0');
  const dtLocal = iso => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const hm = iso => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  el.innerHTML = `<div class="sheet stack">
    <div class="row"><strong class="grow">${lead ? 'Horários do culto' : 'Ensaio e chegada'}</strong><button class="icon-btn" data-close aria-label="Fechar">✕</button></div>
    ${lead ? `<label class="field">⛪ Início do culto (${esc(fmtShort(st.date + 'T12:00:00'))})<input type="time" id="tStart" value="${st.startsAt ? hm(st.startsAt) : '19:30'}"></label>` : ''}
    <label class="field">🎤 Ensaio (dia e hora)<input type="datetime-local" id="tReh" value="${st.rehearsalAt ? dtLocal(st.rehearsalAt) : ''}"></label>
    <label class="field">🕐 Chegada na igreja (${esc(fmtShort(st.startsAt || st.date + 'T12:00:00'))})<input type="time" id="tArr" value="${st.arrivalAt ? hm(st.arrivalAt) : ''}"></label>
    ${lead ? `<label class="field">▶️ Playlist (YouTube / YouTube Music)<input type="url" id="tYt" placeholder="https://…" value="${esc(st.youtube || '')}"></label>` : ''}
    <p class="muted small" style="margin:0">A equipe vê os horários no Início.</p>
    <p class="msg" id="tMsg"></p>
    <button class="btn primary" id="tSave">Salvar</button>
  </div>`;
  document.body.appendChild(el);
  el.onclick = e => { if (e.target === el || e.target.closest('[data-close]')) el.remove(); };
  $('#tSave', el).onclick = e => busy(e.target, $('#tMsg', el), async () => {
    const reh = $('#tReh', el).value ? new Date($('#tReh', el).value).toISOString() : null;
    const arr = $('#tArr', el).value ? new Date(`${st.date}T${$('#tArr', el).value}:00`).toISOString() : null;
    if (lead) {
      const start = new Date(`${st.date}T${$('#tStart', el).value || '19:30'}:00`).toISOString();
      const yt = $('#tYt', el).value.trim() || null;
      await cloudSetEventInfo(st.id, { starts_at: start, rehearsal_at: reh, arrival_at: arr, youtube_playlist: yt });
      st.startsAt = start; st.youtube = yt;
    } else {
      await cloudSetEventTimes(st.id, reh, arr);
    }
    st.rehearsalAt = reh; st.arrivalAt = arr; saveDB();
    localStorage.removeItem('cifras.next'); // o cartão da escala busca de novo
    el.remove(); toast('Horários salvos para a equipe');
    after();
  });
}

// ---------------------------------------------------------------- links da playlist do YouTube (líder)
function openMakePlaylist(st) {
  const pl = setPlaylist(st);
  const el = document.createElement('div');
  el.className = 'picker';
  el.innerHTML = `<div class="sheet stack">
    <div class="row"><strong class="grow">🎬 Playlist do culto</strong><button class="icon-btn" data-close aria-label="Fechar">✕</button></div>
    ${pl.ids.length ? `<p class="muted small" style="margin:0">${pl.ids.length} música(s) na ordem do repertório. Abre no YouTube e toca uma atrás da outra. Lá você pode salvar na sua conta, se quiser.</p>
      <div class="row"><a class="btn primary grow" href="${esc(pl.url)}" target="_blank" rel="noopener" style="text-decoration:none;text-align:center">▶️ Abrir no YouTube</a>
      <button class="btn" id="plCopy">📋 Copiar link</button></div>`
      : '<p class="muted small" style="margin:0">Nenhuma música deste repertório tem link do YouTube ainda. Coloque o link na música (ou use 🔗 Links da playlist) e tente de novo.</p>'}
    ${pl.missing.length ? `<p class="muted small" style="margin:0">⚠️ Sem vídeo do YouTube (ficam de fora): ${pl.missing.map(esc).join(', ')}</p>` : ''}
    ${pl.ids.length > 50 ? '<p class="muted small" style="margin:0">O YouTube aceita até 50 vídeos: entraram os 50 primeiros.</p>' : ''}
    ${pl.ids.length && !st.youtube ? '<p class="muted small" style="margin:0">💬 Esse link já vai junto na mensagem do WhatsApp.</p>' : ''}
  </div>`;
  document.body.appendChild(el);
  el.onclick = e => { if (e.target === el || e.target.closest('[data-close]')) el.remove(); };
  $('#plCopy', el)?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(pl.url); toast('Link copiado'); } catch (e) { prompt('Copie o link:', pl.url); }
  });
}
function openYtSync(playlist, after) {
  const el = document.createElement('div');
  el.className = 'picker';
  el.innerHTML = `<div class="sheet stack">
    <div class="row"><strong class="grow">🔗 Links da playlist</strong><button class="icon-btn" data-close aria-label="Fechar">✕</button></div>
    <label class="field">Link da playlist (YouTube ou YouTube Music)<input type="url" id="yPl" placeholder="https://music.youtube.com/playlist?list=…" value="${esc(playlist || '')}"></label>
    <button class="btn" id="yGo">Buscar músicas da playlist</button>
    <p class="msg" id="yMsg"></p>
    <div id="yRes" class="stack"></div>
  </div>`;
  document.body.appendChild(el);
  el.onclick = e => { if (e.target === el || e.target.closest('[data-close]')) el.remove(); };
  const go = () => busy($('#yGo', el), $('#yMsg', el), async () => {
    const r = await cloudYoutubePreview($('#yPl', el).value);
    const same = m => m.current.includes(m.video_id);
    const lead = r.leader !== false; // quem ministra só preenche link que ainda falta
    const opts = r.songs.filter(x => lead || !x.has).sort((a, b) => a.title.localeCompare(b.title))
      .map(x => `<option value="${esc(x.id)}">${esc(x.title)}${x.has ? ' (já tem link)' : ''}</option>`).join('');
    $('#yRes', el).innerHTML = `
      <p class="muted small" style="margin:0">${r.total} vídeo(s) na playlist · ${r.matches.length} música(s) reconhecida(s) pelo nome.</p>
      ${r.matches.map(m => `<label class="yt-row"><input type="checkbox" data-s="${esc(m.song_id)}" data-v="${esc(m.video_id)}" ${same(m) || (m.current && !lead) ? 'disabled' : m.current ? '' : 'checked'}>
        <span><strong>${esc(m.song_title)}</strong><br><span class="muted small">▶️ ${esc(m.video_title)}${m.channel ? ' · ' + esc(m.channel) : ''}${same(m) ? ' · já está salvo' : m.current ? (lead ? ' · troca o link atual' : ' · já tem link (só o líder troca)') : ''}</span></span></label>`).join('')}
      ${r.rest.length ? `<p class="muted small" style="margin:8px 0 0">Não reconheci estes. Escolha a música de cada um, se quiser:</p>
        ${r.rest.map(v => `<label class="field small">▶️ ${esc(v.title)}<select data-v="${esc(v.video_id)}"><option value="">— deixar sem —</option>${opts}</select></label>`).join('')}` : ''}
      ${r.total ? '<button class="btn primary" id="ySave">Salvar links</button>' : ''}`;
    $('#ySave', el)?.addEventListener('click', e => busy(e.target, $('#yMsg', el), async () => {
      const pairs = [
        ...[...el.querySelectorAll('input[data-s]:checked')].map(c => ({ song_id: c.dataset.s, video_id: c.dataset.v })),
        ...[...el.querySelectorAll('select[data-v]')].filter(x => x.value).map(x => ({ song_id: x.value, video_id: x.dataset.v })),
      ];
      if (!pairs.length) throw Object.assign(new Error('Marque pelo menos uma música.'), { friendly: true });
      const { saved } = await cloudYoutubeApply(pairs);
      cloud.lastSync = 0; await syncSongs();
      el.remove(); toast(`${saved} link(s) salvo(s) ▶️`);
      after();
    }));
  });
  $('#yGo', el).onclick = go;
  if (playlist) go();
}

// ---------------------------------------------------------------- escala do culto (líder)
async function openTeam(st, after) {
  const el = document.createElement('div');
  el.className = 'picker';
  el.innerHTML = '<div class="sheet"><p class="muted">Carregando equipe…</p></div>';
  document.body.appendChild(el);
  el.onclick = e => { if (e.target === el || e.target.closest('[data-close]')) el.remove(); };
  let roster, rows, away = {};
  try {
    let abs;
    [roster, rows, abs] = await Promise.all([cloudRoster(), cloudTeamRows(st.id), cloudAbsences(st.date).catch(() => [])]);
    abs.filter(a => a.day === st.date).forEach(a => { away[a.roster_id] = a.note || 'sem motivo'; });
  }
  catch (err) { el.remove(); toast(cloudError(err)); return; }
  // escolhido[função] = Set(roster_id)
  const picked = Object.fromEntries(FUNCTIONS.map(f => [f, new Set()]));
  const extra = rows.filter(r => !r.roster_id); // escalados sem nome na lista (raro): mantidos como estão
  rows.filter(r => r.roster_id).forEach(r => { (picked[r.function] ||= new Set()).add(r.roster_id); });
  const status = Object.fromEntries(rows.map(r => [r.roster_id || r.user_id, r.status]));
  const mark = id => ({ confirmed: ' ✓', declined: ' ✕' }[status[id]] || '');
  // desmarque para montar o time antes de fechar a escala, sem mandar aviso (fica lembrado por culto)
  let warn = !localStorage.getItem('cifras.unwarned.' + st.id);
  const draw = () => {
    const total = new Set(Object.values(picked).flatMap(x => [...x])).size;
    $('.sheet', el).innerHTML = `
      <div class="row"><strong class="grow">Escala · ${esc(fmtShort(st.startsAt || st.date + 'T12:00:00'))}</strong><button class="icon-btn" data-close aria-label="Fechar">✕</button></div>
      <p class="muted small" style="margin:4px 0 8px">Toque nos nomes para escalar. ${total} pessoa(s) escalada(s).</p>
      ${Object.keys(away).length ? `<p class="small away-line">⛔ Não podem neste dia: ${roster.filter(r => away[r.id]).map(r => `<b>${esc(r.name)}</b> (${esc(away[r.id])})`).join(', ')}</p>` : ''}
      <div class="team-pick">${Object.keys(picked).map(f => {
        const people = roster.filter(r => (r.functions || []).includes(f) || picked[f].has(r.id));
        if (!people.length) return '';
        return `<div class="tp-fn"><div class="tp-h">${pIcon(f)} ${esc(f)}${picked[f].size ? ` <span class="muted small">· ${picked[f].size}</span>` : ''}</div>
          <div class="chips">${people.map(r => `<button class="chip check${picked[f].has(r.id) ? ' on' : ''}${away[r.id] ? ' away' : ''}" data-f="${esc(f)}" data-r="${r.id}">${away[r.id] ? '⛔ ' : ''}${esc(r.name)}${picked[f].has(r.id) ? mark(r.id) : ''}${r.user_id ? '' : ' <span class="muted small">(sem app)</span>'}</button>`).join('')}</div></div>`;
      }).join('')}</div>
      <label class="tm-warn"><input type="checkbox" id="tmWarn" ${warn ? 'checked' : ''}> Avisar no celular quem eu escalar agora</label>
      <p class="msg" id="tmMsg"></p>
      <button class="btn primary" id="tmSave" style="width:100%">${warn ? 'Salvar escala e avisar' : 'Salvar time (sem avisar)'}</button>`;
  };
  draw();
  $('.sheet', el).addEventListener('change', e => {
    if (e.target.id !== 'tmWarn') return;
    warn = e.target.checked;
    $('#tmSave', el).textContent = warn ? 'Salvar escala e avisar' : 'Salvar time (sem avisar)';
  });
  $('.sheet', el).addEventListener('click', e => {
    const b = e.target.closest('[data-r]');
    if (b) {
      const set = picked[b.dataset.f];
      if (!set.has(b.dataset.r) && away[b.dataset.r]) {
        const who = roster.find(r => r.id === b.dataset.r)?.name || '';
        if (!confirm(`${who} marcou que não pode neste dia (${away[b.dataset.r]}). Escalar mesmo assim?`)) return;
      }
      set.has(b.dataset.r) ? set.delete(b.dataset.r) : set.add(b.dataset.r);
      const y = $('.team-pick', el).scrollTop; draw(); $('.team-pick', el).scrollTop = y;
      return;
    }
    if (e.target.id === 'tmSave') busy(e.target, $('#tmMsg', el), async () => {
      const byId = Object.fromEntries(roster.map(r => [r.id, r]));
      const picks = Object.entries(picked).flatMap(([f, ids]) => [...ids].map(id => ({ roster_id: id, user_id: byId[id]?.user_id || null, function: f })))
        .concat(extra.map(r => ({ roster_id: null, user_id: r.user_id, function: r.function })));
      const added = await cloudSaveTeam(st.id, picks);
      // quem entrou no time sem aviso é avisado quando a escala for salva com aviso
      const pendKey = 'cifras.unwarned.' + st.id;
      const inTeam = new Set(picks.map(x => x.user_id).filter(Boolean));
      const pend = [...new Set([...JSON.parse(localStorage.getItem(pendKey) || '[]'), ...added])].filter(u => inTeam.has(u));
      let warned = 0;
      if (!warn) localStorage.setItem(pendKey, JSON.stringify(pend));
      else {
        try { const r = await cloudNotifyScaled(st.id, pend); warned = (r?.sent || []).filter(x => x.ok).length; } catch (err) { /* aviso é extra */ }
        localStorage.removeItem(pendKey);
      }
      localStorage.removeItem('cifras.next');
      await syncSets().catch(() => {}); // atualiza quem ministra (mine)
      el.remove();
      toast(!warn ? 'Time salvo · ninguém foi avisado ainda' : pend.length ? `Escala salva · ${warned} de ${pend.length} avisado(s) no celular` : 'Escala salva');
      after && after();
    });
  });
}

// ---------------------------------------------------------------- cartão para ligar os avisos
async function drawPushCard(box) {
  const st = await pushState().catch(() => 'unsupported');
  if (st === 'on' || st === 'unsupported' || !box.isConnected) return;
  const card = document.createElement('div');
  card.className = 'card highlight';
  card.style.marginTop = '12px';
  card.innerHTML = st === 'install'
    ? `<b>🔔 Receba o aviso 7 dias antes de ministrar</b>
       <p class="muted small" style="margin:6px 0 0">No iPhone, os avisos só funcionam com o app na tela de início: toque em <b>Compartilhar</b> (□↑) → <b>Adicionar à Tela de Início</b>, abra o app por lá e volte aqui.</p>`
    : st === 'denied'
    ? `<b>🔕 Avisos bloqueados</b>
       <p class="muted small" style="margin:6px 0 0">Libere as notificações deste app nas configurações do celular para receber o aviso 7 dias antes de ministrar.</p>`
    : `<b>🔔 Receba o aviso 7 dias antes de ministrar</b>
       <p class="muted small" style="margin:6px 0 10px">O app te lembra de montar o repertório, marcar o ensaio e a chegada.</p>
       <p class="msg" id="pushMsg"></p>
       <button class="btn primary" id="pushOn">Ativar avisos</button>`;
  box.appendChild(card);
  $('#pushOn', card)?.addEventListener('click', e => busy(e.target, $('#pushMsg', card), async () => {
    await cloudPushEnable();
    await cloudPushTest().catch(() => {});
    card.remove(); toast('Avisos ativados 🔔');
  }));
}

function drawVerse() {
  verseOfDay().then(v => {
    const card = $('#verseCard');
    if (!card) return;
    if (!v) { card.hidden = true; return; }
    $('.v-text', card).classList.remove('muted');
    $('.v-text', card).innerHTML = `“${esc(v.text)}”<span class="v-ref">${esc(v.ref)}</span>`;
    const btn = $('#shareVerse');
    btn.hidden = false;
    btn.onclick = async () => {
      const text = `“${v.text}”\n— ${v.ref}`;
      try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); toast('Versículo copiado'); } } catch (e) { /* cancelado */ }
    };
  });
}

function viewHome() {
  setShell({ title: 'Cifras do Louvor', tab: 'home' });
  const h = new Date().getHours();
  const hello = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  const first = (cloud.user?.name || '').split(' ')[0];
  view.innerHTML = `
    <div class="stack narrow">
      <p class="greet">${hello}${first ? `, <b>${esc(first)}</b>` : ''}!</p>
      ${profileLine()}
      <face-id></face-id>
      <div class="card verse" id="verseCard">
        <div class="row"><span class="muted small grow">📖 Versículo do dia</span><button class="link-btn" id="shareVerse" hidden>Compartilhar</button></div>
        <p class="v-text muted">Carregando…</p>
      </div>
      <div id="nextBox"></div>
      ${homeExtras()}
    </div>`;
  drawBirthdays();

  drawVerse();
  drawNext();
}

function nextCardHTML(n) {
  if (!n || n.none) {
    return `<div class="card next"><div class="muted small">📅 Próxima escala</div>
      <p class="muted" style="margin:8px 0 0">Nenhum culto marcado ainda.</p></div>`;
  }
  const e = n.event;
  const status = n.status === 'confirmed' ? '<span class="pill ok">✓ Presença confirmada</span>'
    : n.status === 'declined' ? '<span class="pill no">Você avisou que não pode</span>'
    : n.scaled ? '<span class="pill wait">Aguardando sua resposta</span>' : '';
  return `<div class="card next ${n.scaled ? 'scaled' : ''}">
    <div class="row"><span class="muted small grow">📅 ${n.scaled ? 'Sua próxima escala' : 'Próximo culto'}</span><span class="countdown">${daysUntil(e.starts_at)}</span></div>
    <h2 class="n-date">${esc(fmtDay(e.starts_at))} · ${fmtTime(e.starts_at)}</h2>
    <div class="muted">${esc(e.title)}${e.location ? ' · ' + esc(e.location) : ''}${e.published === false ? ' · <b>rascunho</b>' : ''}</div>
    ${n.scaled ? `<div class="chips" style="margin-top:8px">${chips(n.functions)}</div>` : '<p class="muted small" style="margin:8px 0 0">Você não está escalado neste culto.</p>'}
    <div class="n-times">
      ${e.arrival_at ? `<span>🕐 Chegada <b>${fmtTime(e.arrival_at)}</b></span>` : ''}
      ${e.rehearsal_at ? `<span>🎤 Ensaio <b>${esc(fmtShort(e.rehearsal_at))} ${fmtTime(e.rehearsal_at)}</b></span>` : ''}
    </div>
    ${(e.youtube_playlist || e.spotify_playlist) ? `<div class="row" style="margin-top:10px">
      ${e.youtube_playlist ? `<a class="btn grow" href="${esc(e.youtube_playlist)}" target="_blank" rel="noopener">▶️ YouTube</a>` : ''}
      ${e.spotify_playlist ? `<a class="btn grow" href="${esc(e.spotify_playlist)}" target="_blank" rel="noopener">🟢 Spotify</a>` : ''}
    </div>` : ''}
    ${n.team && n.team.length ? `<div class="team">
      <div class="muted small" style="margin:12px 0 4px">🎶 Time do culto</div>
      ${n.team.map(p => `<div class="t-row${p.me ? ' me' : ''}">
        <span class="t-st ${p.status}" title="${p.status === 'confirmed' ? 'Confirmado' : p.status === 'declined' ? 'Não pode' : 'Aguardando'}">${p.status === 'confirmed' ? '✓' : p.status === 'declined' ? '✕' : '•'}</span>
        <b>${esc(p.name)}</b><span class="muted small">${esc(p.functions.join(' · '))}</span></div>`).join('')}
    </div>` : ''}
    ${status ? `<div style="margin-top:10px">${status}</div>` : ''}
    ${n.scaled ? `<div class="row" style="margin-top:10px">
      <button class="btn ${n.status === 'confirmed' ? '' : 'primary'} grow" data-resp="confirmed">✓ Confirmar</button>
      <button class="btn grow" data-resp="declined">Não posso</button>
    </div>` : ''}
  </div>`;
}

async function drawNext() {
  const box = $('#nextBox');
  if (!box) return;
  if (!inMinistry()) {
    // sem ministério: mostra o próximo repertório salvo no aparelho
    const today = localDate();
    const st = db.sets.filter(s => s.date && s.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0];
    box.innerHTML = (st ? `<a class="card next" href="#/set/${st.id}" style="display:block;text-decoration:none">
        <div class="row"><span class="muted small grow">📋 Próximo repertório</span><span class="countdown">${daysUntil(st.date + 'T12:00:00')}</span></div>
        <h2 class="n-date">${esc(cap(fmtDate(st.date)))}</h2>
        <div class="muted">${esc(st.name)} · ${st.items.length} música(s)</div></a>`
      : `<div class="card next"><div class="muted small">📅 Próxima escala</div><p class="muted" style="margin:8px 0 0">Nenhum culto marcado.</p></div>`)
      + (cloud.sb ? `<a class="banner" href="#/conta" style="margin-top:12px">👥 ${cloud.user ? 'Entre no seu ministério' : 'Entre na sua conta'} para ver sua escala <span>›</span></a>` : '');
    return;
  }
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem('cifras.next')); } catch (e) { /* ignora */ }
  box.innerHTML = cached ? nextCardHTML(cached) : '<div class="card next muted">Carregando escala…</div>';
  box.onclick = async ev => {
    const b = ev.target.closest('[data-resp]');
    if (!b) return;
    const cur = JSON.parse(localStorage.getItem('cifras.next') || 'null');
    if (!cur?.event) return;
    if (b.dataset.resp === 'declined' && !confirm('Avisar ao líder que você não pode nesse culto?')) return;
    await busy(b, null, async () => {
      await cloudRespond(cur.event.id, b.dataset.resp);
      cur.status = b.dataset.resp;
      localStorage.setItem('cifras.next', JSON.stringify(cur));
      toast(b.dataset.resp === 'confirmed' ? 'Presença confirmada 🙌' : 'O líder vai ver que você não pode');
    });
    box.innerHTML = nextCardHTML(cur);
  };
  try {
    const n = await cloudNextEvent();
    localStorage.setItem('cifras.next', JSON.stringify(n));
    if ($('#nextBox')) box.innerHTML = nextCardHTML(n);
  } catch (e) {
    if (!cached) box.innerHTML = '<div class="card next muted">Sem conexão para buscar a escala.</div>';
  }
}

// ============================================================ modo palco
// tela cheia só com a música: toque na direita/esquerda (ou pedal Bluetooth) avança/volta;
// no meio mostra os controles. No repertório, ao chegar no fim da música passa para a próxima.
let stageKey = null;
function leaveStage() {
  if (!document.body.classList.contains('stage')) return;
  document.body.classList.remove('stage');
  if (stageKey) document.removeEventListener('keydown', stageKey);
  stageKey = null;
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}

function viewStage(q) {
  const set = q.get('set') ? getSet(q.get('set')) : null;
  const list = set ? set.items.filter(it => getSong(it.songId)) : (getSong(q.get('song')) ? [{ songId: q.get('song') }] : []);
  if (!list.length) { location.hash = set ? `#/set/${set.id}` : '#/songs'; return; }
  let pos = Math.min(Math.max(0, Number(q.get('i') || 0)), list.length - 1);
  if (set) pos = Math.max(0, list.indexOf(set.items[pos]));
  const back = set ? `#/set/${set.id}` : `#/song/${list[0].songId}`;
  setShell({ title: 'Palco', back, songMode: true });
  document.body.classList.add('stage');
  if (prefs.stageSize == null) prefs.stageSize = window.innerWidth < 500 ? 22 : 30;
  requestWakeLock();
  document.documentElement.requestFullscreen?.().catch(() => {}); // Android/computador; no iPhone o Safari não deixa

  view.innerHTML = `
    <div class="stage-bar" id="stageBar" hidden>
      <a class="icon-btn" href="${back}" aria-label="Sair do palco">✕</a>
      <span class="grow"></span>
      <button class="icon-btn" data-st="smaller">A−</button>
      <button class="icon-btn" data-st="bigger">A+</button>
      <button class="icon-btn" data-st="chords" id="stChords">🎸</button>
    </div>
    <div class="stage-head" id="stageHead"></div>
    <div class="stage-note" id="stageNote" hidden></div>
    <div class="song stage-song" id="stageSong"></div>
    <div class="stage-next" id="stageNext"></div>`;

  const draw = () => {
    const it = list[pos];
    const song = getSong(it.songId);
    const semis = it.tp ?? song.tp ?? 0;
    const capo = (it.capo ?? song.capo) || 0;
    const k = song.key ? transposeKey(song.key, semis, useFlats(song, semis)) : '';
    $('#stageHead').innerHTML = `<span>${list.length > 1 ? `${pos + 1}/${list.length} · ` : ''}<b>${esc(song.title)}</b></span>${k ? `<span class="badge">${esc(k)}${capo ? ` · capo ${capo}` : ''}</span>` : ''}`;
    $('#stageNote').hidden = !it.note;
    $('#stageNote').textContent = it.note ? '📝 ' + it.note : '';
    const stSong = $('#stageSong');
    stSong.style.fontSize = prefs.stageSize + 'px';
    stSong.innerHTML = renderSong(song.content, semis - capo, useFlats(song, semis - capo), prefs.showChords);
    const nx = list[pos + 1] && getSong(list[pos + 1].songId);
    $('#stageNext').innerHTML = nx ? `Próxima: <b>${esc(nx.title)}</b> ›` : (list.length > 1 ? 'Fim do repertório 🙏' : '');
    $('#stChords').classList.toggle('on', prefs.showChords);
    window.scrollTo(0, 0);
  };
  const atEnd = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
  const page = () => Math.round(window.innerHeight * 0.75);
  const forward = () => {
    if (!atEnd()) window.scrollBy({ top: page(), behavior: 'smooth' });
    else if (pos < list.length - 1) { pos++; draw(); }
  };
  const backward = () => {
    if (window.scrollY > 4) window.scrollBy({ top: -page(), behavior: 'smooth' });
    else if (pos > 0) { pos--; draw(); }
  };

  view.onclick = e => {
    const b = e.target.closest('[data-st]');
    if (b) {
      if (b.dataset.st === 'smaller') prefs.stageSize = Math.max(16, prefs.stageSize - 2);
      if (b.dataset.st === 'bigger') prefs.stageSize = Math.min(56, prefs.stageSize + 2);
      if (b.dataset.st === 'chords') prefs.showChords = !prefs.showChords;
      savePrefs(); const y = window.scrollY; draw(); window.scrollTo(0, y);
      return;
    }
    if (e.target.closest('#stageBar a')) return;
    if (e.target.closest('#stageNext')) { forward(); return; }
    const x = e.clientX / window.innerWidth;
    if (x > 0.65) forward();
    else if (x < 0.35) backward();
    else $('#stageBar').hidden = !$('#stageBar').hidden;
  };
  // pedal Bluetooth funciona como teclado (setas, Page Up/Down ou espaço)
  stageKey = e => {
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); forward(); }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); backward(); }
    else if (e.key === 'Escape') location.hash = back;
  };
  document.addEventListener('keydown', stageKey);
  draw();
  // iPhone no Safari (fora da tela de início): as barras do Safari aparecem por cima; explica como abrir em tela cheia
  if (isIOS() && !isInstalled() && !sessionStorage.getItem('cifras.iosTip')) {
    sessionStorage.setItem('cifras.iosTip', '1');
    const tip = document.createElement('div');
    tip.className = 'stage-tip';
    tip.innerHTML = `<b>Para o palco em tela cheia no iPhone</b>
      <p>No Safari as barras do navegador ficam aparecendo. Adicione o app à tela de início e abra por lá:</p>
      <p>1. Toque em <b>Compartilhar</b> (□↑) na barra do Safari<br>2. <b>Adicionar à Tela de Início</b><br>3. Abra o ícone <b>Cifras</b> que aparecer</p>
      <button class="btn primary" data-tipok>Entendi</button>`;
    view.appendChild(tip);
    tip.addEventListener('click', e => { e.stopPropagation(); if (e.target.closest('[data-tipok]')) tip.remove(); });
  }
  if (!localStorage.getItem('cifras.stageTip')) {
    localStorage.setItem('cifras.stageTip', '1');
    toast('Toque à direita para avançar, à esquerda para voltar e no meio para os controles');
  }
}

// ============================================================ lista de músicas
function viewSongs() {
  setShell({ title: 'Músicas', tab: 'songs' });
  const banner = !cloud.sb ? ''
    : !cloud.user ? `<a class="banner" href="#/conta">👥 Entre na sua conta para receber as músicas do seu ministério <span>›</span></a>`
    : !cloud.ministry ? `<a class="banner" href="#/conta">⛪ Entre no seu ministério com o código de convite <span>›</span></a>`
    : `<div class="sync-line"><span>⛪ ${esc(cloud.ministry.name)}</span><button class="link-btn" id="syncBtn">↻ Atualizar</button></div>`;
  view.innerHTML = `
    <div class="stack">
      ${banner}
      <input class="search" id="q" type="search" placeholder="Buscar por título, artista ou trecho da letra…" autocomplete="off">
      <ul class="list" id="songList"></ul>
    </div>`;
  if (!inMinistry() || isLeader()) {
    const fab = document.createElement('button');
    fab.className = 'fab'; fab.textContent = '+'; fab.title = 'Nova música';
    fab.onclick = () => { location.hash = '#/new'; };
    document.body.appendChild(fab);
  }
  const doSync = async (manual) => {
    try { await syncSongs(); if (location.hash === '#/songs') draw(); if (manual) toast('Músicas atualizadas'); }
    catch (err) { if (manual) toast(cloudError(err)); }
  };
  $('#syncBtn')?.addEventListener('click', () => doSync(true));
  if (inMinistry() && Date.now() - (cloud.lastSync || 0) > 60000) doSync(false);

  const input = $('#q');
  input.value = viewSongs.lastQuery || '';
  const draw = () => {
    viewSongs.lastQuery = input.value;
    const q = norm(input.value.trim());
    const songs = db.songs.slice().sort(byTitle).filter(s => !q ||
      norm(s.title).includes(q) || norm(s.artist).includes(q) || norm(s.tags).includes(q) || norm(s.content).includes(q));
    $('#songList').innerHTML = songs.length ? songs.map(s => {
      const flats = useFlats(s, s.tp || 0);
      const ln = listenLink(s);
      return `<li class="song-li"><a class="item" href="#/song/${s.id}">
        <div class="info"><div class="t">${esc(s.title)}</div><div class="s">${inMinistry() && !s.remote ? '📱 só neste aparelho · ' : ''}${esc(s.artist || '—')}</div></div>
        ${s.key ? `<span class="badge">${esc(transposeKey(s.key, s.tp || 0, flats))}</span>` : ''}
      </a>${ln ? `<a class="listen-btn" href="${esc(ln)}" target="_blank" rel="noopener" title="Ouvir" aria-label="Ouvir ${esc(s.title)}">${listenIcon(ln)}</a>` : ''}</li>`;
    }).join('') : `<li class="empty">${db.songs.length ? 'Nenhuma música encontrada.' : 'Nenhuma música ainda. Toque em + para adicionar.'}</li>`;
  };
  input.oninput = draw;
  draw();
}

// ============================================================ visualizar cifra
function viewSong(id, q) {
  const song = getSong(id);
  if (!song) {
    // veio de um link (WhatsApp) e a música ainda não chegou neste aparelho: busca antes de desistir
    if (inMinistry() && viewSong.tried !== id) {
      viewSong.tried = id;
      view.innerHTML = '<p class="muted" style="padding:20px">Buscando a cifra…</p>';
      syncSongs().catch(() => {}).then(() => { if (location.hash.startsWith('#/song/' + id)) route(); });
      return;
    }
    toast(cloud.user ? 'Cifra não encontrada' : 'Entre na sua conta para ver as cifras do ministério');
    location.hash = cloud.user ? '#/songs' : '#/conta'; return;
  }
  const setId = q.get('set');
  const set = setId ? getSet(setId) : null;
  const pos = set ? Number(q.get('i') || 0) : -1;
  const item = set ? set.items[pos] : null;
  const back = set ? `#/set/${set.id}` : '#/songs';
  const getSemis = () => (item ? item.tp || 0 : song.tp || 0);
  const setSemis = v => {
    v = ((v % 12) + 18) % 12 - 6; // mantém entre -6 e +5
    if (item) item.tp = v; else song.tp = v;
    saveDB();
    // o tom do repertório do ministério vale para toda a equipe (o líder decide)
    if (item && set.remote && canEditSet(set)) {
      clearTimeout(setSemis.t);
      setSemis.t = setTimeout(() => {
        saveSetCloud(set).catch(err => toast(cloudError(err)));
        learnMinisterKey(set.minRoster || setMinisterOf([]), item); // o tom do culto vira o tom de quem ministra
      }, 1500);
    }
  };
  const getCapo = () => (item ? item.capo : song.capo) || 0;
  const setCapo = v => { if (item) item.capo = v; else song.capo = v; saveDB(); };

  setShell({
    title: song.title, back, songMode: true,
    actions: `<a class="icon-btn" href="#/palco?${set ? `set=${set.id}&i=${pos}` : `song=${song.id}`}" title="Modo palco">🎤</a>
      <button class="icon-btn" id="printBtn" title="Salvar PDF / imprimir">📄</button>
      ${canEditSong(song) ? `<a class="icon-btn" href="#/edit/${song.id}" title="Editar">✏️</a>` : ''}`,
  });
  $('#printBtn').onclick = () => printHTML(songPrintHTML(song, getSemis(), prefs.showChords, '', getCapo()));

  view.innerHTML = `
    <div class="song-head">
      <h2>${esc(song.title)}</h2>
      <div class="meta">
        ${song.artist ? `<span>${esc(song.artist)}</span>` : ''}
        <span id="keyInfo"></span>
        <span id="mkInfo"></span>
        <span id="bpmInfo"></span>
        ${listenLink(song) ? `<a class="listen" href="${esc(listenLink(song))}" target="_blank" rel="noopener">${listenIcon(listenLink(song))} Ouvir</a>` : ''}
        ${db.sets.length ? `<span class="muted small">🕘 ${esc(historyLabel(songHistory(song.id)))}</span>` : ''}
      </div>
      ${item?.note ? `<div class="set-note">📝 ${esc(item.note)}</div>` : ''}
    </div>
    <div class="song" id="songBody"></div>`;
  $('#songBody').addEventListener('click', () => { if (scrollRAF) stopScroll(); }); // tocar na letra pausa a rolagem

  const keys = song.key ? Array.from({ length: 12 }, (_, k) => k - 6) : [];
  const controls = document.createElement('div');
  controls.className = 'controls';
  metro.bpm = Math.min(260, Math.max(30, parseInt(song.bpm, 10) || 72));
  metro.beats = Number(song.sig) || 4;
  controls.innerHTML = `
    <div class="metro" id="metroPanel" hidden>
      <div class="dots" id="dots"></div>
      <div class="bar">
        <div class="group">
          <button class="icon-btn" data-act="bpmDown" aria-label="Diminuir BPM">−</button>
          <span class="bpm"><b id="bpmLbl"></b> BPM</span>
          <button class="icon-btn" data-act="bpmUp" aria-label="Aumentar BPM">+</button>
        </div>
        <div class="group">
          <button class="icon-btn" data-act="tap" title="Toque no ritmo para medir o BPM">Tap</button>
          <select class="key" id="sigSel" aria-label="Compasso">${[2, 3, 4, 6].map(n => `<option value="${n}">${n}/4</option>`).join('')}</select>
          <button class="icon-btn" data-act="mute" id="muteBtn" title="Som ligado/desligado">🔊</button>
        </div>
        <button class="btn primary sm" data-act="metroPlay" id="metroPlay">▶ Iniciar</button>
      </div>
    </div>
    <div class="bar">
      <div class="group" title="Tom">
        <button class="icon-btn" data-act="down" aria-label="Meio tom abaixo">−</button>
        ${song.key
          ? `<select class="key" id="keySel" aria-label="Tom">${keys.map(k => `<option value="${k}">${esc(transposeKey(song.key, k, useFlats(song, k)))}</option>`).join('')}</select>`
          : `<span class="lbl" id="semiLbl">Tom</span>`}
        <button class="icon-btn" data-act="up" aria-label="Meio tom acima">+</button>
      </div>
      <div class="group" title="Capotraste">
        <span class="lbl">Capo</span>
        <select class="key" id="capoSel" aria-label="Capotraste"></select>
      </div>
      <div class="group" title="Tamanho da letra">
        <button class="icon-btn" data-act="smaller" aria-label="Diminuir letra">A−</button>
        <button class="icon-btn" data-act="bigger" aria-label="Aumentar letra">A+</button>
      </div>
      <div class="group">
        <button class="icon-btn" data-act="chords" id="chordsBtn" title="Mostrar/ocultar acordes">🎸</button>
        <button class="icon-btn txt" data-act="simple" id="simpleBtn" title="Modo simples: só a nota principal">Simples</button>
        <button class="icon-btn" data-act="metro" id="metroBtn" title="Metrônomo">🥁</button>
      </div>
      <div class="group" title="Rolagem automática">
        <button class="icon-btn" data-act="slower" aria-label="Mais devagar">−</button>
        <button class="icon-btn txt scroll-btn" data-act="scroll" id="scrollBtn" aria-label="Rolagem automática">▶ Rolar</button>
        <span class="lbl" id="speedLbl" title="Velocidade"></span>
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
    const capo = getCapo();
    const flats = useFlats(song, semis);
    const shapeFlats = useFlats(song, semis - capo);
    // com capotraste, os acordes mostrados são as "formas" (tom real − casas do capo)
    $('#songBody').innerHTML = renderSong(song.content, semis - capo, shapeFlats, prefs.showChords);
    const sel = $('#keySel');
    if (sel) sel.value = String(semis);
    const lbl = $('#semiLbl');
    if (lbl) lbl.textContent = semis ? (semis > 0 ? '+' : '') + semis : 'Tom';
    const capoSel = $('#capoSel');
    capoSel.innerHTML = Array.from({ length: 10 }, (_, c) => {
      const shape = song.key && c ? ` · tom ${esc(transposeKey(song.key, semis - c, useFlats(song, semis - c)))}` : '';
      return `<option value="${c}">${c ? c + 'ª casa' + shape : 'Sem'}</option>`;
    }).join('');
    capoSel.value = String(capo);
    capoSel.classList.toggle('on-capo', capo > 0);
    const realKey = song.key ? transposeKey(song.key, semis, flats) : '';
    $('#keyInfo').innerHTML = song.key
      ? `Tom: <b>${esc(realKey)}</b>` + (semis ? ` <span class="small">(original ${esc(song.key)})</span>` : '')
        + (capo ? ` · <b>Capo ${capo}</b> <span class="small">(formas de ${esc(transposeKey(song.key, semis - capo, shapeFlats))})</span>` : '')
      : (capo ? `<b>Capo ${capo}</b>` : '');
    $('#chordsBtn').classList.toggle('on', prefs.showChords);
    $('#simpleBtn').classList.toggle('on', !!prefs.simple);
    $('#simpleBtn').disabled = !prefs.showChords;
    $('#speedLbl').textContent = 'vel. ' + prefs.scrollSpeed;
    $('#bpmInfo').textContent = song.bpm ? `♩ ${song.bpm} BPM` : '';
    const mks = song.key ? mkeysOf(song.id) : [];
    $('#mkInfo').innerHTML = mks.length ? '🎤 ' + mks.map(x => `<button class="mk-chip${semisTo(song, x.key) === semis ? ' on' : ''}" data-mk="${esc(x.key)}">${esc(x.name)} <b>${esc(x.key)}</b></button>`).join('') : '';
    drawMetro();
  };

  const panel = $('#metroPanel');
  const drawMetro = () => {
    $('#bpmLbl').textContent = metro.bpm;
    $('#sigSel').value = String(metro.beats);
    $('#muteBtn').textContent = metro.mute ? '🔇' : '🔊';
    $('#metroPlay').textContent = metro.on ? '⏸ Parar' : '▶ Iniciar';
    $('#metroBtn').classList.toggle('on', !panel.hidden || metro.on);
    const dots = $('#dots');
    if (dots.children.length !== metro.beats) dots.innerHTML = '<span></span>'.repeat(metro.beats);
    document.body.style.paddingBottom = (controls.offsetHeight + 24) + 'px';
  };
  metro.onBeat = b => {
    $$('#dots span').forEach((d, i) => { d.className = i === b ? (b === 0 ? 'on accent' : 'on') : ''; });
  };
  let bpmTimer = null;
  const saveBpm = () => {
    song.bpm = String(metro.bpm); song.sig = metro.beats; saveDB();
    $('#bpmInfo').textContent = `♩ ${song.bpm} BPM`;
    if (song.remote && isLeader()) { clearTimeout(bpmTimer); bpmTimer = setTimeout(() => cloudSaveSong(song).then(saveDB).catch(() => {}), 1200); }
  };
  $('#sigSel').onchange = e => { metro.beats = Number(e.target.value); saveBpm(); drawMetro(); };
  $('#capoSel').onchange = e => { setCapo(Number(e.target.value)); draw(); };

  controls.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    switch (b.dataset.act) {
      case 'up': setSemis(getSemis() + 1); break;
      case 'down': setSemis(getSemis() - 1); break;
      case 'bigger': prefs.fontSize = Math.min(40, prefs.fontSize + 2); break;
      case 'smaller': prefs.fontSize = Math.max(10, prefs.fontSize - 2); break;
      case 'chords': prefs.showChords = !prefs.showChords; break;
      case 'simple': prefs.simple = !prefs.simple; toast(prefs.simple ? 'Modo simples: só a nota principal' : 'Cifra completa'); break;
      case 'faster': prefs.scrollSpeed = Math.min(10, prefs.scrollSpeed + 1); break;
      case 'slower': prefs.scrollSpeed = Math.max(1, prefs.scrollSpeed - 1); break;
      case 'scroll': scrollRAF ? stopScroll() : startScroll(); return;
      case 'metro': panel.hidden = !panel.hidden; drawMetro(); return;
      case 'metroPlay': metro.on ? metroStop() : metroStart(); drawMetro(); return;
      case 'mute': metro.mute = !metro.mute; drawMetro(); return;
      case 'bpmUp': metro.bpm = Math.min(260, metro.bpm + 1); saveBpm(); drawMetro(); return;
      case 'bpmDown': metro.bpm = Math.max(30, metro.bpm - 1); saveBpm(); drawMetro(); return;
      case 'tap': { const v = metroTap(); if (v && v >= 30 && v <= 260) { metro.bpm = v; saveBpm(); drawMetro(); } return; }
      case 'prev': location.hash = `#/song/${set.items[pos - 1].songId}?set=${set.id}&i=${pos - 1}`; return;
      case 'next': location.hash = `#/song/${set.items[pos + 1].songId}?set=${set.id}&i=${pos + 1}`; return;
    }
    savePrefs(); applyTheme(); draw();
  });
  const sel = $('#keySel');
  if (sel) sel.onchange = () => { setSemis(Number(sel.value)); draw(); };
  // tocar no nome do ministro muda a cifra para o tom dele(a)
  $('#mkInfo').addEventListener('click', e => {
    const b = e.target.closest('[data-mk]');
    if (!b) return;
    const v = semisTo(song, b.dataset.mk);
    if (v !== null) { setSemis(v); draw(); }
  });

  draw();
  requestWakeLock();
}

// ---- metrônomo (Web Audio, com agendamento antecipado para ficar no tempo)
const metro = { ctx: null, on: false, bpm: 72, beats: 4, mute: false, next: 0, beat: 0, timer: null, onBeat: null, taps: [] };
function metroClick(t, accent) {
  const ctx = metro.ctx, o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = accent ? 1600 : 1000;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(accent ? 0.9 : 0.5, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  o.connect(g).connect(ctx.destination);
  o.start(t); o.stop(t + 0.06);
}
function metroTick() {
  const ctx = metro.ctx;
  while (metro.next < ctx.currentTime + 0.12) {
    const b = metro.beat % metro.beats;
    if (!metro.mute) metroClick(metro.next, b === 0);
    setTimeout(() => metro.on && metro.onBeat && metro.onBeat(b), Math.max(0, (metro.next - ctx.currentTime) * 1000));
    metro.next += 60 / metro.bpm;
    metro.beat++;
  }
  metro.timer = setTimeout(metroTick, 25);
}
function metroStart() {
  if (!metro.ctx) metro.ctx = new (window.AudioContext || window.webkitAudioContext)();
  metro.ctx.resume();
  metro.on = true; metro.beat = 0;
  metro.next = metro.ctx.currentTime + 0.06;
  clearTimeout(metro.timer);
  metroTick();
}
function metroStop() {
  metro.on = false;
  clearTimeout(metro.timer);
  metro.onBeat && metro.onBeat(-1);
}
function metroTap() {
  const now = performance.now();
  metro.taps = metro.taps.filter(t => now - t < 2500);
  metro.taps.push(now);
  if (metro.taps.length < 2) return null;
  const iv = [];
  for (let i = 1; i < metro.taps.length; i++) iv.push(metro.taps[i] - metro.taps[i - 1]);
  const recent = iv.slice(-4);
  return Math.round(60000 / (recent.reduce((a, b) => a + b, 0) / recent.length));
}

// ---- PDF / impressão (usa o "Salvar como PDF" do navegador)
function cleanupPrint() {
  $('#printArea')?.remove();
  document.body.classList.remove('printing');
}
function printHTML(html) {
  cleanupPrint();
  const area = document.createElement('div');
  area.id = 'printArea';
  area.innerHTML = html;
  document.body.appendChild(area);
  document.body.classList.add('printing');
  const done = () => { cleanupPrint(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => window.print(), 50);
}
function songPrintHTML(s, tp, showChords, prefix = '', capo = 0) {
  const flats = useFlats(s, tp);
  const shapeFlats = useFlats(s, tp - capo);
  const key = s.key ? transposeKey(s.key, tp, flats) : '';
  const capoTxt = capo ? `<span><b>Capo ${capo}</b>${s.key ? ` (formas de ${esc(transposeKey(s.key, tp - capo, shapeFlats))})` : ''}</span>` : '';
  return `<section class="p-song">
    <div class="song-head"><h2>${prefix}${esc(s.title)}</h2>
      <div class="meta">${s.artist ? `<span>${esc(s.artist)}</span>` : ''}${key ? `<span>Tom: <b>${esc(key)}</b></span>` : ''}${capoTxt}${s.bpm ? `<span>♩ ${esc(s.bpm)} BPM</span>` : ''}</div>
    </div>
    <div class="song">${renderSong(s.content, tp - capo, shapeFlats, showChords)}</div>
  </section>`;
}
function printSet(st) {
  const items = st.items.map(it => ({ it, s: getSong(it.songId) })).filter(x => x.s);
  let html = `<section class="p-cover">
    <h1>${esc(st.name || 'Repertório')}</h1>
    <p class="p-date">${esc(fmtDate(st.date))}</p>
    ${st.notes ? `<p class="p-notes">${esc(st.notes)}</p>` : ''}
    <ol>${items.map(({ it, s }) => {
      const tp = it.tp || 0;
      const k = s.key ? transposeKey(s.key, tp, useFlats(s, tp)) : '';
      return `<li><span>${esc(s.title)}${s.artist ? ` <small>— ${esc(s.artist)}</small>` : ''}</span><b>${esc(k)}</b></li>`;
    }).join('')}</ol>
  </section>`;
  items.forEach(({ it, s }, i) => { html += songPrintHTML(s, it.tp || 0, prefs.showChords, `${i + 1}. `, it.capo || 0); });
  printHTML(html);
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
  const b = $('#scrollBtn'); if (b) { b.textContent = '⏸ Parar'; b.classList.add('on'); }
}
function stopScroll() {
  if (scrollRAF) cancelAnimationFrame(scrollRAF);
  scrollRAF = null;
  const b = $('#scrollBtn'); if (b) { b.textContent = '▶ Rolar'; b.classList.remove('on'); }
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
// link para ouvir a música: de um vídeo dentro de uma playlist fica só o vídeo (abre a música, não a playlist inteira)
function cleanListenLink(u) {
  u = String(u || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const url = new URL(u);
    if (/(^|\.)youtube\.com$/.test(url.hostname) && url.pathname === '/watch' && url.searchParams.get('v')) {
      return `https://${url.hostname}/watch?v=${url.searchParams.get('v')}`;
    }
    if (url.hostname === 'youtu.be') return `https://youtu.be${url.pathname}`;
    url.searchParams.delete('si'); // código de rastreio do compartilhamento
    return url.toString();
  } catch (e) { return u; }
}
const listenLink = s => s.youtube || s.spotify || '';
const listenIcon = u => (/spotify\./.test(u) ? '🟢' : '▶️');
// id do vídeo de um link do YouTube (watch, youtu.be, music, shorts)
function ytVideoId(u) {
  try {
    const url = new URL(cleanListenLink(u));
    let id = '';
    if (url.hostname === 'youtu.be') id = url.pathname.slice(1);
    else if (/(^|\.)youtube\.com$/.test(url.hostname)) id = url.searchParams.get('v') || (url.pathname.match(/^\/(shorts|embed|live)\/([^/]+)/) || [])[2] || '';
    return /^[\w-]{11}$/.test(id) ? id : '';
  } catch (e) { return ''; }
}
// playlist do culto: um link do YouTube que toca as músicas na ordem do repertório (não mexe em nenhuma conta)
function setPlaylist(st) {
  const ids = [], missing = [];
  for (const it of st.items) {
    const s = getSong(it.songId);
    if (!s) continue;
    const id = ytVideoId(s.youtube);
    if (id) { if (!ids.includes(id)) ids.push(id); } else missing.push(s.title);
  }
  return { ids, missing, url: ids.length ? 'https://www.youtube.com/watch_videos?video_ids=' + ids.slice(0, 50).join(',') : '' };
}

// "ABRAÇA -ME" / "galileu" -> "Abraça-me" / "Galileu" (só mexe se estiver tudo maiúsculo ou tudo minúsculo)
const SMALL_WORDS = new Set(['a', 'o', 'as', 'os', 'e', 'de', 'da', 'do', 'das', 'dos', 'em', 'na', 'no', 'nas', 'nos', 'ao', 'aos', 'à', 'às', 'por', 'pra', 'pro', 'com']);
function niceTitle(t) {
  t = String(t || '').replace(/\s+/g, ' ').replace(/\s*-\s*(me|te|se|nos|vos|lo|la|los|las|lhe|lhes)\b/gi, '-$1').trim();
  if (!t || (t !== t.toUpperCase() && t !== t.toLowerCase())) return t;
  return t.toLowerCase().split(' ').map((w, i) => (i && SMALL_WORDS.has(w) ? w
    : w.split('-').map((p, j) => (j ? p : p.charAt(0).toUpperCase() + p.slice(1))).join('-'))).join(' ');
}
function viewEdit(id) {
  const existing = id ? getSong(id) : null;
  if (id && !existing) { location.hash = '#/songs'; return; }
  if (existing && !canEditSong(existing)) { location.hash = `#/song/${existing.id}`; return; }
  const s = existing || { title: '', artist: '', key: '', bpm: '', tags: '', content: '' };
  setShell({
    title: existing ? 'Editar música' : 'Nova música',
    back: existing ? `#/song/${existing.id}` : '#/songs',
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
      <label class="field">▶️ Link para ouvir (YouTube, YouTube Music ou Spotify)
        <input name="link" type="url" inputmode="url" value="${esc(listenLink(s))}" placeholder="Cole o link da música (pode ser de dentro da playlist)">
      </label>
      <div class="row find-row">
        <button class="btn" type="button" id="findChord">🔎 Buscar cifra</button>
        <button class="btn" type="button" id="findBpm">⏱️ Buscar BPM</button>
        <button class="btn" type="button" id="tapBpm" title="Toque no ritmo da música, umas 4 vezes">👆 Medir BPM</button>
        <span class="muted small grow" id="findMsg"></span>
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
        <a class="btn" href="${existing ? `#/song/${existing.id}` : '#/songs'}" style="text-decoration:none">Cancelar</a>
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
  form.content.addEventListener('paste', () => setTimeout(() => {
    if (!hasTabs(form.content.value)) return;
    form.content.value = stripTabs(form.content.value); pv(); toast('Tablaturas removidas');
  }, 0));
  pv();

  // nome e artista pelo link (YouTube com a chave do ministério; Spotify sem chave)
  const fillFromLink = async () => {
    const link = form.link.value.trim();
    if (!link || !isLeader() || !cloud.sb || !/youtu|spotify\./.test(link)) return false;
    $('#findMsg').textContent = 'Lendo o link…';
    try {
      const r = await cloudLinkInfo(link);
      if (!form.title.value.trim() && r.title) form.title.value = r.title;
      if (!form.artist.value.trim() && r.artist) form.artist.value = r.artist;
      $('#findMsg').textContent = r.title ? `✓ ${r.title}${r.artist ? ' — ' + r.artist : ''}` : '';
      return true;
    } catch (err) { $('#findMsg').textContent = cloudError(err); return false; }
  };
  form.link.addEventListener('change', () => { if (!form.title.value.trim()) fillFromLink(); });
  // abre a busca numa aba nova (aberta já no toque, senão o iPhone bloqueia)
  const search = async q => {
    const w = window.open('about:blank', '_blank');
    if (!form.title.value.trim()) await fillFromLink();
    const name = [form.title.value.trim(), form.artist.value.trim()].filter(Boolean).join(' ');
    if (!name) { w?.close(); toast('Escreva o título (ou cole o link) primeiro'); return; }
    const url = 'https://www.google.com/search?q=' + encodeURIComponent(q + ' ' + name);
    if (w) w.location.href = url; else location.href = url;
  };
  $('#findChord').onclick = () => search('cifra');
  $('#findBpm').onclick = () => search('bpm');
  $('#tapBpm').onclick = () => {
    const v = metroTap();
    if (v && v >= 30 && v <= 260) { form.bpm.value = v; $('#tapBpm').textContent = `👆 ${v} BPM`; }
    else $('#tapBpm').textContent = '👆 de novo…';
    clearTimeout($('#tapBpm').t); $('#tapBpm').t = setTimeout(() => { if ($('#tapBpm')) $('#tapBpm').textContent = '👆 Medir BPM'; }, 2600);
  };

  const submitBtn = form.querySelector('[type=submit]');
  form.onsubmit = async e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    for (const k in data) data[k] = data[k].trim ? (k === 'content' ? cleanText(data[k]).replace(/\s+$/, '') : data[k].trim()) : data[k];
    const hadTabs = hasTabs(data.content);
    if (hadTabs) { data.content = stripTabs(data.content); toast('Tablaturas removidas'); }
    data.title = niceTitle(data.title); data.artist = niceTitle(data.artist);
    if (!data.key) data.key = detectKey(data.content);
    const link = cleanListenLink(data.link);
    delete data.link;
    data.youtube = /spotify\./.test(link) ? '' : link;
    data.spotify = /spotify\./.test(link) ? link : '';
    submitBtn.disabled = true;
    try {
      if (existing) {
        if (existing.key !== data.key) existing.tp = 0;
        Object.assign(existing, data, { updatedAt: Date.now() });
        if (existing.remote) await cloudSaveSong(existing);
        saveDB(); toast('Música salva');
        location.hash = `#/song/${existing.id}`;
      } else {
        let song = { id: uid(), tp: 0, createdAt: Date.now(), updatedAt: Date.now(), ...data };
        if (isLeader()) song = await cloudSaveSong(song); // vai direto para o ministério
        db.songs.push(song);
        saveDB(); toast(song.remote ? 'Música adicionada ao ministério' : 'Música adicionada');
        location.hash = `#/song/${song.id}`;
      }
    } catch (err) {
      toast(cloudError(err));
      submitBtn.disabled = false;
    }
  };
  $('#delBtn')?.addEventListener('click', async () => {
    const used = db.sets.filter(st => st.items.some(it => it.songId === existing.id));
    const msg = `Excluir "${existing.title}"?` + (existing.remote ? '\nEla sai do ministério para todos.' : '') + (used.length ? `\nEla também sai de ${used.length} repertório(s).` : '');
    if (!confirm(msg)) return;
    if (existing.remote) {
      try { await cloudDeleteSong(existing.id); } catch (err) { toast(cloudError(err)); return; }
    }
    db.songs = db.songs.filter(x => x.id !== existing.id);
    used.forEach(st => { st.items = st.items.filter(it => it.songId !== existing.id); });
    saveDB(); toast('Música excluída');
    location.hash = '#/songs';
  });
}

// ============================================================ repertórios
const fmtDate = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) : 'Sem data';

function viewSets() {
  setShell({ title: 'Repertórios', tab: 'sets' });
  const draw = () => {
    if (location.hash !== '#/sets') return;
    const today = localDate();
    // próximos primeiro (do mais perto ao mais longe), depois os que já passaram
    const next = db.sets.filter(s => (s.date || '9') >= today).sort((a, b) => (a.date || '9').localeCompare(b.date || '9'));
    const past = db.sets.filter(s => s.date && s.date < today).sort((a, b) => b.date.localeCompare(a.date));
    const li = st => `
        <li><a class="item" href="#/set/${st.id}">
          <div class="info"><div class="t">${esc(st.name || 'Repertório')}</div>
          <div class="s">${inMinistry() && !st.remote ? '📱 só neste aparelho · ' : ''}${esc(fmtDate(st.date))} · ${st.items.length} música(s)</div></div>
          <span class="muted">›</span>
        </a></li>`;
    view.innerHTML = `
      ${inMinistry() ? `<div class="sync-line"><span>👥 ${esc(cloud.ministry.name)}</span><button class="link-btn" id="syncBtn">↻ Atualizar</button></div>` : ''}
      <ul class="list">
        ${next.length || past.length ? next.map(li).join('') + (past.length ? `<li class="muted small" style="padding:12px 4px 4px">Já passaram</li>${past.map(li).join('')}` : '')
          : `<li class="empty">Nenhum repertório ainda.${!inMinistry() || isLeader() ? '<br>Crie um para o próximo culto com o botão +.' : ''}</li>`}
      </ul>`;
    $('#syncBtn')?.addEventListener('click', () => doSync(true));
  };
  const doSync = async manual => {
    try { await syncSongs(); draw(); if (manual) toast('Repertórios atualizados'); }
    catch (err) { if (manual) toast(cloudError(err)); }
  };
  draw();
  if (inMinistry()) doSync(false);

  if (inMinistry() && !isLeader()) return; // integrantes só veem
  const fab = document.createElement('button');
  fab.className = 'fab'; fab.textContent = '+'; fab.title = 'Novo repertório';
  fab.onclick = async () => {
    const today = new Date();
    const sunday = new Date(today); sunday.setDate(today.getDate() + ((7 - today.getDay()) % 7));
    const st = { id: uid(), name: 'Culto de domingo', date: localDate(sunday), notes: '', items: [] };
    db.sets.push(st); saveDB();
    if (isLeader()) {
      try { await cloudSaveSet(st); } catch (err) { toast(cloudError(err)); }
    }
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
  const canEdit = canEditSet(st); // líder, ou quem ministra este culto (só músicas e roteiro)
  const canMeta = !st.remote || isLeader(); // nome, data e exclusão: só o líder
  const ro = canMeta ? '' : 'readonly';
  view.innerHTML = `
    <div class="stack">
      ${st.remote ? `<p class="muted small" style="margin:0" id="cloudLine">${isLeader() ? '👥 Compartilhado com a equipe · as mudanças são salvas sozinhas' : canEdit ? '🎤 Você ministra este culto · as mudanças vão para a equipe' : '👥 Repertório do ministério'}</p>`
        : (isLeader() && inMinistry() ? `<p class="muted small" style="margin:0" id="upLine">👥 Enviando para a equipe…</p>` : '')}
      <div class="grid2">
        <label class="field">Nome<input id="stName" value="${esc(st.name)}" ${ro}></label>
        <label class="field">Data<input id="stDate" type="date" value="${esc(st.date)}" ${ro}></label>
      </div>
      ${canEdit || st.notes ? `<label class="field">📝 Roteiro (ordem, falas, repetições…)<textarea id="stNotes" rows="2" ${canEdit ? '' : 'readonly'}>${esc(st.notes)}</textarea></label>` : ''}
      ${st.remote && (canEdit || st.message) ? `<label class="field">📌 Observação para a equipe${canEdit ? ' <span class="muted small">(vai no fim da mensagem do WhatsApp)</span>' : ''}<textarea id="stMsg" rows="2" placeholder="ex.: chegar cedo, roupa preta, ensaio na sexta…" ${canEdit ? '' : 'readonly'}>${esc(st.message || '')}</textarea></label>` : ''}
      <div class="row">
        <button class="btn primary" id="playBtn">▶ Abrir repertório</button>
        <button class="btn" id="stageBtn">🎤 Palco</button>
        ${canEdit ? '<button class="btn" id="addBtn">+ Adicionar música</button>' : ''}
        <button class="btn" id="pdfBtn">📄 PDF</button>
        ${st.youtube ? `<a class="btn" href="${esc(st.youtube)}" target="_blank" rel="noopener" style="text-decoration:none">▶️ Playlist</a>` : ''}
        ${cloud.sb && st.remote && ((isLeader() && st.youtube) || (!isLeader() && isSetMinister(st))) ? '<button class="btn" id="ytSyncBtn">🔗 Links da playlist</button>' : ''}
        ${st.remote && (isLeader() || isSetMinister(st)) ? '<button class="btn" id="mkPlBtn">🎬 Criar playlist do culto</button>' : ''}
        ${canEdit ? '<button class="btn" id="waBtn">💬 WhatsApp</button>' : ''}
      </div>
      <ul class="list" id="items"></ul>
      ${canEdit && st.remote ? '<div class="min-bar" id="minBar"></div>' : ''}
      ${st.remote && canEdit ? `<div class="ready-row">
        <button class="btn ${st.readyAt ? '' : 'primary'}" id="readyBtn">📣 ${st.readyAt ? 'Avisar a equipe de novo' : 'Repertório pronto · avisar a equipe'}</button>
        <span class="muted small" id="readyInfo">${st.readyAt ? '✓ Equipe ' + esc(readyLabel(st)) : 'Cada pessoa escalada recebe as músicas no celular.'}</span>
      </div>` : ''}
      ${st.remote ? `<div class="card" id="teamCard">
        <div class="row"><h2 class="grow" style="margin:0">🎶 Escala</h2>
          ${isLeader() ? '<button class="btn sm" id="timesBtn">🕐 Horários</button><button class="btn sm primary" id="teamBtn">✏️ Escala</button>' : ''}</div>
        <div class="n-times" id="setTimes"></div>
        <div class="team" id="setTeam"><p class="muted small" style="margin:8px 0 0">Carregando…</p></div>
      </div>` : ''}
      ${canMeta ? '<div class="row"><span class="grow"></span><button class="btn danger sm" id="delSet">Excluir repertório</button></div>' : ''}
    </div>`;

  // repertório do ministério: salva na nuvem um pouco depois da última mudança
  let cloudTimer = null;
  const pushCloud = () => {
    if (!st.remote || !canEdit) return;
    clearTimeout(cloudTimer);
    $('#cloudLine') && ($('#cloudLine').textContent = '👥 Salvando…');
    cloudTimer = setTimeout(async () => {
      try { await saveSetCloud(st); $('#cloudLine') && ($('#cloudLine').textContent = '👥 Compartilhado com a equipe · salvo ✓'); }
      catch (err) { toast(cloudError(err)); $('#cloudLine') && ($('#cloudLine').textContent = '⚠️ Não salvou na nuvem: ' + cloudError(err)); }
    }, 1200);
  };
  const persist = () => {
    st.name = $('#stName').value.trim(); st.date = $('#stDate').value; st.notes = $('#stNotes')?.value || ''; if ($('#stMsg')) st.message = $('#stMsg').value;
    saveDB(); $('#title').textContent = st.name || 'Repertório'; pushCloud();
  };
  if (canMeta) ['stName', 'stDate'].forEach(i => { if ($('#' + i)) $('#' + i).oninput = persist; });
  if (canEdit && $('#stNotes')) $('#stNotes').oninput = persist;
  if (canEdit && $('#stMsg')) $('#stMsg').oninput = persist;
  // repertório do líder que ainda está só no aparelho: vai para a equipe sozinho
  if ($('#upLine')) cloudUploadSet(st).then(saved => {
    if (!location.hash.startsWith('#/set/' + st.id)) return;
    location.hash = `#/set/${saved.id}`;
    if (saved.id === st.id) route();
  }).catch(() => { if ($('#upLine')) $('#upLine').textContent = '📱 Sem internet: vai para a equipe quando a conexão voltar.'; });

  let lastTeam = [];
  let setMin = canEdit && st.remote ? setMinisterOf([]) : null;
  const drawMinBar = () => {
    const el = $('#minBar');
    if (!el) return;
    if (!setMin) { el.innerHTML = ''; return; }
    const diff = st.items.filter(it => { const s = getSong(it.songId); const k = s && ministerKey(s.id, setMin.roster); return k && semisTo(s, k) !== null && semisTo(s, k) !== (it.tp || 0); });
    const known = st.items.filter(it => ministerKey(it.songId, setMin.roster)).length;
    el.innerHTML = diff.length
      ? `<span>🎤 ${diff.length} música(s) fora do tom de <b>${esc(setMin.name)}</b></span><button class="btn sm primary" id="useMinKeys">Usar os tons de ${esc(setMin.name)}</button>`
      : `<span>🎤 Ministra: <b>${esc(setMin.name)}</b> · ${known ? `${known} música(s) já no tom dele(a)` : 'o tom que você escolher aqui fica guardado para as próximas vezes'}</span>`;
    $('#useMinKeys')?.addEventListener('click', () => {
      diff.forEach(it => { it.tp = semisTo(getSong(it.songId), ministerKey(it.songId, setMin.roster)); });
      saveDB(); drawItems(); pushCloud(); toast(`Tons de ${setMin.name} aplicados`);
    });
  };
  const drawTeam = () => {
    if (!st.remote || !$('#setTeam')) return;
    $('#setTimes').innerHTML = [
      st.startsAt ? `<span>⛪ Culto <b>${fmtTime(st.startsAt)}</b></span>` : '',
      st.arrivalAt ? `<span>🕐 Chegada <b>${fmtTime(st.arrivalAt)}</b></span>` : '',
      st.rehearsalAt ? `<span>🎤 Ensaio <b>${esc(fmtShort(st.rehearsalAt))} ${fmtTime(st.rehearsalAt)}</b></span>` : '',
    ].join('');
    cloudEventTeam(st.id).then(team => {
      lastTeam = team;
      if (canEdit) { setMin = setMinisterOf(team); st.minRoster = setMin; drawMinBar(); }
      const el = $('#setTeam');
      if (!el) return;
      const ok = team.filter(p => p.status === 'confirmed').length;
      el.innerHTML = team.length ? `<div class="muted small" style="margin:10px 0 4px">${ok} de ${team.length} confirmaram</div>
        ${team.map(p => `<div class="t-row${p.me ? ' me' : ''}">
          <span class="t-st ${p.status}">${p.status === 'confirmed' ? '✓' : p.status === 'declined' ? '✕' : '•'}</span>
          <b>${esc(p.name)}</b><span class="muted small">${esc(p.functions.join(' · '))}</span></div>`).join('')}`
        : `<p class="muted small" style="margin:8px 0 0">Ninguém escalado ainda.${isLeader() ? ' Toque em ✏️ Escala.' : ''}</p>`;
    }).catch(() => { const el = $('#setTeam'); if (el) el.innerHTML = '<p class="muted small" style="margin:8px 0 0">Sem conexão para ver a escala.</p>'; });
  };
  $('#teamBtn')?.addEventListener('click', () => openTeam(st, drawTeam));
  $('#readyBtn')?.addEventListener('click', e => notifyReady(st, e.target, async () => {
    if (cloudTimer) { clearTimeout(cloudTimer); cloudTimer = null; await saveSetCloud(st); }
  }).then(() => {
    if (!$('#readyBtn') || !st.readyAt) return;
    $('#readyBtn').textContent = '📣 Avisar a equipe de novo'; $('#readyBtn').classList.remove('primary');
    $('#readyInfo').textContent = '✓ Equipe ' + readyLabel(st);
  }));
  $('#timesBtn')?.addEventListener('click', () => openTimes(st, drawTeam));
  $('#ytSyncBtn')?.addEventListener('click', () => openYtSync(st.youtube, route));
  $('#mkPlBtn')?.addEventListener('click', () => openMakePlaylist(st));
  $('#waBtn')?.addEventListener('click', () => {
    if (!st.items.length && !lastTeam.length) { toast('Monte o time ou adicione músicas primeiro'); return; }
    window.open(whatsUrl(setShareText(st, lastTeam)), '_blank');
  });
  drawTeam();

  // quem monta vê se a música foi tocada há pouco (para não repetir demais)
  const recent = id => {
    if (!canEdit) return '';
    const h = songHistory(id);
    return h.last && h.days <= 21 && h.last < (st.date || '') ? ` · <span class="warn">${esc(historyLabel(h))}</span>` : '';
  };
  const drawItems = () => {
    st.items = st.items.filter(it => getSong(it.songId));
    $('#items').innerHTML = st.items.length ? st.items.map((it, i) => {
      const s = getSong(it.songId);
      const k = s.key ? transposeKey(s.key, it.tp || 0, useFlats(s, it.tp || 0)) : '';
      return `<li class="item" data-i="${i}">
        <span class="num">${i + 1}</span>
        <div class="info" data-open="${i}"><div class="t">${esc(s.title)}</div><div class="s">${esc(s.artist || '')}${recent(s.id)}</div>
          ${it.note ? `<div class="it-note">📝 ${esc(it.note)}</div>` : ''}</div>
        ${canEdit ? `<button class="icon-btn${it.note ? ' on' : ''}" data-note="${i}" aria-label="Nota para a banda">📝</button>` : ''}
        ${listenLink(s) ? `<a class="icon-btn" href="${esc(listenLink(s))}" target="_blank" rel="noopener" aria-label="Ouvir">${listenIcon(listenLink(s))}</a>` : ''}
        ${k && canEdit ? `<select class="key-sel" data-key="${i}" aria-label="Tom">${Array.from({ length: 12 }, (_, j) => j - 6).map(j => `<option value="${j}" ${j === (it.tp || 0) ? 'selected' : ''}>${esc(transposeKey(s.key, j, useFlats(s, j)))}</option>`).join('')}</select>`
          : k ? `<span class="badge">${esc(k)}</span>` : ''}
        ${canEdit ? `<button class="icon-btn" data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Subir">↑</button>
        <button class="icon-btn" data-down="${i}" ${i === st.items.length - 1 ? 'disabled' : ''} aria-label="Descer">↓</button>
        <button class="icon-btn" data-rm="${i}" aria-label="Remover">✕</button>` : ''}
      </li>`;
    }).join('') : '<li class="empty">Nenhuma música neste repertório.</li>';
    drawMinBar();
  };
  $('#items').onchange = e => {
    const sel = e.target.closest('[data-key]');
    if (!sel) return;
    const it = st.items[sel.dataset.key];
    it.tp = Number(sel.value);
    saveDB(); pushCloud();
    learnMinisterKey(setMin, it).then(drawMinBar);
  };
  $('#items').onclick = e => {
    const t = e.target.closest('[data-up],[data-down],[data-rm],[data-open],[data-note]');
    if (!t) return;
    const d = t.dataset;
    if (d.note !== undefined) {
      const it = st.items[d.note];
      const v = prompt('Nota para a banda nesta música (ex.: intro 2x, só voz e violão no 1º refrão, termina no refrão):', it.note || '');
      if (v === null) return;
      it.note = v.trim().slice(0, 200);
      saveDB(); drawItems(); pushCloud();
      return;
    }
    if (d.open !== undefined) { location.hash = `#/song/${st.items[d.open].songId}?set=${st.id}&i=${d.open}`; return; }
    if (d.up !== undefined) { const i = +d.up; [st.items[i - 1], st.items[i]] = [st.items[i], st.items[i - 1]]; }
    if (d.down !== undefined) { const i = +d.down; [st.items[i + 1], st.items[i]] = [st.items[i], st.items[i + 1]]; }
    if (d.rm !== undefined) st.items.splice(+d.rm, 1);
    saveDB(); drawItems(); pushCloud();
  };
  $('#stageBtn').onclick = () => {
    if (!st.items.length) { toast('Adicione músicas primeiro'); return; }
    location.hash = `#/palco?set=${st.id}&i=0`;
  };
  $('#playBtn').onclick = () => {
    if (!st.items.length) { toast('Adicione músicas primeiro'); return; }
    location.hash = `#/song/${st.items[0].songId}?set=${st.id}&i=0`;
  };
  // quem ministra sem ser líder escolhe só entre as músicas do ministério (as do aparelho não sobem por ele)
  $('#addBtn')?.addEventListener('click', () => openPicker(song => {
    const mk = setMin && ministerKey(song.id, setMin.roster);
    const t = mk ? semisTo(song, mk) : null;
    st.items.push({ songId: song.id, tp: t ?? (song.tp || 0) });
    saveDB(); drawItems(); toast(`"${song.title}" adicionada${t !== null ? ` no tom de ${setMin.name} (${mk})` : ''}`); pushCloud();
  }, { onlyRemote: st.remote && !isLeader() }));
  $('#pdfBtn').onclick = () => {
    if (!st.items.length) { toast('Adicione músicas primeiro'); return; }
    printSet(st);
  };
  $('#delSet')?.addEventListener('click', async () => {
    if (!confirm(`Excluir o repertório "${st.name}"?${st.remote ? ' Ele some para toda a equipe, junto com a escala desse culto.' : ''} As músicas continuam salvas.`)) return;
    if (st.remote) {
      try { clearTimeout(cloudTimer); await cloudDeleteSet(st.id); } catch (err) { toast(cloudError(err)); return; }
    }
    db.sets = db.sets.filter(x => x.id !== st.id); saveDB();
    location.hash = '#/sets';
  });
  $('#shareBtn').onclick = () => shareSet(st, lastTeam);
  drawItems();
}

function openPicker(onPick, { onlyRemote = false } = {}) {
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
    const songs = db.songs.slice().sort(byTitle).filter(s => (!onlyRemote || s.remote) && (!q || norm(s.title + ' ' + s.artist).includes(q)));
    $('.list', el).innerHTML = songs.map(s => `<li class="item" data-id="${s.id}">
      <div class="info"><div class="t">${esc(s.title)}</div><div class="s">${esc(s.artist || '')}${s.artist ? ' · ' : ''}<span class="${(songHistory(s.id).days ?? 99) <= 21 ? 'warn' : ''}">${esc(historyLabel(songHistory(s.id)))}</span></div></div>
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

// ============================================================ conta e ministério
const chips = arr => (arr || []).map(f => `<span class="chip">${esc(f)}</span>`).join('');

function viewAccount() {
  setShell({ title: 'Ministério', tab: 'account' });
  if (!cloud.sb) {
    view.innerHTML = `<div class="empty">Não foi possível falar com o servidor.<br>Verifique a internet.<br><br><button class="btn" onclick="location.reload()">Tentar de novo</button></div>`;
    return;
  }
  if (!cloud.user) return drawAuth('login');
  if (!cloud.ministry) return drawNoMinistry();
  return drawMinistry();
}

// botão que mostra "Aguarde…" e erros embaixo do formulário
async function busy(btn, msgEl, fn) {
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Aguarde…';
  if (msgEl) { msgEl.textContent = ''; msgEl.classList.remove('err'); }
  try { return await fn(); }
  catch (err) { if (msgEl) { msgEl.textContent = cloudError(err); msgEl.classList.add('err'); } else toast(cloudError(err)); }
  finally { btn.disabled = false; btn.textContent = label; }
}

// esqueceu a senha: o líder gera uma provisória pelo app (sem e-mail) e a pessoa cria outra ao entrar
function forgotPassword() {
  const el = document.createElement('div');
  el.className = 'picker';
  const ask = 'Oi! Esqueci minha senha do app Cifras do Louvor. Pode gerar uma senha nova pra mim? (Ministério → meu nome → 🔑 Gerar senha nova)';
  el.innerHTML = `<div class="sheet stack">
    <div class="row"><strong class="grow">🔑 Esqueci minha senha</strong><button class="icon-btn" data-close aria-label="Fechar">✕</button></div>
    <p style="margin:0">Peça ao <b>líder do louvor</b> uma senha nova. Ele gera pelo app e te manda.</p>
    <ol class="muted small" style="margin:0;padding-left:20px">
      <li>O líder te envia uma <b>senha provisória</b>.</li>
      <li>Entre aqui com o seu <b>e-mail</b> e essa senha.</li>
      <li>O app pede para você criar uma <b>senha nova</b>.</li>
    </ol>
    <a class="btn primary" href="${whatsUrl(ask)}" target="_blank" rel="noopener" style="text-decoration:none;text-align:center">💬 Pedir ao líder pelo WhatsApp</a>
    <p class="muted small" style="margin:0">Ainda não fez o primeiro acesso? Entre com o seu <b>nome</b> e a senha que o líder mandou.</p>
  </div>`;
  document.body.appendChild(el);
  el.onclick = e => { if (e.target === el || e.target.closest('[data-close]')) el.remove(); };
}
function changePassword() {
  const el = document.createElement('div');
  el.className = 'picker';
  el.innerHTML = `<div class="sheet">
    <div class="row"><strong class="grow">🔑 Trocar minha senha</strong><button class="icon-btn" data-close aria-label="Fechar">✕</button></div>
    <form class="stack" id="pwForm">
      <label class="field">Nova senha<input name="password" type="password" required minlength="6" autocomplete="new-password" placeholder="Pelo menos 6 caracteres"></label>
      <label class="field">Repita a nova senha<input name="again" type="password" required minlength="6" autocomplete="new-password"></label>
      <p class="form-msg" id="pwMsg"></p>
      <button class="btn primary" type="submit">Salvar senha</button>
    </form>
  </div>`;
  document.body.appendChild(el);
  el.onclick = e => { if (e.target === el || e.target.closest('[data-close]')) el.remove(); };
  const form = $('#pwForm', el);
  form.onsubmit = e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    const msg = $('#pwMsg', el);
    if (d.password !== d.again) { msg.textContent = 'As duas senhas não são iguais.'; msg.classList.add('err'); return; }
    busy(form.querySelector('[type=submit]'), msg, async () => {
      await cloudChangePassword(d.password);
      el.remove(); toast('Senha trocada ✓');
    });
  };
}

function drawAuth(mode) {
  const signup = mode === 'signup';
  view.innerHTML = `
    <div class="stack narrow">
      <div class="card stack">
        <div class="seg"><button data-m="login" class="${signup ? '' : 'on'}">Entrar</button><button data-m="signup" class="${signup ? 'on' : ''}">Criar conta</button></div>
        <form id="authForm" class="stack">
          ${signup ? '<label class="field">Seu nome<input name="nm" required autocomplete="name" placeholder="Como a equipe te chama"></label>' : ''}
          ${signup ? '<label class="field">E-mail<input name="email" type="email" required autocomplete="email" inputmode="email"></label>'
            : '<label class="field">E-mail ou nome<input name="email" required autocomplete="username" autocapitalize="none" placeholder="Primeiro acesso: use seu nome"></label>'}
          <label class="field">Senha<input name="password" type="password" required minlength="6" autocomplete="${signup ? 'new-password' : 'current-password'}" placeholder="${signup ? 'Pelo menos 6 caracteres' : ''}"></label>
          <p class="form-msg" id="authMsg"></p>
          <button class="btn primary" type="submit">${signup ? 'Criar conta' : 'Entrar'}</button>
        </form>
        ${signup ? '' : '<button class="link-btn" type="button" id="forgot">🔑 Esqueci minha senha</button>'}
      </div>
      <p class="muted small center">Com a conta você recebe as músicas, os cultos e os avisos do seu ministério.</p>
    </div>`;
  $$('.seg button').forEach(b => { b.onclick = () => drawAuth(b.dataset.m); });
  $('#forgot')?.addEventListener('click', forgotPassword);
  const form = $('#authForm');
  form.onsubmit = e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    busy(form.querySelector('[type=submit]'), $('#authMsg'), async () => {
      if (signup) {
        const r = await cloudSignUp(d.nm.trim(), d.email.trim(), d.password);
        if (r === 'confirm') {
          $('#authMsg').textContent = 'Conta criada! Abra o e-mail que enviamos, confirme e depois volte aqui para entrar.';
          return;
        }
      } else {
        await cloudSignIn(d.email.trim(), d.password);
      }
      toast(`Olá, ${cloud.user.name || 'bem-vindo'}!`);
      route();
    });
  };
}

// primeiro acesso de quem entrou com a senha provisória
function viewFirstAccess() {
  setShell({ title: 'Primeiro acesso', tab: 'account' });
  view.innerHTML = `
    <div class="stack narrow">
      <p class="greet">Olá, <b>${esc(cloud.user.name)}</b>! Falta só completar seu cadastro.</p>
      <div class="card">
        <form id="firstForm" class="stack">
          <label class="field">Seu e-mail<input name="email" type="email" required autocomplete="email" inputmode="email" value="${esc(/\.invalid$/.test(cloud.user.email || '') ? '' : cloud.user.email || '')}"></label>
          <label class="field">Data de nascimento<input name="birth" type="date" required min="1900-01-01" max="${localDate()}" autocomplete="bday"></label>
          <label class="field">Nova senha<input name="password" type="password" required minlength="6" autocomplete="new-password" placeholder="Pelo menos 6 caracteres"></label>
          <label class="field">Repita a nova senha<input name="again" type="password" required minlength="6" autocomplete="new-password"></label>
          <p class="form-msg" id="firstMsg"></p>
          <button class="btn primary" type="submit">Salvar e entrar</button>
        </form>
      </div>
      <p class="muted small center">Confira bem o e-mail: é com ele que você vai entrar da próxima vez. Sua data de nascimento só aparece para você e para os líderes.</p>
      <button class="link-btn" id="logout">Sair da conta</button>
    </div>`;
  const form = $('#firstForm');
  // senha nova pedida ao líder: a data de nascimento já estava salva
  cloudMyBirth().then(b => { if (b && !form.elements.birth.value) form.elements.birth.value = b; }).catch(() => {});
  form.onsubmit = e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    const msg = $('#firstMsg');
    if (d.password !== d.again) { msg.textContent = 'As duas senhas não são iguais.'; msg.classList.add('err'); return; }
    busy(form.querySelector('[type=submit]'), msg, async () => {
      await cloudCompleteAccess(d.email.trim(), d.birth, d.password);
      toast('Cadastro completo! 🙌');
      if (location.hash && location.hash !== '#/') location.hash = '#/'; else route();
    });
  };
  $('#logout').onclick = async () => { await cloudSignOut(); location.hash = '#/conta'; route(); };
}

// quem criou a própria conta informa a data de nascimento uma vez
function viewBirth() {
  setShell({ title: 'Complete seu cadastro', tab: 'account' });
  view.innerHTML = `
    <div class="stack narrow">
      <p class="greet">Olá, <b>${esc(cloud.user.name || cloud.user.email)}</b>! Falta só uma informação.</p>
      <div class="card">
        <form id="birthForm" class="stack">
          <label class="field">Data de nascimento<input name="birth" type="date" required min="1900-01-01" max="${localDate()}" autocomplete="bday"></label>
          <p class="form-msg" id="birthMsg"></p>
          <button class="btn primary" type="submit">Salvar e continuar</button>
        </form>
      </div>
      <p class="muted small center">O app pede só uma vez. Sua data de nascimento só aparece para você e para os líderes.</p>
      <button class="link-btn" id="logout">Sair da conta</button>
    </div>`;
  const form = $('#birthForm');
  form.onsubmit = e => {
    e.preventDefault();
    const birth = form.elements.birth.value;
    busy(form.querySelector('[type=submit]'), $('#birthMsg'), async () => {
      await cloudSaveBirth(birth);
      toast('Cadastro completo! 🙌');
      route();
    });
  };
  $('#logout').onclick = async () => { await cloudSignOut(); location.hash = '#/conta'; route(); };
}

function drawNoMinistry() {
  view.innerHTML = `
    <div class="stack narrow">
      <p class="muted">Olá, <b>${esc(cloud.user.name || cloud.user.email)}</b>!</p>
      <div class="card stack">
        <h2>Entrar no meu ministério</h2>
        <p class="muted small" style="margin:0">Peça o código de convite ao líder do louvor.</p>
        <form id="joinForm" class="row">
          <input class="search grow code-input" name="code" required maxlength="6" placeholder="ABC123" autocapitalize="characters" autocomplete="off">
          <button class="btn primary" type="submit">Entrar</button>
        </form>
        <p class="form-msg" id="joinMsg"></p>
      </div>
      <div class="card stack">
        <h2>Sou líder e quero criar o ministério</h2>
        <form id="createForm" class="row">
          <input class="search grow" name="name" required placeholder="Ex.: Louvor Igreja Central">
          <button class="btn" type="submit">Criar</button>
        </form>
        <p class="form-msg" id="createMsg"></p>
      </div>
      <button class="link-btn" id="logout">Sair da conta</button>
    </div>`;
  $('#joinForm').onsubmit = e => {
    e.preventDefault();
    busy(e.target.querySelector('button'), $('#joinMsg'), async () => {
      await cloudJoinMinistry(e.target.code.value);
      toast(`Você entrou em ${cloud.ministry.name}`);
      viewAccount();
    });
  };
  $('#createForm').onsubmit = e => {
    e.preventDefault();
    busy(e.target.querySelector('button'), $('#createMsg'), async () => {
      await cloudCreateMinistry(e.target.elements.namedItem('name').value);
      toast('Ministério criado!');
      viewAccount();
    });
  };
  $('#logout').onclick = async () => { await cloudSignOut(); viewAccount(); };
}

async function drawMinistry() {
  const leader = isLeader();
  const localCount = db.songs.filter(s => !s.remote).length;
  const localSets = db.sets.filter(s => !s.remote).length;
  view.innerHTML = `
    <div class="stack narrow">
      <div class="card">
        <div class="row"><h2 class="grow" style="margin:0">⛪ ${esc(cloud.ministry.name)}</h2><span class="badge">${leader ? 'Líder' : 'Integrante'}</span></div>
        <p style="margin:8px 0 4px"><b>${esc(cloud.user.name || cloud.user.email)}</b></p>
        <div class="chips">${chips(cloud.functions) || '<span class="muted small">Sem função definida</span>'}</div>
      </div>
      <div id="claimBox"></div>
      ${leader ? `<div class="card stack">
        <h2>Convidar a equipe</h2>
        <div class="row"><span class="code-box">${esc(cloud.ministry.join_code)}</span><span class="grow"></span><button class="btn primary" id="shareInvite">📤 Enviar convite</button></div>
        <p class="muted small" style="margin:0">Cada pessoa abre o app, cria a conta, digita o código e escolhe o próprio nome na lista.</p>
      </div>` : ''}
      ${leader && (localCount || localSets) ? `<div class="card stack">
        <h2>Só neste aparelho</h2>
        <p class="muted small" style="margin:0">Você tem ${[localCount ? `${localCount} música(s)` : '', localSets ? `${localSets} repertório(s)` : ''].filter(Boolean).join(' e ')} que a equipe ainda não vê.</p>
        <button class="btn primary" id="uploadBtn">⬆ Enviar para o ministério</button>
      </div>` : ''}
      <div class="card stack">
        <div class="row"><h2 class="grow" style="margin:0">Equipe</h2><span class="muted small" id="teamCount"></span></div>
        <ul class="list" id="team"><li class="muted small">Carregando…</li></ul>
      </div>
      <div class="row">
        <button class="link-btn" id="logout">Sair da conta</button>
        <button class="link-btn" id="chPw">🔑 Trocar senha</button>
        <span class="grow"></span>
        ${leader ? '' : '<button class="link-btn danger" id="leave">Sair do ministério</button>'}
      </div>
    </div>`;

  $('#logout').onclick = async () => { await cloudSignOut(); toast('Você saiu da conta'); viewAccount(); };
  $('#chPw').onclick = changePassword;
  $('#leave')?.addEventListener('click', async () => {
    if (!confirm(`Sair do ministério ${cloud.ministry.name}?`)) return;
    try { await cloudLeaveMinistry(); viewAccount(); } catch (err) { toast(cloudError(err)); }
  });
  $('#shareInvite')?.addEventListener('click', async () => {
    const url = location.origin + location.pathname;
    const text = `Entre no ministério "${cloud.ministry.name}" no app Cifras do Louvor:\n${url}\n\n1. Crie sua conta\n2. Vá em Ministério e digite o código: ${cloud.ministry.join_code}\n3. Toque no seu nome na lista`;
    try {
      if (navigator.share) await navigator.share({ title: 'Convite', text });
      else { await navigator.clipboard.writeText(text); toast('Convite copiado — cole no WhatsApp'); }
    } catch (e) { /* cancelado */ }
  });
  $('#uploadBtn')?.addEventListener('click', e => busy(e.target, null, async () => {
    const n = await cloudUploadLocalSongs((d, t) => { e.target.textContent = `Enviando ${d}/${t}…`; });
    toast(`Enviado: ${n.songs} música(s) e ${n.sets} repertório(s)`);
    drawMinistry();
  }));

  // equipe + lista pré-cadastrada
  try {
    const [members, roster] = await Promise.all([cloudMembers(), cloudRoster()]);
    if (location.hash !== '#/conta') return;
    const byUser = Object.fromEntries(roster.filter(r => r.user_id).map(r => [r.user_id, r]));
    const mine = byUser[cloud.user.id];
    const free = roster.filter(r => !r.user_id);
    if (!mine && free.length) {
      $('#claimBox').innerHTML = `<div class="card stack highlight">
        <h2>Quem é você na equipe?</h2>
        <p class="muted small" style="margin:0">Toque no seu nome para receber suas funções.</p>
        <div class="chips">${free.map(r => `<button class="chip pick" data-claim="${r.id}">${esc(r.name)}</button>`).join('')}</div>
      </div>`;
      $('#claimBox').onclick = e => {
        const b = e.target.closest('[data-claim]');
        if (!b) return;
        const r = free.find(x => x.id === b.dataset.claim);
        if (!confirm(`Você é ${r.name}?`)) return;
        busy(b, null, async () => { await cloudClaimRoster(r.id); toast(`Pronto, ${r.name}!`); drawMinistry(); });
      };
    }
    const rows = members.map(m => {
      const r = byUser[m.user_id];
      return `<li class="member" data-uid="${m.user_id}">
        <div class="info"><div class="t">${esc(r?.name || m.name)}${m.role === 'leader' ? ' <span class="badge">Líder</span>' : ''}</div>
        <div class="chips">${chips(m.functions)}</div></div>
        ${leader && r ? `<button class="btn sm" data-access="${r.id}" hidden>📤 Reenviar</button>` : ''}
        ${leader ? '<span class="muted">✏️</span>' : ''}
      </li>`;
    });
    const pending = free.map(r => `<li class="member pending" data-rid="${r.id}">
        <div class="info"><div class="t">${esc(r.name)} <span class="muted small">· ainda não entrou</span></div>
        <div class="chips">${chips(r.functions)}</div></div>
        ${leader ? `<button class="btn sm" data-access="${r.id}">🔑 Criar acesso</button>` : ''}</li>`);
    $('#team').innerHTML = rows.join('') + pending.join('');
    $('#teamCount').textContent = `${members.length} no app${free.length ? ` · ${free.length} a entrar` : ''}`;
    if (leader) {
      $('#team').onclick = e => {
        const acc = e.target.closest('[data-access]');
        if (acc) { const r = roster.find(x => x.id === acc.dataset.access); createAccess(r, !!r.user_id); return; }
        const li = e.target.closest('[data-uid]');
        if (!li) return;
        const m = members.find(x => x.user_id === li.dataset.uid);
        editMember(m, byUser[m.user_id]?.name || m.name, byUser[m.user_id]);
      };
      // quem recebeu a senha provisória e ainda não entrou: dá para reenviar
      cloudPendingAccess().then(ids => ids.forEach(id => {
        const b = $(`#team [data-access="${id}"]`);
        if (!b) return;
        b.hidden = false;
        $('.t', b.closest('li'))?.insertAdjacentHTML('beforeend', ' <span class="muted small">· falta o primeiro acesso</span>');
      })).catch(() => {});
    }
  } catch (err) {
    $('#team').innerHTML = `<li class="muted small">${esc(cloudError(err))}</li>`;
  }
}

// o líder define a senha provisória; a pessoa troca no primeiro acesso
function createAccess(r, again = false) {
  const recover = again === 'recover';
  const el = document.createElement('div');
  el.className = 'picker';
  el.innerHTML = `<div class="sheet">
    <div class="row"><strong class="grow">${recover ? 'Senha nova' : again ? 'Reenviar acesso' : 'Criar acesso'}: ${esc(r.name)}</strong><button class="icon-btn" data-close aria-label="Fechar">✕</button></div>
    <form class="stack" id="accForm">
      <p class="muted small" style="margin:0">${recover
        ? `${esc(r.name)} entra com o <b>e-mail</b> dele(a) e esta senha provisória. <b>A senha antiga deixa de funcionar.</b> Ao entrar, o app pede para criar uma senha nova.`
        : `${esc(r.name)} entra com o nome <b>${esc(loginSlug(r.name))}</b> e esta senha provisória.${again ? ' <b>A senha anterior deixa de funcionar.</b>' : ''} No primeiro acesso, o app pede e-mail, data de nascimento e uma senha nova.`}</p>
      <label class="field">Senha provisória<input name="password" required minlength="6" autocomplete="off" autocapitalize="none" placeholder="Pelo menos 6 caracteres"></label>
      <button class="link-btn" type="button" id="suggest">🎲 Sugerir senha</button>
      <p class="form-msg" id="accMsg"></p>
      <button class="btn primary" type="submit">${again ? 'Gerar nova senha' : 'Criar acesso'}</button>
    </form>
  </div>`;
  document.body.appendChild(el);
  let created = false;
  el.onclick = e => { if (e.target === el || e.target.closest('[data-close]')) { el.remove(); if (created) drawMinistry(); } };
  const form = $('#accForm', el);
  $('#suggest', el).onclick = () => {
    form.elements.password.value = [...crypto.getRandomValues(new Uint32Array(8))].map(n => 'abcdefghjkmnpqrstuvwxyz23456789'[n % 31]).join('');
  };
  form.onsubmit = e => {
    e.preventDefault();
    const password = form.elements.password.value;
    busy(form.querySelector('[type=submit]'), $('#accMsg', el), async () => {
      const { login } = await cloudCreateAccess(r.id, password, again);
      created = true;
      const text = recover
        ? `Oi, ${r.name}! Sua senha nova do app Cifras do Louvor:\n${location.origin + location.pathname}#/conta\n\nE-mail: ${login}\nSenha provisória: ${password}\n\nAo entrar, o app pede para você criar uma senha nova.`
        : `Oi, ${r.name}! Seu acesso ao app Cifras do Louvor:\n${location.origin + location.pathname}#/conta\n\nNome: ${login}\nSenha provisória: ${password}\n\nNo primeiro acesso, o app pede seu e-mail, sua data de nascimento e uma senha nova.`;
      form.innerHTML = `<p style="margin:0">✓ ${again ? 'Nova senha criada' : 'Acesso criado'} para <b>${esc(r.name)}</b>.</p>
        <p class="muted small" style="margin:0">Envie agora. Se esquecer, use <b>📤 Reenviar</b> na lista da equipe.</p>
        <button class="btn primary" type="button" id="sendAcc">📤 Enviar para ${esc(r.name)}</button>`;
      $('#sendAcc', el).onclick = async () => {
        try {
          if (navigator.share) await navigator.share({ text });
          else { await navigator.clipboard.writeText(text); toast('Mensagem copiada. Cole no WhatsApp'); }
        } catch (err) { /* cancelado */ }
      };
    });
  };
}

function editMember(m, name, r) {
  const el = document.createElement('div');
  el.className = 'picker';
  el.innerHTML = `<div class="sheet">
    <div class="row"><strong class="grow">${esc(name)}</strong><button class="icon-btn" data-close aria-label="Fechar">✕</button></div>
    <div class="muted small">Funções</div>
    <div class="chips">${FUNCTIONS.map(f => `<label class="chip check"><input type="checkbox" value="${esc(f)}" ${m.functions.includes(f) ? 'checked' : ''}> ${esc(f)}</label>`).join('')}</div>
    <label class="chip check" style="align-self:flex-start"><input type="checkbox" id="isLeader" ${m.role === 'leader' ? 'checked' : ''}> Líder (monta cultos e edita músicas)</label>
    <p class="form-msg" id="memMsg"></p>
    <button class="btn primary" id="memSave">Salvar</button>
    ${r && m.role !== 'leader' && m.user_id !== cloud.user.id ? `<button class="btn" id="memPw">🔑 Gerar senha nova (esqueceu a senha)</button>` : ''}
  </div>`;
  document.body.appendChild(el);
  el.onclick = e => { if (e.target === el || e.target.closest('[data-close]')) el.remove(); };
  $('#memPw', el)?.addEventListener('click', () => { el.remove(); createAccess(r, 'recover'); });
  $('#memSave', el).onclick = e => busy(e.target, $('#memMsg', el), async () => {
    const functions = $$('.chips input:checked', el).map(i => i.value);
    const role = $('#isLeader', el).checked ? 'leader' : 'member';
    if (m.user_id === cloud.user.id && role !== 'leader' && !confirm('Tirar o seu próprio acesso de líder?')) return;
    await cloudUpdateMember(m.user_id, { functions, role });
    if (m.user_id === cloud.user.id) await cloudRefresh();
    el.remove();
    toast('Equipe atualizada');
    drawMinistry();
  });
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
        <div class="field">Cores
          <div class="swatches" id="palettes">${PALETTES.map(([k, n]) => `<button class="swatch${(prefs.palette || 'azul') === k ? ' on' : ''}" data-pal="${k}">
            <span class="sw-dot" data-palette="${k}"></span><span>${esc(n)}</span></button>`).join('')}</div>
        </div>
        <label class="field">Sustenidos ou bemóis ao transpor
          <select id="acc"><option value="auto">Automático pelo tom</option><option value="sharp">Sempre sustenido (♯)</option><option value="flat">Sempre bemol (♭)</option></select>
        </label>
      </div>
      <face-id ajustes></face-id>
      ${inMinistry() && cloud.sb ? `<div class="card stack" id="pushBox">
        <h2>🔔 Avisos no celular</h2>
        <p class="muted small" style="margin:0" id="pushTxt">Verificando…</p>
        <p class="msg" id="pushMsg"></p>
        <div class="row" id="pushBtns"></div>
      </div>` : ''}
      ${isLeader() && cloud.sb ? `<div class="card stack" id="ytBox">
        <h2>▶️ YouTube</h2>
        <p class="muted small" style="margin:0" id="ytTxt">Verificando…</p>
        <div class="row" id="ytKeyRow" hidden>
          <label class="field grow"><input id="ytKey" type="password" autocomplete="off" placeholder="Chave (começa com AIza…)"></label>
          <button class="btn primary" id="ytKeySave">Salvar</button>
        </div>
        <p class="msg" id="ytMsg"></p>
        <div class="row" id="ytBtns" hidden>
          <button class="btn primary" id="ytSync">🔗 Puxar links de uma playlist</button>
          <button class="btn sm" id="ytChange">Trocar chave</button>
        </div>
      </div>` : ''}
      ${!inMinistry() || isLeader() ? `<div class="card stack">
        <h2>Backup e compartilhamento</h2>
        <p class="muted small" style="margin:0">As músicas ficam salvas neste aparelho. Exporte um arquivo para fazer backup ou enviar para outro integrante do ministério, que pode importar no app dele.</p>
        <div class="row">
          <button class="btn primary" id="exp">⬇ Exportar backup</button>
          <label class="btn">⬆ Importar arquivo<input type="file" id="imp" accept=".json,application/json" hidden></label>
        </div>
        <p class="muted small" style="margin:0">${db.songs.length} música(s) · ${db.sets.length} repertório(s)</p>
      </div>` : ''}
      <p class="muted small" style="text-align:center">Cifras do Louvor · feito para servir 🙏<br><span id="appVer"></span></p>
    </div>`;
  window.caches?.keys().then(ks => { const v = ks.map(k => k.match(/^cifras-v(\d+)$/)?.[1]).filter(Boolean).sort((a, b) => b - a)[0]; if (v && $('#appVer')) $('#appVer').textContent = 'Versão ' + v; });
  if ($('#pushBox')) {
    const drawPush = async () => {
      const st = await pushState().catch(() => 'unsupported');
      $('#pushTxt').innerHTML = {
        on: 'Ligados neste celular. Você recebe: quando for escalado, quando o repertório ficar pronto e na véspera do ensaio e do culto (quem ministra, também 7 dias antes).',
        off: 'Desligados. Ative para ser avisado das suas escalas.',
        denied: 'Bloqueados. Libere as notificações deste app nas configurações do celular.',
        install: 'No iPhone, adicione o app à tela de início (Compartilhar → Adicionar à Tela de Início) e abra por lá para ativar.',
        unsupported: 'Este navegador não recebe avisos.',
      }[st];
      $('#pushBtns').innerHTML = st === 'off' ? '<button class="btn primary" id="pOn">Ativar avisos</button>'
        : st === 'on' ? '<button class="btn" id="pTest">Mandar aviso de teste</button>' : '';
      $('#pOn')?.addEventListener('click', e => busy(e.target, $('#pushMsg'), async () => { await cloudPushEnable(); toast('Avisos ativados 🔔'); drawPush(); }));
      $('#pTest')?.addEventListener('click', e => busy(e.target, $('#pushMsg'), async () => {
        await cloudPushEnable(); // garante que este celular está cadastrado
        const r = await cloudPushTest();
        toast(r?.ok ? 'Aviso enviado — confira as notificações' : 'Não chegou em nenhum aparelho');
      }));
    };
    drawPush();
  }
  if ($('#ytBox')) {
    const drawYt = has => {
      $('#ytTxt').textContent = has ? 'Ligado ✓ O app lê a playlist e coloca o link certo em cada música.'
        : 'Cole a chave da API do YouTube para o app ler as playlists. Ela fica guardada no servidor, só o líder usa.';
      $('#ytKeyRow').hidden = has; $('#ytBtns').hidden = !has;
    };
    cloudYoutubeStatus().then(drawYt).catch(err => { $('#ytTxt').textContent = cloudError(err); drawYt(false); });
    $('#ytKeySave').onclick = e => busy(e.target, $('#ytMsg'), async () => {
      await cloudYoutubeSetKey($('#ytKey').value); $('#ytKey').value = ''; toast('YouTube ligado ▶️'); drawYt(true);
    });
    $('#ytChange').onclick = () => { $('#ytKeyRow').hidden = false; $('#ytKey').focus(); };
    $('#ytSync').onclick = () => openYtSync(db.sets.find(x => x.remote && x.youtube && x.date >= localDate())?.youtube || '', () => {});
  }
  $('#theme').value = prefs.theme;
  $('#acc').value = prefs.accidentals;
  $('#theme').onchange = e => { prefs.theme = e.target.value; savePrefs(); applyTheme(); };
  $('#palettes').onclick = e => {
    const b = e.target.closest('[data-pal]');
    if (!b) return;
    prefs.palette = b.dataset.pal; savePrefs(); applyTheme();
    $('#palettes').querySelectorAll('.swatch').forEach(x => x.classList.toggle('on', x === b));
  };
  $('#acc').onchange = e => { prefs.accidentals = e.target.value; savePrefs(); };
  if ($('#exp')) $('#exp').onclick = () => {
    const blob = new Blob([JSON.stringify({ app: 'cifras-do-louvor', version: 1, exportedAt: new Date().toISOString(), ...db }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `cifras-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  if ($('#imp')) $('#imp').onchange = async e => {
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
const cloudOk = cloudInit();
window.FaceID?.iniciar({
  app: 'cifras', titulo: 'Cifras do Louvor', frase: 'Músicas, repertórios e escala', icone: 'icon.svg', aviso: toast,
  sair: async () => { await cloudSignOut(); location.hash = '#/conta'; },
  logado: () => !!cloud.user, ocupado: () => document.body.classList.contains('stage'),
});
route();
if (cloudOk) {
  cloudRefresh().then(() => {
    const h = location.hash || '#/';
    if (cloud.firstAccess || cloud.needBirth || h === '#/' || h === '#/songs' || h.startsWith('#/conta')) route();
  }).catch(() => { /* sem internet: segue com os dados do aparelho */ });
  // celular e computador ao mesmo tempo: ao voltar para o app, busca o que mudou no outro aparelho
  let refreshing = false;
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || refreshing || !cloud.user || Date.now() - (cloud.lastSync || 0) < 30e3) return;
    refreshing = true;
    try {
      localStorage.removeItem('cifras.next');
      await cloudRefresh();
      const h = location.hash || '#/';
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || $('.picker');
      if (!typing && /^#\/(songs|sets|conta)?$/.test(h)) route();
    } catch (e) { /* sem internet */ } finally { refreshing = false; }
  });
}
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  const hadVersion = !!navigator.serviceWorker.controller;
  let updated = false;
  // versão nova: recarrega na hora, ou ao sair da tela se a pessoa estiver digitando
  const applyUpdate = () => {
    if (!updated || /^#\/(edit|new)/.test(location.hash) || $('.picker') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) return;
    updated = false;
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadVersion) { updated = true; applyUpdate(); } });
  window.addEventListener('hashchange', applyUpdate);
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    // no celular o app fica aberto em segundo plano: procura versão nova quando a pessoa volta
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { reg.update().catch(() => {}); applyUpdate(); } });
  }).catch(() => {});
}
