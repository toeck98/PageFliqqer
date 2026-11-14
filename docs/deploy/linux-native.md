# Installation ohne Container unter Linux (Debian, Ubuntu)

Aufgabe T-801 (NFR-11). Caddy kommt aus dem Paketmanager und liefert die gebaute App aus
`/var/www/reader` aus. Die Regeln entsprechen dem Container (`deploy/native-linux/Caddyfile` und
`deploy/docker/Caddyfile` sind regelgleich; ein Test prüft das). Welche Variante zu Ihnen passt, steht in
[README.md](README.md).

> **Stand der Erprobung:** Die Skripte wurden geschrieben, aber **nicht auf einem frischen Debian oder Ubuntu
> ausgeführt** (auch `bash -n` und `shellcheck` liefen in der Entwicklungsumgebung nicht). Das
> Abnahmekriterium „Auf einem frischen Debian oder Ubuntu führt die Anleitung zu einer laufenden Installation“
> ist damit offen; die Prüftabelle unten bleibt „nicht gemessen“, bis jemand sie ausgefüllt hat.

## Voraussetzungen

- Debian 12 oder neuer bzw. Ubuntu 22.04 oder neuer, Zugriff als root (`sudo`), systemd.
- Ein eigener Hostname für die App, z. B. `reader.example.org` (eigene Origin, nicht unter einem Unterpfad der
  Kavita-Domain, D-05).
- Für `TLS_MODE=acme-http`: Port 80 und 443 sind aus dem Internet erreichbar, der Hostname zeigt auf den Server.
  Ein vom iPad akzeptiertes Zertifikat ist Pflicht (NFR-05); ohne läuft weder der Service Worker noch die Installation
  als App.
- Kavita ist von diesem Rechner aus erreichbar (z. B. `http://127.0.0.1:5000`).
- Ein veröffentlichtes Release mit den Dateien `pagefliqqer-web-<Version>.tar.gz` und `SHA256SUMS`
  (erzeugt der Workflow `release`).

## Installation

1. Die Dateien aus `deploy/native-linux/` auf den Server bringen. Am einfachsten ein Checkout der Version, die Sie
   installieren wollen:

   ```
   git clone --depth 1 --branch v1.0.0 https://github.com/toeck98/PageFliqqer.git
   cd PageFliqqer
   ```

   Bei einem privaten Repository vorher anmelden (`gh auth login` oder ein Token) und `GITHUB_TOKEN` setzen, siehe
   „Private Repositories“.

2. Installieren:

   ```
   sudo ./deploy/native-linux/install.sh --domain reader.example.org --kavita-upstream http://127.0.0.1:5000
   ```

   Optionen: `--tls-mode`, `--email`, `--repo OWNER/REPO`, `--version X.Y.Z`, `--archive DATEI`,
   `--skip-attestation`, `--no-caddy-install`, `--no-gh-install`; `--help` listet alle auf.

Das Skript

1. installiert `curl`, `jq` und `gnupg`, richtet das offizielle Caddy-Paketarchiv ein (`caddyserver.com/docs/install`)
   und installiert `caddy`; ebenso die GitHub CLI (`gh`) aus dem Paketarchiv von `cli.github.com`, falls die
   vorhandene Version `gh attestation` nicht kennt (nach unserem Kenntnisstand sind die Pakete von Debian 12 und Ubuntu 22.04/24.04 dafür zu alt; nicht geprüft),
2. legt `/var/www/reader/releases`, `/etc/reader` und `/etc/reader/caddy` an,
3. installiert `/usr/local/sbin/reader-update` (= `update.sh`) und `/usr/local/sbin/reader-render-config`,
4. legt `/etc/reader/reader.env` an (nur beim ersten Lauf, Modus 0600),
5. lädt das neueste Release, prüft es (unten) und setzt den Symlink `current`,
6. erzeugt die Caddy-Bausteine, prüft sie mit `caddy validate`, aktiviert und startet `caddy`.

Es ist wiederholbar. Vorhandene Einstellungen bleiben unverändert; ein vorhandenes `/etc/caddy/Caddyfile` wird
einmalig als `/etc/caddy/Caddyfile.pre-reader` gesichert.

### Handarbeit (andere Distributionen)

Das Skript unterstützt nur Debian und Ubuntu. Auf anderen Systemen: Caddy aus der Paketquelle der Distribution oder
von `caddyserver.com` installieren, `deploy/native-linux/Caddyfile` nach `/etc/caddy/Caddyfile` und
`caddy-reader.conf` als systemd-Drop-in kopieren (`/etc/systemd/system/caddy.service.d/reader.conf`),
`update.sh` und `render-config.sh` nach `/usr/local/sbin/reader-update` bzw. `reader-render-config` legen, die
Einstellungen wie unten anlegen und mit `sudo reader-update` ein Release holen.

## Einstellungen

`/etc/reader/reader.env` (Referenz aller Variablen: [README.md](README.md#konfigurationsreferenz)):

```
READER_DOMAIN=reader.example.org
KAVITA_UPSTREAM=http://127.0.0.1:5000
TLS_MODE=acme-http
ACME_EMAIL=
TRANSLATOR_UPSTREAM=
OPDS_KAVITA=off
OPDS_UPSTREAMS=
```

`OPDS_KAVITA` und `OPDS_UPSTREAMS` schalten die OPDS-Routen frei ([opds.md](opds.md)).

Nach jeder Änderung:

```
sudo reader-render-config && sudo systemctl restart caddy
```

`reader-render-config` erzeugt `/etc/reader/caddy/{global,tls,translate,opds}.caddy`, `opds-index.json` und `derived.env` und prüft die
Konfiguration. Ein `reload` genügt nicht: Das Caddyfile setzt `admin off` (wie im Container), und Caddy liest
Umgebungsvariablen nur beim Start. Das Drop-in entfernt außerdem `--environ` aus dem Startbefehl des Pakets; sonst
stünde die Umgebung (bei `acme-dns` der DNS-Token) im Journal.

Der Auth Key eines Nutzers steht in keiner dieser Dateien. Er liegt nur auf dem Gerät und läuft im Header `x-api-key`
durch Caddy.

### TLS-Modi

| `TLS_MODE`  | Verhalten                                                                                                                                                                               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `acme-http` | Standard. Caddy holt ein Let's-Encrypt-Zertifikat über die HTTP-Challenge. Port 80 und 443 von außen erreichbar.                                                                        |
| `acme-dns`  | DNS-Challenge, kein offener Port nötig. Braucht ein Caddy mit DNS-Modul: `sudo caddy add-package github.com/caddy-dns/<anbieter>`; `ACME_DNS_PROVIDER` und `ACME_DNS_API_TOKEN` setzen. |
| `internal`  | Zertifikat der Test-CA von Caddy. Das iPad vertraut ihr nur nach Installation des Stammzertifikats. Nur für Tests.                                                                      |
| `off`       | Klartext-HTTP auf Port 80 hinter einem vorhandenen Reverse Proxy mit TLS (der Proxy beachtet die Hinweise in [docker.md](docker.md#vorgeschalteter-nginx)).                             |

## Verzeichnisse und Updates

```
/var/www/reader/
  current  -> releases/1.0.0     aktive Version (Symlink)
  previous -> releases/0.9.0     vorherige Version, für das Zurückrollen
  releases/<Version>/            entpacktes Release
/etc/reader/reader.env           Einstellungen (0600)
/etc/reader/update.env           optional: READER_REPO, GITHUB_TOKEN, READER_KEEP_RELEASES (0600)
/etc/reader/caddy/               erzeugte Caddy-Bausteine
```

```
sudo reader-update                 neuestes Release installieren
sudo reader-update --check         nur prüfen (Exit 0 = aktuell, 10 = Update verfügbar)
sudo reader-update --version 1.0.1 genau diese Version
sudo reader-update --rollback      zur vorherigen Version zurück
```

Ablauf von `update.sh`:

1. Das Release (`releases/latest` bzw. `releases/tags/v<Version>`) über die GitHub-API abrufen; Archiv und
   `SHA256SUMS` laden.
2. **Prüfsumme** (SHA-256) vergleichen. Sie schützt vor beschädigten Downloads.
3. **Herkunftsnachweis** prüfen: `gh attestation verify … --repo <Repository> --signer-workflow
<Repository>/.github/workflows/release.yml`. Das Archiv muss also von diesem Workflow gebaut sein. Dieser Schritt
   schützt vor manipulierten Dateien; ohne `gh` bricht das Skript ab. `--skip-attestation` überspringt ihn
   ausdrücklich (nur wenn Ihr Repository keine Nachweise erzeugt, siehe Hinweis unten).
4. Archiv in ein leeres Verzeichnis entpacken. Absolute Pfade, `..`, Symlinks und Hardlinks im Archiv weist das
   Skript ab; es prüft, dass `200.html`, `service-worker.js`, `manifest.webmanifest` und `_app/version.json`
   vorhanden sind.
5. Nach `releases/<Version>` verschieben, dann `previous` auf die bisherige und `current` auf die neue Version setzen.
   Der Austausch eines Symlinks ist ein einzelnes `rename`; Caddy liest bei jeder Anfrage über `current`. Es gibt
   **keine Unterbrechung und keinen Neustart**.
6. Alte Versionen entfernen: Es bleiben `current`, `previous` und die neuesten `READER_KEEP_RELEASES` (Standard 3).

Hinweise:

- Ein Gerät, das mitten im Update eine alte `index`-Seite hält, fragt eventuell `_app/immutable/…`-Dateien der alten
  Version an, die es nicht mehr gibt. Der Service Worker hält alle Dateien der Version bereits vor
  ([ADR 0004](../adr/0004-service-worker-app-shell.md)); die App meldet danach „Neue Version verfügbar“.
- **Zurückrollen und Datenbank:** Die App speichert Daten im Browser des Geräts (IndexedDB, Dexie-Migrationen, nur
  vorwärts). Hat die neuere Version das Schema angehoben, kann die ältere es nicht öffnen. `--rollback` ist deshalb
  nur sicher, wenn die neuere Version keine Schema-Migration brachte. Das Changelog des Releases nennt Migrationen
  nicht automatisch; im Zweifel zuerst auf dem Gerät eine Sicherung des Lesestands exportieren (Einstellungen).
- Das Zurückrollen ändert nur, was Caddy ausliefert. Geräte holen die ältere Version wie ein Update.

### Private Repositories

Der Quellcode dieses Projekts liegt derzeit in einem privaten Repository. Dann braucht jeder Abruf ein Token:

1. Auf GitHub ein **Fine-grained personal access token** anlegen: Repository auswählen, Berechtigung **Contents:
   Read-only** (damit gehen Release-Dateien) und, damit `gh attestation verify` arbeiten kann, **Metadata: Read-only**
   (immer enthalten). Kurze Laufzeit wählen und im Kalender vermerken.
2. Als root eintragen:

   ```
   sudo install -m 0600 /dev/null /etc/reader/update.env
   sudo sh -c 'printf "READER_REPO=toeck98/PageFliqqer\nGITHUB_TOKEN=github_pat_…\n" > /etc/reader/update.env'
   ```

   `update.sh` liest die Datei selbst und gibt den Token nie aus oder auf der Kommandozeile weiter.

3. Hinweis zu Herkunftsnachweisen: Ob GitHub Artifact Attestations in privaten Repositories für Ihren Tarif anbietet,
   hängt vom Plan ab (laut GitHub-Dokumentation nicht in allen; hier nicht geprüft). Fehlen die Nachweise, schlägt der
   Schritt `Herkunftsnachweis erstellen` im Release-Workflow fehl bzw. `reader-update` meldet den Nachweis als
   ungültig. Dann bleibt nur `--skip-attestation`; die Prüfsumme allein schützt nicht vor einem Angreifer, der das
   Release ändern kann. Entscheiden Sie das bewusst.

### Automatische Aktualisierung (optional)

Standard ist die manuelle Aktualisierung. `install.sh` kopiert `reader-update.service` und `reader-update.timer`,
schaltet sie aber **nicht** ein. Einschalten:

```
sudo systemctl enable --now reader-update.timer
systemctl list-timers reader-update.timer
```

Täglich gegen 04:00 Uhr (mit bis zu einer Stunde Streuung; ein verpasster Lauf wird nachgeholt). Intervall ändern:
`sudo systemctl edit reader-update.timer` und `OnCalendar=` setzen. Ergebnis eines Laufs:
`journalctl -u reader-update`. Ausschalten: `sudo systemctl disable --now reader-update.timer`. Ein Fehlschlag
(kein Netz, ungültiger Nachweis) lässt die installierte Version unverändert und den Dienst als `failed` erscheinen.

## Übersetzungsdienst (optional)

Siehe [translator.md](translator.md) und `deploy/native-linux/reader-translator.service`. Danach in
`/etc/reader/reader.env` `TRANSLATOR_UPSTREAM=http://127.0.0.1:8787` setzen und
`sudo reader-render-config && sudo systemctl restart caddy` ausführen.

## Prüfung (Abnahme von T-801)

Die Spalte bleibt „nicht gemessen“, bis die Schritte auf einem frischen System ausgeführt wurden.

| Prüfung                                                                            | Ergebnis       |
| ---------------------------------------------------------------------------------- | -------------- |
| `install.sh` läuft auf frischem Debian 12 durch                                    | nicht gemessen |
| `install.sh` läuft auf frischem Ubuntu 24.04 durch                                 | nicht gemessen |
| `systemctl status caddy` zeigt „active“; nach Neustart des Rechners wieder aktiv   | nicht gemessen |
| `https://<Hostname>/` lädt ohne Zertifikatswarnung (auch auf dem iPad)             | nicht gemessen |
| `https://<Hostname>/api/Health` liefert die Antwort von Kavita                     | nicht gemessen |
| `https://<Hostname>/api/Admin/` liefert 404                                        | nicht gemessen |
| `reader-update` auf ein neues Release: `current` wechselt, keine Fehler im Browser | nicht gemessen |
| `reader-update --rollback` stellt die vorherige Version wieder her                 | nicht gemessen |
| `reader-update` mit manipuliertem Archiv bricht ab (Prüfsumme bzw. Nachweis)       | nicht gemessen |
| Timer: nach neuem Release läuft binnen des Intervalls die neue Version (T-803)     | nicht gemessen |

Ohne Linux-System prüfbar und geprüft: Regelgleichheit der Caddyfiles und Allowlist per `pnpm test`
(`caddyfile-variants.test.ts`, `caddyfile.test.ts`, `allowlist.test.ts`).

## Fehlersuche

| Symptom                                       | Prüfen                                                                                                             |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `reader-render-config` meldet „ungültig“      | `sudo -u root caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile` mit der Umgebung aus `derived.env` |
| Caddy startet nicht                           | `journalctl -u caddy -n 100`; Port 80/443 belegt? (`ss -ltnp`)                                                     |
| Zertifikat wird nicht ausgestellt             | Port 80/443 von außen erreichbar? DNS-Eintrag? [troubleshooting.md](../troubleshooting.md)                         |
| `reader-update`: „Release nicht abrufbar“     | Netz, Repository-Name, bei privatem Repository `GITHUB_TOKEN` in `/etc/reader/update.env`                          |
| `reader-update`: „Herkunftsnachweis ungültig“ | `gh --version` (mindestens 2.49), `GITHUB_TOKEN` gesetzt? Wurde das Archiv vom Workflow `release` gebaut?          |
| 502 bei `/api/…`                              | `KAVITA_UPSTREAM` erreichbar? `curl -I $KAVITA_UPSTREAM/api/Health` auf dem Server                                 |
