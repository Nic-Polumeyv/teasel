const PIECES = ['{', '}', '(', ')', '[', ']', '<', '>', '/', '"', "'", '`', '${', '=>', ':', '?', ',', ';', '...', '{#each ', ' as ', '{:else}', '{/each}', '<p>', '</p>', '<script>', '</script>', '<!--', '-->', '//', '/*', '*/', '=', '&', '\\', '\n', ' ', 'a', 'async ', 'await ', '!', '{}', '\u2028', 'é', '😀', '\ud800'];

/**
 * Breaks a source in one to three places, the same way each time for a seed.
 * @param {number} seed
 * @returns {(source: string) => string}
 */
export function damage(seed) {
	/** @type {(n: number) => number} */
	const random = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
	return (source) => {
		const parts = source.match(/[\w$]+|\s+|[^\w\s]/g) ?? [''];
		for (let n = 1 + random(3); n-- && parts.length; ) {
			const at = random(parts.length), other = random(parts.length);
			switch (random(6)) {
				case 0: parts.splice(at, 1 + random(3)); break;
				case 1: parts.splice(at, 0, parts[other] ?? ''); break;
				case 2: [parts[at], parts[other]] = [parts[other], parts[at]]; break;
				case 3: parts.length = at; break;
				case 4: parts.splice(at, 0, PIECES[random(PIECES.length)]); break;
				case 5: parts[at] = PIECES[random(PIECES.length)]; break;
			}
		}
		return parts.join('');
	};
}
