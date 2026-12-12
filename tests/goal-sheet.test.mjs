import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {planGoals,registerGoalProjects} from '../src/goal-sheet.js';
import {workspaceFresh,workspaceChange,workspaceValidate,buildWorkspaceRequest,buildJarvisPrompt} from '../src/workspace-model.js';
import {onRequest} from '../functions/api/notion/backlog.js';

const state=workspaceChange(workspaceFresh(),'projects',{title:'A',goal:'初期',doneCriteria:'公開',currentState:'作業中',stages:['調査']},'',()=> '001');
const row={id:'001',name:'A',row:2,goal:'変更',done:'',status:'確定',invalid:false};
const plan=(rows,out=false,s=state)=>planGoals(s,['A'],rows,new Map(),out);

test('only ID-backed visible projects can be added, including initial goals',async()=>{
  const p=await planGoals(state,['A','B'],[],new Map(),true);
  assert.deepEqual(p.changes,[{id:'001',name:'A',goal:'初期',done:'公開',row:0}]);
  assert.deepEqual(p.registerable,['B']);
  assert.match(p.issues[0],/IDなし/);
  for(const out of [true,false]){
    const hidden=await plan([row],out,{...state,hiddenProjects:['A']});
    assert.equal(hidden.excluded,1);
    assert.equal(hidden.changes.length+hidden.candidates.length,0);
    for(const rows of [[row,row],[{...row,id:'old'}],[{...row,id:''}],[{...row,invalid:true}]]){
      const bad=await plan(rows,out);
      assert.ok(bad.issues.length);
      assert.equal(bad.changes.length+bad.candidates.length,0);
    }
  }
});
test('name-only visible projects can be registered with IDs and synced, excluding hidden, 未分類, and sheet collisions',async()=>{
  const s={...state,hiddenProjects:['隠した案件']};
  const sheetRows=[{id:'other-id',name:'シート既存',row:2,goal:'',done:'',status:'検討中',invalid:false}];
  const planned=await planGoals(s,['A','PlayerLens','ときの記録','未分類','隠した案件','シート既存'],sheetRows,new Map(),true);
  assert.deepEqual(planned.registerable,['PlayerLens','ときの記録']);
  assert.equal(planned.excluded,2);
  let seq=10;
  const {state:registered,created}=registerGoalProjects(s,planned.registerable,()=>'p-'+(++seq));
  assert.deepEqual(created.map(p=>({id:p.id,title:p.title})),[{id:'p-11',title:'PlayerLens'},{id:'p-12',title:'ときの記録'}]);
  assert.throws(()=>registerGoalProjects(registered,['PlayerLens'],()=>'p-99'),/登録済み/);
  assert.throws(()=>registerGoalProjects(registered,['未分類'],()=>'p-99'),/登録できない/);
  const {grid,call}=fakeGas();
  const read0=call({action:'goalRead'});
  const addChanges=created.map(p=>({id:p.id,name:p.title,goal:p.goal,done:p.doneCriteria,row:0}));
  const synced=call({action:'goalSync',version:read0.version,changes:addChanges});
  assert.equal(grid.length,3);
  assert.deepEqual(grid[1].slice(0,2),['p-11','PlayerLens']);
  assert.deepEqual(grid[2].slice(0,2),['p-12','ときの記録']);
  const afterPlan=await planGoals(registered,['A','PlayerLens','ときの記録','未分類','隠した案件'],synced.rows,new Map(),true);
  assert.deepEqual(afterPlan.registerable,[]);
  assert.equal(afterPlan.same,2);
});
test('confirmed goals preserve blank criteria, flag divergence and feed both prompts',async()=>{
  for(const r of [{...row,status:'検討中'},{...row,goal:'  '},{...row,goal:'初期'},{...row,done:'a'.repeat(1601)}])
    assert.equal((await plan([r])).candidates.length,0);
  const {candidates:[c]}=await planGoals(state,['A'],[row],new Map([['001','old']]),false);
  assert.equal(c.conflict,true);
  assert.deepEqual(c.patch,{goal:'変更',doneCriteria:'公開'});
  const workspace=workspaceValidate(JSON.parse(JSON.stringify(workspaceChange(state,'projects',c.patch,'001'))));
  assert.equal(workspace.projects[0].currentState,'作業中');
  assert.equal((await plan([row],false,workspace)).candidates.length,0);
  for(const prompt of [buildWorkspaceRequest({workspace,project:'A'}),buildJarvisPrompt({projects:workspace.projects,project:'A'})]){
    assert.match(prompt,/変更/);assert.match(prompt,/公開/);
  }
});

function fakeGas({standalone=false}={}){
 const grid=[['プロジェクトID','プロジェクト名','目標','完了条件','目標期限','設定状態','更新日']];
 const touched=[];
 let maxRows=501;
 const ensureRow=idx=>{while(grid.length<=idx)grid.push(['','','','','','','']);};
 const sheet={
  getSheetId:()=>198620271,getLastRow:()=>grid.length,getMaxRows:()=>maxRows,
  insertRowsAfter:(_,count)=>{maxRows+=count;},
  getRange(r,c,h=1,w=1){
   const getValues=()=>Array.from({length:h},(_,ri)=>(grid[r-1+ri]||['','','','','','','']).slice(c-1,c-1+w));
   return {getValues,getFormulas:()=>getValues().map(line=>line.map(()=>'')),
    isBlank:()=>getValues().every(line=>line.every(v=>v==='')),
    setNumberFormat(){return this;},
    setValues:values=>{
     touched.push({op:'setValues',r,c,h,w});
     values.forEach((row,ri)=>{ensureRow(r-1+ri);row.forEach((v,ci)=>{grid[r-1+ri][c-1+ci]=v;});});
    },
    setRichTextValues:values=>{
     touched.push({op:'setRichTextValues',r,c,h,w});
     values.forEach((row,ri)=>{ensureRow(r-1+ri);row.forEach((v,ci)=>{grid[r-1+ri][c-1+ci]=v;});});
    },
    setRichTextValue:v=>{
     touched.push({op:'setRichTextValue',r,c,h:1,w:1});
     ensureRow(r-1);grid[r-1][c-1]=v;
    }};
  }
 };
 const ss={getId:()=> '1iVXIOmBlTsNsuNE1sJE1ASopWL_BVX7TOqR77YY9Ito',getSheetByName:()=>sheet,getSpreadsheetTimeZone:()=> 'Asia/Tokyo'};
 const context=vm.createContext({jsonResponse_:x=>JSON.parse(JSON.stringify(x)),
   SpreadsheetApp:{getActiveSpreadsheet:()=>standalone?null:ss,openById:id=>{assert.equal(id,ss.getId());return ss;},flush(){},newRichTextValue:()=>({setText:v=>({build:()=>v})})},
   Utilities:{DigestAlgorithm:{},Charset:{},computeDigest:(_,s)=>createHash('sha256').update(s).digest('hex'),base64EncodeWebSafe:v=>v,formatDate:(_,tz)=>{assert.equal(tz,'Asia/Tokyo');return '2026-12-12';}}});
 vm.runInContext(readFileSync(new URL('../gas/Goals.gs',import.meta.url),'utf8'),context);
 return {grid,touched,call:body=>context.handleGoals_(body,{waitLock(){}})};
}
test('GAS rejects stale/duplicate writes, batches multi-row adds without touching col E, and only touches B on rename',async()=>{
 const {grid,touched,call}=fakeGas();
 const read=()=>call({action:'goalRead'});
 const send=(version,changes)=>call({action:'goalSync',version,changes});
 const twoState=workspaceChange(state,'projects',{title:'B',goal:'=テスト',doneCriteria:''},'',()=> '002');
 const {changes}=await planGoals(twoState,['A','B'],[],new Map(),true);
 assert.equal(changes.length,2);
 const added=send(read().version,changes);
 assert.deepEqual(grid[1],['001','A','初期','公開','','検討中','2026-12-12']);
 assert.deepEqual(grid[2],['002','B','=テスト','','','検討中','2026-12-12']);
 assert.equal(touched.some(t=>t.c<=5&&t.c+t.w-1>=5),false);
 assert.throws(()=>send(added.version,changes));
 grid[1].splice(2,5,'手動編集','完了','2027-01-01','確定','更新済');
 const keep=grid[1].slice(2);
 assert.equal((await planGoals(twoState,['A','B'],read().rows,new Map(),true)).changes.length,0);
 const rename=[{id:'001',oldName:'A',name:'新名称',row:2}];
 assert.throws(()=>send(added.version,rename),/再取得/);
 send(read().version,rename);
 assert.equal(grid[1][1],'新名称');assert.deepEqual(grid[1].slice(2),keep);
 assert.equal(grid.length,3);
 // Standalone fallback via openById also works.
 const standalone=fakeGas({standalone:true});
 assert.deepEqual(standalone.call({action:'goalRead'}).rows,[]);
});
function authorized(method='GET',body=null,extraHeaders={}){
 const token='v2.'+'A'.repeat(43),key='__toki_session_v2__:'+createHash('sha256').update(token).digest('hex');
 const headers={Cookie:'toki_owner_session='+token,...extraHeaders};
 if(method==='POST'&&!Object.hasOwn(extraHeaders,'Origin'))headers.Origin='https://example.test';
 const init={method,headers};
 if(body!==null){headers['Content-Type']='application/json';init.body=JSON.stringify(body);}
 return {
  request:new Request('https://example.test/api/notion/backlog',init),
  env:{
   SHEETS_BACKLOG_URL:'https://script.google.com/macros/s/test/exec',
   SHEETS_BACKLOG_SECRET:'secret-token-value',
   OWNER_EMAIL:'owner@example.com',
   LOGIN_PASSWORD:'unused',
   DB:{prepare(){return {bind(value){assert.equal(value,key);return {first:async()=>({payload:JSON.stringify({email:'owner@example.com',expires:Date.now()+60000})})};}};}}
  }
 };
}
test('Pages uses authenticated existing transport, enforces Origin and strips secret',async t=>{
 const original=global.fetch;
 t.after(()=>{global.fetch=original;});
 const {call}=fakeGas();
 let requests=0;
 global.fetch=async(url,options)=>{
   requests++;
   const payload=JSON.parse(options.body);
   assert.equal(payload.secret,'secret-token-value');
   return Response.json({...call(payload),secret:payload.secret});
 };
 const body={action:'goalRead'};
 assert.equal((await onRequest(authorized('POST',body,{Origin:'https://other.test'}))).status,403);
 assert.equal((await onRequest(authorized('POST',body,{Cookie:''}))).status,401);
 assert.equal(requests,0);
 const response=await onRequest(authorized('POST',body));
 const {version,secret}=await response.json();
 assert.equal(secret,undefined);
 const {changes}=await plan([],true);
 const out=await onRequest(authorized('POST',{action:'goalSync',changes,version}));
 assert.equal((await out.json()).rows[0].goal,'初期');
 assert.equal(requests,2);
});
