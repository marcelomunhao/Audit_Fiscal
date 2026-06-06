# Aplica o template de e-mail de recuperação (supabase/templates/recovery.html)
# no Supabase Auth via Management API. Requer SUPABASE_ACCESS_TOKEN no .env.
#
# Uso:  pwsh scripts/auth-set-recovery-template.ps1
$ErrorActionPreference = "Stop"

$envFile = Join-Path $PSScriptRoot "..\.env"
$tok = ((Get-Content $envFile | Where-Object { $_ -match "^\s*SUPABASE_ACCESS_TOKEN\s*=" }) -split "=", 2)[1].Trim()
if (-not $tok) { throw "SUPABASE_ACCESS_TOKEN ausente no .env" }

$ref = "vdjdcoybbqvodrlnjofz"
$api = "https://api.supabase.com/v1/projects/$ref/config/auth"
$html = Get-Content (Join-Path $PSScriptRoot "..\supabase\templates\recovery.html") -Raw

$body = @{
  mailer_subjects_recovery          = "Redefinir sua senha — Audit Fiscal"
  mailer_templates_recovery_content = $html
} | ConvertTo-Json

Write-Host "Aplicando template de recovery em $ref ..." -ForegroundColor Cyan
Invoke-RestMethod -Uri $api -Headers @{ Authorization = "Bearer $tok" } -Method Patch -ContentType "application/json" -Body $body | Out-Null
Write-Host "OK — template de recuperação atualizado." -ForegroundColor Green
