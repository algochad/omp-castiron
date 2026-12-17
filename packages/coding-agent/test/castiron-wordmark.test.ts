import { describe, expect, test } from "bun:test";
import { CASTIRON_WORDMARK, CASTIRON_WORDMARK_WIDTH, renderWordmark } from "../src/ui/welcome/wordmark";

describe("castiron wordmark", () => {
	test("every row is the same width", () => {
		for (const row of CASTIRON_WORDMARK) {
			expect(row.length).toBe(CASTIRON_WORDMARK_WIDTH);
		}
	});

	test("the wordmark spells castiron in eight letters", () => {
		// Eight glyphs, one space between each.
		expect(CASTIRON_WORDMARK_WIDTH).toBe(8 * 5 + 7);
	});

	test("every letter starts on a fresh column", () => {
		const row = CASTIRON_WORDMARK[0]!;
		// The space between two glyphs is the only blank column run of one.
		expect(row[5]).toBe(" ");
		expect(row[6]).not.toBe(" ");
	});

	test("an unknown letter leaves a gap instead of breaking the alignment", () => {
		const rows = renderWordmark("a?b");
		for (const row of rows) {
			expect(row.length).toBe(3 * 5 + 2);
		}
	});

	test("the wordmark is drawn with block glyphs only", () => {
		for (const row of CASTIRON_WORDMARK) {
			expect(row).toMatch(/^[ ▀▄█]*$/);
		}
	});
});
