/**
 * CronWidget — compact scheduled-prompt strip below the editor.
 *
 * One borderless line per job: status, name, next run, failed/off state,
 * model badge and run count. Keeps the persistent UI small while
 * `/schedule-prompt` still opens the full Jobs view.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CronScheduler } from "../scheduler.js";
import type { CronStorage } from "../storage.js";
import type { CronJob } from "../types.js";

const WIDGET_ID = "schedule-prompts";
const REFRESH_MS = 30_000;
const MIN_NAME_W = 8;

/**
 * Format relative time (e.g., "in 5m", "2h ago").
 */
function formatRelativeTime(date: Date | string): string {
  const now = Date.now();
  const target = typeof date === "string" ? new Date(date).getTime() : date.getTime();
  if (!Number.isFinite(target)) return "";
  const diff = target - now;
  const absDiff = Math.abs(diff);

  const seconds = Math.floor(absDiff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  let timeStr: string;
  if (days > 0) {
    timeStr = `${days}d`;
  } else if (hours > 0) {
    timeStr = `${hours}h`;
  } else if (minutes > 0) {
    timeStr = `${minutes}m`;
  } else {
    timeStr = `${seconds}s`;
  }

  return diff > 0 ? `in ${timeStr}` : `${timeStr} ago`;
}

function truncate(text: string, maxWidth: number): string {
  if (maxWidth <= 0) return "";
  if (text.length <= maxWidth) return text;
  if (maxWidth <= 3) return text.slice(0, maxWidth);
  return `${text.slice(0, maxWidth - 3)}...`;
}

type MetaPart = {
  plain: string;
  colored: string;
  /** Lower numbers are kept longer when the terminal is narrow. */
  priority: number;
};

/**
 * Create and manage the cron widget
 */
export class CronWidget {
  private refreshInterval?: NodeJS.Timeout;
  private ctx?: any;
  private unsubscribe: () => void;

  constructor(
    private storage: CronStorage,
    private scheduler: CronScheduler,
    private pi: ExtensionAPI,
    private isVisible: () => boolean,
    private sessionId: string | undefined = undefined,
  ) {
    // Re-render on add/remove/update/fire/error so the row count, status icons,
    // and counters stay current without waiting for the 30s tick.
    this.unsubscribe = this.pi.events.on("cron:change", () => this.refresh());
  }

  /** Jobs this session loads — same predicate as the scheduler. */
  private loadedJobs(): CronJob[] {
    return this.storage.getAllJobs().filter((j) => CronScheduler.isLoadedFor(j, this.sessionId));
  }

  show(ctx: any): void {
    this.ctx = ctx;

    if (!this.isVisible() || this.loadedJobs().length === 0) {
      this.hide(ctx);
      return;
    }

    ctx.ui.setWidget(
      WIDGET_ID,
      (_tui: any, theme: any) => ({
        render: (width: number) => this.renderWidget(width, theme),
        invalidate: () => {},
      }),
      { placement: "belowEditor" },
    );

    if (!this.refreshInterval) {
      this.refreshInterval = setInterval(() => this.refresh(), REFRESH_MS);
      this.refreshInterval.unref?.();
    }
  }

  hide(ctx: any): void {
    ctx.ui.setWidget(WIDGET_ID, undefined);
    if (this.refreshInterval) {
      clearInterval(this.refreshInterval);
      this.refreshInterval = undefined;
    }
  }

  /** Re-mount the widget against the latest storage state. */
  private refresh(): void {
    if (this.ctx) this.show(this.ctx);
  }

  private statusFor(
    job: CronJob,
    theme: any,
  ): { icon: string; state?: MetaPart } {
    if (!job.enabled) {
      return {
        icon: theme.fg("muted", "✗"),
        state: { plain: "off", colored: theme.fg("muted", "off"), priority: 1 },
      };
    }
    if (job.lastStatus === "running") {
      return {
        icon: theme.fg("warning", "⟳"),
        state: { plain: "running", colored: theme.fg("warning", "running"), priority: 1 },
      };
    }
    if (job.lastStatus === "error") {
      const rel = job.lastRun ? formatRelativeTime(job.lastRun) : "";
      const text = rel ? `failed ${rel}` : "failed";
      return {
        icon: theme.fg("error", "!"),
        state: { plain: text, colored: theme.fg("error", text), priority: 1 },
      };
    }
    return { icon: theme.fg("success", "✓") };
  }

  private buildMeta(job: CronJob, theme: any): MetaPart[] {
    const parts: MetaPart[] = [];
    const { state } = this.statusFor(job, theme);
    if (state) parts.push(state);

    const nextRun = this.scheduler.getNextRun(job.id);
    const nextText = nextRun ? formatRelativeTime(nextRun) : "";
    if (nextText) {
      parts.push({ plain: nextText, colored: theme.fg("dim", nextText), priority: 2 });
    }

    if (job.model) {
      const badge = `[${truncate(job.model, 14)}${job.notify ? "!" : ""}]`;
      parts.push({ plain: badge, colored: theme.fg("accent", badge), priority: 3 });
    }

    const runCount = job.runCount ?? 0;
    if (runCount > 0) {
      const countText = `x${runCount}`;
      parts.push({ plain: countText, colored: theme.fg("dim", countText), priority: 4 });
    }

    return parts;
  }

  private renderJobLine(
    job: CronJob,
    width: number,
    theme: any,
  ): string {
    const usable = Math.max(20, width - 1);
    const { icon } = this.statusFor(job, theme);
    let parts = this.buildMeta(job, theme);

    const joinParts = (list: MetaPart[]) => ({
      plain: list.map((p) => p.plain).join("  "),
      colored: list.map((p) => p.colored).join("  "),
    });

    // Drop low-priority metadata (count, model) before squeezing the name.
    while (parts.length > 1) {
      const meta = joinParts(parts);
      if (usable - 3 - meta.plain.length >= MIN_NAME_W) break;
      const removable = [...parts].sort((a, b) => b.priority - a.priority)[0];
      if (!removable) break;
      parts = parts.filter((p) => p !== removable);
    }

    let meta = joinParts(parts);
    let nameWidth = usable - 2 - (meta.plain ? meta.plain.length + 2 : 0);
    if (nameWidth < MIN_NAME_W && meta.plain) {
      const maxMeta = Math.max(0, usable - 2 - MIN_NAME_W - 2);
      if (meta.plain.length > maxMeta) {
        const trimmed = truncate(meta.plain, maxMeta);
        meta = { plain: trimmed, colored: trimmed };
        nameWidth = usable - 2 - (meta.plain ? meta.plain.length + 2 : 0);
      }
    }
    const displayName = truncate(job.name || "(unnamed)", Math.max(1, nameWidth));
    const nameText = job.enabled
      ? theme.fg("text", displayName)
      : theme.fg("muted", displayName);

    return ` ${icon} ${nameText}${meta.colored ? `  ${meta.colored}` : ""}`;
  }

  /**
   * Render the compact widget content (header + one line per job).
   */
  private renderWidget(width: number, theme: any): string[] {
    const jobs = this.loadedJobs();
    // Deduplicate jobs by ID (safeguard against rendering issues)
    const uniqueJobs = Array.from(new Map(jobs.map((job) => [job.id, job])).values());

    const countText = `(${uniqueJobs.length})`;
    const hint = " · /schedule-prompt";
    let header =
      ` ${theme.fg("accent", theme.bold("⏱ Scheduled"))}` +
      theme.fg("dim", ` ${countText}`);
    if (width >= 44) {
      header += theme.fg("dim", hint);
    }

    const lines = [header];
    for (const job of uniqueJobs) {
      lines.push(this.renderJobLine(job, width, theme));
    }
    return lines;
  }

  /**
   * Cleanup
   */
  destroy(): void {
    this.unsubscribe();
    if (this.refreshInterval) {
      clearInterval(this.refreshInterval);
      this.refreshInterval = undefined;
    }
  }
}
