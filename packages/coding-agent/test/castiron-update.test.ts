import { afterEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
	type CastironRelease,
	castironAssetName,
	fetchLatestCastironRelease,
	installCastironRelease,
	parseBinaryVersion,
} from "../src/cli/castiron-update";

const servers: Array<{ stop(closeActiveConnections?: boolean): void }> = [];
const tempDirs: string[] = [];
const envBefore = new Map<string, string | undefined>();

function setEnv(key: string, value: string | undefined): void {
	if (!envBefore.has(key)) envBefore.set(key, process.env[key]);
	if (value === undefined) delete process.env[key];
	else process.env[key] = value;
}

async function tempDir(): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "castiron-update-test-"));
	tempDirs.push(dir);
	return dir;
}

function serve(routes: Record<string, string | (() => Response)>): string {
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(request) {
			const pathname = new URL(request.url).pathname;
			const route = routes[pathname];
			if (route === undefined) return new Response("not found", { status: 404 });
			return typeof route === "function" ? route() : new Response(route);
		},
	});
	servers.push(server);
	return `http://127.0.0.1:${server.port}`;
}

function releaseJson(origin: string, version = "99.1.0") {
	const assetName = castironAssetName();
	return {
		tag_name: `v${version}`,
		prerelease: false,
		draft: false,
		assets: [
			{ name: assetName, browser_download_url: `${origin}/download/${version}/asset` },
			{ name: `${assetName}.sha256`, browser_download_url: `${origin}/download/${version}/sha` },
		],
	};
}

/** A stand-in for the compiled CastIron binary: answers `--version` with `omp/<version>`. */
function fakeBinary(version: string): string {
	return `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "omp/${version}"; exit 0; fi\nexit 1\n`;
}

function fakeRelease(origin: string, version = "99.1.0"): CastironRelease {
	return {
		tag: `v${version}`,
		version,
		prerelease: false,
		assetName: castironAssetName(),
		downloadUrl: `${origin}/binary`,
		sha256Url: `${origin}/binary.sha256`,
	};
}

afterEach(async () => {
	for (const [key, value] of envBefore) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	envBefore.clear();
	for (const server of servers.splice(0)) server.stop(true);
	await Promise.all(tempDirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })));
});

describe("parseBinaryVersion", () => {
	it.each([
		["omp/19.8.6\n", "19.8.6"],
		["omp/19.9.0-canary.1", "19.9.0-canary.1"],
		["omp/19.8.6\nnoise", "19.8.6"],
		["node/18.0.5", undefined],
		["not a version", undefined],
	])("parses %p as %p", (output, expected) => {
		expect(parseBinaryVersion(output)).toBe(expected);
	});
});

describe("fetchLatestCastironRelease", () => {
	it("resolves the latest stable release and its asset URLs", async () => {
		const origin = "https://example.invalid";
		const base = serve({ "/releases/latest": JSON.stringify(releaseJson(origin)) });
		setEnv("CASTIRON_UPDATE_API", `${base}/releases`);
		setEnv("CASTIRON_RELEASE_BASE", undefined);

		const release = await fetchLatestCastironRelease();
		expect(release.version).toBe("99.1.0");
		expect(release.tag).toBe("v99.1.0");
		expect(release.assetName).toBe(castironAssetName());
		expect(release.downloadUrl).toBe(`${origin}/download/99.1.0/asset`);
		expect(release.sha256Url).toBe(`${origin}/download/99.1.0/sha`);
	});

	it("takes a prerelease from the list on the canary channel", async () => {
		const origin = "https://example.invalid";
		const base = serve({
			"/releases": JSON.stringify([
				{ ...releaseJson(origin, "99.2.0-canary.1"), prerelease: true },
				releaseJson(origin, "99.1.0"),
			]),
			"/releases/latest": JSON.stringify(releaseJson(origin, "99.1.0")),
		});
		setEnv("CASTIRON_UPDATE_API", `${base}/releases`);
		setEnv("CASTIRON_RELEASE_BASE", undefined);

		expect((await fetchLatestCastironRelease({ channel: "stable" })).version).toBe("99.1.0");
		expect((await fetchLatestCastironRelease({ channel: "canary" })).version).toBe("99.2.0-canary.1");
	});

	it("builds mirror download paths when CASTIRON_RELEASE_BASE is set", async () => {
		const base = serve({ "/releases/latest": JSON.stringify(releaseJson("https://example.invalid", "99.1.0")) });
		setEnv("CASTIRON_UPDATE_API", `${base}/releases`);
		setEnv("CASTIRON_RELEASE_BASE", "https://mirror.example/castiron/releases/");

		const release = await fetchLatestCastironRelease();
		expect(release.downloadUrl).toBe(
			`https://mirror.example/castiron/releases/download/v99.1.0/${castironAssetName()}`,
		);
		expect(release.sha256Url).toBe(`${release.downloadUrl}.sha256`);
	});

	it("refuses a release without the platform asset or its checksum", async () => {
		const base = serve({
			"/releases/latest": JSON.stringify({ tag_name: "v99.1.0", prerelease: false, assets: [] }),
		});
		setEnv("CASTIRON_UPDATE_API", `${base}/releases`);
		setEnv("CASTIRON_RELEASE_BASE", undefined);
		await expect(fetchLatestCastironRelease()).rejects.toThrow(/has no .* asset/);

		const noSha = serve({
			"/releases/latest": JSON.stringify({
				...releaseJson("https://example.invalid"),
				assets: [{ name: castironAssetName(), browser_download_url: "https://example.invalid/asset" }],
			}),
		});
		setEnv("CASTIRON_UPDATE_API", `${noSha}/releases`);
		await expect(fetchLatestCastironRelease()).rejects.toThrow(/no .*\.sha256 asset/);
	});
});

describe("installCastironRelease", () => {
	async function serveAsset(version: string, shaOverride?: string) {
		const binary = fakeBinary(version);
		const sha = shaOverride ?? createHash("sha256").update(binary).digest("hex");
		return serve({
			"/binary": binary,
			"/binary.sha256": `${sha}  castiron-linux-x64\n`,
		});
	}

	it("verifies the checksum, probes the asset, and replaces the target", async () => {
		const dir = await tempDir();
		const target = path.join(dir, "castiron-linux-x64");
		await fs.writeFile(target, "old binary");
		const origin = await serveAsset("99.1.0");

		const result = await installCastironRelease(fakeRelease(origin, "99.1.0"), { targetPath: target });
		expect(result).toEqual({ ok: true, actual: "99.1.0", path: target });
		expect(await fs.readFile(target, "utf8")).toContain('echo "omp/99.1.0"');
		const leftovers = (await fs.readdir(dir)).filter(name => name.startsWith(".castiron-update-"));
		expect(leftovers).toEqual([]);
	});

	it("refuses a checksum mismatch and leaves the existing binary alone", async () => {
		const dir = await tempDir();
		const target = path.join(dir, "castiron-linux-x64");
		await fs.writeFile(target, "old binary");
		const origin = await serveAsset("99.1.0", "0".repeat(64));

		await expect(installCastironRelease(fakeRelease(origin, "99.1.0"), { targetPath: target })).rejects.toThrow(
			/Checksum mismatch/,
		);
		expect(await fs.readFile(target, "utf8")).toBe("old binary");
		expect((await fs.readdir(dir)).filter(name => name.startsWith(".castiron-update-"))).toEqual([]);
	});

	it("refuses an asset that reports the wrong version and leaves the binary alone", async () => {
		const dir = await tempDir();
		const target = path.join(dir, "castiron-linux-x64");
		await fs.writeFile(target, "old binary");
		const origin = await serveAsset("1.2.3");

		await expect(installCastironRelease(fakeRelease(origin, "99.1.0"), { targetPath: target })).rejects.toThrow(
			/reports 1\.2\.3, expected 99\.1\.0/,
		);
		expect(await fs.readFile(target, "utf8")).toBe("old binary");
	});

	it("refuses a malformed checksum file", async () => {
		const dir = await tempDir();
		const target = path.join(dir, "castiron-linux-x64");
		await fs.writeFile(target, "old binary");
		const origin = serve({
			"/binary": fakeBinary("99.1.0"),
			"/binary.sha256": "not a checksum\n",
		});

		await expect(installCastironRelease(fakeRelease(origin, "99.1.0"), { targetPath: target })).rejects.toThrow(
			/Malformed checksum file/,
		);
		expect(await fs.readFile(target, "utf8")).toBe("old binary");
	});
});
