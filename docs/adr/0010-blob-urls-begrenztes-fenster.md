# ADR 0010: Auslieferung an den Reader über Blob-URLs mit begrenztem Fenster

- Plan-Entscheidung: D-10
- Status: **vorläufig (Gate T-011 offen).** Entwurf, keine Entscheidung.
- Abhängig von: Spike T-007

## Kriterium für die Bestätigung

Wie ADR 0009; zusätzlich das Ergebnis, ob OPFS im Service Worker nutzbar ist (Option: Seiten direkt per Service
Worker ausliefern).

## Stand der Belege

Nichts gemessen. Die Service-Worker-Prüfung liegt vor (`apps/web/src/service-worker/opfs-probe.ts`).

## Vorgesehene Entscheidung nach der Messung

Bei Zugriff im Service Worker die Option bewerten, sonst Blob-URL-Fenster beibehalten und in T-208 messen.
