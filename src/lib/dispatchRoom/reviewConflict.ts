// Conservative check for an explicit classification denied by the reviewer.
// Leave the finding open. This is not proof that the classification is correct.
export function reviewConflict(problem:string, quote:string, paragraph:string):boolean {
  const normalize=(s:string)=>s.toLowerCase().replace(/[‐‑–]/gu,'-').replace(/\s+/gu,' ').trim();
  const q=normalize(quote);
  if (!q || !normalize(paragraph).includes(q) || /\?|\b(?:not|never|may|might|if|could|whether)\b/u.test(q)) return false;
  const denial=normalize(problem).match(/\b(?:case|evidence) (?:shows|indicates) ([a-z-]+ decision[- ]making)\b[^.!?]{0,250}\b(?:answer|response) does not (?:explicitly )?state this judg(?:e)?ment[.!]?$/u);
  const assertion=q.match(/^(?:this|the) ([a-z-]+ decision[- ]making) (?:approach|process|style|pattern)\b/u);
  return !!denial && !!assertion && denial[1].replaceAll('-',' ')===assertion[1].replaceAll('-',' ');
}
