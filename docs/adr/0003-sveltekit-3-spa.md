# ADR 0003: SvelteKit 3 als SPA mit adapter-static, Rückfall auf SvelteKit 2.70

- Plan-Entscheidung: D-03
- Status: **vorläufig (Gate T-011 offen).** Entwurf, keine Entscheidung.
- Abhängig von: Spike T-003 (`docs/spikes/T-003-sveltekit3-pwa.md`)

## Kriterium für die Bestätigung

Kaltstart vom Home-Bildschirm im Flugmodus zeigt die App, beide Routen (auch direkt aufgerufen) laden, der
Update-Ablauf funktioniert (T-003, Prüfpunkte 3 bis 6).

## Stand der Belege

Lokal belegt: Installation, Typprüfung, Tests und Build mit SvelteKit 3.2.0 laufen; die Konfiguration folgt der
Kit-3-Dokumentation. Nicht belegt: Verhalten auf dem iPad.

## Vorgesehene Entscheidung nach der Messung

Bei Erfolg `accepted`. Bei Scheitern SvelteKit 2.70 mit `@vite-pwa/sveltekit`, `plan.yaml` und `AGENTS.md` anpassen.
