# Insere um Auth Guard (IF + Respond 401) no webhook do workflow AUDIT FISCAL V2.
# Edicao CIRURGICA via REST API: GET -> backup -> insere 2 nos -> PUT -> reativa.
# Preserva os 44 nos existentes intactos. Reversivel via o backup gerado.
#
# Uso:  pwsh scripts/n8n-add-auth-guard.ps1
# Requer no .env (raiz):  N8N_API_KEY, N8N_WEBHOOK_SECRET
$ErrorActionPreference = "Stop"

# ── Carrega .env ──────────────────────────────────────────────────────────
$envFile = Join-Path $PSScriptRoot "..\.env"
$envVars = @{}
Get-Content $envFile | Where-Object { $_ -match "^\s*[^#].*=" } | ForEach-Object {
  $kv = $_ -split "=", 2
  $envVars[$kv[0].Trim()] = $kv[1].Trim()
}
$apiKey = $envVars["N8N_API_KEY"]
$secret = $envVars["N8N_WEBHOOK_SECRET"]
if (-not $apiKey) { throw "N8N_API_KEY ausente no .env" }
if (-not $secret) { throw "N8N_WEBHOOK_SECRET ausente no .env" }

$base = "https://webhook.vps.central-rnc.com.br"
$wfId = "caL9Lf2xygijbPzM"   # AUDIT FISCAL V2 (ativo em producao)
$headers = @{ "X-N8N-API-KEY" = $apiKey; "Accept" = "application/json" }

# ── 1. GET workflow canonico ──────────────────────────────────────────────
Write-Host "1/6 GET workflow $wfId ..." -ForegroundColor Cyan
$wf = Invoke-RestMethod -Uri "$base/api/v1/workflows/$wfId" -Headers $headers -Method Get

# ── 2. Backup com segredo (LOCAL, gitignored) ─────────────────────────────
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupDir = Join-Path $PSScriptRoot "..\n8n-patches\backups"
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$backupPath = Join-Path $backupDir "audit-fiscal-v2.$stamp.bak.json"
$wf | ConvertTo-Json -Depth 50 | Set-Content $backupPath -Encoding UTF8
Write-Host "2/6 Backup salvo: $backupPath" -ForegroundColor Cyan

# ── 3. Guard de idempotencia ──────────────────────────────────────────────
if ($wf.nodes | Where-Object { $_.name -eq "Auth Guard" }) {
  Write-Host "Auth Guard ja existe — nada a fazer." -ForegroundColor Yellow
  return
}

# ── 4. Monta os 2 nos novos ───────────────────────────────────────────────
$webhookNode = $wf.nodes | Where-Object { $_.name -eq "Webhook (Tool Call)" }
$wx = $webhookNode.position[0]; $wy = $webhookNode.position[1]

$ifNode = [ordered]@{
  parameters = [ordered]@{
    conditions = [ordered]@{
      options    = [ordered]@{ caseSensitive = $true; leftValue = ""; typeValidation = "strict"; version = 2 }
      conditions = @(
        [ordered]@{
          id        = [guid]::NewGuid().ToString()
          leftValue = "={{ `$json.headers['x-webhook-secret'] }}"
          rightValue = $secret
          operator  = [ordered]@{ type = "string"; operation = "equals" }
        }
      )
      combinator = "and"
    }
    options = @{}
  }
  id   = [guid]::NewGuid().ToString()
  name = "Auth Guard"
  type = "n8n-nodes-base.if"
  typeVersion = 2.2
  position = @(($wx + 180), $wy)
}

$respNode = [ordered]@{
  parameters = [ordered]@{
    respondWith  = "json"
    responseBody = "={ `"ok`": false, `"error`": `"unauthorized`" }"
    options      = [ordered]@{ responseCode = 401 }
  }
  id   = [guid]::NewGuid().ToString()
  name = "Respond Unauthorized 401"
  type = "n8n-nodes-base.respondToWebhook"
  typeVersion = 1.1
  position = @(($wx + 180), ($wy + 200))
}

# ── 5. Reconfigura conexoes ───────────────────────────────────────────────
# Antes:  Webhook -> Extract Function Call
# Depois: Webhook -> Auth Guard;  AuthGuard[true] -> Extract Function Call;  AuthGuard[false] -> Respond 401
# Estrutura n8n: connections.NODE.main = [ [targets output0], [targets output1] ]
# PowerShell colapsa arrays aninhados de 1 elemento — usa virgula unaria (,$x) p/ preservar.
$origDest = @($wf.connections."Webhook (Tool Call)".main[0])  # array de targets original (TRUE)
$respTarget = [ordered]@{ node = "Respond Unauthorized 401"; type = "main"; index = 0 }
$guardTarget = [ordered]@{ node = "Auth Guard"; type = "main"; index = 0 }

$connObj = $wf.connections
# Auth Guard: output0 (TRUE) -> destino original; output1 (FALSE) -> Respond 401
$connObj | Add-Member -NotePropertyName "Auth Guard" -NotePropertyValue ([ordered]@{
  main = @($origDest, @($respTarget))     # 2 outputs => nivel externo nao colapsa
}) -Force
# Webhook: unico output -> Auth Guard. ,(,$x) força [[obj]] (senao colapsa p/ [obj]).
$connObj."Webhook (Tool Call)" = [ordered]@{
  main = , (, $guardTarget)
}

Write-Host "--- connections novas (conferencia) ---" -ForegroundColor DarkGray
[ordered]@{ "Webhook (Tool Call)" = $connObj."Webhook (Tool Call)"; "Auth Guard" = $connObj."Auth Guard" } | ConvertTo-Json -Depth 12 | Write-Host

# ── 6. PUT (somente campos editaveis) + reativa ───────────────────────────
# settings: a REST API so aceita um subconjunto do schema. Filtra os validos
# (binaryMode/timeSavedMode/availableInMCP sao internos e rejeitados no PUT).
$allowedSettings = @("executionOrder", "callerPolicy", "callerIds", "timezone",
  "errorWorkflow", "executionTimeout", "saveExecutionProgress",
  "saveManualExecutions", "saveDataErrorExecution", "saveDataSuccessExecution")
$cleanSettings = [ordered]@{}
if ($wf.settings) {
  foreach ($p in $wf.settings.PSObject.Properties) {
    if ($allowedSettings -contains $p.Name) { $cleanSettings[$p.Name] = $p.Value }
  }
}

$newNodes = @($wf.nodes) + $ifNode + $respNode
$putBody = [ordered]@{
  name        = $wf.name
  nodes       = $newNodes
  connections = $connObj
  settings    = $cleanSettings
} | ConvertTo-Json -Depth 50

Write-Host "5/6 PUT workflow (insere Auth Guard + Respond 401) ..." -ForegroundColor Cyan
Invoke-RestMethod -Uri "$base/api/v1/workflows/$wfId" -Headers $headers -Method Put -ContentType "application/json" -Body $putBody | Out-Null

Write-Host "6/6 Reativando workflow ..." -ForegroundColor Cyan
try {
  Invoke-RestMethod -Uri "$base/api/v1/workflows/$wfId/activate" -Headers $headers -Method Post | Out-Null
  Write-Host "OK — Auth Guard inserido e workflow reativado." -ForegroundColor Green
} catch {
  Write-Host "PUT ok, mas falha ao reativar: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "Restaure com: scripts/n8n-restore.ps1 '$backupPath'" -ForegroundColor Yellow
  throw
}
Write-Host "Backup do estado anterior: $backupPath" -ForegroundColor DarkGray
