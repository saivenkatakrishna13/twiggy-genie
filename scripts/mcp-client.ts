import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

// Small local smoke client for the remote MCP endpoint. It needs a bearer
// token from POST /api/eval/token and never reads .env files or cookies.
async function main(): Promise<void> {
  const url = process.env.MCP_URL ?? "http://localhost:3000/mcp";
  const token = process.env.MCP_TOKEN;
  if (!token) {
    console.error("Set MCP_TOKEN to a bearer token from POST /api/eval/token.");
    process.exitCode = 1;
    return;
  }

  const endpoint = new URL(url);
  if (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname))) {
    throw new Error("Use HTTPS or local loopback.");
  }
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { redirect: "error", headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "twiggy-mcp-smoke", version: "0.1.0" });

  try {
    await client.connect(transport);
    const tools = await client.listTools();
    console.log(
      `Tools (${tools.tools.length}): ${tools.tools.map((tool) => tool.name).join(", ")}`,
    );
    const cart = await client.callTool({ name: "view_cart", arguments: {} });
    if (cart.isError) throw new Error("Cart lookup failed.");
    console.log("view_cart succeeded.");
  } catch {
    console.error("MCP smoke call failed.");
    process.exitCode = 1;
  } finally {
    await client.close().catch(() => {});
  }
}

void main().catch(() => {
  console.error("Check the MCP endpoint and credentials.");
  process.exitCode = 1;
});
