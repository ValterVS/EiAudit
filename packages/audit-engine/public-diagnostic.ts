import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ExecutorError, verifyExecutor } from "./executor.ts";

const execute = promisify(execFile);

export function dockerHasResourceControllers(output: string) {
  return /^2\s+true\s+true\s+true$/.test(output.trim());
}

export async function diagnosePublicHost() {
  let dockerControllers = false;
  try {
    const { stdout } = await execute("docker", [
      "info", "--format", "{{.CgroupVersion}} {{.MemoryLimit}} {{.CPUCfsQuota}} {{.PidsLimit}}",
    ], { timeout: 5_000, maxBuffer: 8192 });
    dockerControllers = dockerHasResourceControllers(stdout);
  } catch {
    // Failure to inspect the daemon means capability is unknown.
  }
  let executor = "NOT_RUN";
  if (dockerControllers) {
    try {
      await verifyExecutor();
      executor = "VERIFIED";
    } catch (error) {
      executor = error instanceof ExecutorError ? error.code : "EXECUTOR_UNAVAILABLE";
    }
  }
  let gatewayNamespace = "NOT_VISIBLE";
  let gatewayFilter = "NOT_VERIFIED";
  try {
    const { stdout } = await execute("ip", ["netns", "list"], { timeout: 3_000, maxBuffer: 8192 });
    if (stdout.split("\n").some((line) => /^eiaudit-gateway(?:\s|$)/.test(line))) {
      gatewayNamespace = "PRESENT";
      await execute("ip", ["netns", "exec", "eiaudit-gateway", "nft", "list", "table", "inet", "eiaudit_gateway"],
        { timeout: 3_000, maxBuffer: 64 * 1024 });
      gatewayFilter = "DECLARED";
    }
  } catch {
    // An unreadable namespace or ruleset does not establish filtering.
  }
  return {
    dockerControllers, executor, gatewayNamespace, gatewayFilter,
    externalPipeline: "NOT_INTEGRATED" as const,
    // An independent host-level egress filter and browser-path tests are required.
    // Capabilities advertised by Docker never attest deployment isolation.
    publicReady: false as const,
  };
}
