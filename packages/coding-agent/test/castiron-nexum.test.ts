import { describe, expect, test } from "bun:test";
import { Effort } from "@oh-my-pi/pi-catalog/effort";
import { NEXUM_BASE_URL, NEXUM_PROVIDER_CONFIG, NEXUM_PROVIDER_ID, fetchNexumModels } from "../src/providers/nexum";

describe("nexum provider", () => {
	test("is registered under the nexum id", () => {
		expect(NEXUM_PROVIDER_ID).toBe("nexum");
	});

	test("speaks the openai-compatible wire to the router", () => {
		expect(NEXUM_PROVIDER_CONFIG.baseUrl).toBe(NEXUM_BASE_URL);
		expect(NEXUM_PROVIDER_CONFIG.api).toBe("openai-completions");
		expect(NEXUM_PROVIDER_CONFIG.authHeader).toBe(true);
	});

	test("offers an api-key login flow", () => {
		expect(NEXUM_PROVIDER_CONFIG.oauth?.name).toBe("Nexum (Dialagram)");
	});

	test("takes the key from the credential store, not a literal env var name", () => {
		// A literal env var name in the provider config is resolved as the key
		// itself, which shadows the stored credential and sends a bogus bearer.
		expect(NEXUM_PROVIDER_CONFIG.apiKey).toBeUndefined();
	});

	test("ships a static roster so the provider works offline", () => {
		const models = NEXUM_PROVIDER_CONFIG.models ?? [];
		expect(models.length).toBeGreaterThan(0);
		expect(models.every(model => model.reasoning === true)).toBe(true);
		expect(models.every(model => model.contextWindow > 0)).toBe(true);
	});

	test("every model carries the effort levels the router accepts", () => {
		for (const model of NEXUM_PROVIDER_CONFIG.models ?? []) {
			expect(model.thinking?.mode).toBe("effort");
			expect(model.thinking?.efforts).toContain(Effort.High);
			expect(model.thinking?.efforts).toContain(Effort.XHigh);
		}
	});

	test("the effort level reaches the router as reasoning_effort", () => {
		// Without this the router drops the level silently.
		const compat = NEXUM_PROVIDER_CONFIG.models?.[0]?.compat as
			| { supportsReasoningEffort?: boolean; reasoningEffortMap?: Record<string, string> }
			| undefined;
		expect(compat?.supportsReasoningEffort).toBe(true);
		expect(compat?.reasoningEffortMap?.[Effort.High]).toBe("high");
	});

	test("a rejected key is reported, not swallowed", async () => {
		const original = globalThis.fetch;
		globalThis.fetch = (async () => new Response("nope", { status: 401 })) as unknown as typeof globalThis.fetch;
		try {
			await expect(fetchNexumModels("dgr_bad")).rejects.toThrow(/HTTP 401/);
		} finally {
			globalThis.fetch = original;
		}
	});

	test("an unexpected payload is reported", async () => {
		const original = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ models: [] }), { status: 200 })) as unknown as typeof globalThis.fetch;
		try {
			await expect(fetchNexumModels("dgr_x")).rejects.toThrow(/unexpected/);
		} finally {
			globalThis.fetch = original;
		}
	});
});
