import { describe, it, expect } from "vitest";
import { deveNotificarNovoCadastro, isUuid } from "./lib.ts";

describe("deveNotificarNovoCadastro (anti-replay)", () => {
  it("notifica quando perfil pendente e ainda nao notificado", () => {
    expect(deveNotificarNovoCadastro({ status: "pendente", notificado_em: null })).toBe(true);
  });

  it("NAO notifica quando ja foi notificado (anti-replay)", () => {
    expect(
      deveNotificarNovoCadastro({
        status: "pendente",
        notificado_em: "2026-06-06T12:00:00.000Z",
      }),
    ).toBe(false);
  });

  it("NAO notifica quando perfil nao existe", () => {
    expect(deveNotificarNovoCadastro(null)).toBe(false);
  });

  it("NAO notifica quando status nao e pendente", () => {
    expect(deveNotificarNovoCadastro({ status: "aprovado", notificado_em: null })).toBe(false);
    expect(deveNotificarNovoCadastro({ status: "rejeitado", notificado_em: null })).toBe(false);
  });
});

describe("isUuid", () => {
  it("aceita UUID valido", () => {
    expect(isUuid("46847b3d-3d9f-4fbd-ab18-d502fb9973de")).toBe(true);
  });

  it("rejeita nao-UUID", () => {
    expect(isUuid("nao-uuid")).toBe(false);
    expect(isUuid("")).toBe(false);
    expect(isUuid("1; DROP TABLE profiles")).toBe(false);
  });
});
