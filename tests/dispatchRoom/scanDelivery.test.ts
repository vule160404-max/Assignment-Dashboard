import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DeliveryDeskCard } from '../../src/components/admin/dispatchRoom/DispatchMessageCards';
import { createMissionFromInput } from '../../src/lib/dispatchRoom/orchestrator';
import { sanitizeMissionForPersistence } from '../../src/lib/dispatchRoom/missionStore';
import { runWordFormatterWorker } from '../../src/lib/dispatchRoom/specialistWorkers';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';

function scan() {
  const m = createMissionFromInput({prompt:'humanize bài này'});
  m.status = 'completed';
  m.blackboard.integritySummary = {aiPercent: 0, plagiarismStatus:'not_measured', hixEligibleParagraphs:[], flaggedParagraphCount:0, summaryHeadline:'Local scan'};
  return m;
}
const render = (mission: ReturnType<typeof scan>) => renderToStaticMarkup(createElement(DeliveryDeskCard, {mission, onOpenDataLab() {}, onOpenAiWriter() {}}));
const attachment = {id:'a', name:'report.docx', mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document', textContent:'example '.repeat(2000)+'END', wordCount:2001};

test('scan can export a saved draft, never the command or a blank outline', () => {
  const m = scan();
  assert.doesNotMatch(render(m), /Xuất lại Word/);
  m.blackboard.writerSession = {outline:[{title:'Body',content:'Edited paragraph'}]} as NonNullable<typeof m.blackboard.writerSession>;
  assert.match(render(m), /Xuất lại Word/);
  m.blackboard.writerSession.outline[0].content = '  ';
  assert.doesNotMatch(render(m), /Xuất lại Word/);
});

test('restored scan exposes attachment truncation and requests original', () => {
  const m = scan();
  m.blackboard.uploadedFiles = [attachment];
  const restored = sanitizeMissionForPersistence(m);
  assert.equal(restored.blackboard.uploadedFiles[0].textContent.length, 12000);
  assert.match(render(restored), /đính kèm lại/i);
});

test('format must not substitute a persisted preview for original DOCX', async () => {
  const m = createMissionFromInput({prompt:'Format Word', uploadedFiles:[attachment]});
  m.workOrder.playbookId = 'express_format';
  const {workOrder,blackboard} = sanitizeMissionForPersistence(m);
  const api = {formatPlainTextToDocx:async()=>{throw Error('printed preview')}} as unknown as DispatchApi;
  await assert.rejects(runWordFormatterWorker(workOrder,blackboard,api), /đính kèm lại/i);
});

test('explicit preservation keeps reference text and footer intact in the DOCX package', async () => {
  const {default: JSZip} = await import('jszip');
  const {formatWordDocument} = await import('../../src/lib/wordFormatter/wordFormatterEngine');
  const {createDefaultFormatterConfig} = await import('../../src/lib/wordFormatter/typesAndPresets');
  const source = await formatWordDocument('Introduction\n\nBody paragraph.\n\nReferences\n\nAuthor, H. (1999). Work. Publisher.', {...createDefaultFormatterConfig('apa7'),layoutOnlyMode:true,includeToc:false});
  const archive = await JSZip.loadAsync(await source.docxFile.arrayBuffer());
  const footer = 'word/footer1.xml';
  const xml = await archive.file(footer)!.async('text');
  archive.file(footer, xml.replace('<w:p>', '<w:p><w:r><w:t>Department</w:t></w:r>'));
  const rawBase64 = await archive.generateAsync({type:'base64'});
  const m = createMissionFromInput({prompt:'Format Word. Giữ nguyên toàn bộ nội dung, trích dẫn và tài liệu tham khảo.',uploadedFiles:[{...attachment,rawBase64}]});
  assert.equal(m.workOrder.playbookId,'express_format');
  const api = {formatRawDocx:async (file, config) => {
    const result = await formatWordDocument(new File([Uint8Array.from(Buffer.from(file.base64,'base64'))],file.name),config);
    const zip = await JSZip.loadAsync(await result.docxFile.arrayBuffer(),{checkCRC32:true});
    const texts = async (z: typeof zip) => (await z.file('word/document.xml')!.async('text')).match(/<w:t(?: [^>]*)?>[^<]+/g)?.map(t=>t.split('>').pop());
    assert.deepEqual(await texts(zip),await texts(archive));
    assert.equal(await zip.file(footer)!.async('text'),await archive.file(footer)!.async('text'));
    return {fileName:file.name,mimeType:attachment.mimeType,dataUrl:'',sizeBytes:result.docxFile.size,auditNotes:[]};
  }} satisfies Partial<DispatchApi>;
  await runWordFormatterWorker(m.workOrder,m.blackboard,api as unknown as DispatchApi);
});
