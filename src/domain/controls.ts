import { parseVendor, commandReceiptsSchema, commandStatusSchema } from "../vendor/validation.js";
import { errorMessage, ValidationError } from "../lib/errors.js";
import type {
  ConfirmArgs,
  Plan,
  PrepareArgs,
  PublicPlan,
  Setting,
  SettingsSnapshot,
  SolarClient,
} from "./types.js";

import { readSettings } from "../vendor/settings.js";
export { readSettings, SETTINGS } from "../vendor/settings.js";
export function validateChange(
  snapshot: SettingsSnapshot,
  setting: string,
  value: number | string,
): Setting {
  const row = snapshot.settings.find((s) => s.key === setting);
  if (!row) throw new ValidationError("Setting is not supported.");
  if (!row.writable)
    throw new ValidationError(
      row.reason || "This setting is not writable for this inverter/account.",
    );
  if (row.inputType === "time") {
    if (typeof value !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))
      throw new ValidationError("Use HH:MM in 24-hour time.");
  } else {
    if (typeof value !== "number" || !Number.isFinite(value))
      throw new ValidationError("A finite numeric value is required.");
    if (row.options.length) {
      if (!row.options.some((o) => o.value === value))
        throw new ValidationError("Choose a listed option.");
    } else {
      if (!Number.isFinite(row.min) || !Number.isFinite(row.max) || !(row.step > 0))
        throw new ValidationError("Vendor limits are missing; refusing change.");
      if (
        value < row.min! ||
        value > row.max! ||
        Math.abs((value - row.min!) / row.step - Math.round((value - row.min!) / row.step)) > 1e-7
      )
        throw new ValidationError(
          `Value must be between ${row.min} and ${row.max}, in steps of ${row.step}.`,
        );
    }
  }
  const total =
    setting === "max_charging_current"
      ? value
      : snapshot.settings.find((s) => s.key === "max_charging_current")?.current;
  const grid =
    setting === "max_grid_charging_current"
      ? value
      : snapshot.settings.find((s) => s.key === "max_grid_charging_current")?.current;
  if (setting.includes("charging_current") && !(total! >= grid!))
    throw new ValidationError("Grid charging current cannot exceed total charging current.");
  const fieldValue = (f: string) => snapshot.settings.find((s) => s.field === f)?.current;
  if (["bb2cv", "bb2dcv"].includes(row.field)) {
    const low = row.field === "bb2cv" ? value : fieldValue("bb2cv"),
      high = row.field === "bb2dcv" ? value : fieldValue("bb2dcv");
    if (!Number.isFinite(low) || !Number.isFinite(high) || Number(high) - Number(low) < 4)
      throw new ValidationError(
        "Battery return-to-discharge voltage must be at least 4 V above return-to-charge voltage.",
      );
  }
  if (row.operation !== "action" && value === row.current)
    throw new ValidationError("This value is already configured.");
  return row;
}
const publicPlan = (p: Plan): PublicPlan => {
  const { command: _command, sectionUseType: _sectionUseType, ...result } = p;
  return result;
};
export class InverterControls {
  client: SolarClient;
  get: (key: string) => Plan | null;
  put: (key: string, value: Plan | string | null) => void;
  now: () => number;
  constructor(
    client: SolarClient,
    {
      get,
      put,
      now = Date.now,
    }: {
      get: (key: string) => Plan | null;
      put: (key: string, value: Plan | string | null) => void;
      now?: () => number;
    },
  ) {
    this.client = client;
    this.get = get;
    this.put = put;
    this.now = now;
  }
  async prepare({ deviceSn, setting, value }: PrepareArgs) {
    const snapshot = await readSettings(this.client, deviceSn);
    const row = validateChange(snapshot, setting, value);
    const plan: Plan = {
      id: crypto.randomUUID(),
      deviceSn,
      model: snapshot.model,
      plantId: snapshot.plantId,
      setting,
      label: row.label,
      operation: row.operation,
      before: row.current,
      value,
      unit: row.unit,
      options: row.options,
      requiresOwnerReview:
        row.operation === "action" ||
        ["cevlog", "cenlog", "fltclr", "fctrst", "roffen"].includes(setting),
      command: row.command,
      sectionUseType: row.sectionUseType,
      createdAt: this.now(),
      expiresAt: this.now() + 5 * 60000,
      state: "awaiting_owner_approval",
    };
    this.put("control:" + plan.id, plan);
    return publicPlan(plan);
  }
  async setChargingCurrent({ deviceSn, setting, value }: PrepareArgs) {
    if (!["max_charging_current", "max_grid_charging_current"].includes(setting))
      throw new ValidationError("Only charging-current limits can be changed directly.");
    const plan = await this.prepare({ deviceSn, setting, value });
    return this.apply(plan.id);
  }
  async confirmChange({ changeId, deviceSn, setting, before, value, confirmed }: ConfirmArgs) {
    if (confirmed !== true)
      throw new ValidationError("Explicit confirmation of the exact change is required.");
    const p = this.plan(changeId);
    if (
      p.operation === "action" ||
      ["cevlog", "cenlog", "fltclr", "fctrst", "roffen"].includes(p.setting)
    )
      throw new ValidationError("Device actions require the owner review page.");
    if (
      p.deviceSn !== deviceSn ||
      p.setting !== setting ||
      p.before !== before ||
      p.value !== value
    )
      throw new ValidationError(
        "Confirmation does not match the prepared change. Review the exact before/after values again.",
      );
    return this.apply(changeId);
  }
  plan(id: string) {
    const p = this.get("control:" + id);
    if (!p) throw new ValidationError("Change was not found.");
    return p;
  }
  review(id: string) {
    return publicPlan(this.plan(id));
  }
  async apply(id: string) {
    const p = this.plan(id);
    if (p.state !== "awaiting_owner_approval")
      throw new ValidationError("This change was already processed; check its status.");
    if (this.now() > p.expiresAt)
      throw new ValidationError("Approval expired. Prepare a new change.");
    if (this.get("control-busy:" + p.deviceSn))
      throw new ValidationError("Another change is being submitted for this inverter.");
    // Persist before the first await: duplicate submissions and ambiguous failures never resend.
    p.state = "validating";
    this.put("control:" + id, p);
    this.put("control-busy:" + p.deviceSn, id);
    try {
      const snapshot = await readSettings(this.client, p.deviceSn);
      const observed = Date.parse(snapshot.observedAt || "");
      if (
        !Number.isFinite(observed) ||
        this.now() - observed > 15 * 60000 ||
        observed - this.now() > 60000
      )
        throw new ValidationError(
          "Settings are stale or missing measurement time. Refresh the inverter in Felicity before changing it.",
        );
      const row = validateChange(snapshot, p.setting, p.value);
      if (
        row.current !== p.before ||
        JSON.stringify(row.command) !== JSON.stringify(p.command) ||
        row.sectionUseType !== p.sectionUseType
      )
        throw new ValidationError("Settings changed since preview. Prepare a new change.");
      if (this.now() > p.expiresAt)
        throw new ValidationError("Approval expired. Prepare a new change.");
      p.state = "submitting";
      p.submittedAt = this.now();
      this.put("control:" + id, p);
      const rawCommands: unknown = await this.client.request(
        "/deviceCommand/create_setting_command",
        {
          deviceSn: p.deviceSn,
          timeZone: this.client.timeZone,
          timestamp: p.submittedAt,
          oldVersion: 1,
          useType: row.sectionUseType,
          groupId: row.command.groupId,
          realContentParam: [row.command.fieldName],
          deviceCommands: [
            {
              ...row.command,
              ...(row.inputType === "time"
                ? {
                    fieldValueHigh: Number(String(p.value).split(":")[0]),
                    fieldValueLow: Number(String(p.value).split(":")[1]),
                  }
                : { fieldValue: row.valueMap?.[String(p.value)] ?? p.value }),
            },
          ],
        },
        { allowRetry: false },
      );
      const commands = parseVendor(commandReceiptsSchema, rawCommands, "command receipt");
      p.commandIds = commands.map((c) => String(c.id));
      p.state = "submitted";
    } catch (e) {
      p.state = p.submittedAt ? "uncertain" : "rejected";
      p.error = p.submittedAt
        ? "Submission outcome is unknown. Do not resend; check vendor command history/device settings."
        : errorMessage(e);
    } finally {
      this.put("control:" + id, p);
      this.put("control-busy:" + p.deviceSn, null);
    }
    return publicPlan(p);
  }
  async status(id: string) {
    const p = this.plan(id);
    if (!p.commandIds) return publicPlan(p);
    const rawReceipt: unknown = await this.client.request(
      "/deviceCommand/get_device_command_status",
      {
        id: p.commandIds.join(","),
      },
    );
    const receipt = parseVendor(commandStatusSchema, rawReceipt, "command status");
    p.state =
      receipt?.result === 1
        ? "device_acknowledged"
        : receipt?.result === 0
          ? "device_rejected"
          : "pending";
    const snapshot = await readSettings(this.client, p.deviceSn);
    const current = snapshot.settings.find((s) => s.key === p.setting)?.current;
    const time = Date.parse(snapshot.observedAt || "");
    p.readBack = {
      value: current,
      observedLocal: snapshot.observedLocal,
      matches: current === p.value,
      fresh: Number.isFinite(time) && time >= p.submittedAt! && time <= this.now() + 60000,
    };
    p.verified = p.state === "device_acknowledged" && p.readBack.matches && p.readBack.fresh;
    if (p.verified) p.state = "verified";
    this.put("control:" + id, p);
    return publicPlan(p);
  }
}
