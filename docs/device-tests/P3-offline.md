# Gerätetest T-311: End-to-End-Szenario „Flugmodus“ auf dem iPad

Status: **Checkliste und Protokollvorlage fertig, Messung steht aus.** Alle Werte unten sind **nicht gemessen**.
Dieses Dokument enthält bewusst keine erfundenen Messwerte (AGENTS.md): Ein Feld bleibt „nicht gemessen“, bis jemand
es auf dem Gerät ausgefüllt hat.

Bezug: T-311 (`plan/plan.yaml`), Anforderungen FR-301 bis FR-315, FR-110, FR-111 sowie NFR-06 (Datenintegrität und
Speicherpersistenz). Entscheidungen: D-08 (OPFS mit IndexedDB-Fallback), D-11 (Outbox, Serverzeit-Offset,
Konfliktregel), D-22 (Manuelle JSON-Zwischensicherung mit Erinnerung).

Zielgerät (Q-04): iPad 9. Generation, 64 GB, aktuelles iPadOS, App vom Home-Bildschirm gestartet (Standalone-Modus).
Es gibt keinen Mac (Q-05); alle Prüfschritte kommen ohne Web Inspector aus.

Abnahmekriterien von T-311:

- App startet im Flugmodus aus dem geschlossenen Zustand (Service Worker liefert App-Shell aus dem Cache).
- Heruntergeladene Kapitel und Leselisten lassen sich ohne Netz vollständig lesen; Kapitelwechsel in Serien- und
  Listenreihenfolge funktioniert offline.
- Kein Datenverlust des Lesestands bei App-Schließen, Neustart oder längerer Offline-Phase; Zwischensicherung lässt
  sich über das Teilen-Menü exportieren und wieder einspielen.
- Nach Rückkehr ins Netz gleicht die Outbox alle ausstehenden Lesestände verlustfrei mit Kavita ab.

## Vorbereitung

1. Aktuelle App-Version installieren und vom Home-Bildschirm starten (Standalone-Modus). Version unter
   Einstellungen › Diagnose notieren.
2. Kavita-Server erreichbar, Testbibliothek mit:
   - **Serie S1:** mindestens 4 Kapitel à 20–30 Seiten (für Einzeldownload, „Immer eins voraus“ und Offline-Lesen).
   - **Leseliste L1:** mindestens 3 Einträge über zwei Serien hinweg (für Listen-Download, „Ab hier herunterladen“,
     Offline-Lesen in Listenreihenfolge und sicheres Löschen).
3. Vor dem Flugmodus-Test unter Einstellungen › Speicherverwaltung prüfen, ob „Dauerhafter Speicher“ aktiv ist (falls
   nicht: anfordern und Ergebnis notieren).

## Checkliste

Reihenfolge einhalten, jeden Punkt abhaken oder mit Beobachtung versehen. „n. g.“ heißt **nicht gemessen**.

### 1. Downloads, Vordergrund-Betrieb und Wake Lock (FR-302, FR-303, FR-304, FR-308, FR-314)

- [ ] Einzelnes Kapitel in Serie S1 herunterladen: Fortschritt in der Download-Zentrale sichtbar, nach Abschluss Badge
      „Heruntergeladen“
- [ ] Ganzen Band in Serie S1 herunterladen: alle Kapitel des Bandes werden nacheinander geladen
- [ ] Schalter „Display während aktiver Downloads wach halten“ in der Download-Zentrale aktiv: Status zeigt während
      eines laufenden Downloads „Display-Sperre verhindert“ (FR-304)
- [ ] Während eines laufenden Downloads kurz auf den Home-Bildschirm wechseln und zurückkehren: Warteschlange pausiert
      im Hintergrund und setzt im Vordergrund seitengenau fort (FR-303)
- [ ] „Immer eins voraus“ (FR-314): Kapitel 1 von S1 online öffnen, bis Seite ≥ 80 % blättern → Kapitel 2 wird
      automatisch mit Herkunft „Vorausgeladen“ eingereiht

### 2. Leselisten-Downloads und sicheres Löschen (FR-110, FR-111, T-312)

- [ ] Leseliste L1 öffnen, „Ab hier herunterladen“ beim zweiten Eintrag wählen: nur Eintrag 2 und folgende werden
      geladen
- [ ] „Liste herunterladen“ wählen: auch Eintrag 1 wird ergänzt
- [ ] Einen Eintrag der Liste zusätzlich manuell herunterladen (oder einen offenen Offline-Lesestand erzeugen) und
      anschließend „Listen-Downloads entfernen“ tippen: nur die rein zur Liste gehörenden, abgeglichenen Kapitel
      werden gelöscht; manuell geladene oder ungesyncte Kapitel bleiben erhalten

### 3. Flug-Check und Speicherverwaltung vor der Reise (FR-306, FR-307, FR-313)

- [ ] Einstellungen › Speicherverwaltung öffnen: Belegung, freier Speicher und Serienliste werden angezeigt
- [ ] „Dateien prüfen“ ausführen: meldet alle heruntergeladenen Kapitel als vollständig
- [ ] „Flug-Check“ über Startseite oder Einstellungen öffnen:
  - [ ] 1. App-Shell im Cache: Bestanden
  - [ ] 2. Dauerhafter Speicher: Bestanden oder Hinweis (Status notieren)
  - [ ] 3. Downloads vollständig & unversehrt: Bestanden
  - [ ] 4. Lesestände abgeglichen (Outbox leer): Bestanden
  - [ ] 5. Auth Key gültig: Bestanden

### 4. Flugmodus: Kaltstart und Offline-Lesen (FR-301, FR-305, FR-110)

1. App im App-Umschalter vollständig beenden (hochziehen).
2. Am iPad **Flugmodus einschalten** (WLAN und Mobilfunk aus).
3. App vom Home-Bildschirm neu starten.

- [ ] App startet im Flugmodus ohne Fehlermeldung; Offline-Badge in der Kopfzeile sichtbar
- [ ] Startseite zeigt ausschließlich heruntergeladene Serien und lokale „Weiterlesen“-Karten (FR-104)
- [ ] Heruntergeladenes Kapitel von S1 öffnen und komplett durchblättern: alle Seiten laden sofort aus OPFS/IDB
- [ ] Am Kapitelende weiterblättern: öffnet das nächste heruntergeladene Kapitel; ist das Folgekapitel nicht
      heruntergeladen, erscheint der Hinweis „Das nächste Kapitel ist nicht heruntergeladen und ohne Netz nicht
      lesbar.“
- [ ] Heruntergeladene Leseliste L1 im Flugmodus öffnen, „Weiterlesen“ tippen: blättert am Kapitelende in
      Listenreihenfolge zum nächsten heruntergeladenen Eintrag über Seriengrenzen hinweg (FR-110)
- [ ] App während des Offline-Lesens im Umschalter beenden, im Flugmodus neu starten und Kapitel erneut öffnen:
      **Reader steht auf derselben Seite** (kein Verlust des lokalen Lesestands)

### 5. Zwischensicherung und Erinnerung im Flugmodus (FR-315, D-22, T-314)

- [ ] Unter Einstellungen die Schwelle „Nach offline gelesenen Kapiteln ans Sichern erinnern“ testweise auf `1` setzen
- [ ] Im Flugmodus ein heruntergeladenes Kapitel bis zur letzten Seite lesen: am Kapitelende (nicht mitten auf einer
      Seite!) erscheint der Dialog „Lesestände zwischensichern?“
- [ ] „Sicherung teilen / speichern“ wählen: iPadOS-Teilen-Blatt öffnet sich mit
      `pagefliqqer-lesestaende-YYYY-MM-DD.json`; Datei in „Dateien“ sichern
- [ ] Über das Sync-Blatt in der Kopfzeile „Sicherung einspielen“ wählen und die gespeicherte JSON-Datei auswählen:
      Import bestätigt, kein doppelter Outbox-Eintrag

### 6. Rückkehr ins Netz: Outbox-Abgleich und Konfliktregel (FR-309, FR-310, D-11)

1. Flugmodus ausschalten (WLAN wieder verbinden).

- [ ] Sync-Anzeige in der Kopfzeile wechselt automatisch auf „Synchronisiere …“ und danach auf „Aktuell“
- [ ] Im Sync-Blatt stehen die abgeglichenen Kapitel unter „Letzte Vorgänge“
- [ ] In der Kavita-Weboberfläche prüfen: alle im Flugmodus gelesenen Seitenstände und abgeschlossenen Kapitel sind
      korrekt übernommen
- [ ] Konfliktregel prüfen: ein Kapitel in der Kavita-Weboberfläche auf eine neuere Seite setzen, Kapitel auf dem iPad
      öffnen → Serverstand gewinnt; umgekehrt im Flugmodus auf dem iPad weiterlesen und danach online gehen → jüngerer
      lokaler Stand gewinnt

## Protokoll

Die folgenden Tabellen werden auf dem Gerät ausgefüllt. Solange ein Feld „nicht gemessen“ trägt, hat der Test dort
nicht stattgefunden.

### Rahmendaten

| Angabe                                     | Wert           |
| ------------------------------------------ | -------------- |
| Datum, Tester                              | nicht gemessen |
| iPadOS-Version                             | nicht gemessen |
| App-Version (Einstellungen › Diagnose)     | nicht gemessen |
| Kavita-Version                             | nicht gemessen |
| Speicher-Backend laut Diagnose (OPFS/IDB)  | nicht gemessen |
| `navigator.storage.persisted()`            | nicht gemessen |
| Freier Speicher des iPads vor dem Test     | nicht gemessen |
| Standalone-Modus (Home-Bildschirm) genutzt | nicht gemessen |

### Ergebnisse je Prüfbereich

| Bereich                                                  | Ergebnis       | Beobachtung |
| -------------------------------------------------------- | -------------- | ----------- |
| 1. Downloads, Vordergrund-Pause & Wake Lock (FR-302–304) | nicht gemessen |             |
| 2. Leselisten-Download & sicheres Löschen (FR-110, 111)  | nicht gemessen |             |
| 3. Flug-Check & Integritätsprüfung (FR-306, 307, 313)    | nicht gemessen |             |
| 4. Kaltstart & Lesen im Flugmodus (FR-301, 305)          | nicht gemessen |             |
| 5. Zwischensicherung & Erinnerung (FR-315, D-22)         | nicht gemessen |             |
| 6. Automatischer Outbox-Abgleich nach Rückkehr (FR-309)  | nicht gemessen |             |

## Bewertung gegen die Abnahmekriterien

| Kriterium                                                              | Ergebnis       |
| ---------------------------------------------------------------------- | -------------- |
| Kaltstart der geschlossenen App im Flugmodus erfolgreich               | nicht gemessen |
| Offline-Lesen für Serien und Leselisten vollständig funktionsfähig     | nicht gemessen |
| Kein Verlust von Leseständen; JSON-Sicherung exportier- & importierbar | nicht gemessen |
| Verlustfreier Outbox-Abgleich mit Kavita nach Rückkehr ins Netz        | nicht gemessen |

T-311 gilt auf dem Zielgerät erst als gemessen, wenn diese Tabelle ausgefüllt ist. Die automatisierten E2E-Tests
(`apps/web/e2e/offline.spec.ts`) prüfen den gesamten Ablauf vorab in Chromium/WebKit gegen den Mock-Kavita.
