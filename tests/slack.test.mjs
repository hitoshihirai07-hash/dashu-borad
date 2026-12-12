import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,createHash} from 'node:crypto';
import {KEY,fresh,revise} from '../src/model.js';
import {WORKSPACE_KEY,workspaceFresh,workspaceChange} from '../src/workspace-model.js';
import {slackDailyText,SLACK_TEXT_LIMIT} from '../src/slack-report.js';
import {slackQuery,slackClock} from '../src/slack-queries.js';
import {openSlackReport} from '../src/slack-ui.js';
import {onRequest as report} from '../functions/api/slack/report.js';
import {onRequest as command} from '../functions/api/slack/command.js';

const day='2026-12-12',now=new Date('2026-12-12T01:00:00Z');
const origin='https://example.test',url=origin+'/api/slack/report';
const token='v2.'+'A'.repeat(43);
const sessionKey='__toki_session_v2__:'+createHash('sha256').update(token).digest('hex');
const cookie='toki_owner_session='+token;
function fixture(){
  let ws=workspaceFresh(),seq=0;
  const add=(type,data)=>{ws=workspaceChange(ws,type,data,'',()=>String(++seq));};
  const task=(title,extra={})=>add('tasks',{title,project:'記事',status:'todo',priority:'normal',due:day,...extra});
  task('公開済み',{status:'done',estimateMinutes:30,detail:'非公開の詳細'});
  task('下書き',{status:'doing',estimateMinutes:60});
  task('原稿チェック',{aiState:'review',assignee:'ai'});
  task('翌日の候補',{due:'2026-12-13'});
  task('延滞',{due:'2026-12-11'});
  task('待機',{status:'waiting'});
  add('projects',{title:'記事',goal:'毎週公開'});
  add('events',{title:'休憩',date:day,time:'10:10',endTime:'10:30',note:'個人の予定メモ'});
  const r=revise(null,{date:day,taskId:'2',project:'記事',field:'その他',minutes:25,activity:'原稿',note:'内緒のメモ',deleted:false});
  const records=[r,{...r,id:'deleted',deleted:true},{...r,id:'old',date:'2026-12-11',minutes:5}];
  const owner='owner@example.test',queries=[];
  const sections={[WORKSPACE_KEY]:JSON.stringify(ws),[KEY]:JSON.stringify({...fresh(),records})};
  const DB={prepare:sql=>({bind:key=>({async first(){
    assert.match(sql,/^SELECT/);
    queries.push(key);
    if(key===sessionKey)return {payload:JSON.stringify({email:owner,expires:Date.now()+60000})};
    if(key===owner)return {payload:JSON.stringify({sections}),updated_at:now.toISOString()};
    return null;
  }})})};
  const env={DB,OWNER_EMAIL:owner,LOGIN_PASSWORD:'test',SLACK_TEAM_ID:'TTEST',SLACK_USER_ID:'UTEST',
    SLACK_SIGNING_SECRET:'fixture-signature',SLACK_WEBHOOK_URL:['https://hooks.slack.com','services','test','test','placeholder'].join('/'),SLACK_CHANNEL_NAME:'#テスト'};
  return {ws,records,env,queries};
}
const preview=env=>report({request:new Request(url,{headers:{cookie}}),env});
const post=(env,body,headers={})=>report({env,request:new Request(url,{method:'POST',headers:{cookie,Origin:origin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)})});
function signed(env,text,options={}){
  const raw=new URLSearchParams({team_id:'TTEST',user_id:'UTEST',command:'/toki',text,...options.form}).toString();
  const stamp=String(Math.floor(Date.now()/1000)+(options.offset||0));
  const hash=createHmac('sha256',env.SLACK_SIGNING_SECRET).update('v0:'+stamp+':'+raw).digest('hex');
  return new Request(origin+'/api/slack/command',{method:'POST',body:raw+(options.suffix||''),headers:{
    'Content-Type':'application/x-www-form-urlencoded; charset=utf-8','X-Slack-Request-Timestamp':stamp,'X-Slack-Signature':'v0='+hash}});
}

test('daily preview defaults to totals and only adds requested names and comments',()=>{
  const {ws,records}=fixture();
  const summary=slackDailyText(ws,records,day);
  assert.match(summary,/作業実績 25分.*見積もり 1時間30分/);
  assert.match(summary,/完了 1 \/ 3件（33%）/);
  assert.match(summary,/確認待ち 1件/);
  assert.doesNotMatch(summary,/記事|公開済み|翌日の候補|内緒|待機/);
  const full=slackDailyText(ws,records,day,{details:true,comment:'よい一日'});
  assert.match(full,/公開済み.*記事　25分.*翌日の候補.*よい一日/s);
  assert.doesNotMatch(full,/内緒|非公開|個人の予定メモ/);
  assert.ok(full.length<SLACK_TEXT_LIMIT);
});
test('outgoing webhook requires the owner session, same origin, JSON and current destination confirmation',async t=>{
  const {env}=fixture();
  const mock=t.mock.method(globalThis,'fetch',async()=>new Response('ok'));
  assert.equal((await report({env,request:new Request(url)})).status,401);
  const config=await (await preview(env)).json();
  assert.equal(config.channel,'#テスト');
  assert.doesNotMatch(JSON.stringify(config),/placeholder|hooks.slack/);
  const body={day,text:'ときの記録｜日報 '+day+'\nテスト',destination:config.destination,confirmed:true};
  assert.equal((await post(env,body,{cookie:''})).status,401);
  assert.equal((await post(env,body,{Origin:'https://elsewhere.test'})).status,403);
  assert.equal((await post(env,body,{'Content-Type':'text/plain'})).status,415);
  assert.equal((await post(env,{...body,confirmed:false})).status,400);
  assert.equal((await post(env,{...body,text:body.text+'a'.repeat(3000)})).status,400);
  assert.equal((await post({...env,SLACK_CHANNEL_NAME:'#変更'},body)).status,409);
  assert.equal((await preview({...env,SLACK_WEBHOOK_URL:'https://example.test/'})).status,503);
  assert.equal(mock.mock.calls.length,0);
});
test('approved text is sent only to the fixed destination as plain text and provider errors stay private',async t=>{
  const {ws,records,env}=fixture();
  const {destination}=await (await preview(env)).json();
  const text=slackDailyText(ws,records,day,{comment:'<!channel> <@USER> & test'});
  const body={day,text,confirmed:true,destination,channel:'#other',url:'https://other.test'};
  const mock=t.mock.method(globalThis,'fetch',async(target,init)=>{
    assert.equal(target,env.SLACK_WEBHOOK_URL);
    assert.equal(init.redirect,'manual');
    const payload=JSON.parse(init.body);
    assert.equal(payload.blocks[0].text.type,'plain_text');
    assert.equal(payload.blocks[0].text.text,text);
    assert.equal(payload.channel,undefined);
    assert.doesNotMatch(payload.text,/<|>/);
    return new Response('ok');
  });
  assert.equal((await post(env,body)).status,200);
  assert.equal(mock.mock.calls.length,1);
  mock.mock.mockImplementation(async()=>new Response(env.SLACK_WEBHOOK_URL,{status:403}));
  const failure=await post(env,body);
  assert.equal(failure.status,502);
  assert.doesNotMatch(await failure.text(),/placeholder|hooks.slack/);
});
test('webhook redirects are rejected without forwarding the report or revealing the new URL',async t=>{
  const {env,ws,records}=fixture();
  const {destination}=await (await preview(env)).json();
  const body={day,text:slackDailyText(ws,records,day),confirmed:true,destination};
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.redirect('https://other.test/private',307));
  const res=await post(env,body);
  assert.equal(res.status,502);
  const {error}=await res.json();
  assert.match(error,/転送/);
  assert.doesNotMatch(error,/other.test|private|hooks.slack/);
  assert.equal(mock.mock.calls.length,1);
  assert.equal(mock.mock.calls[0].arguments[1].redirect,'manual');
});

test('forged, stale, wrong-user and wrong-workspace requests never touch D1',async()=>{
  const {env,queries}=fixture();
  for(const opts of [{suffix:'&text=x'},{offset:-310},{offset:310},{form:{user_id:'UOTHER'}},{form:{team_id:'TOTHER'}},{form:{command:'/other'}}]){
    assert.equal((await command({env,request:signed(env,'今日',opts)})).status,403);
  }
  assert.equal((await command({env:{...env,SLACK_USER_ID:''},request:signed(env,'今日')})).status,403);
  assert.deepEqual(queries,[]);
});
test('signed slash command reads the owner snapshot and responds privately with the sync time',async()=>{
  const {env,queries}=fixture();
  const res=await command({env,request:signed(env,'ＡＩ')});
  assert.equal(res.status,200);
  const reply=await res.json();
  assert.equal(reply.response_type,'ephemeral');
  assert.match(reply.text,/最終同期 2026-12-12 10:00.*確認待ち　原稿チェック/s);
  assert.deepEqual(queries,[env.OWNER_EMAIL]);
  assert.doesNotMatch(JSON.stringify(reply),/非公開|内緒|個人の予定メモ/);
});
test('read-only commands use Japanese dates, fixed events and the synced records',()=>{
  const {ws,records}=fixture();
  assert.equal(slackClock(new Date('2026-12-11T15:00Z')).day,day);
  for(const [key,pattern] of [['',/進行中タスク.*下書き.*終了予測 10:55/s],['残り',/残り作業 35分/],['予定',/10:10〜10:30 休憩/],
    ['今日',/下書き/],['明日',/翌日の候補/],['日報',/作業実績 25分/],['昨日',/作業実績 5分/],
    ['週間',/作業時間 30分/],['目標',/毎週公開/],['期限',/延滞/],['追加',/使い方/]]){
    assert.match(slackQuery(key,ws,records,now),pattern);
  }
});

function previewUI(){
  const form={elements:{details:{checked:false},comment:{value:''}},reset(){}};
  const nodes={'form':form,'pre':{},'[data-slack-channel]':{},'[role="status"]':{},'[type="submit"]':{},'[data-close]':{}};
  const dialog={querySelector:key=>nodes[key],showModal(){this.open=true;},close(){this.open=false;}};
  const {ws,records}=fixture();
  const args={day,workspace:ws,records,dialog,online:true,toast(){}};
  return {form,nodes,dialog,args};
}

test('opening and editing never post, and rapid submissions send one exact preview',async()=>{
  const {form,nodes,dialog,args}=previewUI(),calls=[];
  const fetcher=async(url,options)=>{
    calls.push({url,options});
    return Response.json(options.method==='POST'?{ok:true}:{channel:'#テスト',destination:'id'});
  };
  await openSlackReport({...args,fetcher});
  assert.equal(dialog.open,true);
  assert.match(nodes['[data-slack-channel]'].textContent,/#テスト/);
  assert.doesNotMatch(nodes.pre.textContent,/公開済み/);
  form.elements.details.checked=true;
  form.elements.comment.value='任意のコメント';
  form.oninput();
  assert.match(nodes.pre.textContent,/公開済み.*任意のコメント/s);
  assert.equal(calls.length,1);
  assert.equal(calls[0].options.body,undefined);
  const event={preventDefault(){}};
  await Promise.all([form.onsubmit(event),form.onsubmit(event)]);
  assert.equal(calls.length,2);
  assert.equal(calls[1].options.method,'POST');
  assert.equal(JSON.parse(calls[1].options.body).text,nodes.pre.textContent);
  assert.equal(dialog.open,false);
});

test('offline or unconfigured previews stay usable with sending disabled',async()=>{
  for(const online of [true,false]){
    const {form,nodes,args}=previewUI();
    let count=0;
    await openSlackReport({...args,online,fetcher:async()=>{count++;return Response.json({error:'未設定'},{status:503});}});
    assert.equal(nodes['[type="submit"]'].disabled,true);
    assert.match(nodes.pre.textContent,/日報/);
    await form.onsubmit({preventDefault(){}});
    assert.equal(count,online?1:0);
  }
});

test('Slack help works before first sync and empty or invalid snapshots give a private error',async()=>{
  const {env,queries}=fixture();
  const reply=async(text,settings)=>await (await command({env:settings,request:signed(env,text)})).json();
  assert.match((await reply('ヘルプ',env)).text,/\/toki 日報/);
  assert.deepEqual(queries,[]);
  for(const row of [null,{payload:'invalid'}]){
    const DB={prepare:()=>({bind:()=>({first:async()=>row})})};
    const result=await reply('日報',{...env,DB});
    assert.equal(result.response_type,'ephemeral');
    assert.match(result.text,/同期データ/);
    assert.doesNotMatch(result.text,/invalid|公開済み/);
  }
});
