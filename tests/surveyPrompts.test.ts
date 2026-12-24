import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPrompt} from '../src/lib/surveyPrompts';
test('usable without project details',()=>{
 const text=buildPrompt();
 assert.equal(text,buildPrompt('  '));
 for(const s of ['MÔ PHỎNG','không thể khôi phục','N hợp lệ','Doi_chieu','Tu_dien','Du_lieu_mo_phong.xlsx','seed']) assert.ok(text.includes(s),s);
 assert.doesNotMatch(text,/LotusFresh|Ken Logistics/i);
});
test('one optional project instruction',()=>{
 assert.equal(buildPrompt('  abc\nxyz  '),buildPrompt()+'\n\nYêu cầu riêng của đề tài\nabc\nxyz');
});
