<#
.SYNOPSIS
  Richtet die optionale automatische Aktualisierung als geplante Aufgabe ein (T-803).

.DESCRIPTION
  Standard ist die manuelle Aktualisierung. Dieses Skript schaltet die Automatik ausdrücklich ein; ohne den
  Aufruf passiert nichts von selbst. Die Aufgabe holt (pull-basiert) das neueste Release bzw. das neueste Image:

    -Target native   führt Update-Reader.ps1 aus (native Installation, Release-zip von GitHub)
    -Target docker   führt Update-Docker.ps1 aus (docker compose pull / up -d mit Rollback)

  Ein Fehlschlag lässt die laufende Version unverändert; das Ergebnis steht im Aufgabenverlauf und in
  <Base>\update.log (letzte Ausgabe).

  Private Repositories: GITHUB_TOKEN (nur Leserecht auf Inhalte, "Contents: Read-only") in
  C:\ProgramData\KavitaReader\update.env eintragen; die Datei ist nur für SYSTEM und Administratoren lesbar.
  Für private Container-Images zusätzlich einmalig "docker login ghcr.io" mit dem Konto, unter dem die
  Aufgabe läuft (siehe docs\deploy\README.md).

.PARAMETER Target       native (Standard) oder docker.
.PARAMETER Time         Uhrzeit des Laufs (HH:mm), Standard 04:00.
.PARAMETER DaysInterval Abstand in Tagen, Standard 1.
.PARAMETER RandomDelayMinutes  Zufällige Verzögerung bis zu dieser Dauer, Standard 60.
.PARAMETER ComposeDir   Nur docker: Ordner mit compose.yaml, Standard der Ordner deploy\docker neben diesem Skript.
.PARAMETER RunAsCurrentUser  Aufgabe unter dem aktuellen Benutzer statt SYSTEM ausführen (für Docker Desktop
                        nötig, wenn der Docker-Zugriff nur diesem Konto offensteht). Fragt nach dem Kennwort.
.PARAMETER SkipAttestation   Nur native: Herkunftsnachweis nicht prüfen (nur bewusst setzen).
.PARAMETER Unregister   Entfernt die Aufgabe wieder.

.EXAMPLE
  .\Register-UpdateTask.ps1                          täglich um 04:00 (native Installation)
  .\Register-UpdateTask.ps1 -Target docker -Time 03:30 -RunAsCurrentUser
  .\Register-UpdateTask.ps1 -Unregister
#>
[CmdletBinding()]
param(
  [ValidateSet('native', 'docker')][string]$Target = 'native',
  [string]$Base = 'C:\ProgramData\KavitaReader',
  [ValidatePattern('^([01]\d|2[0-3]):[0-5]\d$')][string]$Time = '04:00',
  [ValidateRange(1, 30)][int]$DaysInterval = 1,
  [ValidateRange(0, 720)][int]$RandomDelayMinutes = 60,
  [string]$ComposeDir,
  [switch]$RunAsCurrentUser,
  [switch]$SkipAttestation,
  [switch]$Unregister
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Reader-Common.ps1')
Assert-ReaderAdmin

$taskName = if ($Target -eq 'docker') { 'KavitaReaderUpdateDocker' } else { 'KavitaReaderUpdate' }

if ($Unregister) {
  if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    Write-Host "Aufgabe $taskName entfernt. Die Aktualisierung ist wieder manuell."
  } else {
    Write-Host "Aufgabe $taskName ist nicht eingerichtet."
  }
  return
}

New-Item -ItemType Directory -Force -Path $Base | Out-Null
$log = Join-Path $Base 'update.log'

# Die Aufgabe startet eine Windows-PowerShell, die das Skript ausführt und die Ausgabe in update.log schreibt
# (nur der letzte Lauf; überschrieben, damit die Datei nicht wächst). Das Skript selbst gibt keine Geheimnisse aus.
if ($Target -eq 'docker') {
  $script = Join-Path $PSScriptRoot 'Update-Docker.ps1'
  if (-not (Test-Path -LiteralPath $script)) { $script = Join-Path (Join-Path $Base 'bin') 'Update-Docker.ps1' }
  if (-not (Test-Path -LiteralPath $script)) { throw 'Update-Docker.ps1 nicht gefunden.' }
  if (-not $ComposeDir) { $ComposeDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'docker' }
  if (-not (Test-Path -LiteralPath (Join-Path $ComposeDir 'compose.yaml'))) { throw "compose.yaml nicht gefunden in $ComposeDir" }
  $inner = "& '$script' -ComposeDir '$ComposeDir'"
} else {
  $script = Join-Path (Join-Path $Base 'bin') 'Update-Reader.ps1'
  if (-not (Test-Path -LiteralPath $script)) { $script = Join-Path $PSScriptRoot 'Update-Reader.ps1' }
  if (-not (Test-Path -LiteralPath $script)) { throw 'Update-Reader.ps1 nicht gefunden; zuerst Install-Reader.ps1 ausführen.' }
  $inner = "& '$script' -Base '$Base'"
  if ($SkipAttestation) { $inner += ' -SkipAttestation' }
}
# Einfache Anführungszeichen im Befehl (die Aufgabe übergibt ihn in doppelten): Fehler im Skript sollen den
# Aufgabenverlauf als fehlgeschlagen zeigen, deshalb Stop, try/catch und ein ausdrücklicher Exit-Code.
$command = '$ErrorActionPreference = ''Stop''; try { ' + $inner + ' *>&1 | Out-File -LiteralPath ''' + $log + ''' -Encoding utf8; ' +
  'if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 0 } catch { ($_ | Out-String) | Out-File -LiteralPath ''' + $log + ''' -Append -Encoding utf8; exit 1 }'
$shell = (Get-Command powershell.exe).Source
$argument = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command `"$command`""

$action = New-ScheduledTaskAction -Execute $shell -Argument $argument
$at = [datetime]::ParseExact($Time, 'HH:mm', [Globalization.CultureInfo]::InvariantCulture)
$trigger = New-ScheduledTaskTrigger -Daily -DaysInterval $DaysInterval -At $at -RandomDelay (New-TimeSpan -Minutes $RandomDelayMinutes)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 45) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

$description = "PageFliqqer: automatische Aktualisierung ($Target). Ausschalten: Register-UpdateTask.ps1 -Unregister"
if ($RunAsCurrentUser) {
  $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  $credential = Get-Credential -UserName $user -Message 'Kennwort für die geplante Aufgabe (wird nur an die Aufgabenplanung übergeben)'
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
    -User $credential.UserName -Password $credential.GetNetworkCredential().Password -RunLevel Highest `
    -Description $description -Force | Out-Null
} else {
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
    -Principal $principal -Description $description -Force | Out-Null
}

Write-Host "Aufgabe $taskName eingerichtet: alle $DaysInterval Tag(e) um $Time (+ bis zu $RandomDelayMinutes min Streuung)."
Write-Host "Sofort ausführen: Start-ScheduledTask -TaskName $taskName      Ergebnis: Get-Content '$log'"
Write-Host 'Ausschalten: .\Register-UpdateTask.ps1 -Unregister' $(if ($Target -eq 'docker') { '-Target docker' })
