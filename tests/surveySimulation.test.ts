import test from 'node:test'
import assert from 'node:assert/strict'
import {simulate,parseSummary,exportData} from '../src/lib/surveySimulation'
const spec={n:150,scale:5,seed:42,groups:[{code:'TAN',means:[3.85,3.78,3.80,3.81],alpha:.782,min:.541}],quotas:{TYPE:[60,50,22,18]}}
test('deterministic, close fit, margins and provenance',()=>{
 const r=simulate(spec)
 assert.deepEqual(r,simulate(spec));assert.equal(r.rows.length,150)
 assert.equal(r.rows.filter(x=>x[0]===1).length,60)
 assert.ok(r.rows.flat().every(x=>Number.isInteger(x)&&x>=1&&x<=5))
 assert.ok(Math.abs(r.stats[0].alpha-.782)<.002)
 assert.ok(Math.abs(r.stats[0].min-.541)<.002)
 r.stats[0].items.forEach((v,i)=>assert.ok(Math.abs(v.mean-spec.groups[0].means[i])<.005))
 assert.match(exportData(r),/SYNTHETIC/)
})
test('reject invalid targets',()=>{
 for(const x of [{n:200},{n:0},{scale:6},{groups:[]},{groups:[{...spec.groups[0],means:[1,2,3]}]}])assert.throws(()=>simulate({...spec,...x}))
 assert.throws(()=>parseSummary('no data'))
})
test('Markdown, independent row-wise verification and rounded targets',()=>{
 const s=parseSummary('| Loại | A | 60 | 40% |\n| | B | 90 | 60% |\n| 1 | Scale | `RES` (RES1–4) | 4 | **0,811** | 0,572 | ok |\n'+[3.4,3.48,3.44,3.48].map((x,i)=>`| ${i+1} | RES${i+1} | Item | ${x} |`).join('\n'))
 const r=simulate(s),g=r.stats[0]
 const avg=(a:number[])=>a.reduce((x,y)=>x+y,0)/a.length
 const cov=(a:number[],b:number[])=>{const m=avg(a),n=avg(b);return avg(a.map((x,i)=>(x-m)*(b[i]-n)))*a.length/(a.length-1)}
 const variance=(a:number[])=>cov(a,a)
 const total=r.rows.map(row=>row.slice(1).reduce((x,y)=>x+y,0))
 const variances=g.items.map((item,i)=>{
 const col=r.rows.map(row=>row[i+1]),rest=total.map((x,j)=>x-col[j]);assert.ok(Math.abs(item.citc-cov(col,rest)/Math.sqrt(variance(col)*variance(rest)))<1e-8);assert.ok(Math.abs(item.deletedVariance-variance(rest))<1e-8);return variance(col)})
 assert.ok(Math.abs(g.alpha-4/3*(1-avg(variances)*4/variance(total)))<1e-8)
 assert.equal(g.alpha.toFixed(3),'0.811');assert.equal(g.min.toFixed(3),'0.572')
})
test('duplicate columns, bad seed, invalid alpha, quotas and CSV formulas fail closed',()=>{
 for(const v of [{seed:NaN},{quotas:{'=TEST':[150]}},{groups:[...spec.groups,...spec.groups]},{groups:[{...spec.groups[0],alpha:1}]}])assert.throws(()=>simulate({...spec,...v}))
})
