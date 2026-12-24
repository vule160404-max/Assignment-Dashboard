export type Group={code:string,means:number[],alpha:number,min:number}
export type Spec={n:number,scale:number,seed:number,groups:Group[],quotas:Record<string,number[]>}
const sum=(a:number[])=>a.reduce((x,y)=>x+y,0)
const check=(ok:unknown,msg:string)=>{if(!ok)throw Error(msg)}
export function parseSummary(text:string):Spec{
 check(text.length<=500000,'Tệp quá lớn (tối đa 500 KB).')
 if(text.trim().startsWith('{'))return JSON.parse(text)
 const groups:Group[]=[],quotas:Spec['quotas']={},items=new Map<string,number>()
 const num=(s:string)=>Number(s?.replace(',','.'))
 let q=0
 for(const line of text.split(/\r?\n/)){
  if(!line.trim().startsWith('|'))continue
  const r=line.replace(/[`*]/g,'').split('|').slice(1).map(x=>x.trim())
  if(r.length>=7 && /^\d+$/.test(r[0]) && /^\w+/.test(r[2]) && /^\d+$/.test(r[3])){
   check(+r[3]<=20,'Tối đa 20 biến mỗi nhóm.')
   groups.push({code:r[2].split(/[ (]/)[0],means:Array(+r[3]).fill(0),alpha:num(r[4]),min:num(r[5])})
  }else if(/^[a-z]+\d+$/i.test(r[1]) && Number.isFinite(num(r[3]))){
   check(!items.has(r[1]),'Trùng mã '+r[1]);items.set(r[1],num(r[3]))
  }else if(r[3]?.endsWith('%') && /^\d+$/.test(r[2]) && r[1]!=='Cộng'){
   if(r[0])quotas['Q'+ ++q]=[]
   quotas['Q'+q]?.push(+r[2])
  }
 }
 check(groups.length && q,'Cần đủ ba bảng cơ cấu mẫu, Alpha và Mean hoặc dùng mẫu JSON.')
 for(const g of groups)g.means=g.means.map((_,i)=>items.get(g.code+(i+1))??0)
 check(items.size===sum(groups.map(g=>g.means.length)),'Thiếu hoặc thừa biến Mean.')
 return {n:sum(quotas.Q1),scale:5,seed:42,groups,quotas}
}
function validate(s:Spec){
 check(Number.isInteger(s.n)&&s.n>=10&&s.n<=5000 && [5,7].includes(s.scale)&&Number.isSafeInteger(s.seed),'N từ 10–5000, Likert 5 hoặc 7 và seed nguyên.')
 check(Array.isArray(s.groups)&&s.groups.length>0&&s.groups.length<=20,'Cần từ 1 đến 20 nhóm.')
 const names=new Set<string>()
 function name(x:string){
  check(/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(x)&&!names.has(x.toUpperCase())&&x.toUpperCase()!=='SOURCE','Tên cột trùng hoặc không hợp lệ: '+x);names.add(x.toUpperCase())
 }
 check(Object.keys(s.quotas).length<=20,'Tối đa 20 biến phân loại.')
 for(const [key,counts] of Object.entries(s.quotas)){
  name(key);check(Array.isArray(counts)&&counts.length<=100&&counts.every(v=>Number.isInteger(v)&&v>=0)&&sum(counts)===s.n, key+': tổng số lượng phải bằng N.')
 }
 for(const g of s.groups){
  check(typeof g.code==='string'&&Array.isArray(g.means)&&g.means.length>=3&&g.means.length<=20,'Mỗi nhóm cần từ 3–20 biến.')
  check([g.alpha,g.min].every(x=>Number.isFinite(x)&&x>=0&&x<1),g.code+': Alpha và tương quan phải từ 0 đến dưới 1.')
  g.means.forEach((x,i)=>{
   name(g.code+(i+1));check(Number.isFinite(x)&&Math.round(x*s.n)>s.n&&Math.round(x*s.n)<s.n*s.scale,g.code+(i+1)+': Mean không hợp lệ hoặc không có phương sai.')
  })
 }
 check(names.size<=120,'Tối đa 120 cột.')
}
// Each accepted swap preserves both item totals and response frequencies.
function fit(g:Group,n:number,scale:number,random:()=>number){
 const k=g.means.length,idx=(m:number)=>Math.floor(random()*m)
 const cols=g.means.map(m=>{
  const a=Array.from({length:n},()=>Math.min(scale,Math.max(1,Math.round(m+2*(random()+random()+random()-1.5)))))
  let delta=Math.round(m*n)-sum(a)
  for(let i=idx(n);delta;i=(i+1)%n){
   const d=Math.sign(delta)
   if(a[i]+d>=1&&a[i]+d<=scale){a[i]+=d;delta-=d}
  }
  if(a.every(v=>v===a[0])){a[0]++;a[1]--}
  return a
 })
 const totals=cols.map(sum),total=sum(totals)
 const ss=cols.map((c,i)=>sum(c.map(x=>x*x))-totals[i]**2/n),trace=sum(ss)
 const row=cols[0].map((_,i)=>sum(cols.map(c=>c[i])))
 let v=sum(row.map(x=>x*x))-total**2/n
 const cov=cols.map((c,i)=>sum(c.map((x,j)=>x*row[j]))-totals[i]*total/n)
 const alpha=(count:number,t:number,w:number)=>count/(count-1)*(1-t/w)
 const rest=(i:number)=>v+ss[i]-2*cov[i]
 const corr=(i:number)=>(cov[i]-ss[i])/Math.sqrt(ss[i]*rest(i))
 const cost=()=>{
  let low=1
  for(let i=0;i<k;i++)low=Math.min(low,corr(i))
  const score=(alpha(k,trace,v)-g.alpha)**2+(low-g.min)**2
  return Number.isFinite(score)?score:Infinity
 }
 // Update the covariance of each column with the row sum in O(k).
 function swap(i:number,a:number,b:number){
  const c=cols[i],d=c[b]-c[a],gap=row[a]-row[b]
  v+=2*d*(gap+d)
  for(let j=0;j<k;j++)cov[j]+=d*(cols[j][a]-cols[j][b])
  cov[i]+=d*(gap+2*d)
  row[a]+=d;row[b]-=d;[c[a],c[b]]=[c[b],c[a]]
 }
 let score=cost()
 for(let it=0;it<60000&&score>1e-8;it++){
  const i=idx(k),a=idx(n),b=idx(n)
  if(cols[i][a]===cols[i][b])continue
  swap(i,a,b)
  const next=cost()
  if(next<=score)score=next
  else swap(i,a,b)
 }
 check(Number.isFinite(score),g.code+': phương sai bằng 0, hãy đổi seed hoặc mục tiêu.')
 const items=cols.map((_,i)=>({code:g.code+(i+1),mean:totals[i]/n,sd:Math.sqrt(ss[i]/(n-1)),citc:corr(i),deletedMean:(total-totals[i])/n,deletedVariance:rest(i)/(n-1),deletedAlpha:alpha(k-1,trace-ss[i],rest(i))}))
 return {cols,stats:{code:g.code,alpha:alpha(k,trace,v),min:Math.min(...items.map(x=>x.citc)),mean:total/n/k,items}}
}
export function simulate(s:Spec){
 validate(s)
 let seed=s.seed>>>0
 const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
 const cols=Object.values(s.quotas).map(counts=>{
  const a=counts.flatMap((x,j)=>Array(x).fill(j+1) as number[])
  for(let i=a.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}
  return a
 })
 const stats=s.groups.map(g=>{ // Integer Likert responses have a discrete set of feasible correlations.
 // Restart with fresh margins when one permutation search stalls.
 const error=(r:ReturnType<typeof fit>)=>Math.max(Math.abs(r.stats.alpha-g.alpha),Math.abs(r.stats.min-g.min))
 let result=fit(g,s.n,s.scale,random)
 for(let attempt=1;attempt<8 && error(result)>=0.0005;attempt++){
   const candidate=fit(g,s.n,s.scale,random)
   if(error(candidate)<error(result))result=candidate
 }
 cols.push(...result.cols);return result.stats})
 return {spec:s,stats,headers:[...Object.keys(s.quotas),...stats.flatMap(g=>g.items.map(x=>x.code))],rows:Array.from({length:s.n},(_,i)=>cols.map(c=>c[i]))}
}
export type Result=ReturnType<typeof simulate>
export function exportData(r:Result){return ['SOURCE,'+r.headers.join(','),...r.rows.map(row=>'SYNTHETIC,'+row.join(','))].join('\r\n')}
