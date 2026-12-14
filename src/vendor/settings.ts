import { z } from "zod";
import { optionalVendor, parseVendor } from "./validation.js";
import { ValidationError } from "../lib/errors.js";
import type { SolarClient, SettingsSnapshot } from "../domain/types.js";
const optionalNumber = optionalVendor(z.number().finite());
const optionalString = optionalVendor(z.string());
export const metadataSchema = z
  .object({
    fieldName: z.string(),
    deviceParamName: optionalString,
    dataHandlerType: optionalNumber,
    componentType: optionalNumber,
    paramType: optionalNumber,
    baseNumber: optionalNumber,
    magnification: optionalNumber,
    precisions: optionalNumber,
    valueOffset: optionalVendor(z.unknown()),
    associatedShowControl: optionalVendor(
      z.record(
        z.string(),
        z.object({
          value: optionalVendor(z.array(z.unknown())),
          nEdit: optionalVendor(z.object({ value: optionalVendor(z.array(z.unknown())) })),
        }),
      ),
    ),
    showAlgorithm: optionalVendor(z.array(z.unknown())),
    nEditAlgorithm: optionalVendor(z.array(z.unknown())),
    enumList: optionalVendor(
      z.array(z.object({ value: optionalVendor(z.unknown()), key: z.string() })),
    ),
    editEnable: optionalNumber,
    showEnable: optionalNumber,
    deviceBaseParamName: optionalVendor(z.unknown()),
    rangeControl: optionalVendor(z.unknown()),
    nonEditableCondition: optionalVendor(z.unknown()),
    dependenceParam: optionalVendor(z.unknown()),
    dependentAssociationParameters: optionalVendor(z.unknown()),
    groupShowControl: optionalVendor(z.unknown()),
    step: optionalVendor(z.unknown()),
    min: optionalVendor(z.unknown()),
    max: optionalVendor(z.unknown()),
    showNameEn: optionalString,
    showName: optionalString,
    helpInfo: optionalString,
    unit: optionalString,
    groupId: optionalVendor(z.unknown()),
    useType: optionalVendor(z.unknown()),
  })
  .passthrough();
type MetadataRow = z.infer<typeof metadataSchema>;
interface PermissionSection {
  params?: { name: string }[] | undefined;
  buttons?: { name: string }[] | undefined;
  groups?: PermissionSection[] | undefined;
  useType?: unknown;
  pwdCheckParam?: unknown;
  realName?: string | undefined;
  name?: string | undefined;
}
export const permissionSchema: z.ZodType<PermissionSection> = z.lazy(() =>
  z
    .object({
      params: optionalVendor(z.array(z.object({ name: z.string() }))),
      buttons: optionalVendor(z.array(z.object({ name: z.string() }))),
      groups: optionalVendor(z.array(permissionSchema)),
      useType: optionalVendor(z.unknown()),
      pwdCheckParam: optionalVendor(z.unknown()),
      realName: optionalVendor(z.string()),
      name: optionalVendor(z.string()),
    })
    .passthrough(),
);
export const configSchema = z.object({
  mapping: z.record(z.string(), z.string()),
  compressMetadataList: z.array(z.record(z.string(), z.unknown())),
});
export const valuesSchema = z
  .object({ dateTime: optionalVendor(z.string()), timezone: optionalVendor(z.string()) })
  .catchall(z.unknown());
// Stable aliases retained for existing MCP clients; other keys use vendor field names.
export const SETTINGS = Object.freeze({
  max_charging_current: "mccur",
  max_grid_charging_current: "maccurr",
  charging_priority: "cspri",
  output_priority: "ospri",
});
const paths = {
  config: "/deviceCommand/get_command_product_setting_config",
  permissions: "/productSettingPermissionConfig/get_product_setting_permission_config",
  values: "/deviceCommand/get_command_setting_original_value",
};
const present = (v: unknown) => v !== null && v !== undefined && v !== "";
function permittedNames(
  tree: PermissionSection[] | undefined,
  names = new Set<string>(),
): Set<string> {
  for (const item of Array.isArray(tree) ? tree : []) {
    for (const p of [...(item.params || []), ...(item.buttons || [])]) names.add(p.name);
    permittedNames(item.groups, names);
  }
  return names;
}
export async function readSettings(
  client: SolarClient,
  deviceSn: string,
): Promise<SettingsSnapshot> {
  const device = await client.device(deviceSn);
  if (device.deviceType !== "OG")
    throw new ValidationError("Only inverter devices support these controls.");
  const config = await client.request(paths.config, { deviceSn, oldVersion: 1 });
  const cfg = parseVendor(configSchema, config, "settings metadata");
  const permissions = parseVendor(
    z.array(permissionSchema),
    await client.request(paths.permissions, { deviceSn, oldVersion: 1 }),
    "settings permissions",
  );
  const values = parseVendor(
    valuesSchema,
    await client.request(paths.values, { deviceSn, oldVersion: 1 }),
    "settings values",
  );
  const data = { config: cfg, permissions, values };
  const names = permittedNames(data.permissions);
  const rows = cfg.compressMetadataList.map((row) =>
    parseVendor(
      metadataSchema,
      Object.fromEntries(Object.entries(cfg.mapping).map(([key, short]) => [key, row[short]])),
      "decoded settings metadata",
    ),
  );
  const aliases = Object.fromEntries(Object.entries(SETTINGS).map(([k, v]) => [v, k]));
  const valueOf = (row: MetadataRow): number | string | null => {
    if (row.fieldName === "o2optmen")
      return present(data.values.o2optm) ? Number(Number(data.values.o2optm) !== 65535) : null;
    const raw = data.values[row.fieldName];
    if (!present(raw) || !Number.isFinite(Number(raw))) return null;
    if (row.dataHandlerType === 1 && row.componentType === 4) {
      const n = Number(raw);
      return `${String(Math.floor(n / 256)).padStart(2, "0")}:${String(n % 256).padStart(2, "0")}`;
    }
    return Number(
      (
        Number(raw) * Math.pow(row.baseNumber || 10, row.magnification || 0) -
        (Number(row.valueOffset) || 0)
      ).toFixed(row.precisions ?? 6),
    );
  };
  function condition(
    row: MetadataRow,
    algorithm: "showAlgorithm" | "nEditAlgorithm",
    kind: string,
  ): string | null {
    if (!row[algorithm]) return null;
    // These arrays name upstream fields whose association tables define the rule.
    for (const expression of row[algorithm]!) {
      if (typeof expression !== "string" || /[|]/.test(expression))
        return "Unsupported conditional rule";
      for (const name of expression.split("&&").map((s: string) => s.trim())) {
        const source = rows.find((r) => r.deviceParamName === name);
        const rule = Object.entries(source?.associatedShowControl || {}).find(
          ([name]) => name.toLowerCase() === row.deviceParamName?.toLowerCase(),
        )?.[1];
        const values = kind === "edit" ? rule?.nEdit?.value : rule?.value;
        if (!source) return "Conditional setting metadata is unavailable";
        if (kind === "edit" && !values) continue;
        if (!Array.isArray(values)) return "Conditional setting metadata is unavailable";
        const current = valueOf(source);
        if (current === null) return "A prerequisite value is unavailable";
        if (
          kind === "edit"
            ? values.some((v) => String(v) === String(current))
            : values.length && !values.some((v) => String(v) === String(current))
        )
          return `Unavailable with current ${source.showNameEn || source.showName || name}`;
      }
    }
    return null;
  }
  const settings = rows
    .filter((row) => row.fieldName)
    .map((row) => {
      const field = row.fieldName,
        key = aliases[field] || field;
      const section =
        (Array.isArray(data.permissions) ? data.permissions : []).find((s) =>
          (s.groups || []).some((g) => (g.params || []).some((p) => p.name === field)),
        ) ||
        (Array.isArray(data.permissions) ? data.permissions : []).find((s) =>
          [...(s.params || []), ...(s.buttons || [])].some((p) => p.name === field),
        );
      const group = section?.groups?.find((g) => (g.params || []).some((p) => p.name === field));
      const wireRow =
        field === "o2optmen" ? rows.find((r) => r.fieldName === "o2optm") || row : row;
      const action = !!section?.buttons?.some((p) => p.name === field) || field === "roffen";
      const time = row.dataHandlerType === 1 && row.componentType === 4 && row.paramType === 2;
      const options = Array.isArray(row.enumList)
        ? row.enumList.map((e) => ({ value: Number(e.value), label: e.key }))
        : [];
      let reason =
        !names.has(field) || !section
          ? "Not permitted by the inverter/account"
          : section.pwdCheckParam
            ? "Requires vendor installer authorization"
            : row.editEnable !== 1
              ? "Locked by the inverter"
              : row.showEnable !== 1
                ? "Unavailable on this model"
                : row.componentType != null && ![0, 1].includes(row.componentType) && !time
                  ? "Unsupported vendor input format"
                  : row.dataHandlerType !== 0 && !time
                    ? "Unsupported vendor command encoding"
                    : row.deviceBaseParamName ||
                        row.rangeControl ||
                        row.nonEditableCondition ||
                        row.dependenceParam ||
                        row.dependentAssociationParameters ||
                        row.groupShowControl
                      ? "Requires vendor-specific linked configuration"
                      : valueOf(row) === null && !action
                        ? "Current value is unavailable"
                        : (field === "o2optm" ? null : condition(row, "showAlgorithm", "show")) ||
                          condition(row, "nEditAlgorithm", "edit");
      const step = present(row.step) ? Number(row.step) : Math.pow(10, -(row.precisions || 0));
      if (!reason && !time && !options.length && (!present(row.min) || !present(row.max)))
        reason = "Vendor limits are missing";
      return {
        key,
        field,
        label: row.showNameEn || row.showName || field,
        group: section?.realName || "Other",
        subgroup: group?.name || null,
        description: row.helpInfo || null,
        current: valueOf(row),
        unit: row.unit || null,
        min: present(row.min) ? Number(row.min) : null,
        max: present(row.max) ? Number(row.max) : null,
        step,
        options:
          field === "o2optmen"
            ? options.map((o) => ({
                ...o,
                label:
                  o.value === 1 ? "ON (set duration to 5 minutes)" : "OFF (disable duration limit)",
              }))
            : options,
        operation: action ? "action" : "setting",
        inputType: time ? "time" : options.length ? "select" : "number",
        writable: !reason,
        reason,
        command: {
          groupId: wireRow.groupId,
          paramType: wireRow.paramType,
          useType: wireRow.useType,
          fieldName: wireRow.fieldName,
          dataHandlerType: wireRow.dataHandlerType,
        },
        ...(field === "o2optmen" ? { valueMap: { 0: 65535, 1: 5 } } : {}),
        sectionUseType: section?.useType,
      };
    });
  // dataTime is encoded as server-local UTC+08 for observed accounts. Use only
  // the explicit device-local dateTime + vendor timezone, never infer from it.
  const observedLocal = data.values.dateTime || null;
  const offset = /^UTC([+-]\d{2}:\d{2})$/.exec(data.values.timezone || "")?.[1];
  const parsed =
    observedLocal && offset ? Date.parse(observedLocal.replace(" ", "T") + offset) : NaN;
  return {
    deviceSn,
    model: device.deviceModel,
    plantId: device.plantId,
    observedLocal,
    observedAt: Number.isFinite(parsed) ? new Date(parsed).toISOString() : null,
    timezone: data.values.timezone || null,
    fetchedAt: new Date().toISOString(),
    settings,
    notice:
      "Values are vendor cloud settings, not proof of a fresh device read. Current limits are per inverter, not shared battery-bank limits.",
  };
}
