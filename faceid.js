// Entrar com Face ID: tranca a tela inicial do app até o celular reconhecer a pessoa.
// Este arquivo é igual no Cifras do Louvor e no Sermões e Pregações: mudou em um, copie para o outro.
// É uma tranca de tela. Quem protege os dados continuam sendo o login e as regras do banco.
window.FaceID = (() => {
  const SESSAO = 'cifras.auth';      // onde o Supabase guarda o login
  const FORA = 30 * 60e3;            // pede de novo depois de meia hora fora do app
  let op = null, aberta = null, tentativa = null, liberado = false, aparelhoTem = false;
  const nome = /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? 'Face ID' : 'a biometria';
  const ler = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const gravar = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* sem espaço */ } };
  const apagar = k => { try { localStorage.removeItem(k); } catch (e) { /* ignora */ } };
  const chave = s => `${op.app}.faceid${s || ''}`; // os apps dividem o mesmo endereço: cada um com a sua chave
  const aleatorio = n => crypto.getRandomValues(new Uint8Array(n));
  const paraTexto = b => btoa(String.fromCharCode(...new Uint8Array(b)));
  const paraBytes = t => Uint8Array.from(atob(t), c => c.charCodeAt(0));
  const ligado = () => !!ler(chave());
  const marcar = () => { if (liberado) try { sessionStorage.setItem(chave('.visto'), Date.now()); } catch (e) { /* ignora */ } };
  const vistoAgora = () => { try { const d = Date.now() - Number(sessionStorage.getItem(chave('.visto')) || 0); return d >= 0 && d < FORA; } catch (e) { return false; } };
  const repintar = () => document.querySelectorAll('face-id').forEach(c => c.pintar());

  async function ligar() {
    // o mesmo código por aparelho faz a chave nova substituir a antiga, sem acumular nas Senhas
    const aparelho = ler(chave('.aparelho')) || paraTexto(aleatorio(16));
    const c = await navigator.credentials.create({ publicKey: {
      challenge: aleatorio(32), rp: { name: op.titulo }, user: { id: paraBytes(aparelho), name: op.titulo, displayName: op.titulo },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' }, timeout: 60000 } });
    gravar(chave('.aparelho'), aparelho);
    gravar(chave(), paraTexto(c.rawId));
    liberado = true; marcar(); repintar();
  }
  const desligar = () => { if (op) { apagar(chave()); repintar(); } };

  async function conferir() {
    tentativa?.abort();
    tentativa = new AbortController();
    const r = await navigator.credentials.get({ signal: tentativa.signal, publicKey: { challenge: aleatorio(32), userVerification: 'required', timeout: 60000,
      allowCredentials: [{ type: 'public-key', id: paraBytes(ler(chave())), transports: ['internal'] }] } });
    // bit 2: o aparelho reconheceu a pessoa, e não só um toque na tela
    if (!(new Uint8Array(r.response.authenticatorData)[32] & 4)) throw new Error('sem reconhecimento');
  }

  function trancar() {
    if (aberta || !ligado() || !ler(SESSAO)) return;
    liberado = false;
    const d = aberta = document.createElement('dialog');
    d.className = `faceid ${op.app}`;
    d.setAttribute('aria-label', 'Entrar no app');
    d.innerHTML = `<div class="f-centro"><img src="${op.icone}" alt="" width="96" height="96"><h1>${op.titulo}</h1><p>${op.frase}</p></div>
      <div class="f-acoes"><p role="status"></p><button type="button" class="f-entrar">Entrar com ${nome}</button><button type="button" class="f-senha">Entrar com a senha</button></div>`;
    const recado = d.querySelector('[role=status]'), senha = d.querySelector('.f-senha');
    const tentar = async sozinho => {
      recado.textContent = '';
      try { await conferir(); } catch (e) {
        // o iPhone pode recusar o pedido automático: aí basta tocar no botão
        if (!sozinho && e.name !== 'AbortError') recado.textContent = 'Não reconheci. Tente de novo.';
        return;
      }
      liberado = true; marcar(); aberta = null; d.remove();
    };
    d.querySelector('.f-entrar').onclick = () => tentar(false);
    senha.onclick = async () => {
      // sem internet não daria para entrar de novo, e a pessoa ficaria sem o app
      if (!navigator.onLine) { recado.textContent = `Sem internet só dá para entrar com ${nome}.`; return; }
      senha.disabled = true;
      tentativa?.abort();
      try { await op.sair(); } catch (e) { /* o login sai do aparelho logo abaixo */ }
      apagar(SESSAO); desligar();
      location.reload();
    };
    d.addEventListener('cancel', e => e.preventDefault());
    d.addEventListener('close', () => { if (d.isConnected) d.showModal(); });
    document.body.append(d);
    d.showModal();
    tentar(true);
  }

  // <face-id> na tela inicial oferece ligar; <face-id ajustes> também deixa desligar
  // (com ajustes="depois", só aparece quando o da tela inicial já saiu: para app sem tela de Ajustes)
  class Cartao extends HTMLElement {
    connectedCallback() { this.pintar(); }
    pintar() {
      const ajustes = this.hasAttribute('ajustes'), on = op && ligado();
      const mostra = op && op.logado() && (on ? ajustes : aparelhoTem && (ajustes && this.getAttribute('ajustes') !== 'depois' || ajustes === !!ler(chave('.depois'))));
      this.hidden = !mostra;
      if (!mostra) { this.innerHTML = ''; return; }
      this.innerHTML = `<div class="f-cartao"><b>Entrar com ${nome}</b><p>${on ? `Ligado neste aparelho. O app pede ${nome} ao abrir.` : `Proteja o app: ao abrir, ele pede ${nome}. O celular vai oferecer salvar uma chave de acesso, é só continuar.`}</p>
        <p class="f-erro" role="status"></p>
        <div>${on ? '<button type="button" data-f="desligar">Desligar</button>' : `<button type="button" class="f-sim" data-f="ligar">Ativar</button>${ajustes ? '' : '<button type="button" data-f="depois">Agora não</button>'}`}</div></div>`;
      this.onclick = async e => {
        const b = e.target.closest('[data-f]');
        if (!b) return;
        if (b.dataset.f === 'desligar') return desligar();
        if (b.dataset.f === 'depois') { gravar(chave('.depois'), '1'); return repintar(); }
        b.disabled = true;
        try { await ligar(); op.aviso?.(`Pronto! Na próxima vez, entre com ${nome}.`); } catch (err) {
          b.disabled = false;
          this.querySelector('.f-erro').textContent = err.name === 'NotAllowedError' ? 'Não foi confirmado. Tente de novo.' : 'O aparelho não deixou ativar. Veja se o Face ID e as Senhas do iCloud estão ligados.';
        }
      };
    }
  }

  const estilo = document.createElement('style');
  estilo.textContent = `
face-id{display:block}face-id[hidden]{display:none}
.f-cartao{background:var(--surface,var(--card));border:1px solid var(--border,var(--line));border-radius:12px;padding:14px}
.f-cartao p{margin:6px 0 10px;color:var(--muted);font-size:.9rem;line-height:1.45}.f-cartao .f-erro{color:var(--danger)}.f-cartao .f-erro:empty{display:none}
.f-cartao>div{display:flex;gap:8px}
.f-cartao button{min-height:44px;padding:0 16px;border-radius:10px;border:1px solid var(--border,var(--line));background:none;color:inherit;font:inherit;cursor:pointer}
.f-cartao .f-sim{background:var(--accent);border-color:var(--accent);color:var(--accent-text,var(--on-accent));font-weight:700}
.faceid{width:100%;height:100%;max-width:none;max-height:none;margin:0;border:0;color:#fff;background:#14161c;--f:#f5b942;--ft:#1a1406;text-align:center;font-family:system-ui,-apple-system,sans-serif;padding:calc(24px + env(safe-area-inset-top)) 24px calc(32px + env(safe-area-inset-bottom))}
.faceid.sermoes{background:linear-gradient(160deg,#1e3a8a 0%,#1d4ed8 55%,#3b82f6 100%);--f:#fff;--ft:#1e3a8a}
.faceid[open]{display:flex;flex-direction:column;align-items:center}
.f-centro{margin:auto}.f-centro img{border-radius:22px}.f-centro h1{font-size:1.9rem;line-height:1.15;margin:18px 0 6px}.f-centro p{margin:0;opacity:.85}
.f-acoes{width:min(360px,100%);display:grid;gap:10px}.f-acoes p{margin:0;min-height:1.5em}
.f-acoes button{min-height:52px;border-radius:14px;border:0;font:inherit;font-size:1.05rem;cursor:pointer;background:none;color:inherit}
.f-acoes .f-entrar{background:var(--f);color:var(--ft);font-weight:700}
.faceid button:focus-visible{outline:3px solid #fff;outline-offset:3px}`;

  function iniciar(opcoes) {
    op = opcoes;
    document.head.append(estilo);
    customElements.define('face-id', Cartao);
    window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable?.().then(t => { aparelhoTem = t; repintar(); }).catch(() => {});
    // recarregar (ex.: versão nova) não pede de novo
    if (vistoAgora()) { liberado = true; marcar(); } else if (ligado() && ler(SESSAO)) trancar(); else liberado = true;
    let saiu = 0;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { saiu = Date.now(); marcar(); return; }
      // no palco e no púlpito nunca interrompe
      if (saiu && Date.now() - saiu >= FORA && !op.ocupado()) trancar();
    });
    window.addEventListener('pagehide', marcar);
  }
  return { iniciar, desligar, repintar };
})();
