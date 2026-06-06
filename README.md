<div align="center">

# 🧾 Audit Fiscal — Plataforma de Auditoria SPED × XML

**Cruza arquivos SPED EFD ICMS/IPI contra XMLs de NF-e/NFC-e/CT-e e emite findings de divergência por categoria, severidade e impacto financeiro.**

![TanStack Start](https://img.shields.io/badge/TanStack_Start-1.167-9333EA) ![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react) ![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript) ![Vite 7](https://img.shields.io/badge/Vite-7-646CFF?logo=vite) ![Tailwind 4](https://img.shields.io/badge/Tailwind-4.2-06B6D4?logo=tailwindcss) ![Supabase](https://img.shields.io/badge/Supabase-Postgres+Edge-3FCF8E?logo=supabase) ![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare) ![n8n](https://img.shields.io/badge/n8n-pipeline-EA4B71) ![Status](https://img.shields.io/badge/status-em%20desenvolvimento-yellow)

</div>

---

## 📋 Índice

- [Sobre](#-sobre)
- [Stack Tecnológica](#-stack-tecnológica)
- [Arquitetura](#-arquitetura)
- [Estrutura do Projeto](#-estrutura-do-projeto)
- [Pré-requisitos](#%EF%B8%8F-pré-requisitos)
- [Instalação](#-instalação)
- [Configuração](#-configuração)
- [Como Rodar](#%EF%B8%8F-como-rodar)
- [Scripts Disponíveis](#-scripts-disponíveis)
- [Fluxo de Negócio](#-fluxo-de-negócio)
- [Autenticação e Aprovação de Usuários](#-autenticação-e-aprovação-de-usuários)
- [Pipeline de Auditoria (n8n)](#-pipeline-de-auditoria-n8n)
- [Modelo de Dados](#-modelo-de-dados)
- [API e Edge Functions](#-api-e-edge-functions)
- [Testes](#-testes)
- [Deploy](#-deploy)
- [Fluxo de PR](#-fluxo-de-pr)
- [Resumo Técnico](#-resumo-técnico)
- [Licença](#-licença)

---

## 🧐 Sobre

**Audit Fiscal** é uma plataforma web para auditoria fiscal automatizada. O contador (ou time de fiscal) faz upload de um **SPED EFD ICMS/IPI** (`.txt`) e dos **XMLs autorizados de NF-e/NFC-e/CT-e** do mesmo período (`.xml` ou `.zip`), e em alguns minutos recebe um relatório completo com:

- Divergências entre o que foi **declarado no SPED** vs. o que **realmente saiu/entrou em XML**
- Documentos cancelados que continuam escriturados como vigentes
- Notas presentes só de um lado (XML sem SPED ou SPED sem XML)
- Recálculo do **bloco E110** (apuração de ICMS) batendo com o declarado
- Análises por CFOP, NCM, top fornecedores, evolução diária, composição tributária
- Findings classificados por **severidade** (CRÍTICA / ALTA / MÉDIA / BAIXA / INFO) e **impacto em R$**

Trata-se do projeto de TCC (Faixa Marrom RDD10+) construído sobre a infraestrutura existente da **Central Contábil**. A análise pesada (parsing de centenas a milhares de XMLs, validações cruzadas, recálculos de apuração) **não roda no navegador nem na edge** — é despachada para um workflow do **n8n** que orquestra ingestão, processamento em batches e chamadas a 18+ validators SQL no Postgres do Supabase.

Linguagem da aplicação: **português brasileiro** (UI, mensagens, nomes de domínio).

---

## 🛠 Stack Tecnológica

| Camada | Tecnologia |
|--------|-----------|
| Frontend | React 19 + TanStack Start (SSR) + TanStack Router 1.168 + TanStack Query 5 |
| Build / Dev | Vite 7 + `@lovable.dev/vite-tanstack-config` |
| UI Kit | shadcn/ui (17 componentes) + Radix UI + Tailwind CSS 4 + lucide-react |
| Formulários | react-hook-form + Zod |
| Auth & DB | Supabase Auth (JWT) + perfis com aprovação de admin (`public.profiles` + RLS) + Postgres (schema `audit_fiscal`) + Supabase Storage (bucket `audit-fiscal`) |
| Edge Functions | `n8n-proxy`, `gestao-usuarios` (aprovação + e-mails SMTP), `cleanup-job-storage` (Supabase Edge Runtime / Deno) |
| Pipeline | n8n self-hosted (`webhook.vps.central-rnc.com.br`) |
| Runtime SSR | Cloudflare Workers (via Wrangler) |
| Export | exceljs + xlsx + jsPDF + jspdf-autotable |
| Gráficos | recharts |
| Datas | date-fns + react-day-picker |
| Toasts | sonner |
| Lint / Format | ESLint 9 (typescript-eslint 8) + Prettier 3 |

---

## 🏗 Arquitetura

```
┌──────────────────────────────────────────────────────────────────────┐
│ Navegador (React 19 SSR via TanStack Start em Cloudflare Worker)     │
│  • Login / Dashboard / Nova Auditoria / AuditDetail                  │
│  • Upload de SPED .txt + XMLs (.xml/.zip) direto no Supabase Storage │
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

**Fluxo curto:**

1. Usuário cria um **job** no dashboard (CNPJ, razão social, UF, período — extraído do registro `0000` do próprio SPED se informado).
2. Frontend faz upload direto pro Supabase Storage em `jobs/{id}/sped/`, `jobs/{id}/xmls/`, `jobs/{id}/eventos/`.
3. Botão **"Iniciar auditoria"** → `POST /functions/v1/n8n-proxy { action: "process_job", job_id }`.
4. Edge `n8n-proxy v11` faz dispatch **híbrido**: corre o `fetch` contra um `peek` de 2.5s — se o n8n responder rápido devolve `mode:"sync"`, senão devolve `mode:"async"` e mantém o fetch vivo via `EdgeRuntime.waitUntil`.
5. n8n ingere XMLs (até batches de 50), grava em `xml_docs`/`xml_eventos`, dispara `fn_process_job`, atualiza `jobs.status = "analyzed"`.
6. Frontend faz `pollJobUntilDone()` (3s, timeout 15min) **e** assina Realtime em `xml_docs`/`jobs` para atualizar contadores ao vivo.
7. Quando `status = analyzed`, abre o `AuditTabsView` com **11 abas de análise** (Visão Geral, Insights, Apuração ICMS, Cancelamentos, Omissões, Cadastros, Operações, Créditos, Eventos, Analíticas, Relatório).
8. Exportação final: XLSX formatado (exceljs) + relatório PDF (jsPDF + autotable).

---

## 📁 Estrutura do Projeto

```
Audit Flow/
├── src/
│   ├── routes/                       # File-based routing (TanStack Router)
│   │   ├── __root.tsx                #   Shell SSR, AuthProvider, QueryClient, Toaster
│   │   ├── index.tsx                 #   Redireciona / → /dashboard | /login
│   │   ├── login.tsx                 #   Login / Signup / Forgot (Supabase Auth + aprovação)
│   │   ├── aguardando-aprovacao.tsx  #   Bloqueio de cadastros pendentes/rejeitados
│   │   ├── reset-password.tsx        #   Define nova senha (link de recuperação)
│   │   ├── _authenticated.tsx        #   Guard (exige sessão + perfil aprovado)
│   │   └── _authenticated/
│   │       ├── dashboard.tsx         #     Listagem de jobs + delete + limpar cache
│   │       ├── admin.usuarios.tsx    #     Painel admin (aprovar/rejeitar/papéis)
│   │       ├── audit.new.tsx         #     Wizard de criação + upload SPED/XMLs
│   │       └── audit.$id.tsx         #     Detail page + dispatch + tabs
│   ├── components/
│   │   ├── Dropzone.tsx              # Upload drag-and-drop
│   │   ├── audit/
│   │   │   ├── AuditTabsView.tsx     # Contêiner com 11 grupos + Realtime
│   │   │   ├── EscopoHeader.tsx
│   │   │   ├── ExportButtons.tsx     # XLSX (exceljs) + PDF (jsPDF)
│   │   │   ├── FindingDetailModal.tsx
│   │   │   ├── FindingStatusBadge.tsx
│   │   │   ├── FindingsSection.tsx
│   │   │   ├── DocsAusentesSection.tsx
│   │   │   ├── RecalculosSection.tsx
│   │   │   ├── ResultadoTab.tsx
│   │   │   ├── SeverityCards.tsx
│   │   │   ├── NotaReference.tsx
│   │   │   └── tabs/                 # 11 tabs (VisãoGeral, Insights, ApuracaoIcms,
│   │   │                             # Cancelamentos, Omissoes, Cadastros, Operacoes,
│   │   │                             # Creditos, Eventos, Analiticas, Relatorio)
│   │   └── ui/                       # shadcn/ui (17 — pós-trashless)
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
│   ├── auth/AuthProvider.tsx         # Contexto Supabase Auth + perfil (role/status)
│   ├── integrations/supabase/        # Scaffold do Lovable (auto-gerado; o app usa lib/supabase.ts)
│   │   ├── client.ts                 #   Cliente browser (órfão — não importado)
│   │   ├── client.server.ts          #   Cliente SSR com SUPABASE_SERVICE_ROLE_KEY (órfão)
│   │   ├── auth-attacher.ts          #   Middleware client p/ serverFn (órfão)
│   │   ├── auth-middleware.ts        #   Middleware server p/ serverFn (órfão)
│   │   └── types.ts                  #   Tipos gerados (Database, Tables) do Supabase (órfão)
│   ├── types/audit-report.ts         # Finding, AuditReport, Severidade, FindingStatus
│   ├── server.ts                     # Entry SSR (Cloudflare Worker) + branded error page
│   ├── start.ts                      # createStart + errorMiddleware
│   ├── router.tsx                    # Router instance + context QueryClient
│   ├── routeTree.gen.ts              # AUTO-GERADO pelo router-plugin (NÃO EDITAR)
│   └── styles.css                    # Tailwind 4 entry
├── supabase/
│   ├── config.toml                   # project_id + schemas expostos da API + SMTP do Auth
│   ├── functions/
│   │   ├── n8n-proxy/                 # Dispatcher híbrido v11 (peek 2.5s + waitUntil)
│   │   │   ├── index.ts               #   Handler (Deno) — importa lib.ts
│   │   │   ├── lib.ts                 #   Lógica pura (validar/payload/headers) — testável
│   │   │   └── lib.test.ts            #   Vitest (12 testes)
│   │   └── gestao-usuarios/           # Aprovação de cadastros + e-mails SMTP (porta 465)
│   │       ├── index.ts               #   Handler (Deno) — anti-replay no novo_cadastro
│   │       ├── lib.ts                 #   deveNotificarNovoCadastro + isUuid — testável
│   │       └── lib.test.ts            #   Vitest (6 testes)
│   │                                  # (cleanup-job-storage só existe deployada no painel)
│   └── migrations/                   # 7 migrações SQL (profiles, notificado_em etc.)
├── scripts/
│   ├── n8n-add-auth-guard.ps1        # Insere Auth Guard no webhook V2 via REST (cirúrgico)
│   └── n8n-restore.ps1               # Rollback do workflow a partir de backup
├── n8n-patches/
│   ├── README.md                     # Patches manuais p/ aplicar no editor n8n
│   ├── extract-xml-fields-v5.js      # v5: adiciona suporte a CT-e (modelo 57)
│   ├── AUDIT FISCAL V2.sanitized.json # Backup do workflow ATIVO (segredo redigido)
│   ├── Audit Fiscal.patched.json     # Backup do workflow antigo (inativo)
│   └── backups/                      # Backups crus com segredo (gitignored)
├── start.bat                         # Launcher Windows (mata porta 8080 + npm run dev)
├── vite.config.ts                    # Wrapper @lovable.dev/vite-tanstack-config
├── wrangler.jsonc                    # Config Cloudflare Workers (main: src/server.ts)
├── tsconfig.json                     # strict + paths @/* → ./src/*
├── eslint.config.js                  # Flat config (ts + react-hooks + prettier)
├── components.json                   # shadcn (new-york + slate + lucide)
├── package.json                      # 31 deps runtime + 17 devDeps
├── PRD.md                            # Product Requirements Document do projeto
└── TRASHLESS_REPORT.md               # Auditoria de cleanup (2026-05-21)
```

---

## ⚙️ Pré-requisitos

- **Node.js >= 20** (testado com 22)
- **npm >= 10** (o `package-lock.json` é o oficial — `bun.lock` está bloqueado no `.gitignore`)
- Acesso ao **projeto Supabase** `vdjdcoybbqvodrlnjofz` (ou um fork com schema `audit_fiscal` provisionado)
- Workflow **Audit Fiscal** importado e publicado no n8n self-hosted da Central Contábil (URL em `VITE_N8N_WEBHOOK_URL`)
- **Wrangler CLI** apenas se for fazer deploy em Cloudflare Workers

---

## 🚀 Instalação

```bash
# Windows (PowerShell) — o launcher cuida da porta e do install:
start.bat

# Manual (qualquer SO):
npm install
npm run dev
```

A primeira execução baixa ~600 MB em `node_modules/`. O Lovable scaffolda algumas peças (`.tanstack/`, `.output/`) que estão no `.gitignore`.

---

## 🔧 Configuração

### Variáveis de Ambiente

Não existe `.env.example` no repo — copiar o template abaixo para `.env` na raiz do projeto:

| Variável | Obrigatória | Default (hardcoded fallback) | Descrição |
|----------|:-----------:|------------------------------|-----------|
| `VITE_SUPABASE_URL` | sim | `https://vdjdcoybbqvodrlnjofz.supabase.co` | URL do projeto Supabase |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | sim | `sb_publishable_…` (hardcoded em `lib/supabase.ts`) | Chave pública (anon) do Supabase |
| `VITE_SUPABASE_ANON_KEY` | alternativa | — | Sinônimo legado de `PUBLISHABLE_KEY` |
| `VITE_SUPABASE_PROJECT_ID` | não | `vdjdcoybbqvodrlnjofz` | Usado apenas em logs / integrações |
| `VITE_N8N_WEBHOOK_URL` | sim | `https://webhook.vps.central-rnc.com.br/webhook/audit-fiscal-tools` | Webhook do workflow n8n |
| `SUPABASE_URL` | server | — | Mesmo valor, mas para o runtime (Wrangler / SSR) |
| `SUPABASE_PUBLISHABLE_KEY` | server | — | Mesmo valor para o runtime |
| `SUPABASE_SERVICE_ROLE_KEY` | não* | — | **Segredo máximo** (bypassa RLS). Só requerida se `integrations/supabase/client.server.ts` for usado. Em deploy: `wrangler secret put` — **nunca** em `vars` do `wrangler.jsonc`, nunca com prefixo `VITE_` |
| `SUPABASE_ACCESS_TOKEN` | tooling | — | Token pessoal (Account → Access Tokens) p/ CLI: `link`, `config push`, `functions deploy`, Management API |
| `N8N_API_KEY` | tooling | — | API key REST do n8n (Settings → n8n API) — usada por `scripts/n8n-*.ps1` p/ editar o workflow via REST |
| `N8N_WEBHOOK_SECRET` | tooling | — | Mesmo segredo do header do webhook — fonte do secret da edge e do nó Auth Guard do n8n |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `EMAIL_FROM` | tooling | — | Credenciais SMTP — fonte para os secrets das edge functions e do `[auth.email.smtp]` no `config push` |

> ⚠️ Vars `VITE_*` vão para o **bundle público** — nunca colocar service_role aqui.

### Variáveis da Edge Function `n8n-proxy`

Configuradas no painel do Supabase (`Edge Functions → n8n-proxy → Secrets`):

| Variável | Obrigatória | Default | Descrição |
|----------|:-----------:|---------|-----------|
| `N8N_WEBHOOK_URL` | sim | — | URL do webhook do workflow no n8n |
| `N8N_WEBHOOK_SECRET` | recomendada | — | Enviado como header `x-webhook-secret`; o nó **Auth Guard** do workflow rejeita (401) quem não o apresentar |
| `ALLOWED_ORIGIN` | não | `*` | CORS origin permitido |
| `DISPATCH_PEEK_MS` | não | `2500` | Janela síncrona p/ capturar erros imediatos do n8n |
| `DISPATCH_HARD_TIMEOUT_MS` | não | `60000` | Hard-cap do fetch em background (`waitUntil`) |

> O `config.toml` tem `verify_jwt = true` — o gateway do Supabase valida a **assinatura** do JWT antes da edge rodar, então o `sub` lido por `extractUserId()` é confiável (não-forjável).

### Secrets da Edge Function `gestao-usuarios`

| Variável | Obrigatória | Default | Descrição |
|----------|:-----------:|---------|-----------|
| `SMTP_HOST` | sim | — | Host SMTP (ex.: `smtp.gmail.com`) |
| `SMTP_PORT` | sim | `587` | **Usar `465`** — o edge runtime não suporta STARTTLS (587 derruba o worker com 503) |
| `SMTP_USER` / `SMTP_PASS` | sim | — | Credenciais (Gmail: app password) |
| `EMAIL_FROM` | não | `SMTP_USER` | Remetente dos e-mails |
| `APP_URL` | não | header `Origin` | URL do app usada nos links dos e-mails |

> `verify_jwt = false` também aqui: a ação `novo_cadastro` é chamada logo após o signup (sem sessão garantida); as ações administrativas validam o JWT via `auth.getUser()` e exigem perfil admin aprovado.

---

## ▶️ Como Rodar

### Desenvolvimento

```bash
npm run dev          # Vite dev em http://localhost:8080
npm run lint         # ESLint
npm run format       # Prettier --write
```

No Windows, prefira `start.bat`: ele mata processos zumbis na porta 8080, garante `node_modules` e sobe o dev server.

### Build (preview local)

```bash
npm run build        # Build de produção (gera .output/ p/ Cloudflare Worker)
npm run preview      # Serve a build localmente
```

### Build de desenvolvimento

```bash
npm run build:dev    # Build com mode=development (mantém source maps + tagger)
```

---

## 📜 Scripts Disponíveis

| Script | Comando | Descrição |
|--------|---------|-----------|
| `dev` | `vite dev` | Dev server com HMR na porta 8080 |
| `build` | `vite build` | Build de produção (Cloudflare Worker via `@cloudflare/vite-plugin`) |
| `build:dev` | `vite build --mode development` | Build sem minificação, útil pra inspecionar |
| `preview` | `vite preview` | Serve o `.output/` localmente |
| `lint` | `eslint .` | Lint completo (ts + tsx + react-hooks + react-refresh) |
| `format` | `prettier --write .` | Formata todo o repositório |

---

## 🔁 Fluxo de Negócio

```
┌──────────────────────────────────────────────────────────────┐
│ /login                                                       │
│  Entrar | Cadastre-se | Esqueci minha senha                  │
│  Cadastro novo → status "pendente" → /aguardando-aprovacao   │
│  (libera após aprovação de um admin — ver seção Autenticação)│
└──────────────────────────────────────────────────────────────┘
                       │  (apenas perfis aprovados)
                       ▼
┌──────────────────────────────────────────────────────────────┐
│ /dashboard                                                   │
│  Lista todos os jobs do usuário (audit_fiscal.jobs)          │
│  Ações: abrir | deletar (cleanupJobStorage) | limpar cache  │
│  Admins veem também o link "Usuários" → /admin/usuarios      │
└──────────────────────────────────────────────────────────────┘
                       │  + Nova auditoria
                       ▼
┌──────────────────────────────────────────────────────────────┐
│ /_authenticated/audit/new                                    │
│  1. (opcional) Drop SPED .txt → readSped0000FromFile         │
│     → autopreenche CNPJ, razão, UF, período                  │
│  2. Form: CNPJ (14 dig) + razão + UF + período (Zod)         │
│  3. INSERT jobs → cria pasta jobs/{id}/sped no Storage       │
│  4. redirect → /audit/{id}                                   │
└──────────────────────────────────────────────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────────────────────┐
│ /_authenticated/audit/$id                                    │
│  Tab "Arquivos": Dropzones SPED/XMLs/Eventos                 │
│  Tab "Resultados": AuditTabsView (após status=analyzed)      │
│  Botão "Iniciar auditoria" / "Reauditar"                     │
│    → dispatchAudit("process_job" | "reprocess_job", jobId)   │
│    → pollJobUntilDone(3s × 300 polls = 15min)                │
│    → Realtime subscribe em xml_docs (live counts)            │
└──────────────────────────────────────────────────────────────┘
```

**11 abas do relatório** (mapeadas em `lib/grupos.ts`):

| Aba | Conteúdo |
|-----|----------|
| Visão Geral | Severidades, top findings, KPIs (qtd XMLs, registros, impacto) |
| Insights | Resumo automatizado das maiores divergências |
| Apuração ICMS | Recálculo do bloco E110 vs. declarado |
| Cancelamentos | Notas canceladas que continuam vigentes no SPED |
| Omissões | XMLs sem SPED + SPED sem XML (matching por chave) |
| Cadastros | Divergências em participantes (0150) e itens (0200) |
| Operações | CFOPs, composição tributária, evolução diária |
| Créditos | Crédito divergente para emitentes do Simples |
| Eventos | Eventos NF-e (cancelamento, CCe, manifestação) |
| Analíticas | Top fornecedores, ranking CFOPs, gráficos recharts |
| Relatório | Exportação XLSX + PDF + ações por finding |

---

## 🔐 Autenticação e Aprovação de Usuários

Cadastro aberto com **aprovação obrigatória por administrador**:

```
Cadastre-se (nome + email + senha)
  → trigger handle_new_user cria public.profiles (status = pendente)
  → edge gestao-usuarios envia e-mail aos admins ("novo cadastro")
  → usuário fica preso em /aguardando-aprovacao
Admin abre /admin/usuarios
  → Aprovar  → status = aprovado + e-mail ao usuário → acesso liberado
  → Rejeitar → status = rejeitado + e-mail ao usuário
  → Tornar/Remover admin (não pode alterar o próprio papel)
```

### Perfis (`public.profiles`)

| Campo | Valores | Observação |
|-------|---------|------------|
| `role` | `admin` \| `user` | Admins fixos: `ti@central-rnc.com.br` e `marcelo@central-rnc.com.br` (definidos no trigger; entram aprovados) |
| `status` | `pendente` \| `aprovado` \| `rejeitado` | Novos cadastros nascem `pendente` |

- **RLS**: usuário lê o próprio perfil; admins (via `public.is_admin()`, security definer) leem/atualizam todos.
- **Guarda de rotas**: `_authenticated.tsx` exige sessão **e** perfil aprovado; `/admin/usuarios` exige `role = admin`.
- **Esqueci minha senha**: `resetPasswordForEmail` → e-mail com link para `/reset-password` (a página processa os tokens do hash e chama `updateUser`).

### E-mails (SMTP)

| Origem | Quando | Configuração |
|--------|--------|--------------|
| Supabase Auth | Recuperação de senha, confirmação | `config.toml` `[auth.email.smtp]` (porta **587**) — aplicar com `supabase config push` |
| Edge `gestao-usuarios` | Novo cadastro → admins; aprovação/rejeição → usuário | Secrets `SMTP_HOST/PORT/USER/PASS`, `EMAIL_FROM` (porta **465** — o edge runtime não suporta STARTTLS/587) |

> A notificação de novo cadastro tem **anti-replay**: a coluna `profiles.notificado_em` (claim atômico) garante no máximo 1 e-mail por cadastro, mesmo sob chamadas concorrentes da ação pública `novo_cadastro`.

> ⚠️ O `supabase config push` **reseta campos não declarados** no `config.toml` — por isso o arquivo declara `[api] schemas` com `audit_fiscal` (sem isso o app quebra com *"Invalid schema: audit_fiscal"*).

---

## 🔗 Pipeline de Auditoria (n8n)

O workflow ativo em produção é o **`AUDIT FISCAL V2`** (ID `caL9Lf2xygijbPzM`) hospedado em `webhook.vps.central-rnc.com.br`, organizado como um **dispatcher único** que recebe `{ function_name, args, tool_call_id }` e roteia internamente. (O `AUDIT FISCAL` original, ID `esVCmW2rvW9QTY1z`, está **inativo** — versão anterior.)

### Auth Guard (proteção do webhook)
O nó **`Webhook (Tool Call)`** é público (qualquer um com a URL alcança). Logo após ele, um nó **`Auth Guard`** (IF) compara o header `x-webhook-secret` com o segredo (`N8N_WEBHOOK_SECRET`): bate → segue para `Extract Function Call`; não bate → `Respond 401 unauthorized`. Só a edge `n8n-proxy` (que conhece o segredo) consegue disparar — isso impede que alguém pule o proxy e acesse direto as 14 funções do dispatcher. Para (re)aplicar/reverter o guard: `scripts/n8n-add-auth-guard.ps1` / `scripts/n8n-restore.ps1`.

### Dispatcher → 14 funções
Apenas 2 são consumidas pelo frontend (`process_job`, `reprocess_job`). As outras 12 são superfície reservada para extensões (LLM, query_database, ingest_events etc.).

### Ramo `process_job` (auditoria nova)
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

### Ramo `reprocess_job` (re-auditoria sem reingestão)
```
reprocess_job
  → Execute SQL fn_process_job(job_id)
  → UPDATE jobs SET status='analyzed'
```

### `fn_process_job` (Postgres)
Função PL/pgSQL única que orquestra:
- **18 validators** (categorias: ncm, cancelados, credito_simples, omissões, etc.)
- **3 detectores** `detect_*` adicionados no Sprint 1
- **Recálculo do E110** (apuração ICMS) e E210 (apuração ST)
- Padrão novo: `detect_* + UPSERT` em `findings` (idempotente)

### Patches manuais aplicados
Documentados em `n8n-patches/README.md`:

1. **`extract-xml-fields-v5.js`** — suporte a CT-e (modelo 57): 100% dos CT-e estavam sendo descartados em silêncio na v4.
2. **Loop batch 20 → 50** — reduz 50% das iterações em volumes de 200+ XMLs.
3. **Merge Docs+Eventos** — elimina race do `Loop in batches` que disparava `done` no meio (2 retornos por iteração).

---

## 🗄 Modelo de Dados

Schema `audit_fiscal` no Postgres do Supabase. Principais tabelas:

| Tabela | Conteúdo |
|--------|----------|
| `jobs` | Job de auditoria (cnpj, razão, UF, período, status, metadata) |
| `xml_docs` | NF-e/NFC-e/CT-e parseados |
| `xml_items` | Itens das NF-e/NFC-e |
| `xml_eventos` | Eventos NF-e (cancelamento, CCe, manifestação) |
| `sped_c100` / `sped_c170` / `sped_c190` | Documentos fiscais mercantis SPED |
| `sped_d100` | Documentos fiscais de transporte SPED |
| `sped_e110` / `sped_e210` | Apuração ICMS / ICMS-ST |
| `sped_itens` | Cadastro de itens (registro 0200) |
| `sped_participantes` | Cadastro de participantes (registro 0150) |
| `findings` | Resultado das validações (categoria, severidade, impacto, status) |
| `public.profiles` | Perfis de usuários (role, status de aprovação) — trigger em `auth.users` |

### Views analíticas
- `v_job_resumo` — KPIs do job
- `v_apuracao_e110_calculada` — Recálculo E110 vs. declarado
- `v_sped_canc_xml_vigente` — Cancelados ainda escriturados
- `v_xml_sem_sped` / `v_sped_sem_xml` — Omissões cruzadas
- `v_credito_simples_divergente` — Crédito ICMS de fornecedores do Simples
- `v_top_fornecedores`, `v_ranking_cfops`, `v_composicao_tributaria`, `v_evolucao_diaria`

### Storage
Bucket único `audit-fiscal`:
```
jobs/{job_id}/
  ├── sped/        ← SPED .txt
  ├── xmls/        ← XMLs e .zip
  └── eventos/     ← XMLs de eventos NF-e
```
Cleanup pela edge function `cleanup-job-storage` (usa service_role + paginação de 1000).

---

## 🌐 API e Edge Functions

| Function | Método | Body | Resposta | Descrição |
|----------|--------|------|----------|-----------|
| `n8n-proxy` | POST | `{ action, job_id }` | `202 { dispatched, mode, tool_call_id, … }` | Dispatcher híbrido p/ workflow n8n |
| `cleanup-job-storage` | POST | `{ job_id }` ou `{ cleanup_orphans: true }` | `{ ok, removed, errors }` | Apaga arquivos de 1 job ou de todos os órfãos |
| `gestao-usuarios` | POST | `{ action, user_id, role? }` | `{ ok }` ou `{ ok: false, erro }` | `novo_cadastro` (público) notifica admins; `aprovar` / `rejeitar` / `definir_role` exigem Bearer JWT de admin aprovado |

> ⚠️ A `cleanup-job-storage` está deployada **apenas no painel do Supabase** — o código-fonte dela não está versionado em `supabase/functions/`. Para alterá-la, baixar com `supabase functions download cleanup-job-storage` (e idealmente commitar no repo).

**Actions aceitas em `n8n-proxy`:** `process_job` (novo) e `reprocess_job` (reusa XMLs já ingeridos).

**Modos de retorno:**
- `mode:"sync"` → n8n respondeu em < 2.5s (raro)
- `mode:"async"` → fetch segue em background (`EdgeRuntime.waitUntil`); frontend deve polar `jobs.status`

**Auth:** `Authorization: Bearer <jwt>` obrigatório. `extractUserId()` lê o `sub` do JWT sem validar assinatura.

---

## 🧪 Testes

Suíte **Vitest** (`vitest.config.ts`), focada na lógica das edge functions:

```bash
npm test          # roda toda a suíte (vitest run)
npm run test:watch
```

- `supabase/functions/n8n-proxy/lib.test.ts` — `validarDispatch`, `extractUserId`, `montarPayloadN8n`, `montarHeadersN8n` (12 testes)
- `supabase/functions/gestao-usuarios/lib.test.ts` — `deveNotificarNovoCadastro` (anti-replay), `isUuid` (6 testes)

A lógica pura foi extraída para `lib.ts` em cada function (sem globals do Deno), importada pelo `index.ts` — testável no Node sem subir o edge runtime.

Validação complementar:
- `npx tsc --noEmit` — type-check
- `npm run lint` — ESLint
- Validação manual contra job real (`46847b3d-3d9f-4fbd-ab18-d502fb9973de` — FORMASET)

Roadmap: Vitest para `sped-parser`, `format`, `grupos`, e Playwright para o fluxo principal `/login → /dashboard → /audit/new → dispatch → tabs`.

---

## 🚢 Deploy

Não há CI/CD configurado (`.github/workflows/` ausente). Deploy manual:

### Frontend (Cloudflare Workers)
```bash
npm run build
npx wrangler deploy
```
`wrangler.jsonc` aponta para `src/server.ts` (worker SSR) com `nodejs_compat`.

### Edge Functions (Supabase)
```bash
# n8n-proxy: SEM --no-verify-jwt (respeita verify_jwt=true do config.toml)
supabase functions deploy n8n-proxy --project-ref vdjdcoybbqvodrlnjofz
# gestao-usuarios: COM --no-verify-jwt (novo_cadastro roda sem sessão)
supabase functions deploy gestao-usuarios --no-verify-jwt --project-ref vdjdcoybbqvodrlnjofz
```
Lembrar de setar secrets (`N8N_WEBHOOK_URL`, `N8N_WEBHOOK_SECRET`, `DISPATCH_PEEK_MS`, `SMTP_*`, `EMAIL_FROM`):
```bash
supabase secrets set N8N_WEBHOOK_SECRET=<segredo> --project-ref vdjdcoybbqvodrlnjofz
```
> O **mesmo** `N8N_WEBHOOK_SECRET` precisa estar no nó `Auth Guard` do workflow n8n (via `scripts/n8n-add-auth-guard.ps1`), senão o proxy leva 401.

### Config do projeto (Auth SMTP + schemas expostos)
```bash
supabase config push   # aplica [auth.email.smtp] e [api] schemas do config.toml
```
> Requer `SUPABASE_ACCESS_TOKEN` e as vars `SMTP_*` no ambiente (o `config.toml` usa `env(...)`).

### Workflow n8n
1. Workflow ativo: **`AUDIT FISCAL V2`** (`caL9Lf2xygijbPzM`). Backup em `n8n-patches/AUDIT FISCAL V2.sanitized.json`
2. Aplicar patches manuais de `n8n-patches/README.md` (CT-e, batch 50, Merge)
3. Garantir o nó `Auth Guard`: `pwsh scripts/n8n-add-auth-guard.ps1` (requer `N8N_API_KEY` + `N8N_WEBHOOK_SECRET` no `.env`)
4. **Publish** o workflow (sem isso continua rodando a versão antiga)

### Migrações Supabase
```bash
supabase db push --project-ref vdjdcoybbqvodrlnjofz
```

---

## 🔄 Fluxo de PR

1. Branch a partir de `main` (repo: `github.com/Bruno-1990/AUDIT-FISCAL`)
2. Implementação + lint + `tsc --noEmit`
3. Se mexer no n8n: documentar o patch em `n8n-patches/README.md`
4. PR com contexto, antes/depois e prints quando for UI
5. Merge via squash

---

## 📌 Resumo Técnico

### Pontos Fortes

- **Separação clara de responsabilidades**: frontend só monta upload + dispara + lê; toda a heurística fiscal vive no Postgres (`fn_process_job` + views) e no n8n (orquestração)
- **Despacho híbrido sync/async resiliente**: a edge `n8n-proxy v11` captura erros imediatos do n8n (404 / network) sem nunca estourar 504, e ainda registra falhas tardias via `waitUntil`
- **Realtime + polling combinados**: contadores ao vivo via Supabase Realtime (`xml_docs`) + polling de status como fallback garante UX responsiva mesmo em jobs longos (1–15 min)
- **Pipeline tolerante**: parser do registro 0000 do SPED para autopreenchimento do form; suporte a SPED até 50 MB; XMLs entregues em `.zip` ou avulsos
- **Suporte CT-e (v5 patch)**: parser cobre `nfeProc`, `NFe`, `cteProc`, `CTe` e `procEventoNFe` — 4 formatos sem `continue` silencioso
- **Codebase já enxuto**: trashless removeu 59 itens (29 shadcn órfãos, 4 supabase órfãos, 21 deps npm, lock duplicado) — `tsc` passou após cada fase
- **Idempotência via `detect_* + UPSERT`**: reauditoria não cria findings duplicados
- **Cadastro com aprovação de admin**: perfis com RLS, admins fixos via trigger, painel administrativo e notificações por e-mail (SMTP próprio) — sem contas criadas "na mão"
- **Webhook do n8n autenticado**: nó `Auth Guard` (header `x-webhook-secret`) impede acesso direto ao dispatcher pulando o proxy; `n8n-proxy` com `verify_jwt = true` (assinatura validada pelo gateway); anti-replay no `novo_cadastro` — tudo coberto por testes Vitest

### Riscos resolvidos (jun/2026)

- ✅ **Webhook do n8n aberto** → fechado com `Auth Guard` (header secret); chamada sem o segredo retorna 401. Testado e2e
- ✅ **`n8n-proxy` com `verify_jwt = false`** (sub forjável) → `verify_jwt = true`; gateway valida a assinatura antes da edge rodar
- ✅ **Replay no `novo_cadastro`** → coluna `profiles.notificado_em` + claim atômico; no máximo 1 e-mail por cadastro

### Riscos Técnicos (abertos)

- **URL Supabase e chave anon hardcoded** em `src/lib/supabase.ts` como fallback — vazam pra qualquer fork público. (Risco baixo: a chave é *publishable*/anon, pública por design.) Mitigação: criar `.env.example` e jogar exception se as vars não estiverem setadas
- **Sem CI** — qualquer regressão de tipos ou lint só é pega localmente. Mitigação: GitHub Actions com `npm ci && npm run lint && npx tsc --noEmit && npm test`
- **Cobertura de testes ainda parcial** — há Vitest nas edge functions, mas falta no `sped-parser`/`format`/`grupos` e E2E do fluxo principal
- **Workflow n8n vive em VPS própria** — patches manuais no editor; o backup `n8n-patches/AUDIT FISCAL V2.sanitized.json` (segredo redigido) e os scripts REST ajudam, mas não há sync automático
- **Bloco E110 só recalcula ICMS próprio** — falta cobertura para ICMS-ST avançado, DIFAL e antecipações. Mitigação: rastreado no roadmap
- **Polling 15 min hardcoded** — jobs > 15 min (raros, mas possíveis com 5k+ XMLs) saem com erro de timeout no frontend. Mitigação: parametrizar via env e aumentar para 30 min

### Maturidade do Projeto

| Dimensão | Nível | Observação |
|----------|:-----:|------------|
| Cobertura de testes | 2 | Vitest nas edge functions (18 testes); falta `sped-parser`/`format`/`grupos` e E2E |
| Documentação | 4 | README completo + CLAUDE.md detalhado + TRASHLESS_REPORT + n8n-patches/README |
| Qualidade do código | 4 | ESLint + Prettier ativos, strict TS, tipos do Supabase gerados, codebase pós-trashless |
| Segurança | 4 | Aprovação + RLS + ações admin server-side; webhook n8n com Auth Guard, `verify_jwt=true`, anti-replay no cadastro; pendência menor: chave anon hardcoded como fallback |
| Observabilidade | 3 | Logs estruturados em JSON na edge (`n8n_dispatched_*`, `n8n_late_error`); falta dashboard/alerta |
| Escalabilidade | 3 | Loop n8n em batches de 50 cobre 200–2000 XMLs com folga; > 5000 ainda não testado |

> Escala: 1 = Inexistente · 3 = Adequado · 5 = Excelente

---

## 📄 Licença

`Proprietária — Central Contábil` (não há arquivo `LICENSE` no repositório)

---

<div align="center">

**Audit Fiscal** · TCC RDD10+ V6 Faixa Marrom · Central Contábil

</div>
