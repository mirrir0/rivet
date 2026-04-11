import { describe, expect, it } from "vitest";
import { createSqliteVfs } from "../src/backend";
import type { KvVfsOptions } from "@rivetkit/sqlite-wasm";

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

function collectRows(
	db: { exec: (sql: string, cb?: (row: unknown[]) => void) => Promise<void> },
	sql: string,
): Promise<unknown[][]> {
	const rows: unknown[][] = [];
	return db.exec(sql, (row) => rows.push([...row])).then(() => rows);
}

describe("sqlite-vec", () => {
	it("vec_version returns a version string", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("vec-version", createKvStore());
		const rows = await collectRows(db, "SELECT vec_version()");
		expect(rows).toHaveLength(1);
		expect(typeof rows[0][0]).toBe("string");
		await db.close();
	});

	it("vec_f32 stores a 12-byte blob for 3 floats", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("vec-f32", createKvStore());
		await db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v BLOB)");
		await db.exec("INSERT INTO t VALUES (1, vec_f32('[1.0, 2.0, 3.0]'))");
		const rows = await collectRows(db, "SELECT length(v) FROM t");
		expect(rows[0][0]).toBe(12);
		await db.close();
	});

	it("vec_int8 stores a 3-byte blob for 3 ints", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("vec-i8", createKvStore());
		await db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v BLOB)");
		await db.exec("INSERT INTO t VALUES (1, vec_int8('[1, 2, 3]'))");
		const rows = await collectRows(db, "SELECT length(v) FROM t");
		expect(rows[0][0]).toBe(3);
		await db.close();
	});

	it("vec0 KNN returns nearest sorted by distance", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("vec-knn", createKvStore());
		await db.exec(`
			CREATE VIRTUAL TABLE items USING vec0(embedding float[4]);
			INSERT INTO items (rowid, embedding) VALUES (1, '[1.0, 0.0, 0.0, 0.0]');
			INSERT INTO items (rowid, embedding) VALUES (2, '[0.0, 1.0, 0.0, 0.0]');
			INSERT INTO items (rowid, embedding) VALUES (3, '[0.0, 0.0, 1.0, 0.0]');
			INSERT INTO items (rowid, embedding) VALUES (5, '[0.9, 0.1, 0.0, 0.0]');
		`);

		const rows = await collectRows(
			db,
			"SELECT rowid, distance FROM items WHERE embedding MATCH '[1.0, 0.0, 0.0, 0.0]' AND k = 3 ORDER BY distance",
		);
		expect(rows).toHaveLength(3);
		expect(rows[0][0]).toBe(1);
		expect(rows[0][1] as number).toBeLessThan(0.01);
		expect(rows[1][0]).toBe(5);
		await db.close();
	});

	it("vec0 KNN empty table returns no results", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("vec-empty", createKvStore());
		await db.exec("CREATE VIRTUAL TABLE empty USING vec0(v float[4])");
		const rows = await collectRows(
			db,
			"SELECT rowid, distance FROM empty WHERE v MATCH '[1.0,0.0,0.0,0.0]' AND k = 5 ORDER BY distance",
		);
		expect(rows).toHaveLength(0);
		await db.close();
	});

	it("vec_distance_cosine works correctly", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("vec-cosine", createKvStore());
		const same = await collectRows(
			db,
			"SELECT vec_distance_cosine(vec_f32('[1.0, 0.0]'), vec_f32('[1.0, 0.0]'))",
		);
		expect(same[0][0] as number).toBeLessThan(0.01);
		const ortho = await collectRows(
			db,
			"SELECT vec_distance_cosine(vec_f32('[1.0, 0.0]'), vec_f32('[0.0, 1.0]'))",
		);
		expect(Math.abs((ortho[0][0] as number) - 1.0)).toBeLessThan(0.01);
		await db.close();
	});

	it("vec0 data persists across VFS reopen", async () => {
		const kvStore = createKvStore();
		const vfs1 = await createSqliteVfs();
		const db1 = await vfs1.open("vec-persist", kvStore);
		await db1.exec(`
			CREATE VIRTUAL TABLE items USING vec0(embedding float[3]);
			INSERT INTO items (rowid, embedding) VALUES (1, '[1.0, 0.0, 0.0]');
			INSERT INTO items (rowid, embedding) VALUES (2, '[0.0, 1.0, 0.0]');
		`);
		await db1.close();

		const vfs2 = await createSqliteVfs();
		const db2 = await vfs2.open("vec-persist", kvStore);
		const rows = await collectRows(
			db2,
			"SELECT rowid, distance FROM items WHERE embedding MATCH '[1.0, 0.0, 0.0]' AND k = 2 ORDER BY distance",
		);
		expect(rows).toHaveLength(2);
		expect(rows[0][0]).toBe(1);
		expect(rows[0][1] as number).toBeLessThan(0.01);
		await db2.close();
	});

	it("insert 50 vectors and search nearest to origin", async () => {
		const vfs = await createSqliteVfs();
		const db = await vfs.open("vec-many", createKvStore());
		await db.exec("CREATE VIRTUAL TABLE pts USING vec0(v float[4])");
		for (let i = 0; i < 50; i++) {
			const val = (i / 50).toFixed(4);
			await db.exec(
				`INSERT INTO pts (rowid, v) VALUES (${i}, '[${val}, ${val}, ${val}, ${val}]')`,
			);
		}
		const rows = await collectRows(
			db,
			"SELECT rowid, distance FROM pts WHERE v MATCH '[0.0, 0.0, 0.0, 0.0]' AND k = 5 ORDER BY distance",
		);
		expect(rows).toHaveLength(5);
		expect(rows[0][0]).toBe(0);
		expect(rows[1][0]).toBe(1);
		await db.close();
	});
});
