import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import { toast } from "sonner";
import { ArrowLeft, Copy, Loader2, Play } from "lucide-react";
import { db } from "@/lib/supabase";
import { friendlyError, formatCnpj, statusBadgeClass, statusLabel } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Dropzone } from "@/components/Dropzone";
import { AuditTabsView } from "@/components/audit/AuditTabsView";
import { readSped0000FromFile } from "@/lib/sped-parser";
import { dispatchAudit, pollJobUntilDone } from "@/lib/n8n";

export const Route = createFileRoute("/_authenticated/audit/$id")({
  component: AuditDetailPage,
});

interface Job {
  id: string;
  cnpj: string;
  razao_social: string;
  uf: string;
  periodo_ini: string;
  periodo_fim: string;
  status: string;
  qtd_xmls: number | null;
  qtd_findings: number | null;
  created_at: string;
  updated_at: string | null;
  created_by: string | null;
}


function AuditDetailPage() {
  const { id } = useParams({ from: "/_authenticated/audit/$id" });
  const [job, setJob] = useState<Job | null>(null);
  
  const [running, setRunning] = useState(false);
  const [spedCount, setSpedCount] = useState(0);
  const [xmlCount, setXmlCount] = useState(0);
  const [activeView, setActiveView] = useState<"files" | "results">("results");

  const loadJob = useCallback(async () => {
    const { data, error } = await db()
      .from("jobs")
      .select("*")
      .eq("id", id)
      .single();
    if (error) {
      toast.error(friendlyError(error));
      return;
    }
    setJob(data as Job);
  }, [id]);

  useEffect(() => { void loadJob(); }, [loadJob]);

  // Atualiza qtd_xmls quando muda a contagem
  useEffect(() => {
    if (!job) return;
    if ((job.qtd_xmls ?? 0) === xmlCount) return;
    void db().from("jobs").update({ qtd_xmls: xmlCount }).eq("id", id);
  }, [xmlCount, job, id]);

  const copyId = async () => {
    await navigator.clipboard.writeText(id);
    toast.success("Job ID copiado.");
  };

  const [stepLabel, setStepLabel] = useState<string | null>(null);

  const startAudit = async () => {
    if (running) return;
    setRunning(true);
    const isReaudit = job?.status === "analyzed";
    const action = isReaudit ? "reprocess_job" : "process_job";
    try {
      // 1. Despacha no n8n (edge function v11 responde 202 async em ~2.5s)
      setStepLabel(
        isReaudit
          ? "Reauditando: enfileirando no n8n..."
          : "Auditando: enfileirando no n8n...",
      );
      await dispatchAudit(action, id);

      // 2. Polling do status do job até virar analyzed/failed
      const t0 = Date.now();
      // Total esperado: o que o usuário uploadou no Dropzone (estado local)
      const totalXmls = xmlCount;
      setStepLabel("Enfileirado no n8n · aguardando início da ingestão...");
      const result = await pollJobUntilDone(id, {
        intervalMs: 3000,
        timeoutMs: 15 * 60 * 1000,
        onProgress: (r) => {
          const elapsed = Math.round((Date.now() - t0) / 1000);
          const elapsedTxt = elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m ${elapsed % 60}s`;
          const xmls = r.qtd_xmls ?? 0;
          // Formato "X / TOTAL XMLs" quando temos a referência do upload;
          // fallback pra "X XMLs" se o dropzone não tiver contagem.
          const xmlsTxt =
            totalXmls > 0
              ? `${xmls.toLocaleString("pt-BR")} / ${totalXmls.toLocaleString("pt-BR")} XMLs`
              : `${xmls.toLocaleString("pt-BR")} XMLs`;
          if (r.status === "pending") {
            if (xmls > 0 || (r.qtd_registros ?? 0) > 0) {
              setStepLabel(`Ingerindo no banco · ${xmlsTxt} · ${elapsedTxt}`);
            } else {
              setStepLabel(`Aguardando ingestão começar... · ${elapsedTxt}`);
            }
          } else if (r.status === "processing") {
            setStepLabel(`Validando regras fiscais · ${xmlsTxt} · ${elapsedTxt}`);
          } else if (r.status === "parsed") {
            setStepLabel(`Rodando validators · ${elapsedTxt}`);
          }
        },
      });

      const findings = result.last_run?.total_findings ?? result.qtd_findings;
      const dur = result.last_run?.duration_ms;
      toast.success(
        findings != null
          ? `Auditoria concluída · ${findings} divergências${
              dur ? ` em ${(dur / 1000).toFixed(1)}s` : ""
            }`
          : "Auditoria concluída.",
      );
      await loadJob();
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setRunning(false);
      setStepLabel(null);
    }
  };

  if (!job) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-32 w-full bg-slate-800" />
        <Skeleton className="h-48 w-full bg-slate-800" />
      </div>
    );
  }

  const showResults = ["analyzed", "archived"].includes(job.status);

  return (
    <div className="space-y-6">
      <div>
        <Button asChild variant="ghost" size="sm" className="text-slate-400 hover:bg-slate-800 hover:text-slate-200">
          <Link to="/dashboard"><ArrowLeft className="mr-2 h-4 w-4" /> Voltar</Link>
        </Button>
      </div>

      <Card className="border-slate-800 bg-slate-900">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-xl font-semibold text-slate-100">{job.razao_social}</h1>
              <p className="font-mono text-sm text-slate-400">{formatCnpj(job.cnpj)} · {job.uf}</p>
            </div>
            <Badge className={statusBadgeClass(job.status)}>{statusLabel(job.status)}</Badge>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 text-sm md:grid-cols-3">
          <div>
            <div className="text-xs text-slate-500">Período</div>
            <div className="text-slate-200">
              {format(parseISO(job.periodo_ini), "dd/MM/yyyy")} - {format(parseISO(job.periodo_fim), "dd/MM/yyyy")}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Criado em</div>
            <div className="text-slate-200">{format(new Date(job.created_at), "dd/MM/yyyy HH:mm")}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Job ID</div>
            <div className="flex items-center gap-2">
              <code className="truncate font-mono text-xs text-slate-300">{job.id}</code>
              <button onClick={copyId} className="text-slate-400 hover:text-slate-200" aria-label="Copiar">
                <Copy className="h-3 w-3" />
              </button>
            </div>
          </div>
        </CardContent>
      </Card>

      {showResults && (
        <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 p-1">
          <button
            type="button"
            onClick={() => setActiveView("results")}
            className={`flex-1 rounded-md px-4 py-2 text-sm font-medium transition ${
              activeView === "results"
                ? "bg-slate-800 text-slate-100"
                : "text-slate-400 hover:bg-slate-800/40 hover:text-slate-200"
            }`}
          >
            Resultados da Auditoria
          </button>
          <button
            type="button"
            onClick={() => setActiveView("files")}
            className={`flex-1 rounded-md px-4 py-2 text-sm font-medium transition ${
              activeView === "files"
                ? "bg-slate-800 text-slate-100"
                : "text-slate-400 hover:bg-slate-800/40 hover:text-slate-200"
            }`}
          >
            Arquivos e Reauditoria
          </button>
        </div>
      )}

      {(!showResults || activeView === "files") && (
        <>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-100">Upload de Arquivos</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <Dropzone
            jobId={id}
            subfolder="sped"
            title="SPED"
            description="1 arquivo .txt (máx 50MB)"
            accept=".txt,text/plain"
            acceptedExtensions={[".txt"]}
            maxFileSizeMB={50}
            multiple={false}
            replaceExisting
            compactWhenFilled
            onChanged={setSpedCount}
            onFilesAccepted={async (files) => {
              const f = files[0];
              if (!f) return;
              try {
                const data = await readSped0000FromFile(f);
                if (!data) return;
                const { error } = await db()
                  .from("jobs")
                  .update({
                    cnpj: data.cnpj,
                    razao_social: data.razao_social,
                    uf: data.uf,
                    periodo_ini: format(data.periodo_ini, "yyyy-MM-dd"),
                    periodo_fim: format(data.periodo_fim, "yyyy-MM-dd"),
                  })
                  .eq("id", id);
                if (error) throw error;
                toast.success("Dados do SPED carregados automaticamente.");
                await loadJob();
              } catch (e) {
                toast.error(friendlyError(e));
              }
            }}
          />
          <Dropzone
            jobId={id}
            subfolder="xmls"
            title="XMLs"
            description="NF-e/CT-e (até 1000 · 5MB cada)"
            accept=".xml,text/xml,application/xml"
            acceptedExtensions={[".xml"]}
            maxFileSizeMB={5}
            multiple
            maxFiles={1000}
            allowDirectory
            onChanged={setXmlCount}
          />
          <Dropzone
            jobId={id}
            subfolder="eventos"
            title="Eventos"
            description="Opcional · múltiplos .xml"
            accept=".xml,text/xml,application/xml"
            acceptedExtensions={[".xml"]}
            maxFileSizeMB={5}
            multiple
            allowDirectory
          />
        </div>
      </section>

      {spedCount > 0 && (
        <section>
          <Card className="border-slate-800 bg-slate-900">
            <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
              <div>
                <h3 className="text-base font-semibold text-slate-100">
                  {job.status === "analyzed" ? "Reauditar" : "Iniciar Auditoria"}
                </h3>
                <p className="text-xs text-slate-400">
                  {running
                    ? stepLabel ?? "Auditando..."
                    : "Dispara o processamento dos arquivos enviados."}
                </p>
              </div>
              <Button
                onClick={startAudit}
                disabled={running}
                size="lg"
                variant={job.status === "analyzed" ? "secondary" : "default"}
                className={
                  job.status === "analyzed"
                    ? "disabled:cursor-progress disabled:opacity-100"
                    : "bg-blue-600 text-white hover:bg-blue-500 disabled:cursor-progress disabled:bg-blue-600 disabled:text-white disabled:opacity-100"
                }
              >
                {running ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    <span className="font-medium text-white">
                      {stepLabel ?? "Auditando..."}
                    </span>
                  </>
                ) : job.status === "analyzed" ? (
                  <><Play className="mr-2 h-4 w-4" /> Reauditar</>
                ) : (
                  <><Play className="mr-2 h-4 w-4" /> Iniciar Auditoria</>
                )}
              </Button>
            </CardContent>
          </Card>
        </section>
      )}

        </>
      )}

      {showResults && activeView === "results" && (
        <AuditTabsView
          jobId={id}
          refreshKey={`${job.updated_at ?? ""}-${job.qtd_xmls ?? 0}-${job.qtd_findings ?? 0}`}
        />
      )}
    </div>
  );
}
