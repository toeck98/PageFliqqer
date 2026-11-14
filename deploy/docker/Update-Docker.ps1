<#
.SYNOPSIS
  Aktualisiert die Docker-Installation (Docker Desktop, Windows) auf das neueste Image und rollt bei einem
  Fehlstart zurück (T-803). Gegenstück zu update.sh.

.DESCRIPTION
  Ablauf: Image-Stände merken, "docker compose pull", bei neuem Image "docker compose up -d", warten bis der
  Reader laut Gesundheitsprüfung "healthy" meldet. Wird er es nicht, setzt das Skript die alten Images wieder in
  Kraft (docker tag + up -d) und beendet sich mit Fehler. Danach wird das alte Image entfernt.

  Standard ist die manuelle Aktualisierung; automatisch läuft das Skript nur, wenn Register-UpdateTask.ps1
  -Target docker ausgeführt wurde. Das Skript liest keine Geheimnisse und gibt keine aus. Private Images:
  einmalig "docker login ghcr.io" (Token mit read:packages) mit dem Konto, unter dem das Skript läuft.

.PARAMETER ComposeDir  Ordner mit compose.yaml und .env. Standard: der Ordner dieses Skripts.
.PARAMETER Profile     Zusätzliche Compose-Profile, z. B. translate.

.EXAMPLE
  .\Update-Docker.ps1
  .\Update-Docker.ps1 -Profile translate
#>
[CmdletBinding()]
param(
  [string]$ComposeDir = $PSScriptRoot,
  [string[]]$Profile = @()
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'docker fehlt.' }
& docker compose version *> $null
if ($LASTEXITCODE -ne 0) { throw 'Das Compose-Plugin fehlt (docker compose version).' }
if (-not (Test-Path -LiteralPath (Join-Path $ComposeDir 'compose.yaml'))) { throw "compose.yaml nicht gefunden in $ComposeDir" }
if (-not (Test-Path -LiteralPath (Join-Path $ComposeDir '.env'))) { throw '.env fehlt (Copy-Item .env.example .env und ausfüllen).' }

$profileArgs = @()
foreach ($p in $Profile) { $profileArgs += @('--profile', $p) }

function Invoke-Compose {
  # Gibt die Ausgabe zurück; bricht bei einem Fehler des Befehls ab.
  $output = & docker compose --project-directory $ComposeDir -f (Join-Path $ComposeDir 'compose.yaml') @profileArgs @args
  if ($LASTEXITCODE -ne 0) { throw "docker compose $($args -join ' ') ist fehlgeschlagen (Exit-Code $LASTEXITCODE)." }
  return $output
}

# Nur ein Lauf gleichzeitig.
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($false, 'Global\KavitaReaderDockerUpdate', [ref]$createdNew)
if (-not $mutex.WaitOne(0)) { throw 'Ein anderer Lauf von Update-Docker.ps1 ist aktiv.' }

try {
  # Stand vor dem Update: je laufendem Container Dienst, Image-Referenz und Image-ID.
  $before = @{}
  foreach ($cid in @(Invoke-Compose ps -q)) {
    if (-not $cid) { continue }
    $service = (& docker inspect --format '{{ index .Config.Labels "com.docker.compose.service" }}' $cid).Trim()
    $before[$service] = @{
      Ref = (& docker inspect --format '{{ .Config.Image }}' $cid).Trim()
      Id  = (& docker inspect --format '{{ .Image }}' $cid).Trim()
    }
  }
  if ($before.Count -eq 0) { Write-Host 'Es läuft noch nichts; das Update startet den Dienst mit dem neuesten Image.' }

  Write-Host 'Lade neue Images'
  Invoke-Compose pull --quiet | Out-Null

  $changed = $false
  foreach ($service in $before.Keys) {
    $new = (& docker image inspect --format '{{ .Id }}' $before[$service].Ref 2>$null)
    if ($LASTEXITCODE -eq 0 -and $new -and $new.Trim() -ne $before[$service].Id) {
      $changed = $true
      Write-Host "Neues Image für ${service}: $($before[$service].Ref)"
    }
  }
  if (-not $changed -and $before.Count -gt 0) { Write-Host 'Bereits aktuell.'; return }

  Invoke-Compose up -d --remove-orphans | Out-Null

  # Auf "healthy" warten (Gesundheitsprüfung des Reader-Images, Start bis 10 s + 3 Versuche à 30 s).
  $status = 'starting'
  $readerCid = (@(Invoke-Compose ps -q reader) | Select-Object -First 1)
  if ($readerCid) {
    for ($i = 0; $i -lt 45; $i++) {
      $status = (& docker inspect --format '{{ if .State.Health }}{{ .State.Health.Status }}{{ else }}{{ .State.Status }}{{ end }}' $readerCid 2>$null)
      if ($LASTEXITCODE -ne 0) { $status = 'gone' }
      $status = "$status".Trim()
      if ($status -in 'healthy', 'running', 'unhealthy', 'exited', 'dead', 'gone') { break }
      Start-Sleep -Seconds 2
    }
  }

  if ($status -in 'healthy', 'running') {
    Write-Host "Update erfolgreich (Reader: $status)"
    foreach ($service in $before.Keys) { & docker image rm $before[$service].Id *> $null }   # schlägt fehl, solange noch in Benutzung
    $global:LASTEXITCODE = 0
  } else {
    Write-Warning "Reader meldet '$status'; rolle auf die vorherigen Images zurück."
    foreach ($service in $before.Keys) { & docker image tag $before[$service].Id $before[$service].Ref }
    Invoke-Compose up -d --remove-orphans | Out-Null
    throw 'Update zurückgerollt. Ursache prüfen: docker compose logs reader'
  }
} finally {
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
