import { expect, test, type Page } from '@playwright/test';
import { signIn } from './support/app.ts';

// Prüft Allowlist und CSP-Aufteilung (T-103) gegen den lokalen Proxy, der die Regeln des Caddyfiles anwendet.

type Probe = { __csp: string[]; __injected?: boolean };

/** Sammelt Verstöße gegen die CSP, die der Browser meldet. */
async function trackCspViolations(page: Page) {
	await page.addInitScript(() => {
		const w = window as unknown as Probe;
		w.__csp = [];
		document.addEventListener('securitypolicyviolation', (e) => {
			w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`);
		});
	});
	return () => page.evaluate(() => (window as unknown as Probe).__csp);
}

test.describe('Proxy-Regeln', () => {
	test('ein nicht freigegebener Pfad unter /api/ liefert 404', async ({ request }) => {
		for (const path of ['/api/Admin/', '/api/Admin/users', '/api/Account/login', '/api/health']) {
			const res = await request.get(path);
			expect(res.status(), path).toBe(404);
		}
	});

	test('ein freigegebener Pfad erreicht Kavita', async ({ request }) => {
		const res = await request.get('/api/Health');
		expect(res.status()).toBe(200);
	});

	test('unbekannte Pfade liefern die App (SPA-Fallback)', async ({ request }) => {
		const res = await request.get('/series/42');
		expect(res.status()).toBe(200);
		expect(res.headers()['content-type']).toContain('text/html');
	});

	test('Sicherheits-Header und Cache-Regeln', async ({ request }) => {
		const res = await request.get('/200.html');
		const h = res.headers();
		expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
		expect(h['x-content-type-options']).toBe('nosniff');
		expect(h['referrer-policy']).toBe('no-referrer');
		expect(h['cache-control']).toBe('no-cache');
	});
});

test.describe('CSP', () => {
	test('die gebaute Seite trägt das Hash-Meta-Tag von SvelteKit', async ({ request }) => {
		const html = await (await request.get('/200.html')).text();
		expect(html).toMatch(
			/<meta http-equiv="content-security-policy" content="[^"]*script-src 'self' 'sha256-[^']+'/
		);
	});

	test('die App startet und arbeitet ohne CSP-Verstoß', async ({ page }) => {
		const violations = await trackCspViolations(page);
		await page.goto('/setup');
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await signIn(page);
		await page
			.getByRole('navigation', { name: 'Hauptnavigation' })
			.getByRole('link', { name: 'Bibliothek', exact: true })
			.click();
		await expect(page.getByRole('link', { name: /Mock Comics/ })).toBeVisible();
		expect(await violations()).toEqual([]);
	});

	test('ein eingeschleustes Inline-Skript wird blockiert', async ({ page }) => {
		const violations = await trackCspViolations(page);
		await page.goto('/setup');
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await page.evaluate(() => {
			const script = document.createElement('script');
			script.textContent = 'window.__injected = true';
			document.body.appendChild(script);
		});
		const ran = await page.evaluate(() => (window as unknown as Probe).__injected);
		expect(ran).toBeUndefined();
		expect((await violations()).some((v) => v.startsWith('script-src'))).toBe(true);
	});
});
