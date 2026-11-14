// CSS-Helfer ohne DOM (T-502, FR-507): Adressen in url(...) finden und umschreiben, gefährliche
// Konstrukte sperren. Gilt für <style>-Inhalte und style-Attribute.
//
// CSS erlaubt Escapes auch in Funktionsnamen (`u\72l(...)` ist url(...)). Deshalb prüft scrubCssUrls
// nach dem Umschreiben noch einmal einen entescapten Abzug und liefert im Zweifel einen leeren
// String (fail closed).

/** Löst CSS-Escapes auf (`\75`, `\75 `, `\(`); nur zur Prüfung und für Adressen, nie für die Ausgabe. */
export function unescapeCss(text: string): string {
	return text.replace(/\\(?:([0-9a-fA-F]{1,6})\s?|([^\n]))/g, (_m, hex?: string, char?: string) => {
		if (hex !== undefined) {
			const code = parseInt(hex, 16);
			return code === 0 || code > 0x10ffff ? '\u{FFFD}' : String.fromCodePoint(code);
		}
		return char ?? '';
	});
}

/** Treffer von `url(...)`: Gesamttext und die (noch nicht entescapte) Adresse. */
const URL_FUNCTION =
	/url\(\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|((?:[^)\s'"\\]|\\.)*))\s*\)/gi;

/**
 * Ersetzt jede url(...) durch das Ergebnis von `replace(adresse)`. `adresse` ist entescapt. Gibt
 * `replace` null zurück, bleibt der Treffer unverändert; ein String ersetzt den ganzen Treffer.
 */
export function mapCssUrls(css: string, replace: (url: string) => string | null): string {
	return css.replace(URL_FUNCTION, (match, dq?: string, sq?: string, bare?: string) => {
		const result = replace(unescapeCss(dq ?? sq ?? bare ?? '').trim());
		return result === null ? match : result;
	});
}

/** Alle Adressen aus url(...), entescapt, in Reihenfolge des Auftretens (mit Wiederholungen). */
export function cssUrls(css: string): string[] {
	const found: string[] = [];
	mapCssUrls(css, (url) => (found.push(url), null));
	return found;
}

/**
 * CSS-Funktionen, die ebenfalls Adressen laden können, ohne url(...) zu heißen. Sie werden samt Inhalt
 * durch `none` ersetzt (der Browser verwirft dann die Deklaration).
 */
const FETCHING_FUNCTIONS = /(^|[^a-z0-9_-])((?:-[a-z]+-)?(?:image-set|cross-fade|image|src))\(/gi;

/** Index hinter der schließenden Klammer zu der "(" an `open`; Textende, wenn sie fehlt. */
function endOfParens(css: string, open: number): number {
	let depth = 0;
	for (let i = open; i < css.length; i++) {
		const c = css[i];
		if (c === '\\') {
			i++;
		} else if (c === '"' || c === "'") {
			for (i++; i < css.length && css[i] !== c; i++) if (css[i] === '\\') i++;
		} else if (c === '(') {
			depth++;
		} else if (c === ')' && --depth === 0) {
			return i + 1;
		}
	}
	return css.length;
}

export function blockFetchingFunctions(css: string): string {
	const re = new RegExp(FETCHING_FUNCTIONS.source, 'gi');
	let out = '';
	let from = 0;
	for (let m = re.exec(css); m; m = re.exec(css)) {
		const end = endOfParens(css, m.index + m[0].length - 1);
		out += css.slice(from, m.index + (m[1] ?? '').length) + 'none';
		from = end;
		re.lastIndex = end;
	}
	return out + css.slice(from);
}

/** Schreibt `@import` weg (Stylesheets aus fremden Adressen). */
export function stripImports(css: string): string {
	return css.replace(/@import\b[^;{}]*;?/gi, '');
}

/** Konstrukte, die auch nach dem Umschreiben nicht bleiben dürfen (Prüfung am entescapten Abzug). */
const UNSAFE = /@import|expression\s*\(|-moz-binding|behavior\s*:/i;
const FETCHING = /(^|[^a-z0-9_-])(?:-[a-z]+-)?(?:image-set|cross-fade|image|src)\(/i;

/**
 * Bereinigt CSS-Text: Kommentare und @import weg, Adressen außer `allow` ersetzt durch `none`,
 * Ladefunktionen gesperrt. Bleibt am entescapten Abzug noch etwas Verdächtiges übrig
 * (Verschleierung), wird der ganze Text verworfen.
 */
export function scrubCssUrls(css: string, allow: (url: string) => boolean): string {
	const withoutComments = css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ');
	const scrubbed = mapCssUrls(blockFetchingFunctions(stripImports(withoutComments)), (url) =>
		allow(url) ? null : 'none'
	);
	const probe = unescapeCss(scrubbed);
	if (cssUrls(probe).some((url) => !allow(url)) || UNSAFE.test(probe) || FETCHING.test(probe)) {
		return '';
	}
	return scrubbed;
}
