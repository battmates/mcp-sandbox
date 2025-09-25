import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

type Provider = "openai" | "anthropic";

type Interaction = {
  timestamp: string;
  type: "request" | "response" | "evaluation";
  provider: Provider | "evaluator";
  model: string;
  prompt: string;
  output: string;
};

const interactionLog: Interaction[] = [];

function timestamp(): string {
  return new Date().toISOString();
}

function assertEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set. Update your environment before calling this tool.`);
  }
  return value;
}

async function callOpenAI(params: {
  model?: string;
  prompt: string;
  system?: string;
  temperature?: number;
}): Promise<string> {
  const apiKey = assertEnv("OPENAI_API_KEY");
  const body = {
    model: params.model || process.env.OPENAI_MODEL || "gpt-4o-mini",
    messages: [
      ...(params.system ? [{ role: "system", content: params.system }] : []),
      { role: "user", content: params.prompt }
    ],
    temperature: params.temperature ?? 0.6
  };

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`OpenAI request failed (${response.status}): ${errorBody}`);
  }

  const data = await response.json();
  const choice = data.choices?.[0]?.message?.content;
  if (!choice) {
    throw new Error("OpenAI returned no content");
  }

  return Array.isArray(choice) ? choice.map((part: { text?: string }) => part.text ?? "").join("") : choice;
}

async function callAnthropic(params: {
  model?: string;
  prompt: string;
  system?: string;
  temperature?: number;
}): Promise<string> {
  const apiKey = assertEnv("ANTHROPIC_API_KEY");
  const body = {
    model: params.model || process.env.ANTHROPIC_MODEL || "claude-3-5-sonnet-20240620",
    max_tokens: Number(process.env.ANTHROPIC_MAX_TOKENS ?? 1024),
    temperature: params.temperature ?? 0.6,
    system: params.system,
    messages: [
      {
        role: "user",
        content: params.prompt
      }
    ]
  };

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Anthropic request failed (${response.status}): ${errorBody}`);
  }

  const data = await response.json();
  const textBlocks: Array<{ text?: string }> = data.content ?? [];
  const combined = textBlocks.map(block => block.text ?? "").join("");
  if (!combined) {
    throw new Error("Anthropic returned no content");
  }

  return combined;
}

const server = new McpServer({
  name: "multi-agent-router",
  version: "0.1.0"
});

const callModelInput = {
  provider: z.enum(["openai", "anthropic"]),
  model: z.string().optional(),
  system: z.string().optional(),
  prompt: z.string().min(1, "Provide a prompt for the model."),
  temperature: z.number().min(0).max(2).optional()
};
const callModelSchema = z.object(callModelInput);

server.registerTool(
  "call_model",
  {
    title: "Dispatch request to a foundation model",
    description: "Send instructions to OpenAI or Anthropic and return the raw response.",
    inputSchema: callModelInput
  },
  async (input) => {
    const params = callModelSchema.parse(input);
    interactionLog.push({
      timestamp: timestamp(),
      type: "request",
      provider: params.provider,
      model: params.model ?? "auto",
      prompt: params.prompt,
      output: ""
    });

    try {
      const output = params.provider === "openai"
        ? await callOpenAI(params)
        : await callAnthropic(params);

      interactionLog.push({
        timestamp: timestamp(),
        type: "response",
        provider: params.provider,
        model: params.model ?? "auto",
        prompt: params.prompt,
        output
      });

      return {
        content: [{ type: "text", text: output }]
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      interactionLog.push({
        timestamp: timestamp(),
        type: "response",
        provider: params.provider,
        model: params.model ?? "auto",
        prompt: params.prompt,
        output: `Error: ${message}`
      });

      return {
        content: [{
          type: "text",
          text: `Model call failed: ${message}\nCheck your API keys and network connectivity.`
        }]
      };
    }
  }
);

const evaluateInput = {
  response: z.string(),
  checklist: z.array(z.string()).default([]),
  rubric: z.string().optional()
};
const evaluateSchema = z.object(evaluateInput);

server.registerTool(
  "evaluate_output",
  {
    title: "Simple heuristic evaluator",
    description: "Score a model response against a checklist of expectations.",
    inputSchema: evaluateInput
  },
  async (input) => {
    const params = evaluateSchema.parse(input);
    const findings = params.checklist.map(item => ({
      item,
      satisfied: params.response.toLowerCase().includes(item.toLowerCase())
    }));

    const satisfiedCount = findings.filter(f => f.satisfied).length;
    const score = params.checklist.length === 0
      ? 1
      : satisfiedCount / params.checklist.length;

    const summaryLines = [
      `Score: ${(score * 100).toFixed(0)}% (${satisfiedCount}/${params.checklist.length})`,
      ...(params.rubric ? [`Rubric: ${params.rubric}`] : []),
      ...findings.map(f => `${f.satisfied ? "[OK]" : "[X]"} ${f.item}`)
    ];

    const output = summaryLines.join("\n");

    interactionLog.push({
      timestamp: timestamp(),
      type: "evaluation",
      provider: "evaluator",
      model: params.rubric ?? "heuristic",
      prompt: params.response,
      output
    });

    return {
      content: [{ type: "text", text: output }]
    };
  }
);

const listInteractionsInput = {
  limit: z.number().int().min(1).max(50).optional()
};
const listInteractionsSchema = z.object(listInteractionsInput);

server.registerTool(
  "list_interactions",
  {
    title: "List recent model interactions",
    description: "Return the recent request/response log for auditing.",
    inputSchema: listInteractionsInput
  },
  async (input) => {
    const { limit = 10 } = listInteractionsSchema.parse(input ?? {});
    const entries = interactionLog.slice(-limit);
    const text = entries
      .map(entry => `[${entry.timestamp}] ${entry.type.toUpperCase()} (${entry.provider}:${entry.model})\nPrompt: ${entry.prompt}\nOutput: ${entry.output}`)
      .join("\n\n");

    return {
      content: [{ type: "text", text: text || "No interactions recorded yet." }]
    };
  }
);

server.registerTool(
  "clear_interactions",
  {
    title: "Clear the interaction log",
    description: "Remove all cached interaction history.",
    inputSchema: { confirm: z.literal(true) }
  },
  async (input) => {
    z.object({ confirm: z.literal(true) }).parse(input);
    interactionLog.length = 0;
    return {
      content: [{ type: "text", text: "Interaction log cleared." }]
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("multi-agent MCP server ready");
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
