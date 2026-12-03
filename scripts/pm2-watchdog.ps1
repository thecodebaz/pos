$ErrorActionPreference = "Stop"

# Mantem a app 'pos' online. E idempotente: se o processo estiver vivo, nao faz nada.
# Corrido pela tarefa agendada no logon, no desbloqueio e a cada 5 minutos.

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

function Write-WatchdogLog([string]$message) {
  try {
    $logDir = Join-Path $env:USERPROFILE ".pm2\logs"
    if (-not (Test-Path $logDir)) {
      New-Item -ItemType Directory -Path $logDir -Force | Out-Null
    }
    $line = "{0} {1}" -f (Get-Date -Format "yyyy-MM-ddTHH:mm:ss"), $message
    Add-Content -Path (Join-Path $logDir "pos-watchdog.log") -Value $line -Encoding UTF8
  } catch {
    # O log e auxiliar: nunca deve impedir a recuperacao da app.
  }
}

$pm2Command = Get-Command pm2.cmd -ErrorAction SilentlyContinue
$pm2Path = if ($pm2Command) { $pm2Command.Source } else { $null }
if (-not $pm2Path) {
  $pm2Path = Join-Path $env:APPDATA "npm\pm2.cmd"
  if (-not (Test-Path $pm2Path)) { $pm2Path = $null }
}
if (-not $pm2Path) {
  Write-WatchdogLog "ERRO: PM2 nao encontrado."
  throw "PM2 was not found. Install it with: npm install -g pm2"
}

Set-Location $projectRoot

# Pergunta ao PM2 qual o PID da app. Se o daemon nao estiver a correr, o PM2
# arranca um daemon vazio e devolve 0, pelo que a app e iniciada logo abaixo.
$appPid = 0
$pidOutput = & $pm2Path pid pos 2>$null
$lastPidLine = @($pidOutput) | Where-Object { $_ -match '^\s*\d+\s*$' } | Select-Object -Last 1
if ($lastPidLine) { $appPid = [int]$lastPidLine.Trim() }

if ($appPid -gt 0 -and (Get-Process -Id $appPid -ErrorAction SilentlyContinue)) {
  exit 0
}

Write-WatchdogLog "App 'pos' offline (pid=$appPid). A reiniciar via PM2..."
& $pm2Path startOrRestart (Join-Path $projectRoot "ecosystem.config.cjs") --update-env
if ($LASTEXITCODE -ne 0) {
  Write-WatchdogLog "ERRO: pm2 startOrRestart falhou (exit=$LASTEXITCODE)."
  throw "PM2 could not start the application."
}

& $pm2Path save | Out-Null
Write-WatchdogLog "App 'pos' iniciada e lista PM2 guardada."
