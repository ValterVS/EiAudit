import { createServer, type RequestListener } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { createSecureContext } from "node:tls";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { EgressError } from "@eiaudit/security/destination";
import { redirectTarget } from "@eiaudit/security/gateway";
import { serveInspectionProxy } from "@eiaudit/security/inspection-proxy";
import { serveNativeProxy } from "@eiaudit/security/native-proxy";
import { controlledFixtures, fixtureFinalUrl } from "@eiaudit/shared/controlled";
import { issueLabCertificates } from "./lab-certificates.ts";

export const dynamicSocket = "/run/eiaudit/gateway.sock";
export const fixtureCAPath = "/run/eiaudit/fixture-ca.pem";

export async function serveDynamicGateway(secure = false) {
  const fixture = secure ? "https_dynamic" : "dynamic";
  const dynamicUrl = controlledFixtures[fixture];
  const finalUrl = fixtureFinalUrl(fixture);
  const { origin, protocol, hostname } = new URL(dynamicUrl);
  const assetHostname = "ativos-eiaudit.example.org";
  const assetOrigin = `${protocol}//${assetHostname}`;
  const pages = new Map([
    [finalUrl, ["text/html; charset=utf-8", `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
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
    [origin + "/robots.txt", ["text/plain", "User-agent: *\nAllow: /\n"]],
    [origin + "/sitemap.xml", ["application/xml", "<urlset></urlset>"]],
  ]);
  let firstNavigation = true;
  const serve: RequestListener = (request, response) => {
    const input = `${protocol}//${request.headers.host}${request.url}`;
    const method = request.method;
    if (method !== "GET" && method !== "HEAD") return response.writeHead(405).end();
    if (input === dynamicUrl) return response.writeHead(302, { Location: finalUrl }).end();
    const content = pages.get(input);
    if (!content) return response.writeHead(404).end();
    if (input === finalUrl && method === "GET" && firstNavigation) {
      firstNavigation = false;
      console.info("DYNAMIC_DOCUMENT_SERVED");
    }
    const [type, body] = content;
    response.writeHead(200, {
      "Content-Type": type, "Content-Length": Buffer.byteLength(body),
      "Access-Control-Allow-Origin": origin,
      ...(type.startsWith("text/html") ? { "Content-Security-Policy":
        `default-src 'none'; script-src ${assetOrigin}; style-src ${assetOrigin}; connect-src ${assetOrigin}; frame-ancestors 'none'` +
        (secure ? "" : "; form-action 'none'") } : {}),
    }).end(method === "HEAD" ? undefined : body);
  };
  const upstreamKeys = secure ? await issueLabCertificates([hostname, assetHostname]) : undefined;
  const upstream = upstreamKeys ? createTlsServer({
    key: upstreamKeys.sites[0].key, cert: upstreamKeys.sites[0].cert,
    SNICallback(name, callback) {
      const site = upstreamKeys.sites.find((site) => site.hostname === name);
      if (!site) callback(new EgressError("DESTINATION"));
      else callback(null, createSecureContext(site));
    },
  }, serve) : createServer(serve);
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const address = upstream.address();
  if (!address || typeof address === "string") throw new Error("EXECUTOR_UNAVAILABLE");
  const upstreamPort = address.port;
  const close = () => { upstream.close(); upstream.closeAllConnections(); };
  function authorize(input: string) {
    if (input !== dynamicUrl && !pages.has(input)) throw new EgressError("DESTINATION");
    const url = new URL(input);
    return { url, hostname: url.hostname, address: "127.0.0.1", family: 4 as const, port: upstreamPort };
  }
  try {
    if (upstreamKeys) {
      const browserKeys = await issueLabCertificates([hostname, assetHostname]);
      await writeFile(fixtureCAPath, browserKeys.ca, { flag: "wx", mode: 0o400 });
      const gateway = await serveInspectionProxy(dynamicSocket, {
        sites: browserKeys.sites, upstreamCa: upstreamKeys.ca,
        async authorize(input, usage) {
          if (usage === "document" && input !== dynamicUrl && input !== finalUrl) throw new EgressError("DESTINATION");
          return authorize(input);
        },
      });
      return { close: async () => { close(); await gateway.close(); } };
    }
    const gateway = await serveNativeProxy(dynamicSocket, {
      async authorize(input) { return authorize(input); },
      redirect(input, response) {
        const redirect = redirectTarget(input, response);
        if (input === dynamicUrl && redirect === finalUrl) return finalUrl;
        if (response.status >= 300 && response.status < 400) throw new EgressError("REDIRECT");
      },
    });
    return { close: async () => { close(); await gateway.close(); } };
  } catch (error) {
    close();
    throw error;
  }
}
