/**
 * Account-switching helpers for multi-subscription providers.
 *
 * Providers like Claude support several configured accounts (one provider
 * instance per subscription). The server stamps each instance snapshot
 * with the latest usage observation (`ServerProvider.rateLimit`); these
 * helpers turn that into UI copy and pick the best account to switch to
 * when the active one runs out of usage.
 *
 * @module accountSwitching
 */
import type { ServerProviderRateLimit } from "@t3tools/contracts";

import type { ProviderInstanceEntry } from "./providerInstances";

export function isAccountOutOfUsage(rateLimit: ServerProviderRateLimit | undefined): boolean {
  return rateLimit?.status === "rejected";
}

export function describeRateLimitWindow(rateLimitType: string | undefined): string | undefined {
  switch (rateLimitType) {
    case "five_hour":
      return "5-hour limit";
    case "seven_day":
      return "weekly limit";
    case "seven_day_opus":
      return "weekly Opus limit";
    case "seven_day_sonnet":
      return "weekly Sonnet limit";
    case "overage":
      return "extra usage";
    default:
      return undefined;
  }
}

/** Human relative reset time, e.g. "in 2h 15m". `resetsAt` is unix seconds. */
export function formatRateLimitReset(
  resetsAt: number | undefined,
  nowMs: number,
): string | undefined {
  if (resetsAt === undefined) return undefined;
  const deltaMs = resetsAt * 1000 - nowMs;
  if (deltaMs <= 60_000) return "in under a minute";
  const totalMinutes = Math.round(deltaMs / 60_000);
  if (totalMinutes < 60) return `in ${totalMinutes}m`;
  const totalHours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (totalHours < 24) return minutes > 0 ? `in ${totalHours}h ${minutes}m` : `in ${totalHours}h`;
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return hours > 0 ? `in ${days}d ${hours}h` : `in ${days}d`;
}

/** One-line usage summary for tooltips and settings rows. */
export function describeAccountUsage(
  rateLimit: ServerProviderRateLimit | undefined,
  nowMs: number,
): string | undefined {
  if (!rateLimit) return undefined;
  const window = describeRateLimitWindow(rateLimit.rateLimitType);
  if (rateLimit.status === "rejected") {
    const reset = formatRateLimitReset(rateLimit.resetsAt, nowMs);
    const windowLabel = window ?? "usage limit";
    return reset
      ? `Out of usage (${windowLabel}) — resets ${reset}`
      : `Out of usage (${windowLabel})`;
  }
  if (typeof rateLimit.utilization === "number") {
    const percent = `${Math.round(rateLimit.utilization)}%`;
    return window ? `${percent} of ${window} used` : `${percent} of usage limit used`;
  }
  return undefined;
}

/** "Claude Pro · me@example.com" — undefined when not authenticated. */
export function describeAccountIdentity(entry: ProviderInstanceEntry): string | undefined {
  const auth = entry.snapshot.auth;
  if (auth.status !== "authenticated") return undefined;
  const parts = [auth.label, auth.email].filter(
    (part): part is string => typeof part === "string" && part.length > 0,
  );
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/**
 * Default home directory (relative, `~`-style) for a managed Claude
 * account instance. Each account needs its own home: Claude Code keys its
 * credential storage by config dir, so accounts sharing a home overwrite
 * each other's login.
 */
export function managedClaudeAccountHomePath(instanceId: string): string {
  return `~/.t3code/accounts/${instanceId}`;
}

/**
 * Terminal command that logs in the Claude account isolated under
 * `homePath`. Mirrors the environment T3 Code uses to launch the instance
 * (HOME + CLAUDE_CONFIG_DIR) so credentials land where sessions look for
 * them.
 */
export function buildClaudeLoginCommand(homePath: string): string {
  const normalizedHome = homePath.trim().replace(/\/+$/, "");
  return `HOME=${normalizedHome} CLAUDE_CONFIG_DIR=${normalizedHome}/.claude claude /login`;
}

/**
 * Whether a thread running on `current` can continue on `candidate`.
 * Same continuation group always works; across groups both sides must
 * support handoff (the server moves session state between them).
 */
export function canHandOffBetween(
  current: Pick<
    ProviderInstanceEntry,
    "driverKind" | "continuationGroupKey" | "continuationSupportsHandoff"
  >,
  candidate: Pick<
    ProviderInstanceEntry,
    "driverKind" | "continuationGroupKey" | "continuationSupportsHandoff"
  >,
): boolean {
  if (current.driverKind !== candidate.driverKind) return false;
  if (
    current.continuationGroupKey !== undefined &&
    current.continuationGroupKey === candidate.continuationGroupKey
  ) {
    return true;
  }
  return current.continuationSupportsHandoff && candidate.continuationSupportsHandoff;
}

/**
 * Best account to switch to when `active` runs out of usage: ready,
 * reachable from the active instance, not itself out of usage — ranked by
 * the most headroom (no observation / `allowed` first, lower utilization
 * first, `allowed_warning` last).
 */
export function pickBestAlternateAccount(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  active: ProviderInstanceEntry,
): ProviderInstanceEntry | undefined {
  const score = (entry: ProviderInstanceEntry): number => {
    const rateLimit = entry.snapshot.rateLimit;
    if (!rateLimit || rateLimit.status === "allowed") {
      return rateLimit?.utilization ?? 0;
    }
    return 100 + (rateLimit.utilization ?? 100);
  };
  return entries
    .filter(
      (entry) =>
        entry.instanceId !== active.instanceId &&
        entry.enabled &&
        entry.isAvailable &&
        entry.status === "ready" &&
        canHandOffBetween(active, entry) &&
        !isAccountOutOfUsage(entry.snapshot.rateLimit),
    )
    .toSorted((a, b) => score(a) - score(b))[0];
}
