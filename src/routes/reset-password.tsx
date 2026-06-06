import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { friendlyError } from "@/lib/format";
import { resolveRecoveryEntry } from "@/lib/recovery";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Loader2 } from "lucide-react";

export const Route = createFileRoute("/reset-password")({
  component: ResetPasswordPage,
});

const schema = z
  .object({
    password: z.string().min(8, "Mínimo 8 caracteres"),
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: "Senhas não conferem",
    path: ["confirmPassword"],
  });

type Values = z.infer<typeof schema>;

type Estado = "verificando" | "pronto" | "invalido";

function ResetPasswordPage() {
  const navigate = useNavigate();
  const [estado, setEstado] = useState<Estado>("verificando");
  const [loading, setLoading] = useState(false);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { password: "", confirmPassword: "" },
  });

  // detectSessionInUrl está desabilitado no client, então processamos o link manualmente.
  // Fluxo novo: ?token_hash=...&type=recovery → verifyOtp (POST, à prova de scanner).
  // Fluxo legado: #access_token=...&refresh_token=... → setSession (links já enviados).
  useEffect(() => {
    (async () => {
      const entry = resolveRecoveryEntry(window.location.search, window.location.hash);

      if (entry.kind === "verify") {
        const { error } = await supabase.auth.verifyOtp({
          token_hash: entry.tokenHash,
          type: entry.type as "recovery",
        });
        window.history.replaceState(null, "", window.location.pathname);
        setEstado(error ? "invalido" : "pronto");
        return;
      }

      if (entry.kind === "session") {
        const { error } = await supabase.auth.setSession({
          access_token: entry.accessToken,
          refresh_token: entry.refreshToken,
        });
        window.history.replaceState(null, "", window.location.pathname);
        setEstado(error ? "invalido" : "pronto");
        return;
      }

      // Sem token no link: permite trocar a senha se já houver sessão ativa
      const { data } = await supabase.auth.getSession();
      setEstado(data.session ? "pronto" : "invalido");
    })();
  }, []);

  const onSubmit = async (values: Values) => {
    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: values.password });
      if (error) throw error;
      toast.success("Senha redefinida com sucesso!");
      navigate({ to: "/dashboard" });
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4">
      <Card className="w-full max-w-[400px] border-slate-800 bg-slate-900">
        <CardHeader>
          <CardTitle className="text-center text-xl text-slate-100">Redefinir senha</CardTitle>
          <p className="text-center text-sm text-slate-400">
            Escolha uma nova senha para sua conta
          </p>
        </CardHeader>
        <CardContent>
          {estado === "verificando" && (
            <div className="flex justify-center py-6">
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
            </div>
          )}

          {estado === "invalido" && (
            <div className="space-y-4 text-center">
              <p className="text-sm text-slate-400">
                Link de recuperação inválido ou expirado. Solicite um novo link na tela de login.
              </p>
              <Button
                asChild
                variant="outline"
                className="border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
              >
                <Link to="/login">Voltar ao login</Link>
              </Button>
            </div>
          )}

          {estado === "pronto" && (
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="password" className="text-slate-200">
                  Nova senha (mín. 8 caracteres)
                </Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="new-password"
                  {...form.register("password")}
                  className="bg-slate-950 border-slate-800 text-slate-100"
                />
                {form.formState.errors.password && (
                  <p className="text-xs text-red-400">{form.formState.errors.password.message}</p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirmPassword" className="text-slate-200">
                  Confirmar nova senha
                </Label>
                <Input
                  id="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  {...form.register("confirmPassword")}
                  className="bg-slate-950 border-slate-800 text-slate-100"
                />
                {form.formState.errors.confirmPassword && (
                  <p className="text-xs text-red-400">
                    {form.formState.errors.confirmPassword.message}
                  </p>
                )}
              </div>
              <Button
                type="submit"
                disabled={loading}
                className="w-full bg-blue-600 hover:bg-blue-500"
              >
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Redefinir senha
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
