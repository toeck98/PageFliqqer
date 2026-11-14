<#
.SYNOPSIS
  Erzeugt aus reader.env die Caddy-Bausteine der nativen Windows-Installation und prüft sie (T-802).

.DESCRIPTION
  Entspricht dem, was im Container entrypoint.sh tut. Ausgabe:
    <Base>\config\global.caddy, tls.caddy, translate.caddy, opds.caddy   Bausteine, die das Caddyfile einbindet
    <Base>\config\opds-index.json                             Quellenliste für /opds/index.json (New-OpdsRoutes.ps1)
    <Base>\caddy.env                                          Umgebung des Dienstes (caddy run --envfile)

  Nach einer Änderung an reader.env: .\New-ReaderConfig.ps1; Restart-Service KavitaReader
  (Umgebungsvariablen liest Caddy nur beim Start).

.PARAMETER Base
  Standard: C:\ProgramData\KavitaReader
#>
[CmdletBinding()]
param([string]$Base = 'C:\ProgramData\KavitaReader')

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Reader-Common.ps1')
Assert-ReaderAdmin

$envPath = Join-Path $Base 'reader.env'
if (-not (Test-Path -LiteralPath $envPath)) { throw "$envPath fehlt." }
$cfg = Read-ReaderEnvFile $envPath

function Get-Setting([string]$Name, [string]$Default = '') {
  if ($cfg.ContainsKey($Name) -and $cfg[$Name]) { return $cfg[$Name] }
  return $Default
}

$domain = Get-Setting 'READER_DOMAIN'
$upstream = Get-Setting 'KAVITA_UPSTREAM'
$tlsMode = Get-Setting 'TLS_MODE' 'acme-http'
$email = Get-Setting 'ACME_EMAIL'
$translator = Get-Setting 'TRANSLATOR_UPSTREAM'
$dnsProvider = Get-Setting 'ACME_DNS_PROVIDER'
$dnsToken = Get-Setting 'ACME_DNS_API_TOKEN'
$opdsKavita = Get-Setting 'OPDS_KAVITA' 'off'
$opdsUpstreams = Get-Setting 'OPDS_UPSTREAMS'

# Werte landen in Caddy-Konfiguration: nur unverfängliche Zeichen zulassen.
$urlPattern = '^https?://[\w.:\[\]-]+(/[\w.~/%-]*)?$'
if (-not $upstream) { throw 'KAVITA_UPSTREAM fehlt (z. B. http://127.0.0.1:5000).' }
if ($upstream -notmatch $urlPattern) { throw 'KAVITA_UPSTREAM enthält unzulässige Zeichen.' }
if ($translator -and $translator -notmatch $urlPattern) { throw 'TRANSLATOR_UPSTREAM enthält unzulässige Zeichen.' }
if ($email -and $email -notmatch '^[\w.%+-]+@[\w.-]+$') { throw 'ACME_EMAIL enthält unzulässige Zeichen.' }

switch ($tlsMode) {
  'off' { $siteAddress = ':80' }
  { $_ -in 'acme-http', 'acme-dns', 'internal' } {
    if (-not $domain) { throw 'READER_DOMAIN fehlt (öffentlicher Hostname der App).' }
    if ($domain -notmatch '^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$') { throw 'READER_DOMAIN enthält unzulässige Zeichen.' }
    $siteAddress = $domain
  }
  default { throw "Unbekannter TLS_MODE '$tlsMode' (erlaubt: acme-http, acme-dns, internal, off)." }
}
if ($tlsMode -eq 'acme-dns') {
  if (-not $dnsProvider) { throw 'ACME_DNS_PROVIDER fehlt (Name des Caddy-DNS-Moduls, z. B. cloudflare).' }
  if (-not $dnsToken) { throw 'ACME_DNS_API_TOKEN fehlt.' }
  if ($dnsProvider -notmatch '^[a-z0-9_]+$') { throw 'ACME_DNS_PROVIDER enthält unzulässige Zeichen.' }
}

$configDir = Join-Path $Base 'config'
New-Item -ItemType Directory -Force -Path $configDir | Out-Null
$utf8 = New-Object System.Text.UTF8Encoding($false)   # ohne BOM: Caddy erwartet reinen UTF-8-Text

function Write-Text([string]$Path, [string]$Text) {
  [IO.File]::WriteAllText($Path, $Text.Replace("`r`n", "`n"), $utf8)
}

if ($email -and $tlsMode -ne 'off') { Write-Text (Join-Path $configDir 'global.caddy') "email $email`n" }
else { Write-Text (Join-Path $configDir 'global.caddy') '' }

switch ($tlsMode) {
  'acme-http' { Write-Text (Join-Path $configDir 'tls.caddy') "# TLS_MODE=acme-http: Caddy holt das Zertifikat selbst (Let's Encrypt, HTTP-Challenge).`n" }
  'acme-dns' { Write-Text (Join-Path $configDir 'tls.caddy') "tls {`n`tdns $dnsProvider {`$ACME_DNS_API_TOKEN}`n}`n" }
  'internal' { Write-Text (Join-Path $configDir 'tls.caddy') "# TLS_MODE=internal: Zertifikat der internen Test-CA von Caddy. Das iPad vertraut ihr nicht von selbst.`ntls internal`n" }
  'off' { Write-Text (Join-Path $configDir 'tls.caddy') "# TLS_MODE=off: TLS übernimmt ein vorgeschalteter Reverse Proxy.`n" }
}

if ($translator) {
  Write-Text (Join-Path $configDir 'translate.caddy') "handle /translate/* {`n`treverse_proxy $translator {`n`t`ttransport http {`n`t`t`tread_timeout 240s`n`t`t}`n`t}`n}`n"
} else {
  Write-Text (Join-Path $configDir 'translate.caddy') "handle /translate/* {`n`trespond `"Not found`" 404`n}`n"
}

# OPDS-Quellen (T-902): opds.caddy und opds-index.json; das Skript prüft die Werte und bricht bei Fehlern ab.
& (Join-Path $PSScriptRoot 'New-OpdsRoutes.ps1') -ConfigDir $configDir -Kavita $opdsKavita -Upstreams $opdsUpstreams

# Umgebung des Dienstes. Pfade mit Schrägstrich: Caddy versteht sie unter Windows und sie brauchen kein Escaping.
$slash = { param([string]$p) $p.Replace('\', '/') }
$lines = @(
  "READER_SITE_ADDRESS=$siteAddress",
  "KAVITA_UPSTREAM=$upstream",
  "READER_WEB_ROOT=$(& $slash (Join-Path $Base 'current'))",
  "READER_CONFIG_DIR=$(& $slash $configDir)",
  # Zertifikate und Caddy-Zustand liegen unter <Base>\data (Caddy hängt "caddy" an XDG_*_HOME an).
  "XDG_DATA_HOME=$(& $slash (Join-Path $Base 'data'))",
  "XDG_CONFIG_HOME=$(& $slash (Join-Path $Base 'data'))"
)
if ($tlsMode -eq 'acme-dns') { $lines += "ACME_DNS_API_TOKEN=$dnsToken" }
$caddyEnv = Join-Path $Base 'caddy.env'
Write-Text $caddyEnv (($lines -join "`n") + "`n")
# Kann den DNS-Token enthalten: Zugriff nur für SYSTEM, Administratoren und das Dienstkonto (LocalService, nur lesen).
Protect-ReaderFile -Path $caddyEnv -ReadSid 'S-1-5-19'

# Prüfen, soweit caddy.exe vorhanden ist.
$caddyExe = Join-Path (Join-Path $Base 'bin') 'caddy.exe'
if (Test-Path -LiteralPath $caddyExe) {
  & $caddyExe validate --config (Join-Path $Base 'Caddyfile') --adapter caddyfile --envfile $caddyEnv 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "Die Caddy-Konfiguration ist ungültig. Einzelheiten: & '$caddyExe' validate --config '$(Join-Path $Base 'Caddyfile')' --adapter caddyfile --envfile '$caddyEnv'"
  }
  Write-Host 'Konfiguration in Ordnung.'
} else {
  Write-Warning "caddy.exe fehlt unter $caddyExe; Konfiguration nicht geprüft."
}
