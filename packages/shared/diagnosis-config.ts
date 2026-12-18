import { createHash } from "node:crypto";
import { diagnosisVersion, promptVersion } from "./diagnosis.ts";

type Active = { profile: string; model: string; provider: "openai" | "simulation" };
export type LiveConfig = Readonly<Active & {
  mode: "live"; inputNanos: bigint; outputNanos: bigint; inputTokens: number; outputTokens: number;
  analysisNanos: bigint; dailyNanos: bigint; globalNanos: bigint; reservation: bigint;
}>;
export type DiagnosisConfig = { mode: "disabled"; invalid?: true }
  | (Active & { mode: "simulated" }) | LiveConfig;

const invalid = { mode: "disabled", invalid: true } as const;
const digest = (parts: (string | number)[]) => createHash("sha256")
  .update(JSON.stringify([diagnosisVersion, promptVersion, ...parts])).digest("hex");
function positive(value: unknown, max: bigint) {
  if (typeof value !== "string" || !/^[1-9]\d{0,15}$/.test(value)) return;
  const parsed = BigInt(value);
  return parsed <= max ? parsed : undefined;
}

export type VerifiedCounting = Readonly<{
  model: string;
  inputNanos: bigint;
  outputNanos: bigint;
  maximumInput: number;
}>;

// Populate only after confirming availability, billing and input accounting for this payload.
// No runtime environment variable can attest a counting profile.
const verifiedCounting: VerifiedCounting | undefined = undefined;

export function diagnosisConfig(
  env: Record<string, string | undefined> = process.env,
  verification: VerifiedCounting | undefined = verifiedCounting,
): DiagnosisConfig {
  if (!env.EIAUDIT_AI_MODE || env.EIAUDIT_AI_MODE === "disabled") return { mode: "disabled" };
  if (env.EIAUDIT_AI_MODE === "simulated") {
    return env.EIAUDIT_AI_SIMULATION === "1"
      ? { mode: "simulated", provider: "simulation", model: "fixture-1", profile: digest(["simulation"]) }
      : invalid;
  }
  if (env.EIAUDIT_AI_MODE !== "live" || env.EIAUDIT_AI_LIVE_AUTHORIZED !== "1") return invalid;

  const model = env.EIAUDIT_AI_MODEL;
  if (!model || !/^[a-z0-9][a-z0-9._-]{2,79}$/i.test(model) || env.EIAUDIT_AI_APPROVED_MODEL !== model) return invalid;
  const inputPrice = positive(env.EIAUDIT_AI_INPUT_NANOS, 1_000_000n);
  const outputPrice = positive(env.EIAUDIT_AI_OUTPUT_NANOS, 1_000_000n);
  const inputBound = positive(env.EIAUDIT_AI_INPUT_BOUND, 2_000_000n);
  const outputBound = positive(env.EIAUDIT_AI_OUTPUT_LIMIT, 4_000n);
  const analysisNanos = positive(env.EIAUDIT_AI_ANALYSIS_NANOS, 1_000_000_000_000n);
  const dailyNanos = positive(env.EIAUDIT_AI_DAILY_NANOS, 1_000_000_000_000_000n);
  const globalNanos = positive(env.EIAUDIT_AI_GLOBAL_NANOS, 1_000_000_000_000_000n);
  if (!inputPrice || !outputPrice || !inputBound || !outputBound || !analysisNanos || !dailyNanos || !globalNanos) return invalid;
  if (!verification || verification.model !== model ||
    verification.inputNanos !== inputPrice || verification.outputNanos !== outputPrice ||
    Number(inputBound) > verification.maximumInput) return invalid;
  if (inputBound < 1024n || outputBound < 256n || analysisNanos > dailyNanos || dailyNanos > globalNanos) return invalid;
  const reservation = inputPrice * inputBound + outputPrice * outputBound;
  if (reservation > analysisNanos) return invalid;

  return Object.freeze({
    mode: "live", provider: "openai", model, inputNanos: inputPrice, outputNanos: outputPrice,
    inputTokens: Number(inputBound), outputTokens: Number(outputBound), analysisNanos, dailyNanos, globalNanos, reservation,
    profile: digest(["counted-v1", model, inputPrice.toString(), outputPrice.toString(), Number(inputBound),
      Number(outputBound), analysisNanos.toString(), dailyNanos.toString(), globalNanos.toString()]),
  });
}

export function meteredCost(config: Pick<LiveConfig, "inputNanos" | "outputNanos">, usage: { input: number; output: number }) {
  return BigInt(usage.input) * config.inputNanos + BigInt(usage.output) * config.outputNanos;
}
