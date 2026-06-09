import { describe, expect, it } from "@effect/vitest";

import { claudeRateLimitSnapshot } from "./ClaudeRateLimits.ts";

const OBSERVED_AT = "2026-06-09T00:00:00.000Z";

describe("claudeRateLimitSnapshot", () => {
  it("maps a full rate limit payload", () => {
    expect(
      claudeRateLimitSnapshot(
        {
          status: "rejected",
          resetsAt: 1_750_000_000,
          rateLimitType: "five_hour",
          utilization: 100,
        },
        OBSERVED_AT,
      ),
    ).toEqual({
      status: "rejected",
      rateLimitType: "five_hour",
      utilization: 100,
      resetsAt: 1_750_000_000,
      observedAt: OBSERVED_AT,
    });
  });

  it("omits absent optional fields", () => {
    expect(claudeRateLimitSnapshot({ status: "allowed" }, OBSERVED_AT)).toEqual({
      status: "allowed",
      observedAt: OBSERVED_AT,
    });
  });

  it("drops non-finite numeric fields", () => {
    expect(
      claudeRateLimitSnapshot(
        { status: "allowed_warning", utilization: Number.NaN, resetsAt: Number.POSITIVE_INFINITY },
        OBSERVED_AT,
      ),
    ).toEqual({
      status: "allowed_warning",
      observedAt: OBSERVED_AT,
    });
  });

  it("rejects unknown statuses from newer CLI versions", () => {
    expect(
      claudeRateLimitSnapshot(
        // Simulates a future SDK adding a new status value.
        { status: "throttled" as unknown as "allowed" },
        OBSERVED_AT,
      ),
    ).toBeUndefined();
  });
});
