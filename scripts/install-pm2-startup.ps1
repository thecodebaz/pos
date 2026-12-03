$ErrorActionPreference = "Stop"

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$buildIndex = Join-Path $projectRoot "out\index.html"
if (-not (Test-Path $buildIndex)) {
  throw "Production build missing. Run npm run build before installing automatic startup."
}

$pm2Command = Get-Command pm2.cmd -ErrorAction SilentlyContinue
$pm2Path = if ($pm2Command) { $pm2Command.Source } else { $null }
if (-not $pm2Path) {
  $pm2Path = Join-Path $env:APPDATA "npm\pm2.cmd"
  if (-not (Test-Path $pm2Path)) { $pm2Path = $null }
}
if (-not $pm2Path) {
  throw "PM2 was not found. Install it with: npm install -g pm2"
}

# Se a porta 3000 estiver ocupada, so aceita quando o dono e o proprio processo PM2 'pos'.
$listener = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
  $pm2PidText = & $pm2Path pid pos 2>$null | Where-Object { $_ -match '^\s*\d+\s*$' } | Select-Object -Last 1
  $pm2Pid = if ($pm2PidText) { [int]$pm2PidText.Trim() } else { 0 }
  if ($listener.OwningProcess -ne $pm2Pid) {
    throw "Port 3000 is already in use by PID $($listener.OwningProcess). Stop that process and run this script again."
  }
}

$taskName = "POS PM2 Autostart"
$userId = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$watchdogScript = Join-Path $PSScriptRoot "pm2-watchdog.ps1"
$powershell = Join-Path $PSHOME "powershell.exe"
$arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}"' -f $watchdogScript
$action = New-ScheduledTaskAction -Execute $powershell -Argument $arguments -WorkingDirectory $projectRoot

# Arranca imediatamente no logon.
$logonTrigger = New-ScheduledTaskTrigger -AtLogOn -User $userId

# Verifica a app a cada 5 minutos, indefinidamente (sem Duration).
$watchdogTrigger = New-ScheduledTaskTrigger `
  -Once `
  -At (Get-Date).AddMinutes(1) `
  -RepetitionInterval (New-TimeSpan -Minutes 5)

# Recupera tambem imediatamente quando a sessao e desbloqueada.
$unlockTrigger = New-CimInstance `
  -CimClass (Get-CimClass -ClassName MSFT_TaskSessionStateChangeTrigger -Namespace Root/Microsoft/Windows/TaskScheduler) `
  -ClientOnly `
  -Property @{ StateChange = 8; UserId = $userId }

$principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask `
  -TaskName $taskName `
  -Action $action `
  -Trigger @($logonTrigger, $unlockTrigger, $watchdogTrigger) `
  -Principal $principal `
  -Settings $settings `
  -Description "Mantem o POS online: arranca no logon, no desbloqueio e verifica a app a cada 5 minutos." `
  -Force | Out-Null

Write-Output "Scheduled task '$taskName' installed."

& $pm2Path startOrRestart (Join-Path $projectRoot "ecosystem.config.cjs") --update-env
if ($LASTEXITCODE -ne 0) {
  throw "The scheduled task was created, but the application did not start under PM2."
}

& $pm2Path save | Out-Null
Write-Output "Automatic startup installed: task '$taskName' starts and monitors POS."
