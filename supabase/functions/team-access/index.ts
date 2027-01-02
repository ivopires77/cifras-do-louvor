// Acessos da equipe. Ações:
//  create   -> o líder cria o acesso (nome + senha provisória) de alguém da lista
//  pending  -> o líder vê quem ainda não fez o primeiro acesso
//  reset    -> o líder gera outra senha provisória para quem ainda não fez o primeiro acesso
//  complete -> a pessoa, no primeiro acesso, informa e-mail, nascimento e nova senha
//  recover  -> o líder gera uma senha provisória para quem esqueceu a senha (a pessoa cria outra ao entrar)
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const fail = (status: number, error: string) => reply(status, { error });

// .invalid nunca existe de verdade: nenhum e-mail pode ser entregue nesse endereço
const LOGIN_DOMAIN = '@acesso.invalid';
const slug = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fail(405, 'Método não permitido.');
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });

    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) return fail(401, 'Entre na sua conta de novo.');
    const { data: who, error: whoErr } = await admin.auth.getUser(token);
    if (whoErr || !who.user) return fail(401, 'Entre na sua conta de novo.');
    const me = who.user;
    const body = await req.json().catch(() => ({}));
    const leads = async (ministryId: string) => {
      if (me.app_metadata?.first_access) return false;
      const { data } = await admin.from('members').select('role')
        .eq('ministry_id', ministryId).eq('user_id', me.id).eq('active', true).maybeSingle();
      return data?.role === 'leader';
    };

    if (body.action === 'pending') {
      const ministry = String(body.ministry_id || '');
      if (!(await leads(ministry))) return fail(403, 'Só um líder pode ver isso.');
      const { data: rows } = await admin.from('roster').select('id, user_id').eq('ministry_id', ministry).not('user_id', 'is', null);
      const checks = await Promise.all((rows || []).map(async (r) => {
        const { data } = await admin.auth.admin.getUserById(r.user_id);
        return data.user?.app_metadata?.first_access === true ? r.id : null;
      }));
      return reply(200, { pending: checks.filter(Boolean) });
    }

    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 6) return fail(400, 'A senha precisa ter pelo menos 6 caracteres.');

    if (body.action === 'recover') {
      const { data: r } = await admin.from('roster').select('*').eq('id', String(body.roster_id || '')).maybeSingle();
      if (!r || !r.user_id) return fail(404, 'Essa pessoa ainda não tem acesso.');
      if (!(await leads(r.ministry_id))) return fail(403, 'Só um líder pode gerar senha nova.');
      if (r.user_id === me.id) return fail(400, 'Para trocar a sua senha, use "Trocar senha" na sua conta.');
      const { data: mate } = await admin.from('members').select('role')
        .eq('ministry_id', r.ministry_id).eq('user_id', r.user_id).maybeSingle();
      if (!mate) return fail(404, 'Essa pessoa não está no ministério.');
      if (mate.role === 'leader') return fail(403, 'A senha de outro líder não pode ser trocada por aqui.');
      const { data: t } = await admin.auth.admin.getUserById(r.user_id);
      if (!t.user) return fail(404, 'Essa pessoa ainda não tem acesso.');
      // volta ao "primeiro acesso": ao entrar com a provisória, o app pede uma senha nova
      const up = await admin.auth.admin.updateUserById(t.user.id, { password, app_metadata: { first_access: true } });
      if (up.error) {
        if (up.error.code === 'weak_password') return fail(400, 'Senha fraca demais. Use outra.');
        console.error('recover', up.error.code, up.error.message);
        return fail(500, 'Não foi possível gerar a nova senha.');
      }
      return reply(200, { login: (t.user.email || '').replace(LOGIN_DOMAIN, '') });
    }

    if (body.action === 'create' || body.action === 'reset') {
      const { data: r } = await admin.from('roster').select('*').eq('id', String(body.roster_id || '')).maybeSingle();
      if (!r) return fail(404, 'Pessoa não encontrada.');
      if (!(await leads(r.ministry_id))) return fail(403, 'Só um líder pode criar acessos.');

      if (body.action === 'reset') {
        if (!r.user_id) return fail(404, 'Essa pessoa ainda não tem acesso.');
        const { data: mate } = await admin.from('members').select('user_id')
          .eq('ministry_id', r.ministry_id).eq('user_id', r.user_id).maybeSingle();
        if (!mate) return fail(404, 'Essa pessoa não está no ministério.');
        const { data: t } = await admin.auth.admin.getUserById(r.user_id);
        // depois do primeiro acesso a senha é só da pessoa: o líder não mexe mais
        if (t.user?.app_metadata?.first_access !== true) return fail(409, `${r.name} já fez o primeiro acesso.`);
        const up = await admin.auth.admin.updateUserById(t.user.id, { password });
        if (up.error) {
          if (up.error.code === 'weak_password') return fail(400, 'Senha fraca demais. Use outra.');
          console.error('reset', up.error.code, up.error.message);
          return fail(500, 'Não foi possível gerar a nova senha.');
        }
        return reply(200, { login: (t.user.email || '').replace(LOGIN_DOMAIN, '') });
      }
      if (r.user_id) return fail(409, `${r.name} já tem acesso.`);

      const login = slug(r.name);
      if (!login) return fail(400, 'Nome inválido.');
      const { data: made, error } = await admin.auth.admin.createUser({
        email: login + LOGIN_DOMAIN, password, email_confirm: true,
        user_metadata: { name: r.name }, app_metadata: { first_access: true },
      });
      if (error || !made.user) {
        if (error?.code === 'email_exists') return fail(409, `O nome de acesso "${login}" já está em uso.`);
        if (error?.code === 'weak_password') return fail(400, 'Senha fraca demais. Use outra.');
        console.error('createUser', error?.code, error?.message);
        return fail(500, 'Não foi possível criar o acesso.');
      }
      const uid = made.user.id;
      // sempre entra como integrante; o líder promove depois, se quiser
      const link = await admin.from('roster').update({ user_id: uid }).eq('id', r.id).is('user_id', null).select('id');
      const mem = link.error || !link.data?.length ? null
        : await admin.from('members').insert({ ministry_id: r.ministry_id, user_id: uid, role: 'member', functions: r.functions });
      const team = !mem || mem.error ? null
        : await admin.from('event_team').update({ user_id: uid }).eq('roster_id', r.id);
      if (!team || team.error) {
        console.error('link', link.error?.message, mem?.error?.message, team?.error?.message);
        await admin.from('event_team').update({ user_id: null }).eq('roster_id', r.id).eq('user_id', uid);
        await admin.from('roster').update({ user_id: null }).eq('id', r.id).eq('user_id', uid);
        await admin.auth.admin.deleteUser(uid);
        return fail(500, 'Não foi possível criar o acesso.');
      }
      return reply(200, { login });
    }

    if (body.action === 'complete') {
      if (!me.app_metadata?.first_access) return fail(409, 'O primeiro acesso já foi feito.');
      const email = String(body.email || '').trim().toLowerCase();
      const birth = String(body.birth_date || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.endsWith('.invalid')) return fail(400, 'E-mail inválido.');
      const d = new Date(birth + 'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(birth) || isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== birth
        || d.getTime() > Date.now() || d.getUTCFullYear() < 1900) return fail(400, 'Data de nascimento inválida.');

      const mail = await admin.auth.admin.updateUserById(me.id, { email, email_confirm: true });
      if (mail.error) {
        if (mail.error.code === 'email_exists') return fail(409, 'Este e-mail já está em uso por outra conta.');
        console.error('email', mail.error.code, mail.error.message);
        return fail(400, 'Não foi possível usar esse e-mail.');
      }
      // troca feita como a própria pessoa: o servidor recusa se for igual à provisória
      const pw = await fetch(`${url}/auth/v1/user`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, apikey: Deno.env.get('SUPABASE_ANON_KEY')!, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (!pw.ok) {
        const e = await pw.json().catch(() => ({}));
        if (e.error_code === 'same_password') return fail(400, 'A nova senha precisa ser diferente da provisória.');
        if (e.error_code === 'weak_password') return fail(400, 'Senha fraca demais. Use outra.');
        console.error('password', e.error_code);
        return fail(400, 'Não foi possível trocar a senha.');
      }
      const priv = await admin.from('member_private').upsert({ user_id: me.id, birth_date: birth, updated_at: new Date().toISOString() });
      if (priv.error) { console.error('private', priv.error.message); return fail(500, 'Não foi possível salvar a data de nascimento.'); }
      const done = await admin.auth.admin.updateUserById(me.id, { app_metadata: { first_access: false } });
      if (done.error) { console.error('flag', done.error.message); return fail(500, 'Não foi possível concluir. Tente de novo.'); }
      return reply(200, { ok: true });
    }
    return fail(400, 'Ação desconhecida.');
  } catch (e) {
    console.error(e);
    return fail(500, 'Erro no servidor.');
  }
});
