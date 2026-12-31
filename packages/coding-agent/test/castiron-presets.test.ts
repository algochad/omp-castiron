import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { getBundledModels } from "@oh-my-pi/pi-catalog/models";
import { TempDir } from "@oh-my-pi/pi-utils";
import { NEXUM_PROVIDER_CONFIG } from "../src/providers/nexum";
import {
	applyCastironFallbackChains,
	autoApplyCastironPreset,
	CASTIRON_FALLBACK_CHAINS,
	CASTIRON_MINIMAX_PRESET,
	CASTIRON_MINIMAX_PRESET_NAME,
	CASTIRON_NEXUM_PRESET,
	CASTIRON_NEXUM_PRESET_NAME,
	CASTIRON_PRESET,
	CASTIRON_PRESET_NAME,
	CASTIRON_PRESETS,
	CASTIRON_ROLES,
	castironPresetFor,
	MINIMAX_PROVIDERS,
	registerCastironPreset,
} from "../src/config/castiron-roles";
import { cfgModelPreset, cfgModelPresets } from "../src/config/model-settings";
import { Settings } from "../src/config/settings";
import { cfgRetryFallbackChains } from "../src/session/settings";

const selectorProvider = (selector: string) => selector.slice(0, selector.indexOf("/"));
const selectorModel = (selector: string) => {
	const rest = selector.slice(selector.indexOf("/") + 1);
	const colon = rest.lastIndexOf(":");
	return colon === -1 ? rest : rest.slice(0, colon);
};
const selectorEffort = (selector: string) => {
	const rest = selector.slice(selector.indexOf("/") + 1);
	const colon = rest.lastIndexOf(":");
	return colon === -1 ? undefined : rest.slice(colon + 1);
};
const selectorsOf = (roles: Record<string, string | null>) =>
	Object.values(roles).filter((selector): selector is string => typeof selector === "string");

const NEXUM_MODELS = new Map((NEXUM_PROVIDER_CONFIG.models ?? []).map(model => [model.id, model]));

describe("castiron built-in presets", () => {
	test("ships mixed, MiniMax-only and Nexum-only presets covering every role", () => {
		expect(Object.keys(CASTIRON_PRESETS).sort()).toEqual(
			[CASTIRON_MINIMAX_PRESET_NAME, CASTIRON_NEXUM_PRESET_NAME, CASTIRON_PRESET_NAME].sort(),
		);
		for (const preset of Object.values(CASTIRON_PRESETS)) {
			expect(Object.keys(preset.modelRoles).sort()).toEqual([...CASTIRON_ROLES].sort());
			expect(Object.keys(CASTIRON_FALLBACK_CHAINS[CASTIRON_PRESET_NAME]).length).toBeGreaterThan(0);
		}
		for (const preset of [CASTIRON_PRESET_NAME, CASTIRON_MINIMAX_PRESET_NAME, CASTIRON_NEXUM_PRESET_NAME] as const) {
			expect(Object.keys(CASTIRON_FALLBACK_CHAINS[preset]).sort()).toEqual([...CASTIRON_ROLES].sort());
		}
	});

	test("each preset and its fallback chains stay within its provider set", () => {
		const minimaxPreset = [
			...selectorsOf(CASTIRON_MINIMAX_PRESET.modelRoles),
			...Object.values(CASTIRON_FALLBACK_CHAINS[CASTIRON_MINIMAX_PRESET_NAME]).flat(),
		];
		for (const selector of minimaxPreset) {
			const provider = selectorProvider(selector);
			expect(MINIMAX_PROVIDERS.includes(provider) || provider === "nexum").toBe(true);
		}
		expect(minimaxPreset.some(selector => MINIMAX_PROVIDERS.includes(selectorProvider(selector)))).toBe(true);
		expect(minimaxPreset.some(selector => selectorProvider(selector) === "nexum")).toBe(true);

		const nexumPreset = [
			...selectorsOf(CASTIRON_NEXUM_PRESET.modelRoles),
			...Object.values(CASTIRON_FALLBACK_CHAINS[CASTIRON_NEXUM_PRESET_NAME]).flat(),
		];
		for (const selector of nexumPreset) expect(selectorProvider(selector)).toBe("nexum");

		const mixed = [
			...selectorsOf(CASTIRON_PRESET.modelRoles),
			...Object.values(CASTIRON_FALLBACK_CHAINS[CASTIRON_PRESET_NAME]).flat(),
		];
		expect(mixed.some(selector => selectorProvider(selector) === "nexum")).toBe(true);
		expect(mixed.some(selector => MINIMAX_PROVIDERS.includes(selectorProvider(selector)))).toBe(true);
	});

	test("every assigned model and effort exists in the provider catalog", () => {
		const minimaxModels = new Map(
			[...getBundledModels("minimax-code"), ...getBundledModels("minimax")].map(model => [
				`${model.provider}/${model.id}`,
				model,
			]),
		);
		const minimaxSelectors = [
			...selectorsOf(CASTIRON_MINIMAX_PRESET.modelRoles),
			...Object.values(CASTIRON_FALLBACK_CHAINS[CASTIRON_MINIMAX_PRESET_NAME]).flat(),
			...selectorsOf(CASTIRON_PRESET.modelRoles),
			...Object.values(CASTIRON_FALLBACK_CHAINS[CASTIRON_PRESET_NAME]).flat(),
		].filter(selector => MINIMAX_PROVIDERS.includes(selectorProvider(selector)));
		for (const selector of minimaxSelectors) {
			const model = minimaxModels.get(`${selectorProvider(selector)}/${selectorModel(selector)}`);
			expect(model, selector).toBeDefined();
			const effort = selectorEffort(selector);
			if (effort !== undefined) expect((model!.thinking?.efforts ?? []).map(String)).toContain(effort);
		}

		const nexumSelectors = [
			...selectorsOf(CASTIRON_NEXUM_PRESET.modelRoles),
			...Object.values(CASTIRON_FALLBACK_CHAINS[CASTIRON_NEXUM_PRESET_NAME]).flat(),
			...selectorsOf(CASTIRON_PRESET.modelRoles).filter(selector => selectorProvider(selector) === "nexum"),
			...Object.values(CASTIRON_FALLBACK_CHAINS[CASTIRON_PRESET_NAME])
				.flat()
				.filter(selector => selectorProvider(selector) === "nexum"),
			...selectorsOf(CASTIRON_MINIMAX_PRESET.modelRoles).filter(selector => selectorProvider(selector) === "nexum"),
			...Object.values(CASTIRON_FALLBACK_CHAINS[CASTIRON_MINIMAX_PRESET_NAME])
				.flat()
				.filter(selector => selectorProvider(selector) === "nexum"),
		];
		for (const selector of nexumSelectors) {
			const model = NEXUM_MODELS.get(selectorModel(selector));
			expect(model, selector).toBeDefined();
			const effort = selectorEffort(selector);
			if (effort !== undefined) expect((model!.thinking?.efforts ?? []).map(String)).toContain(effort);
		}
	});

	test("cost priority: MiniMax preset assigns lower/middle/top tiers by cost", () => {
		const minimax = getBundledModels("minimax-code").filter(model => model.reasoning && model.cost.input > 0);
		const cheapest = Math.min(...minimax.map(model => model.cost.input + model.cost.output));
		const cheapestIds = new Set(
			minimax.filter(model => model.cost.input + model.cost.output === cheapest).map(model => model.id),
		);
		const topRoles = new Set(["slow", "plan", "advisor", "judge"]);
		const middleRoles = new Set(["default", "task"]);
		for (const [role, selector] of Object.entries(CASTIRON_MINIMAX_PRESET.modelRoles)) {
			const id = selectorModel(selector as string);
			if (topRoles.has(role)) {
				expect(id).toBe("MiniMax-M4");
			} else if (middleRoles.has(role)) {
				expect(selector as string).toBe("nexum/deepseek-v4.1-flash:" + (role === "default" ? "medium" : "max"));
			} else {
				expect(cheapestIds.has(id), `${role} uses ${id}, want one of ${[...cheapestIds].join(", ")}`).toBe(true);
			}
		}
	});

	test("auto-apply picks the preset matching the authenticated providers", () => {
		const both = (provider: string) => provider === "minimax-code" || provider === "nexum";
		expect(castironPresetFor(both)).toBe(CASTIRON_PRESET_NAME);
		expect(castironPresetFor(provider => provider === "minimax-code")).toBe(CASTIRON_MINIMAX_PRESET_NAME);
		expect(castironPresetFor(provider => provider === "minimax-cn")).toBe(CASTIRON_MINIMAX_PRESET_NAME);
		expect(castironPresetFor(provider => provider === "nexum")).toBe(CASTIRON_NEXUM_PRESET_NAME);
		expect(castironPresetFor(() => false)).toBeUndefined();
		expect(castironPresetFor(provider => provider === "anthropic")).toBeUndefined();

		const settings = Settings.isolated();
		expect(autoApplyCastironPreset(settings, provider => provider === "nexum")).toEqual({
			preset: CASTIRON_NEXUM_PRESET_NAME,
		});
		expect(Object.keys(cfgModelPresets.get(settings)).sort()).toEqual(
			[CASTIRON_MINIMAX_PRESET_NAME, CASTIRON_NEXUM_PRESET_NAME, CASTIRON_PRESET_NAME].sort(),
		);
		const chains = cfgRetryFallbackChains.get(settings);
		expect(chains.default?.every(selector => selectorProvider(selector) === "nexum")).toBe(true);

		const userRoles = Settings.isolated();
		userRoles.setModelRole("default", "anthropic/claude-sonnet-5-5");
		expect(autoApplyCastironPreset(userRoles, both)).toBeUndefined();

		const userPreset = Settings.isolated({ modelPreset: "mine" });
		expect(autoApplyCastironPreset(userPreset, both)).toBeUndefined();

		const tombstoned = Settings.isolated({ modelPresets: { [CASTIRON_PRESET_NAME]: null } });
		expect(registerCastironPreset(tombstoned)).toBe(true);
		expect(autoApplyCastironPreset(tombstoned, both)).toBeUndefined();
	});

	test("switching presets replaces built-in chains, keeps user chains and runtime subagent roles", async () => {
		const settings = Settings.isolated();
		applyCastironFallbackChains(settings, CASTIRON_PRESET_NAME);
		expect(cfgRetryFallbackChains.get(settings).default).toContain("minimax-code/MiniMax-M3.1-Flash");

		applyCastironFallbackChains(settings, CASTIRON_NEXUM_PRESET_NAME);
		for (const role of CASTIRON_ROLES) {
			const chain = cfgRetryFallbackChains.get(settings)[role] ?? [];
			expect(
				chain.every(selector => selectorProvider(selector) === "nexum"),
				role,
			).toBe(true);
		}

		cfgRetryFallbackChains.override(settings, { "subagent:x": ["nexum/qwen-3.8-omni-flash"] });
		applyCastironFallbackChains(settings, CASTIRON_MINIMAX_PRESET_NAME);
		const chains = cfgRetryFallbackChains.get(settings);
		expect(chains.default).toEqual([...(CASTIRON_FALLBACK_CHAINS[CASTIRON_MINIMAX_PRESET_NAME].default ?? [])]);
		expect(chains["subagent:x"]).toEqual(["nexum/qwen-3.8-omni-flash"]);

		// A chain configured in config.yml outranks the built-in preset's chain.
		const temp = TempDir.createSync("castiron-presets-");
		try {
			const agentDir = path.join(temp.path(), "agent");
			fs.mkdirSync(agentDir, { recursive: true });
			fs.writeFileSync(
				path.join(agentDir, "config.yml"),
				"retry:\n  fallbackChains:\n    default:\n      - anthropic/user-default\n",
			);
			const configured = await Settings.loadIsolated({ cwd: temp.path(), agentDir });
			applyCastironFallbackChains(configured, CASTIRON_PRESET_NAME);
			expect(cfgRetryFallbackChains.get(configured).default).toEqual(["anthropic/user-default"]);
			expect(cfgRetryFallbackChains.get(configured).smol?.every(selector => selectorProvider(selector) !== "")).toBe(
				true,
			);
		} finally {
			temp.removeSync();
		}
	});

	test("user-defined preset of the same name is not overwritten", () => {
		const custom = { modelRoles: { default: "anthropic/claude-opus-5-5" } };
		const settings = Settings.isolated({ modelPresets: { [CASTIRON_PRESET_NAME]: custom } });
		expect(registerCastironPreset(settings)).toBe(true);
		expect(cfgModelPresets.get(settings)[CASTIRON_PRESET_NAME]).toEqual(custom);
		expect(cfgModelPresets.get(settings)[CASTIRON_MINIMAX_PRESET_NAME]).toEqual(CASTIRON_MINIMAX_PRESET);
		expect(cfgModelPresets.get(settings)[CASTIRON_NEXUM_PRESET_NAME]).toEqual(CASTIRON_NEXUM_PRESET);

		const presetOnly = Settings.isolated({ modelPreset: CASTIRON_PRESET_NAME });
		expect(cfgModelPreset.get(presetOnly)).toBe(CASTIRON_PRESET_NAME);
	});
});
