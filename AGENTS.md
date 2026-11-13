# AGENTS.md: verbindliche Regeln für KI-Agenten und Codegeneratoren

Gilt für jeden Agenten und jede Codegenerierung in diesem Repository.

## Quelle der Wahrheit

- Aufgaben, Abnahmekriterien, Entscheidungen (D-xx), Anforderungen und offene Fragen stehen in
  [`plan/plan.yaml`](plan/plan.yaml). `plan/PLAN.md` wird daraus erzeugt und nie von Hand bearbeitet.
- Nach Änderungen an `plan.yaml`: `pnpm plan:validate && pnpm plan:render`.
- Vor jeder Aufgabe die Aufgabe, ihre Abnahmekriterien und die betroffenen Entscheidungen lesen.
  Leitziel: **Offline-Lesen und der verlustfreie Rückweg des Lesestands zu Kavita haben im Zweifel Vorrang.**

## Technik (verbindlich)

- **Nur Svelte-5-Runes:** `$state`, `$derived`, `$effect`, `$props`, `$bindable`. Kein `export let`, kein
  `$:`, keine `writable`/`readable`-Stores für neuen Code, keine `on:`-Direktiven (stattdessen `onclick`).
- **SvelteKit 3, nicht SvelteKit 2.** Die Trainingsdaten vieler Modelle kennen nur Version 2. Es gilt:
  - Konfiguration im `sveltekit()`-Plugin in `vite.config.ts`; **keine** `svelte.config.js`.
  - Alias **`#lib`** (`package.json`-`imports`), nicht `$lib`.
  - **`$app/state`** (`page`, `navigating`, `updated`), nicht `$app/stores`.
  - **`$app/env`** (`browser`, `dev`, `building`, `version`), nicht `$app/environment`; Umgebungsvariablen über
    `$app/env/private` und `$app/env/public`, nicht `$env/*`.
  - Service Worker unter `src/service-worker/index.ts` mit eigener `tsconfig.json`; Build-Dateien aus
    `$app/manifest`, Kontext `self` aus `$app/service-worker`.
  - Links mit `resolve()` aus `$app/paths` (Lint-Regel `svelte/no-navigation-without-resolve`).
  - Im Zweifel nicht aus dem Gedächtnis arbeiten, sondern die Dokumentation abrufen (siehe unten).
- **TypeScript im `strict`-Modus**, kein `any` ohne begründeten Kommentar, keine `@ts-ignore`.
- **Keine festen UI-Texte** in Komponenten: Texte kommen über das i18n-System (T-101, Paraglide).
  Bis T-101 gelten die Spike-Seiten unter `apps/web/src/routes/spike/` und das Gerüst als Ausnahme; sie sind
  Wegwerf-Code.
- **Keine neuen Abhängigkeiten ohne Begründung.** Neue Pakete nur, wenn `plan.yaml` (`stack.dependencies`) sie
  vorsieht oder die Begründung im Commit steht. Versionen exakt festschreiben.
- **Auth Key nie loggen**, nie in URLs, Fehlermeldungen, Testausgaben oder Fixtures. Er liegt nur in
  IndexedDB und im Header `x-api-key`. Fixtures und Beispielantworten enthalten keine echten Daten und kein
  urheberrechtlich geschütztes Material.
- Kernlogik (Seitenplan, Outbox, Konfliktregel, Download-Engine, Sanitizer) als reine Funktionen mit
  eingespeisten Abhängigkeiten schreiben und per Unit-Test abdecken (NFR-07).

## Svelte-MCP

Der Projekt-MCP-Server `svelte` (`https://mcp.svelte.dev/mcp`) ist in `.mcp.json` vorgesehen.

1. Vor Svelte- oder Kit-Code die Werkzeuge `list-sections` und `get-documentation` nutzen.
2. Jede erzeugte oder geänderte Komponente durch `svelte-autofixer` prüfen, bis keine Hinweise bleiben.
3. Steht der MCP-Server nicht zur Verfügung, die Dokumentation von `https://svelte.dev/docs/kit/llms.txt`
   beziehen.

## Arbeitsweise

- Ein Branch je Aufgabe nach dem Muster `<typ>/<aufgaben-id>-<kurzname>`; Commits nach Conventional Commits
  (`feat`, `fix`, `chore`, `docs`, `test`, `ci`), Squash-Merge.
- Vor dem Commit müssen `pnpm lint`, `pnpm check` und `pnpm test` fehlerfrei laufen.
- Geräteabhängige Ergebnisse (iPad, Kavita-Server) niemals erfinden. Fehlt eine Messung, steht im Protokoll
  ausdrücklich „nicht gemessen“.
- Aktionen in Workflows auf Commit-SHA festschreiben, Berechtigungen minimal halten.
- Nichts an `main` vorbei einspielen; keine Geheimnisse einchecken (`.env`, Schlüssel).
