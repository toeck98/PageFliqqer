# Spike T-008: Kavita-API-Verträge

Status: **teilweise erledigt.** Quelltext- und Schemaprüfung sind abgeschlossen. Am eigenen Server
(Kavita **0.9.1.4** hinter nginx) wurden die lesenden Prüfpunkte von `probe.mjs` am 2026-11-13 gemessen. **Nicht
gemessen** sind die schreibende Prüfung (Prüfpunkt F: `pageNum`-Semantik, `lastModifiedUtc`), das Format von
`bookScrollId`, `get-progress` ohne Eintrag, die Bildformate (C-05) und die Pagination. Die Aufgabe ist damit
nicht abgenommen.

## Methode

1. `openapi.json` (Kavita, Branch `develop`, Version 0.9.1.22) gegen alle 52 Endpunkte aus
   `architecture.api_contract` geprüft: **alle vorhanden**, Methode und Pfad stimmen.
2. Quelltext von Kavita gelesen (`Kavita.Server/Controllers/ReaderController.cs`,
   `Kavita.Server/Controllers/BookController.cs`, `Kavita.Server/Middleware/AuthKeyAuthenticationHandler.cs`,
   `Kavita.Services/Reading/ReaderService.cs`, `Kavita.Services/BookService.cs`,
   `UI/Web/src/app/manga-reader/…`, `UI/Web/src/app/book-reader/…`).
3. Prüfskript `packages/mock-kavita/tools/probe.mjs` gegen den Mock-Server und am 2026-11-13 gegen den echten
   Kavita-Server des Nutzers (Version 0.9.1.4, nginx davor) ausgeführt. Der Bericht enthält keine geheimen Daten.

Der Quelltext gilt für `develop` (0.9.1.22), die Messung für die installierte Version 0.9.1.4. **Messung geht vor
Quelltext**; die beiden weichen an zwei Stellen ab (Seitenbild-Parameter, `book-page`-Antwortform).

## Messergebnisse am Server (Kavita 0.9.1.4)

| Prüfpunkt | Aufruf                                                                                                                                     | Ergebnis                                                                                                                                                                                                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A-01      | `GET /api/Health`                                                                                                                          | 200, Text `Ok` (`text/plain`)                                                                                                                                                                                                                                                                     |
| A-02      | `GET /api/Plugin/authkey-expires`                                                                                                          | 200, `{ expiresAt: string }`                                                                                                                                                                                                                                                                      |
| A-03      | `GET /api/Server/server-info-slim`                                                                                                         | 200, `kavitaVersion: '0.9.1.4'`                                                                                                                                                                                                                                                                   |
| C-01      | `GET /api/Reader/chapter-info` (`includeDimensions=true`, Archiv, 45 S.)                                                                   | 200; `pageDimensions` mit 45 Einträgen, **nullbasiert** (erste Seite 1988×3057, `isWide: false`), 3 Seiten mit `isWide: true`; `doublePairs` ist ein **Objekt** `{"0": number, …, "44": number}`, kein Array                                                                                      |
| C-02      | `GET /api/Reader/image` nur mit Header `x-api-key`                                                                                         | **400** Bad Request (`application/problem+json`)                                                                                                                                                                                                                                                  |
| C-03      | `GET /api/Reader/image` mit leerem `apiKey=`                                                                                               | **401**                                                                                                                                                                                                                                                                                           |
| C-04      | `GET /api/Reader/image` mit `apiKey` im Query                                                                                              | **200** (`image/jpeg`)                                                                                                                                                                                                                                                                            |
| C-02b     | `GET /api/Reader/thumbnail` nur mit Header                                                                                                 | **400**; mit `apiKey` im Query **200** (`image/png`)                                                                                                                                                                                                                                              |
| C-02c     | `GET /api/Image/series-cover`, `volume-cover`, `chapter-cover`, `readinglist-cover` und `GET /api/Book/{id}/book-resources` nur mit Header | **200** (kein Query-Parameter nötig). `book-resources`: `image/jpeg`, 849 993 Bytes (E-03)                                                                                                                                                                                                        |
| C-06      | `GET /api/Reader/get-progress`                                                                                                             | 200, `{ volumeId, chapterId, pageNum, seriesId, libraryId, bookScrollId: null, lastModifiedUtc: string }`                                                                                                                                                                                         |
| D-01      | PDF, 410 Seiten, erster Abruf (Kaltstart)                                                                                                  | Der vorgeschaltete **nginx lieferte nach 60 s 504**, während Kavita das PDF erstmals entpackte. Betrieb: `proxy_read_timeout` für `/api/Reader/` auf mindestens 180 s setzen. Messwerte zu Seiten und Bildformat des PDFs liegen nicht vor (nicht gemessen)                                       |
| E-01      | `GET /api/Book/{id}/book-info` und `…/chapters` (EPUB, 19 Seiten)                                                                          | beide 200 (`chapters` = Inhaltsverzeichnis)                                                                                                                                                                                                                                                       |
| E-02      | `GET /api/Book/{id}/book-page?page=n`                                                                                                      | 200, **rohes HTML als Text, kein JSON-String** (beginnt z. B. mit `<div class=" calibre"><style>…`); Stylesheets sind auf **`.book-content`** begrenzt (`.book-content .calibre`), **nicht** auf `.reading-section`; Ressourcen-URLs auch in `@font-face { src: url(…) }` innerhalb von `<style>` |
| E-03      | `GET /api/Book/{id}/book-resources?file=…` nur mit Header                                                                                  | 200 (`image/jpeg`)                                                                                                                                                                                                                                                                                |

Ressourcen-URLs haben die Form `//<HOST>/api/book/<id>/book-resources?apiKey=<IMAGE_ONLY_KEY>&file=…`
(Schlüssel und Host geschwärzt).

### Folgerungen

1. **`GET /api/Reader/image` und `/thumbnail` brauchen `apiKey` im Query.** Der Quelltextverdacht (nicht-nullbarer
   Parameter) hat sich bestätigt. Ein leerer Parameter ergibt 401, ein Platzhalter hilft nicht. Alle anderen
   geprüften Endpunkte, auch die Cover und `book-resources`, kommen mit dem Header aus.
   **Lösung (D-05/D-06, T-009, T-103):** Der Browser sendet weiterhin nur den Header `x-api-key`. Caddy setzt für
   genau `/api/Reader/image` und `/api/Reader/thumbnail` beim Weiterleiten `apiKey=<Wert des Headers>` in den
   Query (ersetzt einen vom Client mitgeschickten Wert) und protokolliert diese Anfragen nicht (`log_skip`).
   Umgesetzt in `deploy/docker/Caddyfile.staging`; die Konfiguration wurde bisher **nicht gestartet und nicht mit
   `caddy validate` geprüft**. Der Schlüssel steht nur zwischen Caddy und Kavita in der URL. Läuft vor Kavita ein
   weiterer Proxy (hier nginx), darf dieser den Query nicht protokollieren (Betrieb).
2. **Zeitlimit für Kaltstarts.** Das erste Entpacken eines PDFs dauerte länger als 60 s. Beteiligte Proxys
   (Caddy: `read_timeout 180s` im Staging-Caddyfile; nginx vor Kavita: `proxy_read_timeout` ≥ 180 s für
   `/api/Reader/`) müssen das zulassen. Die Download-Engine (T-203/T-401) braucht für den ersten Seitenabruf eines
   PDFs ein entsprechend großes Zeitlimit und Wiederholung.
3. **`book-page` liefert rohes HTML.** Der Client darf die Antwort nicht als JSON parsen (Quelltext und Mock
   behaupteten einen JSON-String); er liest `text()`. Der Wrapper des EPUB-Viewers (T-503) muss beide Klassen
   `reading-section book-content` setzen, damit Kavitas Stylesheets (auf `.book-content` begrenzt) greifen.
4. **Ressourcen-URLs auch in CSS.** Das Umschreiben und Laden von Ressourcen (T-502) muss `url(…)` in
   `<style>`-Blöcken und `@font-face` erfassen, nicht nur `src`/`href`-Attribute.
5. **`chapter-info`.** `pageDimensions` ist nullbasiert; `doublePairs` ein Objekt mit Seitenindex als
   Schlüssel (Typen und Fixtures entsprechend).

## Befunde je Punkt aus `to_confirm_in_spike`

| Punkt                                 | Befund aus Quelltext                                                                                                                                                                                                                                                                                                                                      | Am Server gemessen                                                                                                            |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Seitenbild nur mit Header `x-api-key` | Die Authentifizierung akzeptiert den Header (`ExtractAuthKey` prüft Query `apiKey`, dann Header `x-api-key`, dann Routenwert). `GetImage(…, string apiKey, …)` deklariert `apiKey` nicht-nullbar.                                                                                                                                                         | **Nein: 400.** Mit `apiKey` im Query 200. Caddy setzt den Parameter ein (siehe Folgerung 1)                                   |
| Leerer `apiKey`-Parameter             | Ein vorhandener, aber leerer Query-Parameter wird **vor** dem Header ausgewertet und ergibt „nicht angemeldet“.                                                                                                                                                                                                                                           | **Bestätigt: 401**                                                                                                            |
| `pageNum`-Semantik                    | `pageNum` ist die nullbasierte Seite, die gerade angezeigt wird. Auf der letzten Seite meldet der Kavita-Web-Reader beim Vorwärtsblättern `Seitenzahl` (also Index + 1). Der Server begrenzt auf `0..Seitenzahl`. Ein Kapitel zählt als gelesen, wenn `pagesRead >= pages`; `mark-chapter-read` setzt `pagesRead = pages`.                                | nicht gemessen (Prüfpunkt F, schreibt Lesestand)                                                                              |
| `lastModifiedUtc` bei `progress`      | Der Server setzt den Zeitstempel selbst; ein Wert im Body wird nicht verwendet. Wird derselbe `pageNum` mit derselben `bookScrollId` erneut gesendet, bleibt der Zeitstempel. Bei `pageNum = 0` ohne vorhandenen Eintrag wird kein Eintrag angelegt.                                                                                                      | nicht gemessen (F). `get-progress` liefert das Feld `lastModifiedUtc` als String (C-06)                                       |
| `get-progress` ohne Eintrag           | Nicht aus dem Quelltext geklärt. Der Mock liefert `pageNum 0` und `0001-01-01T00:00:00`.                                                                                                                                                                                                                                                                  | nicht gemessen (C-06 mit Eintrag: Form siehe oben, `bookScrollId: null`)                                                      |
| Struktur `book-page`                  | JSON-String mit HTML; Stylesheets auf `.reading-section` begrenzt; interne Links werden zu `href="javascript:void(0)"` mit `kavita-page` und `kavita-part`.                                                                                                                                                                                               | **Abweichung:** rohes HTML (kein JSON-String), Stylesheets auf `.book-content`. Links (`kavita-page`/`-part`): nicht gemessen |
| Form der Ressourcen-URLs              | `//<Host>/api/book/<chapterId>/book-resources?apiKey=<Schlüssel>&file=<Datei, URL-kodiert>`: protokollrelativ, Host der Anfrage, kleingeschriebener Pfad `book/`, Schlüssel im Query.                                                                                                                                                                     | **Bestätigt**, zusätzlich in `@font-face { src: url(…) }` innerhalb von `<style>`                                             |
| `bookScrollId`                        | Ein XPath des ersten sichtbaren Elements im Buchinhalt (`getFirstVisibleElementXPath`). Der Web-Reader entfernt vor dem Speichern das Gerüst-Präfix (`descopeBookReaderXpath`) und setzt es beim Laden wieder ein (`scopeBookReaderXpath`). Beginnt der XPath mit `id(`, bleibt er unverändert. Algorithmus für T-501 aus `reader.service.ts` übernehmen. | nicht gemessen (im Probelauf war `bookScrollId` `null`)                                                                       |
| Bildformate von `/api/Reader/image`   | Nicht aus dem Quelltext ableitbar.                                                                                                                                                                                                                                                                                                                        | Ein Abruf lieferte `image/jpeg`; Verteilung der ersten 20 Seiten (C-05) nicht gemessen; iPad-Darstellung separat              |

## Weitere Befunde mit Folgen für den Plan

1. **Buch-HTML enthält einen Schlüssel.** `BookService` bettet in alle Ressourcen-URLs einen systemerzeugten
   Schlüssel mit dem Namen „image-only“ ein (nicht den Auth Key des Nutzers); am Server bestätigt. Folgen für
   T-501: Gespeichertes Seiten-HTML darf ihn nicht enthalten (Schlüssel und Host beim Speichern entfernen,
   Ressourcen auf lokale Pfade umschreiben, auch in CSS). Er darf nicht in Logs oder Berichten stehen.
2. **Pfadschreibweise.** Kavita (ASP.NET) vergleicht Pfade ohne Beachtung der Schreibweise, das Buch-HTML
   verweist auf `/api/book/…`. Die Caddy-Allowlist ist case-sensitiv (`/api/Book/`). Der Client muss Ressourcen
   deshalb selbst mit der Schreibweise aus `openapi.json` abrufen (T-501, T-103).
3. **Pagination.** Seitenweise Listen liefern den Header `Pagination` mit JSON
   `{currentPage, itemsPerPage, totalItems, totalPages}` (Quelltext). Ohne `PageNumber`/`PageSize` wird die ganze
   Liste geliefert (Mock-Verhalten; am Server nicht bestätigt).

## Anleitung für die Messung am eigenen Server

```sh
# Auth Key in Kavita erzeugen: Benutzereinstellungen → Auth Keys. Nur lesende Prüfungen:
KAVITA_URL=https://<kavita> KAVITA_API_KEY=<Schlüssel> node packages/mock-kavita/tools/probe.mjs --out probe-report.json
```

- Schlüssel nur über die Umgebungsvariable übergeben. Der Bericht enthält keinen Schlüssel, keine Titel und keine
  Pfade (Struktur, Zahlen, Statuscodes), Schlüssel in URLs werden geschwärzt. Vor dem Einchecken trotzdem lesen.
- Liefert C-02 den Status 400, hängt das Skript für C-05 und D-01 `apiKey` an den Query (Kavita 0.9.1.4).
- Weitere Kapitel gezielt: `--image-chapter <id>`, `--pdf-chapter <id>`, `--epub-chapter <id>`.
- **Schreibende Prüfung** (Prüfpunkt F) nur mit `--write-progress <chapterId>` auf einem Testkapitel. Sie ändert den
  Lesestand dieses Kapitels und kann ihn nicht vollständig zurücksetzen (ein Fortschrittseintrag lässt sich über die
  API nicht löschen; das Skript setzt `pageNum` auf den alten Wert zurück).
- Ergebnisse in die Tabellen oben übertragen, Beispiele ohne persönliche Daten als Fixtures in
  `packages/mock-kavita/fixtures/` ablegen und `plan.yaml` (`api_contract`) bei Abweichungen korrigieren.

## Offen für die Abnahme

- [x] Lesende Messung am Server durchgeführt (Kavita 0.9.1.4, 2026-11-13)
- [ ] Prüfpunkt F (`pageNum`, `lastModifiedUtc`), `bookScrollId`, C-05 (Bildformate), PDF-Messwerte, `get-progress` ohne Eintrag
- [ ] Beispielantworten als Fixtures abgelegt (Mock an Befunde angleichen: `book-page` als rohes HTML, `doublePairs` als Objekt, `apiKey`-Pflicht bei `Reader/image`)
- [x] Abweichungen in `plan.yaml` korrigiert (siehe Commit zu T-008)
- [ ] `Caddyfile.staging` mit `caddy validate` und gegen den echten Server geprüft
