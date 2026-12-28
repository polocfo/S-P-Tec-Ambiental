/* ===================================================================
   Configuração do Supabase
   Preencha com os dados do SEU projeto:
   Supabase > Project Settings > API
     - Project URL            -> SUPABASE_URL
     - anon / public key      -> SUPABASE_ANON_KEY   (a chave "anon", pública)

   ATENÇÃO: NUNCA coloque aqui a chave "service_role". Ela dá acesso total
   ao banco e não pode ficar em um site público. A chave "anon" é feita para
   ficar no navegador; quem protege os dados são o login e as regras de
   segurança (RLS) criadas pelo arquivo supabase/setup.sql.
   =================================================================== */
window.PT_CONFIG = {
  SUPABASE_URL: "https://zyrjimjkaweliwffonzj.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_BuQvqiCD5-gzt54b_TeD5Q_Z6ECxW3S",

  // Nome do bucket (pasta privada) das fotos — criado pelo setup.sql.
  BUCKET: "parecer-fotos",

  // Onde fica a sessão de login (só o "crachá" de acesso, nunca os cadastros):
  //   "session" = mantém o login enquanto a aba estiver aberta (F5 não desloga)
  //   "memory"  = nada é gravado no navegador; F5 pede login de novo
  SESSAO: "session"
};
