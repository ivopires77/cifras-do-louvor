// Avisos no celular (web push).
//  - agendamento às 9h e às 15h (cabeçalho x-cron-secret):
//    · quem ministra um culto em 7 dias ou menos (uma vez por culto), com a lista do que preparar
//    · toda a equipe escalada na véspera do ensaio e na véspera do culto (ou no dia, se foi marcado em cima da hora)
//    · aniversário de alguém do ministério: a equipe recebe o aviso no dia
//  - { action: 'test' } com a sessão da pessoa: manda um aviso de teste para os aparelhos dela
//  - { action: 'scaled', event_id, user_ids } com a sessão de um líder: avisa quem acabou de ser escalado
//  - { action: 'ready', event_id } com a sessão do líder ou de quem ministra o culto: avisa a equipe que o repertório está pronto
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const TZ = 'America/Sao_Paulo';
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const day = (iso: string) => cap(new Date(iso).toLocaleDateString('pt-BR', { timeZone: TZ, weekday: 'long', day: '2-digit', month: '2-digit' }));
const time = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Método não permitido.' });
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: cfg, error: cfgErr } = await admin.rpc('push_config');
  if (cfgErr || !cfg?.vapid_private) return reply(500, { error: 'Avisos não configurados.' });
  webpush.setVapidDetails('https://ivopires77.github.io/cifras-do-louvor/', cfg.vapid_public, cfg.vapid_private);

  // manda para todos os aparelhos da pessoa; apaga inscrições que o navegador já cancelou
  const sendTo = async (userId: string, payload: Record<string, unknown>) => {
    const { data: subs } = await admin.from('push_subscriptions').select('*').eq('user_id', userId);
    let ok = 0;
    for (const s of subs || []) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 86400 });
        ok++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await admin.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
      }
    }
    return { devices: (subs || []).length, ok };
  };

  const body = await req.json().catch(() => ({}));

  if (body.action === 'test') {
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = await admin.auth.getUser(token);
    if (!u?.user) return reply(401, { error: 'Entre na sua conta de novo.' });
    const r = await sendTo(u.user.id, { title: '🔔 Avisos ligados', body: 'É assim que o app vai te avisar das suas escalas.', url: './#/' });
    return reply(200, r);
  }

  // o líder escalou pessoas: avisa cada uma
  if (body.action === 'scaled') {
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = await admin.auth.getUser(token);
    if (!u?.user) return reply(401, { error: 'Entre na sua conta de novo.' });
    const { data: ev } = await admin.from('events').select('id, ministry_id, starts_at, published').eq('id', body.event_id).maybeSingle();
    if (!ev) return reply(404, { error: 'Culto não encontrado.' });
    const { data: lead } = await admin.from('members').select('user_id').eq('ministry_id', ev.ministry_id)
      .eq('user_id', u.user.id).eq('role', 'leader').eq('active', true).maybeSingle();
    if (!lead) return reply(403, { error: 'Só líderes podem avisar a escala.' });
    if (ev.published === false) return reply(200, { sent: [] });
    const ids: string[] = Array.isArray(body.user_ids) ? body.user_ids.slice(0, 50) : [];
    const { data: rows } = await admin.from('event_team').select('user_id, function').eq('event_id', ev.id).in('user_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
    const byUser = new Map<string, string[]>();
    for (const r of rows || []) byUser.set(r.user_id, [...(byUser.get(r.user_id) || []), r.function]);
    const sent: unknown[] = [];
    for (const [uid, fns] of byUser) {
      sent.push(await sendTo(uid, {
        title: `📅 Você foi escalado: ${day(ev.starts_at)} às ${time(ev.starts_at)}`,
        body: `${fns.join(' · ')}. Abra o app para confirmar.`,
        url: './#/',
      }));
    }
    return reply(200, { sent });
  }

  // repertório pronto: avisa toda a equipe escalada (menos quem mandou)
  if (body.action === 'ready') {
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = await admin.auth.getUser(token);
    if (!u?.user) return reply(401, { error: 'Entre na sua conta de novo.' });
    const me = u.user.id;
    const { data: ev } = await admin.from('events').select('id, ministry_id, title, starts_at, published').eq('id', body.event_id).maybeSingle();
    if (!ev) return reply(404, { error: 'Culto não encontrado.' });
    const { data: lead } = await admin.from('members').select('user_id').eq('ministry_id', ev.ministry_id)
      .eq('user_id', me).eq('role', 'leader').eq('active', true).maybeSingle();
    const { data: myRoster } = await admin.from('roster').select('id').eq('user_id', me);
    const { data: team } = await admin.from('event_team').select('user_id, roster_id, function').eq('event_id', ev.id);
    const mine = (r: { user_id: string | null; roster_id: string | null }) => r.user_id === me || (myRoster || []).some(x => x.id === r.roster_id);
    const minister = (team || []).some(r => r.function === 'Ministrante' && mine(r));
    if (!lead && !minister) return reply(403, { error: 'Só o líder ou quem ministra este culto pode avisar a equipe.' });
    const { data: rows } = await admin.from('event_songs').select('position, songs(title)').eq('event_id', ev.id).order('position');
    const titles = (rows || []).map(r => (r as { songs?: { title?: string } }).songs?.title).filter(Boolean) as string[];
    if (!titles.length) return reply(400, { error: 'O repertório ainda não tem músicas.' });
    const people = [...new Set((team || []).filter(r => r.user_id && !mine(r)).map(r => r.user_id as string))];
    const titleCase = (t: string) => t.charAt(0) + t.slice(1).toLowerCase();
    const list = titles.slice(0, 6).map(t => (t === t.toUpperCase() ? titleCase(t) : t)).join(', ') + (titles.length > 6 ? '…' : '');
    let delivered = 0;
    if (ev.published !== false) {
      for (const uid of people) {
        const r = await sendTo(uid, {
          title: `🎵 Repertório pronto: ${day(ev.starts_at)}`,
          body: `${titles.length} música(s): ${list}. Toque para ensaiar.`,
          url: `./#/set/${ev.id}`,
          tag: `ready-${ev.id}`,
        });
        if (r.ok) delivered++;
      }
    }
    await admin.from('events').update({ songs_ready_at: new Date().toISOString() }).eq('id', ev.id);
    return reply(200, { people: people.length, delivered });
  }

  if (req.headers.get('x-cron-secret') !== cfg.cron_secret) return reply(401, { error: 'não autorizado' });

  const now = Date.now();
  const { data: evs, error } = await admin.from('events')
    .select('id, title, starts_at, arrival_at, rehearsal_at, published')
    .gte('starts_at', new Date(now).toISOString())
    .lte('starts_at', new Date(now + 7 * 864e5 + 3600e3).toISOString());
  if (error) return reply(500, { error: error.message });
  const sent: unknown[] = [];
  for (const ev of evs || []) {
    if (ev.published === false) continue;
    const { data: team } = await admin.from('event_team').select('user_id').eq('event_id', ev.id).eq('function', 'Ministrante').not('user_id', 'is', null);
    const { count: songs } = await admin.from('event_songs').select('*', { count: 'exact', head: true }).eq('event_id', ev.id);
    for (const { user_id } of team || []) {
      const { data: done } = await admin.from('reminders_sent').select('kind').eq('event_id', ev.id).eq('user_id', user_id).eq('kind', 'week').maybeSingle();
      if (done) continue;
      const todo = [
        songs ? null : 'montar o repertório',
        ev.rehearsal_at ? null : 'marcar o ensaio',
        ev.arrival_at ? null : 'definir a chegada na igreja',
      ].filter(Boolean);
      const r = await sendTo(user_id, {
        title: `🎤 Você ministra ${day(ev.starts_at)} às ${time(ev.starts_at)}`,
        body: todo.length ? `Falta: ${todo.join(', ')}. Toque para preparar.` : 'Repertório, ensaio e chegada já estão marcados. Confira a equipe.',
        url: './#/',
      });
      // só marca como avisado quando chegou em algum aparelho (quem ainda não ligou os avisos recebe depois)
      if (r.ok) await admin.from('reminders_sent').insert({ event_id: ev.id, user_id, kind: 'week' });
      sent.push({ event: ev.id, ...r });
    }
  }

  // véspera (ou dia) do ensaio e do culto: toda a equipe escalada, menos quem avisou que não pode
  const ymd = (d: Date | string) => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });
  const today = ymd(new Date(now));
  const tomorrow = ymd(new Date(now + 864e5));
  const when = (iso: string) => (ymd(iso) === today ? 'Hoje' : 'Amanhã');
  const soon = (iso: string | null) => !!iso && new Date(iso).getTime() > now && [today, tomorrow].includes(ymd(iso));
  const { data: evs2 } = await admin.from('events')
    .select('id, starts_at, arrival_at, rehearsal_at, published')
    .gte('starts_at', new Date(now).toISOString())
    .lte('starts_at', new Date(now + 9 * 864e5).toISOString());
  for (const ev of evs2 || []) {
    if (ev.published === false) continue;
    const jobs: { kind: string; at: string }[] = [];
    if (soon(ev.rehearsal_at)) jobs.push({ kind: 'eve_rehearsal', at: ev.rehearsal_at });
    if (soon(ev.starts_at)) jobs.push({ kind: 'eve_service', at: ev.starts_at });
    if (!jobs.length) continue;
    const { data: team } = await admin.from('event_team').select('user_id, function, status').eq('event_id', ev.id).not('user_id', 'is', null);
    const people = new Map<string, { fns: string[]; status: string }>();
    for (const r of team || []) {
      const p = people.get(r.user_id) || { fns: [], status: r.status };
      p.fns.push(r.function);
      people.set(r.user_id, p);
    }
    for (const job of jobs) {
      for (const [uid, p] of people) {
        if (p.status === 'declined') continue;
        const { data: done } = await admin.from('reminders_sent').select('kind').eq('event_id', ev.id).eq('user_id', uid).eq('kind', job.kind).maybeSingle();
        if (done) continue;
        const ask = p.status === 'pending' ? ' Você ainda não confirmou: toque para confirmar.' : '';
        const payload = job.kind === 'eve_rehearsal'
          ? { title: `🎤 ${when(job.at)} tem ensaio às ${time(job.at)}`, body: `Ensaio para o culto de ${day(ev.starts_at)}. Você: ${p.fns.join(' · ')}.${ask}`, url: `./#/set/${ev.id}`, tag: `reh-${ev.id}` }
          : { title: `⛪ ${when(job.at)}: culto às ${time(job.at)}`, body: `${ev.arrival_at ? `Chegada às ${time(ev.arrival_at)}. ` : ''}Você: ${p.fns.join(' · ')}.${ask}`, url: './#/', tag: `svc-${ev.id}` };
        const r = await sendTo(uid, payload);
        if (r.ok) await admin.from('reminders_sent').insert({ event_id: ev.id, user_id: uid, kind: job.kind });
        sent.push({ event: ev.id, kind: job.kind, ...r });
      }
    }
  }
  // aniversário: de manhã, a equipe do ministério recebe o aviso (e o aniversariante, um parabéns)
  const md = today.slice(5); // MM-DD
  const { data: births } = await admin.from('member_private').select('user_id, birth_date').not('birth_date', 'is', null);
  for (const b of births || []) {
    const bmd = String(b.birth_date).slice(5);
    if (bmd !== md && !(bmd === '02-29' && md === '02-28')) continue;
    const { data: done } = await admin.from('birthday_sent').select('day').eq('user_id', b.user_id).eq('day', today).maybeSingle();
    if (done) continue;
    const { data: ros } = await admin.from('roster').select('name').eq('user_id', b.user_id).limit(1).maybeSingle();
    const { data: prof } = await admin.from('profiles').select('name').eq('id', b.user_id).maybeSingle();
    const name = ros?.name || prof?.name || 'alguém da equipe';
    const first = name.split(' ')[0];
    const { data: mins } = await admin.from('members').select('ministry_id').eq('user_id', b.user_id).eq('active', true);
    const ids = (mins || []).map(m => m.ministry_id);
    if (!ids.length) continue;
    const { data: mates } = await admin.from('members').select('user_id').in('ministry_id', ids).eq('active', true);
    let ok = 0;
    for (const uid of new Set((mates || []).map(m => m.user_id))) {
      const r = await sendTo(uid, uid === b.user_id
        ? { title: `🎂 Feliz aniversário, ${first}!`, body: 'Que Deus te abençoe muito. Obrigado por servir no louvor! 🙏', url: './#/', tag: `bday-${b.user_id}` }
        : { title: `🎂 Hoje é aniversário de ${name}!`, body: `Mande um abraço para ${first} 🎉`, url: './#/', tag: `bday-${b.user_id}` });
      ok += r.ok;
    }
    if (ok) await admin.from('birthday_sent').insert({ user_id: b.user_id, day: today });
    sent.push({ birthday: b.user_id, ok });
  }

  return reply(200, { sent });
});
