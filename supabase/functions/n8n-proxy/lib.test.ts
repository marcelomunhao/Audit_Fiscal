import { describe, it, expect } from "vitest";
import { extractUserId, validarDispatch, montarPayloadN8n, montarHeadersN8n } from "./lib.ts";

// JWT de teste (HS256, assinatura falsa) com payload { sub: "user-123" }
function jwtFake(payload: Record<string, unknown>): string {
  const b64url = (o: unknown) =>
    Buffer.from(JSON.stringify(o))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  return `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url(payload)}.assinatura-falsa`;
}

describe("extractUserId", () => {
  it("extrai o sub de um Bearer JWT", () => {
    const token = jwtFake({ sub: "user-123", role: "authenticated" });
    expect(extractUserId(`Bearer ${token}`)).toBe("user-123");
  });

  it("retorna null sem header", () => {
    expect(extractUserId(null)).toBeNull();
  });

  it("retorna null para token malformado", () => {
    expect(extractUserId("Bearer nao-e-jwt")).toBeNull();
    expect(extractUserId("Bearer a.b")).toBeNull();
  });

  it("retorna null quando sub não é string", () => {
    const token = jwtFake({ sub: 42 });
    expect(extractUserId(`Bearer ${token}`)).toBeNull();
  });
});

describe("validarDispatch", () => {
  const uuid = "46847b3d-3d9f-4fbd-ab18-d502fb9973de";

  it("aceita process_job e reprocess_job com UUID válido", () => {
    expect(validarDispatch({ action: "process_job", job_id: uuid })).toEqual({
      ok: true,
      action: "process_job",
      jobId: uuid,
      functionName: "process_job",
    });
    expect(validarDispatch({ action: "reprocess_job", job_id: uuid })).toEqual({
      ok: true,
      action: "reprocess_job",
      jobId: uuid,
      functionName: "reprocess_job",
    });
  });

  it("rejeita action desconhecida (não expõe as 12 funções reservadas do n8n)", () => {
    const r = validarDispatch({ action: "query_database", job_id: uuid });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/action inválida/i);
  });

  it("rejeita job_id que não é UUID", () => {
    const r = validarDispatch({ action: "process_job", job_id: "1; DROP TABLE jobs" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/uuid/i);
  });

  it("rejeita body sem action ou sem job_id", () => {
    expect(validarDispatch({}).ok).toBe(false);
    expect(validarDispatch({ action: "process_job" }).ok).toBe(false);
    expect(validarDispatch({ job_id: uuid }).ok).toBe(false);
  });
});

describe("montarPayloadN8n", () => {
  it("monta o formato tool-call que o workflow espera", () => {
    const p = montarPayloadN8n({
      functionName: "process_job",
      jobId: "46847b3d-3d9f-4fbd-ab18-d502fb9973de",
      userId: "user-123",
      requestedAt: "2026-06-06T12:00:00.000Z",
      toolCallId: "tc-1",
    });
    expect(p).toEqual({
      function_name: "process_job",
      args: {
        job_id: "46847b3d-3d9f-4fbd-ab18-d502fb9973de",
        requested_by: "user-123",
        requested_at: "2026-06-06T12:00:00.000Z",
      },
      tool_call_id: "tc-1",
    });
  });

  it("aceita userId null (JWT ausente/ilegível)", () => {
    const p = montarPayloadN8n({
      functionName: "reprocess_job",
      jobId: "46847b3d-3d9f-4fbd-ab18-d502fb9973de",
      userId: null,
      requestedAt: "2026-06-06T12:00:00.000Z",
      toolCallId: "tc-2",
    });
    expect(p.args.requested_by).toBeNull();
  });
});

describe("montarHeadersN8n", () => {
  it("sem secret: só Content-Type (comportamento atual — nada quebra)", () => {
    expect(montarHeadersN8n("")).toEqual({ "Content-Type": "application/json" });
    expect(montarHeadersN8n(undefined)).toEqual({
      "Content-Type": "application/json",
    });
  });

  it("com secret: adiciona x-webhook-secret", () => {
    expect(montarHeadersN8n("s3gr3do")).toEqual({
      "Content-Type": "application/json",
      "x-webhook-secret": "s3gr3do",
    });
  });
});
