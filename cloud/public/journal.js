export const journalColumns={date:d=>d.date,pv:d=>d.pvKwh,peak:d=>d.peak?.watts??null,nearPeak:d=>d.coverageHours>0?d.peakHours:null,grid:d=>d.gridKnownHours>0?d.gridHours:null,battery:d=>d.lowest?.soc??null,load:d=>d.coverageHours>0?d.loadKwh:null,coverage:d=>d.coverageHours};
export function sortJournal(days,column='date',direction='desc'){
 const value=journalColumns[column]??journalColumns.date;
 return [...days].sort((a,b)=>{const x=value(a),y=value(b),missing=v=>v===null||v===undefined||typeof v==='number'&&!Number.isFinite(v);if(missing(x)!==missing(y))return missing(x)?1:-1;const difference=missing(x)?0:typeof x==='string'?x.localeCompare(y):x-y;return (direction==='asc'?difference:-difference)||b.date.localeCompare(a.date);});
}
