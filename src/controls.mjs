import { randomUUID } from 'node:crypto';

// Stable aliases retained for existing MCP clients; other keys use vendor field names.
export const SETTINGS = Object.freeze({
  max_charging_current: 'mccur',
  max_grid_charging_current: 'maccurr',
  charging_priority: 'cspri',
  output_priority: 'ospri',
});
const paths = {
  config: '/deviceCommand/get_command_product_setting_config',
  permissions: '/productSettingPermissionConfig/get_product_setting_permission_config',
  values: '/deviceCommand/get_command_setting_original_value',
};
const present = (v) => v !== null && v !== undefined && v !== '';
function permittedNames(tree, names = new Set()) {
  for (const item of Array.isArray(tree) ? tree : []) {
    for (const p of [...(item.params || []),...(item.buttons || [])]) names.add(p.name);
    permittedNames(item.groups, names);
  }
  return names;
}
export async function readSettings(client, deviceSn) {
  const device = await client.device(deviceSn);
  if (device.deviceType !== 'OG') throw new Error('Only inverter devices support these controls.');
  const data = {};
  for (const [key, path] of Object.entries(paths))
    data[key] = await client.request(path, { deviceSn, oldVersion: 1 });
  const cfg = data.config;
  if (!cfg?.mapping || !Array.isArray(cfg.compressMetadataList))
    throw new Error('Unsupported vendor settings metadata.');
  const names = permittedNames(data.permissions);
  const rows = cfg.compressMetadataList.map(row => Object.fromEntries(
    Object.entries(cfg.mapping).map(([key, short]) => [key, row[short]])));
  const aliases = Object.fromEntries(Object.entries(SETTINGS).map(([k,v])=>[v,k]));
  const valueOf = row => {
    if(row.fieldName==='o2optmen')return present(data.values.o2optm)?Number(Number(data.values.o2optm)!==65535):null;
    const raw = data.values[row.fieldName];
    if (!present(raw) || !Number.isFinite(Number(raw))) return null;
    if (row.dataHandlerType === 1 && row.componentType === 4) {
      const n=Number(raw); return `${String(Math.floor(n/256)).padStart(2,'0')}:${String(n%256).padStart(2,'0')}`;
    }
    return Number((Number(raw)*Math.pow(row.baseNumber || 10, row.magnification || 0)-(Number(row.valueOffset)||0)).toFixed(row.precisions ?? 6));
  };
  function condition(row, algorithm, kind) {
    if (!row[algorithm]) return null;
    // These arrays name upstream fields whose association tables define the rule.
    for (const expression of row[algorithm]) {
      if (typeof expression !== 'string' || /[|]/.test(expression)) return 'Unsupported conditional rule';
      for (const name of expression.split('&&').map(s=>s.trim())) {
        const source=rows.find(r=>r.deviceParamName===name);
        const rule=Object.entries(source?.associatedShowControl||{}).find(([name])=>name.toLowerCase()===row.deviceParamName?.toLowerCase())?.[1];
        const values=kind==='edit'?rule?.nEdit?.value:rule?.value;
        if (!source) return 'Conditional setting metadata is unavailable';
        if(kind==='edit'&&!values)continue;
        if(!Array.isArray(values))return 'Conditional setting metadata is unavailable';
        const current=valueOf(source);
        if (current===null) return 'A prerequisite value is unavailable';
        if (kind==='edit' ? values.some(v=>String(v)===String(current)) : values.length && !values.some(v=>String(v)===String(current)))
          return `Unavailable with current ${source.showNameEn || source.showName || name}`;
      }
    }
    return null;
  }
  const settings = rows.filter(row=>row.fieldName).map(row => {
    const field=row.fieldName, key=aliases[field] || field;
    const section=(Array.isArray(data.permissions)?data.permissions:[]).find(s=>
      (s.groups||[]).some(g=>(g.params||[]).some(p=>p.name===field))) ||
      (Array.isArray(data.permissions)?data.permissions:[]).find(s=>[...(s.params||[]),...(s.buttons||[])].some(p=>p.name===field));
    const group=section?.groups?.find(g=>(g.params||[]).some(p=>p.name===field));
    const wireRow=field==='o2optmen'?rows.find(r=>r.fieldName==='o2optm')||row:row;
    const action=!!section?.buttons?.some(p=>p.name===field)||field==='roffen';
    const time=row.dataHandlerType===1 && row.componentType===4 && row.paramType===2;
    const options=Array.isArray(row.enumList)?row.enumList.map(e=>({value:Number(e.value),label:e.key})):[];
    let reason=!names.has(field)||!section?'Not permitted by the inverter/account':
      section.pwdCheckParam?'Requires vendor installer authorization':
      row.editEnable!==1?'Locked by the inverter':row.showEnable!==1?'Unavailable on this model':
      row.componentType!=null&&![0,1].includes(row.componentType)&&!time?'Unsupported vendor input format':
      row.dataHandlerType!==0&&!time?'Unsupported vendor command encoding':
      row.deviceBaseParamName||row.rangeControl||row.nonEditableCondition||row.dependenceParam||row.dependentAssociationParameters||row.groupShowControl?'Requires vendor-specific linked configuration':
      valueOf(row)===null&&!action?'Current value is unavailable':
      (field==='o2optm'?null:condition(row,'showAlgorithm','show')) || condition(row,'nEditAlgorithm','edit');
    const step=present(row.step)?Number(row.step):Math.pow(10,-(row.precisions||0));
    if (!reason && !time && !options.length && (!present(row.min)||!present(row.max))) reason='Vendor limits are missing';
    return {key,field,label:row.showNameEn||row.showName||field,group:section?.realName||'Other',
      subgroup:group?.name||null,description:row.helpInfo||null,current:valueOf(row),
      unit:row.unit||null,min:present(row.min)?Number(row.min):null,max:present(row.max)?Number(row.max):null,
      step,options:field==='o2optmen'?options.map(o=>({...o,label:o.value===1?'ON (set duration to 5 minutes)':'OFF (disable duration limit)'})):options,operation:action?'action':'setting',inputType:time?'time':options.length?'select':'number',writable:!reason,reason,
      command:{groupId:wireRow.groupId,paramType:wireRow.paramType,useType:wireRow.useType,fieldName:wireRow.fieldName,dataHandlerType:wireRow.dataHandlerType},
      ...(field==='o2optmen'?{valueMap:{0:65535,1:5}}:{}),
      sectionUseType:section?.useType};
  });
  // dataTime is encoded as server-local UTC+08 for observed accounts. Use only
  // the explicit device-local dateTime + vendor timezone, never infer from it.
  const observedLocal = data.values.dateTime || null;
  const offset = /^UTC([+-]\d{2}:\d{2})$/.exec(data.values.timezone || '')?.[1];
  const parsed = observedLocal && offset ? Date.parse(observedLocal.replace(' ','T')+offset) : NaN;
  return { deviceSn, model: device.deviceModel, plantId: device.plantId,
    observedLocal, observedAt: Number.isFinite(parsed) ? new Date(parsed).toISOString() : null,
    timezone: data.values.timezone || null, fetchedAt: new Date().toISOString(), settings,
    notice: 'Values are vendor cloud settings, not proof of a fresh device read. Current limits are per inverter, not shared battery-bank limits.' };
}
export function validateChange(snapshot, setting, value) {
  const row = snapshot.settings.find(s => s.key === setting);
  if (!row) throw new Error('Setting is not supported.');
  if (!row.writable) throw new Error(row.reason || 'This setting is not writable for this inverter/account.');
  if (row.inputType === 'time') {
    if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('Use HH:MM in 24-hour time.');
  } else {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('A finite numeric value is required.');
  if (row.options.length) {
    if (!row.options.some(o => o.value === value)) throw new Error('Choose a listed option.');
  } else {
    if (!Number.isFinite(row.min) || !Number.isFinite(row.max) || !(row.step > 0))
      throw new Error('Vendor limits are missing; refusing change.');
    if (value < row.min || value > row.max || Math.abs((value-row.min)/row.step - Math.round((value-row.min)/row.step)) > 1e-7)
      throw new Error(`Value must be between ${row.min} and ${row.max}, in steps of ${row.step}.`);
  }
  }
  const total = setting === 'max_charging_current' ? value : snapshot.settings.find(s => s.key === 'max_charging_current')?.current;
  const grid = setting === 'max_grid_charging_current' ? value : snapshot.settings.find(s => s.key === 'max_grid_charging_current')?.current;
  if (setting.includes('charging_current') && (!(total >= grid)))
    throw new Error('Grid charging current cannot exceed total charging current.');
  const fieldValue=f=>snapshot.settings.find(s=>s.field===f)?.current;
  if (['bb2cv','bb2dcv'].includes(row.field)) {
    const low=row.field==='bb2cv'?value:fieldValue('bb2cv'),high=row.field==='bb2dcv'?value:fieldValue('bb2dcv');
    if (!Number.isFinite(low)||!Number.isFinite(high)||high-low<4) throw new Error('Battery return-to-discharge voltage must be at least 4 V above return-to-charge voltage.');
  }
  if (row.operation!=='action' && value === row.current) throw new Error('This value is already configured.');
  return row;
}
const publicPlan = p => {
  const { command, sectionUseType, ...result } = p;
  return result;
};
export class InverterControls {
  constructor(client, {get, put, now = Date.now}) { Object.assign(this, {client, get, put, now}); }
  async prepare({deviceSn, setting, value}) {
    const snapshot = await readSettings(this.client, deviceSn);
    const row = validateChange(snapshot, setting, value);
    const plan = { id: randomUUID(), deviceSn, model: snapshot.model, plantId: snapshot.plantId,
      setting, label: row.label, operation:row.operation, before: row.current, value, unit: row.unit, options: row.options,
      requiresOwnerReview: row.operation === 'action' || ['cevlog','cenlog','fltclr','fctrst','roffen'].includes(setting),
      command: row.command, sectionUseType: row.sectionUseType,
      createdAt: this.now(), expiresAt: this.now()+5*60000, state: 'awaiting_owner_approval' };
    this.put('control:'+plan.id, plan);
    return publicPlan(plan);
  }
  async setChargingCurrent({deviceSn, setting, value}) {
    if (!['max_charging_current','max_grid_charging_current'].includes(setting))
      throw new Error('Only charging-current limits can be changed directly.');
    const plan = await this.prepare({deviceSn,setting,value});
    return this.apply(plan.id);
  }
  async confirmChange({changeId, deviceSn, setting, before, value, confirmed}) {
    if (confirmed !== true) throw new Error('Explicit confirmation of the exact change is required.');
    const p = this.plan(changeId);
    if (p.operation === 'action' || ['cevlog','cenlog','fltclr','fctrst','roffen'].includes(p.setting))
      throw new Error('Device actions require the owner review page.');
    if (p.deviceSn !== deviceSn || p.setting !== setting || p.before !== before || p.value !== value)
      throw new Error('Confirmation does not match the prepared change. Review the exact before/after values again.');
    return this.apply(changeId);
  }
  plan(id) {
    const p = this.get('control:'+id);
    if (!p) throw new Error('Change was not found.');
    return p;
  }
  review(id) { return publicPlan(this.plan(id)); }
  async apply(id) {
    const p = this.plan(id);
    if (p.state !== 'awaiting_owner_approval') throw new Error('This change was already processed; check its status.');
    if (this.now() > p.expiresAt) throw new Error('Approval expired. Prepare a new change.');
    if (this.get('control-busy:'+p.deviceSn)) throw new Error('Another change is being submitted for this inverter.');
    // Persist before the first await: duplicate submissions and ambiguous failures never resend.
    p.state = 'validating';
    this.put('control:'+id,p);
    this.put('control-busy:'+p.deviceSn,id);
    try {
      const snapshot = await readSettings(this.client,p.deviceSn);
      const observed = Date.parse(snapshot.observedAt || '');
      if (!Number.isFinite(observed) || this.now()-observed > 15*60000 || observed-this.now()>60000)
        throw new Error('Settings are stale or missing measurement time. Refresh the inverter in Felicity before changing it.');
      const row = validateChange(snapshot,p.setting,p.value);
      if (row.current !== p.before || JSON.stringify(row.command) !== JSON.stringify(p.command) || row.sectionUseType !== p.sectionUseType)
        throw new Error('Settings changed since preview. Prepare a new change.');
      if (this.now() > p.expiresAt) throw new Error('Approval expired. Prepare a new change.');
      p.state = 'submitting'; p.submittedAt = this.now(); this.put('control:'+id,p);
      const commands = await this.client.request('/deviceCommand/create_setting_command', {
        deviceSn: p.deviceSn, timeZone: this.client.timeZone, timestamp: p.submittedAt,
        oldVersion: 1, useType: row.sectionUseType, groupId: row.command.groupId,
        realContentParam: [row.command.fieldName], deviceCommands: [{...row.command,...(row.inputType==='time'?{fieldValueHigh:Number(p.value.split(':')[0]),fieldValueLow:Number(p.value.split(':')[1])}:{fieldValue:row.valueMap?.[p.value]??p.value})}],
      }, {allowRetry:false});
      if (!Array.isArray(commands) || !commands.length || commands.some(c => !present(c.id)))
        throw new Error('No command receipt returned.');
      p.commandIds = commands.map(c=>String(c.id)); p.state = 'submitted';
    } catch (e) {
      p.state = p.submittedAt ? 'uncertain' : 'rejected';
      p.error = p.submittedAt ? 'Submission outcome is unknown. Do not resend; check vendor command history/device settings.' : e.message;
    } finally {
      this.put('control:'+id,p); this.put('control-busy:'+p.deviceSn,null);
    }
    return publicPlan(p);
  }
  async status(id) {
    const p = this.plan(id);
    if (!p.commandIds) return publicPlan(p);
    const receipt = await this.client.request('/deviceCommand/get_device_command_status',{id:p.commandIds.join(',')});
    p.state = receipt?.result === 1 ? 'device_acknowledged' : receipt?.result === 0 ? 'device_rejected' : 'pending';
    const snapshot = await readSettings(this.client,p.deviceSn);
    const current = snapshot.settings.find(s=>s.key===p.setting)?.current;
    const time = Date.parse(snapshot.observedAt || '');
    p.readBack = {value:current, observedLocal:snapshot.observedLocal,
      matches: current===p.value, fresh: Number.isFinite(time) && time >= p.submittedAt && time <= this.now()+60000};
    p.verified = p.state === 'device_acknowledged' && p.readBack.matches && p.readBack.fresh;
    if (p.verified) p.state = 'verified';
    this.put('control:'+id,p);
    return publicPlan(p);
  }
}
