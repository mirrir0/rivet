import { type TestContext, vi } from "vitest";
import { type Client, createClient } from "@/client/mod";
import type { registry } from "../../fixtures/driver-test-suite/registry";
import { logger } from "./log";
import type { DriverTestConfig } from "./mod";

export const FAKE_TIME = new Date("2024-01-01T00:00:00.000Z");
const CLIENT_WARMUP_ATTEMPTS = 6;
const CLIENT_WARMUP_RETRY_MS = 1_000;

async function waitForClientWarmup(
	client: Client<typeof registry>,
	driverTestConfig: DriverTestConfig,
): Promise<void> {
	let lastError: unknown;

	for (let attempt = 0; attempt < CLIENT_WARMUP_ATTEMPTS; attempt += 1) {
		try {
			await client.warmupActor
				.getOrCreate(["driver-test-warmup"])
				.ping();
			return;
		} catch (error) {
			lastError = error;
		}

		if (attempt < CLIENT_WARMUP_ATTEMPTS - 1) {
			await waitFor(driverTestConfig, CLIENT_WARMUP_RETRY_MS);
		}
	}

	throw lastError;
}

// Must use `TestContext` since global hooks do not work when running concurrently
export async function setupDriverTest(
	c: TestContext,
	driverTestConfig: DriverTestConfig,
): Promise<{
	client: Client<typeof registry>;
	endpoint: string;
	hardCrashActor?: (actorId: string) => Promise<void>;
	hardCrashPreservesData: boolean;
}> {
	if (!driverTestConfig.useRealTimers) {
		vi.useFakeTimers();
		vi.setSystemTime(FAKE_TIME);
	}

	// Build drivers
	const {
		endpoint,
		namespace,
		runnerName,
		hardCrashActor,
		hardCrashPreservesData,
		cleanup,
	} =
		await driverTestConfig.start();

	const client = createClient<typeof registry>({
		endpoint,
		namespace,
		poolName: runnerName,
		encoding: driverTestConfig.encoding,
		// Disable metadata lookup to prevent redirect to the wrong port.
		// Each test starts a new server on a dynamic port, but the
		// registry's publicEndpoint defaults to port 6420.
		disableMetadataLookup: true,
	});

	await waitForClientWarmup(client, driverTestConfig);

	c.onTestFinished(async () => {
		if (!driverTestConfig.HACK_skipCleanupNet) {
			await client.dispose();
		}

		logger().info("cleaning up test");
		await cleanup();
	});

	return {
		client,
		endpoint,
		hardCrashActor,
		hardCrashPreservesData: hardCrashPreservesData ?? false,
	};
}

export async function waitFor(
	driverTestConfig: DriverTestConfig,
	ms: number,
): Promise<void> {
	if (driverTestConfig.useRealTimers) {
		return new Promise((resolve) => setTimeout(resolve, ms));
	} else {
		vi.advanceTimersByTime(ms);
		return Promise.resolve();
	}
}
