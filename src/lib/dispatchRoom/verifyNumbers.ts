// Inputs are signed cash flows starting at t=0, or ordered historical observations.
export function verifyNumbers(mode:'npv'|'naive',v:readonly number[],parameter:number){
 if(v.length<2||!Number.isFinite(parameter)||!Array.from(v).every(Number.isFinite))return null;
 if(mode==='npv'){
  if(parameter<=-1)return null;
  const pv=v.map((x,i)=>x/(1+parameter)**i);
  const sum=pv.reduce((a,b)=>a+b,0);
  const scale=pv.reduce((a,b)=>a+Math.abs(b),0);
  if(!Number.isFinite(scale))return null;
  return {value:Math.abs(sum)<=Number.EPSILON*scale*v.length?0:Number(sum.toPrecision(14)),pv};
 }
 if(mode!=='naive'||!Number.isInteger(parameter)||parameter<1||parameter>=v.length)return null;
 const actual=v.slice(parameter), predictions=v.slice(parameter-1,-1);
 const errors=actual.map((x,i)=>x-predictions[i]);
 const value=errors.reduce((s,x)=>s+Math.abs(x),0)/errors.length;
 const mape=actual.includes(0)?null:100*errors.reduce((s,x,i)=>s+Math.abs(x/actual[i]),0)/errors.length;
 return Number.isFinite(value)&&(mape===null||Number.isFinite(mape))?{predictions,errors,value,mape}:null;
}

// Optional explicit structured inputs. Never guess cash flows from unstructured prose.
export function checkedFacts(text:string,expected:'npv'|'naive'){
 const rows=text.split(/\r?\n/).filter(l=>/^AM_CALC /.test(l));
 if(rows.length!==1||rows[0].length>600)return '';
 try{
  const {mode,values,parameter}=JSON.parse(rows[0].slice(8));
  if(mode!==expected||!Array.isArray(values)||values.length>24)return '';
  const result=verifyNumbers(mode,values,parameter);
  if(!result)return '';
  const detail='pv' in result?{NPV:result.value,PV:result.pv?.map(x=>Number(x.toPrecision(14)))}:{forecast:result.predictions,actualMinusForecast:result.errors,MAE:result.value,MAPE_percent:result.mape??'undefined'};
  const lines=result.pv
    ? result.pv.map((x,i)=>`t=${i}: ${values[i]} / (1 + ${parameter})^${i} = ${Number(x.toPrecision(14))}`)
    : result.errors.map((x,i)=>`period ${parameter+i+1}: actual ${values[parameter+i]} - forecast ${result.predictions[i]} = ${x}${values[parameter+i]===0?' (zero actual, MAPE undefined)':''}`);
  const working=lines.join('\n');
  return '\nLocal calculation for supplied inputs: '+JSON.stringify(detail)+'\nUse these exact working rows in order. Do not recalculate.\n'+working;
 }catch{return ''}
}
