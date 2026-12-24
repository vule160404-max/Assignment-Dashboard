import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sourceOverlap} from '../../src/lib/dispatchRoom/sourceOverlap';
const passage='Using people, time, money and information to reach a goal.';
const scan=(body:string,source=passage)=>sourceOverlap([{id:'t1',title:'Management',content:body}],[{name:'Lesson',textContent:'Header\n'+source}]);
test('finds long borrowed phrases, gives the original snippet and location without rewriting',()=>{
 const r=scan('Management means using people, time, money, and information to reach a goal.');assert.equal(r.length,1);assert.equal(r[0].autoFixable,false);assert.equal(r[0].sectionId,'t1');assert.match(r[0].detail,/Lesson.*2/);assert.match(r[0].matchSnippet!,/money, and information/);
});
test('does not merge evidence across lines, table cells or paragraphs',()=>{
 for(const sep of ['\n',' | ','\n\n']){const cut=passage.replace('money and','money'+sep+'and');assert.deepEqual(scan(cut),[]);assert.deepEqual(scan(passage,cut),[])}
 assert.deepEqual(scan('Using people, time'),[]);assert.deepEqual(sourceOverlap([],[]),[]);
});
