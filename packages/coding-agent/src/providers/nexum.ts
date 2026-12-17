/**
 * The Nexum (Dialagram) router provider.
 *
 * The router speaks the OpenAI-compatible wire at https://dialagram.me/router/v1
 * and fronts several vendors (DeepSeek, Qwen, Meta Muse, MiniMax, ...). It is
 * registered as a first-class provider, so `/login nexum`, `omp models nexum`
 * and the model-role bindings all work like any built-in provider.
 *
 * - `/login nexum` prompts for an API key (`dgr_…`) and validates it against
 *   the router's `/v1/models` before it is stored. Run it once per key: every
 *   stored credential takes part in omp's multi-account selection/rotation, so
 *   a usage-limit hit rotates to a sibling key on its own.
 * - `NEXUM_API_KEY` is the fallback when no credential is stored.
 * - The roster is discovered live from `GET /v1/models`; the static catalog
 *   below keeps the provider usable while the router is unreachable.
 */

import type { ExtensionFactory } from "../extensibility/extensions/types";
import type { ProviderConfigInput } from "../config/model-registry";
import { Effort } from "@oh-my-pi/pi-catalog/effort";
import type { ModelSpec } from "@oh-my-pi/pi-ai";

/** The provider id every model of the router is filed under. */
export const NEXUM_PROVIDER_ID = "nexum";

/** The router's OpenAI-compatible endpoint. */
export const NEXUM_BASE_URL = "https://dialagram.me/router/v1";

/** The output-token ceiling the router's models are asked for. */
const DEFAULT_MAX_TOKENS = 16000;

/** The context window assumed for a router model that reports none. */
const DEFAULT_CONTEXT_WINDOW = 200_000;

/**
 * The effort levels the router understands.
 *
 * The router speaks the OpenAI `reasoning_effort` wire, so the levels map
 * one-to-one onto it. "minimal" folds into "low": the router rejects
 * "minimal" on the Qwen-family models it fronts.
 */
const NEXUM_EFFORTS = [
	Effort.Minimal,
	Effort.Low,
	Effort.Medium,
	Effort.High,
	Effort.XHigh,
	Effort.Max,
] as const;

const NEXUM_EFFORT_MAP: Partial<Record<Effort, string>> = {
	[Effort.Minimal]: "low",
	[Effort.Low]: "low",
	[Effort.Medium]: "medium",
	[Effort.High]: "high",
	[Effort.XHigh]: "xhigh",
	[Effort.Max]: "max",
};

/**
 * The router speaks the OpenAI-compatible wire, so omp would auto-detect
 * "supportsReasoningEffort" from the base URL and get it wrong for
 * https://dialagram.me — the effort level would be accepted by omp and then
 * silently dropped before the request went out. Saying it explicitly is what
 * makes the effort level reach the router.
 */
const NEXUM_COMPAT: ModelSpec<"openai-completions">["compat"] = {
	supportsReasoningEffort: true,
	reasoningEffortMap: NEXUM_EFFORT_MAP,
};

/** The thinking surface every router model exposes. */
const NEXUM_THINKING: ModelSpec<"openai-completions">["thinking"] = {
	mode: "effort",
	efforts: [...NEXUM_EFFORTS],
	effortMap: NEXUM_EFFORT_MAP,
};

/** One entry of the router's `/v1/models` payload. */
interface RouterModelEntry {
	id?: unknown;
	display_name?: unknown;
	context_window?: unknown;
	context_length?: unknown;
	max_output_tokens?: unknown;
	limit?: { context?: unknown; output?: unknown };
}

/** Coerce an unknown router field to a positive finite number. */
function positiveNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

/** Coerce an unknown router field to a non-empty trimmed string. */
function nonEmptyString(value: unknown): string | undefined {
	const text = typeof value === "string" ? value.trim() : "";
	return text.length > 0 ? text : undefined;
}

/** Fetch the live model catalog from the router. */
export async function fetchNexumModels(apiKey: string, signal?: AbortSignal): Promise<RouterModelEntry[]> {
	const response = await fetch(`${NEXUM_BASE_URL}/models`, {
		headers: { Authorization: `Bearer ${apiKey}` },
		signal: signal ?? AbortSignal.timeout(15_000),
	});
	if (!response.ok) {
		throw new Error(`Dialagram router rejected the request (HTTP ${response.status})`);
	}
	const payload = (await response.json()) as { data?: unknown };
	if (!Array.isArray(payload.data)) {
		throw new Error("Dialagram router returned an unexpected /v1/models payload");
	}
	return payload.data.filter((entry): entry is RouterModelEntry => entry !== null && typeof entry === "object");
}

/** Map a router catalog entry onto a model the provider registers. */
function routerEntryToModel(entry: RouterModelEntry): NonNullable<ProviderConfigInput["models"]>[number] {
	const id = nonEmptyString(entry.id) ?? "";
	const contextWindow =
		positiveNumber(entry.context_window) ??
		positiveNumber(entry.limit?.context) ??
		positiveNumber(entry.context_length) ??
		DEFAULT_CONTEXT_WINDOW;
	const maxTokens =
		positiveNumber(entry.max_output_tokens) ?? positiveNumber(entry.limit?.output) ?? DEFAULT_MAX_TOKENS;
	return {
		id,
		name: nonEmptyString(entry.display_name) ?? id,
		api: "openai-completions",
		reasoning: true,
		thinking: NEXUM_THINKING,
		input: ["text", "image"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow,
		maxTokens,
		compat: NEXUM_COMPAT,
	};
}

/**
 * The static fallback catalog, used when the router is unreachable so
 * `omp models nexum` still lists the models the router is known to serve.
 */
const NEXUM_FALLBACK_MODELS: NonNullable<ProviderConfigInput["models"]> = [
	["qwen-3.8-max-thinking", "Qwen 3.8 Max (thinking)"],
	["qwen-3.8-max", "Qwen 3.8 Max"],
	["qwen-3.7-max-thinking", "Qwen 3.7 Max (thinking)"],
	["qwen-3.7-plus-thinking", "Qwen 3.7 Plus (thinking)"],
	["qwen-4-max-thinking", "Qwen 4 Max (thinking)"],
	["qwen-3.8-omni-flash", "Qwen 3.8 Omni Flash"],
	["meta-muse-spark-1.3", "Meta Muse Spark 1.3"],
	["meta-muse-spark-1.2", "Meta Muse Spark 1.2"],
	["deepseek-v4.1-flash", "DeepSeek V4.1 Flash"],
	["xiaomi-mimo-2.6", "Xiaomi MiMo 2.6"],
].map(([id, name]) => ({
	id,
	name,
	api: "openai-completions" as const,
	reasoning: true,
	thinking: NEXUM_THINKING,
	input: ["text", "image"] as ("text" | "image")[],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 500_000,
	maxTokens: DEFAULT_MAX_TOKENS,
	compat: NEXUM_COMPAT,
}));

/**
 * The provider registration for the Nexum router.
 *
 * Exported so the SDK and the CLI can register it without an extension
 * module, and so a test can assert its shape.
 */
export const NEXUM_PROVIDER_CONFIG: ProviderConfigInput = {
	baseUrl: NEXUM_BASE_URL,
	api: "openai-completions",
	authHeader: true,
	// The env var is the fallback: a key stored by `/login nexum` wins over it.
	apiKey: "NEXUM_API_KEY",
	oauth: {
		name: "Nexum (Dialagram)",
		async login(callbacks) {
			callbacks.onProgress?.("Paste a Nexum/Dialagram API key (dgr_…)");
			const raw = await callbacks.onPrompt({
				message: "Nexum API key",
				placeholder: "dgr_live_…",
				secret: true,
			});
			const apiKey = raw.trim();
			if (!apiKey) throw new Error("No API key provided");
			callbacks.onProgress?.("Validating key against the Dialagram router…");
			await fetchNexumModels(apiKey);
			callbacks.onProgress?.("Key accepted");
			return apiKey;
		},
	},
	models: NEXUM_FALLBACK_MODELS,
	async fetchDynamicModels(apiKey) {
		if (!apiKey) return [];
		const entries = await fetchNexumModels(apiKey);
		return entries.map(routerEntryToModel).filter(model => model.id.length > 0);
	},
};

/**
 * The extension factory that registers the Nexum router.
 *
 * The provider is registered from an extension so `/login nexum` and the
 * model roster behave exactly like a plugin-provided provider, without the
 * fork having to teach the catalog about the router.
 */
export function createNexumProviderExtension(): ExtensionFactory {
	return api => {
		api.registerProvider(NEXUM_PROVIDER_ID, NEXUM_PROVIDER_CONFIG);
	};
}
