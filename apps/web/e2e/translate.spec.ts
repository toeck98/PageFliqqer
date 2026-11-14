import { expect, test, type Page, type Route } from '@playwright/test';
import { MOCK_KEY, signIn } from './support/app.ts';

// Sprechblasen-Übersetzung im Reader (T-704, T-705, T-707, T-709) gegen einen Fake-Dienst.
// Der Dienst wird im Browser per page.route() nachgebildet: Ohne Route antwortet der lokale Proxy auf
// /translate/ mit 404, genau wie ein Reader ohne Profil translate (die Funktion bleibt dann unsichtbar).
// Es sind synthetische Antworten ohne echte Seiteninhalte; ein Gerätetest mit echtem Anbieter steht in
// docs/device-tests/P7-translate.md.

const CHAPTER = { library: 1, series: 1, volume: 11, id: 101, pages: 30 };

async function resetProgress(page: Page): Promise<void> {
	const response = await page.request.post('/api/Reader/progress', {
		headers: { 'x-api-key': MOCK_KEY },
		data: {
			libraryId: CHAPTER.library,
			seriesId: CHAPTER.series,
			volumeId: CHAPTER.volume,
			chapterId: CHAPTER.id,
			pageNum: 0
		}
	});
	expect(response.ok()).toBe(true);
}

// In WebKit leitet ein aktiver Service Worker fetch-Aufrufe an page.route() vorbei (siehe epub.spec.ts).
test.use({ serviceWorkers: 'block' });

interface PageRequest {
	body: {
		chapterId: number;
		page: number;
		targetLang: string;
		mode: 'point' | 'region' | 'page';
		point?: { x: number; y: number };
		region?: { x: number; y: number; w: number; h: number };
		glossary?: { source: string; target: string }[];
		sourceLang?: string;
	};
	keyHeader: string | undefined;
	keyInUrl: boolean;
}

interface Fake {
	requests: PageRequest[];
	/** Antwortet auf die nächsten Anfragen mit diesem Status (undefined = normal). */
	failWith?: number;
	/** Verzögerung der Antwort in ms (für den Ladezustand). */
	delayMs: number;
	/** Antwortet mit Blöcken, die sich stark überdecken (unzuverlässige Positionen). */
	overlapping: boolean;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function blocksFor(request: PageRequest['body'], overlapping: boolean) {
	const n = request.page + 1;
	const make = (id: string, x: number, y: number, label: string) => ({
		id,
		bbox: { x, y, w: 0.24, h: 0.12 },
		kind: 'speech' as const,
		original: `Original ${label}`,
		translated: `Übersetzung ${label}`
	});
	if (overlapping) {
		return [make('o1', 0.3, 0.3, 'A'), make('o2', 0.31, 0.3, 'B')];
	}
	if (request.mode === 'point' && request.point) {
		const x = clamp(request.point.x - 0.12, 0, 0.76);
		const y = clamp(request.point.y - 0.06, 0, 0.88);
		return [make(`p${n}-${Math.round(x * 100)}-${Math.round(y * 100)}`, x, y, `Blase ${n}`)];
	}
	if (request.mode === 'region' && request.region) {
		const r = request.region;
		return [make(`r${n}`, r.x + 0.02, r.y + 0.02, `Bereich ${n}`)];
	}
	return [
		make(`s${n}-1`, 0.1, 0.1, `Seite ${n} oben`),
		make(`s${n}-2`, 0.6, 0.45, `Seite ${n} Mitte`),
		make(`s${n}-3`, 0.2, 0.75, `Seite ${n} unten`)
	];
}

async function installFake(page: Page, initial: Partial<Fake> = {}): Promise<Fake> {
	const fake: Fake = { requests: [], delayMs: 0, overlapping: false, ...initial };
	await page.route('**/translate/v1/capabilities', (route) =>
		route.fulfill({
			json: {
				enabled: true,
				provider: 'fake-anbieter',
				model: 'fake-modell',
				targetLanguages: ['de', 'en'],
				dailyLimit: 300,
				remainingToday: 299
			}
		})
	);
	await page.route('**/translate/v1/page', async (route: Route) => {
		const request = route.request();
		const body = request.postDataJSON() as PageRequest['body'];
		fake.requests.push({
			body,
			keyHeader: request.headers()['x-api-key'],
			keyInUrl: request.url().includes(MOCK_KEY)
		});
		if (fake.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, fake.delayMs));
		if (fake.failWith) {
			await route.fulfill({ status: fake.failWith, json: { error: 'fehler' } });
			return;
		}
		await route.fulfill({
			json: {
				page: { width: 800, height: 1200 },
				blocks: blocksFor(body, fake.overlapping),
				provider: 'fake-anbieter',
				model: 'fake-modell',
				cached: false
			}
		});
	});
	return fake;
}

const pageImage = (page: Page, n: number) =>
	page.getByRole('img', { name: `Seite ${n}`, exact: true });
const surface = (page: Page) => page.getByRole('region', { name: 'Seiten' });
const fields = (page: Page) => page.getByTestId('translation-field');
const slider = (page: Page) => page.getByRole('slider', { name: 'Zu Seite springen' });

async function openChapter(page: Page, at = 1): Promise<void> {
	await page.goto(`/reader/kavita:${CHAPTER.id}`);
	await expect(surface(page)).toBeVisible();
	await expect(pageImage(page, at)).toBeVisible();
	await expect(pageImage(page, at)).toHaveCSS('opacity', '1');
}

/** Bildschirmposition eines Punktes auf dem Bild der Seite n (Anteile von Breite und Höhe). */
async function onImage(page: Page, n: number, fx: number, fy: number) {
	const box = await pageImage(page, n).boundingBox();
	if (!box) throw new Error('Seite nicht sichtbar');
	return { x: box.x + box.width * fx, y: box.y + box.height * fy };
}

async function tapImage(page: Page, n: number, fx: number, fy: number): Promise<void> {
	const at = await onImage(page, n, fx, fy);
	const area = await surface(page).boundingBox();
	if (!area) throw new Error('Lesefläche nicht sichtbar');
	await surface(page).tap({ position: { x: at.x - area.x, y: at.y - area.y } });
}

async function openMenu(page: Page): Promise<void> {
	if (await slider(page).isVisible()) return;
	const box = await surface(page).boundingBox();
	if (!box) throw new Error('Lesefläche nicht sichtbar');
	await surface(page).tap({ position: { x: box.width * 0.5, y: box.height * 0.5 } });
	await expect(slider(page)).toBeVisible();
}

/** Schaltet den Übersetzungsmodus über das Reader-Menü ein; das Menü blendet sich dabei aus. */
async function enterMode(page: Page): Promise<void> {
	await openMenu(page);
	await page.getByRole('button', { name: 'Übersetzen', exact: true }).click();
	await expect(page.getByTestId('translate-bar')).toBeVisible();
}

async function openTranslateMenu(page: Page): Promise<void> {
	await openMenu(page);
	await page.getByRole('button', { name: 'Übersetzungsmenü' }).click();
	await expect(page.getByRole('dialog', { name: 'Übersetzung' })).toBeVisible();
}

test.describe('Übersetzung ohne Dienst (NFR-09)', () => {
	test.beforeEach(async ({ page }) => {
		await signIn(page);
		await resetProgress(page);
	});

	test('ohne Dienst gibt es keine Knöpfe und keine Verbindung zu Dritten', async ({ page }) => {
		const origins = new Set<string>();
		page.on('request', (request) => origins.add(new URL(request.url()).origin));
		const translatePosts: string[] = [];
		page.on('request', (request) => {
			if (request.method() === 'POST' && request.url().includes('/translate/')) {
				translatePosts.push(request.url());
			}
		});

		await openChapter(page);
		await openMenu(page);
		await expect(page.getByRole('button', { name: 'Übersetzen', exact: true })).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Übersetzungsmenü' })).toHaveCount(0);

		// Langes Drücken löst ohne Dienst nichts aus.
		await page.keyboard.press('Escape');
		const at = await onImage(page, 1, 0.5, 0.4);
		await page.mouse.move(at.x, at.y);
		await page.mouse.down();
		await page.waitForTimeout(700);
		await page.mouse.up();
		await page.waitForTimeout(200);

		expect(translatePosts).toEqual([]);
		// Alle Anfragen gingen an den eigenen Ursprung (Proxy), nie an einen fremden Host.
		expect([...origins]).toEqual([new URL(page.url()).origin]);
	});

	test('die Einstellungen zeigen den Abschnitt Übersetzung nicht, wenn der Dienst fehlt', async ({
		page
	}) => {
		await page.goto('/settings');
		await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Übersetzung' })).toHaveCount(0);
	});
});

test.describe('Übersetzung im Reader', () => {
	let fake: Fake;

	test.beforeEach(async ({ page }) => {
		await signIn(page);
		await resetProgress(page);
		fake = await installFake(page);
	});

	test('Knopf erscheint, Tipp übersetzt genau die Blase, Overlay folgt, Umschalten Original/Übersetzung', async ({
		page
	}) => {
		await openChapter(page);
		await enterMode(page);

		await tapImage(page, 1, 0.5, 0.4);
		await expect(fields(page)).toHaveCount(1);
		await expect(fields(page).first()).toContainText('Übersetzung Blase 1');

		expect(fake.requests).toHaveLength(1);
		const sent = fake.requests[0];
		expect(sent?.body).toMatchObject({
			chapterId: CHAPTER.id,
			page: 0,
			mode: 'point',
			targetLang: 'de'
		});
		expect(sent?.body.point?.x).toBeGreaterThan(0.4);
		expect(sent?.body.point?.x).toBeLessThan(0.6);
		// Der Key geht nur im Header, nie in der Adresse.
		expect(sent?.keyHeader).toBe(MOCK_KEY);
		expect(sent?.keyInUrl).toBe(false);

		// Antippen des Feldes schaltet zwischen Übersetzung und Original um, ohne neue Anfrage (FR-802, FR-803).
		await tapImage(page, 1, 0.5, 0.4);
		await expect(fields(page).first()).toHaveAttribute('data-showing', 'original');
		await expect(fields(page).first()).toContainText('Original Blase 1');
		await tapImage(page, 1, 0.5, 0.4);
		await expect(fields(page).first()).toHaveAttribute('data-showing', 'translated');
		expect(fake.requests).toHaveLength(1);
	});

	test('zeigt sofort einen Ladezustand an der angetippten Stelle', async ({ page }) => {
		fake.delayMs = 1500;
		await openChapter(page);
		await enterMode(page);
		await tapImage(page, 1, 0.5, 0.4);
		await expect(page.getByTestId('translate-pending')).toBeVisible();
		await expect(fields(page)).toHaveCount(1, { timeout: 10_000 });
		await expect(page.getByTestId('translate-pending')).toHaveCount(0);
	});

	test('Blättern bricht die laufende Anfrage ab: kein Ergebnis auf der neuen Seite', async ({
		page
	}) => {
		fake.delayMs = 2500;
		await openChapter(page);
		await enterMode(page);
		await tapImage(page, 1, 0.5, 0.4);
		await expect(page.getByTestId('translate-pending')).toBeVisible();

		await page.keyboard.press('ArrowRight');
		await expect(pageImage(page, 2)).toBeVisible();
		await expect(page.getByTestId('translate-pending')).toHaveCount(0);
		await page.waitForTimeout(3000);
		await expect(fields(page)).toHaveCount(0);
	});

	test('im Übersetzungsmodus bleibt Wischen zum Blättern möglich', async ({ page }) => {
		await openChapter(page);
		await enterMode(page);
		const from = await onImage(page, 1, 0.8, 0.5);
		const to = await onImage(page, 1, 0.2, 0.5);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		for (let i = 1; i <= 6; i++) {
			await page.mouse.move(from.x + ((to.x - from.x) * i) / 6, from.y);
			await page.waitForTimeout(20);
		}
		await page.mouse.up();
		await expect(pageImage(page, 2)).toBeVisible();
		expect(fake.requests).toHaveLength(0);
	});

	test('langes Drücken übersetzt auch außerhalb des Modus', async ({ page }) => {
		await openChapter(page);
		const at = await onImage(page, 1, 0.5, 0.4);
		await page.mouse.move(at.x, at.y);
		await page.mouse.down();
		await page.waitForTimeout(700);
		await page.mouse.up();
		await expect(fields(page)).toHaveCount(1);
		expect(fake.requests.map((r) => r.body.mode)).toEqual(['point']);
		// Danach ist die Seite nicht geblättert.
		await expect(pageImage(page, 1)).toBeVisible();
	});

	test('Menü: ganze Seite übersetzen', async ({ page }) => {
		await openChapter(page);
		await openTranslateMenu(page);
		await page.getByTestId('translate-page').click();
		await expect(fields(page)).toHaveCount(3);
		expect(fake.requests.map((r) => r.body.mode)).toEqual(['page']);
		expect(fake.requests[0]?.body.page).toBe(0);
	});

	test('Menü: Bereich markieren, anpassen und übersetzen; Abbrechen sendet nichts', async ({
		page
	}) => {
		await openChapter(page);
		await openTranslateMenu(page);
		await page.getByTestId('translate-region').click();
		await expect(page.getByTestId('region-bar')).toBeVisible();
		await expect(page.getByTestId('region-confirm')).toBeDisabled();

		const a = await onImage(page, 1, 0.2, 0.2);
		const b = await onImage(page, 1, 0.7, 0.5);
		await page.mouse.move(a.x, a.y);
		await page.mouse.down();
		await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
		await page.mouse.move(b.x, b.y, { steps: 4 });
		await page.mouse.up();
		await expect(page.getByTestId('region-rect')).toBeVisible();
		await expect(page.getByTestId('region-confirm')).toBeEnabled();

		// Abbrechen: nichts wird gesendet.
		await page.getByTestId('region-cancel').click();
		await expect(page.getByTestId('region-bar')).toHaveCount(0);
		expect(fake.requests).toHaveLength(0);

		await openTranslateMenu(page);
		await page.getByTestId('translate-region').click();
		await page.mouse.move(a.x, a.y);
		await page.mouse.down();
		await page.mouse.move(b.x, b.y, { steps: 6 });
		await page.mouse.up();
		await page.getByTestId('region-confirm').click();
		await expect(fields(page)).toHaveCount(1);
		const region = fake.requests[0]?.body.region;
		expect(fake.requests[0]?.body.mode).toBe('region');
		expect(region?.x).toBeGreaterThan(0.1);
		expect(region?.w).toBeGreaterThan(0.3);
		expect(region?.h).toBeGreaterThan(0.15);
	});

	test('Übersetzungen bleiben lokal: nach dem Neuladen ohne Dienst sofort sichtbar (FR-803)', async ({
		page
	}) => {
		await openChapter(page);
		await openTranslateMenu(page);
		await page.getByTestId('translate-page').click();
		await expect(fields(page)).toHaveCount(3);

		// Dienst "abschalten": ohne Routen antwortet der Proxy mit 404.
		await page.unrouteAll({ behavior: 'ignoreErrors' });
		const before = fake.requests.length;
		await page.reload();
		await expect(pageImage(page, 1)).toBeVisible();
		await expect(fields(page)).toHaveCount(3);
		expect(fake.requests.length).toBe(before);
		// Ohne Dienst keine Knöpfe, aber die Übersetzung steht.
		await openMenu(page);
		await expect(page.getByRole('button', { name: 'Übersetzungsmenü' })).toHaveCount(0);
	});

	test('Menü zeigt Anbieter, Modell, Kontingent und Datenschutzhinweis; listet übersetzte Seiten', async ({
		page
	}) => {
		await openChapter(page);
		await openTranslateMenu(page);
		await expect(page.getByTestId('translate-provider-info')).toContainText('fake-anbieter');
		await expect(page.getByTestId('translate-provider-info')).toContainText('fake-modell');
		await expect(page.getByTestId('translate-remaining')).toContainText('299 von 300');
		await expect(page.getByTestId('translate-privacy')).toContainText('fake-anbieter');
		await expect(page.getByTestId('translate-done-pages')).toContainText('noch keine Übersetzung');

		await page.getByTestId('translate-page').click();
		await expect(fields(page)).toHaveCount(3);
		await openTranslateMenu(page);
		await expect(page.getByTestId('translate-done-pages')).toContainText('Übersetzte Seiten: 1');
	});

	test('Felder aus- und einblenden, Original für alle Felder', async ({ page }) => {
		await openChapter(page);
		await openTranslateMenu(page);
		await page.getByTestId('translate-page').click();
		await expect(fields(page)).toHaveCount(3);

		await openTranslateMenu(page);
		await page.getByTestId('translate-toggle-original').click();
		await expect(fields(page).first()).toHaveAttribute('data-showing', 'original');
		await page.getByTestId('translate-toggle-overlay').click();
		await expect(fields(page)).toHaveCount(0);
		await page.getByTestId('translate-toggle-overlay').click();
		await expect(fields(page)).toHaveCount(3);
		await page.getByTestId('translate-toggle-original').click();
		await expect(fields(page).first()).toHaveAttribute('data-showing', 'translated');
	});

	test('Listenansicht als Blatt, ohne die Seite zu verdecken; Anzeigeart "Als Liste"', async ({
		page
	}) => {
		await openChapter(page);
		await openTranslateMenu(page);
		await page.getByRole('radio', { name: 'Als Liste' }).click();
		await page.getByTestId('translate-page').click();

		// Bei Anzeigeart Liste öffnet sich das Blatt von selbst; es gibt keine Felder über der Seite.
		const list = page.getByTestId('translate-list');
		await expect(list).toBeVisible();
		await expect(fields(page)).toHaveCount(0);
		await expect(page.getByTestId('translate-list-item')).toHaveCount(3);
		await expect(page.getByTestId('translate-list-item').first()).toContainText('Seite 1 oben');
		// Die Seite bleibt sichtbar: das Blatt bedeckt höchstens den unteren Teil.
		const sheet = await list.boundingBox();
		const image = await pageImage(page, 1).boundingBox();
		expect(sheet && image && sheet.y > image.y).toBe(true);

		await page.keyboard.press('Escape');
		await expect(list).toHaveCount(0);
	});

	test('unzuverlässige Positionen führen automatisch zur Liste (FR-804)', async ({ page }) => {
		fake.overlapping = true;
		await openChapter(page);
		await openTranslateMenu(page);
		await page.getByTestId('translate-page').click();
		await expect(page.getByTestId('translate-list')).toBeVisible();
		await expect(fields(page)).toHaveCount(0);
	});

	test('Fehler: Tageslimit wird gemeldet, es entsteht kein Feld', async ({ page }) => {
		fake.failWith = 429;
		await openChapter(page);
		await enterMode(page);
		await tapImage(page, 1, 0.5, 0.4);
		await expect(page.getByRole('status').filter({ hasText: 'Tageslimit' })).toBeVisible();
		await expect(fields(page)).toHaveCount(0);
	});

	test('Namensliste: Eintrag aus der Liste übernehmen und mit jeder Anfrage mitgeben', async ({
		page
	}) => {
		await openChapter(page);
		await openTranslateMenu(page);
		await page.getByRole('radio', { name: 'Als Liste' }).click();
		await page.getByTestId('translate-page').click();
		await expect(page.getByTestId('translate-list-item')).toHaveCount(3);

		// Zwei Tipps: Begriff aus der Liste übernehmen, dann hinzufügen (FR-809).
		await page
			.getByTestId('translate-list-item')
			.first()
			.getByRole('button', { name: 'In Namensliste' })
			.click();
		await expect(page.getByTestId('glossary-source')).toHaveValue('Original Seite 1 oben');
		await page.getByTestId('glossary-source').fill('Taro');
		await page.getByTestId('glossary-target').fill('Taro-kun');
		await page.getByTestId('glossary-add').click();
		await expect(page.getByTestId('glossary-entries')).toContainText('Taro');
		await page
			.getByRole('dialog', { name: 'Namensliste' })
			.getByRole('button', { name: 'Schließen' })
			.click();

		// Die nächste Anfrage trägt die Liste.
		await page.keyboard.press('ArrowRight');
		await expect(pageImage(page, 2)).toBeVisible();
		await page.keyboard.press('Escape'); // schließt das Listenblatt
		await openTranslateMenu(page);
		await page.getByRole('radio', { name: 'Über der Seite' }).click();
		await page.getByTestId('translate-page').click();
		const isDouble = await pageImage(page, 3)
			.isVisible()
			.catch(() => false);
		await expect(fields(page)).toHaveCount(isDouble ? 6 : 3);
		const last = fake.requests.at(-1);
		expect(last?.body.glossary).toEqual([{ source: 'Taro', target: 'Taro-kun' }]);
		expect(last?.body.page).toBe(isDouble ? 2 : 1);
	});

	test('Einstellungen: Zielsprache wirkt auf die nächste Anfrage', async ({ page }) => {
		await openChapter(page);
		await openTranslateMenu(page);
		await page.getByTestId('translate-target-lang').selectOption('en');
		await page.getByTestId('translate-page').click();
		const isDouble = await pageImage(page, 2)
			.isVisible()
			.catch(() => false);
		await expect(fields(page)).toHaveCount(isDouble ? 6 : 3);
		const enReq = fake.requests.find((r) => r.body.targetLang === 'en');
		expect(enReq).toBeDefined();
	});

	test('Escape verlässt den Übersetzungsmodus, ohne den Reader zu verlassen', async ({ page }) => {
		await openChapter(page);
		await enterMode(page);
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('translate-bar')).toHaveCount(0);
		await expect(surface(page)).toBeVisible();
	});
});
