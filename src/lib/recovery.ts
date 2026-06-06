// Resolve como a página /reset-password deve processar o link de recuperação.
//
// Fluxo NOVO (à prova de scanner de e-mail): o link traz `?token_hash=...&type=recovery`
// na query. A página chama supabase.auth.verifyOtp({ token_hash, type }) — que é um
// POST, então scanners/Safe Links que só fazem GET no link NÃO consomem o token.
//
// Fluxo LEGADO (links já enviados): o token chega no hash como
// `#access_token=...&refresh_token=...&type=recovery` (consumido no GET pelo
// endpoint /verify do Supabase). Mantido como fallback.

export type RecoveryEntry =
  | { kind: "verify"; tokenHash: string; type: string }
  | { kind: "session"; accessToken: string; refreshToken: string }
  | { kind: "none" };

export function resolveRecoveryEntry(search: string, hash: string): RecoveryEntry {
  const query = new URLSearchParams(search.replace(/^\?/, ""));
  const tokenHash = query.get("token_hash");
  if (tokenHash) {
    return {
      kind: "verify",
      tokenHash,
      type: query.get("type") ?? "recovery",
    };
  }

  const frag = new URLSearchParams(hash.replace(/^#/, ""));
  const accessToken = frag.get("access_token");
  const refreshToken = frag.get("refresh_token");
  if (accessToken && refreshToken) {
    return { kind: "session", accessToken, refreshToken };
  }

  return { kind: "none" };
}
