// Lokaler Übersetzungs-Cache (T-705, FR-803): Ergebnisse in der Tabelle translations.
//
// Je Seite und Zielsprache ein Eintrag, dessen Blöcke mit jeder übersetzten Blase wachsen. Beim Öffnen einer
// Seite liest die App ihn und zeigt die Übersetzung sofort, auch ohne Netz. Mit dem heruntergeladenen
// Kapitel gelöscht wird der Eintrag in der Download-Engine (engine.remove). Der Inhalt ist Text der
// Seite, kein Schlüssel; Einträge werden beim Lesen geprüft, Unbrauchbares fällt weg.

import * as v from 'valibot';
import type { ContentKey } from '#lib/sources/keys.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { TranslationRecord } from '#lib/storage/schema.ts';
import { mergeBlocks } from './blocks.ts';
import { BlockSchema, type Block } from './types.ts';

type TranslationRepos = Pick<Repos, 'translations'>;

export interface StoredTranslation {
	blocks: Block[];
	fullPage: boolean;
	provider: string;
	model: string;
	createdAt: number;
}

/** Liest nur gültige Blöcke aus einem gespeicherten Eintrag. */
function validBlocks(raw: readonly unknown[]): Block[] {
	const blocks: Block[] = [];
	for (const item of raw) {
		const parsed = v.safeParse(BlockSchema, item);
		if (parsed.success) blocks.push(parsed.output);
	}
	return blocks;
}

function toStored(record: TranslationRecord): StoredTranslation {
	return {
		blocks: validBlocks(Array.isArray(record.blocks) ? record.blocks : []),
		fullPage: record.fullPage === true,
		provider: record.provider,
		model: record.model,
		createdAt: record.createdAt
	};
}

export async function loadTranslation(
	repos: TranslationRepos,
	chapterKey: ContentKey,
	page: number,
	targetLang: string
): Promise<StoredTranslation | undefined> {
	const record = await repos.translations.get(chapterKey, page, targetLang);
	return record ? toStored(record) : undefined;
}

export interface SaveInput {
	chapterKey: ContentKey;
	page: number;
	targetLang: string;
	blocks: readonly Block[];
	/** Die Blöcke stammen aus einer Übersetzung der ganzen Seite. */
	fullPage: boolean;
	provider: string;
	model: string;
	now: number;
}

/**
 * Führt neue Blöcke mit dem Bestand der Seite zusammen und speichert das Ergebnis. Eine Seite bleibt
 * "ganz übersetzt", sobald sie es einmal war. Gibt den neuen Bestand zurück.
 */
export async function saveTranslation(
	repos: TranslationRepos,
	input: SaveInput
): Promise<StoredTranslation> {
	const existing = await loadTranslation(repos, input.chapterKey, input.page, input.targetLang);
	const next: StoredTranslation = {
		blocks: mergeBlocks(existing?.blocks ?? [], input.blocks),
		fullPage: input.fullPage || existing?.fullPage === true,
		provider: input.provider,
		model: input.model,
		createdAt: existing?.createdAt ?? input.now
	};
	await repos.translations.put({
		chapterId: input.chapterKey,
		page: input.page,
		targetLang: input.targetLang,
		blocks: next.blocks,
		fullPage: next.fullPage,
		provider: next.provider,
		model: next.model,
		createdAt: next.createdAt
	});
	return next;
}

export interface TranslatedPages {
	/** Seiten mit mindestens einem übersetzten Block. */
	pages: number[];
	/** Davon die Seiten, die als Ganzes übersetzt wurden. */
	full: number[];
}

/** Welche Seiten eines Kapitels liegen übersetzt vor (Anzeige im Reader, FR-803)? */
export async function translatedPages(
	repos: TranslationRepos,
	chapterKey: ContentKey,
	targetLang: string
): Promise<TranslatedPages> {
	const records = (await repos.translations.byChapter(chapterKey)).filter(
		(record) => record.targetLang === targetLang
	);
	const pages: number[] = [];
	const full: number[] = [];
	for (const record of records.sort((a, b) => a.page - b.page)) {
		const stored = toStored(record);
		if (stored.blocks.length === 0 && !stored.fullPage) continue;
		pages.push(record.page);
		if (stored.fullPage) full.push(record.page);
	}
	return { pages, full };
}

/** Löscht alle Übersetzungen eines Kapitels (in allen Sprachen). */
export async function removeTranslations(
	repos: TranslationRepos,
	chapterKey: ContentKey
): Promise<void> {
	await repos.translations.removeChapter(chapterKey);
}
