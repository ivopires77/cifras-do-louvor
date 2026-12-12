// Avisos no celular (web push).
//  - agendamento diário (cabeçalho x-cron-secret): avisa quem ministra um culto que acontece em 7 dias ou menos,
//    uma vez por culto, com a lista do que preparar
//  - { action: 'test' } com a sessão da pessoa: manda um aviso de teste para os aparelhos dela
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
  return reply(200, { sent });
});
