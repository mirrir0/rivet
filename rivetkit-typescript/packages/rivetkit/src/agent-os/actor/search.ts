import type { AgentOsActorConfig } from "../config";
import type { AgentOsActionContext } from "../types";
import {
	ActorSearch,
	type SearchConfig,
	type SearchDocument,
	type SearchMutation,
	type SearchResult,
	type SearchQueryOptions,
	type SearchTextResult,
	type SearchTextOptions,
} from "@/vectors/mod";

async function getSearch<TConnParams>(
	c: AgentOsActionContext<TConnParams>,
	searchConfig: SearchConfig,
): Promise<ActorSearch> {
	const instance = new ActorSearch(c.db, searchConfig);
	await instance.initialize();
	return instance;
}

export function buildSearchActions<TConnParams>(
	config: AgentOsActorConfig<TConnParams>,
) {
	const searchConfig: SearchConfig = config.search ?? {};

	return {
		searchUpsert: async (
			c: AgentOsActionContext<TConnParams>,
			docs: SearchDocument[],
		): Promise<SearchMutation> => {
			const search = await getSearch(c, searchConfig);
			return search.upsert(docs);
		},

		searchInsert: async (
			c: AgentOsActionContext<TConnParams>,
			docs: SearchDocument[],
		): Promise<SearchMutation> => {
			const search = await getSearch(c, searchConfig);
			return search.insert(docs);
		},

		searchQuery: async (
			c: AgentOsActionContext<TConnParams>,
			vector: number[],
			options?: SearchQueryOptions,
		): Promise<SearchResult> => {
			const search = await getSearch(c, searchConfig);
			return search.query(vector, options);
		},

		searchText: async (
			c: AgentOsActionContext<TConnParams>,
			query: string,
			options?: SearchTextOptions,
		): Promise<SearchTextResult> => {
			const search = await getSearch(c, searchConfig);
			return search.text(query, options);
		},

		searchGetByIds: async (
			c: AgentOsActionContext<TConnParams>,
			ids: string[],
		): Promise<SearchDocument[]> => {
			const search = await getSearch(c, searchConfig);
			return search.getByIds(ids);
		},

		searchDeleteByIds: async (
			c: AgentOsActionContext<TConnParams>,
			ids: string[],
		): Promise<SearchMutation> => {
			const search = await getSearch(c, searchConfig);
			return search.deleteByIds(ids);
		},
	};
}
