import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {parseSlackTask,addSlackTask} from '../src/slack-tasks.js';
import {WORKSPACE_KEY,dailyPlanner,workspaceChange,workspaceDelete,workspaceValidate} from '../src/workspace-model.js';
import {collectCloudData} from '../src/cloud-schema.js';
import {createCloudSync} from '../src/cloud-sync.js';
import {onRequest as command} from '../functions/api/slack/command.js';
import {onRequest as state} from '../functions/api/state.js';

const now=new Date('2026-12-31T15:05Z'),day='2027-01-01';
const origin='https://app.example.test',owner='owner@example.test',token='v2.'+'A'.repeat(43);
const session='__toki_session_v2__:'+createHash('sha256').update(token).digest('hex');
function fixture(){
  const data=new Map();
  const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const payload=collectCloudData(storage);
  const row={revision:1,payload:JSON.stringify(payload),updated_at:now.toISOString()};
  let reads=0,writes=0;
  const db={prepare:sql=>({bind:(...args)=>({
    async first(){
      assert.match(sql,/^SELECT/);
      if(args[0]===session)return {payload:JSON.stringify({email:owner,expires:Date.now()+60000})};
      assert.equal(args[0],owner);
      reads++;
      return {...row};
    },
    async run(){
      assert.match(sql,/^UPDATE app_state SET revision=revision\+1,payload=\?,updated_at=\? WHERE owner=\? AND revision=\?$/);
      const [packed,stamp,who,revision]=args;
      assert.equal(who,owner);
      if(revision!==row.revision)return {meta:{changes:0}};
      Object.assign(row,{payload:packed,updated_at:stamp,revision:revision+1});
      writes++;
      return {meta:{changes:1}};
    }
  })})};
  const env={DB:db,OWNER_EMAIL:owner,LOGIN_PASSWORD:'fixture',SLACK_TEAM_ID:'T1',SLACK_USER_ID:'U1',SLACK_SIGNING_SECRET:'testing'};
  const invoke=async(text,extra={},suffix='')=>{
    const raw=new URLSearchParams({command:'/toki',team_id:'T1',user_id:'U1',trigger_id:'123',text,...extra}).toString();
    const stamp=String(Math.floor(Date.now()/1000));
    const signature=createHmac('sha256',env.SLACK_SIGNING_SECRET).update('v0:'+stamp+':'+raw).digest('hex');
    const request=new Request(origin+'/api/slack/command',{method:'POST',body:raw+suffix,headers:{
      'Content-Type':'application/x-www-form-urlencoded','X-Slack-Request-Timestamp':stamp,'X-Slack-Signature':'v0='+signature}});
    return command({request,env});
  };
  const fetcher=async(path,opts={})=>state({env,request:new Request(origin+path,{...opts,headers:{...opts.headers,Origin:origin,Cookie:'toki_owner_session='+token}})});
  const client=()=>createCloudSync({storage,loc:{protocol:'https:'},fetcher});
  const add=(input,requestId)=>addSlackTask({db,owner,input,requestId,now});
  const workspace=()=>workspaceValidate(JSON.parse(JSON.parse(row.payload).sections[WORKSPACE_KEY]));
  const local=()=>workspaceValidate(JSON.parse(collectCloudData(storage).sections[WORKSPACE_KEY]));
  return {row,add,invoke,workspace,client,local,storage,fetcher,payload,counts:()=>[reads,writes]};
}

test('Slack quick entry accepts Japanese dates, times, project names and estimates without lowercasing names',()=>{
  assert.deepEqual(parseSlackTask('明日 ９：０５ Player Lens ３０分 #野球',day),{
    title:'Player Lens',due:'2027-01-02',startTime:'09:05',estimateMinutes:30,project:'野球',assignee:'self',status:'todo',priority:'normal'});
  assert.equal(parseSlackTask('明日の準備',day).due,day);
  assert.equal(parseSlackTask('明日 15分 記事を書く',day).estimateMinutes,15);
  assert.equal(parseSlackTask('資料を読む 未定',day).due,'');
  assert.equal(parseSlackTask('確認 2028-02-29 1時間',day).estimateMinutes,60);
  for(const input of ['','明日 30分','確認 2027-02-29','確認 24:00','未定 9:00 確認','確認 0分','確認 1441分',
    '確認 今日 明日','確認 #A #B','確認 10分 20分','確認\n2件目','X'.repeat(161)])assert.throws(()=>parseSlackTask(input,day));
});
test('only signed, explicit additions from the configured owner create tasks, with private replies',async()=>{
  const f=fixture();
  for(const res of [await f.invoke('追加 下書き',{user_id:'U2'}),await f.invoke('追加 下書き',{team_id:'T2'}),await f.invoke('追加 下書き',{},'&text=other')])
    assert.equal(res.status,403);
  for(const input of ['追加','追加 0分','追加 今日 明日 確認'])assert.match((await (await f.invoke(input)).json()).text,/使い方/);
  assert.deepEqual(f.counts(),[0,0]);
  const res=await (await f.invoke('追加 Draft ABC 明日 20分')).json();
  assert.equal(res.response_type,'ephemeral');
  assert.match(res.text,/追加しました.*Draft ABC/s);
  const next=await (await f.invoke('明日')).json();
  assert.match(next.text,/Draft ABC 20分/);
  assert.doesNotMatch(JSON.stringify(res),/trigger_id|testing|owner@example/);
  assert.equal(f.counts()[1],1);
  assert.match((await (await f.invoke('追加 Draft ABC 明日 20分')).json()).text,/処理済み/);
  assert.equal(f.counts()[1],1);
});
test('JST default, concurrent inserts and retries preserve other sections and deleted tasks',async()=>{
  const f=fixture();
  const replies=await Promise.all([f.add('記事','a'),f.add('準備','b')]);
  assert.ok(replies.every(s=>s.includes('追加しました')));
  const ws=f.workspace();
  assert.deepEqual(ws.tasks.map(t=>t.title).sort(),['準備','記事'].sort());
  assert.ok(ws.tasks.every(t=>t.due===day));
  const cloud=JSON.parse(f.row.payload);
  for(const [key,value] of Object.entries(f.payload.sections))if(key!==WORKSPACE_KEY)assert.equal(cloud.sections[key],value);
  cloud.sections[WORKSPACE_KEY]=JSON.stringify(workspaceDelete(ws,'tasks',ws.tasks.find(t=>t.title==='記事').id));
  f.row.payload=JSON.stringify(cloud);
  assert.match(await f.add('記事','a'),/処理済み/);
  assert.equal(f.workspace().tasks.length,1);
});
test('manual refresh receives only missing Slack tasks, preserving pending device edits and preventing duplicates',async()=>{
  const f=fixture(),client=f.client();
  await client.init();
  await f.add('1件目 9:00 20分','a');
  const reopened=f.client();
  await reopened.act('retry');
  assert.equal(reopened.status(),'ready');
  assert.equal(f.local().tasks.length,1);
  const planner=dailyPlanner(f.local(),day);
  assert.equal(planner.lanes.self[0].time,'09:00');
  assert.equal(planner.lanes.self[0].estimateMinutes,20);
  const edited=workspaceChange(f.local(),'tasks',{title:'端末で変更'},f.local().tasks[0].id);
  reopened.setItem(WORKSPACE_KEY,JSON.stringify(edited));
  assert.match(reopened.panel(),/接続・更新を確認/);
  await f.add('2件目','b');
  await f.add('3件目','c');
  await reopened.act('retry');
  await reopened.act('retry');
  assert.equal(reopened.status(),'dirty');
  assert.equal(f.workspace().tasks[0].title,'1件目');
  assert.deepEqual(f.local().tasks.map(t=>t.title),['端末で変更','2件目','3件目']);
  await reopened.act('send');
  assert.equal(reopened.status(),'ready');
  assert.deepEqual(f.local(),f.workspace());
  assert.equal(JSON.parse(f.row.payload).slackAppends,undefined);
});
test('a send racing a Slack addition merges without automatic resubmission, and other writers still cause conflicts',async()=>{
  const f=fixture(),client=f.client();
  await client.init();
  const local=workspaceChange(f.local(),'tasks',{title:'手元',priority:'normal',status:'todo'},'',()=> 'local');
  client.setItem(WORKSPACE_KEY,JSON.stringify(local));
  await f.add('Slack側','a');
  await client.act('send');
  assert.equal(client.status(),'dirty');
  assert.deepEqual(f.local().tasks.map(t=>t.title),['手元','Slack側']);
  assert.equal(f.workspace().tasks.length,1);
  f.row.revision++;
  await f.add('別の更新後','b');
  await client.act('retry');
  assert.equal(client.status(),'conflict');
  assert.deepEqual(f.local().tasks.map(t=>t.title),['手元','Slack側']);
});
test('clients cannot forge an append-only revision range and capacity errors leave the original intact',async()=>{
  const f=fixture();
  f.payload.slackAppends={revision:2,count:2};
  const response=await f.fetcher('/api/state',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({baseRevision:1,payload:f.payload})});
  assert.equal(response.status,200);
  assert.equal(JSON.parse(f.row.payload).slackAppends,undefined);
  f.row.payload=JSON.stringify({...f.payload,padding:'a'.repeat(1800000)});
  assert.match(await f.add('記事','a'),/容量/);
  assert.equal(f.row.revision,2);
});
test('two simultaneous deliveries of one Slack trigger create just one task',async()=>{
  const f=fixture();
  const replies=await Promise.all([f.add('案件','same'),f.add('案件','same')]);
  assert.equal(replies.filter(s=>s.includes('追加しました')).length,1);
  assert.equal(replies.filter(s=>s.includes('処理済み')).length,1);
  assert.equal(f.workspace().tasks.length,1);
  assert.equal(f.row.revision,2);
});

test('an already open, clean device can receive the next task via the existing update action',async()=>{
  const f=fixture(),client=f.client();
  await client.init();
  await f.add('資料の確認 今日 30分','fresh');
  await client.act('retry');
  assert.equal(client.status(),'ready');
  assert.deepEqual(f.local(),f.workspace());
  assert.equal(f.counts()[1],1);
});
