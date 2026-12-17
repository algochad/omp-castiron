/**
 * The CastIron wordmark in half-blocks.
 *
 * The letters are described as pixel grids and rendered into half-block rows,
 * so every glyph lands on the same columns and the wordmark stays aligned
 * whatever it spells.
 */

/** One glyph: `rows` of `#`/`#`-on pixels, each row the same width. */
type Glyph = readonly string[];

/** A filled pixel. */
const ON = "#";

/**
 * The uppercase letters the wordmark uses, as 5×5 pixel grids.
 *
 * `#` is a filled pixel, `.` an empty one.
 */
const GLYPHS: Readonly<Record<string, Glyph>> = {
	A: [".###.", "#...#", "#####", "#...#", "#...#"],
	C: [".###.", "#...#", "#....", "#...#", ".###."],
	I: ["#####", "..#..", "..#..", "..#..", "#####"],
	N: ["#...#", "##..#", "#.#.#", "#..##", "#...#"],
	O: [".###.", "#...#", "#...#", "#...#", ".###."],
	R: ["####.", "#...#", "####.", "#..#.", "#...#"],
	S: [".####", "#....", ".###.", "....#", "####."],
	T: ["#####", "..#..", "..#..", "..#..", "..#.."],
};

/** Columns between two letters. */
const LETTER_GAP = " ";

/**
 * Render a pixel grid into half-block rows.
 *
 * Each output row holds two pixel rows: the upper half-block paints the first
 * and the lower half-block the second. A row left over at the bottom paints
 * only its upper half.
 */
function renderGlyph(glyph: Glyph): string[] {
	const rows: string[] = [];
	for (let y = 0; y < glyph.length; y += 2) {
		const upper = glyph[y]!;
		const lower = glyph[y + 1];
		let row = "";
		for (let x = 0; x < upper.length; x++) {
			const up = upper[x] === ON;
			const down = lower !== undefined && lower[x] === ON;
			row += up && down ? "█" : up ? "▀" : down ? "▄" : " ";
		}
		rows.push(row);
	}
	return rows;
}

/**
 * The wordmark for `word`, as half-block rows.
 *
 * An unknown letter renders as a blank column, so a typo leaves a gap
 * instead of breaking the alignment.
 */
export function renderWordmark(word: string): string[] {
	const glyphs = [...word.toUpperCase()].map(
		letter => GLYPHS[letter] ?? ["     ", "     ", "     ", "     ", "     "],
	);
	const rendered = glyphs.map(renderGlyph);
	const height = rendered.reduce((max, glyph) => Math.max(max, glyph.length), 0);
	const rows: string[] = [];
	for (let row = 0; row < height; row++) {
		rows.push(rendered.map(glyph => glyph[row] ?? "     ".slice(0, 5)).join(LETTER_GAP));
	}
	return rows;
}

/** The `castiron` wordmark, as half-block rows. */
export const CASTIRON_WORDMARK: readonly string[] = renderWordmark("castiron");

/** Columns of {@link CASTIRON_WORDMARK}. */
export const CASTIRON_WORDMARK_WIDTH = CASTIRON_WORDMARK[0]?.length ?? 0;
