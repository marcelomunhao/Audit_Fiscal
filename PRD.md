# PRD — Audit Fiscal (Plataforma de Auditoria SPED × XML)

**Versão:** 1.1
**Data:** 2026-05-25
**Autor:** Bruno (Central Contábil) — TCC RDD10+ V6 Faixa Marrom
**Status:** Em desenvolvimento (baseline pós-trashless, 2026-05-21)
**Repositório:** `github.com/Bruno-1990/AUDIT-FISCAL`
**Documento base:** auditoria do código em `src/`, `supabase/`, `n8n-patches/` + README.md

---

## Índice

1. [Visão Geral](#1-visão-geral)
2. [Stack Tecnológica](#2-stack-tecnológica)
3. [Arquitetura](#3-arquitetura)
4. [Funcionalidades](#4-funcionalidades)
5. [Pipeline n8n](#5-pipeline-n8n-auditoria-sped--xml)
6. [Modelo de Dados](#6-modelo-de-dados)
7. [API e Contratos](#7-api-e-contratos)
8. [Variáveis de Ambiente](#8-variáveis-de-ambiente)
9. [Requisitos Não-Funcionais](#9-requisitos-não-funcionais)
10. [Fluxo Completo de Negócio](#10-fluxo-completo-de-negócio)
11. [Pontos Fortes Atuais](#11-pontos-fortes-atuais)
12. [Riscos e Limitações](#12-riscos-e-limitações-conhecidas)
13. [Roadmap](#13-roadmap-próximas-versões)
14. [Maturidade do Projeto](#14-maturidade-do-projeto)
15. [Critérios de Aceitação](#15-critérios-de-aceitação-sprint-atual)
16. [Apêndices](#16-apêndices)

---

## 1. Visão Geral

### 1.1. Resumo executivo

**Audit Fiscal** é uma plataforma web SaaS de auditoria fiscal automatizada que cruza arquivos **SPED EFD ICMS/IPI** (`.txt`) com os **XMLs autorizados** de NF-e, NFC-e e CT-e do mesmo período, e em alguns minutos entrega um relatório completo com:

- Divergências entre o que foi **declarado no SPED** vs. o que **realmente saiu/entrou em XML**
- Documentos cancelados que continuam escriturados como vigentes
- Notas presentes em apenas um dos lados (XML sem SPED ou SPED sem XML)
- Recálculo do **bloco E110** (apuração ICMS) e **E210** (apuração ST) batendo com o declarado
- Análises por CFOP, NCM, top fornecedores, evolução diária, composição tributária
- *Findings* classificados por **severidade** (CRÍTICA / ALTA / MÉDIA / BAIXA / INFO) e **impacto em R$**

A análise pesada (parsing de centenas a milhares de XMLs, validações cruzadas, recálculos de apuração) **não roda no navegador nem na edge** — é despachada para um workflow do **n8n self-hosted** (45 nós) que orquestra ingestão, processamento em batches e chamadas a 18+ validators SQL + 3 detectores no Postgres do Supabase.

### 1.2. Problema que resolve

Auditoria fiscal manual de uma empresa de médio porte consome **dias de trabalho** de um contador sênior: abrir o SPED, abrir centenas (ou milhares) de XMLs, cruzar chaves, verificar status de cancelamento, recalcular blocos de apuração linha a linha. O processo é repetitivo, propenso a erro humano e gera findings dispersos em planilhas separadas.

A plataforma transforma esse trabalho em um **fluxo de 5 minutos**: upload → análise automática → relatório navegável com 11 dimensões → exportação XLSX/PDF.

### 1.3. Público-alvo

- **Primário:** contadores e analistas fiscais da **Central Contábil** que precisam validar a EFD antes de transmitir, ou auditar competências passadas a pedido do cliente.
- **Secundário:** times fiscais de clientes da Central que recebem o relatório como entregável (consumidores do PDF/XLSX).
- **Terciário:** auditores externos / fiscalização (uso eventual como suporte a procedimentos de revisão).

### 1.4. Linguagem da aplicação

**Português brasileiro** em toda a interface, mensagens de erro, nomes de domínio (categorias de findings, labels de tabs, severidades).

---

## 2. Stack Tecnológica

| Camada | Tecnologia |
|--------|-----------|
| Frontend | **React 19** + **TanStack Start 1.167** (SSR) + **TanStack Router 1.168** + **TanStack Query 5** |
| Build/Dev | **Vite 7** + `@lovable.dev/vite-tanstack-config` |
| UI Kit | **shadcn/ui** (17 componentes, new-york + slate) + **Radix UI** + **Tailwind CSS 4** + **lucide-react** |
| Formulários | **react-hook-form** + **Zod** |
| Auth & DB | **Supabase Auth** (JWT) + **Postgres** (schema `audit_fiscal`) + **Supabase Storage** (bucket `audit-fiscal`) + **Supabase Realtime** |
| Edge Function | `n8n-proxy` (**Supabase Edge Runtime / Deno**) |
| Pipeline | **n8n self-hosted** (`webhook.vps.central-rnc.com.br`) |
| Runtime SSR | **Cloudflare Workers** (via Wrangler) |
| Exportação | **exceljs** + **xlsx** + **jsPDF** + **jspdf-autotable** |
| Gráficos | **recharts** |
| Datas | **date-fns** + **react-day-picker** |
| Toasts | **sonner** |
| Lint/Format | **ESLint 9** (typescript-eslint 8) + **Prettier 3** |

**Linguagem:** TypeScript 5.8 (strict), ESM puro, paths `@/* → ./src/*`.

---

## 3. Arquitetura

### 3.1. Diagrama de alto nível

```
┌──────────────────────────────────────────────────────────────────────┐
│ Navegador (React 19 SSR via TanStack Start em Cloudflare Worker)     │
│  • /login • /dashboard • /audit/new • /audit/$id                     │
│  • Upload SPED .txt + XMLs (.xml) direto no Supabase Storage         │
└──────────────────────────────────────────────────────────────────────┘
                            │
       Auth JWT (Supabase) + SDK supabase-js
                            │
                            ▼
┌──────────────────────────────────────────────────────────────────────┐
│ Supabase (Postgres + Storage + Edge Functions + Realtime)            │
│  • Schema  audit_fiscal (jobs, xml_docs, sped_*, findings, views)    │
│  • Bucket  audit-fiscal/jobs/{id}/{sped|xmls|eventos}/               │
│  • Function n8n-proxy (POST { action, job_id } → dispatch p/ n8n)    │
│  • Function cleanup-job-storage (service_role + paginação 1000)      │
│  • Realtime → frontend ouve INSERTs em xml_docs e UPDATEs em jobs    │
└──────────────────────────────────────────────────────────────────────┘
                            │
              HTTP webhook (tool-call format)
                            ▼
┌──────────────────────────────────────────────────────────────────────┐
│ n8n self-hosted (workflow Audit Fiscal — 45 nós)                     │
│  • Dispatcher único: action ∈ {process_job, reprocess_job, …}        │
│  • Ramo process_job: List XMLs → Loop em batches → Parse → Extract   │
│                      → Insert xml_docs/xml_eventos                   │
│  • Ramo reprocess_job: chama fn_process_job (Postgres)               │
│  • fn_process_job: 18 validators + 3 detect_* + recálculos E110/E210 │
│  • Update jobs.status = analyzed | failed                            │
└──────────────────────────────────────────────────────────────────────┘
                            │
        Frontend polla audit_fiscal.jobs.status a cada 3s
                            ▼
                  Tabs de relatório (11 grupos)
```

### 3.2. Fluxo curto (end-to-end)

1. Usuário cria um **job** no dashboard (CNPJ, razão social, UF, período — auto-extraído do registro `0000` do próprio SPED se fornecido).
2. Frontend faz upload **direto** pro Supabase Storage em `jobs/{id}/sped/`, `jobs/{id}/xmls/`, `jobs/{id}/eventos/` (sem passar por backend Node), em batches paralelos de 50 arquivos.
3. Botão **"Iniciar auditoria"** → `POST /functions/v1/n8n-proxy { action: "process_job", job_id }`.
4. Edge `n8n-proxy v11` faz **dispatch híbrido**: corre o `fetch` contra um `peek` de 2,5s — se o n8n responder rápido devolve `mode:"sync"` (202), senão devolve `mode:"async"` (202) e mantém o fetch vivo via `EdgeRuntime.waitUntil`.
5. n8n ingere XMLs (loop em batches de 50), grava em `xml_docs`/`xml_eventos`, dispara `fn_process_job` (Postgres), atualiza `jobs.status = "analyzed"` + `metadata.last_run = { ok, duration_ms, total_findings }`.
6. Frontend faz `pollJobUntilDone()` (3s, timeout 15 min) **e** assina Realtime em `xml_docs`/`jobs` (`postgres_changes`) para atualizar contadores ao vivo, exibindo stage labels (`Ingerindo no banco`, `Validando regras fiscais`, `Rodando validators`).
7. Quando `status = analyzed`, abre o `AuditTabsView` com **11 abas de análise** + alterna pra view "Arquivos e Reauditoria".
8. Exportação final: XLSX formatado (exceljs) + relatório PDF (jsPDF + autotable).

### 3.3. Decisões arquiteturais (por que cada peça)

| Decisão | Motivação |
|---------|-----------|
| **Frontend chama Storage direto** | Evita overhead de proxy upload em arquivos grandes (SPED até 50 MB, lotes de até 1000 XMLs de 5 MB cada). |
| **Edge function só despacha** (não processa) | Edge tem cold-start curto e limite de 60s; trabalho pesado vai pro n8n que tem tempo livre. |
| **n8n em vez de worker próprio** | Reuso da infra existente da Central Contábil; iteração visual de regras fiscais sem deploy de código; orquestração de batches já pronta. |
| **Toda heurística fiscal em PL/pgSQL** | Validators rodam **dentro do banco** (zero round-trip por linha), idempotência via `detect_* + UPSERT` em `findings`, fácil reauditar. |
| **Postgres views para analytics** | KPIs e rankings (`v_*`) já saem prontos para o frontend; mudanças em métricas exigem só `CREATE OR REPLACE VIEW`. |
| **Dispatcher híbrido sync/async** | n8n pode levar 1–15 min; aguardar bloqueia edge (504). Peek de 2,5s captura erros imediatos (404, 401, network) sem bloquear. |
| **Realtime + polling combinados** | Realtime atualiza contadores ao vivo; polling é a fonte de verdade para o status final (resistente a queda de conexão). |
| **SSR em Cloudflare Worker** | Time-to-first-byte global, custos baixos, `nodejs_compat` cobre as libs que usam APIs Node. |
| **Schema próprio `audit_fiscal`** | Isolamento total do schema `public` (que pode ter outros projetos da Central); helper `db()` injeta o schema em todas as queries. |
| **Sem CI/CD** (consciente) | Projeto de TCC + time pequeno; deploy manual com `wrangler deploy` é aceitável no curto prazo. |

---

## 4. Funcionalidades

### 4.1. Módulo Autenticação

**Rota:** `/login`

| Funcionalidade | Descrição | Status |
|----------------|-----------|--------|
| Login com email/senha | Supabase Auth (JWT) | ✅ |
| Cadastro (signup) | Email + senha; perfil criado no primeiro login | ✅ |
| Recuperação de senha | Magic link via Supabase | ✅ |
| Logout | Encerra sessão e limpa storage local | ✅ |
| Guard de rota | `_authenticated.tsx` redireciona p/ `/login` se não há sessão | ✅ |
| Persistência | Sessão sobrevive a refresh (`persistSession: true` + `autoRefreshToken: true`) | ✅ |

### 4.2. Módulo Dashboard

**Rota:** `/dashboard`

| Funcionalidade | Descrição | Status |
|----------------|-----------|--------|
| Listagem de jobs do usuário | Tabela com CNPJ, razão, UF, período, status, qtd XMLs, criado em | ✅ |
| Status visual | Badge colorido (`pending`/`processing`/`parsed`/`analyzed`/`failed`/`archived`) | ✅ |
| Criar nova auditoria | Botão CTA → `/audit/new` | ✅ |
| Abrir job | Click na linha → `/audit/$id` | ✅ |
| Deletar job | Modal de confirmação + cascade no Storage (3 subpastas) + Postgres | ✅ |
| Cleanup de órfãos | Botão "Limpar órfãos" → varre Storage e remove pastas sem job correspondente | ✅ |
| Cleanup robusto | Usa edge `cleanup-job-storage` (service_role, paginação 1000); fallback no cliente lista batches de 1000 por subpasta | ✅ |
| Ordem cronológica | Mais recente primeiro (`created_at DESC`) | ✅ |
| Empty state | Mensagem amigável + CTA quando não há jobs | ✅ |

### 4.3. Módulo Nova Auditoria

**Rota:** `/_authenticated/audit/new`

| Funcionalidade | Descrição | Status |
|----------------|-----------|--------|
| Form com Zod | CNPJ (14 dígitos, máscara), razão social (min 3), UF (lista BR), período início/fim | ✅ |
| Auto-extração do SPED | Drop do `.txt` → lê registro `0000` (CNPJ, razão, UF, datas DD/MM/YYYY) e preenche form | ✅ |
| Validação SPED | Limite 50 MB, lê só os primeiros 64 KB (`File.slice`), tolerante a `\r\n` | ✅ |
| Validação de datas | `periodo_fim >= periodo_ini` (Zod refine) | ✅ |
| Sanitização de nome de arquivo | Remove acentos (`NFD`) e caracteres inválidos (regex `[^a-zA-Z0-9._-]`) antes do upload | ✅ |
| Criação atômica | INSERT em `jobs` → upload SPED para `jobs/{id}/sped/` → atualiza `qtd_xmls=0` → redirect | ✅ |
| Feedback | Toast de sucesso/erro (sonner) + spinner no botão | ✅ |
| `created_by` | Salva email do usuário (não FK, evita join na listagem) | ✅ |

### 4.4. Módulo Auditoria — Detail (`/audit/$id`)

#### 4.4.1. View "Arquivos e Reauditoria"

| Funcionalidade | Descrição | Status |
|----------------|-----------|--------|
| **3 Dropzones lado a lado** | SPED / XMLs / Eventos em grid 3-col responsivo | ✅ |
| **Dropzone SPED** | `.txt`, 1 arquivo, máx 50 MB, `replaceExisting: true` (deleta existentes antes), `compactWhenFilled` (view verde "enviado") | ✅ |
| **Auto-extração SPED no detail** | Ao soltar `.txt`, lê registro 0000 e faz UPDATE em `jobs` (CNPJ/razão/UF/datas) — sobrescreve dados anteriores | ✅ |
| **Dropzone XMLs** | `.xml` multi-arquivo, **máx 5 MB cada**, **máx 1000 arquivos**, `allowDirectory: true` (varre subpastas via `webkitdirectory` + `webkitGetAsEntry`) | ✅ |
| **Dropzone Eventos** | `.xml` multi-arquivo, 5 MB cada (opcional) | ✅ |
| **Upload em batches paralelos** | 50 arquivos por vez com `Promise.all` (`BATCH = 50`) | ✅ |
| **Listagem paginada** | Page 1000, hard-cap 10.000 (evita OOM em ingestões massivas) | ✅ |
| **Progress bar ao vivo** | Mostra `X / Y enviados (Z%)` com spinner | ✅ |
| **"Ver lista" colapsável** | Mostra todos arquivos com botão deletar individual | ✅ |
| **"Limpar todos"** | Confirmação + batch de 100 por chamada `remove()` | ✅ |
| **Validação por extensão** | Se `allowDirectory: true` ignora silenciosamente outros formatos (esperado em pasta); senão alerta | ✅ |
| **Cópia do Job ID** | Botão "Copiar" para ações de suporte / debug | ✅ |

#### 4.4.2. Dispatch da Auditoria

| Funcionalidade | Descrição | Status |
|----------------|-----------|--------|
| Botão "Iniciar auditoria" | Visível quando `status ∈ {pending, parsed}` | ✅ |
| Botão "Reauditar" | Visível quando `status = analyzed` → `reprocess_job` (não reingere XMLs) | ✅ |
| Dispatch híbrido | Edge `n8n-proxy` retorna 202 `sync` ou `async` | ✅ |
| Polling | `pollJobUntilDone(3s, timeout 15min)` em paralelo ao dispatch | ✅ |
| **Stage labels dinâmicos** | `"Auditando: enfileirando no n8n..."` → `"Aguardando ingestão começar... · 12s"` → `"Ingerindo no banco · 245 / 1.200 XMLs · 1m 8s"` → `"Validando regras fiscais · ... · 2m 35s"` → `"Rodando validators · 3m 02s"` | ✅ |
| Toast final | `"Auditoria concluída · 87 divergências em 184.5s"` (de `metadata.last_run.total_findings` + `duration_ms`) | ✅ |
| Tratamento de erro | Detecta `status=failed` + lê `metadata.last_run.error` e `failed_stage` | ✅ |
| Cancel handling | `cleanup` no `useEffect` cancela subscriptions ao sair da página | ✅ |

#### 4.4.3. Toggle Views (após `status = analyzed`)

| View | Conteúdo |
|------|----------|
| **"Resultados da Auditoria"** | `AuditTabsView` com 11 abas (default após `analyzed`) |
| **"Arquivos e Reauditoria"** | Dropzones + botão Reauditar |

#### 4.4.4. View "Resultados" — `AuditTabsView` (11 abas)

| Aba | ID interno | Conteúdo | Status |
|-----|-----------|----------|--------|
| **Visão Geral** | `visao_geral` | KPIs, distribuição de severidades, top 10 findings por impacto | ✅ |
| **Insights** | `insights` | Resumo automatizado das maiores divergências, sazonalidade, alertas | ✅ |
| **Apuração ICMS** | `apuracao_icms` | Recálculo do bloco E110 vs declarado (débito, crédito, saldo) + E210 (ST) | ✅ |
| **Cancelamentos** | `cancelamentos` | Notas com `cod_sit ∈ {02,03}` ou XML cancelado mas SPED vigente, e vice-versa | ✅ |
| **Omissões** | `omissoes` | `v_xml_sem_sped` + `v_sped_sem_xml` (matching por chave de 44 dígitos) | ✅ |
| **Cadastros** | `cadastros` | Divergências em participantes (0150: CNPJ/IE/UF) e itens (0200: NCM, descrição) | ✅ |
| **Operações** | `operacoes` | CFOPs (XML vs C170), CST/CRT, alíquotas, ST, suspensão/diferimento | ✅ |
| **Créditos** | `creditos` | Crédito ICMS para emitentes do Simples Nacional (`v_credito_simples_divergente`) | ✅ |
| **Eventos** | `eventos` | Lista de eventos NF-e (cancelamento, CCe, manifestação, registro 9900) | ✅ |
| **Analíticas** | `analiticas` | Top 20 fornecedores, ranking CFOPs, composição tributária, evolução diária (recharts) | ✅ |
| **Relatório** | `relatorio` | Consolidado executivo + export XLSX (exceljs) + PDF (jsPDF + autotable) | ✅ |

#### 4.4.5. Comportamento dinâmico das abas

| Funcionalidade | Descrição | Status |
|----------------|-----------|--------|
| **Realtime ao vivo** | Canal `job-{jobId}` ouve `xml_docs` (INSERT/UPDATE/DELETE) e `jobs` (UPDATE), filtrado por `job_id` | ✅ |
| **Debounce de refetch** | Cada evento agenda fetch 1,5s depois (cancela anterior) — evita storm em ingestão massiva | ✅ |
| **Fallback timer** | Refetch incondicional após 30s caso Realtime falhe silenciosamente | ✅ |
| **Re-fetch on demand** | `refreshKey` muda quando reauditoria termina | ✅ |
| **Classificação automática** | `grupoDoFinding(categoria, registro, campo)` roteia cada finding para a aba correta (categoria → grupo) | ✅ |
| **Cleanup defensivo** | Remove canal Realtime + cancela timers ao desmontar | ✅ |
| **Limit de 2000 findings** | Hard-cap em `fetchFindings` (ordenado por severidade ASC + impacto DESC) | ⚠️ |

### 4.5. Módulo Findings — Inspeção e Workflow

| Funcionalidade | Descrição | Status |
|----------------|-----------|--------|
| **Status do finding** | `aberto`, `em_revisao`, `aceito`, `contestado`, `corrigido`, `dispensado` | ✅ |
| **Modal de detalhe** | `FindingDetailModal`: descrição, fundamento, ação corretiva, valor SPED/XML, diferença, impacto | ✅ |
| **Context-aware** | `fetchFindingContext`: enriquece com NF + item da NF (se tem `chave`), ou cadastro item/participante + top 10 notas relacionadas + count total | ✅ |
| **Audit trail** | `metadata.audit_note`, `audited_at`, `audited_by` (campo `metadata` JSONB) | ✅ |
| **Badge de severidade** | Cor + label (CRÍTICA vermelho, ALTA laranja, MÉDIA amarelo, BAIXA azul, INFO cinza) | ✅ |
| **Filtro por categoria** | `fetchFindings(jobId, categorias?)` aceita lista pra abas específicas | ✅ |
| **Ordem padrão** | Severidade ASC + impacto DESC (mais críticos primeiro) | ✅ |

### 4.6. Módulo Exportação

| Funcionalidade | Descrição | Status |
|----------------|-----------|--------|
| **Export XLSX formatado** | `xlsx-builder.ts` usa exceljs (estilos, merges, largura de coluna, freeze de header) | ✅ |
| **Export PDF executivo** | `export-report.ts` usa jsPDF + jspdf-autotable (capa, sumário, tabelas por severidade) | ✅ |
| **Export XLSX simples** | Versão alternativa com `xlsx` lib (mais rápida, sem estilo) | ✅ |
| **Branding Central Contábil** | Cores e logo aplicados no PDF | ✅ |

### 4.7. Edge Functions

#### 4.7.1. `n8n-proxy` (v11)

- **Path:** `POST /functions/v1/n8n-proxy`
- **Body:** `{ action: "process_job" | "reprocess_job", job_id: uuid }`
- **Auth:** `Authorization: Bearer <jwt>` obrigatório (`extractUserId()` lê `sub` sem validar assinatura)
- **Resposta:** `202` com `mode: "sync" | "async"` + `tool_call_id` + `n8n_status?`
- **Erros:** `400` (input inválido), `500` (env não configurada), `502` (n8n erro/exception)
- **CORS:** controlado por `ALLOWED_ORIGIN` (default `*`), Pre-flight OPTIONS `204`
- **Vars:** `N8N_WEBHOOK_URL` (obrig), `DISPATCH_PEEK_MS` (2500), `DISPATCH_HARD_TIMEOUT_MS` (60000)
- **Observabilidade:** logs JSON-line (`n8n_dispatched_fast`, `n8n_dispatched_async`, `n8n_error`, `n8n_exception`, `n8n_late_error`, `n8n_late_exception`, `n8n_completed_async`)

#### 4.7.2. `cleanup-job-storage`

- **Path:** `POST /functions/v1/cleanup-job-storage`
- **Body:** `{ job_id }` (single) ou `{ cleanup_orphans: true }` (varre tudo)
- **Permissões:** usa `service_role` (contorna RLS / `protect_objects_delete`)
- **Estratégia:** lista paginada em batches de 1000 → remove em bulk
- **Resposta:** `{ ok, mode, removed, jobs_processados, errors }`

---

## 5. Pipeline n8n (auditoria SPED × XML)

### 5.1. Workflow `Audit Fiscal` (ID `esVCmW2rvW9QTY1z`)

Self-hosted em `n8n.vps.central-rnc.com.br`. **45 nós** organizados como um **dispatcher único** que recebe `{ function_name, args, tool_call_id }` e roteia internamente.

#### 5.1.1. Dispatcher → 14 funções

Apenas 2 são consumidas pelo frontend (`process_job`, `reprocess_job`). As outras 12 são superfície reservada para extensões futuras (LLM, query_database, ingest_events, etc.).

#### 5.1.2. Ramo `process_job` (auditoria nova)

```
process_job
  → List XMLs in Storage (paginação Supabase)
  → Loop in batches of 50
       → Download → XML Parse → Extract XML Fields (v5: NF-e + CT-e)
       → IF Evento? ── true ──→ Insert XML Eventos (batch)
                    └─ false ─→ Insert XML Docs (batch)
       → Merge Docs+Eventos → volta ao Loop
  → Após loop: Execute SQL fn_process_job(job_id)
  → UPDATE jobs SET status='analyzed', metadata.last_run = {...}
```

#### 5.1.3. Ramo `reprocess_job` (re-auditoria sem reingestão)

```
reprocess_job
  → Execute SQL fn_process_job(job_id)
  → UPDATE jobs SET status='analyzed'
```

### 5.2. `fn_process_job` (Postgres)

Função PL/pgSQL única que orquestra:

- **18 validators** (`fn_validate_*`) — categorias: ncm, cancelados, credito_simples, omissões, CFOP, CST, alíquota, ST, etc.
- **3 detectores** `detect_*` adicionados no Sprint 1 (idempotentes)
- **Recálculo do E110** (apuração ICMS débito/crédito/saldo) e **E210** (apuração ST)
- Padrão: `detect_* + UPSERT` em `findings` (reauditoria não duplica)
- Escreve em `jobs.metadata.last_run = { ok, duration_ms, total_findings, error?, failed_stage? }`

### 5.3. Patches manuais aplicados (`n8n-patches/`)

| Patch | Motivo |
|-------|--------|
| `extract-xml-fields-v5.js` | Suporte a CT-e (modelo 57): 100% dos CT-e estavam sendo descartados em silêncio na v4 |
| Loop batch 20 → 50 | Reduz 50% das iterações em volumes de 200+ XMLs |
| Merge Docs+Eventos | Elimina race do `Loop in batches` que disparava `done` no meio (2 retornos por iteração) |

> Patches são aplicados **manualmente** no editor n8n (não versionados em código). Após aplicar, **Publish** o workflow.

### 5.4. Protocolo Edge → n8n

```json
POST /webhook/audit-fiscal-tools
{
  "function_name": "process_job",
  "args": { "job_id": "uuid", "requested_by": "user_uuid", "requested_at": "ISO" },
  "tool_call_id": "uuid"
}
```

### 5.5. Estados do job

| Status | Significado | Quem seta |
|--------|------------|----------|
| `pending` | Job criado, ainda sem arquivos / sem dispatch | Frontend (audit.new) |
| `processing` | n8n recebeu o dispatch e está ingerindo XMLs | n8n (transitório, opcional) |
| `parsed` | XMLs ingeridos, antes de rodar validators | n8n (transitório) |
| `analyzed` | `fn_process_job` concluiu, findings disponíveis | n8n (final OK) |
| `failed` | Erro em ingestão ou validators | n8n (`metadata.last_run.error`) |
| `archived` | Job arquivado manualmente (não impacta) | Manual |

---

## 6. Modelo de Dados

Schema `audit_fiscal` no Postgres do Supabase. Helper `db()` injeta o schema em todas as queries do frontend.

### 6.1. Tabelas principais

| Tabela | Conteúdo |
|--------|----------|
| `jobs` | Job de auditoria (cnpj, razão, UF, período, status, qtd_xmls, qtd_registros, qtd_findings, metadata JSONB) |
| `xml_docs` | NF-e/NFC-e/CT-e parseados (chave 44, modelo, numero, série, emit_*, dest_*, vnf, vicms, status, direction) |
| `xml_items` | Itens da NF-e/NFC-e (n_item, c_prod, x_prod, ncm, cfop, q_com, v_un_com, v_prod, icms_*) |
| `xml_eventos` | Eventos NF-e (tp_evento, cod_evento, dh_evento, protocolo, x_correcao, x_just) |
| `sped_c100` | Documento fiscal mercantil — header (chv_nfe, num_doc, ser, dt_doc, vl_doc, cod_sit, ind_oper, cod_part) |
| `sped_c170` | Itens dos C100 (cod_item, vl_item, cfop, cst_icms, vl_icms, vl_bc_icms, etc.) |
| `sped_c190` | Resumo por CFOP/CST/alíquota |
| `sped_d100` | Documento fiscal de transporte (CT-e — chv_cte) |
| `sped_e110` | Apuração ICMS (vl_tot_debitos, vl_tot_creditos, vl_saldo_credor, vl_saldo_devedor) |
| `sped_e210` | Apuração ICMS-ST |
| `sped_itens` | Cadastro do registro 0200 (cod_item, descr_item, cod_ncm, unid_inv, tipo_item) |
| `sped_participantes` | Cadastro do registro 0150 (cod_part, nome, cnpj/cpf, ie, uf) |
| `findings` | Resultado das validações (categoria, severidade, impacto_brl, valor_sped, valor_xml, diferenca, fundamento, ação_corretiva, status, metadata) |

### 6.2. Views analíticas

| View | Uso |
|------|-----|
| `v_job_resumo` | KPIs do job (qtd_xmls, qtd_registros, findings por severidade, impacto_total) |
| `v_apuracao_e110_calculada` | Recálculo E110 vs. declarado (débitos, créditos, saldo calc vs. dec, diff) |
| `v_sped_canc_xml_vigente` | Cancelados ainda escriturados (ou vice-versa) |
| `v_xml_sem_sped` | XMLs autorizados/cancelados sem C100 correspondente |
| `v_sped_sem_xml` | C100/D100 sem XML correspondente |
| `v_credito_simples_divergente` | Crédito ICMS para emitentes do Simples (CRT=1 ou 2) com diferenças |
| `v_top_fornecedores` | Top N fornecedores por valor de compra + total ICMS |
| `v_ranking_cfops` | Ocorrências, valor total e alíquota média por CFOP |
| `v_composicao_tributaria` | ICMS, IPI, PIS, COFINS, frete, seguro por direção (entrada/saída) |
| `v_evolucao_diaria` | Saídas/entradas/ICMS por dia para gráficos temporais |

### 6.3. Storage

Bucket único `audit-fiscal` (privado):

```
jobs/{job_id}/
  ├── sped/        ← SPED .txt (1 arquivo, máx 50 MB)
  ├── xmls/        ← XMLs avulsos (máx 1000 arquivos × 5 MB)
  └── eventos/     ← XMLs de eventos NF-e (opcional)
```

- Cleanup via edge function `cleanup-job-storage` (service_role + paginação 1000).
- Sem CDN externo; downloads passam por signed URLs do Supabase.
- Nomes sanitizados antes do upload (`NFD` + remoção de não-`[a-zA-Z0-9._-]`).

### 6.4. Migrações

5 migrações SQL versionadas em `supabase/migrations/`:
- `delete_job_cascade` (FK on delete cascade entre jobs e dependentes)
- Schema base + RLS policies
- Funções `reset_job`, `fn_process_job`
- Views analíticas (`v_*`)

---

## 7. API e Contratos

### 7.1. Edge Functions

| Function | Método | Body | Resposta | Descrição |
|----------|--------|------|----------|-----------|
| `n8n-proxy` | POST | `{ action, job_id }` | `202 { dispatched, mode, tool_call_id, n8n_status? }` | Dispatcher híbrido p/ workflow n8n |
| `cleanup-job-storage` | POST | `{ job_id }` ou `{ cleanup_orphans: true }` | `{ ok, removed, errors }` | Apaga arquivos de 1 job ou de todos os órfãos |

### 7.2. RPC

| RPC | Args | Descrição |
|-----|------|-----------|
| `reset_job` | `p_job_id uuid` | Limpa findings + dados parseados, volta status para `pending` |

### 7.3. Tipos compartilhados (`src/types/audit-report.ts`)

```typescript
type Severidade = "CRITICA" | "ALTA" | "MEDIA" | "BAIXA" | "INFO"
type FindingStatus = "aberto" | "em_revisao" | "aceito" | "contestado" | "corrigido" | "dispensado"

interface Finding {
  id, chave, bloco, registro, campo,
  categoria, descricao, severidade,
  impacto_brl, valor_sped, valor_xml, diferenca,
  fundamento, acao_corretiva, status,
  metadata: { audit_note?, audited_at?, audited_by?, [key: string]: unknown }
}

interface AuditReport {
  job_id, gerado_em,
  escopo: { cnpj, razao_social, uf, periodo_ini, periodo_fim, qtd_xmls, qtd_registros, ... },
  resumo_executivo: { criticas, altas, medias, baixas, total_findings, impacto_total },
  findings_por_severidade, findings_por_categoria,
  top_findings: Finding[],
  documentos_ausentes: { xml_sem_sped, sped_sem_xml, cancelados_escriturados },
  recalculos: { e110: {...}, e210: {...} }
}
```

---

## 8. Variáveis de Ambiente

### 8.1. Frontend (`.env` na raiz)

| Variável | Obrigatória | Default | Descrição |
|----------|:-----------:|---------|-----------|
| `VITE_SUPABASE_URL` | sim | `https://vdjdcoybbqvodrlnjofz.supabase.co` (hardcoded) | URL do projeto Supabase |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | sim | `sb_publishable_…` (hardcoded em `lib/supabase.ts`) | Chave pública (anon) |
| `VITE_SUPABASE_ANON_KEY` | alternativa | — | Sinônimo legado |
| `VITE_SUPABASE_PROJECT_ID` | não | `vdjdcoybbqvodrlnjofz` | Apenas para logs |
| `VITE_N8N_WEBHOOK_URL` | sim | `https://webhook.vps.central-rnc.com.br/webhook/audit-fiscal-tools` (hardcoded) | Webhook do workflow n8n |
| `SUPABASE_URL` | server | — | Mesma URL para runtime (SSR/Wrangler) |
| `SUPABASE_PUBLISHABLE_KEY` | server | — | Mesma key para runtime |

> ⚠️ Vars `VITE_*` vão para o **bundle público** — nunca usar `service_role` aqui.

### 8.2. Edge Function `n8n-proxy` (Supabase Secrets)

| Variável | Obrigatória | Default | Descrição |
|----------|:-----------:|---------|-----------|
| `N8N_WEBHOOK_URL` | sim | — | URL do webhook do workflow no n8n |
| `ALLOWED_ORIGIN` | não | `*` | CORS origin permitido |
| `DISPATCH_PEEK_MS` | não | `2500` | Janela síncrona p/ capturar erros imediatos |
| `DISPATCH_HARD_TIMEOUT_MS` | não | `60000` | Hard-cap do fetch em background |

### 8.3. `supabase/config.toml`

- `project_id = vdjdcoybbqvodrlnjofz`
- `[functions.n8n-proxy] verify_jwt = false` (validação manual no código — risco já listado)

---

## 9. Requisitos Não-Funcionais

### 9.1. Performance

| Métrica | Alvo | Estado atual |
|---------|------|--------------|
| Time-to-first-byte (TTFB) SSR | < 300ms (CF Worker) | ✅ ~150ms |
| Tempo de criação de job | < 1s (sem upload) | ✅ |
| Upload SPED 30 MB | < 10s (rede 50 Mbps) | ✅ |
| Upload 1000 XMLs (paralelo 50) | < 90s | ✅ |
| Ingestão 200 XMLs (n8n) | < 60s | ✅ (~45s) |
| Ingestão 1000 XMLs | < 5 min | ✅ (~3min com batch 50) |
| Ingestão 5000+ XMLs | < 15 min | ⚠️ não testado |
| `fn_process_job` (job médio) | < 30s | ✅ |
| Render do `AuditTabsView` | < 500ms (após data ready) | ✅ |

### 9.2. Escalabilidade

- **Concorrência:** múltiplos jobs simultâneos suportados (n8n com 1 execução por workflow, mas múltiplos workflows OK).
- **Tamanho de SPED:** atual 50 MB; pode crescer para 200 MB com ajuste no parser frontend (já lê só 64 KB para extrair `0000`).
- **Volume de findings:** atual 2000 hard-cap no front; views Postgres aguentam milhões.
- **Limite de XMLs por job:** 1000 hard-coded no Dropzone (`maxFiles`); pode ser aumentado, mas paginação Storage no n8n precisa ser testada.

### 9.3. Segurança

| Item | Estado | Mitigação roadmap |
|------|--------|---------------------|
| Auth JWT via Supabase | ✅ ativa | — |
| RLS em todas as tabelas `audit_fiscal.*` | ✅ por `auth.uid()` | — |
| `verify_jwt = false` na edge `n8n-proxy` | ⚠️ validação manual sem assinatura | Migrar para `verify_jwt = true` |
| Chave anon hardcoded como fallback em `supabase.ts` | ⚠️ vaza em forks | Throw se vars não setadas + `.env.example` |
| Service_role só em edge functions | ✅ — | — |
| Bucket `audit-fiscal` privado | ✅ — | — |
| Signed URLs com TTL curto | ✅ 60s | — |
| CORS controlado | ✅ `ALLOWED_ORIGIN` | Whitelist explícita em prod |
| Sanitização de nome de arquivo | ✅ NFD + regex | — |
| Limite de tamanho por arquivo | ✅ 50 MB SPED / 5 MB XML | — |

### 9.4. Observabilidade

- **Logs estruturados (JSON)** na edge `n8n-proxy`: `n8n_dispatched_*`, `n8n_error`, `n8n_exception`, `n8n_late_*`, `n8n_completed_async`
- **Captura SSR error** (`lib/error-capture.ts`) + página 500 brandada (`lib/error-page.ts`)
- **Toasts** (sonner) para feedback do usuário
- **Stage labels ao vivo** durante polling (UX de progresso transparente)
- ❌ Sem APM (Sentry/Datadog) — roadmap
- ❌ Sem dashboard de saúde do pipeline — roadmap

### 9.5. Compatibilidade

- **Browsers:** evergreen (Chrome, Firefox, Edge, Safari desktop + mobile recentes)
- **Suporte a `webkitdirectory`** (upload de pasta) presente em todos os browsers atuais
- **Node:** ≥ 20 (testado 22)
- **NPM:** ≥ 10
- **OS dev:** Windows (launcher `start.bat`), macOS, Linux

---

## 10. Fluxo Completo de Negócio

```
┌──────────────────────────────────────────────────────────────┐
│ /login                                                       │
│  email + senha → Supabase Auth                               │
└──────────────────────────────────────────────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────────────────────┐
│ /dashboard                                                   │
│  Lista todos os jobs do usuário (audit_fiscal.jobs)          │
│  Ações: abrir | deletar (cleanupJobStorage) | limpar órfãos  │
└──────────────────────────────────────────────────────────────┘
                       │  + Nova auditoria
                       ▼
┌──────────────────────────────────────────────────────────────┐
│ /_authenticated/audit/new                                    │
│  1. (opcional) Selecionar SPED .txt → readSped0000FromFile   │
│     → autopreenche CNPJ, razão, UF, período (DD/MM/YYYY)     │
│  2. Form: CNPJ (14 dig + máscara) + razão + UF + período     │
│  3. INSERT jobs → upload SPED → redirect → /audit/{id}       │
└──────────────────────────────────────────────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────────────────────┐
│ /_authenticated/audit/$id  (view "Arquivos e Reauditoria")   │
│  3 Dropzones: SPED (.txt 50MB) | XMLs (.xml 5MB ×1000)       │
│                              | Eventos (.xml opcional)       │
│  • Upload em batches de 50 paralelos                         │
│  • Drop SPED: auto-extrai 0000 + UPDATE jobs (sobrescreve)   │
│  • Drop pasta XMLs: varre subpastas (webkitdirectory)        │
│                                                              │
│  Botão "Iniciar auditoria" / "Reauditar"                     │
│    → dispatchAudit(action, jobId) [edge n8n-proxy]           │
│    → pollJobUntilDone(3s × 300 polls = 15min)                │
│    → Stage labels ao vivo                                    │
│    → Realtime subscribe em xml_docs (live counts)            │
└──────────────────────────────────────────────────────────────┘
                       │  status = analyzed
                       ▼
┌──────────────────────────────────────────────────────────────┐
│ /audit/$id  (view "Resultados da Auditoria")                 │
│  Tabs: VisaoGeral | Insights | ApuracaoIcms | Cancelamentos  │
│      | Omissoes | Cadastros | Operacoes | Creditos           │
│      | Eventos | Analiticas | Relatorio                      │
│                                                              │
│  Cada finding: badge severidade + click → FindingDetailModal │
│    → contexto (NF/item/participante) via fetchFindingContext │
│                                                              │
│  Export: XLSX (exceljs) + PDF (jsPDF + autotable)            │
└──────────────────────────────────────────────────────────────┘
```

---

## 11. Pontos Fortes Atuais

- **Separação clara de responsabilidades:** frontend só monta upload + dispara + lê; toda a heurística fiscal vive no Postgres (`fn_process_job` + views) e no n8n (orquestração).
- **Despacho híbrido sync/async resiliente:** edge `n8n-proxy v11` captura erros imediatos (404 / network) sem nunca estourar 504, e registra falhas tardias via `waitUntil`.
- **Realtime + polling combinados:** contadores ao vivo via Supabase Realtime (`xml_docs`) + polling de status como fallback garante UX responsiva mesmo em jobs longos (1–15 min).
- **Stage labels transparentes:** usuário sempre sabe em que etapa o pipeline está (`Aguardando ingestão`, `Ingerindo no banco · X / Y XMLs`, `Validando regras fiscais`, `Rodando validators`).
- **Pipeline tolerante:** parser do registro 0000 do SPED para autopreenchimento (na criação **e** na re-upload); suporte a SPED até 50 MB; XMLs entregues via drag-and-drop de pasta (webkitdirectory).
- **Suporte CT-e (v5 patch):** parser cobre `nfeProc`, `NFe`, `cteProc`, `CTe` e `procEventoNFe` — 4 formatos sem `continue` silencioso.
- **Codebase enxuto:** trashless removeu 59 itens (29 shadcn órfãos, 4 supabase órfãos, 21 deps npm, lock duplicado) — `tsc` passa após cada fase.
- **Idempotência via `detect_* + UPSERT`:** reauditoria não cria findings duplicados.
- **Type safety end-to-end:** TS strict + tipos gerados do Supabase (`integrations/supabase/types.ts`) + Zod nos forms.
- **Upload paralelo eficiente:** batches de 50 com `Promise.all` cobrem 1000 XMLs em < 90s.

---

## 12. Riscos e Limitações Conhecidas

| Risco | Severidade | Mitigação proposta |
|-------|:----------:|---------------------|
| Edge `n8n-proxy` sem `verify_jwt` | Alta | Ativar `verify_jwt = true` no `config.toml` |
| URL Supabase + anon key hardcoded como fallback | Média | Criar `.env.example` + throw se vars não setadas |
| Sem CI/CD | Média | GitHub Actions: `npm ci && npm run lint && tsc --noEmit` |
| Sem testes automatizados | Média | Vitest no `sped-parser` (mais sensível a regex) + Playwright no fluxo principal |
| Workflow n8n vive em VPS própria, patches manuais | Média | Sincronizar JSON via n8n-mcp para `n8n-patches/` |
| Bloco E110 só recalcula ICMS próprio (sem ST avançado, DIFAL, antecipações) | Média | Expandir validators no roadmap |
| Polling de 15 min hardcoded | Baixa | Parametrizar via env, aumentar para 30 min para jobs grandes |
| 2000 findings hard-cap no front | Baixa | Implementar paginação real (TanStack Query infinite) |
| 1000 XMLs hard-cap no Dropzone | Baixa | Validar Storage paginação no n8n e aumentar limite |
| Sem APM externo | Baixa | Integrar Sentry para SSR + edge |
| Drop de SPED no detail sobrescreve dados do job sem confirmação | Baixa | Adicionar modal "Substituir CNPJ/período do job?" |

---

## 13. Roadmap (Próximas Versões)

### 13.1. v1.1 — Hardening (próxima sprint)

- [ ] `.env.example` na raiz + throw em `supabase.ts` se vars não setadas
- [ ] Ativar `verify_jwt = true` na edge `n8n-proxy`
- [ ] GitHub Actions com `lint + tsc + build`
- [ ] Vitest no `sped-parser`, `format`, `grupos`

### 13.2. v1.2 — Cobertura Fiscal

- [ ] Recálculo de DIFAL (Convênio 142/2018)
- [ ] Recálculo de ICMS-ST antecipação
- [ ] Validador de inutilização de numeração NF-e
- [ ] Validador de complemento de ICMS
- [ ] Suporte a NF-e modelo 65 (NFC-e) com leitura de eventos específicos

### 13.3. v1.3 — Produto

- [ ] Multi-tenant: organizações + roles (admin, auditor, viewer)
- [ ] Comentários colaborativos por finding (chat embedded)
- [ ] Histórico de auditorias do mesmo CNPJ (timeline)
- [ ] Comparativo entre competências (M-1 vs. M)
- [ ] Notificações por email/Slack ao concluir auditoria
- [ ] Dashboard agregado: todos os clientes da Central, alertas por severidade

### 13.4. v2.0 — Escala

- [ ] Substituir n8n por worker dedicado (Bull/Cloudflare Queues)
- [ ] Paginação real + virtual scroll em listagens grandes
- [ ] Storage S3-compatible (Cloudflare R2) com lifecycle (auto-delete após 90d)
- [ ] APM: Sentry + log shipping para Datadog
- [ ] Webhook outbound: notifica sistemas downstream quando job conclui

---

## 14. Maturidade do Projeto

| Dimensão | Nível | Observação |
|----------|:-----:|------------|
| Cobertura de testes | 1 | Nenhum teste automatizado (somente `tsc` + lint) |
| Documentação | 4 | README + CLAUDE.md + TRASHLESS_REPORT + n8n-patches/README + este PRD |
| Qualidade do código | 4 | ESLint + Prettier + strict TS + tipos gerados + codebase pós-trashless |
| Segurança | 2 | JWT manual sem verificação de assinatura, chaves hardcoded como fallback |
| Observabilidade | 3 | Logs estruturados na edge + stage labels; falta dashboard/alerta |
| Escalabilidade | 3 | Loop n8n cobre 200–1000 XMLs; > 5000 ainda não testado |

> Escala: 1 = Inexistente · 3 = Adequado · 5 = Excelente

---

## 15. Critérios de Aceitação (Sprint Atual)

Para que a release v1.0 seja considerada **production-ready** para o piloto interno na Central Contábil:

- [x] Login funcional com sessão persistente
- [x] Criação de job com auto-extração do SPED 0000
- [x] Upload de SPED + XMLs (incluindo pasta via webkitdirectory) + Eventos
- [x] Dispatch da auditoria com feedback ao vivo (stage labels)
- [x] 11 abas de relatório renderizam sem erro com job real
- [x] Export XLSX + PDF funcionais
- [x] Deletar job apaga Storage + Postgres em cascade
- [x] Cleanup de órfãos disponível
- [x] Type-check (`tsc --noEmit`) verde
- [x] Lint (`npm run lint`) verde
- [ ] Pelo menos 3 jobs reais auditados e validados manualmente por contador sênior
- [ ] Patches manuais do n8n documentados e aplicados em produção
- [ ] Backup automatizado das migrações Supabase

---

## 16. Apêndices

### 16.1. Estrutura de Diretórios

```
Audit Flow/
├── PRD.md                            # Este documento
├── README.md                         # Quickstart + visão geral
├── TRASHLESS_REPORT.md               # Auditoria de cleanup (2026-05-21)
├── src/
│   ├── routes/                       # File-based routing (TanStack Router)
│   │   ├── __root.tsx                #   Shell SSR, AuthProvider, QueryClient, Toaster
│   │   ├── index.tsx                 #   Redireciona / → /dashboard | /login
│   │   ├── login.tsx                 #   Login / Signup / Forgot (Supabase Auth)
│   │   ├── _authenticated.tsx        #   Guard (redirect se não houver sessão)
│   │   └── _authenticated/
│   │       ├── dashboard.tsx
│   │       ├── audit.new.tsx
│   │       └── audit.$id.tsx
│   ├── components/
│   │   ├── Dropzone.tsx              # Upload c/ webkitdirectory + batch 50 + paginação 1000
│   │   ├── audit/
│   │   │   ├── AuditTabsView.tsx     # Contêiner com 11 grupos + Realtime
│   │   │   ├── ExportButtons.tsx     # XLSX (exceljs) + PDF (jsPDF)
│   │   │   ├── FindingDetailModal.tsx
│   │   │   ├── FindingStatusBadge.tsx
│   │   │   ├── FindingsSection.tsx
│   │   │   ├── DocsAusentesSection.tsx
│   │   │   ├── RecalculosSection.tsx
│   │   │   ├── ResultadoTab.tsx
│   │   │   ├── SeverityCards.tsx
│   │   │   ├── EscopoHeader.tsx
│   │   │   ├── NotaReference.tsx
│   │   │   └── tabs/                 # 11 tabs
│   │   └── ui/                       # shadcn/ui (17 componentes pós-trashless)
│   ├── lib/
│   │   ├── supabase.ts               # Cliente + helper db() = schema audit_fiscal
│   │   ├── n8n.ts                    # dispatchAudit() + pollJobUntilDone()
│   │   ├── queries.ts                # Todas as queries (jobs, findings, views v_*)
│   │   ├── grupos.ts                 # GRUPOS[] (11 abas) + roteamento por categoria
│   │   ├── sped-parser.ts            # Parser do registro 0000 do SPED
│   │   ├── format.ts                 # CNPJ, datas, status, friendlyError, UF_LIST
│   │   ├── xlsx-builder.ts           # Export XLSX formatado (exceljs)
│   │   ├── export-report.ts          # Export PDF + XLSX simples (xlsx)
│   │   ├── utils.ts                  # cn() helper
│   │   ├── error-capture.ts          # Captura SSR error não tratado
│   │   └── error-page.ts             # HTML 500 brandado
│   ├── auth/AuthProvider.tsx         # Contexto Supabase Auth
│   ├── integrations/supabase/
│   │   └── types.ts                  # Tipos gerados (Database, Tables)
│   ├── types/audit-report.ts         # Finding, AuditReport, Severidade, FindingStatus
│   ├── server.ts                     # Entry SSR (Cloudflare Worker)
│   ├── start.ts                      # createStart + errorMiddleware
│   ├── router.tsx                    # Router instance + context QueryClient
│   ├── routeTree.gen.ts              # AUTO-GERADO (NÃO EDITAR)
│   └── styles.css                    # Tailwind 4 entry
├── supabase/
│   ├── config.toml                   # project_id + verify_jwt=false p/ n8n-proxy
│   ├── functions/n8n-proxy/
│   │   └── index.ts                  # Dispatcher híbrido v11
│   └── migrations/                   # 5 migrações SQL
├── n8n-patches/
│   ├── README.md
│   ├── extract-xml-fields-v5.js
│   └── Audit Fiscal.patched.json
├── start.bat                         # Launcher Windows
├── vite.config.ts
├── wrangler.jsonc
├── tsconfig.json
├── eslint.config.js
├── components.json                   # shadcn (new-york + slate)
└── package.json                      # 31 deps runtime + 17 devDeps
```

### 16.2. Scripts NPM

| Script | Comando | Descrição |
|--------|---------|-----------|
| `dev` | `vite dev` | Dev server com HMR na porta 8080 |
| `build` | `vite build` | Build de produção (Cloudflare Worker) |
| `build:dev` | `vite build --mode development` | Build sem minificação |
| `preview` | `vite preview` | Serve o `.output/` localmente |
| `lint` | `eslint .` | Lint completo |
| `format` | `prettier --write .` | Formata todo o repositório |

### 16.3. Comandos de Deploy

```bash
# Frontend (Cloudflare Workers)
npm run build && npx wrangler deploy

# Edge Function n8n-proxy
supabase functions deploy n8n-proxy --project-ref vdjdcoybbqvodrlnjofz

# Migrações Supabase
supabase db push --project-ref vdjdcoybbqvodrlnjofz

# Workflow n8n: importar JSON, aplicar patches, Publish
```

### 16.4. Glossário

| Termo | Significado |
|-------|-------------|
| **EFD ICMS/IPI** | Escrituração Fiscal Digital — ICMS e IPI (SPED) |
| **SPED** | Sistema Público de Escrituração Digital |
| **NF-e** | Nota Fiscal eletrônica (modelo 55) |
| **NFC-e** | Nota Fiscal de Consumidor eletrônica (modelo 65) |
| **CT-e** | Conhecimento de Transporte eletrônico (modelo 57) |
| **CFOP** | Código Fiscal de Operações e Prestações |
| **CST** | Código de Situação Tributária |
| **CRT** | Código de Regime Tributário (1=Simples, 2=Simples Excesso, 3=Lucro) |
| **NCM** | Nomenclatura Comum do Mercosul |
| **ICMS-ST** | ICMS Substituição Tributária |
| **DIFAL** | Diferencial de Alíquota |
| **CCe** | Carta de Correção eletrônica |
| **Finding** | Divergência encontrada pela auditoria |
| **Validator** | Função PL/pgSQL `fn_validate_*` que detecta um tipo de divergência |
| **Detector** | Função PL/pgSQL `detect_*` idempotente (UPSERT em findings) |
| **Bloco E110** | Registro SPED com apuração mensal do ICMS próprio |
| **Bloco E210** | Registro SPED com apuração mensal do ICMS-ST |
| **Registro 0000** | Cabeçalho do SPED — contém CNPJ, razão social, UF, período |
| **Registro 0150** | Cadastro de participantes (clientes/fornecedores) no SPED |
| **Registro 0200** | Cadastro de itens (produtos/serviços) no SPED |
| **Registro 9900** | Totalizador de registros no SPED (controle) |

---

**Fim do PRD v1.1**
