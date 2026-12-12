import { createServer } from "node:http";
import { once } from "node:events";
import { EgressError } from "@eiaudit/security/destination";
import { serveNativeProxy } from "@eiaudit/security/native-proxy";
import { controlledFixtures, dynamicFinalUrl } from "@eiaudit/shared/controlled";

export const dynamicUrl = controlledFixtures.dynamic;
const publicOrigin = new URL(dynamicUrl).origin;
const assetOrigin = "http://ativos-eiaudit.example.org";
export const dynamicSocket = "/run/eiaudit/gateway.sock";

const pages = new Map([
  [dynamicFinalUrl, ["text/html; charset=utf-8", `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Fixture dinâmica</title>
<meta name="description" content="Página controlada para validar o gateway e a renderização.">
<link rel="stylesheet" href="${assetOrigin}/page.css"><script src="${assetOrigin}/render.js" defer></script>
</head><body><main><h1>Fixture dinâmica</h1><div id="result"></div></main></body></html>`]],
  [assetOrigin + "/page.css", ["text/css", "body{background:#f8f9f6;color:#202722;font:18px system-ui}main{margin:3rem auto;padding:1rem;max-width:38rem}h2{color:#235b49}"]],
  [assetOrigin + "/render.js", ["application/javascript", `fetch("${assetOrigin}/data.json").then(r=>r.json()).then(({title})=>{
    const heading=document.createElement("h2");
    heading.textContent=title;
    document.querySelector("#result").append(heading,document.createElement("button"));
  });`]],
  [assetOrigin + "/data.json", ["application/json", '{"title":"Renderização dinâmica confirmada"}']],
  [publicOrigin + "/robots.txt", ["text/plain", "User-agent: *\nAllow: /\n"]],
  [publicOrigin + "/sitemap.xml", ["application/xml", "<urlset></urlset>"]],
]);

export async function serveDynamicGateway() {
  let firstNavigation = true;
  const upstream = createServer((req, res) => {
    const input = `http://${req.headers.host}${req.url}`;
    const requestMethod = req.method;
    if (requestMethod !== "GET" && requestMethod !== "HEAD") return res.writeHead(405).end();
    if (input === dynamicUrl) return res.writeHead(302, { Location: dynamicFinalUrl }).end();
    const content = pages.get(input);
    if (!content) return res.writeHead(404).end();
    if (input === dynamicFinalUrl && req.method === "GET" && firstNavigation) {
      firstNavigation = false;
      console.info("DYNAMIC_DOCUMENT_SERVED");
    }
    const [type, body] = content;
    res.writeHead(200, {
      "Content-Type": type, "Content-Length": Buffer.byteLength(body),
      "Access-Control-Allow-Origin": publicOrigin,
      ...(type.startsWith("text/html") ? { "Content-Security-Policy":
        `default-src 'none'; script-src ${assetOrigin}; style-src ${assetOrigin}; connect-src ${assetOrigin}; form-action 'none'; frame-ancestors 'none'` } : {}),
    }).end(requestMethod === "HEAD" ? undefined : body);
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const address = upstream.address();
  if (!address || typeof address === "string") throw new Error("EXECUTOR_UNAVAILABLE");
  const close = () => { upstream.close(); upstream.closeAllConnections(); };
  try {
    const gateway = await serveNativeProxy(dynamicSocket, {
      async authorize(input) {
        if (input !== dynamicUrl && !pages.has(input)) throw new EgressError("DESTINATION");
        const url = new URL(input);
        return { url, hostname: url.hostname, address: "127.0.0.1", family: 4, port: address.port };
      },
      redirect(input, { status, headers }) {
        if (input === dynamicUrl && status === 302 && headers.location === dynamicFinalUrl) return dynamicFinalUrl;
        if (status >= 300 && status < 400) throw new EgressError("REDIRECT");
      },
    });
    return { close: async () => { close(); await gateway.close(); } };
  } catch (error) {
    close();
    throw error;
  }
}
