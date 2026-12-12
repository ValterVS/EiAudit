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
  return {
    dockerControllers, executor,
    // An independent host-level egress filter and browser-path tests are required.
    // Capabilities advertised by Docker never attest deployment isolation.
    publicReady: false as const,
  };
}
