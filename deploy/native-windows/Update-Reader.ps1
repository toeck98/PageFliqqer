<#
.SYNOPSIS
  Aktualisiert die native Windows-Installation auf ein Release oder rollt zurück (T-802, T-803).

.DESCRIPTION
  Lädt das zip des neuesten Releases (GitHub-API), prüft Prüfsumme und Herkunftsnachweis, entpackt nach
  C:\ProgramData\KavitaReader\releases\<Version> und schaltet die Junction "current" um. Caddy liest bei jeder
  Anfrage über die Junction; ein Neustart des Dienstes ist nicht nötig. Die vorherige Version bleibt als Junction
  "previous" für -Rollback erhalten.

  Ein GitHub-Token (nur für private Repositories) steht als GITHUB_TOKEN in <Base>\update.env, nie auf der
  Kommandozeile. Dort kann auch READER_REPO (OWNER/REPO) und READER_KEEP_RELEASES stehen.

.PARAMETER Version
  Genau diese Version installieren (auch eine ältere), z. B. 1.0.0. Standard: das neueste Release.

.PARAMETER Check
  Nur prüfen. Exit-Code 0 = aktuell, 10 = Update verfügbar.

.PARAMETER Rollback
  Zur vorherigen Version zurückkehren.

.PARAMETER Archive
  Ein bereits geladenes Archiv pagefliqqer-web-<Version>.zip installieren (kein Abruf bei GitHub).

.PARAMETER SkipAttestation
  Herkunftsnachweis nicht prüfen. Nur bewusst setzen (siehe docs\deploy\windows-native.md).

.EXAMPLE
  .\Update-Reader.ps1
  .\Update-Reader.ps1 -Check
  .\Update-Reader.ps1 -Rollback
#>
[CmdletBinding()]
param(
  [string]$Base = 'C:\ProgramData\KavitaReader',
  [string]$Version,
  [string]$Repo,
  [int]$Keep = 0,
  [string]$Archive,
  [string]$Checksums,
  [switch]$Check,
  [switch]$Rollback,
  [switch]$SkipAttestation
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Reader-Common.ps1')
Assert-ReaderAdmin

if (-not (Test-Path -LiteralPath $Base -PathType Container)) { throw "$Base fehlt; zuerst Install-Reader.ps1 ausführen." }
if ($Version -and -not (Test-ReaderVersion $Version)) { throw "Ungültige Version: $Version (erwartet z. B. 1.0.0)" }

$settings = Read-ReaderEnvFile (Join-Path $Base 'update.env')
if (-not $Repo) { $Repo = if ($settings.ContainsKey('READER_REPO') -and $settings['READER_REPO']) { $settings['READER_REPO'] } else { $script:DefaultRepo } }
if (-not (Test-ReaderRepo $Repo)) { throw "Ungültiger Repository-Name: $Repo (erwartet OWNER/REPO)" }
if ($Keep -le 0) {
  $Keep = 3
  if ($settings.ContainsKey('READER_KEEP_RELEASES') -and $settings['READER_KEEP_RELEASES'] -match '^\d+$' -and [int]$settings['READER_KEEP_RELEASES'] -ge 1) {
    $Keep = [int]$settings['READER_KEEP_RELEASES']
  }
}
$token = ''
if ($settings.ContainsKey('GITHUB_TOKEN')) { $token = $settings['GITHUB_TOKEN'] }
elseif ($settings.ContainsKey('GH_TOKEN')) { $token = $settings['GH_TOKEN'] }
elseif ($env:GITHUB_TOKEN) { $token = $env:GITHUB_TOKEN }

# Nur ein Lauf gleichzeitig (benannter Mutex gilt systemweit).
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($false, 'Global\KavitaReaderUpdate', [ref]$createdNew)
if (-not $mutex.WaitOne(0)) { throw 'Ein anderer Lauf von Update-Reader.ps1 ist aktiv.' }

try {
  $current = Get-ReaderJunctionVersion $Base 'current'
  $previous = Get-ReaderJunctionVersion $Base 'previous'

  if ($Rollback) {
    if (-not $previous) { throw 'Keine vorherige Version vorhanden.' }
    $previousDir = Join-Path (Join-Path $Base 'releases') $previous
    if (-not (Test-Path -LiteralPath $previousDir -PathType Container)) { throw "Verzeichnis der vorherigen Version fehlt: releases\$previous" }
    $keepCurrent = if ($current) { $current } else { $previous }
    Set-ReaderJunction $Base 'previous' $keepCurrent
    Set-ReaderJunction $Base 'current' $previous
    Write-Host "Zurückgerollt: $current -> $previous"
    Write-Host 'Hinweis: Hat die neuere Version das Datenbankschema im Browser des Geräts angehoben, kann die ältere es nicht lesen. Hinweise zum Release prüfen (docs\deploy\windows-native.md).'
    return
  }

  $target = $Version
  if ($Check -and -not $Archive) {
    $release = Get-ReaderRelease -Repo $Repo -Version $Version -Token $token
    if ($release.tag_name -notmatch '^v\d') { throw 'Unerwarteter Tag in der Antwort von GitHub.' }
    $target = $release.tag_name.Substring(1)
    if (-not (Test-ReaderVersion $target)) { throw "Ungültige Version im Release: $target" }
    Write-Host "Installiert: $(if ($current) { $current } else { 'keine' }), Ziel: $target"
    if ($current -eq $target) { Write-Host 'Aktuell.'; exit 0 }
    Write-Host "Update verfügbar: $target"
    exit 10
  }

  $installed = Install-ReaderRelease -Base $Base -Repo $Repo -Token $token -Version $Version `
    -ArchivePath $Archive -SumsPath $Checksums -SkipAttestation:$SkipAttestation

  if ($current -eq $installed) {
    Write-Host "Version $installed ist bereits aktiv."
    return
  }
  if ($current) { Set-ReaderJunction $Base 'previous' $current }
  Set-ReaderJunction $Base 'current' $installed
  Write-Host "Aktiv: $installed (vorher: $(if ($current) { $current } else { 'keine' }))"
  Remove-ReaderOldReleases $Base $Keep
} finally {
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
