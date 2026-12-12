import { spawnSync } from "node:child_process";

const diagnostic = `
  import assert from "node:assert/strict";
  import { networkInterfaces } from "node:os";
  import { existsSync } from "node:fs";
  import { connect } from "node:net";
  assert.equal(process.getuid(), 10001);
  assert(Object.values(networkInterfaces()).flat().every(address => address.internal));
  assert(!existsSync("/var/run/docker.sock"));
  assert.equal(process.env.DATABASE_URL, undefined);
  const error = await new Promise(resolve => {
    const socket = connect({
      // TEST-NET-1, reserved for documentation. No route out of this namespace.
      host: "192.0.2.1", port: 80, signal: AbortSignal.timeout(1500),
    });
    socket.once("error", resolve);
    socket.once("connect", () => { socket.destroy(); resolve(null); });
  });
  assert.equal(error?.code, "ENETUNREACH");
  console.log("Sandbox de rede: somente loopback, conexão direta sem rota.");
`;
const { status, error } = spawnSync("docker", [
  "run", "--rm", "--pull=never", "--network=none", "--read-only", "--cap-drop=ALL",
  "--security-opt=no-new-privileges", "--user=10001:10001",
  "node:24-bookworm-slim", "node", "--input-type=module", "-e", diagnostic,
], { stdio: "inherit", timeout: 45_000 });
if (error) console.error(error.message);
process.exitCode = status ?? 1;
