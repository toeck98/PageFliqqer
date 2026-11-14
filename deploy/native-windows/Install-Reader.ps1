<#
.SYNOPSIS
  Installiert PageFliqqer ohne Container unter Windows 11 oder Windows Server (T-802).

.DESCRIPTION
  Als Administrator aus einem Checkout des Repositories (oder des Quellarchivs eines Releases) ausführen:

    .\deploy\native-windows\Install-Reader.ps1 -Domain reader.example.org -KavitaUpstream http://localhost:5000

  Das Skript
    1. legt C:\ProgramData\KavitaReader mit den Ordnern bin, releases, config und data an,
    2. lädt Caddy (zip der Caddy-Releases, Prüfsumme SHA-512 aus der Prüfsummendatei des Releases),
    3. lädt das neueste Release der App (zip), prüft Prüfsumme und Herkunftsnachweis und setzt die Junction "current",
    4. erzeugt reader.env (nur beim ersten Lauf), die Caddy-Bausteine und caddy.env,
    5. richtet Caddy als Windows-Dienst "KavitaReader" ein (Start automatisch, Neustart bei Fehlern, Konto LocalService),
    6. öffnet in der Windows-Firewall TCP 80 und 443 sowie UDP 443 (HTTP/3) für caddy.exe.

  Es ist wiederholbar: Vorhandene Einstellungen in reader.env bleiben unverändert. Die automatische
  Aktualisierung wird nicht eingerichtet (siehe Register-UpdateTask.ps1).

.PARAMETER Domain          Öffentlicher Hostname der App (READER_DOMAIN).
.PARAMETER KavitaUpstream  Adresse von Kavita aus Sicht dieses Rechners (KAVITA_UPSTREAM).
.PARAMETER TlsMode         acme-http (Standard) | acme-dns | internal | off
.PARAMETER Email           Kontaktadresse für Let's Encrypt (ACME_EMAIL), optional.
.PARAMETER Repo            Quelle der Releases, Standard toeck98/PageFliqqer.
.PARAMETER Version         Bestimmte Version statt der neuesten.
.PARAMETER Archive         Bereits geladenes Archiv pagefliqqer-web-<Version>.zip verwenden.
.PARAMETER CaddyVersion    Zu ladende Caddy-Version (Standard: die des Docker-Images, deploy/docker/Dockerfile).
.PARAMETER CaddyExe        Vorhandene caddy.exe verwenden statt zu laden (z. B. mit DNS-Modul gebaut).
.PARAMETER SkipAttestation Herkunftsnachweis der App nicht prüfen (nur bewusst setzen).
#>
[CmdletBinding()]
param(
  [string]$Base = 'C:\ProgramData\KavitaReader',
  [string]$Domain,
  [string]$KavitaUpstream,
  [ValidateSet('acme-http', 'acme-dns', 'internal', 'off')][string]$TlsMode = 'acme-http',
  [string]$Email,
  [string]$Repo,
  [string]$Version,
  [string]$Archive,
  [string]$CaddyVersion = '2.11.9',
  [string]$CaddyExe,
  [switch]$SkipAttestation
)

$ErrorActionPreference = 'Stop'
$ServiceName = 'KavitaReader'
$here = $PSScriptRoot
. (Join-Path $here 'Reader-Common.ps1')
Assert-ReaderAdmin

foreach ($f in @('Caddyfile', 'Reader-Common.ps1', 'Update-Reader.ps1', 'New-ReaderConfig.ps1', 'New-OpdsRoutes.ps1', 'Register-UpdateTask.ps1')) {
  if (-not (Test-Path -LiteralPath (Join-Path $here $f))) { throw "$f fehlt; das Skript muss in einem vollständigen Checkout von deploy\native-windows liegen." }
}
if ($Repo -and -not (Test-ReaderRepo $Repo)) { throw "Ungültiger Repository-Name: $Repo (erwartet OWNER/REPO)" }
if ($CaddyVersion -notmatch '^\d+\.\d+\.\d+$') { throw "Ungültige Caddy-Version: $CaddyVersion" }

# ---- 1. Ordner -------------------------------------------------------------------------------------
foreach ($sub in @('bin', 'releases', 'config', 'data')) { New-Item -ItemType Directory -Force -Path (Join-Path $Base $sub) | Out-Null }
$localService = '*S-1-5-19'   # NT AUTHORITY\LocalService, unabhängig von der Systemsprache
& icacls.exe $Base /grant "${localService}:(OI)(CI)(RX)" | Out-Null
& icacls.exe (Join-Path $Base 'data') /grant "${localService}:(OI)(CI)(M)" | Out-Null

# ---- 2. Skripte kopieren ---------------------------------------------------------------------------
$bin = Join-Path $Base 'bin'
foreach ($f in @('Reader-Common.ps1', 'Update-Reader.ps1', 'New-ReaderConfig.ps1', 'New-OpdsRoutes.ps1', 'Register-UpdateTask.ps1', 'Update-Docker.ps1')) {
  $source = Join-Path $here $f
  if (Test-Path -LiteralPath $source) { Copy-Item -LiteralPath $source -Destination $bin -Force }
}
$dockerUpdater = Join-Path (Join-Path (Split-Path -Parent $here) 'docker') 'Update-Docker.ps1'
if (Test-Path -LiteralPath $dockerUpdater) { Copy-Item -LiteralPath $dockerUpdater -Destination $bin -Force }
Copy-Item -LiteralPath (Join-Path $here 'Caddyfile') -Destination (Join-Path $Base 'Caddyfile') -Force

# ---- 3. Caddy --------------------------------------------------------------------------------------
$caddyTarget = Join-Path $bin 'caddy.exe'
if ($CaddyExe) {
  if (-not (Test-Path -LiteralPath $CaddyExe -PathType Leaf)) { throw "caddy.exe nicht gefunden: $CaddyExe" }
  # Ein laufender Dienst hält die Datei offen.
  $existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
  if ($existing -and $existing.Status -ne 'Stopped') { Stop-Service -Name $ServiceName -Force }
  Copy-Item -LiteralPath $CaddyExe -Destination $caddyTarget -Force
} elseif (-not (Test-Path -LiteralPath $caddyTarget)) {
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'amd64' }
  $zipName = "caddy_${CaddyVersion}_windows_${arch}.zip"
  $sumsName = "caddy_${CaddyVersion}_checksums.txt"
  $baseUrl = "https://github.com/caddyserver/caddy/releases/download/v$CaddyVersion"
  $tmp = Join-Path $Base ('.tmp-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    Write-Host "Lade Caddy $CaddyVersion ($arch)"
    Invoke-WebRequest -Uri "$baseUrl/$zipName" -OutFile (Join-Path $tmp $zipName) -UseBasicParsing
    Invoke-WebRequest -Uri "$baseUrl/$sumsName" -OutFile (Join-Path $tmp $sumsName) -UseBasicParsing
    # Die Prüfsummendatei der Caddy-Releases enthält SHA-512 ("<hash>  <Dateiname>").
    $expected = $null
    foreach ($line in Get-Content -LiteralPath (Join-Path $tmp $sumsName)) {
      $parts = $line.Trim() -split '\s+', 2
      if ($parts.Count -eq 2 -and $parts[1].TrimStart('*') -eq $zipName) { $expected = $parts[0]; break }
    }
    if (-not $expected) { throw "Prüfsummendatei enthält keinen Eintrag für $zipName." }
    $actual = (Get-FileHash -LiteralPath (Join-Path $tmp $zipName) -Algorithm SHA512).Hash
    if ($actual -ne $expected.ToUpperInvariant()) { throw "Prüfsumme von $zipName stimmt nicht überein." }
    Expand-ReaderZip -ZipPath (Join-Path $tmp $zipName) -Destination (Join-Path $tmp 'x')
    $exe = Join-Path (Join-Path $tmp 'x') 'caddy.exe'
    if (-not (Test-Path -LiteralPath $exe)) { throw 'caddy.exe fehlt im Caddy-Archiv.' }
    Copy-Item -LiteralPath $exe -Destination $caddyTarget -Force
  } finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}
Write-Host ("Caddy: " + (& $caddyTarget version))

# ---- 4. Einstellungen ------------------------------------------------------------------------------
$envFile = Join-Path $Base 'reader.env'
if (-not (Test-Path -LiteralPath $envFile)) {
  @(
    '# Einstellungen der nativen Installation (T-802). Nach Änderungen:',
    '#   & "C:\ProgramData\KavitaReader\bin\New-ReaderConfig.ps1"; Restart-Service KavitaReader',
    '# Auth Keys der Nutzer stehen hier nie; sie liegen nur auf dem Gerät.',
    '',
    '# Öffentlicher Hostname der App (eigene Subdomain, nicht unter einem Unterpfad der Kavita-Domain). Bei TLS_MODE=off egal.',
    "READER_DOMAIN=$Domain",
    '',
    '# Adresse von Kavita aus Sicht dieses Rechners, z. B. http://localhost:5000',
    "KAVITA_UPSTREAM=$KavitaUpstream",
    '',
    '# acme-http (Standard) | acme-dns | internal | off',
    "TLS_MODE=$TlsMode",
    '',
    "# Kontaktadresse für Let's Encrypt, optional",
    "ACME_EMAIL=$Email",
    '',
    '# Nur für TLS_MODE=acme-dns (caddy.exe mit DNS-Modul nötig, siehe docs\deploy\windows-native.md)',
    'ACME_DNS_PROVIDER=',
    'ACME_DNS_API_TOKEN=',
    '',
    '# Übersetzungsdienst (optional): leer = aus. Mit install-translator.ps1: http://127.0.0.1:8787',
    'TRANSLATOR_UPSTREAM=',
    '',
    '# OPDS-Quellen (optional, siehe docs\deploy\opds.md): on = Kavitas OPDS-Server unter /opds/kavita/ freigeben.',
    'OPDS_KAVITA=off',
    '# Weitere OPDS-Server: name=Adresse, durch Komma getrennt, z. B. calibre|Calibre-Web=http://127.0.0.1:8083',
    'OPDS_UPSTREAMS='
  ) | Set-Content -LiteralPath $envFile -Encoding UTF8
  Write-Host "Einstellungen angelegt: $envFile"
} else {
  Write-Host "Vorhandene Einstellungen bleiben unverändert: $envFile"
  if ($Domain -or $KavitaUpstream -or $Email) { Write-Host "Hinweis: -Domain, -KavitaUpstream, -TlsMode und -Email wirken nur beim ersten Anlegen; bitte $envFile bearbeiten." }
}
Protect-ReaderFile -Path $envFile

if ($Repo) {
  $updateEnv = Join-Path $Base 'update.env'
  $kept = @()
  if (Test-Path -LiteralPath $updateEnv) { $kept = @(Get-Content -LiteralPath $updateEnv -Encoding UTF8 | Where-Object { $_ -notmatch '^\s*READER_REPO=' }) }
  ($kept + "READER_REPO=$Repo") | Set-Content -LiteralPath $updateEnv -Encoding UTF8
  Protect-ReaderFile -Path $updateEnv
}

# ---- 5. Release holen ------------------------------------------------------------------------------
$updateArgs = @{ Base = $Base }
if ($Repo) { $updateArgs['Repo'] = $Repo }
if ($Version) { $updateArgs['Version'] = $Version }
if ($Archive) { $updateArgs['Archive'] = $Archive }
if ($SkipAttestation) { $updateArgs['SkipAttestation'] = $true }
& (Join-Path $here 'Update-Reader.ps1') @updateArgs

# ---- 6. Konfiguration, Dienst, Firewall --------------------------------------------------------------
try {
  & (Join-Path $here 'New-ReaderConfig.ps1') -Base $Base
} catch {
  Write-Warning $_.Exception.Message
  Write-Host ''
  Write-Host 'Die App ist installiert, die Einstellungen sind aber unvollständig oder ungültig.'
  Write-Host "$envFile ausfüllen und danach erneut Install-Reader.ps1 ausführen."
  exit 1
}

$binaryPath = "`"$caddyTarget`" run --config `"$(Join-Path $Base 'Caddyfile')`" --adapter caddyfile --envfile `"$(Join-Path $Base 'caddy.env')`""
$service = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if (-not $service) {
  New-Service -Name $ServiceName -BinaryPathName $binaryPath -DisplayName 'Kavita Reader (Caddy)' `
    -Description 'PageFliqqer: liefert die Web-App aus und leitet freigegebene Kavita-Pfade weiter.' -StartupType Automatic | Out-Null
} else {
  if ($service.Status -ne 'Stopped') { Stop-Service -Name $ServiceName -Force }
  # Über die Registrierung statt sc.exe: Windows PowerShell 5.1 gibt Anführungszeichen an native Programme fehlerhaft weiter.
  Set-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Services\$ServiceName" -Name ImagePath -Value $binaryPath
}
# Konto mit geringen Rechten statt SYSTEM; Neustart nach Fehlern (5 s, 5 s, 30 s), Zähler nach einem Tag zurücksetzen.
& sc.exe config $ServiceName obj= 'NT AUTHORITY\LocalService' | Out-Null
& sc.exe failure $ServiceName reset= 86400 actions= restart/5000/restart/5000/restart/30000 | Out-Null
& sc.exe config $ServiceName start= delayed-auto | Out-Null

foreach ($name in @('KavitaReader HTTP/HTTPS (TCP)', 'KavitaReader HTTP/3 (UDP)')) {
  if (Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue) { Remove-NetFirewallRule -DisplayName $name }
}
New-NetFirewallRule -DisplayName 'KavitaReader HTTP/HTTPS (TCP)' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 80, 443 -Program $caddyTarget | Out-Null
New-NetFirewallRule -DisplayName 'KavitaReader HTTP/3 (UDP)' -Direction Inbound -Action Allow -Protocol UDP -LocalPort 443 -Program $caddyTarget | Out-Null

Start-Service -Name $ServiceName
$deadline = (Get-Date).AddSeconds(30)
while ((Get-Service -Name $ServiceName).Status -ne 'Running' -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 1 }
if ((Get-Service -Name $ServiceName).Status -ne 'Running') {
  throw "Der Dienst $ServiceName läuft nicht. Ereignisanzeige (Anwendung/System) prüfen und docs\deploy\windows-native.md, Abschnitt Fehlersuche, lesen."
}

Write-Host ''
Write-Host "Fertig. Dienst $ServiceName läuft (Start: automatisch, verzögert)."
Write-Host 'Prüfen: Invoke-WebRequest https://<READER_DOMAIN>/ -UseBasicParsing   (Status 200, gültiges Zertifikat)'
Write-Host 'Automatische Updates sind aus. Einschalten: & "C:\ProgramData\KavitaReader\bin\Register-UpdateTask.ps1"'
