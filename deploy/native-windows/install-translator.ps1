<#
.SYNOPSIS
  Richtet den PageFliqqer-Übersetzungsdienst unter Windows als Hintergrundaufgabe ein (T-706).

.DESCRIPTION
  Node.js ist kein Windows-Dienst im engeren Sinn. Das Skript legt deshalb eine geplante Aufgabe an, die beim
  Systemstart als SYSTEM läuft, bei Fehlern neu startet und die Umgebungsdatei beim Start einliest.
  Geheimnisse (TRANSLATOR_API_KEY) stehen nur in der Umgebungsdatei, nie in diesem Skript. Die Datei erhält
  Zugriffsrechte nur für SYSTEM und Administratoren.

  Voraussetzungen: Administrator-PowerShell, Node.js 22.18 oder neuer im PATH, der Dienst bereits gebaut
  (im Repository: pnpm --filter translator deploy --prod --legacy C:\PageFliqqer\translator).

.PARAMETER InstallDir
  Ordner mit src\, prompts\ und node_modules\ des Dienstes. Standard: C:\PageFliqqer\translator

.PARAMETER EnvFile
  Umgebungsdatei mit Zeilen NAME=Wert (Kommentare mit #). Standard: C:\ProgramData\PageFliqqer\translator.env
  Fehlt sie, legt das Skript eine Vorlage ohne Geheimnisse an.

.PARAMETER Uninstall
  Entfernt die geplante Aufgabe und das Startskript (Umgebungsdatei und Cache bleiben).

.EXAMPLE
  .\install-translator.ps1
  .\install-translator.ps1 -Uninstall
#>
[CmdletBinding()]
param(
  [string]$InstallDir = 'C:\PageFliqqer\translator',
  [string]$EnvFile = 'C:\ProgramData\PageFliqqer\translator.env',
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$TaskName = 'PageFliqqerTranslator'
$Launcher = Join-Path $InstallDir 'run-translator.ps1'

$principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Bitte als Administrator ausführen.'
}

if ($Uninstall) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  }
  Remove-Item -Path $Launcher -ErrorAction SilentlyContinue
  Write-Host "Entfernt: Aufgabe $TaskName. Umgebungsdatei und Cache bleiben erhalten."
  return
}

$node = (Get-Command node -ErrorAction Stop).Source
$version = [version](& $node --version).TrimStart('v')
if ($version -lt [version]'22.18.0') {
  throw "Node.js 22.18 oder neuer ist nötig, gefunden: $version"
}
if (-not (Test-Path (Join-Path $InstallDir 'src\main.ts'))) {
  throw "Kein Dienst unter $InstallDir gefunden (src\main.ts fehlt). Siehe docs\deploy\translator.md."
}

# Umgebungsdatei: Vorlage ohne Geheimnisse, Zugriff nur für SYSTEM und Administratoren.
$envDir = Split-Path $EnvFile -Parent
New-Item -ItemType Directory -Force -Path $envDir | Out-Null
if (-not (Test-Path $EnvFile)) {
  @(
    '# Umgebung des Übersetzungsdienstes. Leere Werte gelten als nicht gesetzt.',
    '# Ohne TRANSLATOR_BASE_URL und TRANSLATOR_MODEL ist die Übersetzung aus.',
    'KAVITA_UPSTREAM=http://localhost:5000',
    'TRANSLATOR_PROVIDER=openai-compatible',
    'TRANSLATOR_BASE_URL=',
    'TRANSLATOR_MODEL=',
    'TRANSLATOR_API_KEY=',
    'TRANSLATOR_DAILY_LIMIT=300',
    "TRANSLATOR_CACHE_DIR=$envDir\cache",
    'HOST=127.0.0.1',
    'PORT=8787'
  ) | Set-Content -Path $EnvFile -Encoding UTF8
  Write-Host "Vorlage angelegt: $EnvFile (bitte ausfüllen)."
}
& icacls.exe $EnvFile /inheritance:r /grant:r 'SYSTEM:(R)' 'BUILTIN\Administrators:(F)' | Out-Null

# Startskript: liest die Umgebungsdatei und startet Node. Es enthält keine Geheimnisse.
$launcherText = @'
param([string]$EnvFile, [string]$Node)
$ErrorActionPreference = 'Stop'
Get-Content -Path $EnvFile | ForEach-Object {
  $line = $_.Trim()
  if ($line -eq '' -or $line.StartsWith('#')) { return }
  $name, $value = $line -split '=', 2
  if ($name -and $null -ne $value) { [Environment]::SetEnvironmentVariable($name.Trim(), $value.Trim(), 'Process') }
}
[Environment]::SetEnvironmentVariable('NODE_ENV', 'production', 'Process')
Set-Location -Path $PSScriptRoot
& $Node 'src\main.ts'
exit $LASTEXITCODE
'@
Set-Content -Path $Launcher -Value $launcherText -Encoding UTF8

$shell = (Get-Command powershell.exe).Source
$argument = "-NoProfile -ExecutionPolicy Bypass -File `"$Launcher`" -EnvFile `"$EnvFile`" -Node `"$node`""
$action = New-ScheduledTaskAction -Execute $shell -Argument $argument -WorkingDirectory $InstallDir
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$taskPrincipal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -Principal $taskPrincipal -Description 'PageFliqqer Übersetzungsdienst (optional)' -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Host "Aufgabe $TaskName eingerichtet und gestartet."
Write-Host 'Prüfen: Invoke-WebRequest http://127.0.0.1:8787/translate/healthz'
Write-Host 'Caddy auf demselben Rechner: TRANSLATOR_UPSTREAM=http://127.0.0.1:8787 (siehe docs\deploy\translator.md).'
