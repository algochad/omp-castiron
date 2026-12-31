/**
 * The CastIron brand mark for terminals: a block-grid logo painted with a
 * diagonal gradient, the half-block `castiron` wordmark, and the intro
 * animation (the gradient sweeping round while a highlight crosses it).
 *
 * The gradient is the theme's by default (`themeStops`): the theme's accent,
 * the accent halfway to its text colour, and the text colour. The CastIron
 * orange, ember and white are the fallback for a theme whose accent or text is
 * not a colour the terminal can show.
 */
import type { ColorDepth } from "@oh-my-pi/pi-tui/theme/color";
import { fgSgr, normalizeHex } from "@oh-my-pi/pi-tui/theme/color";
import type { Theme } from "@oh-my-pi/pi-tui/theme/contract";
import { CASTIRON_WORDMARK, CASTIRON_WORDMARK_WIDTH } from "./wordmark";

/** The block-grid logo. */
export const LOGO: readonly string[] = ["████████████", "   ██  ██   ", "   ██  ██   ", "   ▒▒  ██   ", "       ██   "];

/** Columns of {@link LOGO}. */
export const LOGO_WIDTH = 12;

/** The `castiron` wordmark in half-blocks, set beside the logo from its second row. */
export const WORDMARK: readonly string[] = CASTIRON_WORDMARK;

/** Columns of {@link WORDMARK}. */
export const WORDMARK_WIDTH = CASTIRON_WORDMARK_WIDTH;

/** One gradient stop, 0–255 per channel. */
type Rgb = readonly [number, number, number];

/** Three stops along the diagonal: start, middle, end. */
export type LogoStops = readonly [Rgb, Rgb, Rgb];

/** The brand gradient (truecolor): the CastIron orange, ember and white. */
const BRAND_STOPS: LogoStops = [
	[255, 138, 61],
	[255, 196, 107],
	[247, 248, 250],
];

/** The brand gradient on the 256-color palette. */
const RAMP_256 = [208, 215, 231, 223, 215, 231, 255];

function parseHex(hex: string): Rgb | null {
	const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex);
	if (!match) return null;
	const digits = match[1]!.length === 3 ? match[1]!.replace(/./g, char => char + char) : match[1]!;
	return [parseInt(digits.slice(0, 2), 16), parseInt(digits.slice(2, 4), 16), parseInt(digits.slice(4, 6), 16)];
}

function toHex(rgb: Rgb): string {
	const channel = (value: number) =>
		Math.min(255, Math.max(0, Math.round(value)))
			.toString(16)
			.padStart(2, "0");
	return `#${channel(rgb[0])}${channel(rgb[1])}${channel(rgb[2])}`;
}

/**
 * The gradient for `theme`: its accent, the accent halfway to its text colour,
 * and the text colour. The end stop is the theme's own ink, so the mark reads
 * on a light background as well as on a dark one, and the highlight sweeps
 * toward that ink rather than toward white. Falls back to the brand stops when
 * the theme's accent or text is not a colour.
 */
export function themeStops(theme: Pick<Theme, "hex">): LogoStops {
	let accent: Rgb | null;
	let text: Rgb | null;
	try {
		accent = parseHex(normalizeHex(theme.hex("accent")));
		text = parseHex(normalizeHex(theme.hex("text")));
	} catch {
		return BRAND_STOPS;
	}
	if (!accent || !text) return BRAND_STOPS;
	const middle: Rgb = [(accent[0] + text[0]) / 2, (accent[1] + text[1]) / 2, (accent[2] + text[2]) / 2];
	return [accent, middle, text];
}

/** Half-width of the highlight band along the diagonal. */
const SHINE_HALF_WIDTH = 0.18;

/** A white highlight band: `strength` in [0, 1] at diagonal position `pos`. */
export interface Shine {
	readonly strength: number;
	readonly pos: number;
}

/** The gradient colour at diagonal position `t` in [0, 1], under an optional highlight. */
function gradientRgb(t: number, stops: LogoStops, shine?: Shine): Rgb {
	const intensity =
		shine && shine.strength > 0 ? Math.max(0, 1 - Math.abs(t - shine.pos) / SHINE_HALF_WIDTH) * shine.strength : 0;
	const at = t * (stops.length - 1);
	const i = Math.min(stops.length - 2, Math.floor(at));
	const f = at - i;
	const from = stops[i]!;
	const to = stops[i + 1]!;
	// The highlight runs toward the end stop: white for the brand gradient, the
	// theme's ink for a themed one.
	const target = stops[stops.length - 1]!;
	const channel = (c: number) => {
		const value = from[c]! + (to[c]! - from[c]!) * f;
		return value + (target[c]! - value) * intensity;
	};
	return [channel(0), channel(1), channel(2)];
}

/** Foreground SGR of the gradient at diagonal position `t` in [0, 1], under an optional highlight. */
export function gradientSgr(t: number, depth: ColorDepth, shine?: Shine, stops: LogoStops = BRAND_STOPS): string {
	if (depth === "truecolor") {
		const [r, g, b] = gradientRgb(t, stops, shine);
		return `\x1b[38;2;${Math.round(r)};${Math.round(g)};${Math.round(b)}m`;
	}
	if (stops === BRAND_STOPS) {
		const intensity =
			shine && shine.strength > 0 ? Math.max(0, 1 - Math.abs(t - shine.pos) / SHINE_HALF_WIDTH) * shine.strength : 0;
		const index =
			intensity > 0.5
				? RAMP_256.length - 1
				: Math.min(RAMP_256.length - 1, Math.max(0, Math.floor(t * (RAMP_256.length - 1) + 0.5)));
		return `\x1b[38;5;${RAMP_256[index]}m`;
	}
	// A themed gradient has no hand-tuned ramp: the terminal's own palette
	// picks the nearest entry for each colour.
	return fgSgr(toHex(gradientRgb(t, stops, shine)), depth);
}

/** `art` painted with the gradient running top-left to bottom-right, shifted by `phase` (wrapping at 1). */
export function gradientArt(
	art: readonly string[],
	depth: ColorDepth,
	phase = 0,
	shine?: Shine,
	stops: LogoStops = BRAND_STOPS,
): string[] {
	const width = Math.max(...art.map(row => row.length));
	const xSpan = Math.max(1, width - 1);
	const ySpan = Math.max(1, art.length - 1);
	const shift = ((phase % 1) + 1) % 1;
	return art.map((row, y) => {
		let out = "";
		for (let x = 0; x < row.length; x++) {
			const ch = row[x]!;
			if (ch === " ") {
				out += ch;
				continue;
			}
			const base = (x / xSpan + y / ySpan) / 2;
			out += `${gradientSgr(shift === 0 ? base : (base + shift) % 1, depth, shine, stops)}${ch}\x1b[0m`;
		}
		return out;
	});
}

/** Length of the intro animation. */
export const INTRO_MS = 3000;
/** Full gradient turns the intro sweeps through. */
const INTRO_SWEEPS = 2.5;
/** Times the highlight crosses the logo during the intro. */
const INTRO_SHINE_PASSES = 3;

/** The logo at intro progress `progress` in [0, 1): an eased-out sweep and a fading highlight; at 1, the resting logo. */
export function introLogo(progress: number, depth: ColorDepth, stops: LogoStops = BRAND_STOPS): string[] {
	if (progress >= 1) return gradientArt(LOGO, depth, 0, undefined, stops);
	const eased = 1 - (1 - progress) ** 3;
	const phase = ((((1 - eased) * INTRO_SWEEPS) % 1) + 1) % 1;
	const pos = (((progress * INTRO_SHINE_PASSES) % 1) + 1) % 1;
	return gradientArt(LOGO, depth, phase, { strength: (1 - eased) ** 1.5, pos }, stops);
}
