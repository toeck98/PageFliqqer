# Spike T-008: Kavita-API-Verträge

Status: **teilweise erledigt.** Quelltext- und Schemaprüfung sind abgeschlossen. Die Messungen am eigenen
Server stehen aus, weil dafür ein Auth Key und Zugriff auf den Server nötig sind. Die Aufgabe ist damit nicht
abgenommen.

## Methode

1. `openapi.json` (Kavita, Branch `develop`, Version 0.9.1.22) gegen alle 52 Endpunkte aus
   `architecture.api_contract` geprüft: **alle vorhanden**, Methode und Pfad stimmen.
2. Quelltext von Kavita gelesen (`Kavita.Server/Controllers/ReaderController.cs`,
   `Kavita.Server/Controllers/BookController.cs`, `Kavita.Server/Middleware/AuthKeyAuthenticationHandler.cs`,
   `Kavita.Services/Reading/ReaderService.cs`, `Kavita.Services/BookService.cs`,
   `UI/Web/src/app/manga-reader/…`, `UI/Web/src/app/book-reader/…`).
3. Prüfskript `packages/mock-kavita/tools/probe.mjs` für den eigenen Server geschrieben. Es wurde bisher nur
   gegen den Mock-Server ausgeführt (dort funktioniert es), **nicht gegen einen echten Kavita-Server**.

Stand der Quelle: Abruf am 2026-11-13. Quelltextbefunde gelten für `develop`, nicht zwingend für die
installierte Version; deshalb die Messung am Server.

## Befunde je Punkt aus `to_confirm_in_spike`

| Punkt                                 | Befund aus Quelltext                                                                                                                                                                                                                                                                                                                                                                                                                 | Am Server gemessen                                             |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Seitenbild nur mit Header `x-api-key` | **Offen, Risiko.** Die Authentifizierung akzeptiert den Header (`ExtractAuthKey` prüft Query `apiKey`, dann Header `x-api-key`, dann Routenwert). Die Action `GetImage(int chapterId, int page, string apiKey, bool extractPdf = false)` hat `apiKey` aber als nicht-nullbaren Parameter; je nach ASP.NET-Einstellung kann das ein 400 ohne Query-Parameter ergeben. In `openapi.json` ist der Parameter nicht als Pflicht markiert. | ausstehend (`probe.mjs`, Prüfpunkte C-02 bis C-04)             |
| Leerer `apiKey`-Parameter             | Ein vorhandener, aber leerer Query-Parameter `apiKey` wird **vor** dem Header ausgewertet und ergibt „nicht angemeldet“. Ein Platzhalter-Parameter ist daher keine Lösung.                                                                                                                                                                                                                                                           | ausstehend (C-03)                                              |
| `pageNum`-Semantik                    | `pageNum` ist die nullbasierte Seite, die gerade angezeigt wird. Auf der letzten Seite meldet der Kavita-Web-Reader beim Vorwärtsblättern `Seitenzahl` (also Index + 1). Der Server begrenzt auf `0..Seitenzahl`. Ein Kapitel zählt als gelesen, wenn `pagesRead >= pages`; `mark-chapter-read` setzt `pagesRead = pages`.                                                                                                           | ausstehend (Prüfpunkt F, schreibt Lesestand)                   |
| `lastModifiedUtc` bei `progress`      | Der Server setzt den Zeitstempel selbst; ein Wert im Body (`ProgressDto.lastModifiedUtc`) wird beim Speichern nicht verwendet. Wird derselbe `pageNum` mit derselben `bookScrollId` erneut gesendet, passiert nichts, der Zeitstempel bleibt. Bei `pageNum = 0` ohne vorhandenen Eintrag wird gar kein Eintrag angelegt.                                                                                                             | ausstehend (F)                                                 |
| `get-progress` ohne Eintrag           | Nicht aus dem Quelltext geklärt. Der Mock liefert `pageNum 0` und `0001-01-01T00:00:00`.                                                                                                                                                                                                                                                                                                                                             | ausstehend                                                     |
| Struktur `book-page`                  | Ergebnis ist ein JSON-String mit HTML. Stylesheets werden eingebettet und auf `.reading-section` begrenzt, Bild-URLs werden umgeschrieben, interne Links werden zu `href="javascript:void(0)"` mit den Attributen `kavita-page` und `kavita-part`.                                                                                                                                                                                   | ausstehend (E-02)                                              |
| Form der Ressourcen-URLs              | `//<Host>/api/book/<chapterId>/book-resources?apiKey=<Schlüssel>&file=<Datei, URL-kodiert>`: **protokollrelativ**, mit dem Host der Anfrage, mit **kleingeschriebenem Pfad `book/`** und mit einem **Schlüssel im Query** (siehe unten).                                                                                                                                                                                             | ausstehend (E-02, E-03)                                        |
| `bookScrollId`                        | Ein XPath des ersten sichtbaren Elements im Buchinhalt (`getFirstVisibleElementXPath`). Der Web-Reader entfernt vor dem Speichern das Gerüst-Präfix (`descopeBookReaderXpath`) und setzt es beim Laden wieder ein (`scopeBookReaderXpath`). Beginnt der XPath mit `id(`, bleibt er unverändert. Den Algorithmus für T-501 aus `reader.service.ts` (Zeilen um `descopeBookReaderXpath`) übernehmen und mit echten Werten gegenprüfen. | ausstehend                                                     |
| Bildformate von `/api/Reader/image`   | Nicht aus dem Quelltext ableitbar (hängt vom Archivinhalt und der Konvertierung ab).                                                                                                                                                                                                                                                                                                                                                 | ausstehend (C-05); Darstellbarkeit auf dem iPad separat prüfen |

## Weitere Befunde mit Folgen für den Plan

1. **Buch-HTML enthält einen Schlüssel.** `BookService` bettet in alle Ressourcen-URLs einen systemerzeugten
   Schlüssel mit dem Namen „image-only“ ein (nicht den Auth Key des Nutzers). Folgen für T-501: Gespeichertes
   Seiten-HTML darf diesen Schlüssel nicht enthalten (Plan: „unbereinigt gespeichert“ in
   `architecture.data_model.opfs_layout` muss ergänzt werden: Schlüssel und Host beim Speichern entfernen,
   Ressourcen auf lokale Pfade umschreiben). Er darf auch nicht in Logs oder Berichten stehen.
2. **Pfadschreibweise.** Kavita (ASP.NET) vergleicht Pfade ohne Beachtung der Schreibweise, das Buch-HTML
   verweist auf `/api/book/…`. Die Caddy-Allowlist ist case-sensitiv (`/api/Book/`). Direkte Zugriffe auf die
   eingebetteten URLs über den Proxy ergäben 404. Der Client muss Ressourcen deshalb selbst mit der Schreibweise
   aus `openapi.json` abrufen (T-501, T-103).
3. **Pagination.** Seitenweise Listen liefern den Header `Pagination` mit JSON
   `{currentPage, itemsPerPage, totalItems, totalPages}` (aus `HttpExtensions.AddPaginationHeader`).
   Ohne `PageNumber`/`PageSize` wird die ganze Liste geliefert (Mock-Verhalten; am Server zu bestätigen).
4. **Fallback, falls `GetImage` den Query-Parameter verlangt.** Der Parameter `apiKey` darf nicht leer sein.
   Möglichkeit: Caddy setzt `apiKey` serverseitig aus dem Header `x-api-key` ein (ohne Protokollierung), analog
   zur OPDS-Route in `architecture.proxy`. Der Schlüssel stünde dann nur zwischen Caddy und Kavita in der URL.
   Entscheidung erst nach der Messung (D-06 betroffen).

## Anleitung für die Messung am eigenen Server

```sh
# Auth Key in Kavita erzeugen: Benutzereinstellungen → Auth Keys. Nur lesende Prüfungen:
KAVITA_URL=https://<kavita> KAVITA_API_KEY=<Schlüssel> node packages/mock-kavita/tools/probe.mjs --out probe-report.json
```

- Schlüssel nur über die Umgebungsvariable übergeben. Der Bericht enthält keinen Schlüssel, keine Titel und keine
  Pfade (Struktur, Zahlen, Statuscodes), Schlüssel in URLs werden geschwärzt. Vor dem Einchecken trotzdem lesen.
- Weitere Kapitel gezielt: `--image-chapter <id>`, `--pdf-chapter <id>`, `--epub-chapter <id>`.
- **Schreibende Prüfung** (Prüfpunkt F) nur mit `--write-progress <chapterId>` auf einem Testkapitel. Sie ändert den
  Lesestand dieses Kapitels und kann ihn nicht vollständig zurücksetzen (ein Fortschrittseintrag lässt sich über die
  API nicht löschen; der Skript setzt `pageNum` auf den alten Wert zurück).
- Ergebnisse in die Spalte „Am Server gemessen“ oben übertragen, Beispiele ohne persönliche Daten als Fixtures in
  `packages/mock-kavita/fixtures/` ablegen und `plan.yaml` (`api_contract`) bei Abweichungen korrigieren.

## Offen für die Abnahme

- [ ] Messung am Server durchgeführt, Spalte „Am Server gemessen“ ausgefüllt
- [ ] Beispielantworten als Fixtures abgelegt
- [ ] Abweichungen in `plan.yaml` korrigiert (bisher nur ergänzt, siehe Commit zu T-008)
