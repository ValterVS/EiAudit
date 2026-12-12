import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import { pipeline } from "node:stream/promises";

/** Chromium needs an HTTP proxy address. The relay has no route except the Unix gateway. */
export async function relayProxy(socketPath: string) {
  const sockets = new Set<Socket>();
  const server = createServer((client) => {
    const upstream = connect(socketPath);
    sockets.add(client);
    sockets.add(upstream);
    const close = () => {
      sockets.delete(client);
      sockets.delete(upstream);
      client.destroy();
      upstream.destroy();
    };
    client.setTimeout(12_000, close);
    upstream.setTimeout(12_000, close);
    void Promise.all([pipeline(client, upstream), pipeline(upstream, client)]).catch(close).finally(close);
  });
  server.maxConnections = 12;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const endpoint = server.address();
  if (!endpoint || typeof endpoint === "string") throw new Error("EXECUTOR_UNAVAILABLE");
  return {
    proxy: `http://127.0.0.1:${endpoint.port}`,
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
