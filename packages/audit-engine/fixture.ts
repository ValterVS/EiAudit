import { createServer } from "node:http";
import type { Fixture } from "@eiaudit/shared/controlled";

const palette = "#235b49";
const illustration = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 160"><rect width="320" height="160" fill="#e8efe9"/><path fill="none" stroke="#235b49" stroke-width="8" d="M30 120 90 80l45 22 67-73 75 48"/></svg>';
const baseline = `<!doctype html><html lang="pt-BR"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>EiAudit • Página de teste</title><meta name="description" content="Página controlada para validação do motor do EiAudit.">
<link rel="canonical" href="/"><meta property="og:title" content="EiAudit • Página de teste">
<meta name="twitter:card" content="summary">
<style>body{margin:0;background:#f8f9f6;color:#202722;font:18px system-ui} main{max-width:650px;margin:60px auto;padding:24px} img{width:100%;max-width:320px;height:auto} a{color:${palette}}</style>
</head><body><main><h1>Página de teste do EiAudit</h1><p>Um documento controlado para medir o comportamento do navegador.</p>
<img src="/grafico.svg" alt="Linha ilustrativa em ascensão" width="320" height="160"><h2>Sobre esta medição</h2>
<p><a href="#detalhes">Ver detalhes</a></p><p id="detalhes">A coleta funciona em uma rede isolada.</p></main></body></html>`;
const issues = `<!doctype html><html><head><meta charset="utf-8">
<style>body{margin:0;font:16px system-ui;color:#ccc;background:white}section{min-width:1600px;padding:24px}img{display:block;width:320px}input{margin:20px}</style>
</head><body><main><section><h2>Página de teste com problemas</h2>
<p>Esta página tem problemas conhecidos para avaliar a cobertura do motor.</p>
<img src="/grafico.svg"><input type="text"><button></button>
</section></main></body></html>`;

export const fixturePaths = new Set(["/", "/problemas", "/grafico.svg", "/robots.txt", "/sitemap.xml", "/favicon.ico"]);
const responseHeaders = {
  "Content-Security-Policy": "default-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};
export const fixtureLimits = { requests: 120, bytes: 4 * 1024 * 1024 };
export const fixturePath = (fixture: Fixture) => fixture === "baseline" ? "/" : "/problemas";

export async function serveFixture() {
  let requests = 0;
  let responseBytes = 0;
  let limited = false;
  const server = createServer({ requestTimeout: 5_000, headersTimeout: 4_000, maxHeaderSize: 8192 }, (req, res) => {
    requests++;
    if (requests > fixtureLimits.requests) {
      limited = true;
      res.writeHead(429).end();
      return;
    }
    if (!req.url || !fixturePaths.has(req.url) || !["GET", "HEAD"].includes(req.method ?? "")) {
      res.writeHead(404).end();
      return;
    }

    let body = "";
    let media = "text/html; charset=utf-8";
    switch (req.url) {
      case "/grafico.svg": body = illustration; media = "image/svg+xml"; break;
      case "/robots.txt": body = "User-agent: *\nAllow: /\nSitemap: /sitemap.xml\n"; media = "text/plain"; break;
      case "/sitemap.xml":
        body = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://eiaudit-demo.example.org/</loc></url></urlset>';
        media = "application/xml";
        break;
      case "/favicon.ico": res.writeHead(204).end(); return;
      case "/problemas": body = issues; break;
      default: body = baseline;
    }

    const size = Buffer.byteLength(body);
    if (responseBytes + size > fixtureLimits.bytes) {
      limited = true;
      res.writeHead(429).end();
      return;
    }
    const headers = req.url === "/problemas" ? { "X-Robots-Tag": "noindex" } : responseHeaders;
    res.writeHead(200, { ...headers, "Content-Type": media, "Content-Length": size });
    if (req.method === "HEAD") res.end();
    else {
      responseBytes += size;
      res.end(body);
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("FIXTURE_UNAVAILABLE");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    counts: () => ({ requests, responseBytes, limited }),
    close: () => { server.close(); server.closeAllConnections(); },
  };
}

export function isFixtureRequest(origin: string, input: string, method: string) {
  if (method !== "GET" && method !== "HEAD") return false;
  const url = URL.parse(input);
  return Boolean(url && url.origin === origin && !url.username && !url.password && !url.search && fixturePaths.has(url.pathname));
}
