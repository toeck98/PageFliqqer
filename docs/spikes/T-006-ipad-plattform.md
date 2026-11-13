# Spike T-006: Installation, Speicher und Standalone-Verhalten

Status: **Messwerkzeug fertig, Messung steht aus.** Alle Werte unten sind nicht gemessen.

Messwerkzeug: Seite `/spike/platform` der Spike-App (Quelltext `apps/web/src/lib/spike/platform.ts`).
Zielgerät (Q-04): iPad 9. Generation, 64 GB, aktuelles iPadOS. Kein Mac (Q-05): Ergebnisse stehen im Bericht-Feld
der Seite (Kopieren/Teilen) und werden hier eingetragen.

## Ablauf

1. App wie in T-003 installieren, vom Home-Bildschirm starten.
2. `/spike/platform`: iPadOS-Version eintragen, **Messen**, **Messen + persist() anfordern**, **Messen + Wake Lock**.
3. **Marker schreiben** (einmalig). Marker liegen in localStorage, IndexedDB, Cache Storage und OPFS.
4. Nach 7 Tagen ohne Öffnen die App öffnen und **Messen**: welche Marker sind noch da?
5. Safari-Websitedaten der Domain löschen (Einstellungen › Safari › Erweitert › Websitedaten), App öffnen, **Messen**.

## Ergebnisse

| Prüfpunkt                                                          | Annahme (Plan)                                | Messwert / Beobachtung                                             |
| ------------------------------------------------------------------ | --------------------------------------------- | ------------------------------------------------------------------ |
| iPadOS-Version                                                     | aktuell, mindestens 17 (NFR-01)               | nicht gemessen                                                     |
| Start im Standalone-Modus (`navigator.standalone`, `display-mode`) | Vollbild ohne Browserleisten (R-01)           | nicht gemessen                                                     |
| Standalone auch in der EU                                          | ja (EU-Einschränkung zurückgenommen)          | nicht gemessen                                                     |
| `navigator.storage.persist()` / `persisted()`                      | `persist()` wird für Home-Screen-Apps gewährt | nicht gemessen                                                     |
| `navigator.storage.estimate()` (usage / quota)                     | Quote wie Safari (NFR-02)                     | nicht gemessen                                                     |
| Screen Wake Lock im Standalone-Modus                               | verfügbar (FR zu Downloads)                   | nicht gemessen                                                     |
| Marker nach 7 Tagen ohne Öffnen                                    | bleiben erhalten (R-01)                       | nicht gemessen (Langzeitprüfung soll parallel zu P1 bis P3 laufen) |
| Verhalten nach Löschen der Websitedaten                            | alle Marker weg, App erkennt es (NFR-06)      | nicht gemessen                                                     |

## Abweichungen von den Annahmen

Noch keine, da nicht gemessen.
