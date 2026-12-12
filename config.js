// Conexão com o banco (Supabase). A chave "publishable" é pública por natureza:
// o acesso aos dados é controlado pelas regras (RLS) do banco.
window.CIFRAS_CONFIG = {
  url: 'https://wgdgshomihroojvphycv.supabase.co',
  key: 'sb_publishable_FNAmpp2JlGt8Kgn-mW9Eog_6BmCMUuh',
  // chave pública dos avisos no celular (a privada fica guardada no servidor)
  vapid: 'BE4JQAUSRNxd7KSQRa19pZpvQ8mqFQkqdEEveO5yULNl2LKgwZmxiHa0vn7XyBb3HlQ0SnPD0S8_HMk0KVsHO_4',
};
