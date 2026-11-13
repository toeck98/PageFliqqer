# ADR 0009: Speicher: OPFS für Binärdaten, IndexedDB (Dexie) für Metadaten

- Plan-Entscheidung: D-09
- Status: **vorläufig (Gate T-011 offen).** Entwurf, keine Entscheidung.
- Abhängig von: Spike T-007 (`docs/spikes/T-007-opfs.md`)

## Kriterium für die Bestätigung

OPFS im Dedicated Worker erreicht brauchbaren Durchsatz ohne Hauptthread-Blockaden, Dateien überstehen den
App-Neustart, die Seite lädt unter Speicherdruck nicht neu; Vergleich mit Blobs in IndexedDB.

## Stand der Belege

Nichts gemessen. Das Messwerkzeug liegt vor (`/spike/opfs`).

## Vorgesehene Entscheidung nach der Messung

OPFS ja/nein als Primärspeicher. Bei „nein“ IndexedDB-Blobs als Primärspeicher und Plan (T-105, T-202) anpassen.
