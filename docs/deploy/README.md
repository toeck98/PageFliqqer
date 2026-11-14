# Betrieb: Entscheidungshilfe, Konfiguration, Aktualisierung

Aufgaben T-807 und T-803 (NFR-11). Dieselbe App läuft in vier Varianten; **alle liefern dieselbe gebaute Web-App
mit denselben Caddy-Regeln aus** (Allowlist unter `/api/`, Sicherheits-Header, Cache-Regeln). Sie unterscheiden sich
nur darin, wie Caddy und die Dateien auf den Rechner kommen und wie aktualisiert wird.

> **Stand der Erprobung:** Das Abnahmekriterium von T-807 („Jede Variante ist anhand der Anleitung von einem frischen
> System aus nachvollzogen“) ist **nicht erfüllt**: Keine der vier Anleitungen wurde auf einem frischen System
> durchgespielt. Die Prüftabellen in den Anleitungen führen „nicht gemessen“, bis das geschehen ist.

## Welche Variante?

| Frage                                 | Linux mit Docker                                | Windows mit Docker Desktop                                           | Linux nativ                        | Windows nativ                          |
| ------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------- | -------------------------------------- |
| Empfohlen (`plan.yaml`: `variants`)   | **ja**                                          | nein                                                                 | nein                               | nein                                   |
| Anleitung                             | [docker.md](docker.md)                          | [docker.md](docker.md#windows-docker-desktop-wsl-2)                  | [linux-native.md](linux-native.md) | [windows-native.md](windows-native.md) |
| Installiert wird                      | Docker + Compose                                | Docker Desktop (WSL 2)                                               | Caddy-Paket, Skripte               | `caddy.exe` als Dienst, Skripte        |
| Aktualisierung von Hand               | `docker compose pull && up -d` oder `update.sh` | `Update-Docker.ps1`                                                  | `sudo reader-update`               | `Update-Reader.ps1`                    |
| Zurückrollen                          | automatisch bei Fehlstart (`update.sh`)         | automatisch bei Fehlstart                                            | `reader-update --rollback`         | `Update-Reader.ps1 -Rollback`          |
| Unterbrechung beim Update             | kurzer Neustart des Containers                  | kurzer Neustart des Containers                                       | keine (Symlink-Wechsel)            | Millisekunden-Lücke (Junction)         |
| Start nach Neustart des Rechners      | `restart: unless-stopped`                       | erst nach Anmeldung, sofern Docker Desktop nicht anders eingerichtet | systemd                            | Dienst, automatisch (verzögert)        |
| Herkunftsnachweis geprüft beim Update | nein (Image-Signatur nicht geprüft)             | nein                                                                 | ja (`gh attestation verify`)       | ja                                     |
| Wartungsaufwand                       | gering                                          | mittel (Docker Desktop, WSL)                                         | gering bis mittel                  | mittel                                 |

Faustregel:

- **Linux-Server vorhanden oder möglich:** Docker unter Linux. Das ist der empfohlene Weg des Plans; ein Anwender muss nur Docker und eine `.env`-Datei pflegen, Updates sind ein Befehl mit automatischem Zurückrollen.
- **Nur Windows-Rechner, Docker Desktop erlaubt und der Rechner läuft ohnehin angemeldet:** Docker Desktop.
- **Kein Docker erwünscht** (Rechner mit wenig Speicher, Firmenrichtlinie): nativ, je nach Betriebssystem.
- **Hinter einem vorhandenen Reverse Proxy mit TLS:** jede Variante mit `TLS_MODE=off`; der Proxy muss den Header
  `x-api-key` unverändert weiterreichen, den Query von `/api/Reader/` nicht protokollieren und dort mindestens 180 s
  Wartezeit erlauben ([docker.md](docker.md#vorgeschalteter-nginx)).

Gemeinsame Voraussetzungen aller Varianten: ein eigener Hostname für die App (eigene Origin, D-05), ein vom iPad ohne
Eingriff akzeptiertes Zertifikat (NFR-05, sonst läuft kein Service Worker), Kavita ab Version 0.9.1 (NFR-12) und ein
Auth Key je Nutzer (erzeugt in Kavita unter „Auth Keys verwalten“).

## Konfigurationsreferenz

Quelle: `plan/plan.yaml`, `architecture.config`. Die Variablen heißen in allen Varianten gleich; sie stehen in
`deploy/docker/.env` (Docker), `/etc/reader/reader.env` (Linux nativ) bzw. `C:\ProgramData\KavitaReader\reader.env`
(Windows nativ).

| Variable                 | Beispiel                                       | Gilt für          | Bedeutung                                                                                                                                                                  |
| ------------------------ | ---------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `READER_DOMAIN`          | `reader.example.org`                           | Reverse Proxy     | Öffentlicher Hostname der App. Bei `TLS_MODE=off` nicht nötig.                                                                                                             |
| `KAVITA_UPSTREAM`        | `http://kavita:5000`                           | Proxy, Übersetzer | Interne Adresse von Kavita aus Sicht von Caddy (Pflicht).                                                                                                                  |
| `TLS_MODE`               | `acme-http`, `acme-dns`, `internal`, `off`     | Reverse Proxy     | Art der Zertifikatsbeschaffung. `off` nur hinter einem vorgeschalteten TLS-Proxy.                                                                                          |
| `ACME_EMAIL`             | `admin@example.org`                            | Reverse Proxy     | Kontaktadresse für Let's Encrypt (optional).                                                                                                                               |
| `ACME_DNS_PROVIDER`      | `cloudflare`                                   | Proxy, `acme-dns` | Name des Caddy-DNS-Moduls (nicht in `architecture.config`; ergänzt in T-103).                                                                                              |
| `ACME_DNS_API_TOKEN`     | (Secret)                                       | Proxy, `acme-dns` | Zugangstoken des DNS-Anbieters. Nur in der Umgebungsdatei, nie einchecken.                                                                                                 |
| `TRANSLATOR_UPSTREAM`    | `http://translator:8787`                       | Reverse Proxy     | Adresse des Übersetzungsdienstes; leer = Funktion aus, `/translate/` liefert 404 (NFR-09).                                                                                 |
| `TRANSLATOR_PROVIDER`    | `openai-compatible`                            | Übersetzer        | Adapter.                                                                                                                                                                   |
| `TRANSLATOR_BASE_URL`    | `http://ollama:11434/v1`                       | Übersetzer        | Basis-URL des Modell-Anbieters.                                                                                                                                            |
| `TRANSLATOR_MODEL`       | (bildfähiges Modell)                           | Übersetzer        | Modellname.                                                                                                                                                                |
| `TRANSLATOR_API_KEY`     | (Secret)                                       | Übersetzer        | Schlüssel des Anbieters; bei lokalem Server leer.                                                                                                                          |
| `TRANSLATOR_DAILY_LIMIT` | `300`                                          | Übersetzer        | Höchstzahl Seiten pro Tag und Auth Key.                                                                                                                                    |
| `TRANSLATOR_CACHE_DIR`   | `/data/cache`                                  | Übersetzer        | Verzeichnis des Ergebnis-Caches.                                                                                                                                           |
| `OPDS_KAVITA`            | `on`, `off` (Standard)                         | Reverse Proxy     | `on` gibt Kavitas OPDS-Server unter `/opds/kavita/` frei ([opds.md](opds.md), T-902).                                                                                      |
| `OPDS_UPSTREAMS`         | `calibre\|Calibre-Web=http://calibre-web:8083` | Reverse Proxy     | Weitere OPDS-Server als `name=Adresse`, durch Komma getrennt; leer = keine. Ohne beide Variablen liefert `/opds/index.json` eine leere Liste und alles unter `/opds/` 404. |

Nur für einzelne Varianten:

| Variable                                                      | Variante | Bedeutung                                                                                                                                                                               |
| ------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `READER_BIND`, `READER_HTTP_PORT`, `READER_HTTPS_PORT`        | Docker   | Host-Adresse und Ports des Containers.                                                                                                                                                  |
| `READER_IMAGE`, `TRANSLATOR_IMAGE`                            | Docker   | Image samt Version (Standard `latest`; für feste Versionen z. B. `:1.0.0`).                                                                                                             |
| `READER_REPO`, `GITHUB_TOKEN`, `READER_KEEP_RELEASES`         | nativ    | In `update.env` (Linux `/etc/reader/update.env`, Windows `…\KavitaReader\update.env`): Quelle der Releases, Token für private Repositories, Zahl der behaltenen Versionen (Standard 3). |
| `READER_SITE_ADDRESS`, `READER_WEB_ROOT`, `READER_CONFIG_DIR` | nativ    | Von `reader-render-config` bzw. `New-ReaderConfig.ps1` abgeleitet; nicht von Hand setzen.                                                                                               |

Der Auth Key eines Nutzers steht in **keiner** dieser Dateien. Er liegt nur auf dem Gerät (IndexedDB) und läuft im Header
`x-api-key` durch Caddy ([security-review.md](../security-review.md)).

## Aktualisierung

**Standard ist die manuelle Aktualisierung.** Die Automatik ist in jeder Variante ausdrücklich einzuschalten und
pull-basiert: Der Rechner fragt nach neuen Releases; es gibt keinen Zugang von außen auf den Server.

| Variante        | Von Hand              | Automatik (opt-in)                                                                                                     | Abschaltung                                          |
| --------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Docker, Linux   | `./update.sh`         | `reader-docker-update.timer` ([docker.md](docker.md#aktualisierung-mit-rollback-und-optional-automatisch-t-803))       | `systemctl disable --now reader-docker-update.timer` |
| Docker, Windows | `.\Update-Docker.ps1` | `Register-UpdateTask.ps1 -Target docker -RunAsCurrentUser`                                                             | `… -Target docker -Unregister`                       |
| Linux nativ     | `sudo reader-update`  | `systemctl enable --now reader-update.timer` ([linux-native.md](linux-native.md#automatische-aktualisierung-optional)) | `systemctl disable --now reader-update.timer`        |
| Windows nativ   | `Update-Reader.ps1`   | `Register-UpdateTask.ps1` ([windows-native.md](windows-native.md#automatische-aktualisierung-optional))                | `Register-UpdateTask.ps1 -Unregister`                |

Alle Automatiken laufen standardmäßig täglich gegen 04:00 Uhr mit bis zu einer Stunde Streuung und holen einen
verpassten Lauf nach. Ein Fehlschlag lässt die laufende Version unverändert.

Auf dem Gerät (iPad) wirkt ein Server-Update so: Die App erkennt die neue Version (`_app/version.json`), zeigt „Neue
Version verfügbar“ und wartet mit der Aktualisierung, bis laufende Downloads fertig sind
([ADR 0004](../adr/0004-service-worker-app-shell.md)). Heruntergeladene Bücher sollen dabei erhalten bleiben; das ist auf dem Gerät **nicht gemessen** (Punkt in [release-1.0.md](../device-tests/release-1.0.md)).

### Private Repositories (GITHUB_TOKEN)

Das Projekt liegt derzeit in einem privaten GitHub-Repository; dann braucht jeder Abruf ein Token. Es gilt:

| Was                                     | Token                                                                                                                         | Wo eintragen                                     |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Native Varianten: Release-Dateien holen | Fine-grained Token, nur dieses Repository, **Contents: Read-only**, kurze Laufzeit                                            | `update.env` (Modus 0600 bzw. nur SYSTEM/Admins) |
| Docker: Images aus `ghcr.io` ziehen     | Classic Token mit **read:packages** (siehe [docker.md](docker.md#aktualisierung-mit-rollback-und-optional-automatisch-t-803)) | `docker login ghcr.io` (Anmeldedaten bei Docker) |

Regeln: Das Token nie in Skripte, Compose-Dateien, Repository oder Befehlszeilen schreiben; Rechte der Datei prüfen;
bei Verdacht auf Abfluss auf GitHub widerrufen und neu ausstellen; Ablaufdatum im Kalender vermerken. Ist das
Repository öffentlich, braucht es kein Token.

## Danach

- Benutzer einrichten: [user-guide.md](../user-guide.md).
- Probleme: [troubleshooting.md](../troubleshooting.md).
- Sicherheitsbefunde und Grenzen: [security-review.md](../security-review.md).
- Übersetzungsdienst (optional): [translator.md](translator.md).
