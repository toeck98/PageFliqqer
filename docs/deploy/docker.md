# Installation mit Docker (Linux und Windows)

Aufgabe T-103. Dieselbe `deploy/docker/compose.yaml` läuft unter Linux (Docker Engine) und unter Windows
(Docker Desktop mit WSL 2). Das Image enthält die gebaute App und Caddy; Caddy liefert die App über HTTPS aus
und leitet freigegebene Pfade unter `/api/` an Kavita weiter.

## Voraussetzungen

- Docker Engine 24 oder neuer mit dem Compose-Plugin (Linux) bzw. Docker Desktop mit WSL-2-Backend (Windows).
- Ein eigener Hostname für die App, z. B. `reader.example.org` (eigene Origin, nicht unter einem Unterpfad der
  Kavita-Domain, D-05).
- Für `TLS_MODE=acme-http`: Port 80 und 443 sind aus dem Internet erreichbar, der Hostname zeigt auf den Server.
- Ein vom iPad akzeptiertes Zertifikat (NFR-05). Ohne gültiges Zertifikat läuft weder der Service Worker noch die
  Installation als App.

## Schnellstart

```
cd deploy/docker
cp .env.example .env        # Windows (PowerShell): Copy-Item .env.example .env
# .env anpassen: READER_DOMAIN, KAVITA_UPSTREAM, TLS_MODE
docker compose up -d
```

Aktualisieren auf die neueste Version (D-17):

```
docker compose pull
docker compose up -d
```

Wer das Image selbst bauen will, ruft `docker compose build` auf. Der Build-Kontext ist die Repository-Wurzel.

## Einstellungen (`.env`)

| Variable              | Bedeutung                                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `READER_DOMAIN`       | Öffentlicher Hostname. Bei `TLS_MODE=off` nicht nötig.                                                                    |
| `KAVITA_UPSTREAM`     | Adresse von Kavita aus Sicht des Containers (Pflicht).                                                                    |
| `TLS_MODE`            | `acme-http`, `acme-dns`, `internal` oder `off` (siehe unten).                                                             |
| `ACME_EMAIL`          | Kontaktadresse für Let's Encrypt (optional).                                                                              |
| `ACME_DNS_PROVIDER`   | Nur `acme-dns`: Name des Caddy-DNS-Moduls.                                                                                |
| `ACME_DNS_API_TOKEN`  | Nur `acme-dns`: Zugangstoken des DNS-Anbieters.                                                                           |
| `READER_BIND`         | Host-Adresse für die Ports (Standard `0.0.0.0`).                                                                          |
| `READER_HTTP_PORT`    | Host-Port für HTTP (Standard 80).                                                                                         |
| `READER_HTTPS_PORT`   | Host-Port für HTTPS (Standard 443).                                                                                       |
| `READER_IMAGE`        | Image samt Version, z. B. `ghcr.io/toeck98/pagefliqqer-reader:0.1.0`. Standard: `latest`.                                 |
| `TRANSLATOR_UPSTREAM` | Adresse des Übersetzungsdienstes; leer = `/translate/` liefert 404. Mit dem Profil `translate`: `http://translator:8787`. |

OPDS-Quellen (optional): `OPDS_KAVITA=on` und `OPDS_UPSTREAMS=name=Adresse,…` schalten die Routen unter `/opds/`
frei; Einzelheiten und Sicherheitsmodell in [opds.md](opds.md).

Der Auth Key eines Nutzers steht nie in dieser Datei. Er liegt nur auf dem Gerät und läuft im Header `x-api-key`
durch Caddy.

### TLS-Modi

| `TLS_MODE`  | Verhalten                                                                                                                               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `acme-http` | Standard. Caddy holt ein Let's-Encrypt-Zertifikat über die HTTP-Challenge. Port 80 und 443 müssen von außen erreichbar sein.            |
| `acme-dns`  | Zertifikat über die DNS-Challenge, kein offener Port nötig. Das Standard-Image enthält kein DNS-Modul; ein eigenes Image bauen (unten). |
| `internal`  | Zertifikat einer eigenen Test-Zertifizierungsstelle. Das iPad vertraut ihr nur nach Installation des Stammzertifikats. Nur für Tests.   |
| `off`       | Klartext-HTTP hinter einem vorhandenen Reverse Proxy, der TLS übernimmt (z. B. `READER_BIND=127.0.0.1`, `READER_HTTP_PORT=8080`).       |

Image mit DNS-Modul bauen (Beispiel Cloudflare):

```
FROM caddy:2.11.9-builder AS builder
RUN xcaddy build --with github.com/caddy-dns/cloudflare
```

Das Ergebnis wird in der zweiten Stufe von `deploy/docker/Dockerfile` anstelle von `caddy:…-alpine` verwendet.
Für Anbieter, deren Modul nicht die Form `dns <anbieter> <token>` kennt, `deploy/docker/tls/acme-dns.caddy` anpassen.

## Was Caddy tut

- **Statische Dateien:** Unbekannte Pfade liefern die SPA-Fallback-Seite `200.html`; der Client-Router übernimmt.
- **Cache:** `/_app/immutable/*` ist unveränderlich (ein Jahr). Service Worker, `200.html`, `manifest.webmanifest`
  und `_app/version.json` gelten als `no-cache`, damit Updates erkannt werden.
- **Allowlist unter `/api/`:** Nur die Pfade aus `plan.yaml` (`architecture.proxy.api_allowlist`) gehen an Kavita.
  Alles andere, etwa `/api/Admin/`, liefert 404. Die Schreibweise zählt (`/api/Health`, nicht `/api/health`).
  Wird ein neuer Endpunkt gebraucht, `plan.yaml`, `deploy/docker/Caddyfile` und den Test
  `apps/web/src/lib/deploy/caddyfile.test.ts` gemeinsam ändern.
- **`apiKey` für Bilder:** Kavita 0.9.1.4 verlangt für `/api/Reader/image` und `/api/Reader/thumbnail` den Parameter
  `apiKey` im Query (T-008). Der Browser sendet weiter nur den Header `x-api-key`; Caddy setzt den Query-Parameter
  beim Weiterleiten ein, ersetzt dabei einen vom Client mitgeschickten Wert und schreibt für diese Anfragen kein
  Protokoll (`log_skip`).
- **Zeitlimit:** Caddy wartet bis zu 180 s auf Kavita (erstes Entpacken eines PDFs bei kaltem Cache).
- **Zugriffsprotokolle** sind ausgeschaltet.
- **`/translate/`:** Nur mit gesetztem `TRANSLATOR_UPSTREAM`, sonst 404. Caddy wartet bis zu 240 s auf den Dienst.
  Der Dienst ist in [translator.md](translator.md) beschrieben.

### Sicherheits-Header und CSP

Die Content-Security-Policy ist zweigeteilt (`plan.yaml`: `security_headers_note`):

1. **SvelteKit** schreibt beim Bau ein `<meta http-equiv="content-security-policy">` in `200.html` mit
   `script-src 'self' 'sha256-…'`, `object-src 'none'` und `base-uri 'self'` (Konfiguration `kit.csp` in
   `apps/web/vite.config.ts`). Der Hash gehört zum Inline-Startskript der Seite und ändert sich mit jedem Bau.
2. **Caddy** sendet den Header mit den übrigen Direktiven, vor allem `frame-ancestors 'none'`, das in einem
   Meta-Tag nicht wirkt. Dort steht `script-src 'self' 'unsafe-inline'`.

Der Browser wendet beide Richtlinien gemeinsam an; ein Skript muss beide erfüllen. `'unsafe-inline'` im Header
dient nur dazu, dass der Header das Startskript nicht ablehnt. Den wirksamen Schutz liefert der Hash im Meta-Tag:
Ein eingeschleustes Inline-Skript trägt einen anderen Hash und wird blockiert. Gegenüber `plan.yaml` kommt
`manifest-src 'self'` im Header hinzu. Der Test `caddyfile.test.ts` prüft die Aufteilung; der E2E-Lauf
(`apps/web/e2e/security.spec.ts`) prüft, dass die App ohne CSP-Verstoß startet und ein fremdes Inline-Skript
blockiert wird.

Außerdem: `Strict-Transport-Security: max-age=31536000`, `X-Content-Type-Options: nosniff`,
`Referrer-Policy: no-referrer`; der Header `Server` entfällt.

## Kavita erreichen

- Kavita läuft auf dem Docker-Host: `KAVITA_UPSTREAM=http://host.docker.internal:5000`. Unter Linux trägt
  `compose.yaml` den Namen über `extra_hosts` ein; unter Docker Desktop ist er bekannt. Kavita muss dann auf der
  Host-Schnittstelle erreichbar sein, nicht nur auf `127.0.0.1`.
- Kavita läuft im selben Compose-Netz: `KAVITA_UPSTREAM=http://kavita:5000`.

### Vorgeschalteter nginx

Steht vor Kavita oder vor dieser App ein nginx, gilt:

- `proxy_read_timeout 180s;` (mindestens) für `/api/Reader/`. Kavita braucht beim ersten Entpacken eines PDFs
  länger als 60 s; nginx liefert sonst 504 (T-008).
- Den Header `x-api-key` unverändert weiterreichen.
- Den Query von `/api/Reader/image` und `/api/Reader/thumbnail` nicht protokollieren: Dort steht der Schlüssel,
  den Caddy einsetzt. Bei nginx das Zugriffsprotokoll für diesen Pfad abschalten (`access_log off;`).

## Übersetzungsdienst (optional)

```
docker compose --profile translate up -d
```

Dazu `TRANSLATOR_UPSTREAM=http://translator:8787` und die Werte `TRANSLATOR_*` in `.env` setzen; ohne Profil startet
der Dienst nicht. Einzelheiten, Beispiele für lokale und Cloud-Anbieter und den Datenschutzhinweis nennt
[translator.md](translator.md).

## Aktualisierung mit Rollback und optional automatisch (T-803)

Von Hand genügt `docker compose pull && docker compose up -d`. Bequemer und sicherer ist `update.sh` (Linux) bzw.
`Update-Docker.ps1` (Windows) im Ordner `deploy/docker`: Das Skript merkt sich die laufenden Images, lädt neue,
startet neu und wartet, bis der Reader laut Gesundheitsprüfung „healthy“ meldet. Wird er es nicht, setzt es die alten
Images wieder in Kraft (`docker tag` + `up -d`) und endet mit Fehler; nach Erfolg entfernt es das alte Image.

```
./update.sh                       # Linux
./update.sh --profile translate   # mit Übersetzungsdienst
.\Update-Docker.ps1               # Windows (PowerShell)
.\Update-Docker.ps1 -Profile translate
```

**Automatik ist ausgeschaltet, bis Sie sie einschalten.**

- Linux (systemd-Timer), im Ordner `deploy/docker`:

  ```
  sed "s|@COMPOSE_DIR@|$PWD|g" reader-docker-update.service | sudo tee /etc/systemd/system/reader-docker-update.service >/dev/null
  sudo install -m 0644 reader-docker-update.timer /etc/systemd/system/
  sudo systemctl daemon-reload
  sudo systemctl enable --now reader-docker-update.timer
  ```

  Täglich gegen 04:00 Uhr; Ergebnis mit `journalctl -u reader-docker-update`; ausschalten mit
  `sudo systemctl disable --now reader-docker-update.timer`.

- Windows (geplante Aufgabe), Administrator-PowerShell:

  ```
  .\deploy\native-windows\Register-UpdateTask.ps1 -Target docker -RunAsCurrentUser
  ```

  `-RunAsCurrentUser` fragt nach dem Kennwort des Kontos und führt die Aufgabe unter diesem Konto aus; Docker Desktop
  ist für SYSTEM meist nicht ansprechbar. Entfernen: `… -Target docker -Unregister`. Ergebnis des letzten Laufs:
  `C:\ProgramData\KavitaReader\update.log`.

- **Private Images:** Die Images unter `ghcr.io/<owner>/…` sind so privat wie das Repository (bzw. die Paketsichtbarkeit).
  Einmalig mit dem Konto, unter dem das Update läuft, anmelden: `docker login ghcr.io -u <GitHub-Name>` und als Kennwort
  ein Token mit der Berechtigung **read:packages** (Classic Personal Access Token; Pakete der Container-Registry
  unterstützen nach unserem Kenntnisstand keine Fine-grained Tokens, bitte vor Einsatz prüfen). Die Anmeldedaten legt
  Docker im Konto-Profil bzw. im Credential Helper ab, nicht in diesen Dateien.
- Wer das Image selbst baut (`docker compose build`), nutzt `update.sh` nicht; es würde versuchen, das lokale Image zu
  laden.

Die Skripte wurden in der Entwicklungsumgebung **nicht ausgeführt** (kein Docker-Daemon-Test, keine PowerShell); das
Verhalten bei Fehlstart und Rollback ist „nicht gemessen“.

## Windows (Docker Desktop, WSL 2)

- **Autostart:** In Docker Desktop „Start Docker Desktop when you sign in" aktivieren. Die Einstellung
  `restart: unless-stopped` startet den Container danach selbst. Soll der Dienst vor der Anmeldung laufen,
  Docker Desktop als Dienst bzw. über die Aufgabenplanung starten oder Docker Engine direkt in WSL 2 betreiben.
- **Firewall:** Eingehend TCP 80 und 443 (und UDP 443 für HTTP/3) erlauben, z. B. in einer Administrator-PowerShell:

  ```
  New-NetFirewallRule -DisplayName "PageFliqqer HTTP/HTTPS" -Direction Inbound -Protocol TCP -LocalPort 80,443 -Action Allow
  New-NetFirewallRule -DisplayName "PageFliqqer HTTP/3" -Direction Inbound -Protocol UDP -LocalPort 443 -Action Allow
  ```

- **Pfade:** Es gibt keine Bind-Mounts; Zertifikate liegen in benannten Volumes (`caddy_data`). Wer doch Pfade
  einbindet, schreibt sie in Compose mit Schrägstrich (`C:/daten/...`) und legt das Projekt im Linux-Dateisystem
  von WSL 2 ab (`\\wsl$\...`), nicht unter `C:\`; das ist deutlich schneller.
- **Zeilenenden:** `.gitattributes` erzwingt LF für Skripte und Caddy-Dateien. Mit `core.autocrlf=true` ohne diese
  Datei bräche der Start des Containers (`entrypoint.sh`).
- **Kavita auf demselben Windows-Rechner:** `KAVITA_UPSTREAM=http://host.docker.internal:5000`; Kavita muss auf
  allen Schnittstellen lauschen, und die Windows-Firewall muss Port 5000 aus dem WSL-Netz zulassen.
- **Port 80/443 belegt** (z. B. durch IIS oder Skype-Reste): Anderen Dienst beenden oder `READER_HTTP_PORT` und
  `READER_HTTPS_PORT` ändern und einen vorgeschalteten Proxy verwenden.

## Prüfung (Abnahme von T-103)

Die folgenden Prüfungen laufen auf dem Zielsystem; die Spalte bleibt „nicht gemessen", bis sie dort ausgeführt wurden.

| Prüfung                                                                 | Linux          | Windows        |
| ----------------------------------------------------------------------- | -------------- | -------------- |
| `docker compose up -d` startet, `docker compose ps` zeigt „healthy"     | nicht gemessen | nicht gemessen |
| `https://<Hostname>/` lädt ohne Zertifikatswarnung                      | nicht gemessen | nicht gemessen |
| `https://<Hostname>/api/Health` liefert die Antwort von Kavita          | nicht gemessen | nicht gemessen |
| `https://<Hostname>/api/Admin/` liefert 404                             | nicht gemessen | nicht gemessen |
| `https://<Hostname>/items/42` direkt aufgerufen lädt die App            | nicht gemessen | nicht gemessen |
| Antwort enthält die CSP-Header laut oben; keine Verstöße in der Konsole | nicht gemessen | nicht gemessen |

Ohne Docker prüfbar: Allowlist und CSP-Aufteilung per `pnpm test` (`caddyfile.test.ts`).
Der Container selbst wurde auf dem Entwicklungsrechner nicht gestartet.
