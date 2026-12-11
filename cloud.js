'use strict';
/* Conta, ministério e sincronização das músicas com o Supabase.
   Se o Supabase não carregar (sem internet), o app continua funcionando com os dados salvos no aparelho. */

const CLOUD_KEY = 'cifras.cloud';
const cloud = Object.assign(
  { sb: null, user: null, ministry: null, role: null, functions: [], syncing: false, lastSync: 0 },
  (() => { try { return JSON.parse(localStorage.getItem(CLOUD_KEY)) || {}; } catch (e) { return {}; } })(),
  { sb: null, syncing: false }
);
const cloudSave = () => localStorage.setItem(CLOUD_KEY, JSON.stringify({
  user: cloud.user, ministry: cloud.ministry, role: cloud.role, functions: cloud.functions, lastSync: cloud.lastSync,
}));
const inMinistry = () => !!(cloud.user && cloud.ministry);
const isLeader = () => inMinistry() && cloud.role === 'leader';
const canEditSong = s => !s.remote || isLeader();

function cloudError(err) {
  const m = String(err?.message || err || '');
  if (/Invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.';
  if (/already registered|already exists/i.test(m)) return 'Este e-mail já tem conta. Use "Entrar".';
  if (/at least 6/i.test(m)) return 'A senha precisa ter pelo menos 6 caracteres.';
  if (/Email not confirmed/i.test(m)) return 'Confirme seu e-mail pelo link que enviamos antes de entrar.';
  if (/invalid code/i.test(m)) return 'Código de convite não encontrado.';
  if (/already claimed/i.test(m)) return 'Esse nome já foi escolhido por outra pessoa. Fale com o líder.';
  if (/valid email|invalid format/i.test(m)) return 'E-mail inválido.';
  if (/rate limit/i.test(m)) return 'Muitas tentativas. Espere alguns minutos e tente de novo.';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Sem conexão com a internet.';
  return 'Algo deu errado: ' + m;
}

function cloudInit() {
  if (!window.supabase || !window.CIFRAS_CONFIG?.url) return false;
  cloud.sb = window.supabase.createClient(CIFRAS_CONFIG.url, CIFRAS_CONFIG.key, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'cifras.auth' },
  });
  return true;
}

// lê a sessão, o ministério e sincroniza as músicas
async function cloudRefresh() {
  if (!cloud.sb) return;
  const { data: { session } } = await cloud.sb.auth.getSession();
  if (!session) { if (cloud.user) cloudForget(); return; }
  const u = session.user;
  cloud.user = { id: u.id, email: u.email, name: u.user_metadata?.name || '' };
  const { data, error } = await cloud.sb.from('members')
    .select('role, functions, ministries(id, name, join_code)')
    .eq('user_id', u.id).eq('active', true).limit(1);
  if (error) throw error;
  const mem = data && data[0];
  cloud.ministry = mem ? mem.ministries : null;
  cloud.role = mem ? mem.role : null;
  cloud.functions = mem ? mem.functions : [];
  cloudSave();
  if (cloud.ministry) await syncSongs();
}

function cloudForget() {
  cloud.user = null; cloud.ministry = null; cloud.role = null; cloud.functions = []; cloud.lastSync = 0;
  cloudSave();
  localStorage.removeItem('cifras.next');
  // músicas do ministério saem do aparelho; as que eram só locais continuam
  db.songs = db.songs.filter(s => !s.remote);
  saveDB();
}

// ---------------------------------------------------------------- conta
async function cloudSignUp(name, email, password) {
  const { data, error } = await cloud.sb.auth.signUp({ email, password, options: { data: { name } } });
  if (error) throw error;
  if (!data.session) return 'confirm';
  await cloudRefresh();
  return 'ok';
}
async function cloudSignIn(email, password) {
  const { error } = await cloud.sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  await cloudRefresh();
}
async function cloudSignOut() {
  await cloud.sb.auth.signOut().catch(() => {});
  cloudForget();
}

// ---------------------------------------------------------------- ministério
async function cloudCreateMinistry(name) {
  const { error } = await cloud.sb.rpc('create_ministry', { p_name: name });
  if (error) throw error;
  await cloudRefresh();
}
async function cloudJoinMinistry(code) {
  const { error } = await cloud.sb.rpc('join_ministry', { p_code: code });
  if (error) throw error;
  await cloudRefresh();
}
async function cloudLeaveMinistry() {
  const { error } = await cloud.sb.from('members').delete()
    .eq('ministry_id', cloud.ministry.id).eq('user_id', cloud.user.id);
  if (error) throw error;
  cloud.ministry = null; cloud.role = null; cloud.functions = [];
  db.songs = db.songs.filter(s => !s.remote);
  saveDB(); cloudSave();
}
async function cloudMembers() {
  const { data, error } = await cloud.sb.from('members')
    .select('user_id, role, functions, joined_at')
    .eq('ministry_id', cloud.ministry.id).eq('active', true);
  if (error) throw error;
  const ids = data.map(m => m.user_id);
  const { data: profs } = await cloud.sb.from('profiles').select('id, name').in('id', ids);
  const names = Object.fromEntries((profs || []).map(p => [p.id, p.name]));
  return data.map(m => ({ ...m, name: names[m.user_id] || '(sem nome)' }))
    .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name, 'pt-BR') : a.role === 'leader' ? -1 : 1));
}
async function cloudUpdateMember(userId, patch) {
  const { error } = await cloud.sb.from('members').update(patch)
    .eq('ministry_id', cloud.ministry.id).eq('user_id', userId);
  if (error) throw error;
}

const FUNCTIONS = ['Ministrante', 'Backing vocal', 'Violão', 'Teclado', 'Baixo', 'Bateria', 'Guitarra', 'Sonoplastia'];

async function cloudRoster() {
  const { data, error } = await cloud.sb.from('roster').select('id, name, functions, leader, user_id')
    .eq('ministry_id', cloud.ministry.id).order('name');
  if (error) throw error;
  return data;
}
async function cloudClaimRoster(id) {
  const { error } = await cloud.sb.rpc('claim_roster', { p_id: id });
  if (error) throw error;
  await cloudRefresh();
}

// ---------------------------------------------------------------- escala
// próximo culto: primeiro um em que a pessoa está escalada; se não houver, o próximo do ministério
async function cloudNextEvent() {
  const since = new Date(Date.now() - 3 * 3600e3).toISOString(); // inclui o culto que está acontecendo
  const { data: mine, error } = await cloud.sb.from('event_team')
    .select('event_id, function, status').eq('user_id', cloud.user.id);
  if (error) throw error;
  const myIds = [...new Set(mine.map(m => m.event_id))];
  let ev = null;
  if (myIds.length) {
    const { data } = await cloud.sb.from('events').select('*').in('id', myIds)
      .gte('starts_at', since).order('starts_at').limit(1);
    ev = data && data[0];
  }
  if (!ev) {
    const { data } = await cloud.sb.from('events').select('*').eq('ministry_id', cloud.ministry.id)
      .gte('starts_at', since).order('starts_at').limit(1);
    ev = data && data[0];
  }
  if (!ev) return { none: true };
  const here = mine.filter(m => m.event_id === ev.id);
  return { event: ev, functions: here.map(m => m.function), status: here[0]?.status || null, scaled: here.length > 0,
    team: await cloudEventTeam(ev.id) };
}
// time do culto, agrupado por pessoa: [{ name, functions, status, me }]
async function cloudEventTeam(eventId) {
  const { data, error } = await cloud.sb.from('event_team')
    .select('function, status, user_id, roster_id, roster(name)').eq('event_id', eventId);
  if (error) throw error;
  const noName = [...new Set(data.filter(r => !r.roster && r.user_id).map(r => r.user_id))];
  const names = {};
  if (noName.length) {
    const { data: ps } = await cloud.sb.from('profiles').select('id, name').in('id', noName);
    (ps || []).forEach(p => { names[p.id] = p.name; });
  }
  const people = new Map();
  for (const r of data) {
    const key = r.roster_id || r.user_id;
    if (!people.has(key)) people.set(key, { name: r.roster?.name || names[r.user_id] || '—', functions: [], status: r.status, me: r.user_id === cloud.user.id });
    people.get(key).functions.push(r.function);
  }
  const order = f => { const i = FUNCTIONS.indexOf(f); return i < 0 ? 99 : i; };
  return [...people.values()].sort((a, b) => Math.min(...a.functions.map(order)) - Math.min(...b.functions.map(order)));
}
async function cloudRespond(eventId, status) {
  const { error } = await cloud.sb.rpc('respond_event', { p_event: eventId, p_status: status });
  if (error) throw error;
}

// ---------------------------------------------------------------- músicas
const SONG_FIELDS = ['title', 'artist', 'key', 'bpm', 'sig', 'tags', 'content', 'youtube', 'spotify'];
const songRow = s => {
  const row = { ministry_id: cloud.ministry.id };
  for (const f of SONG_FIELDS) row[f] = f === 'sig' ? (Number(s.sig) || 4) : String(s[f] ?? '');
  return row;
};
function rowToSong(r, local) {
  return {
    id: r.id, remote: true,
    title: r.title, artist: r.artist, key: r.key, bpm: r.bpm, sig: r.sig, tags: r.tags, content: r.content,
    youtube: r.youtube, spotify: r.spotify,
    createdAt: Date.parse(r.created_at), updatedAt: Date.parse(r.updated_at),
    tp: local?.tp || 0, capo: local?.capo || 0, // tom e capo pessoais ficam no aparelho
  };
}

async function syncSongs() {
  if (!inMinistry() || cloud.syncing) return;
  cloud.syncing = true;
  try {
    const { data, error } = await cloud.sb.from('songs').select('*').eq('ministry_id', cloud.ministry.id);
    if (error) throw error;
    const local = Object.fromEntries(db.songs.map(s => [s.id, s]));
    const remote = data.map(r => rowToSong(r, local[r.id]));
    db.songs = [...db.songs.filter(s => !s.remote), ...remote];
    cloud.lastSync = Date.now();
    saveDB(); cloudSave();
  } finally {
    cloud.syncing = false;
  }
}

async function cloudSaveSong(song) {
  if (song.remote) {
    const { data, error } = await cloud.sb.from('songs').update(songRow(song)).eq('id', song.id).select().single();
    if (error) throw error;
    Object.assign(song, rowToSong(data, song));
    return song;
  }
  const { data, error } = await cloud.sb.from('songs').insert(songRow(song)).select().single();
  if (error) throw error;
  return rowToSong(data, song);
}
async function cloudDeleteSong(id) {
  const { error } = await cloud.sb.from('songs').delete().eq('id', id);
  if (error) throw error;
}

// envia as músicas que estão só neste aparelho para o ministério (líder)
async function cloudUploadLocalSongs(onProgress) {
  const locals = db.songs.filter(s => !s.remote);
  let done = 0;
  for (const s of locals) {
    const saved = await cloudSaveSong(s);
    // troca o id nos repertórios locais
    db.sets.forEach(st => st.items.forEach(it => { if (it.songId === s.id) it.songId = saved.id; }));
    db.songs = db.songs.filter(x => x.id !== s.id);
    db.songs.push(saved);
    saveDB();
    onProgress && onProgress(++done, locals.length);
  }
  return done;
}
