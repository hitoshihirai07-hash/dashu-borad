import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {onRequest} from '../functions/api/notion/backlog.js';

const secret='secret-token-value';
const gasUrl='https://script.google.com/macros/s/test/exec';
const origin='https://example.test';
function authorized(body={action:'goalRead'},extraHeaders={}){
 const token='v2.'+'A'.repeat(43);
 const key='__toki_session_v2__:'+createHash('sha256').update(token).digest('hex');
 const headers={Cookie:'toki_owner_session='+token,Origin:origin,'Content-Type':'application/json',...extraHeaders};
 return {request:new Request(origin+'/api/notion/backlog',{method:body===null?'GET':'POST',headers,...(body===null?{}:{body:JSON.stringify(body)})}),env:{SHEETS_BACKLOG_URL:gasUrl,SHEETS_BACKLOG_SECRET:secret,OWNER_EMAIL:'owner@example.com',LOGIN_PASSWORD:'unused',DB:{prepare(){return {bind(value){assert.equal(value,key);return {first:async()=>({payload:JSON.stringify({email:'owner@example.com',expires:Date.now()+60000})})};}};}}}};
}
const rejected=error=>Response.json({ok:false,error});
const samples=[
 ['GAS_AUTH',()=>rejected('認証に失敗しました。')],
 ['GAS_ACTION',()=>rejected('未対応の操作です。')],
 ['GAS_HANDLER',()=>rejected('handleGoals_ is not defined')],
 ['GAS_SPREADSHEET',()=>rejected("Cannot read properties of null (reading 'getSheetByName')")],
 ['GAS_SHEET',()=>rejected('対象シートを確認してください。')],
 ['GAS_HEADER',()=>rejected('Goal・目標管理のA1〜G1を確認してください。')],
 ['GAS_PERMISSION',()=>rejected('Permission denied: '+secret)],
 ['GAS_LOCK',()=>rejected('Lock timeout')],
 ['GAS_STALE',()=>rejected('対象行を再取得してください。')],
 ['GAS_ROW',()=>rejected('プロジェクトID・名称が不正または重複しています。')],
 ['GAS_REJECTED',()=>rejected('Unexpected '+gasUrl+' '+secret)],
 ['GAS_HTTP',()=>new Response(secret,{status:403})],
 ['GAS_NON_JSON',()=>new Response('<html>'+secret+'</html>')],
 ['GAS_RESPONSE',()=>Response.json(null)],
 ['GAS_RESPONSE',()=>Response.json({ok:true,version:'v',rows:[{id:1}]})],
 ['GAS_NETWORK',()=>{throw Error(gasUrl+' '+secret);}],
 ['GAS_NETWORK',()=>({ok:true,text:async()=>{throw Error(secret);}})]
];
for(const [code,reply] of samples){
 test('goal errors: '+code,async t=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
  globalThis.fetch=async()=>reply();
  const res=await onRequest(authorized());const data=await res.json();
  assert.equal(res.status,502);assert.equal(data.code,code);assert.equal(data.stage,'goalRead');
  assert.ok(data.error.includes('目標取得 ['+code+']'));
  assert.ok(!JSON.stringify(data).includes(secret));assert.ok(!JSON.stringify(data).includes(gasUrl));
 });
}
test('goal write identifies phase and warns about possible partial write',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
 globalThis.fetch=async()=>rejected('シートが変更されました。再取得してください。');
 const res=await onRequest(authorized({action:'goalSync',version:'v',changes:[{id:'001',name:'A',row:0,goal:'A',done:''}]}));
 const data=await res.json();assert.equal(data.code,'GAS_STALE');assert.equal(data.stage,'goalSync');assert.match(data.error,/目標書き込み.*一部反映/);
});
test('goal success preserves contract and rejects cross-origin or unauthenticated requests',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});let calls=0;
 const row={id:'001',name:'A',goal:'目標',done:'',status:'確定',row:2,invalid:false};
 globalThis.fetch=async(url,options)=>{calls++;assert.equal(url,gasUrl);assert.equal(JSON.parse(options.body).secret,secret);return Response.json({ok:true,version:'v',rows:[{...row,secret}],secret});};
 assert.equal((await onRequest(authorized({action:'goalRead'},{Origin:'https://other.test'}))).status,403);
 assert.equal((await onRequest(authorized({action:'goalRead'},{Cookie:''}))).status,401);
 assert.equal(calls,0);
 const data=await (await onRequest(authorized())).json();assert.deepEqual(data,{version:'v',rows:[row]});assert.equal(calls,1);
});
test('existing backlog GET and promote POST still use original response contract',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
 globalThis.fetch=async(url,options)=>{
  if(options.method==='GET'){assert.equal(new URL(url).searchParams.get('secret'),secret);return Response.json({ok:true,items:[{id:'task-1',title:'候補',status:'対応可能'}]});}
  assert.deepEqual(JSON.parse(options.body),{secret,action:'promote',id:'task-1',day:'2026-12-12',status:'進行中'});return Response.json({ok:true,id:'task-1',status:'進行中',due:'2026-12-12'});
 };
 const read=await (await onRequest(authorized(null))).json();assert.equal(read.items[0].title,'候補');
 const write=await (await onRequest(authorized({id:'task-1',day:'2026-12-12'}))).json();assert.deepEqual(write,{ok:true,id:'task-1',status:'進行中',due:'2026-12-12'});
});
