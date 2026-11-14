<#
.SYNOPSIS
  Erzeugt die Caddy-Bausteine für OPDS-Quellen der nativen Windows-Installation (T-902, D-21).

.DESCRIPTION
  Entspricht deploy/docker/opds-routes.sh und deploy/native-linux/opds-routes.sh; die Regeln sind dieselben.
  New-ReaderConfig.ps1 ruft dieses Skript auf. Ausgabe im Konfigurationsordner:
    opds.caddy        handle-Blöcke für /opds/*; das Caddyfile bindet sie per "import" ein
    opds-index.json   Quellenliste, die /opds/index.json ausliefert (Namen und Anzeigenamen, keine Adressen)

  Namen und Adressen werden streng geprüft, weil sie in Caddy-Konfiguration landen. Es gibt keinen Weg, ein frei
  gewähltes Ziel anzusprechen: nur Kavita (KAVITA_UPSTREAM) und die in OPDS_UPSTREAMS eingetragenen Namen.

.PARAMETER ConfigDir
  Ordner für opds.caddy und opds-index.json (normalerweise <Base>\config).

.PARAMETER Kavita
  on | off (Standard off): Kavitas eigenen OPDS-Server unter /opds/kavita/ freigeben (OPDS_KAVITA).

.PARAMETER Upstreams
  Weitere Server als name=Adresse, durch Komma getrennt; optional Anzeigename name|Anzeigename=http://host:port
  (OPDS_UPSTREAMS).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$ConfigDir,
  [string]$Kavita = 'off',
  [string]$Upstreams = ''
)

$ErrorActionPreference = 'Stop'

if ($Kavita -eq '') { $Kavita = 'off' }
if ($Kavita -notin 'on', 'off') { throw "OPDS_KAVITA muss 'on' oder 'off' sein (gefunden: '$Kavita')." }

# Adresse: Schema, Host (auch IPv6 in eckigen Klammern) und Port, ohne Pfad (reverse_proxy erlaubt keinen).
$addressPattern = '^https?://[\w.:\[\]-]+$'
$entryPattern = '^(?<name>[a-z][a-z0-9-]*)(\|(?<display>[A-Za-z0-9 ._-]{1,40}))?=(?<address>.+)$'

$sources = New-Object System.Collections.Generic.List[string]
$blocks = New-Object System.Text.StringBuilder
$seen = New-Object System.Collections.Generic.HashSet[string]
[void]$seen.Add('kavita')
[void]$seen.Add('index')

function Add-Source([string]$Name, [string]$Display, [string]$Kind) {
  $sources.Add("{`"name`":`"$Name`",`"displayName`":`"$Display`",`"kind`":`"$Kind`"}")
}

if ($Kavita -eq 'on') { Add-Source 'kavita' 'Kavita' 'kavita' }

foreach ($raw in ($Upstreams -split ',')) {
  $entry = $raw.Trim()
  if (-not $entry) { continue }
  # -cmatch: Groß-/Kleinschreibung zählt (Namen nur in Kleinbuchstaben).
  if (-not ($entry -cmatch $entryPattern)) {
    throw "OPDS_UPSTREAMS: Eintrag '$entry' hat nicht die Form name=http://host:port (oder name|Anzeigename=...)."
  }
  $name = $Matches['name']
  $display = if ($Matches['display']) { $Matches['display'] } else { $name }
  $address = $Matches['address']
  if (-not $seen.Add($name)) { throw "OPDS_UPSTREAMS: Name '$name' ist reserviert oder doppelt (reserviert: kavita, index)." }
  if ($address -notmatch $addressPattern) { throw "OPDS_UPSTREAMS: Adresse zu '$name' ist ungültig (erwartet http(s)://Host[:Port] ohne Pfad)." }
  Add-Source $name $display 'opds'
  $matcher = 'opds_' + $name.Replace('-', '_')
  $template = @'

	# Weiterer OPDS-Server '@@NAME@@': Präfix entfernen, Authorization-Header des Browsers wird durchgereicht.
	@@@MATCHER@@ path_regexp ^/opds/@@NAME@@(/.*)?$
	handle @@@MATCHER@@ {
		log_skip
		route {
			uri strip_prefix /opds/@@NAME@@
			reverse_proxy @@ADDRESS@@ {
				transport http {
					read_timeout 180s
				}
			}
		}
	}

'@
  [void]$blocks.Append($template.Replace('@@NAME@@', $name).Replace('@@MATCHER@@', $matcher).Replace('@@ADDRESS@@', $address))
}

New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null
$configPath = (Resolve-Path -LiteralPath $ConfigDir).Path
$rootSlash = $configPath.Replace('\', '/')
$utf8 = New-Object System.Text.UTF8Encoding($false)   # ohne BOM: Caddy erwartet reinen UTF-8-Text

function Write-Text([string]$Path, [string]$Text) {
  [IO.File]::WriteAllText($Path, $Text.Replace("`r`n", "`n"), $utf8)
}

Write-Text (Join-Path $configPath 'opds-index.json') ("{`"sources`":[" + ($sources -join ',') + "]}`n")

$head = @'
# Erzeugt von New-OpdsRoutes.ps1 (T-902); nicht von Hand bearbeiten. Eingabe: OPDS_KAVITA=@@KAVITA@@ und OPDS_UPSTREAMS.

# Quellenliste für die App: Namen und Anzeigenamen, keine Adressen.
@opds_index path_regexp ^/opds/index\.json$
handle @opds_index {
	root * @@ROOT@@
	rewrite * /opds-index.json
	header Cache-Control "no-cache"
	file_server
}

'@

$kavitaBlock = @'
# Kavitas eigener OPDS-Server (D-21). Der Browser sendet den Auth Key nur im Header x-api-key; Caddy setzt ihn beim
# Weiterleiten in den Pfad /api/opds/<Schlüssel>/ ein. Der Schlüssel steht deshalb in keiner vom Browser aufgerufenen
# Adresse. Anfragen ohne gültigen Header erhalten 401. Das Zugriffsprotokoll ist ohnehin aus; log_skip hält den
# umgeschriebenen Pfad auch aus einem später zugeschalteten Protokoll heraus.
@opds_kavita path_regexp ^/opds/kavita(/.*)?$
handle @opds_kavita {
	log_skip

	# Nur URL-sichere Zeichen: Ein Header mit "/" oder ".." könnte sonst den Pfad zu Kavita verbiegen.
	@opds_kavita_key header_regexp opds_key x-api-key ^[A-Za-z0-9_-]{1,128}$

	handle @opds_kavita_key {
		# Seitenbilder (Page Streaming). Kavitas Bildroute speichert den Lesestand standardmäßig. Nach dem Quelltext
		# (OPDSController.GetPageStreamedImage: "if (!userAgent.StartsWith("Panels") || !saveProgress) speichern")
		# unterdrückt saveProgress=false das Speichern nicht; nur ein User-Agent, der mit "Panels" beginnt, bei
		# weggelassenem saveProgress tut es. Der Lesestand soll ausschließlich über die Outbox der App laufen (D-21,
		# FR-906), auch beim Herunterladen und Vorladen. Deshalb entfernt Caddy einen vom Client gesendeten
		# Parameter und setzt den User-Agent. Gegen einen echten Server nicht gemessen (docs/spikes/T-901-opds.md).
		@opds_kavita_image path_regexp ^/opds/kavita/image$
		handle @opds_kavita_image {
			route {
				uri query -saveProgress
				uri strip_prefix /opds/kavita
				rewrite * /api/opds/{http.request.header.x-api-key}{path}
				reverse_proxy {$KAVITA_UPSTREAM} {
					header_up User-Agent "Panels (PageFliqqer)"
					transport http {
						read_timeout 180s
					}
				}
			}
		}

		# Kataloge, Suche und alles Übrige.
		handle {
			route {
				uri strip_prefix /opds/kavita
				rewrite * /api/opds/{http.request.header.x-api-key}{path}
				reverse_proxy {$KAVITA_UPSTREAM} {
					transport http {
						read_timeout 180s
					}
				}
			}
		}
	}

	handle {
		respond "Unauthorized" 401
	}
}

'@

$tail = @'
# Alles andere unter /opds/ gehört nicht zu einer freigegebenen Quelle. Auch hier ein Regex-Matcher: So bleibt die
# Reihenfolge der handle-Blöcke wie geschrieben (Caddy ordnet nur Blöcke mit path-Matcher nach Pfadlänge um).
@opds_other path_regexp ^/opds(/.*)?$
handle @opds_other {
	respond "Not found" 404
}
'@

$text = $head.Replace('@@KAVITA@@', $Kavita).Replace('@@ROOT@@', $rootSlash)
if ($Kavita -eq 'on') { $text += $kavitaBlock }
$text += $blocks.ToString()
$text += $tail + "`n"
Write-Text (Join-Path $configPath 'opds.caddy') $text
