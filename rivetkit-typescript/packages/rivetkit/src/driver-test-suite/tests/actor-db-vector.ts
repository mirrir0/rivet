import { describe, expect, test } from "vitest";
import type { DriverTestConfig } from "../mod";
import { setupDriverTest } from "../utils";

export function runActorDbVectorTests(driverTestConfig: DriverTestConfig) {
	describe("Actor Database Vector Search Tests", () => {
		describe("Extension Loading", () => {
			test("vector_version returns a version string", async (c) => {
				const { client } = await setupDriverTest(c, driverTestConfig);
				const instance = client.dbVectorActor.getOrCreate();

				const version = await instance.vectorVersion();
				expect(version).toBeTruthy();
				expect(typeof version).toBe("string");
			});

			test("vector_backend returns a backend string", async (c) => {
				const { client } = await setupDriverTest(c, driverTestConfig);
				const instance = client.dbVectorActor.getOrCreate();

				const backend = await instance.vectorBackend();
				expect(backend).toBeTruthy();
				expect(typeof backend).toBe("string");
			});
		});

		describe("Vector Encoding", () => {
			test("inserts and counts vector rows", async (c) => {
				const { client } = await setupDriverTest(c, driverTestConfig);
				const instance = client.dbVectorActor.getOrCreate();

				await instance.insertVector("x-axis", [1.0, 0.0, 0.0, 0.0]);
				await instance.insertVector("y-axis", [0.0, 1.0, 0.0, 0.0]);
				await instance.insertVector("z-axis", [0.0, 0.0, 1.0, 0.0]);

				const count = await instance.getRowCount();
				expect(count).toBe(3);
			});
		});

		describe("Full Scan Similarity Search", () => {
			test("top-k returns nearest neighbors sorted by distance", async (c) => {
				const { client } = await setupDriverTest(c, driverTestConfig);
				const instance = client.dbVectorActor.getOrCreate();

				await instance.insertVector("x-axis", [1.0, 0.0, 0.0, 0.0]);
				await instance.insertVector("y-axis", [0.0, 1.0, 0.0, 0.0]);
				await instance.insertVector("z-axis", [0.0, 0.0, 1.0, 0.0]);
				await instance.insertVector("w-axis", [0.0, 0.0, 0.0, 1.0]);
				await instance.insertVector("near-x", [0.9, 0.1, 0.0, 0.0]);
				await instance.initVectorIndex(4);

				const results = await instance.fullScanSearch(
					[1.0, 0.0, 0.0, 0.0],
					3,
				);

				expect(results).toHaveLength(3);
				// Exact match should be first with distance ~0.
				expect(results[0].label).toBe("x-axis");
				expect(results[0].distance).toBeLessThan(0.01);
				// Second should be near-x.
				expect(results[1].label).toBe("near-x");
				// Distances should be non-decreasing.
				for (let i = 1; i < results.length; i++) {
					expect(results[i].distance).toBeGreaterThanOrEqual(
						results[i - 1].distance - 1e-9,
					);
				}
			});

			test("k larger than table returns all rows", async (c) => {
				const { client } = await setupDriverTest(c, driverTestConfig);
				const instance = client.dbVectorActor.getOrCreate();

				await instance.insertVector("a", [1.0, 0.0]);
				await instance.insertVector("b", [0.0, 1.0]);
				await instance.initVectorIndex(2);

				const results = await instance.fullScanSearch([1.0, 0.0], 100);
				expect(results).toHaveLength(2);
			});

			test("search empty table returns no results", async (c) => {
				const { client } = await setupDriverTest(c, driverTestConfig);
				const instance = client.dbVectorActor.getOrCreate();

				await instance.initVectorIndex(4);

				const results = await instance.fullScanSearch(
					[1.0, 0.0, 0.0, 0.0],
					5,
				);
				expect(results).toHaveLength(0);
			});
		});

		describe("Distance Metrics", () => {
			test("cosine distance orders correctly", async (c) => {
				const { client } = await setupDriverTest(c, driverTestConfig);
				const instance = client.dbVectorActor.getOrCreate();

				await instance.insertVector("same", [1.0, 0.0]);
				await instance.insertVector("orthogonal", [0.0, 1.0]);
				await instance.insertVector("45deg", [0.707, 0.707]);
				await instance.initVectorIndex(2, "COSINE");

				const results = await instance.fullScanSearch([1.0, 0.0], 3);

				expect(results).toHaveLength(3);
				expect(results[0].label).toBe("same");
				expect(results[0].distance).toBeLessThan(0.01);
				// 45 degrees should be closer than 90 degrees.
				expect(results[1].distance).toBeLessThan(results[2].distance);
			});
		});

		describe("Quantized Search", () => {
			test("quantize and scan returns nearest neighbors", async (c) => {
				const { client } = await setupDriverTest(c, driverTestConfig);
				const instance = client.dbVectorActor.getOrCreate();

				await instance.insertVector("x-axis", [1.0, 0.0, 0.0, 0.0]);
				await instance.insertVector("y-axis", [0.0, 1.0, 0.0, 0.0]);
				await instance.insertVector("z-axis", [0.0, 0.0, 1.0, 0.0]);
				await instance.insertVector("near-x", [0.9, 0.1, 0.0, 0.0]);
				await instance.initVectorIndex(4);

				const results = await instance.quantizeAndSearch(
					[1.0, 0.0, 0.0, 0.0],
					3,
				);

				expect(results).toHaveLength(3);
				expect(results[0].label).toBe("x-axis");
				expect(results[0].distance).toBeLessThan(0.1);
			});
		});

		describe("CRUD and Search Consistency", () => {
			test("insert many vectors and find nearest to origin", async (c) => {
				const { client } = await setupDriverTest(c, driverTestConfig);
				const instance = client.dbVectorActor.getOrCreate();

				for (let i = 0; i < 50; i++) {
					const val = i / 50;
					await instance.insertVector(`p${i}`, [val, val, val, val]);
				}
				await instance.initVectorIndex(4);

				const results = await instance.fullScanSearch(
					[0.0, 0.0, 0.0, 0.0],
					5,
				);

				expect(results).toHaveLength(5);
				expect(results[0].label).toBe("p0");
				expect(results[1].label).toBe("p1");
			});
		});
	});
}
