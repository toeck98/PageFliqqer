// Links innerhalb und außerhalb von EPUB-Seiten klassifizieren (T-505, FR-502).
// Reine Logik ohne DOM (NFR-07).

export type EpubLinkAction =
	| { kind: 'anchor'; fragment: string }
	| { kind: 'book-page'; page: number; fragment: string | null }
	| { kind: 'external'; url: string }
	| { kind: 'ignore' };

export interface LinkTargetInput {
	href?: string | null;
	kavitaPage?: string | null;
	kavitaPart?: string | null;
}

/**
 * Wertet einen Klick auf ein `<a>` im EPUB aus:
 * - `kavita-page` (+ optional `kavita-part`) wechselt zur passenden Buchseite und zum Anker.
 * - `#anker` springt innerhalb der aktuellen Buchseite.
 * - `http://`, `https://`, `mailto:` gelten als extern (nur nach Rückfrage öffnen).
 */
export function classifyEpubLink(input: LinkTargetInput): EpubLinkAction {
	if (
		input.kavitaPage !== undefined &&
		input.kavitaPage !== null &&
		input.kavitaPage.trim() !== ''
	) {
		const page = Number(input.kavitaPage);
		if (Number.isInteger(page) && page >= 0) {
			const part = input.kavitaPart?.trim().replace(/^#/, '') || null;
			return { kind: 'book-page', page, fragment: part };
		}
	}

	const href = input.href?.trim() ?? '';
	if (!href) return { kind: 'ignore' };
	if (href.startsWith('#')) {
		const fragment = href.slice(1);
		return fragment ? { kind: 'anchor', fragment } : { kind: 'ignore' };
	}

	try {
		const parsed = new URL(href);
		if (
			parsed.protocol === 'http:' ||
			parsed.protocol === 'https:' ||
			parsed.protocol === 'mailto:'
		) {
			return { kind: 'external', url: parsed.href };
		}
	} catch {
		// Relative interne URL ohne kavita-page: falls nur #fragment enthalten ist, Anker anspringen.
		const hashIndex = href.indexOf('#');
		if (hashIndex >= 0 && hashIndex < href.length - 1) {
			return { kind: 'anchor', fragment: href.slice(hashIndex + 1) };
		}
	}

	return { kind: 'ignore' };
}
