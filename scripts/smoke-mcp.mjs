// Start the built server as an MCP client would (a child process over stdio), list its tools, stop it.
// Proves dist/ runs and speaks MCP; touches nothing on the Mac.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const client = new Client({ name: "smoke", version: "0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: ["dist/bin.js", "serve"] }));
const { tools } = await client.listTools();
await client.close();
if (tools.length !== 10) {
  console.error(`smoke: expected 10 tools, got ${tools.length}`);
  process.exit(1);
}
console.log(`smoke: the server answers with ${tools.length} tools`);
