// Pfadschema der Binärdaten in OPFS (plan.yaml: data_model.opfs_layout, T-301).
//
//   /v1/chapters/{safeChapterId}/p/{page}.bin           Seitenbild, unverändert wie geliefert
//   /v1/chapters/{safeChapterId}/epub/pages/{page}.html EPUB-Seite
//   /v1/chapters/{safeChapterId}/epub/res/{hash}        EPUB-Ressource
//   /v1/covers/{art}-{safeId}.bin                       Cover
//   /v1/thumbs/{safeChapterId}/{page}.bin               Vorschaubild
//
// {safeChapterId} entsteht aus dem Schlüssel "<Quelle>:<Kennung>" durch opfsSegment (Doppelpunkt wird
// "_"). Alle Funktionen sind rein. Pfade sind immer absolute, mit "/" getrennte Zeichenketten; der
// Speicher-Client und beide Backends rechnen nur mit diesen Pfaden.

import { opfsSegment, type ContentKey } from '../sources/keys.ts';
import type { CoverRef } from '../sources/types.ts';

/** Wurzelverzeichnis der App in OPFS. */
export const STORAGE_ROOT = 'v1';

/**
 * Endung der Zustandsmarke (siehe opfs-backend.ts): Zu jeder Datei gehört eine leere Datei "<name>.ok",
 * die erst nach dem vollständigen Schreiben angelegt wird. Pfadsegmente dürfen so nicht enden.
 */
export const MARKER_SUFFIX = '.ok';

export class InvalidPathError extends Error {
	constructor(path: string) {
		super(`Ungültiger Speicherpfad: "${path}"`);
		this.name = 'InvalidPathError';
	}
}

/**
 * Prüft einen Pfad und liefert seine Segmente. Erlaubt sind absolute Pfade unterhalb von /v1 aus
 * Segmenten ohne "." und "..", ohne Sonderzeichen außer `._-%~`. Wirft InvalidPathError.
 */
export function splitPath(path: string): string[] {
	if (!path.startsWith('/')) throw new InvalidPathError(path);
	const segments = path.split('/').slice(1);
	if (segments[0] !== STORAGE_ROOT || segments.length < 2) throw new InvalidPathError(path);
	for (const segment of segments) {
		if (
			!/^[A-Za-z0-9._%~-]+$/.test(segment) ||
			/^\.+$/.test(segment) ||
			segment.endsWith(MARKER_SUFFIX)
		) {
			throw new InvalidPathError(path);
		}
	}
	return segments;
}

/**
 * Normalisiert ein Präfix: absolut, ohne abschließenden "/" (außer der Wurzel selbst). Ein Präfix
 * bezeichnet immer ganze Pfadsegmente: "/v1/chapters/kavita_1" trifft nicht "/v1/chapters/kavita_12".
 */
export function normalizePrefix(prefix: string): string {
	const trimmed = prefix.length > 1 ? prefix.replace(/\/+$/, '') : prefix;
	if (trimmed === '/') return '/';
	if (trimmed === `/${STORAGE_ROOT}`) return trimmed;
	splitPath(trimmed);
	return trimmed;
}

/** Gehört `path` zu `prefix` (gleicher Pfad oder darunter)? */
export function isUnder(path: string, prefix: string): boolean {
	const p = normalizePrefix(prefix);
	return p === '/' || path === p || path.startsWith(`${p}/`);
}

function assertPage(page: number): void {
	if (!Number.isInteger(page) || page < 0) throw new RangeError(`Ungültige Seite: ${page}`);
}

export const chapterDir = (chapterKey: ContentKey): string =>
	`/${STORAGE_ROOT}/chapters/${opfsSegment(chapterKey)}`;

export const pagePath = (chapterKey: ContentKey, page: number): string => {
	assertPage(page);
	return `${chapterDir(chapterKey)}/p/${page}.bin`;
};

export const epubPagePath = (chapterKey: ContentKey, page: number): string => {
	assertPage(page);
	return `${chapterDir(chapterKey)}/epub/pages/${page}.html`;
};

/** `hash` ist der SHA-1 des Ressourcennamens als Hexzeichenkette. */
export const epubResourcePath = (chapterKey: ContentKey, hash: string): string => {
	if (!/^[0-9a-f]+$/i.test(hash)) throw new InvalidPathError(hash);
	return `${chapterDir(chapterKey)}/epub/res/${hash.toLowerCase()}`;
};

export const coverPath = (ref: CoverRef): string =>
	`/${STORAGE_ROOT}/covers/${ref.art}-${opfsSegment(ref.key)}.bin`;

export const thumbPath = (chapterKey: ContentKey, page: number): string => {
	assertPage(page);
	return `/${STORAGE_ROOT}/thumbs/${opfsSegment(chapterKey)}/${page}.bin`;
};

/** Alles, was zu einem Kapitel gehört (Seiten, EPUB-Inhalt); Vorschaubilder liegen getrennt. */
export const chapterPrefix = chapterDir;

export const thumbsPrefix = (chapterKey: ContentKey): string =>
	`/${STORAGE_ROOT}/thumbs/${opfsSegment(chapterKey)}`;

/** Seitenzahl aus einem Seitenpfad, sonst null. */
export function pageOfPath(path: string): number | null {
	const match = /\/p\/(\d+)\.bin$/.exec(path);
	return match ? Number(match[1]) : null;
}

/** Kapitelverzeichnis ("/v1/chapters/<segment>") eines Pfades, sonst null. */
export function chapterDirOfPath(path: string): string | null {
	const match = /^(\/v1\/chapters\/[^/]+)\//.exec(path);
	return match ? (match[1] as string) : null;
}
