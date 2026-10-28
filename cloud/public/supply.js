import {gridEnergy} from './power.js';
const number=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
const sum=(a,b)=>a===null||b===null?null:a+b;
export function supplySummary(d,now=new Date()){
 const today=now.toLocaleDateString('en-CA',{timeZone:'Africa/Lagos'}),day=d?.days?.find(day=>day.date===today);
 const observed=Date.parse(d?.current?.observedAt||''),age=now.getTime()-observed;
 const fresh=d?.current?.live===true&&Number.isFinite(age)&&age>=-60000&&age<=900000;
 const kw=field=>fresh&&d.current.sourceCoverage?.[field]!==false&&number(d.current[field])!==null?Math.max(0,d.current[field])/1000:null;
 const time=now.toLocaleTimeString('en-GB',{timeZone:'Africa/Lagos',hour12:false}).split(':').map(Number);
 const grid=gridEnergy(day?.samples||[],time[0]*60+time[1]);
 const solarKw=kw('pv'),gridKw=kw('grid'),solarKwh=number(day?.pvKwh),gridKwh=grid.kwh;
 const banks=d?.batteryCharge?.banks||[],batteryKw=banks.length&&banks.every(b=>number(b.chargingWatts)!==null||b.chargingAmps===0)?banks.reduce((n,b)=>n+(b.chargingWatts||0)/1000,0):null;
 return {solarKw,gridKw,totalKw:sum(solarKw,gridKw),solarKwh,gridKwh,totalKwh:sum(solarKwh,gridKwh),batteryKw,gridKnownHours:grid.knownHours,observedAt:fresh?d.current.observedAt:null};
}
