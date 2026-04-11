/**
 * Unified actor search API backed by sqlite-vec and FTS5.
 *
 * Provides `c.search` on the actor context with a single interface
 * for both vector similarity search and full-text search.
 *
 * Documents have one `id` and optionally carry `values` (vector),
 * `metadata` (JSON), and `text` (FTS5-indexed columns).
 */

import type { RawAccess } from "../db/config";
import type {
	SearchConfig,
	SearchDocument,
	SearchMatch,
	SearchResult,
	SearchQueryOptions,
	SearchMutation,
	SearchTextMatch,
	SearchTextResult,
	SearchTextOptions,
	VectorDistanceMetric,
	VectorMetadata,
} from "./types";

export type {
	SearchConfig,
	SearchDocument,
	SearchMatch,
	SearchResult,
	SearchQueryOptions,
	SearchMutation,
	SearchTextMatch,
	SearchTextResult,
	SearchTextOptions,
	VectorDistanceMetric,
	VectorMetadata,
} from "./types";

/**
 * Unified search API exposed as `c.search` on the actor context.
 */
export class ActorSearch {
	#db: RawAccess;
	#config: SearchConfig;
	#initialized = false;

	constructor(db: RawAccess, config: SearchConfig) {
		this.#db = db;
		this.#config = config;
	}

	/** Initialize search tables. Called during actor setup. */
	async initialize(): Promise<void> {
		if (this.#initialized) return;

		// Metadata/docs table for unified ID tracking.
		await this.#db.execute(`
			CREATE TABLE IF NOT EXISTS _search_docs (
				id TEXT PRIMARY KEY,
				metadata TEXT
			)
		`);

		// sqlite-vec: vec0 virtual table for vector storage and KNN.
		if (this.#config.vector) {
			const dim = this.#config.vector.dimensions;
			await this.#db.execute(
				`CREATE VIRTUAL TABLE IF NOT EXISTS _search_vectors USING vec0(embedding float[${dim}])`,
			);
		}

		// FTS5 virtual table for full-text search.
		if (this.#config.text) {
			const cols = this.#config.text.columns.join(", ");
			await this.#db.execute(
				`CREATE VIRTUAL TABLE IF NOT EXISTS _search_fts USING fts5(id UNINDEXED, ${cols})`,
			);
		}

		this.#initialized = true;
	}

	// -- Unified insert/upsert/delete --

	/**
	 * Upsert documents. Inserts new documents and replaces existing ones.
	 */
	async upsert(docs: SearchDocument[]): Promise<SearchMutation> {
		const ids: string[] = [];
		for (const doc of docs) {
			const meta = doc.metadata ? JSON.stringify(doc.metadata) : null;
			await this.#db.execute(
				"INSERT OR REPLACE INTO _search_docs (id, metadata) VALUES (?, ?)",
				doc.id,
				meta,
			);

			if (doc.values) {
				this.#requireVector();
				const json = JSON.stringify(doc.values);
				// vec0 uses rowid-based addressing. Use a deterministic rowid
				// derived from the docs table rowid for consistency.
				// First delete any existing vector for this id.
				const existing = await this.#db.execute<{ rowid: number }>(
					"SELECT rowid FROM _search_vectors WHERE rowid IN (SELECT rowid FROM _search_docs WHERE id = ?)",
					doc.id,
				);
				if (existing.length > 0) {
					await this.#db.execute(
						"DELETE FROM _search_vectors WHERE rowid = ?",
						existing[0].rowid,
					);
				}
				// Get the docs rowid for this id.
				const docRow = await this.#db.execute<{ rowid: number }>(
					"SELECT rowid FROM _search_docs WHERE id = ?",
					doc.id,
				);
				if (docRow.length > 0) {
					await this.#db.execute(
						"INSERT INTO _search_vectors (rowid, embedding) VALUES (?, ?)",
						docRow[0].rowid,
						json,
					);
				}
			}

			if (doc.text) {
				this.#requireText();
				const columns = this.#config.text!.columns;
				await this.#db.execute(
					"DELETE FROM _search_fts WHERE id = ?",
					doc.id,
				);
				const placeholders = columns.map(() => "?").join(", ");
				const values = columns.map((col) => doc.text![col] ?? "");
				await this.#db.execute(
					`INSERT INTO _search_fts (id, ${columns.join(", ")}) VALUES (?, ${placeholders})`,
					doc.id,
					...values,
				);
			}

			ids.push(doc.id);
		}
		return { ids, count: ids.length };
	}

	/**
	 * Insert documents. Throws if a document with the same ID already exists.
	 */
	async insert(docs: SearchDocument[]): Promise<SearchMutation> {
		const ids: string[] = [];
		for (const doc of docs) {
			const meta = doc.metadata ? JSON.stringify(doc.metadata) : null;
			await this.#db.execute(
				"INSERT INTO _search_docs (id, metadata) VALUES (?, ?)",
				doc.id,
				meta,
			);

			if (doc.values) {
				this.#requireVector();
				const json = JSON.stringify(doc.values);
				const docRow = await this.#db.execute<{ rowid: number }>(
					"SELECT rowid FROM _search_docs WHERE id = ?",
					doc.id,
				);
				if (docRow.length > 0) {
					await this.#db.execute(
						"INSERT INTO _search_vectors (rowid, embedding) VALUES (?, ?)",
						docRow[0].rowid,
						json,
					);
				}
			}

			if (doc.text) {
				this.#requireText();
				const columns = this.#config.text!.columns;
				const placeholders = columns.map(() => "?").join(", ");
				const values = columns.map((col) => doc.text![col] ?? "");
				await this.#db.execute(
					`INSERT INTO _search_fts (id, ${columns.join(", ")}) VALUES (?, ${placeholders})`,
					doc.id,
					...values,
				);
			}

			ids.push(doc.id);
		}
		return { ids, count: ids.length };
	}

	/**
	 * Delete documents by their IDs.
	 */
	async deleteByIds(ids: string[]): Promise<SearchMutation> {
		if (ids.length === 0) return { ids: [], count: 0 };

		// Get rowids for vec0 deletion before removing from docs.
		if (this.#config.vector) {
			const placeholders = ids.map(() => "?").join(", ");
			const docRows = await this.#db.execute<{ rowid: number }>(
				`SELECT rowid FROM _search_docs WHERE id IN (${placeholders})`,
				...ids,
			);
			for (const row of docRows) {
				await this.#db.execute(
					"DELETE FROM _search_vectors WHERE rowid = ?",
					row.rowid,
				);
			}
		}

		const placeholders = ids.map(() => "?").join(", ");

		if (this.#config.text) {
			await this.#db.execute(
				`DELETE FROM _search_fts WHERE id IN (${placeholders})`,
				...ids,
			);
		}

		await this.#db.execute(
			`DELETE FROM _search_docs WHERE id IN (${placeholders})`,
			...ids,
		);

		return { ids: [...ids], count: ids.length };
	}

	// -- Vector similarity search --

	/**
	 * Query for similar vectors using vec0 KNN.
	 */
	async query(
		vector: number[],
		options?: SearchQueryOptions,
	): Promise<SearchResult> {
		this.#requireVector();
		const topK = options?.topK ?? 5;
		const returnMetadata = options?.returnMetadata ?? false;
		const returnText = options?.returnText ?? false;
		const json = JSON.stringify(vector);

		// vec0 KNN query returns rowid + distance.
		// Join with _search_docs to get the string id and metadata.
		const rows = await this.#db.execute<{
			id: string;
			distance: number;
			metadata: string | null;
		}>(
			`SELECT d.id, v.distance, d.metadata
			 FROM _search_vectors AS v
			 JOIN _search_docs AS d ON d.rowid = v.rowid
			 WHERE v.embedding MATCH ?
			   AND v.k = ?
			 ORDER BY v.distance`,
			json,
			topK,
		);

		const metric = this.#config.vector?.metric ?? "l2";
		const invertScore = metric === "cosine" || metric === "dot";

		const matches: SearchMatch[] = [];
		for (const row of rows) {
			const match: SearchMatch = {
				id: row.id,
				score: invertScore ? 1 - row.distance : row.distance,
			};
			if (returnMetadata && row.metadata) {
				match.metadata = JSON.parse(row.metadata) as VectorMetadata;
			}
			if (returnText && this.#config.text) {
				const textRows = await this.#db.execute<Record<string, unknown>>(
					"SELECT * FROM _search_fts WHERE id = ?",
					row.id,
				);
				if (textRows.length > 0) {
					const text: Record<string, string> = {};
					for (const col of this.#config.text.columns) {
						text[col] = String(textRows[0][col] ?? "");
					}
					match.text = text;
				}
			}
			matches.push(match);
		}

		return { count: matches.length, matches };
	}

	// -- Full-text search --

	/**
	 * Full-text search using FTS5 MATCH syntax.
	 */
	async text(
		query: string,
		options?: SearchTextOptions,
	): Promise<SearchTextResult> {
		this.#requireText();
		const limit = options?.limit ?? 10;
		const highlight = options?.highlight;
		const columns = this.#config.text!.columns;

		const selectParts: string[] = ["_search_fts.id"];
		for (const col of columns) {
			selectParts.push(col);
		}
		selectParts.push("bm25(_search_fts) AS rank");

		if (highlight) {
			const before = highlight.before ?? "<b>";
			const after = highlight.after ?? "</b>";
			const highlightCols = highlight.columns ?? columns;
			for (let i = 0; i < columns.length; i++) {
				if (highlightCols.includes(columns[i])) {
					selectParts.push(
						`highlight(_search_fts, ${i + 1}, '${before}', '${after}') AS _hl_${columns[i]}`,
					);
				}
			}
		}

		const rows = await this.#db.execute<Record<string, unknown>>(
			`SELECT ${selectParts.join(", ")} FROM _search_fts WHERE _search_fts MATCH ? ORDER BY rank LIMIT ?`,
			query,
			limit,
		);

		const matches: SearchTextMatch[] = rows.map((row) => {
			const text: Record<string, string> = {};
			for (const col of columns) {
				text[col] = String(row[col] ?? "");
			}

			const match: SearchTextMatch = {
				id: String(row.id),
				text,
				rank: Number(row.rank),
			};

			if (highlight) {
				match.highlights = {};
				for (const col of columns) {
					const hlKey = `_hl_${col}`;
					if (hlKey in row) {
						match.highlights[col] = String(row[hlKey]);
					}
				}
			}

			return match;
		});

		return { count: matches.length, matches };
	}

	// -- Retrieve by IDs --

	/**
	 * Retrieve documents by their IDs.
	 */
	async getByIds(ids: string[]): Promise<SearchDocument[]> {
		if (ids.length === 0) return [];

		const placeholders = ids.map(() => "?").join(", ");
		const rows = await this.#db.execute<{
			id: string;
			metadata: string | null;
		}>(
			`SELECT id, metadata FROM _search_docs WHERE id IN (${placeholders})`,
			...ids,
		);

		const docs: SearchDocument[] = [];
		for (const row of rows) {
			const doc: SearchDocument = {
				id: row.id,
				metadata: row.metadata
					? (JSON.parse(row.metadata) as VectorMetadata)
					: undefined,
			};

			if (this.#config.text) {
				const textRows = await this.#db.execute<Record<string, unknown>>(
					"SELECT * FROM _search_fts WHERE id = ?",
					row.id,
				);
				if (textRows.length > 0) {
					doc.text = {};
					for (const col of this.#config.text.columns) {
						doc.text[col] = String(textRows[0][col] ?? "");
					}
				}
			}

			docs.push(doc);
		}

		return docs;
	}

	// -- Guards --

	#requireVector(): void {
		if (!this.#config.vector) {
			throw new Error(
				"Vector search is not configured. Pass `vector: { dimensions, metric }` to search().",
			);
		}
	}

	#requireText(): void {
		if (!this.#config.text) {
			throw new Error(
				"Text search is not configured. Pass `text: { columns }` to search().",
			);
		}
	}
}

/**
 * Factory function to create a search configuration for an actor.
 *
 * @example
 * ```ts
 * // Vector + FTS5
 * search({
 *   vector: { dimensions: 768, metric: "cosine" },
 *   text: { columns: ["title", "body"] },
 * })
 *
 * // Vector only
 * search({ vector: { dimensions: 768 } })
 *
 * // FTS5 only
 * search({ text: { columns: ["content"] } })
 * ```
 */
export function search(config: SearchConfig = {}): SearchConfig {
	if (config.vector) {
		const { dimensions, metric } = config.vector;
		if (!Number.isInteger(dimensions) || dimensions < 1) {
			throw new Error(
				`search: vector.dimensions must be a positive integer, got ${dimensions}`,
			);
		}
		config = {
			...config,
			vector: { dimensions, metric: metric ?? "l2" },
		};
	}
	if (config.text) {
		if (!config.text.columns.length) {
			throw new Error("search: text.columns must have at least one column.");
		}
	}
	return config;
}
