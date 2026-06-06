# Restaura o workflow AUDIT FISCAL V2 a partir de um backup .bak.json gerado
# por n8n-add-auth-guard.ps1. Reverte qualquer mudanca (rollback).
#
# Uso:  pwsh scripts/n8n-restore.ps1 <caminho-do-backup>
param([Parameter(Mandatory = $true)][string]$BackupPath)
$ErrorActionPreference = "Stop"

$envFile = Join-Path $PSScriptRoot "..\.env"
$apiKey = (Get-Content $envFile | Where-Object { $_ -match "^\s*N8N_API_KEY\s*=" }) -split "=", 2 | Select-Object -Last 1
$apiKey = $apiKey.Trim()
if (-not $apiKey) { throw "N8N_API_KEY ausente no .env" }

$base = "https://webhook.vps.central-rnc.com.br"
$wfId = "caL9Lf2xygijbPzM"
$headers = @{ "X-N8N-API-KEY" = $apiKey }

$wf = Get-Content $BackupPath -Raw | ConvertFrom-Json
$putBody = [ordered]@{
  name        = $wf.name
  nodes       = $wf.nodes
  connections = $wf.connections
  settings    = if ($wf.settings) { $wf.settings } else { @{} }
} | ConvertTo-Json -Depth 50

Write-Host "Restaurando $wfId a partir de $BackupPath ..." -ForegroundColor Cyan
Invoke-RestMethod -Uri "$base/api/v1/workflows/$wfId" -Headers $headers -Method Put -ContentType "application/json" -Body $putBody | Out-Null
Invoke-RestMethod -Uri "$base/api/v1/workflows/$wfId/activate" -Headers $headers -Method Post | Out-Null
Write-Host "OK — workflow restaurado e reativado." -ForegroundColor Green
