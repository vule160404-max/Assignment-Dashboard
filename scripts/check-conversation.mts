import {empty} from '../server/assistant.js';
import {telegramLife} from '../server/lifeAnswer.js';
async function check(){
 const db=empty();
 for(const [i,text] of ['Anh có 30 phút, đi đường mất 25 phút. Còn dư mấy phút? Chỉ trả lời bằng số.', 'Nếu đường tắc thêm 8 phút thì anh trễ mấy phút? Chỉ trả lời bằng số.'].entries()){
 const answer=await telegramLife(db,{text},i+1);
 const ok=(i===0?/\b5\b/:/\b3\b/).test(answer)&&db.chat?.turns.length===i+1;
 console.log('Conversation check',i+1,ok?'PASS':'FAIL');
 if(!ok)throw Error('Conversation smoke check failed');
 }
}
if(process.env.VERCEL_ENV==='production'&&process.env.VERCEL_GIT_COMMIT_MESSAGE?.startsWith('Enable personal Telegram conversation v1'))await check();
