// Gestão de usuários do Audit Fiscal: aprovação de cadastros + notificações por e-mail (SMTP).
// verify_jwt desabilitado pois "novo_cadastro" é chamado logo após o signup (sem sessão garantida);
// as ações administrativas validam o JWT manualmente e exigem perfil admin aprovado.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { deveNotificarNovoCadastro, isUuid } from "./lib.ts";

const supabaseAdmin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const cors: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "content-type": "application/json" },
  });
}

interface Perfil {
  id: string;
  email: string;
  nome: string | null;
  role: string;
  status: string;
}

/** Valida o Bearer token e retorna o perfil se for admin aprovado. */
async function adminDoRequest(req: Request): Promise<Perfil | null> {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: perfil } = await supabaseAdmin
    .from("profiles")
    .select("id, email, nome, role, status")
    .eq("id", data.user.id)
    .single();
  if (!perfil || perfil.role !== "admin" || perfil.status !== "aprovado") return null;
  return perfil as Perfil;
}

async function enviarEmail(to: string | string[], subject: string, html: string): Promise<void> {
  const host = Deno.env.get("SMTP_HOST");
  const port = Number(Deno.env.get("SMTP_PORT") ?? "587");
  const user = Deno.env.get("SMTP_USER");
  const pass = Deno.env.get("SMTP_PASS");
  const from = Deno.env.get("EMAIL_FROM") ?? user ?? "";
  if (!host || !user || !pass) {
    console.error("SMTP nao configurado");
    throw new Error("smtp");
  }
  const client = new SMTPClient({
    connection: {
      hostname: host,
      port,
      tls: port === 465,
      auth: { username: user, password: pass },
    },
  });
  try {
    await client.send({ from, to, subject, content: "auto", html });
  } finally {
    await client.close();
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, erro: "Método não permitido." }, 405);

  let b: { action?: string; user_id?: string; role?: string };
  try {
    b = await req.json();
  } catch {
    return json({ ok: false, erro: "Corpo inválido." }, 400);
  }
  const action = String(b?.action ?? "");
  const userId = String(b?.user_id ?? "");
  const origin = req.headers.get("origin") || Deno.env.get("APP_URL") || "";

  try {
    // ── Notifica admins sobre novo cadastro (chamado pelo frontend após o signup) ──
    if (action === "novo_cadastro") {
      if (!isUuid(userId)) return json({ ok: false, erro: "Cadastro inválido." }, 400);
      const { data: perfil } = await supabaseAdmin
        .from("profiles")
        .select("email, nome, status, notificado_em")
        .eq("id", userId)
        .maybeSingle();
      // Anti-replay: só pendente e ainda não notificado. Não revela existência.
      if (!deveNotificarNovoCadastro(perfil)) return json({ ok: true });

      // Claim atômico: marca notificado_em só se ainda for null. Se outra
      // chamada simultânea já marcou, `claimed` vem vazio e abortamos (evita
      // flood por requests concorrentes).
      const { data: claimed } = await supabaseAdmin
        .from("profiles")
        .update({ notificado_em: new Date().toISOString() })
        .eq("id", userId)
        .is("notificado_em", null)
        .select("email, nome")
        .maybeSingle();
      if (!claimed) return json({ ok: true });

      const { data: admins } = await supabaseAdmin
        .from("profiles")
        .select("email")
        .eq("role", "admin")
        .eq("status", "aprovado");
      const destinos = (admins ?? []).map((a) => a.email);
      if (destinos.length) {
        const link = origin ? `${origin}/admin/usuarios` : "";
        try {
          await enviarEmail(
            destinos,
            "Audit Fiscal — Novo cadastro aguardando aprovação",
            `<p>O usuário <b>${claimed.nome ?? claimed.email}</b> (${claimed.email}) se cadastrou no <b>Audit Fiscal</b> e aguarda aprovação.</p>` +
              (link ? `<p><a href="${link}">Abrir painel de usuários</a></p>` : ""),
          );
        } catch (e) {
          // Reverte o claim para permitir nova tentativa (não "come" a notificação).
          await supabaseAdmin.from("profiles").update({ notificado_em: null }).eq("id", userId);
          throw e;
        }
      }
      return json({ ok: true });
    }

    // ── Ações administrativas (exigem admin aprovado) ──
    const admin = await adminDoRequest(req);
    if (!admin) return json({ ok: false, erro: "Acesso negado." }, 403);
    if (!isUuid(userId)) return json({ ok: false, erro: "Usuário inválido." }, 400);

    const { data: alvo } = await supabaseAdmin
      .from("profiles")
      .select("id, email, nome, role, status")
      .eq("id", userId)
      .maybeSingle();
    if (!alvo) return json({ ok: false, erro: "Usuário não encontrado." }, 404);

    if (action === "aprovar") {
      await supabaseAdmin.from("profiles").update({ status: "aprovado" }).eq("id", userId);
      try {
        await enviarEmail(
          alvo.email,
          "Audit Fiscal — Cadastro aprovado",
          `<p>Olá${alvo.nome ? `, <b>${alvo.nome}</b>` : ""}!</p>` +
            `<p>Seu cadastro no <b>Audit Fiscal</b> foi aprovado. Você já pode acessar o sistema.</p>` +
            (origin ? `<p><a href="${origin}/login">Entrar no Audit Fiscal</a></p>` : ""),
        );
      } catch (e) {
        console.error("Falha ao enviar e-mail de aprovação:", e);
      }
      return json({ ok: true });
    }

    if (action === "rejeitar") {
      if (alvo.role === "admin")
        return json({ ok: false, erro: "Não é possível rejeitar um administrador." }, 400);
      await supabaseAdmin.from("profiles").update({ status: "rejeitado" }).eq("id", userId);
      try {
        await enviarEmail(
          alvo.email,
          "Audit Fiscal — Cadastro não aprovado",
          `<p>Olá${alvo.nome ? `, <b>${alvo.nome}</b>` : ""}.</p>` +
            `<p>Seu cadastro no <b>Audit Fiscal</b> não foi aprovado. Em caso de dúvidas, entre em contato com o administrador.</p>`,
        );
      } catch (e) {
        console.error("Falha ao enviar e-mail de rejeição:", e);
      }
      return json({ ok: true });
    }

    if (action === "definir_role") {
      const role = String(b?.role ?? "");
      if (!["admin", "user"].includes(role))
        return json({ ok: false, erro: "Papel inválido." }, 400);
      if (alvo.id === admin.id)
        return json({ ok: false, erro: "Você não pode alterar o próprio papel." }, 400);
      await supabaseAdmin.from("profiles").update({ role }).eq("id", userId);
      return json({ ok: true });
    }

    return json({ ok: false, erro: "Ação desconhecida." }, 400);
  } catch (e) {
    console.error("gestao-usuarios:", e);
    return json({ ok: false, erro: "Falha ao processar." }, 500);
  }
});
