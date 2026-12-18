import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { auditErrorCodeSchema, type AuditErrorCode } from "@eiaudit/shared";
import { auditTimeoutSeconds, executionSchema, fixtureSchema, maxExecutorBytes, type Fixture } from "@eiaudit/shared/controlled";

const docker = promisify(execFile);
const proxies = ["HTTP_PROXY", "HTTPS_PROXY", "FTP_PROXY", "ALL_PROXY", "NO_PROXY"];
const imageTag = "eiaudit-executor:local";
const labImageTag = "eiaudit-fixture-lab:local";
const seccompProfile = fileURLToPath(new URL("./chromium-seccomp.json", import.meta.url));
const dynamicLabel = "eiaudit.dynamic=true";

export class ExecutorError extends Error {
  constructor(readonly code: AuditErrorCode) {
    super(code);
  }
}

function readProtocol(stdout: string) {
  try {
    return JSON.parse(stdout) as unknown;
  } catch {
    return undefined;
  }
}

function isolatedFlags(image: string) {
  return [
    "--pull=never", "--init", "--network=none", "--ipc=private",
      "--read-only", "--tmpfs", "/tmp:size=384m,mode=1777,nosuid,nodev,noexec", "--shm-size=256m",
      "--cap-drop=ALL", "--security-opt=no-new-privileges", "--security-opt", `seccomp=${seccompProfile}`, "--user=10001:10001",
      "--memory=1536m", "--memory-swap=1536m", "--cpus=2", "--pids-limit=256",
      ...proxies.flatMap((name) => ["--env", `${name}=`, "--env", `${name.toLowerCase()}=`]),
      ...(image === labImageTag ? ["--ulimit", "cpu=120:120", "--ulimit", "nproc=256:256"] : []),
  ];
}

async function runIsolatedContainer(input: Fixture | "--probe", cancellation?: AbortSignal, image = imageTag) {
  const maxSeconds = input === "--probe" ? 50 : auditTimeoutSeconds;
  const timeout = AbortSignal.timeout(maxSeconds * 1000);
  const signal = cancellation ? AbortSignal.any([cancellation, timeout]) : timeout;
  if (signal.aborted) throw new ExecutorError("TIMEOUT");

  const paired = input === "dynamic" || input === "https_dynamic";
  const container = `eiaudit-job-${randomUUID()}`;
  const volume = `${container}-ipc`;
  const gateway = `${container}-gateway`;
  const common = { signal, maxBuffer: maxExecutorBytes, windowsHide: true };
  try {
    if (paired) {
      await docker("docker", ["volume", "create", "--label", dynamicLabel, volume], common);
      await docker("docker", [
        "create", "--rm", "--label", dynamicLabel, "--name", gateway, ...isolatedFlags(image),
        "--mount", `type=volume,src=${volume},dst=/run/eiaudit`,
        image, input === "https_dynamic" ? "--gateway-https" : "--gateway-dynamic",
      ], common);
    }
    await docker("docker", [
      "create", ...(paired ? ["--rm", "--label", dynamicLabel] : []), "--name", container, ...isolatedFlags(image),
      ...(paired ? ["--mount", `type=volume,src=${volume},dst=/run/eiaudit,readonly`] : []),
      image, input,
    ], common);
    if (paired) {
      await docker("docker", ["start", gateway], common);
      let ready = false;
      for (let i = 0; i < 25 && !ready; i++) {
        const { stdout } = await docker("docker", ["logs", gateway], common);
        ready = stdout.includes('{"gatewayReady":true}');
        if (!ready) await delay(200, undefined, { signal });
      }
      if (!ready) throw new ExecutorError("EXECUTOR_UNAVAILABLE");
    }
    const { stdout } = await docker("docker", ["start", "--attach", container], common);
    const output = readProtocol(stdout);
    if (!output) throw new ExecutorError("INTERNAL_ERROR");
    return output;
  } catch (error) {
    if (error instanceof ExecutorError) throw error;
    if (signal.aborted) throw new ExecutorError("TIMEOUT");
    const data = error as { code?: string; stdout?: string };
    if (data.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") throw new ExecutorError("POLICY_BLOCKED");
    const output = readProtocol(data.stdout ?? "");
    const result = auditErrorCodeSchema.safeParse(
      output && typeof output === "object" && "error" in output ? output.error : undefined,
    );
    throw new ExecutorError(result.success ? result.data : "EXECUTOR_UNAVAILABLE");
  } finally {
    const cleanup = { windowsHide: true, timeout: 12_000 };
    await Promise.all([container, ...(paired ? [gateway] : [])].map((name) =>
      docker("docker", ["rm", "-f", name], cleanup).catch(() => {}),
    ));
    if (paired) {
      for (let retry = 0; retry < 3; retry++) {
        try {
          await docker("docker", ["volume", "rm", volume], cleanup);
          break;
        } catch {
          if (retry < 2) await delay(300);
        }
      }
    }
  }
}

/** Sweep only unattached, expired volumes created by this audit runner. */
export async function reapExpiredDynamicVolumes() {
  const options = { timeout: 5_000, maxBuffer: 64 * 1024, windowsHide: true };
  const { stdout } = await docker("docker", [
    "volume", "ls", "-q", "--filter", `label=${dynamicLabel}`, "--filter", "dangling=true",
  ], options);
  const cutoff = Date.now() - 15 * 60_000;
  for (const volume of stdout.trim().split(/\s+/)) {
    if (!/^eiaudit-job-[\da-f-]{36}-ipc$/.test(volume)) continue;
    try {
      const { stdout: created } = await docker("docker", ["volume", "inspect", "--format", "{{.CreatedAt}}", volume], options);
      if (Date.parse(created.trim()) < cutoff) await docker("docker", ["volume", "rm", volume], options);
    } catch {
      // Another worker can remove the volume or Docker can reject removal if it is in use.
    }
  }
}

export async function verifyExecutor() {
  const response = await runIsolatedContainer("--probe");
  if (!(response && typeof response === "object" && "ready" in response && response.ready === true)) {
    throw new ExecutorError("SANDBOX_UNAVAILABLE");
  }
}

export async function executeControlledAudit(fixture: Fixture, signal: AbortSignal) {
  const result = await runIsolatedContainer(fixtureSchema.parse(fixture), signal);
  const execution = executionSchema.parse(result);
  if (execution.result.execution?.resourceControl !== "verified") {
    throw new ExecutorError("RESOURCE_LIMITS_UNAVAILABLE");
  }
  return execution;
}

export async function executeFixtureLab(fixture: Fixture, signal: AbortSignal) {
  const result = await runIsolatedContainer(fixtureSchema.parse(fixture), signal, labImageTag);
  const execution = executionSchema.parse(result);
  if (execution.result.execution?.resourceControl !== "fixture_lab") throw new ExecutorError("INTERNAL_ERROR");
  return execution;
}
