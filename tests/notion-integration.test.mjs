import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createNotionUI} from '../src/notion-ui.js';
import {collectCloudData} from '../src/cloud-schema.js';
import {KEY as RECORD_KEY,fresh as recordFresh,revise as reviseRecord} from '../src/model.js';
import {WORKSPACE_KEY,workspaceFresh,workspaceChange} from '../src/workspace-model.js';
import {onRequest as taskSync} from '../functions/api/notion/sync.js';
import {onRequest as memoApi} from '../functions/api/notion/memos.js';

const escapeHTML=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const originalFetch=globalThis.fetch;
const jsonResponse=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});

function createSyncHarness(workspace,links=null,recordsData=null){
 const owner='owner@example.com';
 const token='v2.'+'A'.repeat(43);
 const sessionKey='__toki_session_v2__:'+createHash('sha256').update(token).digest('hex');
 const mapKey='__notion_bridge_v1__:'+owner;
 const cloud=collectCloudData({getItem:k=>k===WORKSPACE_KEY?JSON.stringify(workspace):k===RECORD_KEY&&recordsData?JSON.stringify(recordsData):null});
 const rows=new Map([
  [sessionKey,{revision:0,payload:JSON.stringify({email:owner,expires:Date.now()+60000})}],
  [owner,{revision:1,payload:JSON.stringify(cloud)}]
 ]);
 if(links)rows.set(mapKey,{revision:1,payload:JSON.stringify(links)});
 const DB={
  prepare(sql){
   return {
    bind(...args){
     return {
      async first(){return rows.get(args[0])||null;},
      async run(){
       if(sql.startsWith('UPDATE app_state')){
        const [payload,,key,rev]=args;
        const current=rows.get(key);
        if(!current||current.revision!==rev)return {meta:{changes:0}};
        rows.set(key,{revision:rev+1,payload});
        return {meta:{changes:1}};
       }
       if(sql.startsWith('INSERT INTO app_state')){
        const [key,payload]=args;
        if(rows.has(key))return {meta:{changes:0}};
        rows.set(key,{revision:1,payload});
        return {meta:{changes:1}};
       }
       throw Error('unexpected SQL: '+sql);
      }
     };
    }
   };
  }
 };
 const makeRequest=()=>new Request('https://example.test/api/notion/sync',{
  method:'POST',
  headers:{Origin:'https://example.test',Cookie:'toki_owner_session='+token,'Content-Type':'application/json'},
  body:'{}'
 });
 const env={DB,NOTION_TOKEN:'test-only-secret',OWNER_EMAIL:owner,LOGIN_PASSWORD:'unused'};
 const savedWorkspace=()=>JSON.parse(JSON.parse(rows.get(owner).payload).sections[WORKSPACE_KEY]);
 const savedLinks=()=>JSON.parse(rows.get(mapKey)?.payload||'{}');
 const updateCloud=(nextWs,nextRec)=>{
  const nextCloud=collectCloudData({getItem:k=>k===WORKSPACE_KEY?JSON.stringify(nextWs):k===RECORD_KEY&&nextRec?JSON.stringify(nextRec):null});
  const cur=rows.get(owner);
  rows.set(owner,{revision:cur.revision+1,payload:JSON.stringify(nextCloud)});
 };
 return {request:makeRequest(),makeRequest,env,savedWorkspace,savedLinks,updateCloud,rows,mapKey};
}

test('Notion menu displays only local unfinished tasks and escapes titles',()=>{
 const workspace={get:()=>({tasks:[
  {id:'a',title:'確認 <script>alert(1)</script>',project:'作業',status:'todo',due:'2026-11-12'},
  {id:'b',title:'完了済み',project:'作業',status:'done',due:'2026-11-10'}
 ]})};
 const notion=createNotionUI({escapeHTML,render(){},toast(){},cloud:{status:()=> 'ready',refresh(){}},workspace});
 const html=notion.page();
 assert.match(html,/確認 &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
 assert.doesNotMatch(html,/完了済み/);
 assert.match(html,/data-workspace-status="a"/);
 assert.match(html,/Notionと同期/);
});

test('Notion task sync rejects missing Cloudflare secret instead of writing',async()=>{
 const request=new Request('https://example.test/api/notion/sync',{method:'POST',headers:{Origin:'https://example.test','Content-Type':'application/json'},body:'{}'});
 const response=await taskSync({request,env:{DB:{}}});
 assert.equal(response.status,503);
 assert.match((await response.json()).error,/NOTION_TOKEN/);
});

test('Notion memo API rejects missing Cloudflare secret',async()=>{
 const request=new Request('https://example.test/api/notion/memos');
 const response=await memoApi({request,env:{DB:{}}});
 assert.equal(response.status,503);
 assert.match((await response.json()).error,/NOTION_TOKEN/);
});

test('Notion task sync reads and writes select project properties including empty project',async()=>{
 let w=workspaceFresh();
 w=workspaceChange(w,'tasks',{title:'セレクト追加',project:'ときの記録',status:'todo',priority:'normal',due:'2026-12-03',detail:''},'',()=>'local-1');
 w=workspaceChange(w,'tasks',{title:'未分類タスク',project:'',status:'todo',priority:'low',due:'',detail:''},'',()=>'local-2');
 w=workspaceChange(w,'tasks',{title:'既存変更',project:'Player Lens',status:'doing',priority:'high',due:'2026-12-04',detail:'更新'},'',()=>'local-3');
 const oldSnap=JSON.stringify({title:'既存変更',status:'doing',due:'2026-12-04',priority:'high',project:'その他',detail:'更新',completedAt:''});
 const links={'local-3':{page:'page-3',local:oldSnap,remote:oldSnap}};
 const {request,env,savedWorkspace}=createSyncHarness(w,links);
 const posted=[],patched=[];
 let createdCount=0;
 globalThis.fetch=async(url,opts={})=>{
  const u=String(url);
  if(u.endsWith('/query')){
   return jsonResponse({results:[
    {id:'page-3',in_trash:false,last_edited_time:'2026-12-03T08:00:00.000Z',properties:{
     'ダッシュボードID':{type:'rich_text',rich_text:[{plain_text:'local-3'}]},
     'タスク名':{type:'title',title:[{plain_text:'既存変更'}]},
     '状態':{type:'status',status:{name:'進行中'}},
     '予定日':{type:'date',date:{start:'2026-12-04'}},
     '優先度':{type:'select',select:{name:'高'}},
     'プロジェクト':{type:'select',select:{name:'その他'}},
     '詳細':{type:'rich_text',rich_text:[{plain_text:'更新'}]},
     '完了日時':{type:'date',date:null}
    }},
    {id:'page-remote-1',in_trash:false,last_edited_time:'2026-12-03T08:10:00.000Z',properties:{
     'ダッシュボードID':{type:'rich_text',rich_text:[]},
     'タスク名':{type:'title',title:[{plain_text:'Notion追加タスク'}]},
     '状態':{type:'status',status:{name:'未着手'}},
     '予定日':{type:'date',date:{start:'2026-12-05'}},
     '優先度':{type:'select',select:{name:'通常'}},
     'プロジェクト':{type:'select',select:{name:'プロ野球観戦メモ'}},
     '詳細':{type:'rich_text',rich_text:[]},
     '完了日時':{type:'date',date:null}
    }},
    {id:'page-remote-2',in_trash:false,last_edited_time:'2026-12-03T08:11:00.000Z',properties:{
     'ダッシュボードID':{type:'rich_text',rich_text:[]},
     'タスク名':{type:'title',title:[{plain_text:'Notion未分類タスク'}]},
     '状態':{type:'status',status:{name:'未着手'}},
     '予定日':{type:'date',date:null},
     '優先度':{type:'select',select:{name:'通常'}},
     'プロジェクト':{type:'select',select:null},
     '詳細':{type:'rich_text',rich_text:[]},
     '完了日時':{type:'date',date:null}
    }}
   ],has_more:false});
  }
  if(u.endsWith('/pages')&&opts.method==='POST'){
   const body=JSON.parse(opts.body);
   posted.push(body);
   return jsonResponse({id:'created-'+(++createdCount)});
  }
  if(u.endsWith('/pages/page-3')&&(!opts.method||opts.method==='GET')){
   return jsonResponse({id:'page-3',in_trash:false,last_edited_time:'2026-12-03T08:00:00.000Z'});
  }
  if(u.endsWith('/pages/page-3')&&opts.method==='PATCH'){
   const body=JSON.parse(opts.body);
   patched.push(body);
   return jsonResponse({id:'page-3'});
  }
  throw Error('unexpected fetch: '+(opts.method||'GET')+' '+u);
 };
 try{
  const res=await taskSync({request,env});
  assert.equal(res.status,200);
  const data=await res.json();
  assert.equal(data.conflicts.length,0);
  assert.equal(posted.length,2);
  assert.deepEqual(posted[0].properties['プロジェクト'],{select:{name:'ときの記録'}});
  assert.deepEqual(posted[1].properties['プロジェクト'],{select:null});
  assert.equal(patched.length,1);
  assert.deepEqual(patched[0].properties['プロジェクト'],{select:{name:'Player Lens'}});
  const after=savedWorkspace();
  assert.equal(after.tasks.find(t=>t.id==='notion-page-remote-1')?.project,'プロ野球観戦メモ');
  assert.equal(after.tasks.find(t=>t.id==='notion-page-remote-2')?.project,'');
 }finally{globalThis.fetch=originalFetch;}
});

test('Notion task sync keeps rich_text compatibility when Notion uses rich_text project',async()=>{
 let w=workspaceFresh();
 w=workspaceChange(w,'tasks',{title:'テキスト互換追加',project:'ベンチからの一手',status:'todo',priority:'normal',due:'',detail:''},'',()=>'local-rt');
 const {request,env,savedWorkspace}=createSyncHarness(w);
 const posted=[];
 globalThis.fetch=async(url,opts={})=>{
  const u=String(url);
  if(u.endsWith('/query')){
   return jsonResponse({results:[
    {id:'page-rt-1',in_trash:false,last_edited_time:'2026-12-03T08:00:00.000Z',properties:{
     'ダッシュボードID':{type:'rich_text',rich_text:[]},
     'タスク名':{type:'title',title:[{plain_text:'テキスト互換読込'}]},
     '状態':{type:'status',status:{name:'未着手'}},
     '予定日':{type:'date',date:null},
     '優先度':{type:'select',select:{name:'通常'}},
     'プロジェクト':{type:'rich_text',rich_text:[{plain_text:'Obsidian'}]},
     '詳細':{type:'rich_text',rich_text:[]},
     '完了日時':{type:'date',date:null}
    }}
   ],has_more:false});
  }
  if(u.endsWith('/pages')&&opts.method==='POST'){
   posted.push(JSON.parse(opts.body));
   return jsonResponse({id:'created-rt-1'});
  }
  throw Error('unexpected fetch: '+(opts.method||'GET')+' '+u);
 };
 try{
  const res=await taskSync({request,env});
  assert.equal(res.status,200);
  assert.equal(posted.length,1);
  assert.deepEqual(posted[0].properties['プロジェクト'],{rich_text:[{text:{content:'ベンチからの一手'}}]});
  assert.equal(savedWorkspace().tasks.find(t=>t.id==='notion-page-rt-1')?.project,'Obsidian');
 }finally{globalThis.fetch=originalFetch;}
});


test('Notion同期で複数作業記録・関連リンクをページ本文へ反映し、手動追記保護・重複防止・失敗後再実行で冪等に動作する',async()=>{
 let w=workspaceFresh();
 w=workspaceChange(w,'tasks',{title:'Player Lensの機能改善',project:'Player Lens',status:'doing',priority:'high',due:'2026-12-03',detail:'検索改善',workUrl:'https://pro-baseball-watch-guide.com/player-lens/'},'',()=>'task-pl-1');
 const r1=reviseRecord(null,{id:'rec-1',date:'2026-12-01',field:'プロ野球',project:'Player Lens',taskId:'task-pl-1',activity:'Player Lensの機能改善',minutes:20,startTime:'09:00',endTime:'09:20',outcome:'continue',note:'既存コードの調査',issues:'データ取得が重い',nextAction:'実装に着手',deleted:false});
 const snap=JSON.stringify({title:'Player Lensの機能改善',status:'doing',due:'2026-12-03',priority:'high',project:'Player Lens',detail:'検索改善',completedAt:''});
 const h=createSyncHarness(w,{'task-pl-1':{page:'page-pl-1',local:snap,remote:snap}},{...recordFresh(),records:[r1]});

 // ページ本文モック（手動追記ブロック1件を最初から保持）
 const pageBlocks=[
  {id:'manual-1',type:'paragraph',paragraph:{rich_text:[{plain_text:'手動で書いた調査メモ（消してはいけない）'}]}}
 ];
 let blockSeq=0,appendCalls=0,patchCalls=0,failOnceOnBlockPatch=false;
 globalThis.fetch=async(url,opts={})=>{
  const u=String(url);
  if(u.endsWith('/query')){
   return jsonResponse({results:[{
    id:'page-pl-1',in_trash:false,last_edited_time:'2026-12-03T08:00:00.000Z',properties:{
     'ダッシュボードID':{type:'rich_text',rich_text:[{plain_text:'task-pl-1'}]},
     'タスク名':{type:'title',title:[{plain_text:'Player Lensの機能改善'}]},
     '状態':{type:'status',status:{name:'進行中'}},
     '予定日':{type:'date',date:{start:'2026-12-03'}},
     '優先度':{type:'select',select:{name:'高'}},
     'プロジェクト':{type:'select',select:{name:'Player Lens'}},
     '詳細':{type:'rich_text',rich_text:[{plain_text:'検索改善'}]},
     '完了日時':{type:'date',date:null}
    }
   }],has_more:false});
  }
  if(u.includes('/blocks/page-pl-1/children')&&(!opts.method||opts.method==='GET')){
   return jsonResponse({results:pageBlocks,has_more:false});
  }
  if(u.endsWith('/blocks/page-pl-1/children')&&opts.method==='PATCH'){
   appendCalls++;
   const body=JSON.parse(opts.body);
   const created=body.children.map(ch=>{
    const item={id:'blk-'+(++blockSeq),type:'paragraph',paragraph:{rich_text:ch.paragraph.rich_text.map(x=>({plain_text:x.text.content}))}};
    pageBlocks.push(item);
    return item;
   });
   return jsonResponse({results:created});
  }
  if(u.includes('/blocks/blk-')&&opts.method==='PATCH'){
   if(failOnceOnBlockPatch){failOnceOnBlockPatch=false;return jsonResponse({message:'temporary error'},500);}
   patchCalls++;
   const bid=u.split('/blocks/')[1];
   const body=JSON.parse(opts.body);
   const target=pageBlocks.find(b=>b.id===bid);
   target.paragraph.rich_text=body.paragraph.rich_text.map(x=>({plain_text:x.text.content}));
   return jsonResponse(target);
  }
  throw Error('unexpected fetch: '+(opts.method||'GET')+' '+u);
 };

 try{
  // 1回目同期：サマリー＋1日目の記録が追記され、手動追記ブロックは残る
  const res1=await taskSync({request:h.makeRequest(),env:h.env});
  assert.equal(res1.status,200);
  assert.equal(pageBlocks.length,3);
  assert.equal(pageBlocks[0].paragraph.rich_text[0].plain_text,'手動で書いた調査メモ（消してはいけない）');
  assert.match(pageBlocks[1].paragraph.rich_text[0].plain_text,/\[ときの記録サマリー\][\s\S]*累計作業時間: 20分（1回）[\s\S]*最新の次回やること: 実装に着手[\s\S]*関連リンク: https:\/\/pro-baseball-watch-guide\.com\/player-lens\//);
  assert.match(pageBlocks[2].paragraph.rich_text[0].plain_text,new RegExp(`### 2026-12-01 09:00〜09:20（20分・作業終了して継続） \\[log:${r1.id}\\][\\s\\S]*やったこと: 既存コードの調査[\\s\\S]*気づき・課題: データ取得が重い[\\s\\S]*次回やること: 実装に着手`));

  // 2回目同期（変更なし）：本文API呼び出しが増えず重複しない
  const appendsBefore=appendCalls,patchesBefore=patchCalls;
  const res2=await taskSync({request:h.makeRequest(),env:h.env});
  assert.equal(res2.status,200);
  assert.equal(appendCalls,appendsBefore);
  assert.equal(patchCalls,patchesBefore);
  assert.equal(pageBlocks.length,3);

  // 2日目の作業記録を追加＋途中エラー発生 → 再実行しても重複しない
  const r2=reviseRecord(null,{id:'rec-2',date:'2026-12-02',field:'プロ野球',project:'Player Lens',taskId:'task-pl-1',activity:'Player Lensの機能改善',minutes:45,startTime:'10:00',endTime:'10:45',outcome:'continue',note:'機能実装',issues:'',nextAction:'テスト・公開',deleted:false});
  h.updateCloud(w,{...recordFresh(),records:[r1,r2]});
  // サマリー更新時に1回失敗させる
  failOnceOnBlockPatch=true;
  const resFail=await taskSync({request:h.makeRequest(),env:h.env});
  assert.equal(resFail.status,502);

  // 再実行（さらにリンク履歴が古い状態を模倣して再同期しても、既存ブロックの[log:rec-1]を検出し重複追記しない）
  const resRetry=await taskSync({request:h.makeRequest(),env:h.env});
  assert.equal(resRetry.status,200);
  assert.equal(pageBlocks.length,4);
  assert.match(pageBlocks[1].paragraph.rich_text[0].plain_text,/累計作業時間: 65分（2回）[\s\S]*最新の次回やること: テスト・公開/);
  assert.match(pageBlocks[3].paragraph.rich_text[0].plain_text,new RegExp(`\\[log:${r2.id}\\][\\s\\S]*機能実装`));

  // 既存記録(r2)を編集して同期すると、重複追記せず該当ブロックが更新される
  const r2Edited=reviseRecord(r2,{...r2,note:'機能実装（修正反映済み）'});
  h.updateCloud(w,{...recordFresh(),records:[r1,r2Edited]});
  const resEdit=await taskSync({request:h.makeRequest(),env:h.env});
  assert.equal(resEdit.status,200);
  assert.equal(pageBlocks.length,4);
  assert.match(pageBlocks[3].paragraph.rich_text[0].plain_text,/機能実装（修正反映済み）/);

  // 同期履歴(__notion_bridge_v1__)が失われた状態で再同期しても、[ときの記録サマリー]と[log:...]照合で重複追記しない
  h.rows.set(h.mapKey,{revision:h.rows.get(h.mapKey).revision+1,payload:JSON.stringify({'task-pl-1':{page:'page-pl-1',local:snap,remote:snap}})});
  const resRecover=await taskSync({request:h.makeRequest(),env:h.env});
  assert.equal(resRecover.status,200);
  assert.equal(pageBlocks.length,4);
 }finally{globalThis.fetch=originalFetch;}
});
