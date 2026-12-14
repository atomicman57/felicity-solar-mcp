import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { fakeClient, fakeControls } from './fake-client.mjs';
const argumentsByName = {
  list_plants: {}, get_plant: {plantId:'plant-1'}, list_devices:{plantId:'plant-1'},
  get_device_snapshot:{deviceSn:'INV-A'}, get_all_snapshots:{plantId:'plant-1'},
  get_energy_flow:{plantId:'plant-1'},get_chart:{plantId:'plant-1',date:'2026-10-29'},
  get_history_rows:{deviceSn:'INV-A'},get_available_fields:{deviceSn:'INV-A'},
  get_device_alarms:{deviceSn:'INV-A'},get_alarm_summary:{plantId:'plant-1'},
  get_grid_status:{plantId:'plant-1'},get_daily_analysis:{plantId:'plant-1'},
  get_grid_patterns:{plantId:'plant-1',startDate:'2026-10-29',endDate:'2026-10-30'},
  get_inverter_settings:{deviceSn:'INV-A'},get_battery_charging:{plantId:'plant-1'},
  prepare_inverter_change:{deviceSn:'INV-A',setting:'max_charging_current',value:70},
  set_charging_current:{deviceSn:'INV-A',setting:'max_charging_current',value:70},
  confirm_inverter_change:{changeId:'33333333-3333-4333-8333-333333333333',deviceSn:'INV-A',setting:'max_charging_current',before:80,value:70,confirmed:true},
  get_inverter_change_status:{changeId:'33333333-3333-4333-8333-333333333333'},
};
export async function replay(createServer) {
  const RealDate=globalThis.Date;
  globalThis.Date=class extends RealDate {constructor(...args){super(...(args.length?args:['2026-11-02T10:00:00.000Z']));}static now(){return 1793613600000;}};
  const profiles=[];
  try {
    for(const profile of ['read','local','cloud']) {
      const c=fakeClient();
      const controls=profile==='read'?null:fakeControls(profile);
      if(controls)controls.read=async sn=>({deviceSn:sn,settings:[]});
      const server=createServer(c,{},controls),client=new Client({name:'contract',version:'1'});
      const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(a);await client.connect(b);
      try {
        const {tools}=await client.listTools();
        const calls=[];
        for(const tool of tools) {
          c.calls.length=0;
          const result=await client.callTool({name:tool.name,arguments:argumentsByName[tool.name]});
          calls.push({name:tool.name,result,requests:structuredClone(c.calls)});
        }
        for(const args of [{},{plantId:'plant-1',deviceSn:'INV-A'},{plantId:'plant-1',date:'2026-02-30'}])
          calls.push({name:'get_chart',arguments:args,result:await client.callTool({name:'get_chart',arguments:args})});
        profiles.push({profile,tools,calls});
      }finally{await client.close();await server.close();}
    }
    return JSON.parse(JSON.stringify(profiles));
  }finally{globalThis.Date=RealDate;}
}
