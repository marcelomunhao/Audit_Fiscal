import { describe, it, expect } from "vitest";
import { resolveRecoveryEntry } from "./recovery";

describe("resolveRecoveryEntry", () => {
  it("token_hash na query (novo fluxo, à prova de scanner) → verify", () => {
    expect(resolveRecoveryEntry("?token_hash=abc123&type=recovery", "")).toEqual({
      kind: "verify",
      tokenHash: "abc123",
      type: "recovery",
    });
  });

  it("aceita ? ou não no início da query", () => {
    expect(resolveRecoveryEntry("token_hash=xyz&type=recovery", "")).toEqual({
      kind: "verify",
      tokenHash: "xyz",
      type: "recovery",
    });
  });

  it("hash legado #access_token+refresh_token → session (links já enviados)", () => {
    expect(resolveRecoveryEntry("", "#access_token=AT&refresh_token=RT&type=recovery")).toEqual({
      kind: "session",
      accessToken: "AT",
      refreshToken: "RT",
    });
  });

  it("erro no hash (otp_expired) → none (cai em link inválido)", () => {
    expect(resolveRecoveryEntry("", "#error=access_denied&error_code=otp_expired")).toEqual({
      kind: "none",
    });
  });

  it("sem query nem hash → none (tenta sessão existente)", () => {
    expect(resolveRecoveryEntry("", "")).toEqual({ kind: "none" });
  });

  it("token_hash tem precedência sobre hash legado", () => {
    expect(
      resolveRecoveryEntry("?token_hash=NEW&type=recovery", "#access_token=AT&refresh_token=RT"),
    ).toEqual({ kind: "verify", tokenHash: "NEW", type: "recovery" });
  });

  it("type ausente assume recovery", () => {
    expect(resolveRecoveryEntry("?token_hash=abc", "")).toEqual({
      kind: "verify",
      tokenHash: "abc",
      type: "recovery",
    });
  });
});
