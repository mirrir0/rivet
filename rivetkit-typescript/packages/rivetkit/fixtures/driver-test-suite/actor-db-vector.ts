import { actor } from "rivetkit";
import { db } from "rivetkit/db";

export const dbVectorActor = actor({
	db: db({
		onMigrate: async (db) => {
			await db.execute(`
				CREATE TABLE IF NOT EXISTS items (
					id INTEGER PRIMARY KEY AUTOINCREMENT,
					embedding BLOB,
					label TEXT NOT NULL
				)
			`);
		},
	}),
	actions: {
		vectorVersion: async (c) => {
			const rows = await c.db.execute<{ version: string }>(
				"SELECT vector_version() as version",
			);
			return rows[0]?.version ?? null;
		},

		vectorBackend: async (c) => {
			const rows = await c.db.execute<{ backend: string }>(
				"SELECT vector_backend() as backend",
			);
			return rows[0]?.backend ?? null;
		},

		insertVector: async (c, label: string, vector: number[]) => {
			const json = JSON.stringify(vector);
			await c.db.execute(
				`INSERT INTO items (embedding, label) VALUES (vector_as_f32(?), ?)`,
				json,
				label,
			);
		},

		initVectorIndex: async (c, dimension: number, distance?: string) => {
			const opts = distance
				? `type=FLOAT32,dimension=${dimension},distance=${distance}`
				: `type=FLOAT32,dimension=${dimension}`;
			await c.db.execute(
				`SELECT vector_init('items', 'embedding', ?)`,
				opts,
			);
		},

		fullScanSearch: async (
			c,
			queryVector: number[],
			k: number,
		) => {
			const json = JSON.stringify(queryVector);
			const rows = await c.db.execute<{
				id: number;
				label: string;
				distance: number;
			}>(
				`SELECT i.id, i.label, v.distance
				 FROM items AS i
				 JOIN vector_full_scan('items', 'embedding', vector_as_f32(?), ?) AS v
				 ON i.id = v.rowid`,
				json,
				k,
			);
			return rows;
		},

		quantizeAndSearch: async (
			c,
			queryVector: number[],
			k: number,
		) => {
			await c.db.execute(
				`SELECT vector_quantize('items', 'embedding')`,
			);
			const json = JSON.stringify(queryVector);
			const rows = await c.db.execute<{
				id: number;
				label: string;
				distance: number;
			}>(
				`SELECT i.id, i.label, v.distance
				 FROM items AS i
				 JOIN vector_quantize_scan('items', 'embedding', vector_as_f32(?), ?) AS v
				 ON i.id = v.rowid`,
				json,
				k,
			);
			return rows;
		},

		getRowCount: async (c) => {
			const rows = await c.db.execute<{ count: number }>(
				"SELECT COUNT(*) as count FROM items",
			);
			return rows[0]?.count ?? 0;
		},
	},
});
