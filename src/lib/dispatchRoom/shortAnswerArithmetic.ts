// A bounded numeric grammar, deliberately without eval, variables or function calls.
export function numericExpression(source: string): number {
 if(source.length>240 || !/^[\d\s.eE+*/^()-]+$/.test(source))throw Error('Unsupported arithmetic');
 const tokens=source.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[+*/^()-]/g)??[];let i=0;
 if(tokens.join('')!==source.replace(/\s/g,''))throw Error('Unexpected symbol');
 function finite(n:number){if(!Number.isFinite(n))throw Error('Nonfinite intermediate result');return n;}
 function atom():number {const t=tokens[i++];if(t==='('){const n=sum();if(tokens[i++]!==')')throw Error('Parentheses');return n;}if(!t||!/^\d|^\.\d/.test(t))throw Error('Number');return finite(Number(t));}
 function power():number {const n=atom();return tokens[i]==='^'?(i++,finite(n**unary())):n;}
 function unary():number {if(tokens[i]==='-'){i++;return -unary();}if(tokens[i]==='+'){i++;return unary();}return power();}
 function product():number {let n=unary();while(tokens[i]==='*'||tokens[i]==='/'){const op=tokens[i++],r=unary();n=finite(op==='*'?n*r:n/r);}return n;}
 function sum():number {let n=product();while(tokens[i]==='+'||tokens[i]==='-'){const op=tokens[i++],r=product();n=finite(op==='+'?n+r:n-r);}return n;}
 const n=sum();if(i!==tokens.length||!Number.isFinite(n))throw Error('Invalid result');return n;
}
export function validCalculations(rows: unknown, required: boolean): boolean {
 if(!Array.isArray(rows)||rows.length>32||(required&&!rows.length))return false;
 try{return rows.every(row=>typeof row?.expression==='string'&&typeof row.value==='number'&&Number.isFinite(row.value)&&Math.abs(numericExpression(row.expression)-row.value)<=1e-8*Math.max(1,Math.abs(row.value)));}catch{return false;}
}
// Check explicit numerical equalities even when a separate calculation list is valid.
export function conflictingEquations(text:string):string[] {
 const normalized=text.replace(/×/g,'*').replace(/÷/g,'/').replace(/−/g,'-');
 const conflicts:string[]=[];
 for(const match of normalized.matchAll(/(?:^|[\s:=])([+\-\d.(][\d.() +*/^\-]{1,239})=\s*([-+]?\d+(?:\.\d+)?)(?![\d%,a-zA-Z]|\.\d|\s*[+*/^\-])/g)){
  const expr=match[1].trim();if(!/[+*/^-]/.test(expr))continue;
  try{
   const actual=numericExpression(expr),value=Number(match[2]);
   const precision=match[2].split('.')[1]?.length??0;
   if(Math.abs(actual-value)>(precision?0.5*10**-precision:0)+1e-9)conflicts.push(`${expr} = ${match[2]} conflicts with ${actual}`);
  }catch{ /* Non-numeric notation is left to the full audit. */ }
 }
 return conflicts;
}
