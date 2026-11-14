# Architekturentscheidungen (ADR)

Ausformulierte Fassung der Entscheidungen aus `plan/plan.yaml` (`decisions`). Die Quelle der Wahrheit bleibt
`plan.yaml`.

**Stand: Gate T-011 ist offen.** Die vorläufigen Entscheidungen D-03, D-04, D-08, D-09 und D-10 hängen an
Messungen auf dem iPad bzw. am Kavita-Server, die noch nicht vorliegen. Die Dateien hier sind Entwürfe mit
Bestätigungskriterien. Erst nach den Spike-Protokollen (T-003, T-006, T-007, T-008) wird je Entscheidung
`status` in `plan.yaml` auf `accepted` gesetzt oder durch die Alternative ersetzt.

| ADR                                          | Entscheidung                          | Spike |
| -------------------------------------------- | ------------------------------------- | ----- |
| [0003](0003-sveltekit-3-spa.md)              | D-03 SvelteKit 3 als SPA              | T-003 |
| [0004](0004-service-worker-app-shell.md)     | D-04 Service Worker nur App-Shell     | T-003 |
| [0008](0008-epub-ueber-book-api.md)          | D-08 EPUB über Book-API               | T-008 |
| [D-08](D-08-epub.md)                         | D-08 EPUB-Design (T-501)              | T-008 |
| [0009](0009-speicher-opfs-dexie.md)          | D-09 OPFS und Dexie                   | T-007 |
| [0010](0010-blob-urls-begrenztes-fenster.md) | D-10 Blob-URLs mit begrenztem Fenster | T-007 |
