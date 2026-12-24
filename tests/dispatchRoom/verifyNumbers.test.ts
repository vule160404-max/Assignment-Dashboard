import test from 'node:test';import assert from 'node:assert/strict';
import {verifyNumbers} from '../../src/lib/dispatchRoom/verifyNumbers';
test('discounted net flows at a constant rate including time zero',()=>{
 assert.equal(verifyNumbers('npv',[-1000,550,605],.1)?.value,0);
 assert.equal(verifyNumbers('npv',[-400,330,242],.1)?.value,100);
 assert.equal(verifyNumbers('npv',[-30,10,15],0)?.value,-5);
 assert.equal(verifyNumbers('npv',[10,20],-1),null);
});
test('rolling forecast cannot see target and zero excludes MAPE',()=>{
 assert.deepEqual(verifyNumbers('naive',[8,10,0,6],2),{predictions:[10,0],errors:[-10,6],value:8,mape:null});
 assert.deepEqual(verifyNumbers('naive',[3,4,8],1),{predictions:[3,4],errors:[1,4],value:2.5,mape:37.5});
 for(const start of [0,2,1.5])assert.equal(verifyNumbers('naive',[5,2],start),null);
 assert.equal(verifyNumbers('naive',[5,NaN],1),null);
});
import {checkedFacts} from '../../src/lib/dispatchRoom/verifyNumbers';
test('give the writer each period with its own operands',()=>{
 assert.match(checkedFacts('AM_CALC {"mode":"naive","values":[8,10,0,6],"parameter":2}','naive'),/period 3: actual 0 - forecast 10 = -10.*period 4: actual 6 - forecast 0 = 6/s);
 assert.match(checkedFacts('AM_CALC {"mode":"npv","values":[-1000,550,605],"parameter":0.1}','npv'),/605 \/ \(1 \+ 0.1\)\^2 = 500/);
});
