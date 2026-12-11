import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { auditErrorCodeSchema, type AuditErrorCode } from "@eiaudit/shared";
import { auditTimeoutSeconds, executionSchema, fixtureSchema, maxExecutorBytes, type Fixture } from "@eiaudit/shared/controlled";

const docker = promisify(execFile);
const proxies = ["HTTP_PROXY", "HTTPS_PROXY", "FTP_PROXY", "ALL_PROXY", "NO_PROXY"];
const imageTag = "eiaudit-executor:local";
const labImageTag = "eiaudit-fixture-lab:local";
const seccompProfile = fileURLToPath(new URL("./chromium-seccomp.json", import.meta.url));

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

async function runIsolatedContainer(input: Fixture | "--probe", cancellation?: AbortSignal, image = imageTag) {
  const maxSeconds = input === "--probe" ? 50 : auditTimeoutSeconds;
  const timeout = AbortSignal.timeout(maxSeconds * 1000);
  const signal = cancellation ? AbortSignal.any([cancellation, timeout]) : timeout;
  if (signal.aborted) throw new ExecutorError("TIMEOUT");

  const container = `eiaudit-job-${randomUUID()}`;
  const common = { signal, maxBuffer: maxExecutorBytes, windowsHide: true };
  try {
    await docker("docker", [
      "create", "--pull=never", "--init", "--name", container, "--network=none", "--ipc=private",
      "--read-only", "--tmpfs", "/tmp:size=384m,mode=1777,nosuid,nodev,noexec", "--shm-size=256m",
      "--cap-drop=ALL", "--security-opt=no-new-privileges", "--security-opt", `seccomp=${seccompProfile}`, "--user=10001:10001",
      "--memory=1536m", "--memory-swap=1536m", "--cpus=2", "--pids-limit=256",
      ...proxies.flatMap((name) => ["--env", `${name}=`, "--env", `${name.toLowerCase()}=`]),
      ...(image === labImageTag ? ["--ulimit", "cpu=120:120", "--ulimit", "nproc=256:256"] : []),
      image, input,
    ], common);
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
    await docker("docker", ["rm", "-f", container], { windowsHide: true, timeout: 5_000 })
      .catch(() => {});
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
