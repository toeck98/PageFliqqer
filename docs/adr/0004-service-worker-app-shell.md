# ADR 0004: Service Worker: SvelteKit-eigener Mechanismus, nur App-Shell

- Plan-Entscheidung: D-04
- Status: **vorläufig (Gate T-011 offen).** Entwurf, keine Entscheidung.
- Abhängig von: Spike T-003

## Kriterium für die Bestätigung

Wie ADR 0003; zusätzlich: Update-Ablauf mit Bestätigung (kein `skipWaiting()` vor der Bestätigung) und Löschen alter Caches.

## Stand der Belege

Lokal belegt: Der Service Worker wird gebaut und typgeprüft. Nicht belegt: Registrierung, Offline-Antworten und
Update auf dem iPad.

## Vorgesehene Entscheidung nach der Messung

Bei Erfolg `accepted`. Bei Fehlern im Update-Ablauf zuerst nachbessern, erst danach `@vite-pwa/sveltekit` erwägen.
