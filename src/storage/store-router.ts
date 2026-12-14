import { logFailure } from "../lib/logging.js";
import { parseInput } from "../lib/validation.js";
import {
  controlSchema,
  rpcSchema,
  limitSchema,
  syncSchema,
  importSchema,
} from "../http/store-input.js";
import { isCalendarDate } from "../lib/dates.js";
import { json } from "../http/responses.js";
import { ValidationError } from "../lib/errors.js";

import { summarize } from "../domain/analytics.js";

import { readSettings } from "../domain/controls.js";

import { historyDates } from "../domain/history-range.js";

import type { SolarStore } from "./solar-store.js";

export async function routeStore(this: SolarStore, req: Request) {
  const u = new URL(req.url);
  try {
    if (u.pathname === "/collect" && req.method === "POST") return json(await this.collect());
    if (u.pathname === "/control" && req.method === "POST") {
      const command = parseInput(controlSchema, await req.json());

      if (command.action === "read")
        return json(await readSettings(this.client, command.args.deviceSn));
      if (command.action === "prepare") return json(await this.controls.prepare(command.args));
      if (command.action === "setChargingCurrent")
        return json(await this.controls.setChargingCurrent(command.args));
      if (command.action === "confirmChange")
        return json(await this.controls.confirmChange(command.args));
      if (command.action === "review") return json(this.controls.review(command.args.changeId));
      if (command.action === "apply") return json(await this.controls.apply(command.args.changeId));
      if (command.action === "status")
        return json(await this.controls.status(command.args.changeId));
      return json({ error: "Unknown control action" }, 400);
    }
    if (u.pathname === "/rpc" && req.method === "POST") {
      const b = parseInput(rpcSchema, await req.json());
      return json(await this.rpc(b.method, b.args || []));
    }
    if (u.pathname === "/limit" && req.method === "POST") {
      const { key } = parseInput(limitSchema, await req.json()),
        window = Math.floor(Date.now() / 60000),
        row = this.sql
          .exec<{ key: string; window: number; count: number }>(
            "SELECT * FROM login_limits WHERE key=?",
            key,
          )
          .toArray()[0],
        count = row?.window === window ? row.count + 1 : 1;
      this.sql.exec("INSERT OR REPLACE INTO login_limits VALUES(?,?,?)", key, window, count);
      this.sql.exec("DELETE FROM login_limits WHERE window<?", window - 5);
      return json({ allowed: count <= 5 });
    }
    const plant = u.searchParams.get("plant") || String(this.plants().items[0]?.id || "");
    const _days = Math.max(1, Math.min(180, Number(u.searchParams.get("days")) || 30));
    if (u.pathname === "/status") {
      const pending = this.sql.exec("SELECT COUNT(*) AS count FROM pending").toArray()[0]!
          .count as number,
        completed = this.sql.exec("SELECT COUNT(*) AS count FROM daily").toArray()[0]!
          .count as number;
      return json({
        connected: true,
        cloud: true,
        plants: this.plants().items.map((p) => ({
          id: String(p.id),
          name: p.plantName,
        })),
        sync: {
          running: pending > 0,
          completed,
          total: pending + completed,
          error: this.get("error"),
          lastSync: this.get<string>("lastSync"),
          collector: this.get("collectorStats"),
        },
      });
    }
    if (u.pathname === "/sync" && req.method === "POST") {
      const b = parseInput(syncSchema, await req.json());
      const requested = historyDates({ ...b, days: Number(b.days) || 30 }, this.today());
      if (b.plant && !this.plants().items.some((p) => String(p.id) === b.plant))
        throw new ValidationError("Select an accessible plant.");
      this.enqueue(requested.length, requested.at(-1), b.plant);
      return json({ started: true });
    }
    if (u.pathname === "/import" && req.method === "POST") {
      const b = parseInput(importSchema, await req.json());
      if (!this.plants().items.some((p) => String(p.id) === b.plantId))
        throw new ValidationError("Plant is not accessible.");
      if (!Array.isArray(b.days) || b.days.length > 180)
        throw new ValidationError("Import up to180 daily records per request.");
      for (const day of b.days) {
        if (!isCalendarDate(day.date) || !Array.isArray(day.samples) || day.samples.length > 300)
          throw new ValidationError("Invalid daily record.");
        await this.saveDay(
          b.plantId,
          summarize(day.date, day.samples, day.pvKwh, new Date(), {
            ...this.config,
            plantId: b.plantId,
          }),
        );
        this.sql.exec("DELETE FROM pending WHERE plant=? AND date=?", b.plantId, day.date);
      }
      return json({ imported: b.days.length });
    }
    if (u.pathname === "/widget") return json(await this.widget(plant));
    if (u.pathname === "/dashboard") {
      const requested = historyDates(
        {
          days: Number(u.searchParams.get("days")) || 30,
          ...(u.searchParams.has("start")
            ? { start: u.searchParams.get("start"), end: u.searchParams.get("end") }
            : {}),
        },
        this.today(),
      );
      return json(await this.dashboard(plant, requested.length, requested.at(-1)));
    }
    if (u.pathname === "/patterns") {
      const start = u.searchParams.get("start"),
        end = u.searchParams.get("end"),
        n = Math.round((Date.parse(end!) - Date.parse(start!)) / 86400000) + 1;
      if (!Number.isFinite(n) || n < 1 || n > 31) throw new ValidationError("Request 1–31 days.");
      const d = await this.dashboard(plant, n, end!);
      if (u.searchParams.get("samples") !== "true")
        for (const day of d.days) delete (day as { samples?: unknown }).samples;
      return json({
        ...d,
        warning:
          "Cloud history uses stored provider charts. Missing reports and pending imports are unknown; predictions are probabilities.",
      });
    }
    if (u.pathname === "/day") {
      const date = u.searchParams.get("date") || this.today();
      if (!isCalendarDate(date)) throw new ValidationError("Invalid date.");
      const d = (await this.dashboard(plant, 1, date)).days[0];
      if (u.searchParams.get("samples") !== "true") delete (d as { samples?: unknown }).samples;
      return json(d);
    }
    return json({ error: "Not found" }, 404);
  } catch (error) {
    logFailure("store_request_failed", error);
    return json(
      {
        error: "Request failed. Check accessible plant/device IDs and provider availability.",
      },
      400,
    );
  }
}
