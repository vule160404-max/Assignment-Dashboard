import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {buildAndReadDocx} from './realDocx';
import {createMissionFromInput} from '../../src/lib/dispatchRoom/orchestrator';
import {buildDeterministicBlueprint} from '../../src/lib/dispatchRoom/cognitiveDispatcher';
import {createSessionFromWorkOrder} from '../../src/lib/dispatchRoom/specialistWorkers';
test('Word renders simple math with real subscripts while preserving prices and unsupported input',async()=>{
 const prompt='Calculate the power of a classroom circuit. Answer in English.';
 const blueprint=buildDeterministicBlueprint({prompt,uploadedFiles:[]});
 const {workOrder,blackboard}=createMissionFromInput({prompt,blueprint});
 const session=createSessionFromWorkOrder(workOrder,blackboard);
 session.outline=[{...session.outline[0],title:'Answer',content:String.raw`Power $ P_1 = V \times I_{total} = 72 $ W. Costs $10 and $20. Keep $ \frac{1}{2} $ unchanged.`}];
 const file=await buildAndReadDocx(session);
 const zip=await JSZip.loadAsync(Buffer.from(file.dataUrl.split(',')[1],'base64'));
 const xml=await zip.file('word/document.xml')!.async('text');
 const text=xml.replace(/<[^>]*>/g,'').replace(/\s+/g,' ');
 assert.equal(xml.match(/<w:vertAlign w:val="subscript"\/>/g)?.length,2);
 assert.ok(text.includes('×'));assert.ok(!text.includes('\\times'));
 assert.ok(text.includes('$10 and $20'));assert.ok(text.includes('\\frac{1}{2}'));
});

test('preserve currency arithmetic beside an inline formula in Word',async()=>{
 const prompt='Calculate the margin.';
 const blueprint=buildDeterministicBlueprint({prompt,uploadedFiles:[]});
 const {workOrder,blackboard}=createMissionFromInput({prompt,blueprint});
 const session=createSessionFromWorkOrder(workOrder,blackboard);
 const prices='Cost ($48) would result in a $48 + $9.60 = $57.60. Total $20 = $10 + $10.';
 session.outline=[{...session.outline[0],title:'Answer',content:prices+' Cost $60. Formula $P_1 = 60$.'}];
 const file=await buildAndReadDocx(session);
 const zip=await JSZip.loadAsync(Buffer.from(file.dataUrl.split(',')[1],'base64'));
 const xml=await zip.file('word/document.xml')!.async('text');
 const text=Array.from(xml.matchAll(/<w:t\b[^>]*>(.*?)<\/w:t>/gs),m=>m[1]).join('');
 assert.ok(text.includes(prices+' Cost $60. Formula P1 = 60.'),text);
 assert.match(xml,/w:vertAlign w:val="subscript"/);
});
