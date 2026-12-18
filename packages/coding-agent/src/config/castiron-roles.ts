/**
 * CastIron built-in model role configuration.
 *
 * Ships with the fork as the default role assignment for a user who has both a
 * MiniMax subscription and a Nexum (Dialagram) router subscription. At startup
 * the preset and its cross-provider fallback chains are installed into the
 * runtime settings layer (never persisted to config.yml), so:
 *
 * - `/modelpreset switch castiron` works out of the box, and
 * - new sessions start on it automatically when both subscriptions are
 *   authenticated and the user has configured no roles or preset of their own.
 *
 * Design principle: one strong model per tier, load split across the two
 * subscriptions, every role with a cross-provider fallback chain so neither
 * subscription is a single point of failure.
 *
 * MiniMax models are pinned to `minimax-code` (the Token Plan — the subscription
 * this preset targets). A bare `MiniMax-M4` role selector resolves against the
 * whole catalog and lands on a keyless `anthropic`-wire alias row, so the role
 * resolver cannot authenticate it; the provider-pinned id resolves to the
 * credential-holding row. The fallback chains add the `minimax` (PAYG) variant
 * so a user logged into the API key rather than the Token Plan is still served.
 * Nexum models are pinned because the router serves several of them under ids
 * that also exist in other catalogs.
 */
import { cfgModelPreset, cfgModelPresets, type ModelPreset, type SessionModelPreset } from "./model-settings";
import { cfgRetryFallbackChains } from "../session/settings";
import type { Settings } from "./settings";

/** The built-in preset's name in the runtime `modelPresets` layer. */
export const CASTIRON_PRESET_NAME = "castiron";

/**
 * The built-in `castiron` preset: role assignments with thinking effort baked
 * into the selector string (`model:effort`).
 *
 * | Role | Model | Effort | Rationale |
 * |---|---|---|---|
 * | default | nexum/deepseek-v4.1-flash | medium | General-task king; foreground loop |
 * | slow | minimax-code/MiniMax-M4 | max | Strongest model; hard reasoning + advisor |
 * | smol | minimax-code/MiniMax-M3.1-Flash | low | Fastest-but-strong; tiny/memory/widget inherit |
 * | plan | minimax-code/MiniMax-M4 | high | Planning wants depth |
 * | task | nexum/qwen-3.8-max | max | Subagent fan-out on the router |
 * | advisor | minimax-code/MiniMax-M4 | max | Reviews the other model's output |
 * | judge | minimax-code/MiniMax-M4 | high | Evals need the strongest available |
 * | vision | minimax-code/MiniMax-M3.1-Flash | low | Image understanding; fast and capable |
 * | commit | minimax-code/MiniMax-M3.1-Flash | low | Commit message generation |
 * | tiny | minimax-code/MiniMax-M3.1-Flash | low | Tiny tasks and completions |
 * | memory | minimax-code/MiniMax-M3.1-Flash | low | Memory operations |
 * | widget | minimax-code/MiniMax-M3.1-Flash | low | Widget rendering |
 */
export const CASTIRON_PRESET: ModelPreset = {
	modelRoles: {
		default: "nexum/deepseek-v4.1-flash:medium",
		slow: "minimax-code/MiniMax-M4:max",
		smol: "minimax-code/MiniMax-M3.1-Flash:low",
		plan: "minimax-code/MiniMax-M4:high",
		task: "nexum/qwen-3.8-max:max",
		advisor: "minimax-code/MiniMax-M4:max",
		judge: "minimax-code/MiniMax-M4:high",
		vision: "minimax-code/MiniMax-M3.1-Flash:low",
		commit: "minimax-code/MiniMax-M3.1-Flash:low",
		tiny: "minimax-code/MiniMax-M3.1-Flash:low",
		memory: "minimax-code/MiniMax-M3.1-Flash:low",
		widget: "minimax-code/MiniMax-M3.1-Flash:low",
	},
};

/**
 * Built-in fallback chains for castiron roles. Each chain crosses providers so
 * one subscription outage never silences a tier. Keyed by role name; values are
 * ordered model selectors tried after the primary fails (the primary itself is
 * in {@link CASTIRON_PRESET}).
 */
export const CASTIRON_FALLBACK_CHAINS: Record<string, string[]> = {
	default: ["minimax-code/MiniMax-M4", "nexum/qwen-3.8-max", "minimax/MiniMax-M4"],
	slow: ["nexum/qwen-3.8-max", "minimax-code/MiniMax-M3", "minimax/MiniMax-M4"],
	smol: ["nexum/qwen-3.8-omni-flash", "nexum/meta-muse-spark-1.3", "minimax/MiniMax-M3.1-Flash"],
	plan: ["nexum/qwen-3.8-max", "minimax-code/MiniMax-M3", "minimax/MiniMax-M4"],
	task: ["minimax-code/MiniMax-M4", "nexum/qwen-3.8-omni-flash", "minimax/MiniMax-M4"],
	advisor: ["nexum/qwen-3.8-max", "minimax/MiniMax-M4"],
	judge: ["minimax-code/MiniMax-M3.1-Flash", "nexum/deepseek-v4.1-flash", "minimax/MiniMax-M3.1-Flash"],
	vision: ["nexum/qwen-3.8-omni-flash", "nexum/meta-muse-spark-1.3", "minimax/MiniMax-M3.1-Flash"],
	commit: ["nexum/qwen-3.8-omni-flash", "nexum/deepseek-v4.1-flash", "minimax/MiniMax-M3.1-Flash"],
	tiny: ["nexum/qwen-3.8-omni-flash", "nexum/deepseek-v4.1-flash", "minimax/MiniMax-M3.1-Flash"],
	memory: ["nexum/qwen-3.8-omni-flash", "nexum/deepseek-v4.1-flash", "minimax/MiniMax-M3.1-Flash"],
	widget: ["nexum/qwen-3.8-omni-flash", "nexum/deepseek-v4.1-flash", "minimax/MiniMax-M3.1-Flash"],
};

/**
 * MiniMax provider ids that satisfy the subscription requirement: the Token Plan
 * (`minimax-code`, `minimax-code-cn`) or the PAYG key (`minimax`, `minimax-cn`).
 */
const MINIMAX_PROVIDERS: readonly string[] = ["minimax-code", "minimax-code-cn", "minimax", "minimax-cn"];

/**
 * Whether the castiron preset should be auto-applied: a MiniMax subscription
 * and the Nexum router both have stored credentials AND the user has not
 * configured their own modelRoles or modelPreset in a persisted layer.
 */
export function shouldAutoApplyCastiron(
	authenticated: (provider: string) => boolean,
	userHasRoles: boolean,
	userHasPreset: boolean,
): boolean {
	if (userHasRoles || userHasPreset) return false;
	const hasMinimax = MINIMAX_PROVIDERS.some(p => authenticated(p));
	return hasMinimax && authenticated("nexum");
}

/**
 * Install the built-in `castiron` preset into the runtime `modelPresets` layer so
 * every accessor (listing, `/modelpreset switch`, the settings merge that decides
 * roles) sees it as an owned preset — without writing to the user's config. A
 * `castiron` the user defined themselves (any layer, including a `null`
 * tombstone) is left untouched. False when the name was already taken.
 */
export function registerCastironPreset(settings: Settings): boolean {
	const existing = cfgModelPresets.get(settings);
	// A user-defined `castiron` wins, tombstone included: the merged record holds
	// the key for both a real entry and a `null`, so either skips registration.
	if (Object.hasOwn(existing, CASTIRON_PRESET_NAME)) return false;
	// Only the built-in key enters the runtime layer. The merged view deep-merges
	// records per key, so presets saved to config later still show through and a
	// `/modelpreset save` is never shadowed by a startup-time copy of the record.
	cfgModelPresets.override(settings, { [CASTIRON_PRESET_NAME]: CASTIRON_PRESET });
	return true;
}

/**
 * Install the castiron cross-provider fallback chains into the runtime
 * `retry.fallbackChains` layer. Roles come from the preset; only the chains are
 * written, so switching away later leaves no stale role assignments behind. An
 * existing chain for a role is never overwritten.
 */
export function applyCastironFallbackChains(settings: Settings): void {
	const existing = cfgRetryFallbackChains.get(settings);
	const next: Record<string, string[]> = { ...existing };
	for (const [role, chain] of Object.entries(CASTIRON_FALLBACK_CHAINS)) {
		if (!Object.hasOwn(next, role)) next[role] = chain;
	}
	cfgRetryFallbackChains.override(settings, next);
}

/**
 * The preset a fresh session starts on when the castiron conditions hold:
 * both subscriptions authenticated, no user-configured roles or default preset.
 * Registers the preset and installs its chains, then returns the session preset
 * to bind; undefined leaves the session on config roles alone. A `null`
 * tombstone on the name disables the built-in: nothing is bound.
 */
export function autoApplyCastironPreset(
	settings: Settings,
	authenticated: (provider: string) => boolean,
): SessionModelPreset | undefined {
	if (
		!shouldAutoApplyCastiron(
			authenticated,
			Object.keys(settings.getModelRoles()).length > 0,
			cfgModelPreset.get(settings) !== undefined,
		)
	) {
		return undefined;
	}
	registerCastironPreset(settings);
	if (cfgModelPresets.get(settings)[CASTIRON_PRESET_NAME] == null) return undefined;
	applyCastironFallbackChains(settings);
	return { preset: CASTIRON_PRESET_NAME };
}
