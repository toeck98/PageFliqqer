# OPDS-Quellen am Proxy freigeben

Aufgabe T-902 (Phase P9, Entscheidung D-21). Die App liest OPDS-Kataloge nie direkt von einem fremden Server,
sondern über feste Routen unter `/opds/` in Caddy. Der Betreiber legt fest, welche Quellen es gibt; Nutzer können in
der App kein Ziel eintragen.

> **Stand der Prüfung:** Die erzeugte Caddy-Konfiguration wurde **nicht gegen Caddy validiert** (im Entwicklungslauf
> stand weder `caddy` noch Docker zur Verfügung), und **nichts davon lief gegen einen echten Kavita-Server**. Die
> Skripte und die erzeugten Dateien sind per Unit-Test geprüft (`apps/web/src/lib/deploy/opds-routes.test.ts`); die
> Syntax der Caddy-Anweisungen folgt der Caddy-Dokumentation und ist ungeprüft. Vor dem Produktivbetrieb:
> `caddy validate` und die Prüfliste unten.

## Was freigegeben wird

| Adresse                | Wirkung                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `/opds/index.json`     | Liste der Quellen für die App: `{"sources":[{"name","displayName","kind"}]}`. Ohne Konfiguration eine leere Liste. |
| `/opds/kavita/…`       | Nur mit `OPDS_KAVITA=on`: Kavitas eigener OPDS-Server (`KAVITA_UPSTREAM`), mit dem Auth Key aus dem Header.        |
| `/opds/<name>/…`       | Nur für Namen in `OPDS_UPSTREAMS`: der eingetragene Server, Präfix entfernt, `Authorization` wird durchgereicht.   |
| alles andere `/opds/…` | 404.                                                                                                               |

`/opds/index.json` enthält Namen, Anzeigenamen und die Art (`kavita` oder `opds`), **keine** Adressen.

## Variablen

| Variable         | Wert                                       | Bedeutung                                                                                                                                                        |
| ---------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OPDS_KAVITA`    | `on` oder `off` (Standard `off`)           | Kavitas OPDS-Server unter `/opds/kavita/` freigeben.                                                                                                             |
| `OPDS_UPSTREAMS` | `name=Adresse`, durch Komma getrennt, leer | Weitere Server. Optional ein Anzeigename: `name\|Anzeigename=Adresse`. Beispiel: `calibre\|Calibre-Web=http://calibre-web:8083,komga=http://192.168.1.20:25600`. |

Regeln, die das Skript erzwingt (sonst bricht es mit einer Fehlermeldung ab, die Konfiguration bleibt dann unverändert):

- Name: `^[a-z][a-z0-9-]*$`, nicht `kavita` und nicht `index`, keine Doppelten.
- Adresse: `http://` oder `https://`, Host (auch IPv6 in eckigen Klammern) und optional Port, **ohne Pfad**
  (`reverse_proxy` erlaubt keinen). Das ist strenger als bei `KAVITA_UPSTREAM`.
- Anzeigename: 1 bis 40 Zeichen aus `A-Z a-z 0-9 Leerzeichen . _ -`.
- Zeilenumbrüche trennen Einträge wie Kommas; jeder Eintrag wird einzeln geprüft.

## Einrichtung

Die Skripte erzeugen aus den Variablen `opds.caddy` (die `handle`-Blöcke) und `opds-index.json` (die Quellenliste).
Die drei Caddyfiles binden `opds.caddy` per `import` ein.

### Docker

In `deploy/docker/.env`:

```
OPDS_KAVITA=on
OPDS_UPSTREAMS=
```

Dann `docker compose up -d`. Der Container ruft beim Start `reader-opds-routes.sh` auf (erzeugt
`/tmp/caddy/opds.caddy` und `/tmp/caddy/opds-index.json`). Bei ungültigen Werten startet der Container nicht und
meldet `opds-routes: …` im Log (`docker compose logs reader`).

Ein weiterer Server muss aus dem Container erreichbar sein, z. B. im selben Compose-Netz (`http://calibre-web:8083`)
oder auf dem Host (`http://host.docker.internal:8083`).

### Linux nativ

In `/etc/reader/reader.env`:

```
OPDS_KAVITA=on
OPDS_UPSTREAMS=
```

Dann `sudo reader-render-config && sudo systemctl restart caddy`. `reader-render-config` ruft
`/usr/local/sbin/reader-opds-routes` auf und schreibt `/etc/reader/caddy/opds.caddy` und `opds-index.json`. Ein
Update des Repositorys bringt das neue Skript erst mit `install.sh` (erneut ausführen) auf den Rechner.

### Windows nativ

In `C:\ProgramData\KavitaReader\reader.env`:

```
OPDS_KAVITA=on
OPDS_UPSTREAMS=
```

Dann `.\New-ReaderConfig.ps1` und `Restart-Service KavitaReader` (als Administrator). `New-ReaderConfig.ps1` ruft
`New-OpdsRoutes.ps1` auf und schreibt `<Base>\config\opds.caddy` und `opds-index.json`. Bei einer vorhandenen
Installation vorher `Install-Reader.ps1` erneut ausführen, damit `New-OpdsRoutes.ps1` nach `<Base>\bin` kommt und das
Caddyfile den neuen `import` enthält.

## Sicherheitsmodell

- **Der Auth Key steht nur im Header.** Die App sendet ihn wie bei jedem Abruf im Header `x-api-key` und nie in einer
  Adresse. Kavitas OPDS-Adresse verlangt ihn im Pfad (`/api/opds/<Schlüssel>/…`); Caddy setzt ihn beim Weiterleiten aus
  dem Header ein. Der Header wird vorher gegen `^[A-Za-z0-9_-]{1,128}$` geprüft, damit kein `/` oder `..` den Pfad zu
  Kavita verbiegen kann. Fehlt der Header oder passt er nicht, antwortet Caddy mit 401, ohne Kavita zu fragen.
- **Kein Zugriffsprotokoll mit Schlüssel.** Caddy schreibt standardmäßig kein Zugriffsprotokoll; alle OPDS-Blöcke
  tragen zusätzlich `log_skip`. Ob Caddys Fehlerprotokoll (nicht das Zugriffsprotokoll) bei einem Verbindungsfehler
  zu Kavita die umgeschriebene Adresse enthält, ist **nicht geprüft**; die Betreiberin sollte das Protokoll nach einem
  absichtlich herbeigeführten Fehler ansehen (siehe Prüfliste).
- **Antworten von Kavita enthalten den Schlüssel.** Kavitas Feeds tragen ihn in Links
  (`/api/opds/<Schlüssel>/…` und bei Covern `…/api/image/series-cover?seriesId=…&apiKey=<Schlüssel>`; so steht es im
  Quelltext, `Kavita.Services/OpdsService.cs`). Der Client schreibt alle Links auf `/opds/kavita/…` um und entfernt
  das Schlüssel-Segment und den Parameter `apiKey`; Cover-Links zeigen danach auf `/api/Image/…` (Großschreibung wie in
  der Allowlist) ohne Schlüssel und laufen mit dem Header. Das ist Aufgabe des Clients (T-903), nicht von Caddy; Caddy
  verändert keine Antworten.
- **Keine freien Ziele.** Es gibt nur `KAVITA_UPSTREAM` und die Namen in `OPDS_UPSTREAMS`. Alle Pfade werden mit
  Regex-Matchern verglichen, die Groß-/Kleinschreibung unterscheiden und am Anfang verankert sind. Alles Übrige unter
  `/opds/` liefert 404.
- **Weitere Server:** Der Header `Authorization` des Browsers geht unverändert an den Server (Basic). `x-api-key`
  wird dort nicht ausgewertet. Die App legt die Zugangsdaten nur in IndexedDB ab.
- **Lesestand beim Seitenabruf (nur Kavita, `/opds/kavita/image`).** Kavitas Bildroute speichert den Lesestand
  standardmäßig. Nach dem Quelltext (`OPDSController.GetPageStreamedImage`) lautet die Bedingung
  `!userAgent.StartsWith("Panels") || !saveProgress`; `saveProgress=false` unterdrückt das Speichern also **nicht**.
  Nur ein User-Agent, der mit `Panels` beginnt, bei weggelassenem `saveProgress` tut es. Caddy entfernt deshalb einen
  vom Client gesendeten Parameter `saveProgress` und setzt für diese eine Route den User-Agent
  `Panels (PageFliqqer)`, damit Herunterladen und Vorladen den Lesestand auf dem Server nicht verändern (FR-906; der
  Lesestand läuft allein über die Outbox der App). Das stützt sich auf den Quelltext des Zweigs `develop`; **gegen den
  echten Server und seine Version ist es nicht gemessen** (siehe `docs/spikes/T-901-opds.md`).

## Prüfliste (alles „nicht gemessen“)

Jeder Punkt braucht einen echten Caddy und einen echten Kavita-Server und ist nicht ausgeführt worden.

| Prüfpunkt                                                                                                                      | Ergebnis       |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| `caddy validate` mit der erzeugten `opds.caddy` (Docker, Linux, Windows)                                                       | nicht gemessen |
| `GET /opds/index.json` ohne Variablen liefert `{"sources":[]}` mit `Content-Type: application/json`                            | nicht gemessen |
| `GET /opds/kavita/` mit gültigem `x-api-key` liefert den Start-Feed (Atom-XML)                                                 | nicht gemessen |
| `GET /opds/kavita/` ohne `x-api-key` und mit `x-api-key: a/../b` liefert 401                                                   | nicht gemessen |
| Query (`?pageNumber=2`) bleibt beim Umschreiben erhalten                                                                       | nicht gemessen |
| `/opds/kavita/image?…&pageNumber=0` liefert ein Seitenbild; Server-Lesestand bleibt danach unverändert (User-Agent-Wirkung)    | nicht gemessen |
| `/opds/Kavita/` (andere Schreibweise) und `/opds/unbekannt/` liefern 404                                                       | nicht gemessen |
| Zugriffs- und Fehlerprotokoll von Caddy enthalten nach den Aufrufen oben den Auth Key nicht (auch nicht bei Verbindungsfehler) | nicht gemessen |
| Weiterer Server: Route erreicht das Ziel, `Authorization` kommt an, Adresse steht nicht in `/opds/index.json`                  | nicht gemessen |
| Windows: `New-OpdsRoutes.ps1` erzeugt dieselbe Konfiguration wie die Shell-Fassung                                             | nicht gemessen |
