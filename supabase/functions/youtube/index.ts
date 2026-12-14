// Liga o app à API do YouTube. Líder: tudo. Ministrante: lê a playlist e preenche os links que ainda faltam.
//  - { action: 'status' }            → { key: true/false } se a chave já foi salva
//  - { action: 'set_key', key }      → testa a chave no YouTube e guarda no cofre (vault)
//  - { action: 'preview', playlist } → lê a playlist e sugere o vídeo de cada música (pelo nome)
//  - { action: 'apply', pairs: [{ song_id, video_id }] } → salva o link de cada música
//  - { action: 'video', url } → nome da música e do artista a partir do link de um vídeo do YouTube ou de uma faixa do Spotify
//    (o Spotify não precisa da chave; também aceita o cabeçalho x-cron-secret, para conferir se está funcionando)
// A chave nunca vai para o app: fica no servidor e só esta função a lê.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const API = 'https://www.googleapis.com/youtube/v3';
const VID = /^[A-Za-z0-9_-]{11}$/;

// "Até Que Eu Não (Ao Vivo) | Daniel Berg" → "ate que eu nao daniel berg"
const norm = (s: string) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

function playlistId(input: string) {
  const s = (input || '').trim();
  try { const id = new URL(s).searchParams.get('list'); if (id) return id; } catch (e) { /* não é link */ }
  return /^[A-Za-z0-9_-]{10,}$/.test(s) ? s : '';
}

async function yt(path: string, key: string) {
  const r = await fetch(`${API}/${path}${path.includes('?') ? '&' : '?'}key=${encodeURIComponent(key)}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const reason = j?.error?.errors?.[0]?.reason || '';
    const msg = reason === 'playlistNotFound' ? 'Playlist não encontrada. Confira o link e se ela está pública ou não listada (privada não funciona).'
      : /keyInvalid|badRequest/.test(reason) || /API key/i.test(j?.error?.message || '') ? 'Chave do YouTube inválida.'
      : reason === 'accessNotConfigured' ? 'A "YouTube Data API v3" não está ativada no projeto do Google dessa chave.'
      : reason === 'quotaExceeded' ? 'Limite diário do YouTube atingido. Tente amanhã.'
      : 'O YouTube recusou: ' + (j?.error?.message || r.status);
    throw Object.assign(new Error(msg), { friendly: true });
  }
  return j;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Método não permitido.' });
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } });

  const body = await req.json().catch(() => ({}));

  // Spotify: nome e artista pela prévia pública do link (oEmbed + og:description), sem chave
  const spotifyInfo = async (url: string) => {
    const m = url.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]{22})/);
    if (!m) return null;
    const link = `https://open.spotify.com/track/${m[1]}`;
    let title = '', artist = '';
    try {
      const o = await (await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(link)}`)).json();
      title = String(o?.title || '');
    } catch (e) { /* segue com a página */ }
    try {
      const html = await (await fetch(link, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'pt-BR' } })).text();
      const meta = (p: string) => html.match(new RegExp(`<meta[^>]+(?:property|name)="${p}"[^>]+content="([^"]*)"`, 'i'))?.[1] || '';
      const dec = (x: string) => x.replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"');
      if (!title) title = dec(meta('og:title'));
      // "Fernandinho · Galileu · Song · 2015"
      const d = dec(meta('og:description')).split(' · ').map(x => x.trim());
      if (d.length >= 2) artist = d[0];
      if (!artist) artist = dec(meta('music:musician_description'));
    } catch (e) { /* sem artista */ }
    if (!title) throw Object.assign(new Error('Não consegui ler esse link do Spotify.'), { friendly: true });
    return { title: title.replace(/\s*[-–]\s*(ao vivo|live|remaster.*)$/i, '').trim(), artist };
  };
  if (body.action === 'video' && req.headers.get('x-cron-secret')) {
    const { data: cfg } = await admin.rpc('push_config');
    if (req.headers.get('x-cron-secret') !== cfg?.cron_secret) return reply(401, { error: 'não autorizado' });
    try { return reply(200, await spotifyInfo(String(body.url || '')) || { error: 'só Spotify neste teste' }); }
    catch (e) { return reply(400, { error: (e as Error).message }); }
  }

  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u } = await admin.auth.getUser(token);
  if (!u?.user) return reply(401, { error: 'Entre na sua conta de novo.' });
  const { data: mems } = await admin.from('members').select('ministry_id, role, functions')
    .eq('user_id', u.user.id).eq('active', true);
  const lead = (mems || []).find(m => m.role === 'leader');
  let mem = lead || (mems || []).find(m => (m.functions || []).includes('Ministrante'));
  if (!mem && (mems || []).length) { // escalado como ministrante em algum culto
    const { data: ms } = await admin.from('event_team').select('event_id, events(ministry_id)')
      .eq('user_id', u.user.id).eq('function', 'Ministrante').limit(1);
    const mid = (ms?.[0] as { events?: { ministry_id?: string } } | undefined)?.events?.ministry_id;
    mem = (mems || []).find(m => m.ministry_id === mid);
  }
  if (!mem) return reply(403, { error: 'Só o líder ou quem ministra pode usar o YouTube.' });
  const isLead = !!lead;
  const ministry = mem.ministry_id;

  try {
    if (body.action === 'video' && /spotify\.com/.test(String(body.url || ''))) {
      const r = await spotifyInfo(String(body.url));
      if (!r) return reply(400, { error: 'Cole o link de uma música do Spotify (open.spotify.com/track/…).' });
      return reply(200, r);
    }
    const { data: savedKey } = await admin.rpc('youtube_key');

    if (body.action === 'status') return reply(200, { key: !!savedKey });

    if (body.action === 'set_key') {
      if (!isLead) return reply(403, { error: 'Só o líder pode trocar a chave do YouTube.' });
      const key = String(body.key || '').trim();
      if (!/^[A-Za-z0-9_-]{30,60}$/.test(key)) return reply(400, { error: 'Isso não parece uma chave do YouTube (começa com "AIza").' });
      await yt('videos?part=id&id=dQw4w9WgXcQ', key); // testa antes de guardar
      const { error } = await admin.rpc('youtube_set_key', { k: key });
      if (error) throw error;
      return reply(200, { key: true });
    }

    if (!savedKey) return reply(400, { error: 'Falta a chave do YouTube. Salve em Ajustes → YouTube.' });

    if (body.action === 'preview') {
      const list = playlistId(body.playlist);
      if (!list) return reply(400, { error: 'Cole o link da playlist (o que tem "list=").' });
      const items: { video_id: string; title: string; channel: string }[] = [];
      let page = '';
      for (let i = 0; i < 4; i++) { // até 200 vídeos
        const j = await yt(`playlistItems?part=snippet&maxResults=50&playlistId=${encodeURIComponent(list)}${page ? '&pageToken=' + page : ''}`, savedKey);
        for (const it of j.items || []) {
          const id = it.snippet?.resourceId?.videoId;
          const title = it.snippet?.title || '';
          if (!id || title === 'Private video' || title === 'Deleted video') continue;
          items.push({ video_id: id, title, channel: (it.snippet?.videoOwnerChannelTitle || '').replace(/ - Topic$/, '') });
        }
        page = j.nextPageToken || '';
        if (!page) break;
      }
      const { data: songs, error } = await admin.from('songs').select('id,title,artist,youtube').eq('ministry_id', ministry);
      if (error) throw error;

      // cada música fica com o vídeo cujo título contém o nome dela; desempate pelo artista e pelo título mais "limpo"
      const used = new Set<string>();
      const ranked = (songs || []).map(s => ({ s, t: norm(s.title), a: norm(s.artist || '') }))
        .filter(x => x.t.length >= 3).sort((x, y) => y.t.length - x.t.length); // nomes mais longos primeiro
      const matches = [];
      for (const { s, t, a } of ranked) {
        let best: typeof items[0] | null = null, bestScore = -1;
        for (const v of items) {
          if (used.has(v.video_id)) continue;
          const vt = ` ${norm(v.title)} `;
          if (!vt.includes(` ${t} `)) continue;
          const who = ` ${norm(v.channel)} ${vt} `;
          const score = (a && who.includes(` ${a} `) ? 100 : 0) - (vt.length - t.length);
          if (score > bestScore) { best = v; bestScore = score; }
        }
        if (best) { used.add(best.video_id); matches.push({ song_id: s.id, song_title: s.title, video_id: best.video_id, video_title: best.title, channel: best.channel, current: s.youtube || '' }); }
      }
      const rest = items.filter(v => !used.has(v.video_id));
      return reply(200, { total: items.length, matches, rest, leader: isLead, songs: (songs || []).map(s => ({ id: s.id, title: s.title, has: !!s.youtube })) });
    }

    if (body.action === 'video') {
      const m = String(body.url || '').match(/(?:v=|youtu\.be\/|\/shorts\/|\/live\/)([A-Za-z0-9_-]{11})/);
      if (!m) return reply(400, { error: 'Cole um link de vídeo do YouTube.' });
      const j = await yt(`videos?part=snippet&id=${m[1]}`, savedKey);
      const sn = j.items?.[0]?.snippet;
      if (!sn) return reply(404, { error: 'Vídeo não encontrado (pode estar privado).' });
      const channel = String(sn.channelTitle || '').replace(/ - Topic$/i, '').replace(/\s*(oficial|official|vevo|music)$/i, '').trim();
      // "Galileu | Fernandinho (Ao Vivo)", "Fernandinho - Galileu (Clipe Oficial)", "Galileu"
      let t = String(sn.title || '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
      let title = t, artist = channel;
      const parts = t.split(/\s+[-–|]\s+/).map(x => x.trim()).filter(Boolean);
      if (parts.length >= 2) {
        const c = norm(channel);
        const i = parts.findIndex(x => norm(x) === c || (c && norm(x).includes(c)) || (c && c.includes(norm(x))));
        if (i >= 0) { artist = parts[i]; title = parts.filter((_, k) => k !== i)[0]; }
        else { title = parts[0]; artist = parts[1]; }
      }
      title = title.replace(/\b(clipe|video|vídeo|oficial|official|lyric|letra|ao vivo|live)\b/gi, '').replace(/\s+/g, ' ').trim() || t;
      return reply(200, { title, artist, video_title: sn.title, channel: sn.channelTitle });
    }

    if (body.action === 'apply') {
      const pairs = Array.isArray(body.pairs) ? body.pairs.slice(0, 300) : [];
      let saved = 0;
      for (const p of pairs) {
        if (!VID.test(p?.video_id || '') || typeof p?.song_id !== 'string') continue;
        let q = admin.from('songs')
          .update({ youtube: `https://music.youtube.com/watch?v=${p.video_id}`, updated_at: new Date().toISOString() })
          .eq('id', p.song_id).eq('ministry_id', ministry);
        if (!isLead) q = q.or('youtube.is.null,youtube.eq.'); // quem ministra só preenche o que está vazio
        const { data, error } = await q.select('id');
        if (error) throw error;
        saved += (data || []).length;
      }
      return reply(200, { saved });
    }

    return reply(400, { error: 'Ação desconhecida.' });
  } catch (e) {
    const err = e as { friendly?: boolean; message?: string };
    return reply(err.friendly ? 400 : 500, { error: err.friendly ? err.message : 'Erro no servidor: ' + (err.message || e) });
  }
});
