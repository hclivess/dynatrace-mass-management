// Serves the mock Dynatrace over HTTP with CORS, Managed-style at
// http://localhost:<port>/e/{production,staging,development}. Platform paths (/e/<env>/platform/…)
// answer without CORS, so a browser needs scripts/platform-proxy.mjs, as with Dynatrace.
//
//   node mock/server.mjs [port]

import { createServer } from "node:http";
import { createMock } from "./dynatrace.mjs";

const PORT = Number(process.argv[2] ?? process.env.MOCK_PORT ?? 8787);
const handle = createMock();

createServer((req, res) => {
  const origin = req.headers.origin ?? "*";
  // Like *.apps.dynatrace.com: the platform domain refuses cross-site browser requests (preflight 403).
  const platform = /^\/e\/[^/]+\/platform\//.test(req.url ?? "");
  if (req.method === "OPTIONS" && platform) {
    res.writeHead(403, { Vary: "Origin,Access-Control-Request-Method,Access-Control-Request-Headers" });
    return res.end();
  }
  if (req.method === "OPTIONS") {
    res.writeHead(200, {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, DELETE, PUT",
      "Access-Control-Allow-Headers": "*",
      "Access-Control-Max-Age": "60",
      Vary: "Origin",
    });
    return res.end();
  }
  let data = "";
  req.on("data", (chunk) => (data += chunk));
  req.on("end", () => {
    let body;
    try {
      body = data ? JSON.parse(data) : undefined;
    } catch {
      body = undefined;
    }
    const result = handle(req.method, req.url, req.headers.authorization, body, req.headers.accept);
    const cors = platform ? {} : { "Access-Control-Allow-Origin": origin, "Access-Control-Expose-Headers": "*" };
    res.writeHead(result.status, { "Content-Type": result.type ?? "application/json", ...cors, Vary: "Origin" });
    res.end(result.body === undefined ? "" : result.type ? Buffer.from(result.body) : JSON.stringify(result.body));
  });
}).listen(PORT, () => console.log(`Mock Dynatrace on http://localhost:${PORT}/e/{production,staging,development}`));
