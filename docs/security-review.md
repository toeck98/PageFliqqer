# Sicherheitsprüfung P8 (T-804)

Referenz: `T-804`, `NFR-04`, `NFR-05`, `NFR-09`, `D-05`, `D-06`. Stand: 2026-11-14, Branch `agent/p8-hardening`.
Nachtrag 2026-12-28 zu S-01 und S-02, Branch `fix/s01-s02-caddy-hardening`; die übrigen Befunde wurden dabei nicht neu
geprüft.

## Wie geprüft wurde, und was nicht

Diese Prüfung ist eine **Durchsicht des Quelltexts, der Konfiguration und der GitHub-Einstellungen** sowie automatische
Tests. Sie ist **kein Penetrationstest** und wurde **nicht gegen eine laufende Produktivinstallation** ausgeführt:

- Caddy konnte in der Entwicklungsumgebung nicht gestartet werden (kein Caddy, kein Container-Image verfügbar). Die
  Caddyfiles sind nur durch Textprüfung in Vitest abgedeckt, **nicht von Caddy selbst eingelesen** (`caddy validate`).
  Das gilt auch für den Nachtrag vom 2026-12-28: `caddy` ist nicht installiert, und ein Container stand nicht zur
  Verfügung. `caddy validate` wurde **nicht ausgeführt**, der Live-Test zu S-01 **nicht gemessen**.
- Der E2E-Lauf mit WebKit (`apps/web/e2e/security.spec.ts`), der die CSP gegen den lokalen Proxy prüft, wurde in dieser
  Sitzung **nicht ausgeführt**; die CI führt ihn bei jedem Pull Request aus.
- Auf einem iPad und gegen einen echten Kavita-Server wurde nichts gemessen („nicht gemessen“).

Schweregrade: **hoch** = Auth Key oder Daten sind von außen erreichbar bzw. ein Angreifer kann Code im Reader
ausführen; **mittel** = Schlüssel oder Schutzmaßnahmen sind nur für Betreiber oder bei zusätzlichen Fehlern betroffen,
oder ein dokumentierter Schutz fehlt; **niedrig** = Härtung, geringe Auswirkung; **Hinweis** = zur Kenntnis.

## Ergebnis in Kürze

| Abnahmekriterium                                       | Ergebnis                                                                                                                                                                                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keine offenen Befunde mit hoher Schwere                | Nach dieser Durchsicht **keine** Befunde mit hoher Schwere offen. Mittlere Befunde sind offen: S-01 (umgesetzt, Prüfung mit Caddy steht aus), S-04 und S-05 (Einstellungen auf GitHub).                                         |
| Allowlist enthält keinen Pfad, den die App nicht nutzt | **Auf Ebene der Gruppen erfüllt** (S-02 behoben): Alle fünf unbenutzten Gruppen wurden entfernt, ein Test lässt keine Ausnahme mehr zu. Restrisiko: Gruppen sind Präfixe und geben mehr Pfade frei, als die App aufruft (S-03). |

## Befunde

| ID   | Schwere | Status                             | Befund                                                                                                                    |
| ---- | ------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| S-01 | mittel  | **umgesetzt, Prüfung offen**       | Caddy kann bei Fehlern des Upstreams die Anfrage samt Header `X-Api-Key` und Query `apiKey` ins Fehlerprotokoll schreiben |
| S-02 | mittel  | **behoben**                        | Allowlist enthielt fünf Gruppen, die die App nicht aufruft; alle entfernt                                                 |
| S-03 | niedrig | offen (Empfehlung)                 | Allowlist-Gruppen sind Präfixe und lassen mehr Endpunkte zu als die App nutzt                                             |
| S-04 | mittel  | **offen** (Einstellung auf GitHub) | Dependabot-Sicherheitsmeldungen und Code Scanning sind für das Repository nicht aktiv                                     |
| S-05 | mittel  | **offen** (Einstellung auf GitHub) | Ruleset für den Hauptzweig nicht angewendet; Standardzweig ist `agent/p0-foundation`, Workflows erwarten `main`           |
| S-06 | niedrig | offen (Empfehlung)                 | Workflow `kavita-api-drift` verarbeitet fremde Daten mit Schreibrechten                                                   |
| S-07 | niedrig | offen (Empfehlung)                 | Docker-Updater prüft keine Image-Signatur; Herkunftsnachweise privater Repositories ungeklärt                             |
| S-08 | niedrig | offen                              | `pnpm audit --prod`: zwei Meldungen (moderate, low) in Build-Werkzeugen                                                   |
| S-09 | Hinweis | –                                  | Header: kein `Permissions-Policy`, HSTS ohne `includeSubDomains`; Reader-Container läuft als root                         |

### S-01 – Auth Key im Fehlerprotokoll von Caddy (mittel, umgesetzt, Prüfung offen)

**Beobachtung/Annahme.** Der Auth Key gelangt über den Header `x-api-key` zu Caddy; für `/api/Reader/image` und
`/api/Reader/thumbnail` setzt Caddy ihn zusätzlich in den Query (`apiKey`). Zugriffsprotokolle sind aus, und für die
beiden Bild-Routen steht `log_skip`. **Nicht berücksichtigt** ist das _Fehlerprotokoll_: Nach unserem Kenntnisstand
schreibt Caddy bei Fehlern von `reverse_proxy` (z. B. Kavita nicht erreichbar, Zeitüberschreitung) einen Eintrag der
Quelle `http.log.error` auf `stderr` (Docker-Log bzw. Journal), der das Anfrageobjekt mit Methode, URI und Headern
enthält. Caddy schwärzt von sich aus nur `Cookie`, `Set-Cookie`, `Authorization` und `Proxy-Authorization`, nicht
`X-Api-Key`. Damit stünde der Schlüssel jedes Nutzers, dessen Anfrage fehlschlägt, im Protokoll des Servers.

**Das wurde nicht reproduziert** (kein laufender Caddy), die Annahme stützt sich auf das Verhalten von Caddy, wie es uns
bekannt ist, und ist vor einer Entscheidung zu prüfen.

**Auswirkung.** Nur Personen mit Zugriff auf Docker-Logs bzw. das Journal des Servers können den Schlüssel lesen; der
Schlüssel erlaubt Zugriff auf die Kavita-Daten dieses Nutzers (Lesen und Lesestand). Daher mittel, nicht hoch.

**Umgesetzt (2026-12-28).** Der globale Block aller vier Caddyfiles (`deploy/docker/Caddyfile`, `Caddyfile.staging`,
`deploy/native-linux/Caddyfile`, `deploy/native-windows/Caddyfile`) filtert das Standardprotokoll:

```
log {
	format filter {
		wrap json
		fields {
			request>headers>X-Api-Key delete
			request>uri query {
				delete apiKey
			}
		}
	}
}
```

- `wrap json` statt `wrap console` aus dem früheren Vorschlag: Ohne Terminal (Docker, journald, Windows-Dienst)
  protokolliert Caddy ohnehin als JSON, das Format ändert sich also nicht.
- Der Block steht fest in den Caddyfiles. Die erzeugte `global.caddy` wird in denselben globalen Block importiert und
  enthält weiterhin nur `email`; es entsteht kein zweiter Block. Die Skripte zur Konfiguration sind unverändert.
- Die Tests (`caddyfile.test.ts`, `caddyfile-variants.test.ts`) prüfen nur den Text, nicht das Verhalten von Caddy.

**Noch offen.** `caddy validate` wurde **nicht ausgeführt**, der Live-Test **nicht gemessen** (kein Caddy vorhanden).
Die CI startet Caddy nicht, und der Release-Workflow baut das Image, ohne es zu starten. Ein Syntaxfehler fiele erst
beim Start auf (`entrypoint.sh` bricht dann ab). Deshalb **vor dem Zusammenführen** prüfen, z. B.:

```
docker build -f deploy/docker/Dockerfile -t reader-s01 .
docker run --rm -e TLS_MODE=off -e KAVITA_UPSTREAM=http://127.0.0.1:9 -p 8080:80 reader-s01
```

Das Startskript führt `caddy validate` selbst aus; `KAVITA_UPSTREAM` zeigt absichtlich ins Leere. Danach in einer
zweiten Konsole mit einem erfundenen Schlüssel aufrufen und die Ausgabe des Containers nach `TESTKEY` durchsuchen
(erwartet: Fehlereinträge ohne Treffer):

```
curl -H 'x-api-key: TESTKEY0123456789' 'http://127.0.0.1:8080/api/Reader/image?chapterId=1&page=0'
curl -H 'x-api-key: TESTKEY0123456789' 'http://127.0.0.1:8080/api/Library/libraries?apiKey=TESTKEY0123456789'
```

**Mögliches Restrisiko: OPDS (nicht geprüft).** Mit `OPDS_KAVITA=on` setzt Caddy den Schlüssel in den **Pfad**
(`/api/opds/<Schlüssel>/…`). Der Filter entfernt Header und Query-Parameter, keine Pfadteile. Nach unserem
Kenntnisstand enthält `http.log.error` die ursprüngliche Anfrage vor dem Umschreiben; Meldungen von `reverse_proxy`
selbst (z. B. bei abgebrochener Antwort oder im Debug-Level) könnten aber die weitergeleitete URI enthalten. Die
Prüfung deshalb mit `-e OPDS_KAVITA=on` und `http://127.0.0.1:8080/opds/kavita/` wiederholen.

**Bestehende Installationen.** Docker erhält das Caddyfile mit dem neuen Image. Die nativen Update-Skripte tauschen
das Caddyfile **nicht** aus: `install.sh` bzw. `Install-Reader.ps1` aus der neuen Version erneut ausführen.

Bis zur Prüfung: Zugriff auf die Protokolle des Servers beschränken und Protokolle nicht an Dritte weitergeben. Bereits
geschriebene Protokolle können Schlüssel enthalten; der Filter wirkt nicht rückwirkend.

### S-02 – Allowlist zu breit (mittel, behoben)

Abgleich der Allowlist (`architecture.proxy.api_allowlist`, vier Caddyfiles) mit den Pfaden, die der Client
(`packages/kavita-api/src/api.ts`) und die Web-App tatsächlich aufrufen, sowie mit `architecture.api_contract`:

| Gruppe der Allowlist                                            | Von der App genutzt?                                                                                               |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `Health`, `Plugin/`, `Server/server-info-slim`                  | ja (`/api/Health`, `/api/Plugin/authkey-expires`, `/api/Server/server-info-slim`)                                  |
| `Account/refresh-account`, `Library/libraries`                  | ja                                                                                                                 |
| `Series/`, `Search/`, `Image/`, `Reader/`, `Book/`, `Download/` | ja (jeweils mehrere Endpunkte)                                                                                     |
| `Collection`, `ReadingList`, `want-to-read`                     | ja                                                                                                                 |
| `Volume`, `Chapter`                                             | **nein**, entfernt (nicht im Vertrag; Bänden und Kapiteln begegnet die App über `Series/volumes` und `Reader/…`)   |
| `reading-profile`                                               | **nein**, entfernt (nicht im Vertrag; Übernahme von Reading Profiles ist eine optionale, nicht umgesetzte Aufgabe) |
| `Rating/`, `Annotation`                                         | **nein**, entfernt am 2026-12-28 samt den optionalen Vertragsendpunkten A-47 bis A-52                              |

**Behoben (2026-12-28, Entscheidung des Auftraggebers).** A-47 bis A-52 sind aus `architecture.api_contract` entfernt,
`/api/Rating/` und `/api/Annotation` aus `architecture.proxy.api_allowlist` und allen vier Caddyfiles. Damit entfallen
auch die schreibenden Endpunkte (`POST`, `DELETE`) dieser Gruppen. Die Outbox-Arten `rating` und `annotation` bleiben in
Schema und Sicherung, damit bestehende Daten kompatibel bleiben. Wer die Funktionen baut (T-613, T-614), muss
Endpunkte, Allowlist und Caddyfiles wieder ergänzen.

Geändert in T-804 und im Nachtrag: die vier Caddyfiles, `plan/plan.yaml` und `caddyfile.test.ts`. Der Test
`packages/kavita-api/src/allowlist.test.ts` (läuft mit `pnpm test`) prüft: Jeder im Quelltext gefundene Pfad ist
freigegeben, jede Gruppe wird von mindestens einem Pfad genutzt (ohne Ausnahme), plan.yaml und alle vier Caddyfiles
nennen dieselben Gruppen, und jeder genutzte Pfad steht in `architecture.api_contract` (NFR-12).

Nicht Teil des Abgleichs: der Übersetzungsdienst; er spricht Kavita direkt über `KAVITA_UPSTREAM` an, nicht über die
Allowlist.

### S-03 – Gruppen sind Präfixe (niedrig, offen, Empfehlung)

`Series/`, `Reader/`, `Book/`, `Download/`, `Image/`, `Search/`, `Plugin/` geben jeweils alle Pfade darunter frei, auch
solche, die die App nicht aufruft und die Kavita je nach Rechten des Auth Keys ausführt (z. B. schreibende
Endpunkte unter `Series/`). Die Rechte des Schlüssels in Kavita begrenzen das; die Allowlist ist eine zusätzliche Schicht.
Eine Verschärfung auf exakte Pfade (mit Mustern für Zahlen, z. B. `Series/[0-9]+$`, `Book/[0-9]+/(book-info|chapters|book-page|book-resources)$`)
ist machbar und durch den neuen Test absicherbar, wurde hier aber nicht umgesetzt, weil sie ohne laufenden Caddy
ungeprüft in die Produktivdatei käme. Empfehlung für Version 1.1.

### Auth Key: Logs, URLs, Exporte (geprüft, keine Befunde)

| Stelle                          | Befund                                                                                                                                                                                                                                                             | Absicherung                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| Speicherort                     | Nur Tabelle `auth` in IndexedDB (`storage/repos/auth.ts`) und Header `x-api-key` (`packages/kavita-api/src/client.ts`).                                                                                                                                            | Quelltext-Durchsicht aller `authKey`/`apiKey`                         |
| URLs im Browser                 | Der Client sendet den Schlüssel nie im Query (D-06). Fehlertexte des Clients enthalten nur Methode und Pfad (`url.pathname`). Der `apiKey` in URLs eingebetteter EPUB-Ressourcen wird beim Speichern entfernt.                                                     | `e2e/setup.spec.ts` prüft alle Anfrage-URLs; `epub/resources.test.ts` |
| Protokoll der App (Diagnose)    | `app/log.ts` schwärzt den bekannten Schlüssel an jeder Fundstelle, `apiKey=`, `x-api-key`, `Bearer`, und Werte unter Schlüsselnamen wie `authKey`, `token`, `password`.                                                                                            | `app/log.test.ts`                                                     |
| Diagnose-Export                 | Enthält den Schlüssel nicht, auch wenn er in Einträgen steckt.                                                                                                                                                                                                     | `app/log.test.ts` („enthält den Test-Key nicht“)                      |
| Sicherung der Lesestände (JSON) | Enthält keine Tabelle `auth`; ein untergeschobenes Feld `authKey` oder ein unbekanntes Feld wird beim Einlesen verworfen und gelangt nicht in die Daten.                                                                                                           | `sync/backup.test.ts`                                                 |
| Konsole                         | Im eigenen Quelltext kein `console.*` (außer dem Entwicklungsmodus von `log.ts`). Im gebauten Bundle stammen alle `console`-Aufrufe aus Dexie und Svelte; keiner gibt Header oder Schlüssel aus. Am iPad ist ohnehin keine Konsole erreichbar (kein Mac, Q-05).    | Suche im Quelltext und im Ordner `apps/web/build`                     |
| Service Worker                  | `/api/`, `/translate/` und `/opds/` laufen am Cache vorbei (`service-worker/routing.ts`); Antworten mit Schlüsselbezug werden nicht zwischengespeichert.                                                                                                           | `service-worker/routing.test.ts`                                      |
| Übersetzungsdienst              | Protokoll schwärzt Felder mit sensiblen Namen; der Aufrufer erscheint nur als gekürzter SHA-256 (`keyId`, 8 Zeichen). Der Schlüssel geht nie an den Modell-Anbieter.                                                                                               | `apps/translator/test/` (Logs ohne Auth Key)                          |
| Caddy                           | Zugriffsprotokolle aus, `log_skip` für die Bild-Routen. **Fehlerprotokoll: siehe S-01.**                                                                                                                                                                           | Textprüfung in `caddyfile-variants.test.ts`                           |
| Update-Skripte (neu in P8)      | Token aus `update.env` wird nicht ausgegeben und nicht als Argument übergeben (`curl --config` über Prozess-Substitution; Windows: Header im Objekt). `update.env` ist 0600 bzw. nur SYSTEM/Administratoren. `reader.env` mit DNS-Token wird nur von root gelesen. | Durchsicht der Skripte (nicht ausgeführt)                             |

Der eigene Bündelzustand enthält keinen Auth Key in Fixtures oder Beispielantworten (AGENTS.md); dort stehen nur
erfundene Test-Schlüssel wie `mock-auth-key-0000000000000000`.

### Content-Security-Policy (geprüft, ohne Befund)

Geprüft wurde der gebaute Zustand (`apps/web/build/200.html`) und der Header in den Caddyfiles:

- Meta-Tag von SvelteKit: `object-src 'none'; script-src 'self' 'sha256-…'; base-uri 'self'`. Der Hash gehört zum
  Inline-Startskript und ändert sich mit jedem Build.
- Header von Caddy: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:;
font-src 'self' blob: data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self';
frame-ancestors 'none'`. Beide Richtlinien gelten gleichzeitig, ein Skript muss beide erfüllen; wirksam gegen
  eingeschleuste Inline-Skripte ist der Hash. `'unsafe-eval'` und Fremd-Hosts kommen nicht vor.
- Zwei dokumentierte Abstriche: `'unsafe-inline'` im `script-src` des Headers (nur, damit der Header das Startskript
  nicht ablehnt) und `style-src 'unsafe-inline'` (Svelte-Stile, Reader-Layout). Fremde Inhalte (EPUB) laufen im Shadow
  DOM nach Bereinigung (T-502, ADR 0008) und können keine Skripte ausführen.
- `connect-src 'self'`: Übersetzung läuft über denselben Ursprung (`/translate/`), keine Verbindung zu Dritten ohne
  Konfiguration (NFR-09).

Geprüft **mit Tests**: `caddyfile.test.ts` (Aufteilung der Direktiven, kein Hash im Header, kein `unsafe-eval`),
`caddyfile-variants.test.ts` (alle drei Caddyfiles regelgleich), E2E `security.spec.ts` (App startet ohne Verstoß;
fremdes Inline-Skript wird blockiert). **Nicht gemessen:** Verstöße im Betrieb auf dem iPad („CSP im Betrieb“ laut
Aufgabenbeschreibung); dafür gibt es keine Konsole ohne Mac. Hinweis für den Gerätetest: Eine Seite, die nach einem
Update nicht startet, ist das sichtbare Zeichen eines CSP-Verstoßes.

### Sicherheits-Header (geprüft, ohne Befund)

`Strict-Transport-Security: max-age=31536000`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
`Server` entfernt, `frame-ancestors 'none'` (statt `X-Frame-Options`). Alle drei Caddyfiles führen dieselben Header
(Test). Bei `TLS_MODE=off` setzt Caddy den Header HSTS auf einer Klartext-Verbindung; Browser ignorieren ihn dort, der
vorgeschaltete TLS-Proxy sollte ihn selbst senden.

### S-04 – Dependabot-Alerts und Code Scanning (mittel, offen)

Abfrage der GitHub-API am 2026-11-14 (`gh api`):

- `repos/…/dependabot/alerts`: **„Dependabot alerts are disabled for this repository.“** Die Versions-Updates aus
  `.github/dependabot.yml` sind davon getrennt; ob sie laufen, war nicht abrufbar.
- `repos/…/code-scanning/alerts`: **„Code scanning is not enabled for this repository.“** Der Job `codeql / analyze`
  läuft nur bei `github.repository_visibility == 'public'`; das Repository ist **privat**, der Job wird also übersprungen.

Damit sind CodeQL- und Dependabot-Befunde **nicht abgearbeitet, weil es keine gibt, die einsehbar wären** — das ist
keine Entwarnung. NFR-08 („Dependabot aktiv“) ist ohne eingeschaltete Meldungen nicht belegt. **Handlung des
Betreibers:** Einstellungen › Code security: „Dependabot alerts“ einschalten; Code Scanning einschalten, sobald das
Repository öffentlich ist oder der Tarif es für private Repositories erlaubt. Ersatzweise `pnpm audit` regelmäßig (S-08).

### S-05 – Ruleset und Standardzweig (mittel, offen)

- `repos/…/rulesets` liefert eine leere Liste: Das Ruleset aus `.github/rulesets/main.json` (Pull Request, lineare
  Historie, Pflichtprüfungen) ist **nicht angewendet** (Hinweis im `.github/rulesets/README.md` stimmt damit überein).
- Der Standardzweig des Repositories heißt `agent/p0-foundation`, nicht `main`. Die Workflows `release` (Tag und
  Release) und `codeql` hängen an `push` auf `main`; das Ruleset zielt auf `~DEFAULT_BRANCH`. Solange `main` nicht
  existiert und Standardzweig ist, entsteht **kein Release** (`release-please` läuft nie).

**Handlung des Betreibers:** `main` anlegen und zum Standardzweig machen, die Pflichtprüfungen einmal laufen lassen, dann
Ruleset anlegen (Befehl im README der Rulesets).

### S-06 – Workflow kavita-api-drift (niedrig, offen)

Der Workflow lädt wöchentlich `openapi.json` aus dem Zweig `develop` von Kavita, führt damit `openapi-typescript` und die
Tests aus und pusht mit `contents: write`, `pull-requests: write`, `issues: write` (`persist-credentials: true`).
Eine manipulierte Spezifikation könnte den Generator zu unerwarteter Ausgabe bringen. Gemildert wird das dadurch, dass
nur ein Pull Request entsteht (kein automatisches Zusammenführen) und die Rechte auf diesen Job begrenzt sind.
Empfehlung: Spezifikation vor der Verarbeitung auf Größe und Schema prüfen; Pull Requests des Bots nie ungeprüft
zusammenführen.

### Rechte der Workflows (geprüft)

| Workflow               | Rechte                                                                                                                                                                                                                                                 | Bewertung                                                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`               | `contents: read` (global); alle Jobs ohne weitere Rechte; Auslöser `pull_request` und `push` auf `main`; `persist-credentials: false`                                                                                                                  | in Ordnung. Der neue Schritt „Bundle-Budget prüfen“ (T-805) braucht keine zusätzlichen Rechte.                                                                                                 |
| `plan.yml`             | `contents: read`; nur `sync-issues` (nur `workflow_dispatch`) mit `issues: write`                                                                                                                                                                      | in Ordnung                                                                                                                                                                                     |
| `codeql.yml`           | `contents: read`; `analyze` zusätzlich `security-events: write`                                                                                                                                                                                        | in Ordnung; läuft nur bei öffentlichem Repository (S-04)                                                                                                                                       |
| `kavita-api-drift.yml` | global `contents: read`; Job `contents`, `pull-requests`, `issues: write`                                                                                                                                                                              | siehe S-06                                                                                                                                                                                     |
| `release.yml`          | global `permissions: {}`; Jobs einzeln: `release-please` (`contents`, `pull-requests`: write), `static-artifact` (`contents: write`, `id-token: write`, `attestations: write`), `images` (`packages: write`, `id-token: write`, `attestations: write`) | Rechte minimal je Job. Auslöser `push` auf `main` und `workflow_dispatch`: Wer Schreibrecht hat, kann den Workflow von einem Zweig aus starten; das ist durch das Ruleset (S-05) zu begrenzen. |

Weitere Punkte: Alle `uses:` sind auf eine Commit-SHA festgeschrieben (Prüfung: kein `uses:` ohne 40-stellige SHA). Kein
Workflow nutzt `pull_request_target`. Wert aus Ereignissen (`tag_name`, `version`) gelangen über `env:` in die Shell, nicht
per `${{ }}` in den Skripttext. Das Standard-Token-Recht des Repositories (Einstellungen › Actions) war über die API
nicht lesbar („Resource not accessible by personal access token“) und ist **nicht geprüft**.

### S-07 – Docker-Updater und Herkunftsnachweise (niedrig, offen)

- `update.sh` und `Update-Docker.ps1` ziehen das Image `…:latest` (bzw. `READER_IMAGE`), ohne Signatur oder
  Herkunftsnachweis zu prüfen (die Images tragen einen Nachweis, `push-to-registry: true`; geprüft wird er nicht).
  Wer das braucht, setzt `READER_IMAGE` auf einen Digest oder prüft mit `gh attestation verify oci://…`.
- Die nativen Skripte verlangen den Nachweis, solange nicht `--skip-attestation` bzw. `-SkipAttestation` gesetzt ist. Ob
  GitHub Artifact Attestations für **private** Repositories in Ihrem Tarif verfügbar sind, wurde nicht geprüft; falls
  nicht, schlägt der Schritt im Release-Workflow fehl, und die Skripte lassen sich nur mit dem Schalter nutzen.
  Prüfsummen allein schützen nicht vor einem Angreifer mit Schreibzugriff auf das Release.

### S-08 – `pnpm audit --prod` (niedrig, offen)

Am 2026-11-14 gemeldet:

| Schwere  | Paket       | Pfad                                                           | Bewertung                                                                                                           |
| -------- | ----------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| moderate | `minimatch` | `apps/web › @inlang/paraglide-js › eslint › minimatch`         | Werkzeug zur Bauzeit (Dienst `eslint` aus Paraglide); im ausgelieferten Bundle nicht vorhanden (Textsuche im Build) |
| low      | `deepmerge` | `… › @sveltejs/kit › @sveltejs/vite-plugin-svelte › deepmerge` | Werkzeug zur Bauzeit; im Bundle nicht gefunden; kein Patch verfügbar (`Patched versions: <0.0.0`)                   |

Keine Auswirkung auf die ausgelieferte App erkennbar; bei einer neuen Version von `@inlang/paraglide-js` aktualisieren
(Dependabot-Gruppe `minor-and-patch`). `pnpm audit` ist keine Vollständigkeitsprüfung (Datenbank von npm).

### S-09 – Hinweise

- Kein `Permissions-Policy`-Header; die App nutzt Kamera, Mikrofon und Standort nicht. Ergänzbar, ohne Wirkung auf die App.
- HSTS ohne `includeSubDomains` und ohne `preload`: bewusst, weil die Domain auch andere Dienste tragen kann.
- Das Reader-Image läuft mit dem Standardbenutzer des Caddy-Images (root), Caddy bindet Port 80/443. Der
  Übersetzungsdienst läuft dagegen mit `read_only`, `cap_drop: ALL` und `no-new-privileges`. Ein unprivilegierter Betrieb
  des Readers ist denkbar (`cap_add: NET_BIND_SERVICE`), wurde nicht umgesetzt.
- Die nativen Dienste sind eingeschränkt: Linux-Update-Dienst mit `ProtectSystem=strict` und Schreibrecht nur auf
  `/var/www/reader`; Windows-Dienst unter `LocalService` mit Schreibrecht nur auf `data`. **Nicht erprobt** (keine
  Ausführung in dieser Umgebung).

## Offene Punkte für den Betreiber (Zusammenfassung)

1. S-01 prüfen: `caddy validate` und Live-Test (Fehlerprotokoll von Caddy, auch mit OPDS); native Installationen mit
   dem Installationsskript aktualisieren.
2. S-04: Dependabot-Alerts einschalten; Code Scanning, sobald möglich.
3. S-05: `main` als Standardzweig anlegen, Ruleset anwenden.
4. S-07: Entscheiden, ob `--skip-attestation` nötig ist (hängt vom Tarif ab).
5. Dieses Dokument nach der ersten Produktivinstallation um die Messungen am Gerät ergänzen (CSP im Betrieb).
