# Spike T-007: OPFS auf dem iPad messen

Status: **Messwerkzeug fertig, Messung steht aus.** Alle Werte unten sind nicht gemessen.

Messwerkzeug: Seite `/spike/opfs` (Worker `apps/web/src/lib/spike/opfs-bench.worker.ts`, Service-Worker-Prüfung
`apps/web/src/service-worker/opfs-probe.ts`). Die Logik der Hilfsfunktionen (Kennzahlen, Prüfsumme, Füllmuster)
ist per Unit-Test abgedeckt; der Worker selbst lief bisher nirgends.

## Ablauf

1. `/spike/opfs`, Standard 2.000 Dateien × 1 MB, „Vergleich mit Blobs in IndexedDB“ an, **Messung starten**.
   (Vorher freien Speicher notieren; die Messung schreibt bis zu 2 GB, mit IndexedDB-Vergleich nacheinander.)
2. Ergebnis-JSON kopieren und hier eintragen.
3. Zweiter Lauf mit „Dateien behalten“, App aus dem Umschalter entfernen, neu starten, **Behaltene Dateien prüfen**.
4. **OPFS im Service Worker prüfen** (Option aus D-10).
5. Beobachten, ob die Seite während der Messung neu lädt (die Seite meldet einen unterbrochenen Lauf; NFR-02).
6. **Aufräumen**.

## Ergebnisse

| Messgröße                                             | OPFS (createSyncAccessHandle) | Blobs in IndexedDB |
| ----------------------------------------------------- | ----------------------------- | ------------------ |
| Schreibdurchsatz (MB/s)                               | nicht gemessen                | nicht gemessen     |
| Schreibdauer je Datei (Median / p95 / max, ms)        | nicht gemessen                | nicht gemessen     |
| Lesedauer je Datei (Median / p95 / max, ms)           | nicht gemessen                | nicht gemessen     |
| Löschdauer je Datei                                   | nicht gemessen                | nicht gemessen     |
| Prüfsummenfehler beim Lesen                           | nicht gemessen                | nicht gemessen     |
| Hauptthread: größte Lücke / Lücken über 100 ms        | nicht gemessen                | –                  |
| Dateien nach App-Neustart vollständig und korrekt     | nicht gemessen                | –                  |
| Seite während der Messung neu geladen (Speicherdruck) | nicht gemessen                | –                  |

| Service-Worker-Zugriff auf OPFS                                    | Ergebnis       |
| ------------------------------------------------------------------ | -------------- |
| `navigator.storage.getDirectory()`                                 | nicht gemessen |
| Datei anlegen                                                      | nicht gemessen |
| `createWritable`                                                   | nicht gemessen |
| `createSyncAccessHandle` (laut Spezifikation nur Dedicated Worker) | nicht gemessen |
| Zurücklesen                                                        | nicht gemessen |

## Empfehlung

Offen bis zur Messung: „OPFS als Primärspeicher ja/nein“ und „Service-Worker-Zugriff ja/nein“.
