import { createFileRoute, redirect } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { fetchProfile, useAuth, type Profile } from "@/auth/AuthProvider";
import { friendlyError } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Check, Loader2, ShieldCheck, ShieldOff, X } from "lucide-react";

export const Route = createFileRoute("/_authenticated/admin/usuarios")({
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/login" });
    const profile = await fetchProfile(data.session.user.id);
    if (profile?.role !== "admin") throw redirect({ to: "/dashboard" });
  },
  component: AdminUsuariosPage,
});

interface PerfilRow extends Profile {
  created_at: string;
}

function AdminUsuariosPage() {
  const { user } = useAuth();
  const [usuarios, setUsuarios] = useState<PerfilRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [acaoEmAndamento, setAcaoEmAndamento] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, email, nome, role, status, created_at")
      .order("created_at", { ascending: false });
    if (error) {
      toast.error(friendlyError(error));
    } else {
      setUsuarios((data as PerfilRow[]) ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const executar = async (
    userId: string,
    action: "aprovar" | "rejeitar" | "definir_role",
    extra?: { role: "admin" | "user" },
  ) => {
    setAcaoEmAndamento(`${action}:${userId}`);
    try {
      const { data, error } = await supabase.functions.invoke("gestao-usuarios", {
        body: { action, user_id: userId, ...extra },
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.erro ?? "Falha ao processar.");
      toast.success(
        action === "aprovar"
          ? "Usuário aprovado. Um e-mail de confirmação foi enviado."
          : action === "rejeitar"
            ? "Cadastro rejeitado."
            : "Papel atualizado.",
      );
      await carregar();
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setAcaoEmAndamento(null);
    }
  };

  const pendentes = usuarios.filter((u) => u.status === "pendente");
  const demais = usuarios.filter((u) => u.status !== "pendente");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Administração de usuários</h1>
        <p className="text-sm text-slate-400">
          Aprove novos cadastros e gerencie os papéis de acesso ao sistema.
        </p>
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
        </div>
      ) : (
        <>
          <Card className="border-slate-800 bg-slate-900">
            <CardHeader>
              <CardTitle className="text-base text-slate-100">
                Cadastros pendentes
                {pendentes.length > 0 && (
                  <Badge className="ml-2 bg-amber-500/15 text-amber-400">{pendentes.length}</Badge>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {pendentes.length === 0 ? (
                <p className="text-sm text-slate-500">Nenhum cadastro aguardando aprovação.</p>
              ) : (
                <TabelaUsuarios
                  usuarios={pendentes}
                  meuId={user?.id}
                  acaoEmAndamento={acaoEmAndamento}
                  onAcao={executar}
                />
              )}
            </CardContent>
          </Card>

          <Card className="border-slate-800 bg-slate-900">
            <CardHeader>
              <CardTitle className="text-base text-slate-100">Todos os usuários</CardTitle>
            </CardHeader>
            <CardContent>
              <TabelaUsuarios
                usuarios={demais}
                meuId={user?.id}
                acaoEmAndamento={acaoEmAndamento}
                onAcao={executar}
              />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: PerfilRow["status"] }) {
  if (status === "aprovado") return <Badge className="bg-emerald-500/15 text-emerald-400">Aprovado</Badge>;
  if (status === "pendente") return <Badge className="bg-amber-500/15 text-amber-400">Pendente</Badge>;
  return <Badge className="bg-red-500/15 text-red-400">Rejeitado</Badge>;
}

function TabelaUsuarios({
  usuarios,
  meuId,
  acaoEmAndamento,
  onAcao,
}: {
  usuarios: PerfilRow[];
  meuId?: string;
  acaoEmAndamento: string | null;
  onAcao: (
    userId: string,
    action: "aprovar" | "rejeitar" | "definir_role",
    extra?: { role: "admin" | "user" },
  ) => Promise<void>;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="border-slate-800 hover:bg-transparent">
          <TableHead className="text-slate-400">Nome</TableHead>
          <TableHead className="text-slate-400">Email</TableHead>
          <TableHead className="text-slate-400">Papel</TableHead>
          <TableHead className="text-slate-400">Status</TableHead>
          <TableHead className="text-slate-400">Cadastro</TableHead>
          <TableHead className="text-right text-slate-400">Ações</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {usuarios.map((u) => {
          const souEu = u.id === meuId;
          const ocupado = acaoEmAndamento?.endsWith(`:${u.id}`) ?? false;
          return (
            <TableRow key={u.id} className="border-slate-800 hover:bg-slate-800/40">
              <TableCell className="text-slate-200">
                {u.nome ?? "—"}
                {souEu && <span className="ml-1 text-xs text-slate-500">(você)</span>}
              </TableCell>
              <TableCell className="text-slate-300">{u.email}</TableCell>
              <TableCell>
                {u.role === "admin" ? (
                  <Badge className="bg-blue-500/15 text-blue-400">Admin</Badge>
                ) : (
                  <Badge className="bg-slate-500/15 text-slate-400">Usuário</Badge>
                )}
              </TableCell>
              <TableCell>
                <StatusBadge status={u.status} />
              </TableCell>
              <TableCell className="text-slate-400">
                {new Date(u.created_at).toLocaleDateString("pt-BR")}
              </TableCell>
              <TableCell className="text-right">
                <div className="flex justify-end gap-2">
                  {ocupado ? (
                    <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                  ) : (
                    <>
                      {u.status !== "aprovado" && (
                        <Button
                          size="sm"
                          className="h-7 bg-emerald-600 px-2 text-xs hover:bg-emerald-500"
                          onClick={() => onAcao(u.id, "aprovar")}
                        >
                          <Check className="mr-1 h-3.5 w-3.5" /> Aprovar
                        </Button>
                      )}
                      {u.status !== "rejeitado" && u.role !== "admin" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 border-red-900/60 bg-transparent px-2 text-xs text-red-400 hover:bg-red-950/40"
                          onClick={() => onAcao(u.id, "rejeitar")}
                        >
                          <X className="mr-1 h-3.5 w-3.5" /> Rejeitar
                        </Button>
                      )}
                      {u.status === "aprovado" && !souEu && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 border-slate-700 bg-transparent px-2 text-xs text-slate-300 hover:bg-slate-800"
                          onClick={() =>
                            onAcao(u.id, "definir_role", {
                              role: u.role === "admin" ? "user" : "admin",
                            })
                          }
                        >
                          {u.role === "admin" ? (
                            <>
                              <ShieldOff className="mr-1 h-3.5 w-3.5" /> Remover admin
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="mr-1 h-3.5 w-3.5" /> Tornar admin
                            </>
                          )}
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
