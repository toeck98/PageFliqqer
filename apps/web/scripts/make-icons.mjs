// Erzeugt die Platzhalter-Symbole der App (reines Node, keine Abhängigkeiten).
//   node scripts/make-icons.mjs
// Die Ergebnisse liegen eingecheckt in static/icons/. Echte Gestaltung folgt in T-102.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'static', 'icons');
mkdirSync(out, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc32 = (buf) => {
	let c = 0xffffffff;
	for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([len, body, crc]);
};

/** Dunkler Grund, helle "Seite" mit umgeknickter Ecke; randlos, damit maskable-tauglich. */
function render(size) {
	const bg = [0x1f, 0x29, 0x37];
	const page = [0xf9, 0xfa, 0xfb];
	const fold = [0x9c, 0xa3, 0xaf];
	const x0 = size * 0.3;
	const x1 = size * 0.7;
	const y0 = size * 0.22;
	const y1 = size * 0.78;
	const f = size * 0.14; // Größe der umgeknickten Ecke
	const rows = [];
	for (let y = 0; y < size; y++) {
		const row = Buffer.alloc(1 + size * 3); // Filter-Byte 0
		for (let x = 0; x < size; x++) {
			let c = bg;
			if (x >= x0 && x < x1 && y >= y0 && y < y1) {
				const dx = x - (x1 - f);
				const dy = y - y0;
				if (dx > 0 && dy < f)
					c = dx + dy >= f ? (dx > dy ? bg : fold) : page; // abgeschnittene Ecke
				else c = page;
				if (dx > 0 && dy < f && dx + dy > f) c = bg;
				if (dx > 0 && dy < f && dx + dy <= f && dx + dy > f - 2) c = fold;
			}
			row[1 + x * 3] = c[0];
			row[2 + x * 3] = c[1];
			row[3 + x * 3] = c[2];
		}
		rows.push(row);
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(size, 0);
	ihdr.writeUInt32BE(size, 4);
	ihdr[8] = 8; // Bit-Tiefe
	ihdr[9] = 2; // Truecolor RGB
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })),
		chunk('IEND', Buffer.alloc(0))
	]);
}

for (const [name, size] of [
	['icon-192.png', 192],
	['icon-512.png', 512],
	['apple-touch-icon.png', 180]
]) {
	writeFileSync(resolve(out, name), render(size));
	console.log(`${name} (${size}x${size})`);
}
