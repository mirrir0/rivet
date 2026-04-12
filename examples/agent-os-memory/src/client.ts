// Agent memory demo client.
//
// This client creates a Pi agent session via OpenRouter (Qwen 3.5) and
// demonstrates persistent memory across prompts. The agent uses the
// memory toolkit to store and recall facts.
//
// Usage:
//   OPENROUTER_API_KEY=your-key npx tsx src/client.ts

import { createClient } from "rivetkit/client";
import type { registry } from "./server.ts";

const client = createClient<typeof registry>("http://localhost:6420");
const agent = client.vm.getOrCreate(["memory-agent"]);

// Stream agent events to console.
agent.on("sessionEvent", (data) => {
	const event = data.event as Record<string, unknown>;
	if (event.method === "session/update") {
		const update = (event.params as Record<string, unknown>)?.update as Record<string, unknown>;
		if (update?.text) {
			process.stdout.write(String(update.text));
		}
	}
});

// Create a Pi session using OpenRouter with Qwen 3.5.
const session = (await agent.createSession("pi", {
	env: {
		ANTHROPIC_API_KEY: process.env.OPENROUTER_API_KEY!,
		ANTHROPIC_BASE_URL: "https://openrouter.ai/api/v1",
		ANTHROPIC_MODEL: "qwen/qwen3.5",
	},
})) as { sessionId: string };

console.log("Session created:", session.sessionId);
console.log("\n--- Teaching the agent some facts ---\n");

await agent.sendPrompt(
	session.sessionId,
	"Please remember these facts about me:\n" +
		"1. My favorite color is blue\n" +
		"2. I'm working on a project called Rivet\n" +
		"3. I prefer TypeScript over JavaScript\n" +
		"4. My cat's name is Luna",
);

console.log("\n\n--- Asking the agent to recall ---\n");

await agent.sendPrompt(
	session.sessionId,
	"What do you remember about me? Use the memory recall tool to check.",
);

console.log("\n\n--- Asking a specific question ---\n");

await agent.sendPrompt(
	session.sessionId,
	"What's my cat's name? Check your memory.",
);

console.log("\n");
