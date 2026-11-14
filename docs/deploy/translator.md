# Übersetzungsdienst bereitstellen (optional)

Aufgabe T-706, Entscheidung D-16. Der Dienst übersetzt Sprechblasen im Online-Modus. Er ist **standardmäßig aus**:
Ohne Profil und ohne Konfiguration gibt es keinen Knopf in der App, keine Route und keine Verbindung zu Dritten
(NFR-09).

## Datenschutz: wohin gehen die Seitenbilder?

| Anbieter                                         | Was verlässt Ihren Server                                                                    |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| lokaler Modellserver (Ollama, LM Studio)         | nichts, solange der Modellserver in Ihrem Netz läuft                                         |
| Cloud-Anbieter (OpenAI-kompatible Schnittstelle) | Bildausschnitte bzw. ganze Seiten (JPEG) und die Namensliste der Serie gehen an den Anbieter |

Bei `mode=point` und `mode=region` geht nur ein Ausschnitt der Seite hinaus, bei `mode=page` die ganze Seite.
Die App nennt dem Nutzer Anbieter und Modell (Einstellungen, FR-805). Der Auth Key des Nutzers bleibt bei Kavita und
im Dienst: Er geht nie an den Modell-Anbieter. Der Anbieter-Schlüssel (`TRANSLATOR_API_KEY`) steht nur in der
Umgebung des Dienstes.

## Docker (empfohlen)

In `deploy/docker/.env`:

```
TRANSLATOR_UPSTREAM=http://translator:8787   # schaltet die Route /translate/ in Caddy frei
TRANSLATOR_BASE_URL=...                      # Beispiele unten
TRANSLATOR_MODEL=...
TRANSLATOR_API_KEY=...                       # leer bei lokalem Server
TRANSLATOR_DAILY_LIMIT=300                   # Seiten pro Tag und Auth Key
```

Dann:

```
cd deploy/docker
docker compose --profile translate up -d
```

- **Ohne** `--profile translate` startet der Dienst nicht. Ist `TRANSLATOR_UPSTREAM` leer, antwortet `/translate/`
  mit 404 und die App zeigt keine Übersetzungsfunktion.
- Mit Profil, aber ohne `TRANSLATOR_BASE_URL` und `TRANSLATOR_MODEL`, läuft der Dienst und meldet
  `enabled: false`. Er verschickt dann nichts.
- Der Dienst hat keinen veröffentlichten Port; er ist nur über Caddy unter `/translate/` erreichbar.
- Der Ergebnis-Cache liegt im Volume `translator_cache` (`/data/cache`) und überlebt Updates.
- Das Image `ghcr.io/<owner>/pagefliqqer-translator` entsteht im Release-Workflow neben dem Reader-Image. Selbst bauen:
  `docker compose --profile translate build translator`.
- Caddy wartet bis zu 240 s auf den Dienst (Seite von Kavita holen, dann das Modell; lokale Modelle brauchen oft
  über eine Minute).

## Konfiguration

| Variable                 | Standard            | Bedeutung                                                                                                |
| ------------------------ | ------------------- | -------------------------------------------------------------------------------------------------------- |
| `KAVITA_UPSTREAM`        | (Pflicht)           | Interne Adresse von Kavita; der Dienst holt Seitenbilder mit dem Key des Aufrufers                       |
| `TRANSLATOR_PROVIDER`    | `openai-compatible` | Adapter. `fake` nur für Tests (erfundene Antworten, kein Netz)                                           |
| `TRANSLATOR_BASE_URL`    | leer                | Basis-URL der OpenAI-kompatiblen Schnittstelle, z. B. `http://ollama:11434/v1`                           |
| `TRANSLATOR_MODEL`       | leer                | Name eines **bildfähigen** Modells                                                                       |
| `TRANSLATOR_API_KEY`     | leer                | Schlüssel des Anbieters (Secret); bei lokalem Server leer                                                |
| `TRANSLATOR_DAILY_LIMIT` | `300`               | Anfragen an das Modell pro Tag (UTC) und Auth Key; Cache-Treffer zählen nicht; Zähler im Arbeitsspeicher |
| `TRANSLATOR_CACHE_DIR`   | `./cache`           | Verzeichnis des Ergebnis-Caches (im Image: `/data/cache`)                                                |
| `TRANSLATOR_POINT_CROP`  | `0.35`              | Größe des Ausschnitts um den Tippunkt als Bruchteil der kürzeren Seite (0,1 bis 1); ungemessene Annahme  |
| `HOST`, `PORT`           | `127.0.0.1`, `8787` | Lauschadresse (im Image `0.0.0.0`)                                                                       |

`TRANSLATOR_BASE_URL` und `TRANSLATOR_MODEL` gehören zusammen: Ist nur eines gesetzt, bricht der Dienst beim Start mit
einer Meldung ab (die nur Variablennamen nennt). Leere Variablen gelten als nicht gesetzt.

Ein Wert für `TRANSLATOR_DAILY_LIMIT` zählt jede Anfrage, die tatsächlich das Modell erreicht (auch ein Tipp auf eine
einzelne Blase). Fehlgeschlagene Anfragen werden zurückgegeben.

## Beispielkonfigurationen

Welches Modell sich eignet, ist **nicht gemessen** (Spike T-701, `docs/spikes/T-701-uebersetzung.md`). Die Beispiele
zeigen nur die Form der Einstellungen; `<bildfähiges Modell>` ist durch ein Modell zu ersetzen, das Bildeingabe
über Chat-Completions unterstützt.

### Lokaler Modellserver (Ollama)

Ollama läuft auf dem Docker-Host; Modell vorher laden (`ollama pull <bildfähiges Modell>`).

```
TRANSLATOR_UPSTREAM=http://translator:8787
TRANSLATOR_BASE_URL=http://host.docker.internal:11434/v1
TRANSLATOR_MODEL=<bildfähiges Modell>
TRANSLATOR_API_KEY=
```

Läuft Ollama im selben Compose-Netz, z. B. `http://ollama:11434/v1`.

### Lokaler Modellserver (LM Studio)

```
TRANSLATOR_BASE_URL=http://host.docker.internal:1234/v1
TRANSLATOR_MODEL=<bildfähiges Modell>
TRANSLATOR_API_KEY=
```

Der lokale Server muss auf der Host-Schnittstelle erreichbar sein, nicht nur auf `127.0.0.1`.

### Cloud-Anbieter (OpenAI-kompatibel)

```
TRANSLATOR_BASE_URL=https://<Anbieter>/v1
TRANSLATOR_MODEL=<bildfähiges Modell>
TRANSLATOR_API_KEY=<Schlüssel des Anbieters>
TRANSLATOR_DAILY_LIMIT=100
```

Bei Cloud-Anbietern fallen Kosten pro Anfrage an und Bildausschnitte verlassen Ihr Netz (siehe oben). Das
Tageslimit begrenzt die Kosten pro Auth Key.

Der Dienst fordert als Antwortformat zuerst ein JSON-Schema an und fällt auf `json_object` zurück, wenn der Server das
Schema ablehnt.

## Native Bereitstellung

Beide Varianten setzen Node.js 22.18 oder neuer voraus und einen gebauten Dienst. Im Repository:

```
pnpm install --frozen-lockfile
pnpm --filter translator deploy --prod --legacy <Zielordner>
```

Der Zielordner enthält `src/`, `prompts/` und `node_modules/`.

### Linux (systemd)

```
sudo install -d /etc/reader
sudo install -m 0640 translator.env /etc/reader/translator.env      # Variablen wie oben, NAME=Wert je Zeile
sudo cp -r <Zielordner> /opt/reader-translator
sudo install -m 0644 deploy/native-linux/reader-translator.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now reader-translator
```

Die Unit läuft als `DynamicUser` mit gehärteter Umgebung; der Cache liegt unter `/var/lib/reader-translator/cache`.
Der Dienst lauscht auf `127.0.0.1:8787`; Caddy auf demselben Rechner bekommt `TRANSLATOR_UPSTREAM=http://127.0.0.1:8787`.
Prüfen: `curl http://127.0.0.1:8787/translate/healthz` (Antwort `ok`), Logs mit `journalctl -u reader-translator`.

### Windows

In einer Administrator-PowerShell:

```
.\deploy\native-windows\install-translator.ps1 -InstallDir C:\PageFliqqer\translator
```

Das Skript legt eine geplante Aufgabe an (Start beim Systemstart, als SYSTEM, Neustart bei Fehlern) und eine
Umgebungsdatei `C:\ProgramData\PageFliqqer\translator.env` mit Zugriff nur für SYSTEM und Administratoren. Variablen
dort eintragen, danach die Aufgabe neu starten (`Restart-ScheduledTask` bzw. Stop und Start). Entfernen mit
`-Uninstall`. Läuft Caddy in Docker Desktop und der Dienst nativ, muss er auf `0.0.0.0` lauschen (`HOST=0.0.0.0`) und
die Windows-Firewall den Zugriff aus dem Docker-Netz erlauben; `TRANSLATOR_UPSTREAM=http://host.docker.internal:8787`.

## Prüfen

```
curl -H "x-api-key: <Ihr Kavita Auth Key>" https://reader.example.org/translate/v1/capabilities
```

Antwort: `{"enabled":true,"provider":"openai-compatible","model":"…","targetLanguages":[…],"dailyLimit":300,"remainingToday":300}`.
Ohne Konfiguration steht dort `"enabled":false`. Den Key nie in Tickets, Logs oder Screenshots weitergeben.

Der Dienst schreibt strukturierte Logs (JSON, eine Zeile je Ereignis) ohne Auth Key und ohne Seiteninhalte.
Zur Zuordnung dient eine Kennung aus acht Hexzeichen (Anfang des SHA-256 des Keys).

## Stand

Die Bereitstellung ist in dieser Entwicklungsumgebung **nicht auf einem Zielsystem erprobt**: Dockerfile, Compose-Profil,
systemd-Unit und PowerShell-Skript wurden nicht gebaut bzw. ausgeführt (siehe `docs/device-tests/P7-translate.md`).
