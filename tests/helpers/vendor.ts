export const user = ["owner", "example.test"].join(String.fromCharCode(64)),
  password = "synthetic-fixture-password";
export const stamp = () => new Date().toLocaleString("sv-SE", { timeZone: "Africa/Lagos" });
export const vendorControls: { total: number; submissions: import("./fakes.js").CommandBody[] } = {
  total: 60,
  submissions: [],
};
export async function fakeVendor(req: Request) {
  const path = new URL(req.url).pathname;
  let data;
  if (path === "/userlogin") data = { token: "synthetic-vendor-token" };
  else if (path === "/plant/list_condition_plant")
    data = {
      dataList: [{ id: "test-plant", plantName: "Example house" }],
      total: 1,
    };
  else if (path === "/device/list_device_all_type")
    data = {
      dataList: [
        {
          deviceSn: "fixture-inverter",
          deviceType: "OG",
          plantId: "test-plant",
        },
      ],
      total: 1,
    };
  else if (path === "/plant/plantDetails") data = { id: "test-plant", timeZone: "UTC+01:00" };
  else if (path === "/device/get_device_snapshot")
    data = {
      dataTimeStr: stamp(),
      acRInVolt: "230",
      emsSoc: "60",
      pvTotalPower: "500",
      acTotalOutActPower: "200",
      acTtlInpower: "100",
      reportFreq: 300,
    };
  else if (
    [
      "/storageRealtimeData/list_storageRealtimeData_new",
      "/device/device_warring_list",
      "/device/warring/group",
    ].includes(path)
  )
    data = { dataList: [], total: 0 };
  else if (path === "/storageRealtimeData/display") data = [{ field: "acRInVolt", unit: "V" }];
  else if (path === "/deviceCommand/get_command_product_setting_config") {
    const fields = [
      "fieldName",
      "showNameEn",
      "editEnable",
      "showEnable",
      "dataHandlerType",
      "unit",
      "min",
      "max",
      "step",
      "groupId",
      "paramType",
      "useType",
    ];
    data = {
      mapping: Object.fromEntries(fields.map((f) => [f, f])),
      compressMetadataList: [
        {
          fieldName: "mccur",
          showNameEn: "Maximum charging current",
          editEnable: 1,
          showEnable: 1,
          dataHandlerType: 0,
          unit: "A",
          min: 10,
          max: 100,
          step: 10,
          groupId: 1,
          paramType: 0,
          useType: 1,
        },
        {
          fieldName: "maccurr",
          showNameEn: "Maximum grid charging current",
          editEnable: 1,
          showEnable: 1,
          dataHandlerType: 0,
          unit: "A",
          min: 0,
          max: 100,
          step: 10,
          groupId: 1,
          paramType: 0,
          useType: 1,
        },
      ],
    };
  } else if (path === "/productSettingPermissionConfig/get_product_setting_permission_config")
    data = [{ useType: 1, params: [{ name: "mccur" }, { name: "maccurr" }] }];
  else if (path === "/deviceCommand/get_command_setting_original_value")
    data = {
      mccur: vendorControls.total,
      maccurr: 20,
      timezone: "UTC+01:00",
      dateTime: new Date(Date.now() + 1000).toLocaleString("sv-SE", {
        timeZone: "Africa/Lagos",
      }),
    };
  else if (path === "/deviceCommand/create_setting_command") {
    const command = (await req.json()) as import("./fakes.js").CommandBody;
    vendorControls.submissions.push(command);
    vendorControls.total = Number(command.deviceCommands[0]!.fieldValue);
    data = [{ id: "fixture-command-1" }];
  } else if (path === "/deviceCommand/get_device_command_status") data = { result: 1 };
  else if (path === "/device/get_energy_flow2") data = { gridPower: 100 };
  else if (path === "/storageRealtimeData/chart_storageRealtimeData_mate") {
    const b = (await req.json()) as { chartScopeType?: number; field?: string[] };
    const series =
      b.chartScopeType === 3
        ? [{ field: "emsSoc", data: ["60", "60"] }]
        : b.field?.includes("acRInVolt")
          ? [{ field: "acRInVolt", data: ["230", "230"] }]
          : [{ field: "pvElectricity", data: ["500", "500"] }];
    data = {
      dataTime: ["00:00", "00:05"],
      storageMateDTOS: series,
      pvOutputKwh: 1,
    };
  } else return Response.json({ code: 404 });
  return Response.json({ code: 200, data });
}
