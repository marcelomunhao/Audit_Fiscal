// Logica pura do gestao-usuarios — sem Deno globals, testavel via vitest.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: string): boolean {
  return UUID_RE.test(v);
}

// Anti-replay: so notifica os admins se o cadastro esta pendente E ainda nao
// foi notificado. Sem isso, um cadastro pendente pode chamar novo_cadastro em
// loop e inundar os admins de e-mail.
export function deveNotificarNovoCadastro(
  perfil: { status: string; notificado_em: string | null } | null,
): boolean {
  if (!perfil) return false;
  if (perfil.status !== "pendente") return false;
  if (perfil.notificado_em) return false;
  return true;
}
