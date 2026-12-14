import { logFailure } from "../lib/logging.js";
import { z } from "zod";
import { batteryCharge } from "../domain/battery-charge.js";
import { readSettings } from "../domain/controls.js";
import type { ControlPort, SettingsSnapshot, SolarClient } from "../domain/types.js";
import { FelicityClient } from "../vendor/felicity-client.js";
import { registerTool } from "./register.js";
import type { ToolOverrides } from "./tools.js";
import { createServer as createReadServer } from "./tools.js";
export type ControlOverrides = ToolOverrides & {
  get_inverter_settings?: (args: { deviceSn: string }) => Promise<SettingsSnapshot>;
};

// Keep the existing data server independent of cloud-only control workflows.
export function createServer(
  c: SolarClient = new FelicityClient(),
  overrides: ControlOverrides = {},
  controls: ControlPort | null = null,
  analysis: import("../domain/analytics.js").AnalysisOptions = {},
) {
  const server = createReadServer(c, overrides, analysis);
  const register = <S extends z.ZodRawShape>(
    name: string,
    description: string,
    inputSchema: S,
    fn: (args: z.infer<z.ZodObject<S>>) => unknown,
    write = false,
  ) => registerTool(server, name, description, inputSchema, fn, write);
  register(
    "get_inverter_settings",
    "Read all inverter settings, including battery thresholds, voltages, charging, output, schedules and display options, units, allowed values and per-model limits and reasons for vendor-locked fields. Cloud settings can lag the device. Does not modify settings.",
    { deviceSn: z.string().min(1).max(100) },
    (args) =>
      overrides.get_inverter_settings
        ? overrides.get_inverter_settings(args)
        : controls?.read
          ? controls.read(args.deviceSn)
          : readSettings(c, args.deviceSn),
  );
  register(
    "get_battery_charging",
    "Read measured charging current in amps for every battery and the complete total, plus BMS-reported maximum charging current per battery and total. Stale or incomplete totals are unknown. These BMS limits are telemetry, not writable inverter current settings.",
    { plantId: z.string().min(1) },
    async ({ plantId }) => {
      const devices = (await c.devices(plantId)).items;
      const snapshots = [];
      for (const d of devices.filter((d) => d.deviceType === "BP")) {
        try {
          snapshots.push(await c.snapshot(d.deviceSn));
        } catch (error) {
          logFailure("battery_snapshot_failed", error);
          snapshots.push({ device: d, snapshot: null });
        }
      }
      const summary = batteryCharge(devices, snapshots),
        inverterLimits = [];
      for (const device of devices.filter((d) => d.deviceType === "OG")) {
        try {
          const s = await (overrides.get_inverter_settings
            ? overrides.get_inverter_settings({ deviceSn: device.deviceSn })
            : controls?.read
              ? controls.read(device.deviceSn)
              : readSettings(c, device.deviceSn));
          inverterLimits.push({
            deviceSn: device.deviceSn,
            name: device.alias || device.deviceModel,
            maxChargingAmps:
              s.settings.find((r) => r.key === "max_charging_current")?.current ?? null,
            maxGridChargingAmps:
              s.settings.find((r) => r.key === "max_grid_charging_current")?.current ?? null,
          });
        } catch (error) {
          logFailure("inverter_settings_failed", error);
          inverterLimits.push({
            deviceSn: device.deviceSn,
            maxChargingAmps: null,
            maxGridChargingAmps: null,
          });
        }
      }
      return {
        ...summary,
        inverterLimits,
        totalConfiguredChargingAmps:
          inverterLimits.length && inverterLimits.every((d) => Number.isFinite(d.maxChargingAmps))
            ? inverterLimits.reduce((sum, d) => sum + Number(d.maxChargingAmps), 0)
            : null,
      };
    },
  );
  if (controls?.prepare) {
    if (controls.setChargingCurrent)
      register(
        "set_charging_current",
        "Use when the owner explicitly requests a charging-current limit change. Applies ONE requested total or grid charging-current limit immediately, without a separate approval link or confirmation step. Never call proactively or infer an unrequested limit. Values are DC amps per inverter, not measured current. Vendor limits, total >= grid, freshness and single-submit checks remain enforced. A submission is not success: check get_inverter_change_status using the returned id. Never automatically resend an uncertain command. Other settings must use prepare_inverter_change.",
        {
          deviceSn: z.string().min(1).max(100),
          setting: z.enum(["max_charging_current", "max_grid_charging_current"]),
          value: z.number().finite(),
        },
        (args) => controls.setChargingCurrent!(args),
        true,
      );
    if (controls.confirmChange)
      register(
        "confirm_inverter_change",
        "Apply one prepared inverter setting change ONLY after showing the exact device, setting, before/after values and units and receiving a subsequent explicit owner confirmation in this chat. The original request is not confirmation. Copy all values from the prepared plan. Device actions such as reset, shutdown and clearing records still require the owner review page; never submit that page on their behalf. Requires solar:write. Check status after submission; never resend an uncertain command.",
        {
          changeId: z.string().uuid(),
          deviceSn: z.string().min(1).max(100),
          setting: z.string().min(1).max(100),
          before: z.union([z.number().finite(), z.string(), z.null()]),
          value: z.union([z.number().finite(), z.string()]),
          confirmed: z.literal(true),
        },
        (args) => controls.confirmChange!(args),
        true,
      );
    register(
      "prepare_inverter_change",
      "Prepare ONE inverter setting change using a key returned by get_inverter_settings; time values use HH:MM. Preparation does not change hardware. Follow the returned next instruction: ordinary settings can use explicit in-chat confirmation when confirm_inverter_change is available; device actions require the owner review URL. Never open/submit owner approval on their behalf. For explicitly requested charging-current limits prefer set_charging_current when available. Currents are per inverter. Requires solar:write permission.",
      {
        deviceSn: z.string().min(1).max(100),
        setting: z.string().min(1).max(100),
        value: z.union([z.number().finite(), z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)]),
      },
      (args) => controls.prepare!(args),
      true,
    );
    register(
      "get_inverter_change_status",
      "Read a prepared change's submission, device acknowledgment and fresh read-back verification. Pending or uncertain is not success. Never automatically resubmit an uncertain command.",
      { changeId: z.string().uuid() },
      (args) => controls.status(args.changeId),
    );
  }
  return server;
}
