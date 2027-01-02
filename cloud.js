'use strict';
/* Conta, ministério e sincronização das músicas com o Supabase.
   Se o Supabase não carregar (sem internet), o app continua funcionando com os dados salvos no aparelho. */

const CLOUD_KEY = 'cifras.cloud';
const cloud = Object.assign(
  { sb: null, user: null, firstAccess: false, ministry: null, role: null, functions: [], syncing: false, lastSync: 0 },
  (() => { try { return JSON.parse(localStorage.getItem(CLOUD_KEY)) || {}; } catch (e) { return {}; } })(),
  { sb: null, syncing: false, needBirth: false } // needBirth só vale depois de falar com o servidor: sem internet não bloqueia
);
const cloudSave = () => localStorage.setItem(CLOUD_KEY, JSON.stringify({
  user: cloud.user, firstAccess: cloud.firstAccess, ministry: cloud.ministry, role: cloud.role, functions: cloud.functions, lastSync: cloud.lastSync, myRoster: cloud.myRoster, myName: cloud.myName,
}));
const inMinistry = () => !!(cloud.user && cloud.ministry);
const isLeader = () => inMinistry() && cloud.role === 'leader';
const canEditSong = s => !s.remote || isLeader();

function cloudError(err) {
  if (err?.friendly) return err.message;
  const m = String(err?.message || err || '');
  if (/Invalid login credentials/i.test(m)) return 'Nome/e-mail ou senha incorretos. Se já fez o primeiro acesso, entre com seu e-mail.';
  if (/already registered|already exists/i.test(m)) return 'Este e-mail já tem conta. Use "Entrar".';
  if (/at least 6/i.test(m)) return 'A senha precisa ter pelo menos 6 caracteres.';
  if (/Email not confirmed/i.test(m)) return 'Confirme seu e-mail pelo link que enviamos antes de entrar.';
  if (/invalid code/i.test(m)) return 'Código de convite não encontrado.';
  if (/already claimed/i.test(m)) return 'Esse nome já foi escolhido por outra pessoa. Fale com o líder.';
  if (/valid email|invalid format/i.test(m)) return 'E-mail inválido.';
  if (/rate limit/i.test(m)) return 'Muitas tentativas. Espere alguns minutos e tente de novo.';
  if (/Failed to send a request|Failed to fetch|NetworkError|network/i.test(m)) return 'Sem conexão com a internet.';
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
  cloud.firstAccess = u.app_metadata?.first_access === true;
  const { data, error } = await cloud.sb.from('members')
    .select('role, functions, ministries(id, name, join_code)')
    .eq('user_id', u.id).eq('active', true).limit(1);
  if (error) throw error;
  const mem = data && data[0];
  cloud.ministry = mem ? mem.ministries : null;
  cloud.role = mem ? mem.role : null;
  cloud.functions = mem ? mem.functions : [];
  const priv = await cloud.sb.from('member_private').select('user_id').eq('user_id', u.id).maybeSingle();
  cloud.needBirth = !cloud.firstAccess && !priv.error && !priv.data;
  cloudSave();
  if (cloud.ministry) await syncSongs();
}

function cloudForget() {
  cloud.user = null; cloud.firstAccess = false; cloud.needBirth = false; cloud.ministry = null; cloud.role = null; cloud.functions = []; cloud.lastSync = 0; cloud.myRoster = null; cloud.myName = null; db.mkeys = [];
  cloudSave();
  localStorage.removeItem('cifras.next');
  // músicas do ministério saem do aparelho; as que eram só locais continuam
  db.songs = db.songs.filter(s => !s.remote);
  db.sets = db.sets.filter(s => !s.remote);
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
// quem recebeu o acesso do líder entra com o nome ("Davi Clemes" -> davi.clemes@acesso.invalid)
const loginSlug = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');
async function cloudSignIn(who, password) {
  const email = who.includes('@') ? who : loginSlug(who) + '@acesso.invalid';
  const { error } = await cloud.sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  await cloudRefresh();
}
async function teamAccess(body) {
  const { data, error } = await cloud.sb.functions.invoke('team-access', { body });
  if (!error) return data;
  let msg = '';
  try { msg = (await error.context.json()).error; } catch (e) { /* sem corpo */ }
  throw msg ? Object.assign(new Error(msg), { friendly: true }) : error;
}
const cloudCreateAccess = (rosterId, password, again) => teamAccess({ action: again === 'recover' ? 'recover' : again ? 'reset' : 'create', roster_id: rosterId, password });
const cloudPendingAccess = async () => (await teamAccess({ action: 'pending', ministry_id: cloud.ministry.id })).pending;
async function cloudCompleteAccess(email, birthDate, password) {
  await teamAccess({ action: 'complete', email, birth_date: birthDate, password });
  const { error } = await cloud.sb.auth.refreshSession();
  if (error) { // sessão caiu: entra com os dados novos
    const r = await cloud.sb.auth.signInWithPassword({ email, password });
    if (r.error) throw r.error;
  }
  await cloudRefresh();
}
async function cloudMyBirth() {
  const { data } = await cloud.sb.from('member_private').select('birth_date').eq('user_id', cloud.user.id).maybeSingle();
  return data?.birth_date || '';
}
async function cloudChangePassword(password) {
  const { error } = await cloud.sb.auth.updateUser({ password });
  if (error) {
    if (error.code === 'same_password') throw Object.assign(new Error('A senha nova precisa ser diferente da atual.'), { friendly: true });
    if (error.code === 'weak_password') throw Object.assign(new Error('Senha fraca demais. Use outra.'), { friendly: true });
    throw error;
  }
}
async function cloudSaveBirth(birthDate) {
  const { error } = await cloud.sb.from('member_private').insert({ user_id: cloud.user.id, birth_date: birthDate });
  if (error && error.code !== '23505') throw error; // 23505: já tinha sido informada em outro aparelho
  cloud.needBirth = false;
}
async function cloudSignOut() {
  // 'local': sai só deste aparelho; no computador/celular a conta continua aberta
  await cloud.sb.auth.signOut({ scope: 'local' }).catch(() => {});
  cloudForget();
  window.FaceID?.desligar();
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
  cloud.ministry = null; cloud.role = null; cloud.functions = []; cloud.myRoster = null; db.mkeys = [];
  db.songs = db.songs.filter(s => !s.remote);
  db.sets = db.sets.filter(s => !s.remote);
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
    if (!people.has(key)) people.set(key, { name: r.roster?.name || names[r.user_id] || '—', rosterId: r.roster_id || null, functions: [], status: r.status, me: r.user_id === cloud.user.id });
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
    if (isLeader()) await uploadLeaderLocals(); // o que o líder salvou só neste aparelho vai para todos os aparelhos dele (e da equipe)
    const { data, error } = await cloud.sb.from('songs').select('*').eq('ministry_id', cloud.ministry.id);
    if (error) throw error;
    const local = Object.fromEntries(db.songs.map(s => [s.id, s]));
    const remote = data.map(r => rowToSong(r, local[r.id]));
    db.songs = [...db.songs.filter(s => !s.remote), ...remote];
    await syncMinisterKeys().catch(() => {}); // tons de cada ministro (se falhar, o resto segue)
    await syncSets();
    cloud.lastSync = Date.now();
    saveDB(); cloudSave();
  } finally {
    cloud.syncing = false;
  }
}

// ---------------------------------------------------------------- tom de cada ministro
async function syncMinisterKeys() {
  const { data, error } = await cloud.sb.from('minister_keys').select('song_id, roster_id, key, roster(name, user_id)').eq('ministry_id', cloud.ministry.id);
  if (error) throw error;
  db.mkeys = data.map(r => ({ song: r.song_id, roster: r.roster_id, key: r.key, name: r.roster?.name || '', me: r.roster?.user_id === cloud.user.id }));
  if (!cloud.myRoster) {
    const { data: me } = await cloud.sb.from('roster').select('id, name').eq('ministry_id', cloud.ministry.id).eq('user_id', cloud.user.id).maybeSingle();
    if (me) { cloud.myRoster = me.id; cloud.myName = me.name; cloudSave(); }
  }
}
async function cloudSetMinisterKey(songId, rosterId, name, key) {
  const { error } = await cloud.sb.rpc('set_minister_key', { p_song: songId, p_roster: rosterId, p_key: key || '' });
  if (error) throw error;
  db.mkeys = (db.mkeys || []).filter(x => !(x.song === songId && x.roster === rosterId));
  if (key) db.mkeys.push({ song: songId, roster: rosterId, key, name, me: rosterId === cloud.myRoster });
  saveDB();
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

// envia uma música local para o ministério e troca o id dela nos repertórios
async function cloudUploadSong(s) {
  const saved = await cloudSaveSong(s);
  db.sets.forEach(st => st.items.forEach(it => { if (it.songId === s.id) it.songId = saved.id; }));
  db.songs = db.songs.filter(x => x.id !== s.id);
  db.songs.push(saved);
  saveDB();
  return saved;
}

// líder: músicas (menos as de exemplo) e repertórios de hoje em diante que estão só neste aparelho sobem sozinhos
async function uploadLeaderLocals() {
  const today = localDate();
  for (const s of db.songs.filter(x => !x.remote && !/(^|,\s*)exemplo\b/i.test(x.tags || ''))) await cloudUploadSong(s);
  for (const st of db.sets.filter(x => !x.remote && x.date && x.date >= today)) await cloudUploadSet(st);
}

// envia as músicas e os repertórios que estão só neste aparelho para o ministério (líder)
async function cloudUploadLocalSongs(onProgress) {
  const locals = db.songs.filter(s => !s.remote);
  const sets = db.sets.filter(st => !st.remote);
  const total = locals.length + sets.length;
  let done = 0;
  for (const s of locals) { await cloudUploadSong(s); onProgress && onProgress(++done, total); }
  for (const st of sets) { await cloudUploadSet(st); onProgress && onProgress(++done, total); }
  return { songs: locals.length, sets: sets.length };
}

// ---------------------------------------------------------------- repertórios = cultos (events)
// no ministério, cada repertório é um culto: todos veem, só líderes editam
const eventToSet = (ev, rows, local, mine) => {
  const oldItems = local?.items || [];
  return {
    id: ev.id, remote: true, mine: mine || local?.mine || [], // mine: minhas funções neste culto

    name: ev.title, date: localDate(new Date(ev.starts_at)), notes: ev.notes || '', message: ev.message || '',
    startsAt: ev.starts_at, published: ev.published,
    arrivalAt: ev.arrival_at, rehearsalAt: ev.rehearsal_at, youtube: ev.youtube_playlist, spotify: ev.spotify_playlist,
    readyAt: ev.songs_ready_at || null,
    items: rows.sort((a, b) => a.position - b.position).map((r, i) => ({
      songId: r.song_id, tp: r.transpose, note: r.note || '',
      capo: (oldItems.find(o => o.rowId === r.id) || oldItems[i] || {}).capo || 0, // capo é pessoal
      rowId: r.id,
    })),
  };
};

async function syncSets() {
  if (!inMinistry()) return;
  const { data: evs, error } = await cloud.sb.from('events').select('*').eq('ministry_id', cloud.ministry.id);
  if (error) throw error;
  const ids = evs.map(e => e.id);
  let rows = [];
  if (ids.length) {
    const r = await cloud.sb.from('event_songs').select('*').in('event_id', ids);
    if (r.error) throw r.error;
    rows = r.data;
  }
  const team = await cloud.sb.from('event_team').select('event_id, function').eq('user_id', cloud.user.id);
  if (team.error) throw team.error;
  const mineOf = id => team.data.filter(r => r.event_id === id).map(r => r.function);
  const local = Object.fromEntries(db.sets.map(s => [s.id, s]));
  const remote = evs.map(ev => eventToSet(ev, rows.filter(r => r.event_id === ev.id), local[ev.id], mineOf(ev.id)));
  db.sets = [...db.sets.filter(s => !s.remote), ...remote];
  saveDB();
}

// horário do culto: mantém a hora já marcada; se não houver, 19:30
function setStartsAt(st) {
  const time = st.startsAt ? new Date(st.startsAt).toTimeString().slice(0, 5) : '19:30';
  const d = st.date || localDate();
  return new Date(`${d}T${time}:00`).toISOString();
}

// grava o repertório no ministério (cria o culto se ainda não existir)
async function cloudSaveSet(st) {
  // músicas que ainda estão só no aparelho sobem antes
  for (const it of st.items) {
    const s = db.songs.find(x => x.id === it.songId);
    if (s && !s.remote) await cloudUploadSong(s);
  }
  const row = { ministry_id: cloud.ministry.id, title: st.name || 'Culto', notes: st.notes || '', message: st.message || '', starts_at: setStartsAt(st) };
  let ev;
  if (st.remote) {
    const r = await cloud.sb.from('events').update(row).eq('id', st.id).select().single();
    if (r.error) throw r.error;
    ev = r.data;
  } else {
    const r = await cloud.sb.from('events').insert({ ...row, published: true }).select().single();
    if (r.error) throw r.error;
    ev = r.data;
  }
  const del = await cloud.sb.from('event_songs').delete().eq('event_id', ev.id);
  if (del.error) throw del.error;
  let rows = [];
  if (st.items.length) {
    const ins = await cloud.sb.from('event_songs')
      .insert(st.items.map((it, i) => ({ event_id: ev.id, song_id: it.songId, position: i, transpose: it.tp || 0, note: it.note || '' })))
      .select();
    if (ins.error) throw ins.error;
    rows = ins.data;
  }
  const saved = eventToSet(ev, rows, st);
  // atualiza o mesmo objeto (a tela aberta continua apontando para ele)
  const target = db.sets.find(x => x.id === st.id) || db.sets.find(x => x.id === saved.id) || st;
  Object.assign(target, saved);
  db.sets = db.sets.filter(x => x === target || (x.id !== saved.id && x.id !== st.id));
  if (!db.sets.includes(target)) db.sets.push(target);
  saveDB();
  return target;
}

// quem ministra (sem ser líder) grava só as músicas do culto e o roteiro; data, horário e escala ficam com o líder
async function cloudSaveSetSongs(st) {
  const del = await cloud.sb.from('event_songs').delete().eq('event_id', st.id);
  if (del.error) throw del.error;
  let rows = [];
  if (st.items.length) {
    const ins = await cloud.sb.from('event_songs')
      .insert(st.items.map((it, i) => ({ event_id: st.id, song_id: it.songId, position: i, transpose: it.tp || 0, note: it.note || '' })))
      .select();
    if (ins.error) throw ins.error;
    rows = ins.data;
  }
  const n = await cloud.sb.rpc('set_event_notes', { p_event: st.id, p_notes: st.notes || '' });
  if (n.error) throw n.error;
  const m = await cloud.sb.rpc('set_event_message', { p_event: st.id, p_message: st.message || '' });
  if (m.error) throw m.error;
  rows.sort((a, b) => a.position - b.position).forEach((r, i) => { if (st.items[i]) st.items[i].rowId = r.id; });
  saveDB();
  return st;
}

// repertório local que sobe: se já existe culto no mesmo dia, junta nele
async function cloudUploadSet(st) {
  await syncSets(); // conhece os cultos que já existem antes de decidir
  const same = db.sets.find(x => x.remote && x.date === st.date);
  if (same) {
    const merged = { ...same, notes: same.notes || st.notes, items: [...same.items, ...st.items.filter(it => !same.items.some(o => o.songId === it.songId))] };
    db.sets = db.sets.filter(x => x.id !== st.id);
    return cloudSaveSet(merged);
  }
  return cloudSaveSet(st);
}

async function cloudDeleteSet(id) {
  const { error } = await cloud.sb.from('events').delete().eq('id', id);
  if (error) throw error;
}

// ---------------------------------------------------------------- avisos no celular
const b64ToBytes = b => { const s = atob((b + '='.repeat((4 - b.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, c => c.charCodeAt(0)); };
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// 'on' | 'off' | 'denied' | 'install' (iPhone: só funciona com o app na tela de início) | 'unsupported'
async function pushState() {
  if (!('serviceWorker' in navigator) || !window.CIFRAS_CONFIG?.vapid) return 'unsupported';
  if (!('PushManager' in window) || !('Notification' in window)) return isIOS() && !isInstalled() ? 'install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && await reg.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}
async function cloudPushEnable() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw Object.assign(new Error('Você não permitiu os avisos. Dá para liberar nas configurações do celular.'), { friendly: true });
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(CIFRAS_CONFIG.vapid) });
  const j = sub.toJSON();
  const { error } = await cloud.sb.from('push_subscriptions')
    .upsert({ endpoint: j.endpoint, user_id: cloud.user.id, p256dh: j.keys.p256dh, auth: j.keys.auth });
  if (error) throw error;
}
async function cloudPushTest() {
  const { data, error } = await cloud.sb.functions.invoke('reminders', { body: { action: 'test' } });
  if (error) throw error;
  return data;
}
// quem ministra (ou o líder) marca ensaio e chegada
async function cloudSetEventTimes(id, rehearsal, arrival) {
  const { error } = await cloud.sb.rpc('set_event_times', { p_event: id, p_rehearsal: rehearsal, p_arrival: arrival });
  if (error) throw error;
}

// ---------------------------------------------------------------- escala (líder)
// linhas da escala do culto: [{ id, roster_id, user_id, function, status }]
async function cloudTeamRows(eventId) {
  const { data, error } = await cloud.sb.from('event_team').select('id, roster_id, user_id, function, status').eq('event_id', eventId);
  if (error) throw error;
  return data;
}
// grava a escala: picks = [{ roster_id, user_id, function }]; mantém a resposta de quem continua.
// devolve os user_id de quem entrou na escala agora (para avisar)
async function cloudSaveTeam(eventId, picks) {
  const cur = await cloudTeamRows(eventId);
  const key = r => `${r.roster_id || r.user_id}|${r.function}`;
  const want = new Set(picks.map(key));
  const gone = cur.filter(r => !want.has(key(r)));
  const have = new Set(cur.map(key));
  const add = picks.filter(p => !have.has(key(p)));
  if (gone.length) {
    const { error } = await cloud.sb.from('event_team').delete().in('id', gone.map(r => r.id));
    if (error) throw error;
  }
  if (add.length) {
    // quem já respondeu por outra função neste culto fica com a mesma resposta
    const statusOf = who => (cur.find(r => (r.roster_id || r.user_id) === who && !gone.includes(r)) || {}).status || 'pending';
    const { error } = await cloud.sb.from('event_team').insert(add.map(p => ({
      event_id: eventId, roster_id: p.roster_id, user_id: p.user_id || null, function: p.function, status: statusOf(p.roster_id || p.user_id),
    })));
    if (error) throw error;
  }
  const before = new Set(cur.filter(r => !gone.includes(r)).map(r => r.user_id).filter(Boolean));
  return [...new Set(add.map(p => p.user_id).filter(u => u && !before.has(u)))];
}
async function cloudSetEventInfo(eventId, patch) {
  const { data, error } = await cloud.sb.from('events').update(patch).eq('id', eventId).select().single();
  if (error) throw error;
  return data;
}
async function cloudNotifyScaled(eventId, userIds) {
  if (!userIds.length) return null;
  const { data, error } = await cloud.sb.functions.invoke('reminders', { body: { action: 'scaled', event_id: eventId, user_ids: userIds } });
  if (error) throw error;
  return data;
}

// repertório pronto: avisa a equipe escalada (líder ou quem ministra)
async function cloudNotifyReady(eventId) {
  const { data, error } = await cloud.sb.functions.invoke('reminders', { body: { action: 'ready', event_id: eventId } });
  if (error) {
    let msg = '';
    try { msg = (await error.context.json()).error; } catch (e) { /* sem corpo */ }
    throw msg ? Object.assign(new Error(msg), { friendly: true }) : error;
  }
  return data;
}

// ---------------------------------------------------------------- YouTube (líder)
async function youtubeCall(body) {
  const { data, error } = await cloud.sb.functions.invoke('youtube', { body });
  if (!error) return data;
  let msg = '';
  try { msg = (await error.context.json()).error; } catch (e) { /* sem corpo */ }
  throw msg ? Object.assign(new Error(msg), { friendly: true }) : error;
}
async function cloudYoutubeStatus() { return (await youtubeCall({ action: 'status' })).key; }
function cloudYoutubeSetKey(key) { return youtubeCall({ action: 'set_key', key }); }
function cloudYoutubePreview(playlist) { return youtubeCall({ action: 'preview', playlist }); }
function cloudYoutubeApply(pairs) { return youtubeCall({ action: 'apply', pairs }); }
function cloudLinkInfo(url) { return youtubeCall({ action: 'video', url }); }

// ---------------------------------------------------------------- ausências (dias em que a pessoa não pode servir)
async function cloudAbsences(from = localDate()) {
  const { data, error } = await cloud.sb.from('absences').select('id, roster_id, day, note, roster(name, user_id)')
    .eq('ministry_id', cloud.ministry.id).gte('day', from).order('day');
  if (error) throw error;
  return data;
}
async function cloudAddAbsence(rosterId, day, note) {
  const { error } = await cloud.sb.from('absences').insert({ ministry_id: cloud.ministry.id, roster_id: rosterId, day, note: note || '' });
  if (error && !/duplicate key/i.test(error.message)) throw error;
}
async function cloudDelAbsence(id) {
  const { error } = await cloud.sb.from('absences').delete().eq('id', id);
  if (error) throw error;
}

// ---------------------------------------------------------------- aniversários (próximos dias)
async function cloudBirthdays(days = 7) {
  const { data, error } = await cloud.sb.rpc('team_birthdays', { m: cloud.ministry.id, days });
  if (error) throw error;
  return data || [];
}
