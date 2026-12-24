import {test} from 'node:test';
import assert from 'node:assert/strict';
import { reviewConflict } from '../../src/lib/dispatchRoom/reviewConflict';
test('flag a denial of an explicit judgement in the quoted sentence for human review',()=>{
 const p='The case shows nonrational decision-making through repeated issues, but the answer does not explicitly state this judgment.';
 const q='This nonrational decision-making approach leads to delays.';
 assert.equal(reviewConflict(p,q,q),true);
 for(const text of ['It is not a nonrational decision-making approach.', 'Could this be nonrational decision-making?', 'This rational decision-making approach is effective.'])assert.equal(reviewConflict(p,text,text),false);
 assert.equal(reviewConflict(p,q,'A revised paragraph.'),false);
 assert.equal(reviewConflict('No evidence supports higher effectiveness.',q,q),false);
});
