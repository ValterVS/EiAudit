import { diagnosePublicHost } from "../../packages/audit-engine/public-diagnostic";

const result = await diagnosePublicHost();
console.info(JSON.stringify(result));
process.exitCode = result.publicReady ? 0 : 1;
