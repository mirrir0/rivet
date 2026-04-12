// Agent memory demo: a Pi agent with persistent memory across sessions.
//
// The agent has three memory tools:
//   agentos-memory remember --topic "color" --content "User's favorite color is blue"
//   agentos-memory recall --query "favorite color"
//   agentos-memory forget --id "mem-123"
//
// Memory is stored in the actor's SQLite database via FTS5 full-text search,
// persisting across actor sleep/wake cycles and sessions.

import { agentOs } from "rivetkit/agent-os";
import { setup } from "rivetkit";
import { ActorSearch } from "rivetkit/search";
import { hostTool, toolKit } from "@rivet-dev/agent-os-core";
import common from "@rivet-dev/agent-os-common";
import pi from "@rivet-dev/agent-os-pi";
import { z } from "zod";

// Captured during db migration. Host tool execute functions use this reference.
let search: ActorSearch | null = null;

const memoryToolkit = toolKit({
	name: "memory",
	description: "Store and recall facts across sessions.",
	tools: {
		remember: hostTool({
			description:
				"Store a fact for later recall. Use this whenever the user shares a preference, fact, or anything worth remembering.",
			inputSchema: z.object({
				topic: z
					.string()
					.describe("Short topic label (e.g. 'favorite-color', 'project', 'preference')"),
				content: z
					.string()
					.describe("The fact to remember in plain language"),
			}),
			execute: async (input) => {
				const id = `mem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
				await search!.upsert([
					{ id, text: { topic: input.topic, content: input.content } },
				]);
				return { id, stored: true };
			},
			examples: [
				{
					description: "Remember a user preference",
					input: { topic: "color", content: "User's favorite color is blue" },
				},
			],
		}),

		recall: hostTool({
			description:
				"Search stored memories by keyword. Use this to look up what you know about the user or a topic.",
			inputSchema: z.object({
				query: z
					.string()
					.describe("Search query (supports AND, OR, NOT, phrases, prefix*)"),
			}),
			execute: async (input) => {
				const results = await search!.text(input.query, { limit: 10 });
				if (results.count === 0) {
					return { found: 0, memories: [] };
				}
				return {
					found: results.count,
					memories: results.matches.map((m) => ({
						id: m.id,
						topic: m.text.topic,
						content: m.text.content,
					})),
				};
			},
			examples: [
				{
					description: "Recall facts about a topic",
					input: { query: "favorite color" },
				},
			],
		}),

		forget: hostTool({
			description: "Delete a specific memory by its ID.",
			inputSchema: z.object({
				id: z.string().describe("Memory ID (from recall results)"),
			}),
			execute: async (input) => {
				await search!.deleteByIds([input.id]);
				return { deleted: true };
			},
		}),
	},
});

const vm = agentOs({
	onDbMigrate: async (dbClient) => {
		search = new ActorSearch(dbClient, {
			text: { columns: ["topic", "content"] },
		});
		await search.initialize();
	},
	options: {
		software: [common, pi],
		toolKits: [memoryToolkit],
	},
});

export const registry = setup({ use: { vm } });
registry.start();
