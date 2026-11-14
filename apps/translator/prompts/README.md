# Prompts des Übersetzungsdienstes (T-701, T-703)

Der Dienst lädt diese Dateien beim Start (`src/prompts.ts`). Sie gehören ins Docker-Image
(`deploy/docker/Dockerfile.translator`).

| Datei         | Inhalt                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------- |
| `VERSION`     | Prompt-Version; geht in den Cache-Schlüssel ein. Bei jeder inhaltlichen Änderung erhöhen. |
| `system.md`   | Rolle, Regeln, Koordinatenkonvention (gilt für alle Betriebsarten)                        |
| `page.md`     | Zusatz für `mode=page` (ganze Seite)                                                      |
| `region.md`   | Zusatz für `mode=region` (Ausschnitt, vom Leser markiert)                                 |
| `point.md`    | Zusatz für `mode=point` (Ausschnitt um den Tippunkt)                                      |
| `schema.json` | JSON-Schema der erzwungenen Modellantwort (`response_format`)                             |

Platzhalter: `{{targetLang}}` (englischer Sprachname, z. B. "German"), `{{sourceLang}}` (Satz oder leer),
`{{glossary}}` (Namensliste oder leer), `{{pointX}}`, `{{pointY}}` (nur `point`).

Stand: Entwurf. Die Prompts sind **nicht gegen Messwerte abgestimmt** (siehe
`docs/spikes/T-701-uebersetzung.md`).
