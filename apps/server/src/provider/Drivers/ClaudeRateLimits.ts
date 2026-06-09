/**
 * ClaudeRateLimits — converts the Claude Agent SDK's `rate_limit_event`
 * payload (`SDKRateLimitInfo`) into the transport-level
 * `ServerProviderRateLimit` snapshot stamped onto provider instances.
 *
 * Claude Code reports subscription usage per limit window (five-hour,
 * seven-day, …) with a coarse `status` and an optional `utilization`
 * percentage. A `rejected` status means the account is out of usage until
 * `resetsAt`; the web client uses this to surface account switching.
 *
 * @module provider/Drivers/ClaudeRateLimits
 */
import type { SDKRateLimitInfo } from "@anthropic-ai/claude-agent-sdk";
import type { ServerProviderRateLimit } from "@t3tools/contracts";

const RATE_LIMIT_STATUSES = ["allowed", "allowed_warning", "rejected"] as const;

export function claudeRateLimitSnapshot(
  info: SDKRateLimitInfo,
  observedAt: string,
): ServerProviderRateLimit | undefined {
  if (!RATE_LIMIT_STATUSES.includes(info.status)) {
    return undefined;
  }
  return {
    status: info.status,
    ...(info.rateLimitType ? { rateLimitType: info.rateLimitType } : {}),
    ...(typeof info.utilization === "number" && Number.isFinite(info.utilization)
      ? { utilization: info.utilization }
      : {}),
    ...(typeof info.resetsAt === "number" && Number.isFinite(info.resetsAt)
      ? { resetsAt: info.resetsAt }
      : {}),
    observedAt,
  };
}
