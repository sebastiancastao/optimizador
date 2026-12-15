import { createHash, timingSafeEqual } from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createServer } from "../../../../mcp/server";

// Remote MCP endpoint for Claude (custom connector): https://<host>/api/mcp/<token>.
// claude.ai connectors take either OAuth or no authentication, so the URL itself carries a long secret token.
// Only its SHA-256 is configured (PULSO_MCP_TOKEN_SHA256); a wrong or missing token looks like a missing page.
export const maxDuration = 60;

function authorized(token: string) {
  const expected = process.env.PULSO_MCP_TOKEN_SHA256;
  if (!expected || !/^[0-9a-f]{64}$/i.test(expected) || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) return false;
  return timingSafeEqual(createHash("sha256").update(token).digest(), Buffer.from(expected, "hex"));
}

async function handle(request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!authorized((await params).token)) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  // Stateless: a new server per request, answered as plain JSON, so it fits a serverless function.
  const server = createServer(process.env);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}

export { handle as DELETE, handle as GET, handle as POST };
