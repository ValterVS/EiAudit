import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const options = { timeout: 6_000, maxBuffer: 32_768 };

export async function issueLabCertificates(hostnames: readonly string[]) {
  if (hostnames.length === 0 || hostnames.length > 4 ||
    hostnames.some((host) => !/^[a-z0-9]+(?:[.-][a-z0-9]+)+$/.test(host))) throw new Error("POLICY_BLOCKED");
  const path = await mkdtemp("/tmp/eiaudit-lab-ca-");
  const file = (name: string) => join(path, name);
  const openssl = (...args: string[]) => run("openssl", args, options);
  try {
    await openssl("req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-noenc",
      "-days", "1", "-subj", "/CN=EiAudit Fixture CA", "-addext", "basicConstraints=critical,CA:TRUE,pathlen:0",
      "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-keyout", file("ca.key"), "-out", file("ca.pem"));
    const sites = [];
    for (const hostname of hostnames) {
      await writeFile(file("extensions"), `basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:${hostname}\n`);
      await openssl("req", "-new", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-noenc",
        "-subj", `/CN=${hostname}`, "-keyout", file("site.key"), "-out", file("site.csr"));
      await openssl("x509", "-req", "-in", file("site.csr"), "-CA", file("ca.pem"), "-CAkey", file("ca.key"),
        "-CAcreateserial", "-days", "1", "-extfile", file("extensions"), "-out", file("site.pem"));
      const [cert, key] = await Promise.all([readFile(file("site.pem")), readFile(file("site.key"))]);
      sites.push({ hostname, cert, key });
    }
    return { ca: await readFile(file("ca.pem")), sites };
  } finally {
    await rm(path, { recursive: true, force: true });
  }
}

export async function trustIsolatedFixtureCA(certificate: string) {
  if (process.getuid?.() !== 10001 || process.env.HOME !== "/tmp") throw new Error("POLICY_BLOCKED");
  const directory = "/tmp/.pki/nssdb";
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await run("certutil", ["-N", "--empty-password", "-d", `sql:${directory}`], options);
  await run("certutil", ["-A", "-d", `sql:${directory}`, "-n", "EiAudit Fixture CA", "-t", "C,,", "-i", certificate], options);
}
