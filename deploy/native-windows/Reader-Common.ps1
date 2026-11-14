<#
.SYNOPSIS
  Gemeinsame Funktionen der nativen Windows-Installation (T-802, T-803). Wird von den anderen Skripten
  eingebunden (dot-sourcing) und nicht einzeln aufgerufen.

.DESCRIPTION
  Enthält: Einlesen der Umgebungsdateien, Abruf eines Releases von GitHub, Prüfung von Prüfsumme und
  Herkunftsnachweis, sicheres Entpacken, Umschalten der Verweise (Junctions) "current" und "previous".
  Der Auth Key eines Nutzers kommt hier nirgends vor. Ein GitHub-Token (nur private Repositories) steht in
  update.env und wird weder ausgegeben noch auf der Kommandozeile übergeben.
#>

Set-StrictMode -Version 2.0

# Windows PowerShell 5.1 verwendet ohne diese Zeile teils noch ältere TLS-Versionen.
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

$script:DefaultRepo = 'toeck98/PageFliqqer'
$script:GitHubApi = if ($env:GITHUB_API_URL) { $env:GITHUB_API_URL } else { 'https://api.github.com' }

function Assert-ReaderAdmin {
  $principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Bitte als Administrator ausführen.'
  }
}

function Test-ReaderVersion([string]$Version) {
  return [bool]($Version -match '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$')
}

function Test-ReaderRepo([string]$Repo) {
  return [bool]($Repo -match '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$')
}

# Liest NAME=Wert-Zeilen (Kommentare mit #) in eine Hashtable. Die Datei wird nie als Skript ausgeführt.
function Read-ReaderEnvFile([string]$Path) {
  $values = @{}
  if (-not (Test-Path -LiteralPath $Path)) { return $values }
  foreach ($raw in Get-Content -LiteralPath $Path -Encoding UTF8) {
    $line = $raw.Trim()
    if ($line -eq '' -or $line.StartsWith('#')) { continue }
    $parts = $line -split '=', 2
    if ($parts.Count -ne 2) { continue }
    $value = $parts[1].Trim()
    if ($value.Length -ge 2 -and $value.StartsWith('"') -and $value.EndsWith('"')) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    $values[$parts[0].Trim()] = $value
  }
  return $values
}

# Zugriff nur für SYSTEM und Administratoren (Dateien mit Token), optional mit Lesezugriff für ein weiteres Konto (SID).
function Protect-ReaderFile([string]$Path, [string]$ReadSid) {
  $grants = @('*S-1-5-18:(F)', '*S-1-5-32-544:(F)')
  if ($ReadSid) { $grants += "*${ReadSid}:(R)" }
  & icacls.exe $Path /inheritance:r /grant:r @grants | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Zugriffsrechte für $Path konnten nicht gesetzt werden." }
}

# ---- Verweise "current" und "previous" ---------------------------------------------------------------

function Get-ReaderJunctionVersion([string]$Base, [string]$Name) {
  $link = Join-Path $Base $Name
  $item = Get-Item -LiteralPath $link -Force -ErrorAction SilentlyContinue
  if (-not $item -or $item.LinkType -ne 'Junction') { return '' }
  $target = @($item.Target)[0]
  if (-not $target) { return '' }
  return (Split-Path -Leaf $target)
}

# Setzt eine Junction möglichst ohne Lücke: neue Junction unter anderem Namen anlegen, die alte entfernen
# (entfernt nur den Verweis, nicht den Inhalt) und die neue umbenennen. Windows kennt kein atomares Ersetzen;
# das Zeitfenster zwischen Löschen und Umbenennen liegt im Bereich von Millisekunden.
function Set-ReaderJunction([string]$Base, [string]$Name, [string]$Version) {
  $link = Join-Path $Base $Name
  $staging = "$link.new"
  $target = Join-Path (Join-Path $Base 'releases') $Version
  if (-not (Test-Path -LiteralPath $target -PathType Container)) { throw "Verzeichnis fehlt: $target" }
  if (Test-Path -LiteralPath $staging) { [IO.Directory]::Delete($staging) }
  New-Item -ItemType Junction -Path $staging -Target $target | Out-Null
  if (Test-Path -LiteralPath $link) { [IO.Directory]::Delete($link) }
  [IO.Directory]::Move($staging, $link)
}

# ---- GitHub ------------------------------------------------------------------------------------------

function Get-ReaderApiHeaders([string]$Token) {
  $headers = @{ 'User-Agent' = 'PageFliqqer-updater'; 'Accept' = 'application/vnd.github+json' }
  if ($Token) { $headers['Authorization'] = "Bearer $Token" }
  return $headers
}

# Liefert das Release-Objekt (neuestes oder eine bestimmte Version).
function Get-ReaderRelease([string]$Repo, [string]$Version, [string]$Token) {
  $url = if ($Version) { "$script:GitHubApi/repos/$Repo/releases/tags/v$Version" } else { "$script:GitHubApi/repos/$Repo/releases/latest" }
  try {
    return Invoke-RestMethod -Uri $url -Headers (Get-ReaderApiHeaders $Token) -Method Get
  } catch {
    throw "Release nicht abrufbar ($url). Private Repositories brauchen GITHUB_TOKEN in update.env. Ursache: $($_.Exception.Message)"
  }
}

# Lädt ein Release-Asset. Der Token geht nur an die API; auf die Weiterleitung zum Speicher (signierte Adresse)
# wird er nicht mitgeschickt, und nur HTTPS ist als Ziel erlaubt.
function Save-ReaderAsset([string]$Url, [string]$Token, [string]$OutFile) {
  Add-Type -AssemblyName System.Net.Http
  $handler = New-Object System.Net.Http.HttpClientHandler
  $handler.AllowAutoRedirect = $false
  $client = New-Object System.Net.Http.HttpClient($handler)
  $client.Timeout = [TimeSpan]::FromMinutes(15)
  $response = $null
  try {
    $request = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Get, $Url)
    [void]$request.Headers.UserAgent.ParseAdd('PageFliqqer-updater')
    [void]$request.Headers.Accept.ParseAdd('application/octet-stream')
    if ($Token) { $request.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $Token) }
    $response = $client.SendAsync($request, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
    $hops = 0
    while ([int]$response.StatusCode -ge 300 -and [int]$response.StatusCode -lt 400) {
      $hops++
      if ($hops -gt 5) { throw 'Zu viele Weiterleitungen.' }
      $location = $response.Headers.Location
      if (-not $location) { throw 'Weiterleitung ohne Ziel.' }
      if (-not $location.IsAbsoluteUri) { $location = New-Object System.Uri((New-Object System.Uri($Url)), $location) }
      if ($location.Scheme -ne 'https') { throw 'Weiterleitung auf ein unverschlüsseltes Ziel abgewiesen.' }
      $response.Dispose()
      $next = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Get, $location)
      [void]$next.Headers.UserAgent.ParseAdd('PageFliqqer-updater')
      $response = $client.SendAsync($next, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
    }
    if (-not $response.IsSuccessStatusCode) { throw "Download fehlgeschlagen: HTTP $([int]$response.StatusCode)" }
    $source = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
    $sink = [IO.File]::Create($OutFile)
    try { $source.CopyTo($sink) } finally { $sink.Dispose(); $source.Dispose() }
  } finally {
    if ($response) { $response.Dispose() }
    $client.Dispose()
  }
}

# Prüft SHA-256 gegen eine SHA256SUMS-Datei (Zeilen "<hash>  <name>").
function Test-ReaderChecksum([string]$File, [string]$SumsFile) {
  $name = Split-Path -Leaf $File
  $expected = $null
  foreach ($line in Get-Content -LiteralPath $SumsFile) {
    $parts = $line.Trim() -split '\s+', 2
    if ($parts.Count -eq 2 -and $parts[1].TrimStart('*') -eq $name) { $expected = $parts[0]; break }
  }
  if (-not $expected) { throw "SHA256SUMS enthält keinen Eintrag für $name." }
  $actual = (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash
  if ($actual -ne $expected.ToUpperInvariant()) { throw "Prüfsumme stimmt nicht überein ($name)." }
}

# Prüft den Herkunftsnachweis (Sigstore) mit der GitHub CLI: Das Archiv muss vom Workflow release.yml gebaut sein.
function Test-ReaderAttestation([string]$File, [string]$Repo, [string]$Token) {
  $gh = Get-Command gh -ErrorAction SilentlyContinue
  if (-not $gh) {
    throw 'Die GitHub CLI (gh) fehlt, der Herkunftsnachweis lässt sich nicht prüfen. gh installieren (winget install GitHub.cli) oder bewusst -SkipAttestation setzen.'
  }
  $previous = $env:GH_TOKEN
  try {
    if ($Token) { $env:GH_TOKEN = $Token }
    & $gh.Source attestation verify $File --repo $Repo --signer-workflow "$Repo/.github/workflows/release.yml" | Out-Null
    if ($LASTEXITCODE -ne 0) {
      throw 'Herkunftsnachweis ungültig oder nicht prüfbar. gh braucht eine Anmeldung (gh auth login) oder GH_TOKEN in update.env.'
    }
  } finally {
    $env:GH_TOKEN = $previous
  }
}

# Entpackt ein zip in ein leeres Verzeichnis. Einträge, die aus dem Zielordner herausführen, werden abgewiesen.
function Expand-ReaderZip([string]$ZipPath, [string]$Destination) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $root = [IO.Path]::GetFullPath($Destination).TrimEnd('\') + '\'
  $zip = [IO.Compression.ZipFile]::OpenRead($ZipPath)
  try {
    foreach ($entry in $zip.Entries) {
      $target = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $entry.FullName))
      if (-not $target.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Archiv enthält unzulässigen Pfad: $($entry.FullName)"
      }
      if ($entry.FullName.EndsWith('/') -or $entry.FullName.EndsWith('\')) {
        [void][IO.Directory]::CreateDirectory($target)
        continue
      }
      [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
      [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $true)
    }
  } finally {
    $zip.Dispose()
  }
}

# Lädt und prüft das Archiv einer Version und legt es unter releases\<Version> ab. Gibt die Version zurück.
function Install-ReaderRelease {
  param(
    [string]$Base, [string]$Repo, [string]$Token, [string]$Version,
    [string]$ArchivePath, [string]$SumsPath, [switch]$SkipAttestation
  )
  $releases = Join-Path $Base 'releases'
  New-Item -ItemType Directory -Force -Path $releases | Out-Null
  $work = Join-Path $Base ('.tmp-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $work | Out-Null
  try {
    if ($ArchivePath) {
      if (-not (Test-Path -LiteralPath $ArchivePath)) { throw "Archiv nicht gefunden: $ArchivePath" }
      $file = (Resolve-Path -LiteralPath $ArchivePath).Path
      if ((Split-Path -Leaf $file) -notmatch '^pagefliqqer-web-(.+)\.zip$') { throw 'Dateiname muss pagefliqqer-web-<Version>.zip lauten.' }
      $Version = $Matches[1]
      if (-not (Test-ReaderVersion $Version)) { throw "Ungültige Version im Dateinamen: $Version" }
      if (-not $SumsPath) {
        $neighbour = Join-Path (Split-Path -Parent $file) 'SHA256SUMS'
        if (Test-Path -LiteralPath $neighbour) { $SumsPath = $neighbour }
      }
    } else {
      $release = Get-ReaderRelease -Repo $Repo -Version $Version -Token $Token
      if ($release.tag_name -notmatch '^v\d') { throw 'Unerwarteter Tag in der Antwort von GitHub.' }
      $Version = $release.tag_name.Substring(1)
      if (-not (Test-ReaderVersion $Version)) { throw "Ungültige Version im Release: $Version" }
    }

    $target = Join-Path $releases $Version
    if (Test-Path -LiteralPath $target -PathType Container) {
      return $Version   # schon vorhanden (Verzeichnis entsteht erst nach erfolgreicher Prüfung)
    }

    $assetName = "pagefliqqer-web-$Version.zip"
    if (-not $ArchivePath) {
      $asset = @($release.assets | Where-Object { $_.name -eq $assetName })[0]
      $sums = @($release.assets | Where-Object { $_.name -eq 'SHA256SUMS' })[0]
      if (-not $asset) { throw "Das Release enthält $assetName nicht." }
      if (-not $sums) { throw 'Das Release enthält SHA256SUMS nicht.' }
      Write-Host "Lade $assetName"
      $file = Join-Path $work $assetName
      Save-ReaderAsset -Url $asset.url -Token $Token -OutFile $file
      $SumsPath = Join-Path $work 'SHA256SUMS'
      Save-ReaderAsset -Url $sums.url -Token $Token -OutFile $SumsPath
    }

    if ($SumsPath) {
      Test-ReaderChecksum -File $file -SumsFile $SumsPath
      Write-Host 'Prüfsumme in Ordnung.'
    } else {
      Write-Warning 'Keine SHA256SUMS angegeben; Integrität nur über den Herkunftsnachweis geprüft.'
    }

    if ($SkipAttestation) {
      Write-Warning 'Herkunftsnachweis wird übersprungen (-SkipAttestation).'
    } else {
      Test-ReaderAttestation -File $file -Repo $Repo -Token $Token
      Write-Host 'Herkunftsnachweis in Ordnung.'
    }

    $stage = Join-Path $work 'stage'
    New-Item -ItemType Directory -Path $stage | Out-Null
    Expand-ReaderZip -ZipPath $file -Destination $stage
    foreach ($required in @('200.html', 'service-worker.js', 'manifest.webmanifest', '_app\version.json')) {
      if (-not (Test-Path -LiteralPath (Join-Path $stage $required) -PathType Leaf)) { throw "Archiv unvollständig: $required fehlt." }
    }
    [IO.Directory]::Move($stage, $target)
    Write-Host "Entpackt nach releases\$Version"
    return $Version
  } finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# Behält die neuesten $Keep Versionen; "current" und "previous" bleiben immer.
function Remove-ReaderOldReleases([string]$Base, [int]$Keep) {
  $current = Get-ReaderJunctionVersion $Base 'current'
  $previous = Get-ReaderJunctionVersion $Base 'previous'
  $dirs = Get-ChildItem -LiteralPath (Join-Path $Base 'releases') -Directory |
    Where-Object { Test-ReaderVersion $_.Name } |
    Sort-Object { [version](($_.Name -split '-', 2)[0]) } -Descending
  $kept = 0
  foreach ($dir in $dirs) {
    if ($dir.Name -eq $current -or $dir.Name -eq $previous) { continue }
    $kept++
    if ($kept -gt $Keep) {
      Remove-Item -LiteralPath $dir.FullName -Recurse -Force
      Write-Host "Entfernt: releases\$($dir.Name)"
    }
  }
}
