import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { supabase } from "@/lib/supabase";
import { fetchProfile, useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Clock, XCircle } from "lucide-react";

export const Route = createFileRoute("/aguardando-aprovacao")({
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/login" });
    const profile = await fetchProfile(data.session.user.id);
    if (profile?.status === "aprovado") throw redirect({ to: "/dashboard" });
  },
  component: AguardandoAprovacaoPage,
});

function AguardandoAprovacaoPage() {
  const { profile, signOut } = useAuth();
  const navigate = useNavigate();
  const rejeitado = profile?.status === "rejeitado";

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4">
      <Card className="w-full max-w-[440px] border-slate-800 bg-slate-900">
        <CardHeader>
          {rejeitado ? (
            <XCircle className="mx-auto mb-2 h-10 w-10 text-red-400" />
          ) : (
            <Clock className="mx-auto mb-2 h-10 w-10 text-amber-400" />
          )}
          <CardTitle className="text-center text-xl text-slate-100">
            {rejeitado ? "Cadastro não aprovado" : "Aguardando aprovação"}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-center">
          <p className="text-sm text-slate-400">
            {rejeitado
              ? "Seu cadastro não foi aprovado pelo administrador. Em caso de dúvidas, entre em contato com a equipe de TI."
              : "Seu cadastro foi recebido e está aguardando a aprovação de um administrador. Você receberá um e-mail assim que for liberado."}
          </p>
          <Button
            variant="outline"
            className="border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
            onClick={async () => {
              await signOut();
              navigate({ to: "/login" });
            }}
          >
            Voltar ao login
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
