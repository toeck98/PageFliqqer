# Sicherheitsprüfung P8 (T-804)

Referenz: `T-804`, `NFR-04`, `NFR-05`, `NFR-09`, `D-05`, `D-06`. Stand: 2026-11-14, Branch `agent/p8-hardening`.

## Wie geprüft wurde, und was nicht

Diese Prüfung ist eine **Durchsicht des Quelltexts, der Konfiguration und der GitHub-Einstellungen** sowie automatische
Tests. Sie ist **kein Penetrationstest** und wurde **nicht gegen eine laufende Produktivinstallation** ausgeführt:

- Caddy konnte in der Entwicklungsumgebung nicht gestartet werden (kein Caddy, kein Container-Image verfügbar). Die
  Caddyfiles sind nur durch Textprüfung in Vitest abgedeckt, **nicht von Caddy selbst eingelesen** (`caddy validate`).
- Der E2E-Lauf mit WebKit (`apps/web/e2e/security.spec.ts`), der die CSP gegen den lokalen Proxy prüft, wurde in dieser
  Sitzung **nicht ausgeführt**; die CI führt ihn bei jedem Pull Request aus.
- Auf einem iPad und gegen einen echten Kavita-Server wurde nichts gemessen („nicht gemessen“).

Schweregrade: **hoch** = Auth Key oder Daten sind von außen erreichbar bzw. ein Angreifer kann Code im Reader
ausführen; **mittel** = Schlüssel oder Schutzmaßnahmen sind nur für Betreiber oder bei zusätzlichen Fehlern betroffen,
oder ein dokumentierter Schutz fehlt; **niedrig** = Härtung, geringe Auswirkung; **Hinweis** = zur Kenntnis.

## Ergebnis in Kürze

| Abnahmekriterium                                       | Ergebnis                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keine offenen Befunde mit hoher Schwere                | Nach dieser Durchsicht **keine** Befunde mit hoher Schwere offen. Mittlere Befunde sind offen: S-01 (Prüfung mit laufendem Caddy nötig), der Rest von S-02 (Entscheidung des Auftraggebers), S-04 und S-05 (Einstellungen auf GitHub).                                                    |
| Allowlist enthält keinen Pfad, den die App nicht nutzt | **Teilweise erfüllt** (S-02): Drei unbenutzte Gruppen wurden entfernt. Zwei (`Rating/`, `Annotation`) bleiben, weil der Plan sie als optionale Vertragsendpunkte verlangt; Entscheidung des Auftraggebers nötig. Ein Test hält den Zustand fest. Restrisiko: Gruppen sind Präfixe (S-03). |

## Befunde

| ID   | Schwere | Status                                    | Befund                                                                                                                                    |
| ---- | ------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| S-01 | mittel  | **offen, nicht reproduziert**             | Caddy kann bei Fehlern des Upstreams die Anfrage samt Header `X-Api-Key` und Query `apiKey` ins Fehlerprotokoll schreiben                 |
| S-02 | mittel  | **teilweise behoben, Entscheidung offen** | Allowlist enthielt fünf Gruppen, die die App nicht aufruft; drei entfernt, zwei (`Rating/`, `Annotation`) bleiben wegen des Plan-Vertrags |
| S-03 | niedrig | offen (Empfehlung)                        | Allowlist-Gruppen sind Präfixe und lassen mehr Endpunkte zu als die App nutzt                                                             |
| S-04 | mittel  | **offen** (Einstellung auf GitHub)        | Dependabot-Sicherheitsmeldungen und Code Scanning sind für das Repository nicht aktiv                                                     |
| S-05 | mittel  | **offen** (Einstellung auf GitHub)        | Ruleset für den Hauptzweig nicht angewendet; Standardzweig ist `agent/p0-foundation`, Workflows erwarten `main`                           |
| S-06 | niedrig | offen (Empfehlung)                        | Workflow `kavita-api-drift` verarbeitet fremde Daten mit Schreibrechten                                                                   |
| S-07 | niedrig | offen (Empfehlung)                        | Docker-Updater prüft keine Image-Signatur; Herkunftsnachweise privater Repositories ungeklärt                                             |
| S-08 | niedrig | offen                                     | `pnpm audit --prod`: zwei Meldungen (moderate, low) in Build-Werkzeugen                                                                   |
| S-09 | Hinweis | –                                         | Header: kein `Permissions-Policy`, HSTS ohne `includeSubDomains`; Reader-Container läuft als root                                         |

### S-01 – Auth Key im Fehlerprotokoll von Caddy (mittel, offen)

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

**Prüfung.** Kavita stoppen, `curl -H 'x-api-key: TESTKEY0123456789' 'https://<host>/api/Reader/image?chapterId=1&page=0'`
aufrufen, danach `docker compose logs reader` bzw. `journalctl -u caddy` nach `TESTKEY` durchsuchen.

**Vorschlag zur Behebung (nicht übernommen, weil hier nicht verifizierbar).** Im globalen Block aller drei Caddyfiles
das Standardprotokoll filtern; die Syntax ist vor der Übernahme mit `caddy validate` zu prüfen:

```
{
	admin off
	log {
		format filter {
			wrap console
			fields {
				request>headers>X-Api-Key delete
				request>uri query {
					delete apiKey
				}
			}
		}
	}
}
```

Ein ungeprüfter Eingriff in das produktive Caddyfile könnte den Start verhindern; deshalb steht die Änderung nicht im
Code. Nach der Übernahme gehören ein Test (`caddyfile.test.ts`: Block vorhanden) und die oben beschriebene Prüfung dazu.
Bis dahin: Zugriff auf die Protokolle des Servers beschränken und Protokolle nicht an Dritte weitergeben.

### S-02 – Allowlist zu breit (mittel, teilweise behoben)

Abgleich der Allowlist (`architecture.proxy.api_allowlist`, vier Caddyfiles) mit den Pfaden, die der Client
(`packages/kavita-api/src/api.ts`) und die Web-App tatsächlich aufrufen, sowie mit `architecture.api_contract`:

| Gruppe der Allowlist                                            | Von der App genutzt?                                                                                                                                                                                                                                 |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Health`, `Plugin/`, `Server/server-info-slim`                  | ja (`/api/Health`, `/api/Plugin/authkey-expires`, `/api/Server/server-info-slim`)                                                                                                                                                                    |
| `Account/refresh-account`, `Library/libraries`                  | ja                                                                                                                                                                                                                                                   |
| `Series/`, `Search/`, `Image/`, `Reader/`, `Book/`, `Download/` | ja (jeweils mehrere Endpunkte)                                                                                                                                                                                                                       |
| `Collection`, `ReadingList`, `want-to-read`                     | ja                                                                                                                                                                                                                                                   |
| `Volume`, `Chapter`                                             | **nein**, entfernt (nicht im Vertrag; Bänden und Kapiteln begegnet die App über `Series/volumes` und `Reader/…`)                                                                                                                                     |
| `reading-profile`                                               | **nein**, entfernt (nicht im Vertrag; Übernahme von Reading Profiles ist eine optionale, nicht umgesetzte Aufgabe)                                                                                                                                   |
| `Rating/`, `Annotation`                                         | **nein, aber geblieben:** Die Endpunkte A-47 bis A-52 stehen im Vertrag (`architecture.api_contract`, „optional“), und `pnpm plan:validate` verlangt jeden Vertragsendpunkt in der Allowlist. Sie gehören zu Funktionen, die noch nicht gebaut sind. |

**Entscheidung offen (Auftraggeber):** Entweder A-47 bis A-52 aus dem Vertrag nehmen und `Rating/` und `Annotation` aus
Allowlist und Caddyfiles entfernen (dann ist das Abnahmekriterium vollständig erfüllt; `allowlist.test.ts` verlangt dann in
der Ausnahmeliste keine Einträge mehr), oder die Freigabe bis zur Umsetzung der Funktionen bewusst behalten. Beide Gruppen
enthalten schreibende Endpunkte (`POST`, `DELETE`); solange die Funktionen fehlen, öffnet die Freigabe ohne Nutzen eine
zusätzliche Fläche, begrenzt nur durch die Rechte des Auth Keys in Kavita. Ich habe den Vertrag nicht ohne Rückfrage
verändert.

Geändert: `deploy/docker/Caddyfile`, `Caddyfile.staging`, `deploy/native-linux/Caddyfile`,
`deploy/native-windows/Caddyfile`, `plan/plan.yaml` und `caddyfile.test.ts`. Neuer Test
`packages/kavita-api/src/allowlist.test.ts` (läuft mit `pnpm test`): Jeder im Quelltext gefundene Pfad ist freigegeben,
jede Gruppe wird von mindestens einem Pfad genutzt (Ausnahme: ausdrücklich `Rating` und `Annotation`, nur solange sie im
Vertrag ausschließlich als „optional“ stehen), plan.yaml und alle Caddyfiles nennen dieselben Gruppen, und jeder genutzte
Pfad steht in `architecture.api_contract` (NFR-12). Wer später die Funktionen baut, braucht keine Änderung an der Liste;
wer eine neue Gruppe freigibt, muss sie nutzen oder in den Vertrag aufnehmen.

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

1. S-01 prüfen (Fehlerprotokoll von Caddy) und ggf. den Filterblock übernehmen.
   S-02 entscheiden: Rating/Annotation aus Vertrag und Allowlist nehmen oder bewusst behalten.
2. S-04: Dependabot-Alerts einschalten; Code Scanning, sobald möglich.
3. S-05: `main` als Standardzweig anlegen, Ruleset anwenden.
4. S-07: Entscheiden, ob `--skip-attestation` nötig ist (hängt vom Tarif ab).
5. Dieses Dokument nach der ersten Produktivinstallation um die Messungen am Gerät ergänzen (CSP im Betrieb).
