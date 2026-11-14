# Gerätetest P7 – Sprechblasen-Übersetzung (iPad, echter Kavita-Server, echter Anbieter)

Referenz: `T-707`, `FR-801`–`FR-809`, `NFR-09`, `D-16`

## Status

**nicht gemessen** (die Entwicklungs- und CI-Umgebung läuft nur gegen `mock-kavita`, den Fake-Anbieter und
Desktop-Browser; ein iPad, ein produktiver Kavita-Server, ein lokales bildfähiges Modell und ein Cloud-Anbieter standen
nicht zur Verfügung). Die Aufgabe `T-707` ist damit nicht abgenommen: Das Abnahmekriterium „Gerätetest bestanden und
protokolliert“ ist offen.

## Voraussetzungen

- iPad mit installierter PWA, Kavita-Server (Version notieren), Reader mit Übersetzungsdienst
  (`docker compose --profile translate up -d`, `docs/deploy/translator.md`).
- Anbieter und Modell laut `docs/spikes/T-701-uebersetzung.md`; im Protokoll nennen: Anbieter, Modell, lokal oder Cloud.
- Zehn eigene Testseiten (keine geschützten Werke in Berichten benennen), gemischt: Manga japanisch, Comic englisch,
  Großbuchstaben, Lautmalerei, mindestens eine Doppelseite.
- Auth Key nie in Screenshots, Protokollen oder Tickets.

| Feld                   | Wert           |
| ---------------------- | -------------- |
| Datum                  | nicht gemessen |
| iPad-Modell, iPadOS    | nicht gemessen |
| Kavita-Version         | nicht gemessen |
| Dienst-Version (Image) | nicht gemessen |
| Anbieter / Modell      | nicht gemessen |
| lokal oder Cloud       | nicht gemessen |

## Prüfliste

| Nr. | Prüfpunkt                                                            | Erwartetes Ergebnis                                                                                                              | Ergebnis       |
| --- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| 1   | Dienst nicht aktiviert (ohne Profil bzw. `TRANSLATOR_UPSTREAM` leer) | Kein Übersetzungsknopf im Reader; im Netzwerkprotokoll keine Anfrage an `/translate/` mit Erfolg und keine Verbindung zu Dritten | nicht gemessen |
| 2   | Dienst aktiv, aber ohne `TRANSLATOR_BASE_URL`/`TRANSLATOR_MODEL`     | `capabilities` meldet `enabled: false`; kein Knopf; keine Verbindung zum Anbieter                                                | nicht gemessen |
| 3   | Dienst aktiv und konfiguriert                                        | Knopf erscheint; Einstellungen zeigen Anbieter, Modell und verbleibendes Tageskontingent (FR-805)                                | nicht gemessen |
| 4   | Übersetzungsmodus ein, Tipp auf eine Blase                           | Sofort Ladezustand an der Stelle; danach Übersetzung der angetippten Blase, nur dieser (FR-801)                                  | nicht gemessen |
| 5   | Übersetzungsmodus ein, Wischen                                       | Blättern bleibt möglich; laufende Anfrage wird abgebrochen (FR-801)                                                              | nicht gemessen |
| 6   | Langes Drücken auf eine Blase, Modus aus                             | Übersetzt die Blase auch außerhalb des Modus; kein Safari-Kontextmenü, keine Textauswahl                                         | nicht gemessen |
| 7   | Zoomen und Verschieben mit Overlay                                   | Felder folgen Seite, Zoom und Verschiebung ohne Versatz (FR-802)                                                                 | nicht gemessen |
| 8   | Tipp auf ein Feld, Knopf „alle ausblenden“                           | Wechsel Übersetzung/Original; alle Felder aus- und einblendbar (FR-802)                                                          | nicht gemessen |
| 9   | Menü „ganze Seite“; Doppelseitenmodus                                | Alle Blöcke der Seite; im Doppelseitenmodus beide Seiten; schon übersetzte Blasen nicht erneut berechnet (FR-807)                | nicht gemessen |
| 10  | Menü „Bereich markieren“                                             | Rechteck aufziehen, an Ecken anpassen, abbrechen; Text außerhalb von Blasen (Kästen, Lautmalerei) wird übersetzt (FR-808)        | nicht gemessen |
| 11  | Listenansicht                                                        | Blatt von unten, Seite bleibt sichtbar; Reihenfolge entspricht der Lesereihenfolge (FR-804)                                      | nicht gemessen |
| 12  | Erneuter Tipp auf dieselbe Blase                                     | Keine neue Anfrage (lokaler Cache), Anzeige sofort (FR-803)                                                                      | nicht gemessen |
| 13  | Flugmodus nach Übersetzung                                           | Übersetzte Seite zeigt die Übersetzung offline sofort; neue Übersetzung meldet „offline“ (FR-803)                                | nicht gemessen |
| 14  | Namensliste                                                          | Eintrag aus der Liste erscheint in folgenden Übersetzungen einheitlich; Übernahme aus einer Übersetzung mit zwei Tipps (FR-809)  | nicht gemessen |
| 15  | Tageslimit                                                           | Nach Erreichen meldet die App das Limit verständlich; Cache-Treffer funktionieren weiter                                         | nicht gemessen |
| 16  | Anbieter nicht erreichbar (Modellserver stoppen)                     | Verständliche Fehlermeldung, App bleibt bedienbar                                                                                | nicht gemessen |
| 17  | Datenschutzhinweis in den Einstellungen                              | Hinweis nennt, wohin Seitenbilder gesendet werden (FR-805, NFR-09)                                                               | nicht gemessen |

## Messungen auf zehn Seiten

Je Seite ein Tipp auf eine Blase und einmal „ganze Seite“. Werte nur eintragen, wenn gemessen.

| Seite | Seitentyp      | Tipp: richtige Blase? | Tipp: Dauer    | Ganze Seite: Blöcke gefunden / vorhanden | Position brauchbar? | Übersetzung brauchbar (1–5) |
| ----- | -------------- | --------------------- | -------------- | ---------------------------------------- | ------------------- | --------------------------- |
| 1     | nicht gemessen | nicht gemessen        | nicht gemessen | nicht gemessen                           | nicht gemessen      | nicht gemessen              |
| 2     | nicht gemessen | nicht gemessen        | nicht gemessen | nicht gemessen                           | nicht gemessen      | nicht gemessen              |
| 3     | nicht gemessen | nicht gemessen        | nicht gemessen | nicht gemessen                           | nicht gemessen      | nicht gemessen              |
| 4     | nicht gemessen | nicht gemessen        | nicht gemessen | nicht gemessen                           | nicht gemessen      | nicht gemessen              |
| 5     | nicht gemessen | nicht gemessen        | nicht gemessen | nicht gemessen                           | nicht gemessen      | nicht gemessen              |
| 6     | nicht gemessen | nicht gemessen        | nicht gemessen | nicht gemessen                           | nicht gemessen      | nicht gemessen              |
| 7     | nicht gemessen | nicht gemessen        | nicht gemessen | nicht gemessen                           | nicht gemessen      | nicht gemessen              |
| 8     | nicht gemessen | nicht gemessen        | nicht gemessen | nicht gemessen                           | nicht gemessen      | nicht gemessen              |
| 9     | nicht gemessen | nicht gemessen        | nicht gemessen | nicht gemessen                           | nicht gemessen      | nicht gemessen              |
| 10    | nicht gemessen | nicht gemessen        | nicht gemessen | nicht gemessen                           | nicht gemessen      | nicht gemessen              |

## Automatisierte Prüfungen (zur Einordnung)

Diese Tests laufen ohne Gerät und ersetzen den Gerätetest nicht:

- Dienst (`apps/translator/test/`): Schema, Koordinatenrechnung, Cache, Tageslimit (429), Fehlerfälle (401, 404, 422,
  503), „ohne Konfiguration keine ausgehende Verbindung“, Logs ohne Auth Key. Fake-Anbieter und Fake-`fetch`.
- Reader (`apps/web/e2e/translate.spec.ts`): Übersetzung im Reader gegen einen Fake-Dienst.

Was sie **nicht** zeigen: Qualität und Positionsgenauigkeit eines echten Modells, Verhalten auf dem iPad,
Dauer und Kosten.
