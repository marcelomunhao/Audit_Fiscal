import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { formatDistanceToNow, format, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { db, supabase, STORAGE_BUCKET } from "@/lib/supabase";
import { formatCnpj, friendlyError, statusBadgeClass, statusLabel } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Plus, Trash2, Loader2, Trash } from "lucide-react";
import { toast } from "sonner";
import { cleanupJobStorage, cleanupOrphanStorage } from "@/lib/queries";

interface Job {
  id: string;
  cnpj: string;
  razao_social: string;
  uf: string;
  periodo_ini: string;
  periodo_fim: string;
  status: string;
  qtd_xmls: number | null;
  created_at: string;
}

export const Route = createFileRoute("/_authenticated/dashboard")({
  component: DashboardPage,
});

function DashboardPage() {
  const navigate = useNavigate();
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [toDelete, setToDelete] = useState<Job | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [cleaningOrphans, setCleaningOrphans] = useState(false);

  const load = async () => {
    const { data, error } = await db()
      .from("jobs")
      .select("id,cnpj,razao_social,uf,periodo_ini,periodo_fim,status,qtd_xmls,created_at")
      .order("created_at", { ascending: false });
    if (error) {
      toast.error(friendlyError(error));
      setJobs([]);
      return;
    }
    setJobs((data ?? []) as Job[]);
  };

  useEffect(() => { void load(); }, []);

  const deleteJob = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      // Apaga arquivos do storage via edge function cleanup-job-storage.
      // A edge function usa service_role (contorna protect_objects_delete),
      // pagina list() em batches de 1000 e remove em bulk. Mais robusto que
      // tentar do client (que pode bater em limites de permissão e listar
      // vazio sem avisar — bug histórico).
      try {
        await cleanupJobStorage(toDelete.id);
      } catch (e) {
        // Fallback: tenta apagar diretamente do client antes de prosseguir.
        // Se também falhar, segue pro RPC do banco — não bloqueia exclusão.
        console.warn("cleanupJobStorage falhou, tentando fallback direto:", e);
        for (const sub of ["sped", "xmls", "eventos"]) {
          const prefix = `jobs/${toDelete.id}/${sub}`;
          const { data: list } = await supabase.storage
            .from(STORAGE_BUCKET)
            .list(prefix, { limit: 1000 });
          if (list && list.length > 0) {
            await supabase.storage
              .from(STORAGE_BUCKET)
              .remove(list.map((f) => `${prefix}/${f.name}`));
          }
        }
      }
      // Apaga dados do banco em cascata
      const { error } = await supabase.schema("audit_fiscal" as never)
        .rpc("delete_job_cascade", { _job_id: toDelete.id });
      if (error) throw error;
      toast.success("Auditoria excluída.");
      setToDelete(null);
      await load();
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setDeleting(false);
    }
  };

  const handleCleanupOrphans = async () => {
    if (cleaningOrphans) return;
    if (!confirm(
      "Limpar arquivos órfãos do bucket?\n\nApaga arquivos de jobs/<uuid>/* cujo job já não existe no banco. Operação reversível apenas via backup do Storage."
    )) return;
    setCleaningOrphans(true);
    try {
      const res = await cleanupOrphanStorage();
      const arquivos = res.arquivos_removidos ?? 0;
      const jobs = res.jobs_processados ?? 0;
      toast.success(
        arquivos > 0
          ? `Limpeza ok · ${arquivos} arquivos removidos em ${jobs} job(s) órfão(s)`
          : "Nada para limpar · bucket consistente"
      );
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setCleaningOrphans(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-100">Auditorias</h1>
          <p className="text-sm text-slate-400">Gerencie e acompanhe suas auditorias fiscais.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
            onClick={handleCleanupOrphans}
            disabled={cleaningOrphans}
            title="Apaga arquivos do Storage cujo job já não existe no banco"
          >
            {cleaningOrphans ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Trash className="mr-2 h-4 w-4" />
            )}
            Limpar órfãos
          </Button>
          <Button asChild className="bg-blue-600 hover:bg-blue-500">
            <Link to="/audit/new"><Plus className="mr-2 h-4 w-4" /> Nova auditoria</Link>
          </Button>
        </div>
      </div>

      <Card className="border-slate-800 bg-slate-900">
        <CardContent className="p-0">
          {jobs === null ? (
            <div className="space-y-2 p-6">
              {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10 w-full bg-slate-800" />)}
            </div>
          ) : jobs.length === 0 ? (
            <div className="p-12 text-center text-slate-400">
              Nenhuma auditoria ainda. Crie a primeira!
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="border-slate-800 hover:bg-transparent">
                  <TableHead className="text-slate-400">CNPJ</TableHead>
                  <TableHead className="text-slate-400">Razão Social</TableHead>
                  <TableHead className="text-slate-400">Período</TableHead>
                  <TableHead className="text-slate-400">Status</TableHead>
                  <TableHead className="text-slate-400">XMLs</TableHead>
                  <TableHead className="text-slate-400">Criado</TableHead>
                  <TableHead className="text-right text-slate-400">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobs.map((j) => (
                  <TableRow
                    key={j.id}
                    className="cursor-pointer border-slate-800 hover:bg-slate-800/40"
                    onClick={() => navigate({ to: "/audit/$id", params: { id: j.id } })}
                  >
                    <TableCell className="font-mono text-sm text-slate-200">{formatCnpj(j.cnpj)}</TableCell>
                    <TableCell className="text-slate-100">{j.razao_social}</TableCell>
                    <TableCell className="text-slate-300">
                      {format(parseISO(j.periodo_ini), "dd/MM/yyyy")} - {format(parseISO(j.periodo_fim), "dd/MM/yyyy")}
                    </TableCell>
                    <TableCell>
                      <Badge className={statusBadgeClass(j.status)}>{statusLabel(j.status)}</Badge>
                    </TableCell>
                    <TableCell className="text-slate-300">{j.qtd_xmls ?? 0}</TableCell>
                    <TableCell className="text-slate-400">
                      há {formatDistanceToNow(new Date(j.created_at), { locale: ptBR })}
                    </TableCell>
                    <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        <Button variant="ghost" size="sm" className="text-blue-400 hover:bg-slate-800 hover:text-blue-300"
                          onClick={() => navigate({ to: "/audit/$id", params: { id: j.id } })}>
                          Abrir →
                        </Button>
                        <Button variant="ghost" size="sm"
                          className="text-red-400 hover:bg-slate-800 hover:text-red-300"
                          onClick={() => setToDelete(j)}
                          aria-label="Excluir auditoria">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && !deleting && setToDelete(null)}>
        <AlertDialogContent className="border-slate-800 bg-slate-900 text-slate-100">
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir auditoria?</AlertDialogTitle>
            <AlertDialogDescription className="text-slate-400">
              Esta ação remove permanentemente todos os arquivos enviados (SPED, XMLs, eventos) e
              todos os dados gerados (findings, registros SPED, XMLs processados) desta auditoria.
              {toDelete && (
                <span className="mt-2 block font-mono text-xs text-slate-500">
                  {toDelete.razao_social} · {formatCnpj(toDelete.cnpj)}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting} className="border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700">
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(e) => { e.preventDefault(); void deleteJob(); }}
              className="bg-red-600 hover:bg-red-500"
            >
              {deleting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Excluindo...</> : "Excluir"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
