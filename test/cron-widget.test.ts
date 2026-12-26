import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import type { CronScheduler } from "../src/scheduler.js";
import type { CronStorage } from "../src/storage.js";
import type { CronJob } from "../src/types.js";
import { CronWidget } from "../src/ui/cron-widget.js";

function makeStorage(jobs: CronJob[]): CronStorage {
  return {
    getJob: vi.fn((id: string) => jobs.find((j) => j.id === id)),
    getAllJobs: vi.fn(() => jobs),
    addJob: vi.fn(),
    removeJob: vi.fn(),
    updateJob: vi.fn(),
  } as any;
}

function makeScheduler(_jobs: CronJob[]): CronScheduler {
  return {
    getNextRun: vi.fn(() => null),
    isLoadedFor: vi.fn(() => true),
  } as any;
}

function makePi(): ExtensionAPI {
  return {
    events: { on: vi.fn(() => () => {}) },
  } as any;
}

function makeCtx(): any {
  return {
    ui: {
      setWidget: vi.fn(),
    },
  };
}

function exampleJob(overrides: Partial<CronJob> = {}): CronJob {
  return {
    id: "test-1",
    name: "Test Job",
    schedule: "0 * * * * *",
    type: "cron",
    prompt: "say hello",
    enabled: true,
    ...overrides,
  } as CronJob;
}

function makeTheme(): any {
  return {
    fg: (_color: string, text: string) => text,
    bold: (text: string) => text,
  };
}

describe("CronWidget — render", () => {
  it("handles jobs with undefined runCount without crashing", () => {
    const job = exampleJob({ runCount: undefined });
    const storage = makeStorage([job]);
    const scheduler = makeScheduler([job]);
    const pi = makePi();
    const ctx = makeCtx();

    const widget = new CronWidget(storage, scheduler as any, pi, () => true, "test-session");
    widget.show(ctx);

    expect(ctx.ui.setWidget).toHaveBeenCalledTimes(1);
    const widgetFactory = ctx.ui.setWidget.mock.calls[0][1];
    const theme = makeTheme();
    const widgetImpl = widgetFactory(null, theme);
    expect(() => widgetImpl.render(100)).not.toThrow();
  });

  it("renders one clock-prefixed line per job with no header (no borders/spacer/prompt preview)", () => {
    const now = Date.now();
    const job = exampleJob({
      name: "nightly-report",
      prompt: "a very long prompt that must not take a whole column in the widget",
      lastRun: new Date(now - 2 * 60 * 1000).toISOString(),
      lastStatus: "error",
      runCount: 4,
      model: "gemini-4-neon",
    });
    const storage = makeStorage([job]);
    const scheduler = makeScheduler([job]);
    (scheduler.getNextRun as any).mockReturnValue(new Date(now + 5 * 60 * 1000));
    const widget = new CronWidget(storage, scheduler as any, makePi(), () => true, "test-session");
    const ctx = makeCtx();
    widget.show(ctx);

    const widgetImpl = ctx.ui.setWidget.mock.calls[0][1](null, makeTheme());
    const lines: string[] = widgetImpl.render(80);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("⏱");
    expect(lines[0]).not.toContain("Scheduled");
    expect(lines[0]).not.toContain("/schedule-prompt");
    expect(lines[0]).toContain("nightly-report");
    expect(lines[0]).toMatch(/in \dm/);
    expect(lines[0]).toMatch(/failed \dm ago/);
    expect(lines[0]).toContain("[gemini-4-neon]");
    expect(lines[0]).toContain("x4");
    expect(lines[0]).not.toContain("very long prompt");
    expect(lines[0].length).toBeLessThanOrEqual(80);
  });

  it("truncates long names to terminal width and drops low-priority metadata first", () => {
    const job = exampleJob({
      name: "extremely-long-scheduled-job-name-that-would-overflow-the-widget-width",
      runCount: 12,
      model: "gemini-4-neon-xhigh",
    });
    const storage = makeStorage([job]);
    const scheduler = makeScheduler([job]);
    (scheduler.getNextRun as any).mockReturnValue(new Date(Date.now() + 60_000));
    const widget = new CronWidget(storage, scheduler as any, makePi(), () => true, "test-session");
    const ctx = makeCtx();
    widget.show(ctx);

    const widgetImpl = ctx.ui.setWidget.mock.calls[0][1](null, makeTheme());
    const lines: string[] = widgetImpl.render(48);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("⏱");
    expect(lines[0].length).toBeLessThanOrEqual(48);
    expect(lines[0]).toContain("in 1m");
    expect(lines[0]).not.toContain("extremely-long-scheduled-job-name-that-would-overflow-the-widget-width");
  });

  it("marks disabled jobs off without a next-run label", () => {
    const job = exampleJob({ enabled: false });
    const storage = makeStorage([job]);
    const scheduler = makeScheduler([job]);
    const widget = new CronWidget(storage, scheduler as any, makePi(), () => true, "test-session");
    const ctx = makeCtx();
    widget.show(ctx);

    const widgetImpl = ctx.ui.setWidget.mock.calls[0][1](null, makeTheme());
    const lines: string[] = widgetImpl.render(60);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("⏱");
    expect(lines[0]).toContain("off");
    expect(lines[0]).not.toContain("in ");
  });
});
