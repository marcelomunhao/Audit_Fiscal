// Lógica pura do n8n-proxy — sem Deno globals para ser testável via vitest
// (lib.test.ts) e importável pelo index.ts no edge runtime.

// Mapeia o `action` que o front manda → o `function_name` que o n8n espera.
export const ACTION_TO_FUNCTION: Record<string, string> = {
  process_job: "process_job",
  reprocess_job: "reprocess_job",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Extrai o sub do JWT (sem validar assinatura — borda já validou).
export function extractUserId(authHeader: string | null): string | null {
  if (!authHeader) return null;
  try {
    const token = authHeader.replace(/^Bearer\s+/i, "");
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded));
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

export type DispatchValido = {
  ok: true;
  action: string;
  jobId: string;
  functionName: string;
};
export type DispatchInvalido = { ok: false; error: string };

export function validarDispatch(body: Record<string, unknown>): DispatchValido | DispatchInvalido {
  const action = body?.action as string | undefined;
  const jobId = body?.job_id as string | undefined;

  const allowedActions = Object.keys(ACTION_TO_FUNCTION);
  if (!action || !allowedActions.includes(action)) {
    return {
      ok: false,
      error: `action inválida. Permitidas: ${allowedActions.join(", ")}`,
    };
  }
  if (typeof jobId !== "string" || !UUID_RE.test(jobId)) {
    return { ok: false, error: "job_id deve ser UUID válido" };
  }
  return { ok: true, action, jobId, functionName: ACTION_TO_FUNCTION[action] };
}

export interface PayloadN8n {
  function_name: string;
  args: {
    job_id: string;
    requested_by: string | null;
    requested_at: string;
  };
  tool_call_id: string;
}

// Payload no formato que o node "Extract Function Call" do n8n espera.
export function montarPayloadN8n(p: {
  functionName: string;
  jobId: string;
  userId: string | null;
  requestedAt: string;
  toolCallId: string;
}): PayloadN8n {
  return {
    function_name: p.functionName,
    args: {
      job_id: p.jobId,
      requested_by: p.userId,
      requested_at: p.requestedAt,
    },
    tool_call_id: p.toolCallId,
  };
}

// Headers do fetch pro webhook do n8n. Com N8N_WEBHOOK_SECRET setado, envia
// x-webhook-secret — o nó Webhook valida via Header Auth (sem secret o n8n
// ignora o header, então o rollout é seguro nas duas ordens).
export function montarHeadersN8n(secret: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (secret) headers["x-webhook-secret"] = secret;
  return headers;
}
