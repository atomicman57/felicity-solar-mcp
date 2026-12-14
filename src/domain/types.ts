/**
 * The vendor exposes model-dependent fields and compressed settings metadata.
 * This is the sole permissive external JSON boundary: retain unknown fields and
 * coercion semantics instead of silently dropping data during this compatibility port.
 */
export type VendorData = unknown;
export interface Plant {
  id: string | number;
  plantName?: string;
  timeZone?: string;
  timeZoneStr?: string;
  timezone?: string;
  [key: string]: unknown;
}
export interface Telemetry {
  timeZone?: string;
  dataTimeStr?: string;
  [key: string]: unknown;
}

export interface Device {
  id?: string | number;
  deviceSn: string;
  deviceType: string;
  plantId?: string | number;
  parentId?: string | number;
  alias?: string;
  deviceModel: string;
}
export interface Page<T> {
  items: T[];
  complete: boolean;
  warning?: string;
}
export interface Snapshot {
  device: Device;
  snapshot: Telemetry | null;
  fetchedAt?: string;
}
export interface Chart {
  dataTime?: string[];
  storageMateDTOS?: { field: string; data?: unknown[] }[];
  pvOutputKwh?: unknown;
}
export interface ChartQuery {
  plantId?: string | undefined;
  deviceSn?: string | undefined;
  date: string;
  period?: "hour" | "month" | "year";
  kind?: "power" | "soc" | "energy";
  fields?: string[];
}
export interface RequestOptions {
  method?: string;
  login?: boolean;
  retry?: number;
  allowRetry?: boolean;
}
export interface SolarClient {
  timeZone: string;
  stamp(): string;
  request<T = unknown>(endpoint: string, body?: unknown, options?: RequestOptions): Promise<T>;
  plants(): Promise<Page<Plant>>;
  plant(id: string): Promise<Plant>;
  devices(plantId?: string): Promise<Page<Device>>;
  device(sn: string | undefined): Promise<Device>;
  snapshot(sn: string): Promise<Snapshot>;
  chart(query: ChartQuery): Promise<Chart>;
}
export interface GeneratorContext {
  lastSoc: number | null;
  lastGrid: boolean | null;
  generatorOn?: boolean;
}
export interface Sample {
  date: string;
  time: string;
  minute: number;
  pv: number | null;
  grid: number | null;
  load: number | null;
  soc: number | null;
  charge?: number | null;
  discharge?: number | null;
  voltage?: number | null;
  temp?: number | null;
  gridOn: boolean | null;
  observedAt?: string;
  rawGridOn?: boolean | null;
  rawGrid?: number | null;
  sourceCorrection?: string;
  generatorOn?: boolean | null;
  generatorInferred?: boolean;
  generatorSolarStatus?: string;
  generatorContext?: GeneratorContext;
  syntheticGeneratorGap?: boolean;
}
export interface HistoryRecord {
  date: string;
  samples?: Sample[] | undefined;
  pvKwh?: unknown;
}
export interface Setting {
  key: string;
  field: string;
  label: string;
  group: string;
  subgroup: string | null;
  description: string | null;
  current: number | string | null;
  unit: string | null;
  min: number | null;
  max: number | null;
  step: number;
  options: { value: number; label: string }[];
  operation: string;
  inputType: string;
  writable: boolean;
  reason: string | null;
  command: Record<string, VendorData>;
  valueMap?: Record<string, number>;
  sectionUseType: VendorData;
}
export interface SettingsSnapshot {
  deviceSn: string;
  model: string;
  plantId?: string | number | undefined;
  observedLocal: string | null;
  observedAt: string | null;
  timezone: string | null;
  fetchedAt: string;
  settings: Setting[];
  notice: string;
}
export interface PrepareArgs {
  deviceSn: string;
  setting: string;
  value: number | string;
}
export interface ConfirmArgs extends PrepareArgs {
  changeId: string;
  before: number | string | null;
  confirmed: true;
}
export interface Plan extends PrepareArgs {
  id: string;
  model: string;
  plantId?: string | number | undefined;
  label: string;
  operation: string;
  before: number | string | null;
  unit: string | null;
  options: Setting["options"];
  requiresOwnerReview: boolean;
  command: Setting["command"];
  sectionUseType: VendorData;
  createdAt: number;
  expiresAt: number;
  state: string;
  submittedAt?: number;
  error?: string;
  commandIds?: string[];
  readBack?: {
    value: number | string | null | undefined;
    observedLocal: string | null;
    matches: boolean;
    fresh: boolean;
  };
  verified?: boolean;
}
export type PublicPlan = Omit<Plan, "command" | "sectionUseType">;
export interface ControlPort {
  read?(deviceSn: string): Promise<SettingsSnapshot>;
  prepare?(args: PrepareArgs): Promise<PublicPlan>;
  status(changeId: string): Promise<PublicPlan>;
  setChargingCurrent?(args: PrepareArgs): Promise<PublicPlan>;
  confirmChange?(args: ConfirmArgs): Promise<PublicPlan>;
}
export interface Session {
  token: string;
  expiry: number;
}
export interface SessionCache {
  load(): Promise<Session | null>;
  save(value: Session | null): Promise<void>;
}
