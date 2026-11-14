import { defineConfig, devices } from '@playwright/test';

// E2E-Gerüst (T-112): gebaute App hinter einem lokalen Proxy mit den Regeln des Caddyfiles, dahinter der
// Mock-Kavita-Server. Lauf: erst `pnpm build`, dann `pnpm --filter web test:e2e`.
//
// Browser: WebKit (iPad-Safari am nächsten). Fehlen auf einem Linux-Rechner die Systembibliotheken für WebKit
// und gibt es kein sudo, geht lokal `E2E_BROWSER=chromium` (nach `npx playwright install chromium`). Im CI
// läuft immer WebKit (ci.yml).
const browserName = (process.env.E2E_BROWSER ?? 'webkit') as 'webkit' | 'chromium';

const PROXY_PORT = 4180;
const MOCK_PORT = 5101;
const OPDS_PORT = 5102;
const ci = !!process.env.CI;

export default defineConfig({
	testDir: 'e2e',
	testMatch: '**/*.spec.ts',
	fullyParallel: true,
	forbidOnly: ci,
	retries: ci ? 1 : 0,
	// Ein Worker: Der Mock-Kavita hält veränderlichen Zustand (Lesestand, T-208); Tests, die ihn schreiben,
	// setzen ihn selbst zurück und dürfen nicht gleichzeitig in zwei Projekten laufen.
	workers: 1,
	reporter: ci
		? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
		: [['list']],
	outputDir: 'test-results',
	use: {
		baseURL: `http://127.0.0.1:${PROXY_PORT}`,
		browserName,
		// Oberflächentexte folgen der Browsersprache (Paraglide); die Tests erwarten Deutsch.
		locale: 'de-DE',
		// Ein fehlgeschlagener Test liefert Trace und Bildschirmfoto als Artefakt.
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure'
	},
	projects: [
		{ name: 'ipad-hochformat', use: { ...devices['iPad (gen 11)'], browserName } },
		{ name: 'ipad-querformat', use: { ...devices['iPad (gen 11) landscape'], browserName } }
	],
	webServer: [
		{
			// Mock-Kavita aus dem Workspace (Node-Type-Stripping, kein Build nötig).
			command: 'pnpm --filter mock-kavita start',
			cwd: '../..',
			env: { PORT: String(MOCK_PORT), HOST: '127.0.0.1' },
			url: `http://127.0.0.1:${MOCK_PORT}/api/Health`,
			reuseExistingServer: !ci,
			timeout: 30_000
		},
		{
			// Mock-OPDS (T-903): Kavitas OPDS-Server mit synthetischen Seiten; der Auth Key steht im Pfad.
			command: 'pnpm --filter mock-opds start',
			cwd: '../..',
			env: { PORT: String(OPDS_PORT), HOST: '127.0.0.1' },
			url: `http://127.0.0.1:${OPDS_PORT}/__mock/state`,
			reuseExistingServer: !ci,
			timeout: 30_000
		},
		{
			command: 'node e2e/support/proxy.ts',
			env: {
				PORT: String(PROXY_PORT),
				KAVITA_UPSTREAM: `http://127.0.0.1:${MOCK_PORT}`,
				OPDS_UPSTREAM: `http://127.0.0.1:${OPDS_PORT}`,
				BUILD_DIR: 'build'
			},
			url: `http://127.0.0.1:${PROXY_PORT}/200.html`,
			reuseExistingServer: !ci,
			timeout: 30_000
		}
	]
});
