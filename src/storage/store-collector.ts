import { logFailure } from "../lib/logging.js";
import { normalize, normalizeLiveSnapshots, summarize } from "../domain/analytics.js";

import type { SolarStore } from "./solar-store.js";

export async function collectInner(this: SolarStore) {
  const started = Date.now();
  const budget = new AbortController();
  const timer = setTimeout(
    () => budget.abort(new DOMException("Collection deadline exceeded", "TimeoutError")),
    18000,
  );
  this.collectorClient.abortSignal = budget.signal;
  const client = this.collectorClient;
  let snapshotSuccesses = 0,
    snapshotFailures = 0;
  const snapshotFailureKinds: Record<string, number> = {};
  this.seedClientInventory();
  try {
    // Refresh inventory hourly. All device types are kept, including complete battery fields.
    if (
      !this.get<number>("inventoryAt") ||
      Date.now() - this.get<number>("inventoryAt") > 3600000
    ) {
      this.put("plants", await client.plants());
      this.put("devices", await client.devices());
      this.put("inventoryAt", Date.now());
      this.enqueue(30);
      this.seedClientInventory();
    }
    const snapshots = [];
    const fleet = this.devices().items;
    const offset = this.get("collectorOffset", 0) % Math.max(1, fleet.length);
    const ordered = [...fleet.slice(offset), ...fleet.slice(0, offset)];
    let attempted = 0;
    for (const d of ordered) {
      if (budget.signal.aborted) break;
      attempted++;
      try {
        const v = await client.snapshot(d.deviceSn);
        await this.saveSnapshot(v);
        snapshotSuccesses++;
        snapshots.push(v);
      } catch (error) {
        snapshotFailures++;
        const name = error instanceof Error ? error.name : "Error";
        const kind = ["TypeError", "TimeoutError", "AbortError"].includes(name) ? name : "Error";
        snapshotFailureKinds[kind] = (snapshotFailureKinds[kind] || 0) + 1;
        snapshots.push({ device: d, snapshot: null });
      }
    }
    this.put("collectorOffset", (offset + attempted) % Math.max(1, fleet.length));
    for (const p of this.plants().items) {
      const id = String(p.id);
      const list = snapshots
        .filter((x) => String(x.device.plantId) === id && x.device.deviceType === "OG")
        .map((x) => x.snapshot);
      const previous = this.get<ReturnType<typeof normalizeLiveSnapshots> | null>("current:" + id);
      const v = normalizeLiveSnapshots(list) ?? (previous ? { ...previous, gridOn: null } : null);
      this.put("current:" + id, v);
      const timing = this.get<{ lastGridAt?: string; gridOnSince?: string | null }>(
        "timing:" + id,
        {},
      );
      if (v?.gridOn === true) {
        if (previous?.gridOn !== true) timing.gridOnSince = v.observedAt;
        timing.lastGridAt = v.observedAt;
      }
      this.put("timing:" + id, timing);
    }
    if (
      !this.get<number>("dailyRefresh") ||
      Date.now() - this.get<number>("dailyRefresh") >= 300000
    ) {
      this.enqueue(1);
      this.put("dailyRefresh", Date.now());
    }
    // One historical day per invocation stays within Workers subrequest budgets.
    const job = this.sql
      .exec<{ plant: string; date: string; priority: number; attempts: number }>(
        "SELECT * FROM pending ORDER BY attempts,priority,date LIMIT 1",
      )
      .toArray()[0];
    if (job && !budget.signal.aborted && Date.now() - started < 12000) {
      try {
        const power = await client.chart({
            plantId: job.plant,
            date: job.date,
          }),
          soc = await client.chart({
            plantId: job.plant,
            date: job.date,
            kind: "soc",
          }),
          volts = [];
        for (const d of this.devices().items.filter(
          (d) => String(d.plantId) === job.plant && d.deviceType === "OG",
        ))
          volts.push(
            await client.chart({
              deviceSn: d.deviceSn,
              date: job.date,
              fields: ["acRInVolt", "devTempMin"],
            }),
          );
        await this.saveDay(
          job.plant,
          summarize(
            job.date,
            normalize(job.date, power, soc, volts),
            power.pvOutputKwh,
            new Date(),
            { ...this.config, plantId: job.plant },
          ),
        );
        this.sql.exec("DELETE FROM pending WHERE plant=? AND date=?", job.plant, job.date);
      } catch (error) {
        logFailure("history_collection_failed", error);
        this.sql.exec(
          "UPDATE pending SET attempts=attempts+1 WHERE plant=? AND date=?",
          job.plant,
          job.date,
        );
      }
    }
    this.put("lastSync", new Date().toISOString());
    this.put(
      "error",
      snapshotFailures || budget.signal.aborted
        ? "Some readings were not refreshed; cached measurements are retained."
        : null,
    );
    return { ok: true, budgetLimited: budget.signal.aborted };
  } catch (error) {
    logFailure("collection_failed", error);
    this.put(
      "error",
      "Cloud collection failed. Check the configured solar login and provider availability.",
    );
    return { ok: false };
  } finally {
    clearTimeout(timer);
    this.put("collectorStats", {
      at: new Date().toISOString(),
      durationMs: Date.now() - started,
      budgetLimited: budget.signal.aborted,
      snapshotSuccesses,
      snapshotFailures,
      snapshotFailureKinds,
    });
    client.abortSignal = null;
  }
}
