/**
 * CastIron built-in model role configuration.
 *
 * Ships three built-in presets in the runtime `modelPresets` layer (never
 * persisted to config.yml), so `/modelpreset switch` works out of the box:
 *
 * - `castiron`: mixed MiniMax + Nexum, auto-applied when both subscriptions
 *   are authenticated;
 * - `castiron-minimax`: MiniMax only — M3.1-Flash lower tier, the plan's
 *   DeepSeek-Flash middle tier, M4 top tier; auto-applied when only MiniMax is
 *   authenticated;
 * - `castiron-nexum`: Nexum only, auto-applied when only Nexum is
 *   authenticated.
 *
 * A fresh session starts on the preset matching the providers it has stored
 * credentials for when the user configured no roles or default preset of their
 * own. A user-defined preset of the same name (or a `null` tombstone) wins
 * over the built-in one.
 *
 * Cost priority: price decides every role assignment. The cheapest model that
 * meets a role's effort bar takes the high-volume roles (`default`, `smol`,
 * `tiny`, `memory`, `widget`, `commit`, `vision`, `task`), and the expensive
 * strongest model is reserved for `slow`, `plan`, `advisor` and `judge`, where
 * an error costs more than the tokens. `task` is fan-out, so it stays on the
 * cheap model even at `max` effort. Fallback chains are ordered cheapest-first
 * and never leave the preset's provider set, so an outage of one subscription
 * cannot fall into a provider that preset does not cover.
 *
 * Pricing at the time of writing (USD per million tokens, input/output):
 * MiniMax-M3.1-Flash $0.15/$0.60, DeepSeek-Flash on the MiniMax plan
 * $0.15/$0.60, MiniMax-M3 $0.30/$1.20, MiniMax-M4 $0.80/$3.10. Nexum's models carry cost 0 in the catalog because the router
 * is a flat subscription, so within a Nexum preset capability and speed decide
 * the tier: flash/omni models for the light roles, `qwen-3.8-max` for the
 * heavy ones.
 *
 * MiniMax models are pinned to `minimax-code` (the Token Plan) because a bare
 * `MiniMax-M4` selector resolves against the whole catalog and can land on a
 * keyless `anthropic`-wire alias row; the fallback chains add the `minimax`
 * (PAYG) variant so a user logged into the API key is still served. Nexum
 * models are pinned because the router serves several ids that also exist in
 * other catalogs.
 */
import { cfgModelPreset, cfgModelPresets, type ModelPreset, type SessionModelPreset } from "./model-settings";
import { cfgRetryFallbackChains } from "../session/settings";
import type { Settings } from "./settings";

/** The mixed MiniMax + Nexum preset's name in the runtime `modelPresets` layer. */
export const CASTIRON_PRESET_NAME = "castiron";
/** The MiniMax-only preset's name. */
export const CASTIRON_MINIMAX_PRESET_NAME = "castiron-minimax";
/** The Nexum-only preset's name. */
export const CASTIRON_NEXUM_PRESET_NAME = "castiron-nexum";

/** Every built-in preset name. */
export const CASTIRON_PRESET_NAMES = [
	CASTIRON_PRESET_NAME,
	CASTIRON_MINIMAX_PRESET_NAME,
	CASTIRON_NEXUM_PRESET_NAME,
] as const;

/** A built-in preset name. */
export type CastironPresetName = (typeof CASTIRON_PRESET_NAMES)[number];

/** Whether `name` is one of the built-in presets. */
export function isCastironPresetName(name: string): name is CastironPresetName {
	return (CASTIRON_PRESET_NAMES as readonly string[]).includes(name);
}

/**
 * The built-in `castiron` preset: the mixed MiniMax + Nexum assignment. The
 * router's flat-cost models and MiniMax's cheapest reasoning model cover the
 * high-volume roles; `MiniMax-M4` is reserved for `slow`, `plan`, `advisor` and
 * `judge`.
 *
 * | Role | Model | Effort | Rationale |
 * |---|---|---|---|
 * | default | nexum/deepseek-v4.1-flash | medium | Flat-cost router; foreground loop |
 * | slow | minimax-code/MiniMax-M4 | max | Strongest model; hard reasoning |
 * | smol | minimax-code/MiniMax-M3.1-Flash | low | Cheapest MiniMax tier ($0.15/$0.60) |
 * | plan | minimax-code/MiniMax-M4 | high | Planning wants depth |
 * | task | nexum/qwen-3.8-max | max | Flat-cost router; subagent fan-out stays cheap |
 * | advisor | minimax-code/MiniMax-M4 | max | Reviews the other model's output |
 * | judge | minimax-code/MiniMax-M4 | high | Evals need the strongest available |
 * | vision | minimax-code/MiniMax-M3.1-Flash | low | Image understanding at the cheapest tier |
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
 * The built-in `castiron-minimax` preset: MiniMax providers only, three cost
 * tiers. `MiniMax-M3.1-Flash` ($0.15/$0.60, lower tier) covers the cheap
 * high-volume roles, `DeepSeek-Flash` (the DeepSeek V4.1 Flash the MiniMax
 * plan serves, $0.15/$0.60, middle tier) takes the foreground loop and task
 * fan-out, and `MiniMax-M4` ($0.80/$3.10, top tier) is reserved for `slow`,
 * `plan`, `advisor` and `judge`.
 */
export const CASTIRON_MINIMAX_PRESET: ModelPreset = {
	modelRoles: {
		default: "minimax-code/DeepSeek-Flash:high",
		slow: "minimax-code/MiniMax-M4:max",
		smol: "minimax-code/MiniMax-M3.1-Flash:low",
		plan: "minimax-code/MiniMax-M4:high",
		task: "minimax-code/DeepSeek-Flash:max",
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
 * The built-in `castiron-nexum` preset: Nexum router only. Every model is on
 * the same flat subscription, so the fast/omni models take the light roles and
 * `qwen-3.8-max` takes the heavy ones.
 */
export const CASTIRON_NEXUM_PRESET: ModelPreset = {
	modelRoles: {
		default: "nexum/deepseek-v4.1-flash:medium",
		slow: "nexum/qwen-3.8-max:max",
		smol: "nexum/qwen-3.8-omni-flash:low",
		plan: "nexum/qwen-3.8-max:high",
		task: "nexum/qwen-3.8-max:max",
		advisor: "nexum/qwen-3.8-max:max",
		judge: "nexum/qwen-3.8-max:high",
		vision: "nexum/qwen-3.8-omni-flash:low",
		commit: "nexum/qwen-3.8-omni-flash:low",
		tiny: "nexum/qwen-3.8-omni-flash:low",
		memory: "nexum/qwen-3.8-omni-flash:low",
		widget: "nexum/qwen-3.8-omni-flash:low",
	},
};

/** Every built-in preset by name. */
export const CASTIRON_PRESETS: Readonly<Record<CastironPresetName, ModelPreset>> = {
	[CASTIRON_PRESET_NAME]: CASTIRON_PRESET,
	[CASTIRON_MINIMAX_PRESET_NAME]: CASTIRON_MINIMAX_PRESET,
	[CASTIRON_NEXUM_PRESET_NAME]: CASTIRON_NEXUM_PRESET,
};

/** Every role the built-in presets assign. */
export const CASTIRON_ROLES = [
	"default",
	"slow",
	"smol",
	"plan",
	"task",
	"advisor",
	"judge",
	"vision",
	"commit",
	"tiny",
	"memory",
	"widget",
] as const;

/**
 * Built-in fallback chains per preset, keyed by role; values are ordered model
 * selectors tried after the primary fails (the primary itself is in the
 * preset). Every chain stays inside the preset's provider set and is ordered
 * cheapest-first, so a fallback never silently switches to a more expensive
 * tier while a cheaper one would serve.
 */
export const CASTIRON_FALLBACK_CHAINS: Readonly<
	Record<CastironPresetName, Readonly<Record<string, readonly string[]>>>
> = {
	[CASTIRON_PRESET_NAME]: {
		default: ["minimax-code/MiniMax-M3.1-Flash", "minimax/MiniMax-M3.1-Flash", "nexum/qwen-3.8-omni-flash"],
		slow: ["nexum/qwen-3.8-max", "minimax/MiniMax-M4", "minimax-code/MiniMax-M3"],
		smol: ["nexum/qwen-3.8-omni-flash", "minimax/MiniMax-M3.1-Flash", "nexum/meta-muse-spark-1.3"],
		plan: ["nexum/qwen-3.8-max", "minimax/MiniMax-M4", "minimax-code/MiniMax-M3"],
		task: ["nexum/qwen-3.8-max-thinking", "minimax-code/MiniMax-M3.1-Flash", "minimax/MiniMax-M3.1-Flash"],
		advisor: ["nexum/qwen-3.8-max", "minimax/MiniMax-M4"],
		judge: ["nexum/qwen-3.8-max", "minimax-code/MiniMax-M3.1-Flash", "minimax/MiniMax-M3.1-Flash"],
		vision: ["nexum/qwen-3.8-omni-flash", "nexum/meta-muse-spark-1.3", "minimax/MiniMax-M3.1-Flash"],
		commit: ["nexum/qwen-3.8-omni-flash", "minimax/MiniMax-M3.1-Flash", "nexum/deepseek-v4.1-flash"],
		tiny: ["nexum/qwen-3.8-omni-flash", "minimax/MiniMax-M3.1-Flash", "nexum/deepseek-v4.1-flash"],
		memory: ["nexum/qwen-3.8-omni-flash", "minimax/MiniMax-M3.1-Flash", "nexum/deepseek-v4.1-flash"],
		widget: ["nexum/qwen-3.8-omni-flash", "minimax/MiniMax-M3.1-Flash", "nexum/deepseek-v4.1-flash"],
	},
	[CASTIRON_MINIMAX_PRESET_NAME]: {
		default: ["minimax/MiniMax-M3.1-Flash", "minimax-code/MiniMax-M3", "minimax/MiniMax-M3"],
		slow: ["minimax/MiniMax-M4", "minimax-code/MiniMax-M3", "minimax/MiniMax-M3"],
		smol: ["minimax/MiniMax-M3.1-Flash", "minimax-code/MiniMax-M3", "minimax/MiniMax-M3"],
		plan: ["minimax/MiniMax-M4", "minimax-code/MiniMax-M3", "minimax/MiniMax-M3"],
		task: ["minimax-code/MiniMax-M3.1-Flash", "minimax/MiniMax-M3.1-Flash", "minimax/MiniMax-M4"],
		advisor: ["minimax/MiniMax-M4", "minimax-code/MiniMax-M3", "minimax/MiniMax-M3"],
		judge: ["minimax/MiniMax-M4", "minimax-code/MiniMax-M3.1-Flash", "minimax/MiniMax-M3.1-Flash"],
		vision: ["minimax/MiniMax-M3.1-Flash", "minimax-code/MiniMax-M3", "minimax/MiniMax-M3"],
		commit: ["minimax/MiniMax-M3.1-Flash", "minimax-code/MiniMax-M3", "minimax/MiniMax-M3"],
		tiny: ["minimax/MiniMax-M3.1-Flash", "minimax-code/MiniMax-M3", "minimax/MiniMax-M3"],
		memory: ["minimax/MiniMax-M3.1-Flash", "minimax-code/MiniMax-M3", "minimax/MiniMax-M3"],
		widget: ["minimax/MiniMax-M3.1-Flash", "minimax-code/MiniMax-M3", "minimax/MiniMax-M3"],
	},
	[CASTIRON_NEXUM_PRESET_NAME]: {
		default: ["nexum/qwen-3.8-omni-flash", "nexum/qwen-3.8-max", "nexum/meta-muse-spark-1.3"],
		slow: ["nexum/qwen-3.8-max-thinking", "nexum/qwen-4-max-thinking", "nexum/qwen-3.7-max-thinking"],
		smol: ["nexum/deepseek-v4.1-flash", "nexum/meta-muse-spark-1.3", "nexum/xiaomi-mimo-2.6"],
		plan: ["nexum/qwen-3.8-max-thinking", "nexum/qwen-4-max-thinking", "nexum/qwen-3.7-max-thinking"],
		task: ["nexum/qwen-3.8-max-thinking", "nexum/qwen-3.8-omni-flash", "nexum/deepseek-v4.1-flash"],
		advisor: ["nexum/qwen-3.8-max-thinking", "nexum/qwen-4-max-thinking", "nexum/qwen-3.7-max-thinking"],
		judge: ["nexum/deepseek-v4.1-flash", "nexum/qwen-3.8-omni-flash", "nexum/meta-muse-spark-1.3"],
		vision: ["nexum/meta-muse-spark-1.3", "nexum/qwen-3.8-omni-flash", "nexum/deepseek-v4.1-flash"],
		commit: ["nexum/deepseek-v4.1-flash", "nexum/qwen-3.8-omni-flash", "nexum/meta-muse-spark-1.3"],
		tiny: ["nexum/deepseek-v4.1-flash", "nexum/qwen-3.8-omni-flash", "nexum/meta-muse-spark-1.3"],
		memory: ["nexum/deepseek-v4.1-flash", "nexum/qwen-3.8-omni-flash", "nexum/meta-muse-spark-1.3"],
		widget: ["nexum/deepseek-v4.1-flash", "nexum/qwen-3.8-omni-flash", "nexum/meta-muse-spark-1.3"],
	},
};

/**
 * MiniMax provider ids that satisfy the subscription requirement: the Token Plan
 * (`minimax-code`, `minimax-code-cn`) or the PAYG key (`minimax`, `minimax-cn`).
 */
export const MINIMAX_PROVIDERS: readonly string[] = ["minimax-code", "minimax-code-cn", "minimax", "minimax-cn"];

/**
 * The built-in preset matching the authenticated providers: the mixed preset
 * when both MiniMax and Nexum are available, else the one-provider preset,
 * else none.
 */
export function castironPresetFor(authenticated: (provider: string) => boolean): CastironPresetName | undefined {
	const hasMinimax = MINIMAX_PROVIDERS.some(provider => authenticated(provider));
	const hasNexum = authenticated("nexum");
	if (hasMinimax && hasNexum) return CASTIRON_PRESET_NAME;
	if (hasMinimax) return CASTIRON_MINIMAX_PRESET_NAME;
	if (hasNexum) return CASTIRON_NEXUM_PRESET_NAME;
	return undefined;
}

/**
 * Install the built-in presets into the runtime `modelPresets` layer so every
 * accessor (listing, `/modelpreset switch`, the settings merge that decides
 * roles) sees them as owned presets — without writing to the user's config. A
 * preset name the user defined themselves (any layer, including a `null`
 * tombstone) is left untouched. False when every name was already taken.
 */
export function registerCastironPreset(settings: Settings): boolean {
	const existing = cfgModelPresets.get(settings);
	// A user-defined name wins, tombstone included: the merged record holds the
	// key for both a real entry and a `null`, so either skips registration.
	const fresh: Record<string, ModelPreset> = {};
	for (const name of CASTIRON_PRESET_NAMES) {
		if (!Object.hasOwn(existing, name)) fresh[name] = CASTIRON_PRESETS[name];
	}
	if (Object.keys(fresh).length === 0) return false;
	// Only the built-in keys enter the runtime layer. Keep whatever the runtime
	// layer already held (a user's preset, a tombstone, another built-in's
	// entry): the override replaces its whole record. Presets saved to config
	// later still show through and a `/modelpreset save` is never shadowed by a
	// startup-time copy of the record.
	const runtime = (settings.ownOverrideValue(cfgModelPresets) as Record<string, ModelPreset> | undefined) ?? {};
	cfgModelPresets.override(settings, { ...runtime, ...fresh });
	return true;
}

/**
 * Install the selected built-in preset's fallback chains into the runtime
 * `retry.fallbackChains` layer. Built-in chains replace whatever built-in
 * preset was installed before (so switching `castiron` → `castiron-nexum`
 * never keeps a MiniMax fallback), while a chain the user configured in config
 * for a role is never overwritten and runtime roles outside the built-in set
 * (subagents) are kept.
 */
export function applyCastironFallbackChains(settings: Settings, preset: CastironPresetName): void {
	const configured = (settings.underlyingValue(cfgRetryFallbackChains) as Record<string, string[]> | undefined) ?? {};
	const runtime = (settings.ownOverrideValue(cfgRetryFallbackChains) as Record<string, string[]> | undefined) ?? {};
	const chains = CASTIRON_FALLBACK_CHAINS[preset];
	const next: Record<string, string[]> = { ...configured, ...runtime };
	for (const role of CASTIRON_ROLES) {
		// A chain the user configured under this setting keeps precedence.
		if (Object.hasOwn(configured, role)) {
			next[role] = configured[role]!;
			continue;
		}
		const chain = chains[role];
		if (chain) next[role] = [...chain];
		else delete next[role];
	}
	cfgRetryFallbackChains.override(settings, next);
}

/**
 * The preset a fresh session starts on: the built-in preset for the
 * authenticated providers when the user configured no roles or default preset
 * of their own. Registers the presets and installs the selected preset's
 * chains, then returns the session preset to bind; undefined leaves the session
 * on config roles alone. A `null` tombstone on the chosen name disables the
 * built-in: nothing is bound.
 */
export function autoApplyCastironPreset(
	settings: Settings,
	authenticated: (provider: string) => boolean,
): SessionModelPreset | undefined {
	if (Object.keys(settings.getModelRoles()).length > 0 || cfgModelPreset.get(settings) !== undefined) {
		return undefined;
	}
	const name = castironPresetFor(authenticated);
	if (!name) return undefined;
	registerCastironPreset(settings);
	if (cfgModelPresets.get(settings)[name] == null) return undefined;
	applyCastironFallbackChains(settings, name);
	return { preset: name };
}
