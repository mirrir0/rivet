import { describe, expect, it } from "vitest";
import { createSqliteVfs } from "../src/backend";
import type { KvVfsOptions } from "@rivetkit/sqlite-wasm";

function keyToString(key: Uint8Array): string {
	return Buffer.from(key).toString("hex");
}

function createKvStore(): KvVfsOptions {
	const store = new Map<string, Uint8Array>();

	return {
		get: async (key) => {
			const value = store.get(keyToString(key));
			return value ? new Uint8Array(value) : null;
		},
		getBatch: async (keys) => {
			return keys.map((key) => {
				const value = store.get(keyToString(key));
				return value ? new Uint8Array(value) : null;
			});
		},
		put: async (key, value) => {
			store.set(keyToString(key), new Uint8Array(value));
		},
		putBatch: async (entries) => {
			for (const [key, value] of entries) {
				store.set(keyToString(key), new Uint8Array(value));
			}
		},
		deleteBatch: async (keys) => {
			for (const key of keys) {
				store.delete(keyToString(key));
			}
		},
		deleteRange: async (start, end) => {
			const startHex = keyToString(start);
			const endHex = keyToString(end);
			for (const key of store.keys()) {
				if (key >= startHex && key < endHex) {
					store.delete(key);
				}
			}
		},
	};
}

function collectRows(
	db: { exec: (sql: string, cb?: (row: unknown[]) => void) => Promise<void> },
	sql: string,
): Promise<unknown[][]> {
	const rows: unknown[][] = [];
	return db.exec(sql, (row) => rows.push([...row])).then(() => rows);
}

describe("sqlite-fts5", () => {
	// -- FTS5 availability --

	it("creates an fts5 virtual table", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("fts-create", createKvStore());

		await db.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(title, body)",
		);

		const rows = await collectRows(
			db,
			"SELECT name FROM sqlite_master WHERE type='table' AND name='docs'",
		);
		expect(rows).toHaveLength(1);
		expect(rows[0][0]).toBe("docs");

		await db.close();
	});

	// -- Insert and basic search --

	it("inserts and searches text with MATCH", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("fts-match", createKvStore());

		await db.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(title, body)",
		);
		await db.exec(
			"INSERT INTO docs (title, body) VALUES ('SQLite Guide', 'SQLite is a lightweight database engine')",
		);
		await db.exec(
			"INSERT INTO docs (title, body) VALUES ('PostgreSQL Guide', 'PostgreSQL is a powerful relational database')",
		);
		await db.exec(
			"INSERT INTO docs (title, body) VALUES ('Redis Guide', 'Redis is an in-memory key-value store')",
		);

		const rows = await collectRows(
			db,
			"SELECT title FROM docs WHERE docs MATCH 'database' ORDER BY rank",
		);

		expect(rows).toHaveLength(2);
		const titles = rows.map((r) => r[0] as string);
		expect(titles).toContain("SQLite Guide");
		expect(titles).toContain("PostgreSQL Guide");

		await db.close();
	});

	// -- Phrase and prefix search --

	it("supports phrase queries", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("fts-phrase", createKvStore());

		await db.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(content)",
		);
		await db.exec(
			"INSERT INTO docs VALUES ('the quick brown fox jumps over the lazy dog')",
		);
		await db.exec(
			"INSERT INTO docs VALUES ('the quick red car drove past')",
		);
		await db.exec(
			"INSERT INTO docs VALUES ('a brown fox was sleeping')",
		);

		// Phrase query: "quick brown" must match as consecutive tokens.
		const rows = await collectRows(
			db,
			`SELECT content FROM docs WHERE docs MATCH '"quick brown"'`,
		);

		expect(rows).toHaveLength(1);
		expect(rows[0][0]).toBe(
			"the quick brown fox jumps over the lazy dog",
		);

		await db.close();
	});

	it("supports prefix queries", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("fts-prefix", createKvStore());

		await db.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(content)",
		);
		await db.exec("INSERT INTO docs VALUES ('database management')");
		await db.exec("INSERT INTO docs VALUES ('data structures')");
		await db.exec("INSERT INTO docs VALUES ('other topic')");

		const rows = await collectRows(
			db,
			"SELECT content FROM docs WHERE docs MATCH 'data*' ORDER BY rank",
		);

		expect(rows).toHaveLength(2);
		const contents = rows.map((r) => r[0] as string);
		expect(contents).toContain("database management");
		expect(contents).toContain("data structures");

		await db.close();
	});

	// -- Boolean operators --

	it("supports AND queries", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("fts-and", createKvStore());

		await db.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(content)",
		);
		await db.exec("INSERT INTO docs VALUES ('red apple pie')");
		await db.exec("INSERT INTO docs VALUES ('red cherry cake')");
		await db.exec("INSERT INTO docs VALUES ('blue apple tart')");

		const rows = await collectRows(
			db,
			"SELECT content FROM docs WHERE docs MATCH 'red AND apple'",
		);

		expect(rows).toHaveLength(1);
		expect(rows[0][0]).toBe("red apple pie");

		await db.close();
	});

	it("supports OR queries", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("fts-or", createKvStore());

		await db.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(content)",
		);
		await db.exec("INSERT INTO docs VALUES ('cat sleeping')");
		await db.exec("INSERT INTO docs VALUES ('dog playing')");
		await db.exec("INSERT INTO docs VALUES ('fish swimming')");

		const rows = await collectRows(
			db,
			"SELECT content FROM docs WHERE docs MATCH 'cat OR dog' ORDER BY rank",
		);

		expect(rows).toHaveLength(2);
		const contents = rows.map((r) => r[0] as string);
		expect(contents).toContain("cat sleeping");
		expect(contents).toContain("dog playing");

		await db.close();
	});

	it("supports NOT queries", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("fts-not", createKvStore());

		await db.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(content)",
		);
		await db.exec("INSERT INTO docs VALUES ('red apple')");
		await db.exec("INSERT INTO docs VALUES ('red cherry')");
		await db.exec("INSERT INTO docs VALUES ('blue apple')");

		const rows = await collectRows(
			db,
			"SELECT content FROM docs WHERE docs MATCH 'apple NOT red'",
		);

		expect(rows).toHaveLength(1);
		expect(rows[0][0]).toBe("blue apple");

		await db.close();
	});

	// -- Column-specific search --

	it("supports column filters", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("fts-column", createKvStore());

		await db.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(title, body)",
		);
		await db.exec(
			"INSERT INTO docs VALUES ('SQLite', 'A database engine')",
		);
		await db.exec(
			"INSERT INTO docs VALUES ('A database tool', 'Helps manage SQLite')",
		);

		// Search only in title column.
		const rows = await collectRows(
			db,
			"SELECT title FROM docs WHERE docs MATCH 'title:database'",
		);

		expect(rows).toHaveLength(1);
		expect(rows[0][0]).toBe("A database tool");

		await db.close();
	});

	// -- Ranking with bm25 --

	it("ranks results with bm25", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("fts-bm25", createKvStore());

		await db.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(content)",
		);
		// Document with term appearing multiple times should rank higher.
		await db.exec(
			"INSERT INTO docs VALUES ('database database database is great')",
		);
		await db.exec(
			"INSERT INTO docs VALUES ('database is a tool')",
		);

		const rows = await collectRows(
			db,
			"SELECT content, bm25(docs) as score FROM docs WHERE docs MATCH 'database' ORDER BY bm25(docs)",
		);

		expect(rows).toHaveLength(2);
		// bm25 returns negative values; lower (more negative) = better match.
		const score0 = rows[0][1] as number;
		const score1 = rows[1][1] as number;
		expect(score0).toBeLessThanOrEqual(score1);

		await db.close();
	});

	// -- highlight and snippet --

	it("highlight returns marked-up text", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("fts-highlight", createKvStore());

		await db.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(content)",
		);
		await db.exec(
			"INSERT INTO docs VALUES ('the quick brown fox')",
		);

		const rows = await collectRows(
			db,
			"SELECT highlight(docs, 0, '<b>', '</b>') FROM docs WHERE docs MATCH 'brown'",
		);

		expect(rows).toHaveLength(1);
		expect(rows[0][0]).toBe("the quick <b>brown</b> fox");

		await db.close();
	});

	it("snippet returns contextual excerpts", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("fts-snippet", createKvStore());

		await db.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(content)",
		);
		await db.exec(
			"INSERT INTO docs VALUES ('this is a long document about databases and their management in modern applications')",
		);

		const rows = await collectRows(
			db,
			"SELECT snippet(docs, 0, '<b>', '</b>', '...', 5) FROM docs WHERE docs MATCH 'databases'",
		);

		expect(rows).toHaveLength(1);
		const snippet = rows[0][0] as string;
		expect(snippet).toContain("<b>databases</b>");

		await db.close();
	});

	// -- Persistence --

	it("fts5 data persists across VFS reopen", async () => {
		const kvStore = createKvStore();

		const vfs1 = await createSqliteVfs();
		const db1 = await vfs1.open("fts-persist", kvStore);
		await db1.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(content)",
		);
		await db1.exec("INSERT INTO docs VALUES ('alpha bravo charlie')");
		await db1.exec("INSERT INTO docs VALUES ('delta echo foxtrot')");
		await db1.close();

		const vfs2 = await createSqliteVfs();
		const db2 = await vfs2.open("fts-persist", kvStore);

		const rows = await collectRows(
			db2,
			"SELECT content FROM docs WHERE docs MATCH 'echo'",
		);
		expect(rows).toHaveLength(1);
		expect(rows[0][0]).toBe("delta echo foxtrot");

		await db2.close();
	});

	// -- DELETE and UPDATE --

	it("delete removes document from search results", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("fts-delete", createKvStore());

		await db.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(content)",
		);
		await db.exec("INSERT INTO docs (rowid, content) VALUES (1, 'alpha')");
		await db.exec("INSERT INTO docs (rowid, content) VALUES (2, 'beta')");
		await db.exec("INSERT INTO docs (rowid, content) VALUES (3, 'alpha beta')");

		await db.exec("DELETE FROM docs WHERE rowid = 1");

		const rows = await collectRows(
			db,
			"SELECT rowid, content FROM docs WHERE docs MATCH 'alpha'",
		);

		expect(rows).toHaveLength(1);
		expect(rows[0][0]).toBe(3);

		await db.close();
	});

	// -- Empty table and edge cases --

	it("search on empty fts5 table returns no results", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("fts-empty", createKvStore());

		await db.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(content)",
		);

		const rows = await collectRows(
			db,
			"SELECT content FROM docs WHERE docs MATCH 'anything'",
		);
		expect(rows).toHaveLength(0);

		await db.close();
	});

	it("searches many documents", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("fts-many", createKvStore());

		await db.exec(
			"CREATE VIRTUAL TABLE docs USING fts5(content)",
		);
		for (let i = 0; i < 100; i++) {
			const word = i % 10 === 0 ? "target" : "filler";
			await db.exec(
				`INSERT INTO docs VALUES ('document ${i} with ${word} text')`,
			);
		}

		const rows = await collectRows(
			db,
			"SELECT content FROM docs WHERE docs MATCH 'target'",
		);
		expect(rows).toHaveLength(10);

		await db.close();
	});
});
