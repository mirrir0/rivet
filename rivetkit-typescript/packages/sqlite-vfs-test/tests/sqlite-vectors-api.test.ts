import { describe, expect, it } from "vitest";
import { createSqliteVfs } from "../src/backend";
import type { KvVfsOptions } from "@rivetkit/sqlite-wasm";
import { ActorSearch, search } from "../../rivetkit/src/vectors/mod";

function keyToString(key: Uint8Array): string {
	return Buffer.from(key).toString("hex");
}

function createKvStore(): KvVfsOptions {
	const store = new Map<string, Uint8Array>();
	return {
		get: async (key) => store.get(keyToString(key)) ?? null,
		getBatch: async (keys) =>
			keys.map((key) => store.get(keyToString(key)) ?? null),
		put: async (key, value) => {
			store.set(keyToString(key), new Uint8Array(value));
		},
		putBatch: async (entries) => {
			for (const [key, value] of entries)
				store.set(keyToString(key), new Uint8Array(value));
		},
		deleteBatch: async (keys) => {
			for (const key of keys) store.delete(keyToString(key));
		},
		deleteRange: async (start, end) => {
			const s = keyToString(start);
			const e = keyToString(end);
			for (const key of store.keys()) {
				if (key >= s && key < e) store.delete(key);
			}
		},
	};
}

async function createSearch(
	actorId: string,
	config: ReturnType<typeof search>,
) {
	const vfs = await createSqliteVfs();
	const kvStore = createKvStore();
	const db = await vfs.open(actorId, kvStore);

	const rawAccess = {
		execute: async <TRow extends Record<string, unknown>>(
			sql: string,
			...args: unknown[]
		): Promise<TRow[]> => {
			const { rows, columns } = await db.query(sql, args);
			return rows.map((row) => {
				const obj: Record<string, unknown> = {};
				for (let i = 0; i < columns.length; i++) {
					obj[columns[i]] = row[i];
				}
				return obj as TRow;
			});
		},
		close: async () => {
			await db.close();
		},
	};

	const s = new ActorSearch(rawAccess, config);
	await s.initialize();

	return { search: s, close: rawAccess.close };
}

describe("ActorSearch API", () => {
	// -- Factory --

	it("search() validates vector dimensions", () => {
		expect(() => search({ vector: { dimensions: 0 } })).toThrow();
		expect(() => search({ vector: { dimensions: -1 } })).toThrow();
	});

	it("search() defaults vector metric to l2", () => {
		const config = search({ vector: { dimensions: 4 } });
		expect(config.vector?.metric).toBe("l2");
	});

	it("search() validates text columns", () => {
		expect(() => search({ text: { columns: [] } })).toThrow();
	});

	// -- Unified upsert with vectors --

	it("upsert inserts vector documents", async () => {
		const { search: s, close } = await createSearch(
			"upsert-vec",
			search({ vector: { dimensions: 4 } }),
		);

		const result = await s.upsert([
			{ id: "1", values: [1, 0, 0, 0] },
			{ id: "2", values: [0, 1, 0, 0] },
		]);

		expect(result.count).toBe(2);
		expect(result.ids).toEqual(["1", "2"]);
		await close();
	});

	it("upsert replaces existing documents", async () => {
		const { search: s, close } = await createSearch(
			"upsert-replace",
			search({ vector: { dimensions: 4 } }),
		);

		await s.upsert([{ id: "1", values: [1, 0, 0, 0], metadata: { v: "old" } }]);
		await s.upsert([{ id: "1", values: [0, 1, 0, 0], metadata: { v: "new" } }]);

		const fetched = await s.getByIds(["1"]);
		expect(fetched[0].metadata?.v).toBe("new");
		await close();
	});

	// -- Unified upsert with text --

	it("upsert inserts text documents", async () => {
		const { search: s, close } = await createSearch(
			"upsert-text",
			search({ text: { columns: ["title", "body"] } }),
		);

		await s.upsert([
			{ id: "1", text: { title: "SQLite", body: "A database engine" } },
			{ id: "2", text: { title: "Redis", body: "A key-value store" } },
		]);

		const result = await s.text("database");
		expect(result.count).toBe(1);
		expect(result.matches[0].id).toBe("1");
		await close();
	});

	// -- Unified upsert with BOTH --

	it("upsert inserts documents with both vector and text", async () => {
		const { search: s, close } = await createSearch(
			"upsert-both",
			search({
				vector: { dimensions: 4, metric: "cosine" },
				text: { columns: ["title", "body"] },
			}),
		);

		await s.upsert([
			{
				id: "doc1",
				values: [1, 0, 0, 0],
				metadata: { source: "wiki" },
				text: { title: "SQLite", body: "A lightweight database engine" },
			},
			{
				id: "doc2",
				values: [0, 1, 0, 0],
				metadata: { source: "blog" },
				text: { title: "Redis", body: "An in-memory key-value store" },
			},
		]);

		// Vector search.
		const vecResult = await s.query([1, 0, 0, 0], {
			topK: 1,
			returnMetadata: true,
			returnText: true,
		});
		expect(vecResult.matches[0].id).toBe("doc1");
		expect(vecResult.matches[0].metadata?.source).toBe("wiki");
		expect(vecResult.matches[0].text?.title).toBe("SQLite");

		// Text search.
		const textResult = await s.text("database");
		expect(textResult.count).toBe(1);
		expect(textResult.matches[0].id).toBe("doc1");
		expect(textResult.matches[0].text.body).toContain("database");

		await close();
	});

	// -- Vector query --

	it("query returns nearest neighbors sorted by distance", async () => {
		const { search: s, close } = await createSearch(
			"query-nn",
			search({ vector: { dimensions: 4 } }),
		);

		await s.upsert([
			{ id: "x", values: [1, 0, 0, 0] },
			{ id: "y", values: [0, 1, 0, 0] },
			{ id: "near-x", values: [0.9, 0.1, 0, 0] },
		]);

		const result = await s.query([1, 0, 0, 0], { topK: 2 });
		expect(result.count).toBe(2);
		expect(result.matches[0].id).toBe("x");
		expect(result.matches[1].id).toBe("near-x");
		await close();
	});

	it("query on empty index returns no matches", async () => {
		const { search: s, close } = await createSearch(
			"query-empty",
			search({ vector: { dimensions: 4 } }),
		);

		const result = await s.query([1, 0, 0, 0]);
		expect(result.count).toBe(0);
		await close();
	});

	it("cosine metric scores identical vectors near 1.0", async () => {
		const { search: s, close } = await createSearch(
			"cosine",
			search({ vector: { dimensions: 2, metric: "cosine" } }),
		);

		await s.upsert([
			{ id: "same", values: [1, 0] },
			{ id: "ortho", values: [0, 1] },
		]);

		const result = await s.query([1, 0], { topK: 2 });
		expect(result.matches[0].id).toBe("same");
		expect(result.matches[0].score).toBeGreaterThan(0.99);
		await close();
	});

	// -- Text search --

	it("text search with MATCH returns ranked results", async () => {
		const { search: s, close } = await createSearch(
			"text-match",
			search({ text: { columns: ["title", "body"] } }),
		);

		await s.upsert([
			{ id: "1", text: { title: "SQLite", body: "SQLite is a database engine" } },
			{ id: "2", text: { title: "Redis", body: "Redis is a key-value store" } },
		]);

		const result = await s.text("database");
		expect(result.count).toBe(1);
		expect(result.matches[0].text.title).toBe("SQLite");
		await close();
	});

	it("text search supports phrase queries", async () => {
		const { search: s, close } = await createSearch(
			"text-phrase",
			search({ text: { columns: ["content"] } }),
		);

		await s.upsert([
			{ id: "1", text: { content: "the quick brown fox" } },
			{ id: "2", text: { content: "the quick red car" } },
		]);

		const result = await s.text('"quick brown"');
		expect(result.count).toBe(1);
		expect(result.matches[0].text.content).toBe("the quick brown fox");
		await close();
	});

	it("text search supports boolean operators", async () => {
		const { search: s, close } = await createSearch(
			"text-bool",
			search({ text: { columns: ["content"] } }),
		);

		await s.upsert([
			{ id: "1", text: { content: "red apple pie" } },
			{ id: "2", text: { content: "red cherry cake" } },
			{ id: "3", text: { content: "blue apple tart" } },
		]);

		const andResult = await s.text("red AND apple");
		expect(andResult.count).toBe(1);

		const notResult = await s.text("apple NOT red");
		expect(notResult.count).toBe(1);
		expect(notResult.matches[0].text.content).toBe("blue apple tart");
		await close();
	});

	it("text search with highlight", async () => {
		const { search: s, close } = await createSearch(
			"text-hl",
			search({ text: { columns: ["content"] } }),
		);

		await s.upsert([
			{ id: "1", text: { content: "the quick brown fox" } },
		]);

		const result = await s.text("brown", {
			highlight: { before: "<b>", after: "</b>" },
		});
		expect(result.matches[0].highlights?.content).toBe(
			"the quick <b>brown</b> fox",
		);
		await close();
	});

	// -- deleteByIds --

	it("deleteByIds removes from vectors and text", async () => {
		const { search: s, close } = await createSearch(
			"delete",
			search({
				vector: { dimensions: 2 },
				text: { columns: ["content"] },
			}),
		);

		await s.upsert([
			{ id: "1", values: [1, 0], text: { content: "alpha" } },
			{ id: "2", values: [0, 1], text: { content: "beta" } },
		]);

		await s.deleteByIds(["1"]);

		const remaining = await s.getByIds(["1", "2"]);
		expect(remaining).toHaveLength(1);
		expect(remaining[0].id).toBe("2");

		const textResult = await s.text("alpha");
		expect(textResult.count).toBe(0);
		await close();
	});

	// -- Guards --

	it("vector methods throw when vector not configured", async () => {
		const { search: s, close } = await createSearch(
			"no-vec",
			search({ text: { columns: ["c"] } }),
		);

		await expect(s.query([1])).rejects.toThrow("Vector search is not configured");
		await close();
	});

	it("text methods throw when text not configured", async () => {
		const { search: s, close } = await createSearch(
			"no-text",
			search({ vector: { dimensions: 2 } }),
		);

		await expect(s.text("hello")).rejects.toThrow("Text search is not configured");
		await close();
	});
});
