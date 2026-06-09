import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderRateLimit,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildClaudeLoginCommand,
  canHandOffBetween,
  describeAccountUsage,
  formatRateLimitReset,
  isAccountOutOfUsage,
  managedClaudeAccountHomePath,
  pickBestAlternateAccount,
} from "./accountSwitching";
import { deriveProviderInstanceEntries } from "./providerInstances";

const NOW_MS = Date.parse("2026-06-09T12:00:00.000Z");

function claudeProvider(input: {
  instanceId: string;
  status?: ServerProvider["status"];
  enabled?: boolean;
  continuationGroupKey?: string;
  supportsHandoff?: boolean;
  rateLimit?: ServerProviderRateLimit;
  email?: string;
}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(input.instanceId),
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: input.enabled ?? true,
    installed: true,
    version: "2.1.170",
    status: input.status ?? "ready",
    auth: {
      status: "authenticated",
      ...(input.email ? { email: input.email } : {}),
    },
    checkedAt: "2026-06-09T00:00:00.000Z",
    ...(input.continuationGroupKey
      ? {
          continuation: {
            groupKey: input.continuationGroupKey,
            supportsHandoff: input.supportsHandoff ?? true,
          },
        }
      : {}),
    ...(input.rateLimit ? { rateLimit: input.rateLimit } : {}),
    models: [],
    slashCommands: [],
    skills: [],
  };
}

function entriesFor(providers: ReadonlyArray<ServerProvider>) {
  return deriveProviderInstanceEntries(providers);
}

describe("isAccountOutOfUsage", () => {
  it("is true only for rejected status", () => {
    expect(isAccountOutOfUsage(undefined)).toBe(false);
    expect(
      isAccountOutOfUsage({ status: "allowed", observedAt: "2026-06-09T00:00:00.000Z" }),
    ).toBe(false);
    expect(
      isAccountOutOfUsage({ status: "rejected", observedAt: "2026-06-09T00:00:00.000Z" }),
    ).toBe(true);
  });
});

describe("formatRateLimitReset", () => {
  it("formats minutes, hours and days", () => {
    const minute = 60;
    const nowSeconds = NOW_MS / 1000;
    expect(formatRateLimitReset(nowSeconds + 30, NOW_MS)).toBe("in under a minute");
    expect(formatRateLimitReset(nowSeconds + 45 * minute, NOW_MS)).toBe("in 45m");
    expect(formatRateLimitReset(nowSeconds + 135 * minute, NOW_MS)).toBe("in 2h 15m");
    expect(formatRateLimitReset(nowSeconds + 26 * 60 * minute, NOW_MS)).toBe("in 1d 2h");
    expect(formatRateLimitReset(undefined, NOW_MS)).toBeUndefined();
  });
});

describe("describeAccountUsage", () => {
  it("describes an exhausted account with its reset time", () => {
    expect(
      describeAccountUsage(
        {
          status: "rejected",
          rateLimitType: "five_hour",
          resetsAt: NOW_MS / 1000 + 90 * 60,
          observedAt: "2026-06-09T11:00:00.000Z",
        },
        NOW_MS,
      ),
    ).toBe("Out of usage (5-hour limit) — resets in 1h 30m");
  });

  it("describes utilization for healthy accounts", () => {
    expect(
      describeAccountUsage(
        {
          status: "allowed_warning",
          rateLimitType: "seven_day",
          utilization: 87.4,
          observedAt: "2026-06-09T11:00:00.000Z",
        },
        NOW_MS,
      ),
    ).toBe("87% of weekly limit used");
  });

  it("returns undefined without an observation", () => {
    expect(describeAccountUsage(undefined, NOW_MS)).toBeUndefined();
  });
});

describe("Claude account onboarding helpers", () => {
  it("derives a managed home path from the instance id", () => {
    expect(managedClaudeAccountHomePath("claudeAgent_work")).toBe(
      "~/.t3code/accounts/claudeAgent_work",
    );
  });

  it("builds a login command matching the instance launch environment", () => {
    expect(buildClaudeLoginCommand("~/.t3code/accounts/claudeAgent_work/")).toBe(
      "HOME=~/.t3code/accounts/claudeAgent_work CLAUDE_CONFIG_DIR=~/.t3code/accounts/claudeAgent_work/.claude claude /login",
    );
  });
});

describe("canHandOffBetween", () => {
  it("allows same continuation group regardless of handoff support", () => {
    const [a, b] = entriesFor([
      claudeProvider({
        instanceId: "claude_a",
        continuationGroupKey: "claude:home:/x",
        supportsHandoff: false,
      }),
      claudeProvider({
        instanceId: "claude_b",
        continuationGroupKey: "claude:home:/x",
        supportsHandoff: false,
      }),
    ]);
    expect(canHandOffBetween(a!, b!)).toBe(true);
  });

  it("allows cross-group only when both sides support handoff", () => {
    const [a, b, c] = entriesFor([
      claudeProvider({
        instanceId: "claude_a",
        continuationGroupKey: "claude:home:/a",
        supportsHandoff: true,
      }),
      claudeProvider({
        instanceId: "claude_b",
        continuationGroupKey: "claude:home:/b",
        supportsHandoff: true,
      }),
      claudeProvider({
        instanceId: "claude_c",
        continuationGroupKey: "claude:home:/c",
        supportsHandoff: false,
      }),
    ]);
    expect(canHandOffBetween(a!, b!)).toBe(true);
    expect(canHandOffBetween(a!, c!)).toBe(false);
  });
});

describe("pickBestAlternateAccount", () => {
  it("prefers the account with the most headroom and skips exhausted ones", () => {
    const entries = entriesFor([
      claudeProvider({
        instanceId: "claude_active",
        continuationGroupKey: "claude:home:/active",
        rateLimit: { status: "rejected", observedAt: "2026-06-09T11:00:00.000Z" },
      }),
      claudeProvider({
        instanceId: "claude_warm",
        continuationGroupKey: "claude:home:/warm",
        rateLimit: {
          status: "allowed_warning",
          utilization: 85,
          observedAt: "2026-06-09T11:00:00.000Z",
        },
      }),
      claudeProvider({
        instanceId: "claude_fresh",
        continuationGroupKey: "claude:home:/fresh",
        rateLimit: {
          status: "allowed",
          utilization: 20,
          observedAt: "2026-06-09T11:00:00.000Z",
        },
      }),
      claudeProvider({
        instanceId: "claude_drained",
        continuationGroupKey: "claude:home:/drained",
        rateLimit: { status: "rejected", observedAt: "2026-06-09T11:00:00.000Z" },
      }),
    ]);
    const active = entries.find((entry) => entry.instanceId === "claude_active")!;

    expect(pickBestAlternateAccount(entries, active)?.instanceId).toBe("claude_fresh");
  });

  it("ignores instances that are not ready or cannot hand off", () => {
    const entries = entriesFor([
      claudeProvider({
        instanceId: "claude_active",
        continuationGroupKey: "claude:home:/active",
      }),
      claudeProvider({
        instanceId: "claude_offline",
        continuationGroupKey: "claude:home:/offline",
        status: "error",
      }),
      claudeProvider({
        instanceId: "claude_no_handoff",
        continuationGroupKey: "claude:home:/no-handoff",
        supportsHandoff: false,
      }),
    ]);
    const active = entries.find((entry) => entry.instanceId === "claude_active")!;

    expect(pickBestAlternateAccount(entries, active)).toBeUndefined();
  });
});
