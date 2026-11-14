// Ergebnis-Cache auf Platte (T-703, FR-803).
//
// Der Schlüssel ist ein SHA-256 über alles, was das Ergebnis bestimmt: Bild-Hash, Zielsprache, Quellsprache,
// Anbieter, Modell, Prompt-Version, Betriebsart, gerundeter Punkt bzw. Bereich und die Namensliste (T-709).
// Dateinamen entstehen nur aus diesem Hash, nie aus Eingaben des Nutzers. Beschädigte Dateien gelten als
// Fehlschlag und werden beim nächsten Schreiben ersetzt.

import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as v from 'valibot';
import type { BBox, CachedResult, Mode } from './schema.ts';
import { CachedResultSchema } from './schema.ts';
import type { Point } from './geometry.ts';

export interface ResultCache {
	get(key: string): Promise<CachedResult | undefined>;
	set(key: string, value: CachedResult): Promise<void>;
}

export interface CacheKeyParts {
	imageHash: string;
	targetLang: string;
	sourceLang?: string;
	provider: string;
	model: string;
	promptVersion: string;
	mode: Mode;
	point?: Point;
	region?: BBox;
	glossary: { source: string; target: string }[];
}

/** Punkte und Bereiche auf 1 % der Seite gerundet: Zwei Tipps auf dieselbe Blase treffen denselben Eintrag. */
const round2 = (n: number): number => Math.round(n * 100) / 100;

export function sha256(data: string | Uint8Array): string {
	return createHash('sha256').update(data).digest('hex');
}

/** Namensliste in fester Reihenfolge und Schreibweise, damit dieselbe Liste denselben Schlüssel ergibt. */
export function normalizeGlossary(
	glossary: { source: string; target: string }[]
): { source: string; target: string }[] {
	return glossary
		.map((entry) => ({ source: entry.source.trim(), target: entry.target.trim() }))
		.sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target));
}

export function cacheKey(parts: CacheKeyParts): string {
	const target =
		parts.mode === 'point' && parts.point
			? { point: [round2(parts.point.x), round2(parts.point.y)] }
			: parts.mode === 'region' && parts.region
				? {
						region: [
							round2(parts.region.x),
							round2(parts.region.y),
							round2(parts.region.w),
							round2(parts.region.h)
						]
					}
				: {};
	return sha256(
		JSON.stringify({
			image: parts.imageHash,
			target: parts.targetLang.toLowerCase(),
			source: parts.sourceLang?.toLowerCase() ?? null,
			provider: parts.provider,
			model: parts.model,
			prompt: parts.promptVersion,
			mode: parts.mode,
			...target,
			glossary: normalizeGlossary(parts.glossary)
		})
	);
}

const KEY_PATTERN = /^[0-9a-f]{64}$/;

export function createDiskCache(dir: string): ResultCache {
	const pathFor = (key: string): { folder: string; file: string } => {
		if (!KEY_PATTERN.test(key)) throw new Error('Ungültiger Cache-Schlüssel');
		const folder = join(dir, key.slice(0, 2));
		return { folder, file: join(folder, `${key}.json`) };
	};

	return {
		async get(key) {
			const { file } = pathFor(key);
			let text: string;
			try {
				text = await readFile(file, 'utf8');
			} catch {
				return undefined;
			}
			try {
				const parsed = v.safeParse(CachedResultSchema, JSON.parse(text));
				return parsed.success ? parsed.output : undefined;
			} catch {
				return undefined;
			}
		},

		async set(key, value) {
			const { folder, file } = pathFor(key);
			await mkdir(folder, { recursive: true });
			// Atomar: erst in eine eigene Datei schreiben, dann umbenennen.
			const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
			try {
				await writeFile(temp, JSON.stringify(value), { mode: 0o600 });
				await rename(temp, file);
			} catch (error) {
				await rm(temp, { force: true });
				throw error;
			}
		}
	};
}
