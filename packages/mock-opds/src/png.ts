// Synthetische Seitenbilder: einfarbiger Grund, Rahmen und die Seitenzahl in großen Ziffern.
// Reines Node (zlib), keine Bildbibliothek. Es entsteht kein urheberrechtlich geschütztes Material.

import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});

function crc32(buf: Uint8Array): number {
	let c = 0xffffffff;
	for (const b of buf) c = (crcTable[(c ^ b) & 0xff] as number) ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([len, body, crc]);
}

// 3x5-Ziffernfont, ein Zeichen je Pixel
const DIGITS: Record<string, string[]> = {
	'0': ['###', '#.#', '#.#', '#.#', '###'],
	'1': ['.#.', '##.', '.#.', '.#.', '###'],
	'2': ['###', '..#', '###', '#..', '###'],
	'3': ['###', '..#', '###', '..#', '###'],
	'4': ['#.#', '#.#', '###', '..#', '..#'],
	'5': ['###', '#..', '###', '..#', '###'],
	'6': ['###', '#..', '###', '#.#', '###'],
	'7': ['###', '..#', '..#', '..#', '..#'],
	'8': ['###', '#.#', '###', '#.#', '###'],
	'9': ['###', '#.#', '###', '..#', '###']
};

export interface PageSpec {
	width: number;
	height: number;
	/** Seitenzahl, wie sie auf dem Bild stehen soll (meist Index + 1). */
	label: number;
	/** Farbton 0..359 für den Hintergrund. */
	hue: number;
}

function hsl(h: number, s: number, l: number): [number, number, number] {
	const a = s * Math.min(l, 1 - l);
	const f = (n: number) => {
		const k = (n + h / 30) % 12;
		return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
	};
	return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

/** Erzeugt ein PNG (8 Bit RGB). */
export function renderPage({ width, height, label, hue }: PageSpec): Buffer {
	const bg = hsl(hue, 0.45, 0.82);
	const fg = hsl(hue, 0.6, 0.25);
	const text = String(label);
	const scale = Math.max(4, Math.floor(Math.min(width / (text.length * 4 + 1), height / 9)));
	const textW = (text.length * 4 - 1) * scale;
	const textH = 5 * scale;
	const x0 = Math.floor((width - textW) / 2);
	const y0 = Math.floor((height - textH) / 2);
	const border = Math.max(3, Math.floor(Math.min(width, height) / 100));

	const rows: Buffer[] = [];
	for (let y = 0; y < height; y++) {
		const row = Buffer.alloc(1 + width * 3); // Filter-Byte 0
		for (let x = 0; x < width; x++) {
			let c = bg;
			if (x < border || y < border || x >= width - border || y >= height - border) c = fg;
			const tx = x - x0;
			const ty = y - y0;
			if (tx >= 0 && ty >= 0 && tx < textW && ty < textH) {
				const col = Math.floor(tx / scale);
				const glyph = DIGITS[text[Math.floor(col / 4)] ?? ''];
				if (glyph && col % 4 < 3 && glyph[Math.floor(ty / scale)]?.[col % 4] === '#') c = fg;
			}
			row[1 + x * 3] = c[0];
			row[2 + x * 3] = c[1];
			row[3 + x * 3] = c[2];
		}
		rows.push(row);
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8;
	ihdr[9] = 2;
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 6 })),
		chunk('IEND', Buffer.alloc(0))
	]);
}

/** Liest Breite und Höhe aus dem IHDR-Block (für Tests und Prüfungen). */
export function pngSize(png: Uint8Array): { width: number; height: number } | null {
	const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
	if (png.length < 24 || dv.getUint32(0) !== 0x89504e47) return null;
	return { width: dv.getUint32(16), height: dv.getUint32(20) };
}
