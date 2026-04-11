/**
 * Types for the unified actor search API (`c.search`).
 *
 * Supports both vector similarity search (sqlite-vector) and
 * full-text search (FTS5) through a single interface.
 */

/** Supported distance metrics for vector similarity search. */
export type VectorDistanceMetric =
	| "cosine"
	| "l2"
	| "dot"
	| "l1"
	| "hamming";

/** Metadata values that can be associated with a vector. */
export type VectorMetadataValue = string | number | boolean | string[];

/** Metadata record associated with a vector. */
export type VectorMetadata = Record<string, VectorMetadataValue>;

/**
 * A document to insert or upsert. All fields are optional except `id`.
 * Include `values` for vector search, `text` for FTS5, or both.
 */
export interface SearchDocument {
	/** Unique identifier for this document. */
	id: string;
	/** Vector embedding values. Required if vector search is configured. */
	values?: number[];
	/** Optional metadata associated with the vector. */
	metadata?: VectorMetadata;
	/** Text columns for FTS5 indexing. Keys are column names, values are text content. */
	text?: Record<string, string>;
}

/** A matched document returned from a vector query. */
export interface SearchMatch {
	/** The ID of the matched document. */
	id: string;
	/** Similarity score. Higher is more similar for cosine/dot; lower is more similar for L2/L1. */
	score: number;
	/** The vector values, if `returnValues` was set. */
	values?: number[];
	/** The metadata, if `returnMetadata` was set. */
	metadata?: VectorMetadata;
	/** The text columns, if `returnText` was set and text was indexed. */
	text?: Record<string, string>;
}

/** Result of a vector similarity query. */
export interface SearchResult {
	/** Number of matches returned. */
	count: number;
	/** The matched documents, sorted by score. */
	matches: SearchMatch[];
}

/** Options for configuring a vector query. */
export interface SearchQueryOptions {
	/** Maximum number of results to return. Defaults to 5. */
	topK?: number;
	/** Whether to include vector values in results. Defaults to false. */
	returnValues?: boolean;
	/** Whether to include metadata in results. Defaults to false. */
	returnMetadata?: boolean;
	/** Whether to include text columns in results. Defaults to false. */
	returnText?: boolean;
}

/** Result of a mutation operation (insert, upsert, delete). */
export interface SearchMutation {
	/** IDs of documents that were processed. */
	ids: string[];
	/** Total count of processed documents. */
	count: number;
}

/** Options for a full-text search query. */
export interface SearchTextOptions {
	/** Maximum number of results to return. Defaults to 10. */
	limit?: number;
	/** Highlight configuration for matched terms. */
	highlight?: {
		columns?: string[];
		before?: string;
		after?: string;
	};
}

/** A matched document from a full-text search. */
export interface SearchTextMatch {
	/** The document ID (maps to _vectors.id if both vector and text are used). */
	id: string;
	/** The matched text column values. */
	text: Record<string, string>;
	/** BM25 relevance score. Lower (more negative) is more relevant. */
	rank: number;
	/** Highlighted snippets, if highlight options were provided. */
	highlights?: Record<string, string>;
}

/** Result of a full-text search query. */
export interface SearchTextResult {
	/** Number of matches returned. */
	count: number;
	/** The matched documents. */
	matches: SearchTextMatch[];
}

/** Vector configuration for the search() factory. */
export interface SearchVectorConfig {
	/** Number of dimensions for each vector. */
	dimensions: number;
	/** Distance metric used for similarity search. Defaults to "l2". */
	metric?: VectorDistanceMetric;
}

/** Text search configuration for the search() factory. */
export interface SearchTextConfig {
	/** Column names to index for full-text search. */
	columns: string[];
}

/** Configuration for the search() factory function. */
export interface SearchConfig {
	/** Optional vector search configuration. */
	vector?: SearchVectorConfig;
	/** Optional text search configuration. Columns to FTS5-index. */
	text?: SearchTextConfig;
}
