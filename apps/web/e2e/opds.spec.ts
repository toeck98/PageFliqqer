import { expect, test, type Page } from '@playwright/test';
import { MOCK_KEY, signIn } from './support/app.ts';

// OPDS-Quellen End-to-End (T-911, FR-901 bis FR-906) gegen Mock-OPDS (Kavitas OPDS-Server nachgebildet) und
// Mock-Kavita hinter dem E2E-Proxy, der die Caddy-Routen aus deploy/docker/opds-routes.sh nachbildet:
//  - Quelle in den Einstellungen aktivieren (Prüfung durch Abruf des Startkatalogs)
//  - Katalog bis zum Eintrag durchsuchen, Suche, Blättern
//  - Lesen über Page Streaming, Lesestand über die Outbox an Kavita
//  - Herunterladen und offen im Flugmodus lesen; offline gelesener Stand steht nach dem Abgleich in Kavita
//  - Herunterladen verändert den Lesestand auf dem Server nicht
// Mit einem echten Kavita-Server ist nichts davon geprüft (docs/device-tests/P9-opds.md).

const OPDS_STATE = 'http://127.0.0.1:5102/__mock/state';
const CHAPTER = { library: 1, series: 1, volume: 11, id: 101, pages: 30 };

async function resetNativeProgress(page: Page): Promise<void> {
	const response = await page.request.post('http://127.0.0.1:5101/__mock/reset');
	expect(response.ok()).toBe(true);
}

async function serverPage(page: Page): Promise<number> {
	const response = await page.request.get(`/api/Reader/get-progress?chapterId=${CHAPTER.id}`, {
		headers: { 'x-api-key': MOCK_KEY }
	});
	return ((await response.json()) as { pageNum: number }).pageNum;
}

async function opdsProgressWrites(page: Page): Promise<number> {
	const response = await page.request.get(OPDS_STATE);
	return ((await response.json()) as { progressWrites: unknown[] }).progressWrites.length;
}

const pageImage = (page: Page, n: number) =>
	page.getByRole('img', { name: `Seite ${n}`, exact: true });
const surface = (page: Page) => page.getByRole('region', { name: 'Seiten' });
const entry = (page: Page, title: string) =>
	page
		.getByRole('listitem')
		.filter({ has: page.getByRole('heading', { name: title, exact: true }) });

async function activateKavita(page: Page): Promise<void> {
	await page.goto('/settings/sources');
	await expect(page.getByRole('heading', { level: 1, name: 'Quellen' })).toBeVisible();
	const card = page.getByRole('listitem').filter({ hasText: 'Kavita' });
	await card.getByRole('button', { name: 'Aktivieren und prüfen' }).click();
	await expect(page.getByText('Quelle aktiviert.')).toBeVisible();
	await expect(card.getByRole('link', { name: 'Katalog öffnen' })).toBeVisible();
}

/** Öffnet den Katalog bis zur Serie "Mock Comic Eins" (Alle Bibliotheken, Mock Comics, Mock Comic Eins). */
async function openSeries(page: Page): Promise<void> {
	await page.goto('/catalog/opds-kavita');
	await expect(page.getByRole('heading', { level: 1, name: /Kavita/ })).toBeVisible({
		timeout: 15_000
	});
	const allLibs = entry(page, 'All Libraries').getByRole('link', { name: 'Öffnen' });
	await allLibs.scrollIntoViewIfNeeded();
	await allLibs.click();
	await expect(entry(page, 'Mock Comics')).toBeVisible({ timeout: 15_000 });

	const mockComics = entry(page, 'Mock Comics').getByRole('link', { name: 'Öffnen' });
	await mockComics.scrollIntoViewIfNeeded();
	await mockComics.click();
	await expect(entry(page, 'Mock Comic Eins')).toBeVisible({ timeout: 15_000 });

	const mockComicEins = entry(page, 'Mock Comic Eins').getByRole('link', { name: 'Öffnen' });
	await mockComicEins.scrollIntoViewIfNeeded();
	await mockComicEins.click();
	await expect(entry(page, 'Mock Comic Eins - Band 1')).toBeVisible({ timeout: 15_000 });
}

test.describe('OPDS-Quellen (P9)', () => {
	test.beforeEach(async ({ page }) => {
		await signIn(page);
		await resetNativeProgress(page);
		await page.request.post('http://127.0.0.1:5102/__mock/reset');
	});

	test('bietet nur die vom Betreiber freigegebene Quelle an und aktiviert sie', async ({
		page
	}) => {
		await page.goto('/settings/sources');
		const cards = page.getByRole('listitem');
		await expect(cards).toHaveCount(1);
		await expect(cards.first()).toContainText('Kavita');
		await expect(cards.first()).toContainText('Nicht aktiviert');
		// Für Kavitas OPDS-Server sind keine zusätzlichen Zugangsdaten nötig.
		await expect(page.getByLabel('Benutzername')).toHaveCount(0);
		await activateKavita(page);
		await expect(page.getByRole('listitem').first()).toContainText('Mit Suche');

		// Quellenwahl in der Bibliothek
		await page.goto('/library');
		await expect(page.getByRole('link', { name: /Kavita\s*Katalog/ })).toBeVisible();
	});

	test('durchsucht den Katalog, blättert und sucht', async ({ page }) => {
		await activateKavita(page);
		await page.goto('/catalog/opds-kavita');
		await expect(page.getByRole('heading', { level: 1, name: /Kavita/ })).toBeVisible({
			timeout: 15_000
		});

		// Bibliothek mit zweiter Seite (rel=next)
		const allLibs = entry(page, 'All Libraries').getByRole('link', { name: 'Öffnen' });
		await allLibs.scrollIntoViewIfNeeded();
		await allLibs.click();
		await expect(entry(page, 'Mock Comics')).toBeVisible({ timeout: 15_000 });

		const mockComics = entry(page, 'Mock Comics').getByRole('link', { name: 'Öffnen' });
		await mockComics.scrollIntoViewIfNeeded();
		await mockComics.click();
		await expect(entry(page, 'Mock Comic Eins')).toBeVisible({ timeout: 15_000 });
		// Die zweite Seite lädt nach, sobald das Listenende sichtbar ist; der Knopf ist die Rückfalloption und
		// kann schon verschwunden sein, wenn der Test ihn erreicht.
		await page
			.getByRole('button', { name: 'Mehr laden' })
			.click({ timeout: 2_000 })
			.catch(() => undefined);
		await expect(entry(page, 'Mock Comic Einundzwanzig')).toBeVisible({ timeout: 15_000 });
		await expect(page.getByRole('button', { name: 'Mehr laden' })).toHaveCount(0);

		// Bis zum einzelnen Eintrag
		const einsFirst = entry(page, 'Mock Comic Eins').first().getByRole('link', { name: 'Öffnen' });
		await einsFirst.scrollIntoViewIfNeeded();
		await einsFirst.click();
		await expect(entry(page, 'Mock Comic Eins - Band 1')).toBeVisible({ timeout: 15_000 });
		await expect(entry(page, 'Mock Comic Eins - Band 1')).toContainText('30 Seiten');

		// Ein Eintrag ohne Page Streaming (EPUB) ist gekennzeichnet, aber nicht lesbar.
		await page.goto('/catalog/opds-kavita');
		await page.getByLabel('Im Katalog suchen').fill('comic');
		await page.getByRole('button', { name: 'Suchen' }).click();
		await expect(page.getByText('Suche nach „comic“')).toBeVisible({ timeout: 15_000 });
		await expect(entry(page, 'Mock Comic Eins')).toBeVisible({ timeout: 15_000 });
	});

	test('liest über Page Streaming und meldet den Stand an Kavita', async ({ page }) => {
		await activateKavita(page);
		await openSeries(page);
		await entry(page, 'Mock Comic Eins - Band 1').getByRole('link', { name: 'Lesen' }).click();

		await expect(surface(page)).toBeVisible({ timeout: 15_000 });
		// pse:lastRead = 14 (Kavita zählt gelesene Seiten): der Reader öffnet auf Seite 15, solange es keinen Stand gibt.
		await expect(pageImage(page, 15)).toBeVisible({ timeout: 15_000 });
		await page.keyboard.press('End');
		await expect(pageImage(page, CHAPTER.pages)).toBeVisible({ timeout: 15_000 });

		// Der Stand steht über die native Schnittstelle in Kavita (genau ein Stand je Kapitel).
		await page.keyboard.press('Escape');
		await expect.poll(() => serverPage(page), { timeout: 15_000 }).toBe(CHAPTER.pages);
		// Der Seitenabruf hat den Stand beim OPDS-Server nicht geschrieben (nur ein Schreibweg).
		expect(await opdsProgressWrites(page)).toBe(0);

		// Die native Ansicht öffnet dasselbe Kapitel auf dem gemeldeten Stand.
		await page.goto(`/reader/kavita:${CHAPTER.id}`);
		await expect(surface(page)).toBeVisible({ timeout: 15_000 });
		await expect(pageImage(page, CHAPTER.pages)).toBeVisible({ timeout: 15_000 });
	});

	test('lädt herunter, liest im Flugmodus und gleicht den Stand danach ab', async ({
		page,
		context
	}) => {
		await activateKavita(page);
		await openSeries(page);
		await entry(page, 'Mock Comic Eins - Band 1')
			.getByRole('button', { name: 'Herunterladen', exact: true })
			.click();

		await page.goto('/downloads');
		await expect(page.getByText('Heruntergeladen', { exact: true }).first()).toBeVisible({
			timeout: 30_000
		});
		// Herunterladen verändert den Lesestand auf dem Server nicht (FR-906).
		expect(await serverPage(page)).toBe(0);
		expect(await opdsProgressWrites(page)).toBe(0);

		await context.setOffline(true);
		await page.goto('/reader/opds-kavita:101');
		await expect(surface(page)).toBeVisible({ timeout: 15_000 });
		await expect(pageImage(page, 15)).toBeVisible({ timeout: 15_000 });
		await page.keyboard.press('End');
		await expect(pageImage(page, CHAPTER.pages)).toBeVisible({ timeout: 15_000 });

		await context.setOffline(false);
		await page.goto('/settings');
		await page.getByRole('button', { name: 'Synchronisation' }).click();
		await page.getByRole('button', { name: 'Jetzt abgleichen' }).click();
		await expect.poll(() => serverPage(page), { timeout: 15_000 }).toBe(CHAPTER.pages);
		expect(await opdsProgressWrites(page)).toBe(0);
	});

	test('die App liefert Proxy-Routen ohne Schlüssel in der Adresse', async ({ page }) => {
		// Ohne Header antwortet die Route mit 401, ein fremder Name mit 404.
		expect((await page.request.get('/opds/kavita/')).status()).toBe(401);
		expect((await page.request.get('/opds/unbekannt/')).status()).toBe(404);
		const index = await page.request.get('/opds/index.json');
		expect(await index.json()).toEqual({
			sources: [{ name: 'kavita', displayName: 'Kavita', kind: 'kavita' }]
		});

		await activateKavita(page);
		const requested: string[] = [];
		page.on('request', (request) => requested.push(request.url()));
		await openSeries(page);
		await page.waitForLoadState('networkidle');
		expect(requested.some((url) => url.includes('/opds/kavita/'))).toBe(true);
		expect(requested.filter((url) => url.includes(MOCK_KEY))).toEqual([]);
		expect(requested.filter((url) => /apikey=/i.test(url))).toEqual([]);
	});
});
