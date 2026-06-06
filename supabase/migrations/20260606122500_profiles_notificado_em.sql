-- Anti-replay no fluxo de novo cadastro.
-- Registra quando os admins ja foram notificados sobre um cadastro pendente,
-- para que a edge gestao-usuarios (acao novo_cadastro, publica) envie no
-- maximo 1 e-mail por cadastro. Sem isso, um cadastro pendente pode chamar
-- novo_cadastro em loop e inundar os admins de e-mail.
alter table public.profiles
  add column if not exists notificado_em timestamptz;
