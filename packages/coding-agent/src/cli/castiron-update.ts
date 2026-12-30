/**
 * CastIron self-update: `castiron update` / `castiron upgrade`.
 *
 * CastIron ships as a standalone binary attached to a GitHub release on
 * algochad/omp-castiron (asset `castiron-<os>-<arch>` plus a `.sha256`). That is
 * the whole install channel: no npm registry, no build service, no
 * package-manager probing. `update` checks the newest release, downloads the
 * asset, verifies its SHA-256, probes it, then atomically replaces the running
 * executable — a running session keeps its old inode, the next launch runs the
 * new build.
 *
 * The release lookup is shaped for a GitHub fork: `fetchLatestCastironRelease`
 * asks the GitHub API for the latest release (or the release list on the canary
 * channel), and `CASTIRON_UPDATE_API` / `CASTIRON_RELEASE_BASE` let a mirror or
 * a test server stand in for github.com. `CASTIRON_RELEASE_BASE` matches
 * install.sh's override.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import {
	compareVersions,
	formatBytes,
	getProjectDir,
	getUpdateStateDir,
	isCompiledBinary,
	isRecord,
	VERSION,
} from "@oh-my-pi/pi-utils";
import chalk from "@oh-my-pi/pi-utils/chalk";
import { type FileLockHandle, tryAcquireFileLock } from "@oh-my-pi/pi-utils/file-lock";
import { settings, Settings } from "../config/settings";
import { cfgUpdateChannel } from "../modes/settings";
import type { UpdateChannel } from "./build-service";
import type {
	InstalledVersionVerification,
	UpdateOptions,
	UpdateOutcome,
	UpdateProgress,
	UpdateProgressListener,
} from "./update-cli";

const REPO = "algochad/omp-castiron";
const RELEASES_API = `https://api.github.com/repos/${REPO}/releases`;
const RELEASE_BASE = `https://github.com/${REPO}/releases`;
const METADATA_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 15 * 60_000;
const INSTALL_LOCK_NAME = "castiron-install";

/** A release asset CastIron can install on this machine. */
export interface CastironRelease {
	tag: string;
	version: string;
	prerelease: boolean;
	assetName: string;
	downloadUrl: string;
	sha256Url: string;
}

/** Release-asset platform tag (`linux-x64`, `darwin-arm64`, …). */
export function castironPlatformTag(): string {
	return `${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`;
}

/** Asset name published for this platform (`castiron-linux-x64`). */
export function castironAssetName(): string {
	return `castiron-${castironPlatformTag()}`;
}

function githubHeaders(): Record<string, string> {
	const headers: Record<string, string> = {
		Accept: "application/vnd.github+json",
		"User-Agent": `castiron/${VERSION}`,
	};
	// Optional: raises the API rate limit, and lets a private mirror authenticate.
	const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
	if (token) headers.Authorization = `Bearer ${token}`;
	return headers;
}

function findAsset(release: unknown, name: string): { name: string; browser_download_url?: string } | undefined {
	if (!isRecord(release) || !Array.isArray(release.assets)) return undefined;
	for (const asset of release.assets) {
		if (isRecord(asset) && asset.name === name) {
			return {
				name,
				browser_download_url:
					typeof asset.browser_download_url === "string" ? asset.browser_download_url : undefined,
			};
		}
	}
	return undefined;
}

/**
 * Resolve the castiron release to install from the GitHub API.
 *
 * Stable reads `/releases/latest` (GitHub already excludes drafts and
 * prereleases); canary reads the release list and takes the first published
 * release. A missing platform asset is an error rather than a silent fallback:
 * installing a wrong-arch binary is worse than saying the release lacks one.
 */
export async function fetchLatestCastironRelease(
	options: { channel?: UpdateChannel; timeoutMs?: number } = {},
): Promise<CastironRelease> {
	const channel = options.channel ?? "stable";
	const timeoutMs = options.timeoutMs ?? METADATA_TIMEOUT_MS;
	// API override for a mirror or the test server (`…/releases`).
	const base = (process.env.CASTIRON_UPDATE_API || RELEASES_API).replace(/\/+$/, "");
	const url = channel === "canary" ? `${base}?per_page=30` : `${base}/latest`;
	const response = await fetch(url, { headers: githubHeaders(), signal: AbortSignal.timeout(timeoutMs) });
	if (!response.ok) {
		throw new Error(`GitHub API ${response.status} ${response.statusText} for ${url}`);
	}
	const data: unknown = await response.json();
	const candidates: unknown[] = Array.isArray(data) ? data : [data];
	const release = candidates.find(
		(candidate): candidate is Record<string, unknown> =>
			isRecord(candidate) &&
			candidate.draft !== true &&
			(channel === "canary" || candidate.prerelease !== true) &&
			typeof candidate.tag_name === "string" &&
			candidate.tag_name.length > 0,
	);
	if (!release) throw new Error(`No published CastIron release on the ${channel} channel`);
	const tag = String(release.tag_name);
	const version = tag.replace(/^v/, "");
	const prerelease = release.prerelease === true;
	const assetName = castironAssetName();
	const asset = findAsset(release, assetName);
	const shaAsset = findAsset(release, `${assetName}.sha256`);
	// A mirror serving `…/releases` (install.sh's CASTIRON_RELEASE_BASE) does not
	// necessarily carry GitHub's asset URLs; build the canonical download paths.
	const mirror = process.env.CASTIRON_RELEASE_BASE?.replace(/\/+$/, "");
	const downloadUrl = mirror ? `${mirror}/download/${tag}/${assetName}` : asset?.browser_download_url;
	if (!downloadUrl) {
		throw new Error(`CastIron release ${tag} has no ${assetName} asset (expected alongside ${assetName}.sha256)`);
	}
	const sha256Url = mirror ? `${downloadUrl}.sha256` : shaAsset?.browser_download_url;
	if (!sha256Url) {
		throw new Error(`CastIron release ${tag} has no ${assetName}.sha256 asset; refusing an unverified binary`);
	}
	return { tag, version, prerelease, assetName, downloadUrl, sha256Url };
}

/** Newest published CastIron version for a channel (used by the startup check). */
export async function getLatestCastironVersion(
	channel: UpdateChannel = "stable",
	timeoutMs = METADATA_TIMEOUT_MS,
): Promise<string> {
	return (await fetchLatestCastironRelease({ channel, timeoutMs })).version;
}

/** Parse `omp/<version>` from a binary's `--version` output. */
export function parseBinaryVersion(output: string): string | undefined {
	const firstLine = output.trim().split(/\r?\n/, 1)[0] ?? "";
	if (!firstLine.startsWith("omp/")) return undefined;
	return firstLine.slice("omp/".length).match(/^(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/)?.[1];
}

function reportedVersionAtBinary(binaryPath: string): string | undefined {
	const result = Bun.spawnSync([binaryPath, "--version"], {
		timeout: 20_000,
		stdout: "pipe",
		stderr: "pipe",
	});
	if (result.exitCode !== 0) return undefined;
	return parseBinaryVersion(result.stdout.toString());
}

/** Verify the replaced executable reports the expected version. */
export async function verifyCastironInstalledVersion(expectedVersion: string): Promise<InstalledVersionVerification> {
	const binaryPath = process.execPath;
	const actual = reportedVersionAtBinary(binaryPath);
	return { ok: actual === expectedVersion, actual, path: binaryPath };
}

export interface InstallCastironOptions {
	/** Override the executable to replace; tests point this at a temp file. */
	targetPath?: string;
	onProgress?: UpdateProgressListener;
	/** Skip the post-download `--version` probe (tests that use stub assets). */
	probe?: boolean;
}

/**
 * Download, verify, probe and install one release asset over `targetPath`
 * (default: the running executable).
 *
 * The temp file lives beside the target so the final rename is atomic on the
 * same filesystem. Any failure (HTTP, checksum, probe) removes the temp file and
 * leaves the existing binary untouched.
 */
export async function installCastironRelease(
	release: CastironRelease,
	options: InstallCastironOptions = {},
): Promise<InstalledVersionVerification> {
	const targetPath = options.targetPath ?? process.execPath;
	const dir = path.dirname(targetPath);
	const tempPath = path.join(dir, `.castiron-update-${process.pid}-${Date.now()}`);
	const { onProgress } = options;
	try {
		const shaResponse = await fetch(release.sha256Url, {
			headers: githubHeaders(),
			signal: AbortSignal.timeout(METADATA_TIMEOUT_MS),
		});
		if (!shaResponse.ok) {
			throw new Error(
				`Failed to fetch checksum (${shaResponse.status} ${shaResponse.statusText}): ${release.sha256Url}`,
			);
		}
		const shaText = await shaResponse.text();
		const expected = shaText.match(/\b([0-9a-fA-F]{64})\b/)?.[1]?.toLowerCase();
		if (!expected) throw new Error(`Malformed checksum file: ${release.sha256Url}`);

		const response = await fetch(release.downloadUrl, {
			headers: githubHeaders(),
			signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
		});
		if (!response.ok || !response.body) {
			throw new Error(
				`Failed to download ${release.assetName} (${response.status} ${response.statusText}): ${release.downloadUrl}`,
			);
		}
		const total = Number(response.headers.get("content-length")) || 0;
		const hasher = new Bun.CryptoHasher("sha256");
		const writer = Bun.file(tempPath).writer();
		let received = 0;
		try {
			for await (const chunk of response.body) {
				const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
				hasher.update(bytes);
				await writer.write(bytes);
				received += bytes.byteLength;
				onProgress?.({ phase: "downloading", version: release.version, received, total });
			}
		} finally {
			await writer.end();
		}
		const actual = hasher.digest("hex").toLowerCase();
		if (actual !== expected) {
			throw new Error(`Checksum mismatch for ${release.assetName}: expected ${expected}, got ${actual}`);
		}
		await fs.promises.chmod(tempPath, 0o755);
		if (options.probe !== false) {
			const probe = Bun.spawnSync([tempPath, "--version"], {
				timeout: 20_000,
				stdout: "pipe",
				stderr: "pipe",
			});
			if (probe.exitCode !== 0) {
				const error = probe.stderr.toString().trim();
				throw new Error(`Downloaded binary failed to start: ${error || `exit ${probe.exitCode}`}`);
			}
			const reported = parseBinaryVersion(probe.stdout.toString());
			if (reported !== release.version) {
				throw new Error(`Downloaded binary reports ${reported ?? "no version"}, expected ${release.version}`);
			}
		}
		onProgress?.({ phase: "installing", version: release.version });
		// Same-directory rename replaces the file atomically; a running binary
		// keeps the inode it mapped, so no running session is disturbed.
		await fs.promises.rename(tempPath, targetPath);
	} catch (error) {
		await fs.promises.rm(tempPath, { force: true }).catch(() => {});
		throw error;
	}
	return { ok: true, actual: release.version, path: targetPath };
}

function acquireInstallLock(): FileLockHandle {
	const dir = getUpdateStateDir();
	fs.mkdirSync(dir, { recursive: true });
	const lock = tryAcquireFileLock(path.join(dir, INSTALL_LOCK_NAME));
	if (!lock) throw new Error("Another CastIron update is already running; try again once it finishes.");
	return lock;
}

function readPersistedChannel(): UpdateChannel | undefined {
	try {
		return cfgUpdateChannel.get(settings);
	} catch {
		return undefined;
	}
}

function persistChannel(channel: UpdateChannel): void {
	try {
		cfgUpdateChannel.set(settings, channel);
	} catch {
		// Outside a CLI host the explicit flag still applied for this run.
	}
}

function progressPrinter(onProgress: UpdateProgressListener | undefined): UpdateProgressListener | undefined {
	if (onProgress) return onProgress;
	if (!process.stdout.isTTY) return undefined;
	let lastAt = 0;
	return progress => {
		if (progress.phase === "downloading") {
			const now = Date.now();
			const complete = progress.total > 0 && progress.received >= progress.total;
			if (!complete && now - lastAt < 200) return;
			lastAt = now;
			const percent = progress.total > 0 ? ` (${Math.floor((progress.received / progress.total) * 100)}%)` : "";
			process.stdout.write(
				`\r${formatBytes(progress.received)}${progress.total > 0 ? ` / ${formatBytes(progress.total)}` : ""}${percent}   `,
			);
			if (complete) process.stdout.write("\n");
		} else {
			process.stdout.write(`Installing ${progress.version}…\n`);
		}
	};
}

/**
 * `castiron update` / `castiron upgrade`: update the running binary from the
 * newest CastIron GitHub release.
 */
export async function runCastironUpdate(opts: UpdateOptions): Promise<UpdateOutcome> {
	console.log(chalk.dim(`Current version: ${VERSION}`));
	if (process.platform !== "linux" || process.arch !== "x64") {
		const reason = `No prebuilt CastIron binary is published for ${castironPlatformTag()}; build the fork from source instead.`;
		console.log(chalk.yellow(reason));
		return { kind: "unsupported", reason };
	}
	if (!isCompiledBinary()) {
		const reason = "This CastIron is running from source; update the checkout with git and rebuild instead.";
		console.log(chalk.yellow(reason));
		return { kind: "unsupported", reason };
	}

	// Channel lives in the same `update.channel` setting omp uses; an explicit
	// --canary/--stable switches it for this run and is persisted after success.
	try {
		await Settings.init({ cwd: getProjectDir() });
	} catch {
		// Without settings the explicit flag still applies for this run.
	}
	const persistedChannel = readPersistedChannel();
	const channel = opts.channel ?? persistedChannel ?? "stable";
	const isChannelSwitch = opts.channel !== undefined && opts.channel !== persistedChannel;

	let release: CastironRelease;
	try {
		release = await fetchLatestCastironRelease({ channel });
	} catch (error) {
		throw new Error(`Failed to check for updates: ${error instanceof Error ? error.message : String(error)}`, {
			cause: error,
		});
	}

	const comparison = compareVersions(release.version, VERSION);
	if (comparison < 0 && opts.force && !isChannelSwitch) {
		console.log(chalk.yellow(`Not downgrading to ${release.version}: the running ${VERSION} is newer`));
		return { kind: "current" };
	}
	if (comparison <= 0 && !opts.force && !isChannelSwitch) {
		console.log(chalk.green(`Already up to date (${VERSION})`));
		return { kind: "current" };
	}
	if (isChannelSwitch) {
		console.log(
			chalk.yellow(
				`Switching to the ${channel} channel: ${release.version}${comparison < 0 ? ` (downgrade from ${VERSION})` : ""}`,
			),
		);
	} else if (comparison > 0) {
		console.log(chalk.cyan(`New version available: ${release.version}`));
	} else {
		console.log(chalk.yellow(`Forcing reinstall of ${release.version}`));
	}
	if (opts.check) return { kind: "available", version: release.version };

	const lock = acquireInstallLock();
	try {
		console.log(chalk.dim(`Downloading ${release.assetName} (${release.tag})…`));
		const result = await installCastironRelease(release, {
			onProgress: progressPrinter(opts.onProgress),
		});
		if (opts.channel !== undefined) persistChannel(opts.channel);
		if (!result.ok) {
			console.log(
				chalk.yellow(
					`\nWarning: ${result.path ?? "the updated binary"} reports ${result.actual ?? "no version"} (expected ${release.version})`,
				),
			);
		}
		console.log(chalk.green(`Updated CastIron ${VERSION} → ${release.version}`));
		return { kind: "installed", version: release.version };
	} catch (error) {
		throw new Error(`Update failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
	} finally {
		lock.release();
	}
}

/** Progress type re-exported for the auto-update worker's listener typing. */
export type { UpdateProgress };
