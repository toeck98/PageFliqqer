# Gerätetest P9 – OPDS-Quellen (iPad, echter Kavita-Server, echter Caddy)

Referenz: `T-911`, `T-901`, `T-902`, `FR-901`–`FR-906`, `NFR-07`, `NFR-13`, `D-21`

## Status

**nicht gemessen.** Die Entwicklungs- und CI-Umgebung läuft nur gegen `mock-kavita` und `mock-opds`. Es standen weder
ein iPad noch ein produktiver Kavita-Server noch ein Caddy zur Verfügung. Das Abnahmekriterium „Gerätetest bestanden
und protokolliert“ von `T-911` ist damit **offen**; ebenso „alle Abschlusskriterien von P9 erfüllt“. Ein Release 1.1.0
wurde **nicht** erzeugt (siehe Abschnitt „Was automatisch geprüft ist“).

## Voraussetzungen

- iPad mit installierter PWA, Kavita-Server (Version notieren), Reader mit Caddy (Docker oder nativ),
  `OPDS_KAVITA=on` in der Konfiguration (`docs/deploy/opds.md`). Vorher `caddy validate` (Punkt 1 der Prüfliste).
- Eine Bibliothek mit einem Comic- oder Manga-Archiv (CBZ) von mindestens 30 Seiten, davon eine Doppelseite, und einem
  EPUB oder PDF. Keine geschützten Werke in Berichten benennen.
- Auth Key nie in Screenshots, Protokollen oder Tickets; Caddy-Protokolle vor dem Weitergeben auf den Schlüssel prüfen.

| Feld                    | Wert           |
| ----------------------- | -------------- |
| Datum                   | nicht gemessen |
| iPad-Modell, iPadOS     | nicht gemessen |
| Kavita-Version          | nicht gemessen |
| Caddy-Version, Variante | nicht gemessen |
| App-Version (Commit)    | nicht gemessen |

## Prüfliste: Proxy und Sicherheit (`T-902`)

| Nr. | Prüfpunkt                                                                                                              | Erwartetes Ergebnis                                                                | Ergebnis       |
| --- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------- |
| 1   | `caddy validate` mit der erzeugten `opds.caddy` (Docker, Linux, Windows)                                               | Konfiguration gültig                                                               | nicht gemessen |
| 2   | `GET /opds/index.json` ohne `OPDS_KAVITA` und `OPDS_UPSTREAMS`                                                         | `{"sources":[]}`, `Content-Type: application/json`, keine Adressen                 | nicht gemessen |
| 3   | `GET /opds/kavita/` mit gültigem `x-api-key`                                                                           | Start-Feed (Atom)                                                                  | nicht gemessen |
| 4   | `GET /opds/kavita/` ohne und mit `x-api-key: a/../b`                                                                   | 401 ohne Anfrage an Kavita                                                         | nicht gemessen |
| 5   | `/opds/Kavita/`, `/opds/unbekannt/`                                                                                    | 404                                                                                | nicht gemessen |
| 6   | Zugriffs- und Fehlerprotokoll von Caddy nach den Aufrufen oben, auch bei absichtlich herbeigeführtem Verbindungsfehler | Auth Key kommt nirgends vor                                                        | nicht gemessen |
| 7   | Seitenabruf `/opds/kavita/image?…&pageNumber=0`, danach Lesestand in Kavita ansehen                                    | Bild kommt; Lesestand des Kapitels unverändert (Wirkung des Users-Agents `Panels`) | nicht gemessen |
| 8   | Browser-Entwicklerwerkzeuge (Safari am Mac): alle Adressen der App während der Prüfliste unten                         | Kein Auth Key in einer Adresse, weder Pfad noch Query                              | nicht gemessen |

## Prüfliste: Quelle und Katalog (`T-904`, `T-905`)

| Nr. | Prüfpunkt                                                    | Erwartetes Ergebnis                                                                             | Ergebnis       |
| --- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | -------------- |
| 9   | Einstellungen, Quellen                                       | Genau die freigegebene Quelle „Kavita“; keine Eingabe von Zugangsdaten                          | nicht gemessen |
| 10  | „Aktivieren und prüfen“                                      | Meldung „Quelle aktiviert“; Quelle erscheint in der Bibliothek; „Mit Suche“ angezeigt           | nicht gemessen |
| 11  | Katalog öffnen, bis zu einem einzelnen Eintrag navigieren    | Start, Bibliotheken, Serie, Band erreichbar; Cover erscheinen                                   | nicht gemessen |
| 12  | Lange Bibliothek (mehr als 20 Serien)                        | Weitere Einträge laden beim Scrollen nach (`rel=next`); iPad bleibt flüssig (Eindruck notieren) | nicht gemessen |
| 13  | Suche nach einem Serientitel                                 | Treffer erscheinen; Suchfeld fehlt, wenn der Server keine Beschreibung liefert                  | nicht gemessen |
| 14  | Besuchte Seite im Flugmodus erneut öffnen; unbesuchte öffnen | Besuchte Seite aus dem Zwischenspeicher mit Hinweis; unbesuchte meldet „nicht gespeichert“      | nicht gemessen |
| 15  | Eintrag ohne Page Streaming (EPUB, PDF) im Katalog           | Gekennzeichnet „nicht lesbar“, kein Lesen-Knopf                                                 | nicht gemessen |
| 16  | Quelle entfernen mit heruntergeladenem Inhalt                | Rückfrage nennt Zahl und Größe; Wahl „löschen“ entfernt die Dateien, Wahl „behalten“ lässt sie  | nicht gemessen |

## Prüfliste: Lesen, Herunterladen, Lesestand (`T-906`, `T-907`)

| Nr. | Prüfpunkt                                                                                    | Erwartetes Ergebnis                                                                                      | Ergebnis       |
| --- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------- |
| 17  | Eintrag mit Page Streaming öffnen                                                            | Bild-Reader mit allen Leserichtungen, Layouts und Gesten (FR-904)                                        | nicht gemessen |
| 18  | Kapitel mit Stand in Kavita öffnen                                                           | Öffnet auf dem Stand aus Kavita (Zählweise von `pse:lastRead` notieren: gelesene Seiten oder Seite ab 1) | nicht gemessen |
| 19  | Doppelseite im Doppelseiten-Layout während des Ladens                                        | Die aktuelle Seite springt nicht, wenn die Maße erst nach und nach bekannt werden                        | nicht gemessen |
| 20  | Netzwerkprotokoll: Seitenabrufe                                                              | Kein `maxWidth` bei Kavita (Vorlage nennt es nicht); Bildformat der Seiten notieren                      | nicht gemessen |
| 21  | Kapitel herunterladen, Download-Zentrale, Speicherverwaltung, Integritätsprüfung, Flug-Check | Erscheint wie ein Kavita-Kapitel; Integritätsprüfung ohne Befund                                         | nicht gemessen |
| 22  | Nach dem Herunterladen den Lesestand des Kapitels in Kavita ansehen                          | Unverändert (FR-906)                                                                                     | nicht gemessen |
| 23  | Flugmodus: heruntergeladenes Kapitel über die Quelle lesen, ans Ende blättern                | Lesbar; Sync-Anzeige meldet einen offenen Stand                                                          | nicht gemessen |
| 24  | Netz an, „Jetzt abgleichen“                                                                  | Der Stand steht in Kavita und in der nativen Ansicht der App (genau ein Stand je Kapitel)                | nicht gemessen |
| 25  | Dasselbe Kapitel nativ öffnen                                                                | Öffnet auf dem gemeldeten Stand                                                                          | nicht gemessen |
| 26  | Auth Key ungültig machen (in Kavita neu erzeugen), Katalog öffnen                            | Meldung „Zugang abgelehnt“, Weg zur Einrichtung; kein Absturz                                            | nicht gemessen |

## Offene Messungen aus dem Spike `T-901`

Die Punkte 1, 2, 7 und 9 des Spikes entscheiden, ob D-21 bestehen bleibt (`docs/spikes/T-901-opds.md`).

| Frage                                                                          | Ergebnis       |
| ------------------------------------------------------------------------------ | -------------- |
| Zählweise von `pse:lastRead` bei Kavita                                        | nicht gemessen |
| Wertet die OPDS-Bildroute `maxWidth` aus, obwohl die Vorlage es nicht nennt?   | nicht gemessen |
| Bildformate der OPDS-Bildroute (JPEG, PNG, WebP, AVIF)                         | nicht gemessen |
| Schreibt die Bildroute mit User-Agent `Panels` und ohne `saveProgress` nichts? | nicht gemessen |
| Antwort von Kavita auf einen falschen Schlüssel im Pfad                        | nicht gemessen |
| Enthält Caddys Fehlerprotokoll bei Verbindungsfehler den Schlüssel?            | nicht gemessen |

## Was automatisch geprüft ist

Das ersetzt keinen der Punkte oben:

- **Unit-Tests** (`pnpm test`): Parser und Links (`parse.test.ts`), Suche und Katalogmodell (`search.test.ts`), Quelle
  (`opds.test.ts`), Seiten und Seitenplan (`opds-pages.test.ts`), Lesestand mit Sync-Engine gegen `mock-kavita` und
  `mock-opds` (`opds-progress.test.ts`), Quellenverwaltung (`opds-sources.test.ts`), Download-Handler
  (`handlers/pse.test.ts`), Mock-Server (`packages/mock-opds`).
- **E2E** (`apps/web/e2e/opds.spec.ts`): Aktivieren, Navigieren, Suchen, Lesen, Herunterladen, Lesen im Flugmodus,
  Abgleich. In der Entwicklungsumgebung **nicht ausgeführt**: Es fehlten die Systembibliotheken für WebKit und
  Chromium (`libatk-1.0.so.0`), und es gab kein sudo. Die Proxy-Regeln des E2E-Proxys wurden einzeln per HTTP gegen
  die Mock-Server geprüft (siehe Spike). Der CI-Job `ci / e2e` führt `pnpm --filter web test:e2e` aus und nimmt die
  Spezifikation damit automatisch mit; Playwright startet dafür `mock-opds` (`playwright.config.ts`). Ob der Lauf
  in WebKit grün ist, ist **nicht bekannt**: Das Skript wurde nie in einem Browser ausgeführt und kann Fehler in
  Selektoren oder Abläufen enthalten.
- **Release 1.1.0:** nicht erzeugt. Voraussetzung ist ein bestandener Gerätetest; außerdem hat das Repository keine
  Releases und `T-808` (v1.0.0) ist nur auf Anweisung vermerkt (siehe `plan/plan.yaml`).

## Ergebnis

| Feld                          | Wert           |
| ----------------------------- | -------------- |
| Gerätetest bestanden          | nicht gemessen |
| Abschlusskriterien P9 erfüllt | nein           |
| Auffälligkeiten               | nicht gemessen |
