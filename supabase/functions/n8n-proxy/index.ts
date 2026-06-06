import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { extractUserId, montarHeadersN8n, montarPayloadN8n, validarDispatch } from "./lib.ts";

// ============================================================================
// n8n-proxy v11
// ----------------------------------------------------------------------------
// Front chama com { action, job_id } (interface simples).
// Edge traduz pro formato tool-call que o workflow n8n espera:
//   { function_name, args: {...}, tool_call_id }
//
// MUDANÇA v10→v11: o dispatch agora é HÍBRIDO.
//
// Problema da v10: aguardar o n8n responder completamente (até 10s) sempre
// estoura porque o workflow leva 1-15min para processar (ingestão + validações).
// Resultado: 504 em todas as chamadas, mesmo quando o pipeline funcionou.
//
// Problema da v8/v9: fire-and-forget puro com EdgeRuntime.waitUntil cortava
// o fetch antes dele chegar ao n8n (isolate reciclado). Disparos perdidos.
//
// Solução v11: Promise.race entre o fetch e um delay curto (DISPATCH_PEEK_MS,
// default 2500ms). Janela suficiente pra:
//   - completar handshake TCP + envio do POST + receber resposta do webhook
//   - capturar erros imediatos: 404 (workflow despublicado), 401, network fail
//
// Comportamento:
//   - n8n responde 2xx em <2.5s          → 202 dispatched:true + n8n_status
//   - n8n responde 4xx/5xx em <2.5s      → 502 dispatched:false + n8n_status (preserva v10)
//   - fetch lança exception em <2.5s     → 502 dispatched:false (network failure)
//   - n8n ainda processando em 2.5s      → 202 dispatched:true (assumido OK)
//     fetch continua via EdgeRuntime.waitUntil em background; se falhar depois
//     dos 2.5s, fica registrado nos logs como n8n_late_error
//
// O caller (Lovable) deve polar `audit_fiscal.jobs.status` como fonte de
// verdade pro resultado final — a Edge é só o gateway de despacho.
//
// Hard-cap absoluto via DISPATCH_HARD_TIMEOUT_MS (default 60s) só pra evitar
// que o waitUntil pendure pra sempre em caso de problema de rede.
//
// Auth: Authorization: Bearer <jwt do supabase> obrigatório (verify_jwt=true).
// Env vars:
//   - N8N_WEBHOOK_URL (obrigatória): URL do webhook do n8n.
//   - N8N_WEBHOOK_SECRET (recomendada): enviada como x-webhook-secret; o nó
//     Webhook do n8n valida via Header Auth (impede chamadas diretas ao
//     webhook por quem souber a URL).
//   - ALLOWED_ORIGIN (opcional): CORS origin permitido. Default: "*".
//   - DISPATCH_PEEK_MS (opcional): janela síncrona pra capturar erros
//     imediatos. Default: 2500ms.
//   - DISPATCH_HARD_TIMEOUT_MS (opcional): timeout absoluto do fetch em
//     background. Default: 60000ms.
// ============================================================================

const N8N_URL = Deno.env.get("N8N_WEBHOOK_URL") ?? "";
const N8N_SECRET = Deno.env.get("N8N_WEBHOOK_SECRET") ?? "";
const ALLOWED_ORIGIN = Deno.env.get("ALLOWED_ORIGIN") ?? "*";
const PEEK_MS = Number(Deno.env.get("DISPATCH_PEEK_MS") ?? "2500");
const HARD_TIMEOUT_MS = Number(Deno.env.get("DISPATCH_HARD_TIMEOUT_MS") ?? "60000");

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Max-Age": "86400",
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// Resultado do fetch encapsulado pra poder ser passado pelo Promise.race.
type FetchOutcome =
  | { kind: "response"; status: number; ok: boolean; text: string }
  | { kind: "exception"; message: string };

async function dispatchToN8n(payload: unknown, ctrl: AbortController): Promise<FetchOutcome> {
  try {
    const r = await fetch(N8N_URL, {
      method: "POST",
      headers: montarHeadersN8n(N8N_SECRET),
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const text = await r.text().catch(() => "");
    return { kind: "response", status: r.status, ok: r.ok, text };
  } catch (e) {
    return {
      kind: "exception",
      message: e instanceof Error ? e.message : String(e),
    };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json(405, { ok: false, error: "Method not allowed" });
  }
  if (!N8N_URL) {
    return json(500, {
      ok: false,
      error: "N8N_WEBHOOK_URL não configurada no projeto",
    });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { ok: false, error: "Body deve ser JSON válido" });
  }

  const validacao = validarDispatch(body);
  if (!validacao.ok) {
    return json(400, { ok: false, error: validacao.error });
  }
  const { action, jobId: job_id, functionName } = validacao;

  const userId = extractUserId(req.headers.get("Authorization"));
  const requestedAt = new Date().toISOString();
  const toolCallId = crypto.randomUUID();

  // Payload no formato que o node "Extract Function Call" do n8n espera.
  const upstreamPayload = montarPayloadN8n({
    functionName,
    jobId: job_id,
    userId,
    requestedAt,
    toolCallId,
  });

  // Hard-timeout absoluto do fetch (vale tanto pra peek quanto pra background)
  const ctrl = new AbortController();
  const hardTimer = setTimeout(() => ctrl.abort(), HARD_TIMEOUT_MS);

  // Dispara o fetch (ainda não awaited)
  const fetchPromise = dispatchToN8n(upstreamPayload, ctrl);

  // Peek: corre o fetch contra um delay curto. Quem chegar primeiro vence.
  const peekTimer = new Promise<"peek_expired">((resolve) =>
    setTimeout(() => resolve("peek_expired"), PEEK_MS),
  );

  const winner = await Promise.race([fetchPromise, peekTimer]);

  // Caso 1: fetch ganhou a corrida (n8n respondeu em <PEEK_MS)
  if (typeof winner !== "string") {
    clearTimeout(hardTimer);

    if (winner.kind === "exception") {
      console.error(
        JSON.stringify({
          event: "n8n_exception",
          error: winner.message,
          function_name: functionName,
          job_id,
          tool_call_id: toolCallId,
          user: userId,
        }),
      );
      return json(502, {
        ok: false,
        dispatched: false,
        action,
        function_name: functionName,
        job_id,
        tool_call_id: toolCallId,
        error: `Falha ao contatar n8n: ${winner.message}`,
        requested_at: requestedAt,
      });
    }

    console.log(
      JSON.stringify({
        event: winner.ok ? "n8n_dispatched_fast" : "n8n_error",
        n8n_status: winner.status,
        function_name: functionName,
        job_id,
        tool_call_id: toolCallId,
        user: userId,
        response_snippet: winner.text.slice(0, 500),
      }),
    );

    if (!winner.ok) {
      return json(502, {
        ok: false,
        dispatched: false,
        action,
        function_name: functionName,
        job_id,
        tool_call_id: toolCallId,
        n8n_status: winner.status,
        error: `n8n respondeu ${winner.status}`,
        n8n_response: winner.text.slice(0, 500),
        requested_at: requestedAt,
      });
    }

    return json(202, {
      ok: true,
      dispatched: true,
      mode: "sync",
      action,
      function_name: functionName,
      job_id,
      tool_call_id: toolCallId,
      n8n_status: winner.status,
      message: "Processamento enfileirado no n8n (resposta síncrona)",
      requested_at: requestedAt,
    });
  }

  // Caso 2: peek expirou — n8n ainda processando. Responde 202 e mantém o
  // fetch vivo em background pra captar erros tardios (logs only).
  console.log(
    JSON.stringify({
      event: "n8n_dispatched_async",
      peek_ms: PEEK_MS,
      function_name: functionName,
      job_id,
      tool_call_id: toolCallId,
      user: userId,
      note: "n8n ainda processando, fetch segue em background",
    }),
  );

  // Continua acompanhando o fetch em background — só pra deixar log se
  // estourar erro depois. Nenhum efeito na resposta ao caller.
  // @ts-ignore: EdgeRuntime existe no runtime do Supabase Edge
  EdgeRuntime.waitUntil(
    fetchPromise.then((outcome) => {
      clearTimeout(hardTimer);
      if (outcome.kind === "exception") {
        console.error(
          JSON.stringify({
            event: "n8n_late_exception",
            error: outcome.message,
            function_name: functionName,
            job_id,
            tool_call_id: toolCallId,
          }),
        );
      } else if (!outcome.ok) {
        console.error(
          JSON.stringify({
            event: "n8n_late_error",
            n8n_status: outcome.status,
            function_name: functionName,
            job_id,
            tool_call_id: toolCallId,
            response_snippet: outcome.text.slice(0, 500),
          }),
        );
      } else {
        console.log(
          JSON.stringify({
            event: "n8n_completed_async",
            n8n_status: outcome.status,
            function_name: functionName,
            job_id,
            tool_call_id: toolCallId,
          }),
        );
      }
    }),
  );

  return json(202, {
    ok: true,
    dispatched: true,
    mode: "async",
    action,
    function_name: functionName,
    job_id,
    tool_call_id: toolCallId,
    message: "Processamento iniciado no n8n. Acompanhe via audit_fiscal.jobs.status.",
    requested_at: requestedAt,
  });
});
