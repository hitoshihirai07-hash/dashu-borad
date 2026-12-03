import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createNotionUI} from '../src/notion-ui.js';
import {collectCloudData} from '../src/cloud-schema.js';
import {WORKSPACE_KEY,workspaceFresh,workspaceChange} from '../src/workspace-model.js';
import {onRequest as taskSync} from '../functions/api/notion/sync.js';
import {onRequest as memoApi} from '../functions/api/notion/memos.js';

const escapeHTML=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const originalFetch=globalThis.fetch;
const jsonResponse=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});

function createSyncHarness(workspace,links=null){
 const owner='owner@example.com';
 const token='v2.'+'A'.repeat(43);
 const sessionKey='__toki_session_v2__:'+createHash('sha256').update(token).digest('hex');
 const mapKey='__notion_bridge_v1__:'+owner;
 const cloud=collectCloudData({getItem:k=>k===WORKSPACE_KEY?JSON.stringify(workspace):null});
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
 const request=new Request('https://example.test/api/notion/sync',{
  method:'POST',
  headers:{Origin:'https://example.test',Cookie:'toki_owner_session='+token,'Content-Type':'application/json'},
  body:'{}'
 });
 const env={DB,NOTION_TOKEN:'test-only-secret',OWNER_EMAIL:owner,LOGIN_PASSWORD:'unused'};
 const savedWorkspace=()=>JSON.parse(JSON.parse(rows.get(owner).payload).sections[WORKSPACE_KEY]);
 return {request,env,savedWorkspace};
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
