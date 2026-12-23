import { describe, expect, it } from "vitest";
import { FAILED_JOB_RETENTION_MS, isExpiredFailedJob } from "../src/index.js";
import type { CronJob } from "../src/types.js";

function failedJob(lastRun: string, overrides: Partial<CronJob> = {}): CronJob {
  return {
    id: "failed-1",
    name: "Failed Job",
    schedule: "0 * * * * *",
    type: "cron",
    prompt: "do work",
    enabled: true,
    lastStatus: "error",
    lastRun,
    runCount: 1,
    ...overrides,
  } as CronJob;
}

describe("failed job cleanup", () => {
  const now = Date.UTC(2026, 11, 23, 12, 0, 0);

  it("keeps failed jobs for 15 minutes after their last failed run", () => {
    expect(FAILED_JOB_RETENTION_MS).toBe(15 * 60 * 1000);
    const justFailed = failedJob(new Date(now - 14 * 60 * 1000).toISOString());
    expect(isExpiredFailedJob(justFailed, now)).toBe(false);
  });

  it("expires failed jobs once 15 minutes have passed", () => {
    const atThreshold = failedJob(new Date(now - FAILED_JOB_RETENTION_MS).toISOString());
    expect(isExpiredFailedJob(atThreshold, now)).toBe(true);
    const older = failedJob(new Date(now - 20 * 60 * 1000).toISOString());
    expect(isExpiredFailedJob(older, now)).toBe(true);
  });

  it("ignores jobs that did not fail or have no run timestamp", () => {
    expect(
      isExpiredFailedJob(
        failedJob(new Date(now - 60 * 60 * 1000).toISOString(), { lastStatus: "success" }),
        now,
      ),
    ).toBe(false);
    expect(
      isExpiredFailedJob(
        failedJob(new Date(now - 60 * 60 * 1000).toISOString(), { lastRun: undefined }),
        now,
      ),
    ).toBe(false);
    expect(
      isExpiredFailedJob(
        failedJob(new Date(now - 60 * 60 * 1000).toISOString(), { lastRun: "not-a-date" }),
        now,
      ),
    ).toBe(false);
  });
});
