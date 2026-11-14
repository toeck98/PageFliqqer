# Gerätetest T-402: PDF-Qualität auf dem iPad und Bewertung der pdf.js-Option

Status: **Protokollvorlage fertig, Messung steht aus.** Alle Werte unten sind **nicht gemessen**.
Dieses Dokument enthält bewusst keine erfundenen Messwerte (AGENTS.md): Ein Feld bleibt „nicht gemessen“ (n. g.),
bis jemand es auf dem Gerät ausgefüllt hat. Auch die Empfehlung am Ende ist erst gültig, wenn die Messungen
eingetragen sind.

Bezug: T-401 und T-402 (`plan/plan.yaml`), Anforderungen FR-401 (PDF lesen) und FR-402 (PDF-Voreinstellungen),
NFR-07. Entscheidung: D-07 (Inhalte seitenweise über die Kavita-API, PDF über `extractPdf`; pdf.js im Client als
spätere Option dokumentiert). Risiko: siehe `plan.yaml`, Risikoliste (Bewertung in T-402).

Zielgerät (Q-04): iPad 9. Generation, 64 GB, aktuelles iPadOS, App vom Home-Bildschirm gestartet (Standalone-Modus).
Es gibt keinen Mac (Q-05); alle Prüfschritte kommen ohne Web Inspector aus.

Abnahmekriterium von T-402:

- Dokumentiert, ob die Qualität für Textdokumente ausreicht.

Was der automatische Test (`apps/web/e2e/pdf.spec.ts`) abdeckt und was nicht: Er prüft gegen den Mock-Kavita
die Kennzeichnung, die Voreinstellungen (Breite, Einzelseite), `extractPdf=true` bei jedem Seitenabruf, Blättern,
Download, Offline-Lesen und den Abgleich des Lesestands. Der Mock liefert für PDF-Kapitel einfache Testbilder.
**Über Lesbarkeit, Seitengröße und Dauer echter PDFs sagt er nichts.** Das klärt nur dieser Gerätetest mit echtem Kavita.

## Vorbereitung

1. Aktuelle App-Version installieren und vom Home-Bildschirm starten. Version unter Einstellungen › Diagnose notieren.
2. Kavita-Server (Version notieren) mit einer Bibliothek, die **drei eigene PDFs** enthält. Keine urheberrechtlich
   geschützten oder vertraulichen Dokumente in dieses Protokoll übernehmen; nur Kennzahlen eintragen.
   - **PDF-A, Comic-Scan:** Seiten sind Bilder (Scan), vorwiegend Farbe, Hochformat.
   - **PDF-B, Textdokument:** Fließtext in kleiner Schrift (zum Beispiel 10 pt), Hochformat, möglichst mit Tabelle
     oder Fußnoten.
   - **PDF-C, großformatiges Dokument:** zum Beispiel A3-Plan oder Querformat mit feinen Linien und kleiner Beschriftung.
3. Für jedes PDF vor dem ersten Öffnen notieren: Seitenzahl, Dateigröße, Seitenformat. Das Kavita-Cache-Verzeichnis
   für PDF-Seiten vor dem ersten Test leeren oder notieren, dass es nicht geleert wurde. Nur dann ist „erste
   Anfrage“ wirklich die erste.
4. Auf dem iPad Safari-Cache und die App-Daten nicht leeren, aber sicherstellen, dass das PDF noch nicht
   heruntergeladen ist.

## Messen ohne Mac

- **Dauer der ersten Anfrage:** Stoppuhr (Zeit von dem Tippen auf das Kapitel bis zur sichtbaren ersten Seite,
  Ladehinweis „Der Server bereitet die PDF-Seiten auf …“ verschwindet). Drei Läufe, nach jedem das Kavita-Cache
  leeren, Median notieren. Ersatzweise aus dem Kavita-Server-Log (Zeit von `chapter-info` bis zur ersten Antwort
  von `image`), dann „Quelle: Serverlog“ vermerken.
- **Seitengröße in Bytes:** Nach dem Download des Kapitels unter Einstellungen › Speicherverwaltung die Größe
  des Kapitels ablesen und durch die Seitenzahl teilen (Mittelwert). Für die Einzelseite: am Server mit
  `curl -s -H 'x-api-key: <Key>' '<Basis>/api/Reader/image?chapterId=<id>&page=<n>&extractPdf=true' | wc -c`
  (`<Basis>` ist die Adresse des App-Proxys, nicht Kavitas direkte Adresse: Kavita verlangt für `/api/Reader/image`
  den Key im Query, den der Proxy aus dem Header einsetzt, siehe D-04.
  Auth Key **nicht** in das Protokoll, in Skripte im Repository oder in die Shell-Historie übernehmen; Page 0, mittlere
  Seite und letzte Seite messen). Zusätzlich Format und Pixelmaße der Antwort notieren (`file`).
- **Lesbarkeit bei Zoom:** Beurteilung mit bloßem Auge in Hochformat und Querformat, bei Einpassen in die Breite und
  mit Doppeltipp-Zoom beziehungsweise Pinch (Maximalzoom). Skala unten.

Skala Lesbarkeit:

| Note | Bedeutung                                                                   |
| ---- | --------------------------------------------------------------------------- |
| 1    | Wie Papier: Schrift und feine Linien auch bei Zoom scharf                   |
| 2    | Gut lesbar; bei starkem Zoom leicht weich                                   |
| 3    | Lesbar mit Mühe: kleine Schrift wird erst bei Zoom erkennbar, aber matschig |
| 4    | Kaum lesbar: Buchstaben verlaufen, Fußnoten oder Tabellen unbrauchbar       |
| 5    | Unbrauchbar                                                                 |

## Checkliste

Jeden Punkt abhaken oder mit Beobachtung versehen. „n. g.“ heißt **nicht gemessen**.

### 1. Kennzeichnung und Voreinstellungen (FR-401, FR-402)

- [ ] Alle drei PDFs tragen in Bibliothek, Suche und Serienansicht das Kennzeichen „PDF“
- [ ] Beim ersten Öffnen: Einstellungen › Layout steht auf „Einzeln“ und Anpassung auf „Breite“
- [ ] Im Querformat zeigt der Reader trotzdem eine Einzelseite
- [ ] Anpassung ändern (zum Beispiel „Ganz sichtbar“), Reader schließen und erneut öffnen: Änderung bleibt für diese
      Serie erhalten; die Voreinstellung greift nicht mehr
- [ ] Eine andere PDF-Serie ohne eigene Einstellung startet weiterhin mit Breite und Einzelseite

### 2. Erstes Öffnen und Ladehinweis (D-07)

- [ ] Beim ersten Öffnen erscheint der Hinweis zur serverseitigen Aufbereitung; er verschwindet, sobald die erste
      Seite da ist
- [ ] Kein Zeitlimit-Fehler beim ersten Öffnen (Zeitlimit für Seitenbilder: 180 s). Falls doch: Dauer und PDF notieren
- [ ] Zweites Öffnen desselben PDF ist deutlich schneller (Serverzwischenspeicher): Dauer notieren

### 3. Blättern und Fortschritt (FR-401)

- [ ] Blättern per Tipp und Wischen wie bei einem Comic, Seitenzähler stimmt mit der Seitenzahl von Kavita überein
- [ ] Zur letzten Seite springen: letzte Seite wird angezeigt, nichts fehlt
- [ ] Lesestand erscheint in Kavita (Weboberfläche) nach dem Verlassen des Readers

### 4. Download, Flugmodus und Abgleich (FR-401, Flow F-03)

- [ ] Jedes PDF komplett herunterladen; Download-Zentrale zeigt „Heruntergeladen“
- [ ] Flugmodus an, App neu starten, PDF öffnen und bis zum Ende lesen: alle Seiten vorhanden
- [ ] Lesestand nach Netz wieder an im Sync-Blatt abgleichen: Kavita zeigt die zuletzt gelesene Seite
- [ ] Download eines PDFs unterbrechen (App in den Hintergrund, Netz kurz aus) und fortsetzen: setzt seitengenau fort

## Messprotokoll

Jede Zelle bleibt **n. g.**, bis sie gemessen ist. Keine Werte schätzen.

| Größe                                        | PDF-A Comic-Scan | PDF-B Textdokument | PDF-C großformatig |
| -------------------------------------------- | ---------------- | ------------------ | ------------------ |
| Seitenzahl                                   | n. g.            | n. g.              | n. g.              |
| Dateigröße des PDF (Byte)                    | n. g.            | n. g.              | n. g.              |
| Seitenformat des PDF (mm oder pt)            | n. g.            | n. g.              | n. g.              |
| Dauer der ersten Anfrage, Lauf 1 (s)         | n. g.            | n. g.              | n. g.              |
| Dauer der ersten Anfrage, Lauf 2 (s)         | n. g.            | n. g.              | n. g.              |
| Dauer der ersten Anfrage, Lauf 3 (s)         | n. g.            | n. g.              | n. g.              |
| Median der ersten Anfrage (s)                | n. g.            | n. g.              | n. g.              |
| Dauer zweites Öffnen (s)                     | n. g.            | n. g.              | n. g.              |
| Quelle der Dauer (Stoppuhr oder Serverlog)   | n. g.            | n. g.              | n. g.              |
| Seitengröße Seite 1 (Byte)                   | n. g.            | n. g.              | n. g.              |
| Seitengröße mittlere Seite (Byte)            | n. g.            | n. g.              | n. g.              |
| Seitengröße letzte Seite (Byte)              | n. g.            | n. g.              | n. g.              |
| Mittlere Seitengröße nach Download (Byte)    | n. g.            | n. g.              | n. g.              |
| Format und Pixelmaße der Antwort             | n. g.            | n. g.              | n. g.              |
| Lesbarkeit Hochformat, Breite (1–5)          | n. g.            | n. g.              | n. g.              |
| Lesbarkeit Querformat, Breite (1–5)          | n. g.            | n. g.              | n. g.              |
| Lesbarkeit bei Maximalzoom (1–5)             | n. g.            | n. g.              | n. g.              |
| Kleinste noch lesbare Schrift (pt)           | n. g.            | n. g.              | n. g.              |
| Gesamtgröße nach Download (Byte)             | n. g.            | n. g.              | n. g.              |
| Auffälligkeiten (Speicher, Ruckeln, Abbruch) | n. g.            | n. g.              | n. g.              |

Rahmendaten der Messung:

| Angabe                  | Wert  |
| ----------------------- | ----- |
| Datum                   | n. g. |
| App-Version             | n. g. |
| iPadOS-Version          | n. g. |
| Kavita-Version          | n. g. |
| Netz (WLAN, Bandbreite) | n. g. |
| Durchgeführt von        | n. g. |

## ADR-Nachtrag zu D-07 (Vorlage): pdf.js im Client als spätere Option

Status: **Entwurf, Entscheidung offen.** Dieser Abschnitt ist nach der Messung auszufüllen und dann in
`plan/plan.yaml` bei D-07 (`consequences`, bei Bedarf neue Entscheidung) zu übernehmen; danach
`pnpm plan:validate && pnpm plan:render`. `plan/PLAN.md` nie von Hand ändern.

**Ausgangslage.** D-07 lädt PDFs seitenweise als Bilder über Kavita (`extractPdf=true`). Folgen laut D-07: PDF-Text
ist nicht markierbar, und die Auflösung der Seitenbilder bestimmt Kavita, nicht die App. pdf.js im Client wurde
verworfen wegen hohem RAM-Bedarf und einer zweiten Render-Pipeline, als spätere Option aber ausdrücklich offen
gehalten.

**Bewertungsfragen.** Die Option pdf.js ist nur dann ernsthaft zu prüfen, wenn mindestens eine Frage mit „ja“
beantwortet wird (auszufüllen aus dem Messprotokoll):

| Frage                                                                                                         | Antwort |
| ------------------------------------------------------------------------------------------------------------- | ------- |
| Ist PDF-B (Textdokument) bei Einpassen in die Breite mit Note ≤ 2 lesbar?                                     | n. g.   |
| Ist PDF-B bei Maximalzoom noch mit Note ≤ 3 lesbar?                                                           | n. g.   |
| Sind Tabellen und Fußnoten in PDF-B lesbar?                                                                   | n. g.   |
| Ist PDF-C (großformatig) bei Zoom nutzbar (Note ≤ 3)?                                                         | n. g.   |
| Liegt die Dauer der ersten Anfrage für alle PDFs unter einem noch zumutbaren Wert (Schwelle vorab festlegen)? | n. g.   |
| Ist die mittlere Seitengröße klein genug für die geplante Offline-Menge (Speicher laut Speicherverwaltung)?   | n. g.   |
| Gab es Abbrüche, Zeitlimits oder Speicherprobleme auf dem iPad?                                               | n. g.   |
| Wird markierbarer Text oder Volltextsuche im PDF gebraucht (Anforderung, nicht Wunsch)?                       | n. g.   |

**Vergleich der Optionen** (Spalte „Bedingung“ ist vor der Entscheidung zu belegen, nicht zu schätzen):

| Aspekt                  | Kavita `extractPdf` (heute)                 | pdf.js im Client (Option)                                                                 |
| ----------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Qualität                | Bestimmt Kavita; Messung offen              | Vektorgenau bei jedem Zoom; Messung offen                                                 |
| Textauswahl und Suche   | Nicht möglich                               | Möglich                                                                                   |
| Speicher auf dem iPad 9 | Eine Bildseite im Fenster (D-10)            | PDF-Dokument und Render-Puffer im Browser; Risiko, nicht gemessen                         |
| Offline                 | Seiten einzeln als Bilddatei in OPFS (D-08) | Ganze PDF-Datei speichern; braucht Dateidownload (`fileDownload` fehlt in Kavita-Quelle)  |
| Fortschritt             | Seitengenau, identisch zu Kavita            | Seitenzählung muss mit Kavita übereinstimmen; zu prüfen                                   |
| Aufwand und Pflege      | Eine Pipeline für alle Formate              | Zweite Render-Pipeline, Worker, Abhängigkeit (neue Abhängigkeit nach AGENTS.md begründen) |

**Empfehlung.** _nicht bewertet_ (Messung steht aus). Nach der Messung genau eine Zeile stehen lassen:

- [ ] `extractPdf` bleibt: Qualität für Textdokumente reicht (Begründung mit Messwerten: n. g.)
- [ ] `extractPdf` bleibt vorläufig, pdf.js als späteres Vorhaben vormerken (Auslöser und Messwerte: n. g.)
- [ ] pdf.js prüfen: Qualität für Textdokumente reicht nicht (Begründung mit Messwerten: n. g.); Folgeaufgabe anlegen,
      Speicherrisiko auf dem iPad 9 vorher messen

**Antwort auf das Abnahmekriterium „Reicht die Qualität für Textdokumente?“:** _nicht bewertet_ (Messung steht aus).

## Ergebnis

- Gesamtbewertung: nicht bewertet
- Offene Punkte und Folgeaufgaben: n. g.
- Anmerkungen: n. g.
