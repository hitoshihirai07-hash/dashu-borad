import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {onRequest} from '../functions/api/notion/backlog.js';
import {workspaceFresh,workspaceValidate,WORKSPACE_KEY} from '../src/workspace-model.js';
import {createWorkspace} from '../src/workspace.js';
import {createNotionUI} from '../src/notion-ui.js';

const legacyUuid='11111111-1111-4111-8111-111111111111';
const sheetItemId='task-20261129-01';
const gasUrl='https://script.google.com/macros/s/AKfycbTestDeployId123/exec';
const sheetUrl='https://docs.google.com/spreadsheets/d/1iVXIOmBlTsNsuNE1sJE1ASopWL_BVX7TOqR77YY9Ito/edit';
const originalFetch=globalThis.fetch;
const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});

function authorized(method='GET',body=null,extraHeaders={}){
 const token='v2.'+'A'.repeat(43),key='__toki_session_v2__:'+createHash('sha256').update(token).digest('hex');
 const headers={Cookie:'toki_owner_session='+token,...extraHeaders};
 if(method==='POST'&&!Object.hasOwn(extraHeaders,'Origin'))headers.Origin='https://example.test';
 const init={method,headers};
 if(body!==null){headers['Content-Type']='application/json';init.body=JSON.stringify(body);}
 return {
  request:new Request('https://example.test/api/notion/backlog',init),
  env:{
   SHEETS_BACKLOG_URL:gasUrl,
   SHEETS_BACKLOG_SECRET:'secret-token-value',
   OWNER_EMAIL:'owner@example.com',
   LOGIN_PASSWORD:'unused',
   DB:{prepare(){return {bind(value){assert.equal(value,key);return {first:async()=>({payload:JSON.stringify({email:'owner@example.com',expires:Date.now()+60000})})};}};}}
  }
 };
}

test('candidate API requires authentication, fetches actionable rows from GAS without log dates, and blocks cross-origin POST',async()=>{
 const denied=await onRequest({request:new Request('https://example.test/api/notion/backlog'),env:{SHEETS_BACKLOG_URL:gasUrl,SHEETS_BACKLOG_SECRET:'x',DB:{},OWNER_EMAIL:'a',LOGIN_PASSWORD:'b'}});
 assert.equal(denied.status,401);

 const crossOrigin=authorized('POST',{id:sheetItemId,day:'2026-12-01'},{Origin:'https://evil.example'});
 assert.equal((await onRequest(crossOrigin)).status,403);

 const badMethod=authorized('DELETE');
 assert.equal((await onRequest(badMethod)).status,405);

 const {request,env}=authorized('GET');
 let requests=0;
 globalThis.fetch=async(url,options)=>{
  requests++;
  assert.equal(options.method,'GET');
  const parsed=new URL(url);
  assert.equal(parsed.origin+parsed.pathname,gasUrl);
  assert.equal(parsed.searchParams.get('secret'),'secret-token-value');
  return reply({
   ok:true,
   sheetUrl,
   items:[
    {id:sheetItemId,title:'FA制度解説記事',status:'対応可能',project:'プロ野球観戦メモ',role:'studio-content-sns',priority:'高',prompt:'指示A\n確認する',memo:'検索需要が高い',url:sheetUrl+'#gid=0&range=A2',registeredAt:'2026-11-29'},
    {id:'task-20261129-02',title:'保留タスク',status:'保留',project:'Player Lens'}
   ]
  });
 };
 try{
  const res=await onRequest({request,env});
  assert.equal(res.status,200);
  const data=await res.json();
  assert.equal(requests,1);
  assert.deepEqual(data.items.map(x=>x.title),['FA制度解説記事']);
  assert.equal(data.items[0].id,sheetItemId);
  assert.equal(data.items[0].project,'プロ野球観戦メモ');
  assert.equal(data.items[0].priority,'高');
  assert.equal(data.items[0].due,undefined);
  assert.equal(data.items[0].registeredAt,undefined);
  assert.equal(data.items[0].prompt,'指示A\n確認する');
 }finally{globalThis.fetch=originalFetch;}
});

test('candidate API POST updates spreadsheet row status to 進行中 and due date via GAS',async()=>{
 const invalidDay=authorized('POST',{id:sheetItemId,day:'2026-02-30'});
 assert.equal((await onRequest(invalidDay)).status,400);

 const {request,env}=authorized('POST',{id:sheetItemId,day:'2026-12-05'});
 let sent=null;
 globalThis.fetch=async(url,options)=>{
  assert.equal(url,gasUrl);
  assert.equal(options.method,'POST');
  sent=JSON.parse(options.body);
  return reply({ok:true,id:sheetItemId,status:'進行中',due:'2026-12-05'});
 };
 try{
  const res=await onRequest({request,env});
  assert.equal(res.status,200);
  const data=await res.json();
  assert.equal(sent.secret,'secret-token-value');
  assert.equal(sent.action,'promote');
  assert.equal(sent.id,sheetItemId);
  assert.equal(sent.day,'2026-12-05');
  assert.equal(sent.status,'進行中');
  assert.equal(data.status,'進行中');
  assert.equal(data.due,'2026-12-05');
 }finally{globalThis.fetch=originalFetch;}
});

test('candidate tab fetches only on button, promotes with date, updates sheet status, and supports retry on failure',async()=>{
 let tasks=[],calls=[],promoted=0,getCount=0,postCount=0,failNextPost=true;
 const workspace={get:()=>({tasks}),visibleProjects:()=>['サイト'],promoteNotionCandidate:record=>{
  if(!record.day)throw Error('実行日が必要です');
  if(tasks.some(t=>t.sourceNotionPage===record.id))throw Error('二重登録');
  promoted++;tasks=[...tasks,{id:'task-one',title:record.title,due:record.day,project:record.project,sourceNotionPage:record.id}];
 }};
 const notion=createNotionUI({escapeHTML:x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),render(){},toast:v=>calls.push(v),workspace,cloud:{status:()=>'ready',refresh(){}}});
 globalThis.fetch=async(url,options={})=>{
  if(options.method==='POST'){
   postCount++;
   if(failNextPost){failNextPost=false;return reply({error:'一時的な通信エラー'},502);}
   const body=JSON.parse(options.body);
   return reply({ok:true,id:body.id,status:'進行中',due:body.day});
  }
  getCount++;
  return reply({sheetUrl,items:[{id:sheetItemId,title:'対象A',status:'対応可能',project:'プロ野球観戦メモ',priority:'高',role:'studio-content-sns',memo:'根拠メモ',url:sheetUrl+'#gid=0&range=A2',prompt:'AI指示 <script>危険</script>'}]});
 };
 try{
  notion.click({dataset:{notionTab:'backlog'}});assert.equal(getCount,0);
  assert.match(notion.page(),/候補を取得・更新/);
  notion.click({dataset:{notionAction:'load-backlog'}});await flush();await flush();
  assert.equal(getCount,1);
  assert.match(notion.page(),/対象A/);
  assert.match(notion.page(),/プロ野球観戦メモ/);
  assert.match(notion.page(),/優先：高/);
  assert.match(notion.page(),/根拠メモ/);
  assert.match(notion.page(),/AIプロンプトを見る/);
  assert.match(notion.page(),/AI指示 &lt;script&gt;危険&lt;\/script&gt;/);

  const button=day=>({dataset:{notionPromote:sheetItemId},closest:()=>({querySelector:selector=>({value:selector.includes('date')?day:'プロ野球観戦メモ'})})});
  notion.click(button(''));assert.equal(promoted,0);assert.equal(postCount,0);
  notion.click(button('2026-12-02'));await flush();await flush();
  assert.equal(promoted,1);assert.equal(postCount,1);
  assert.equal(tasks[0].due,'2026-12-02');
  assert.match(notion.page(),/シート更新を再試行/);

  notion.click({dataset:{notionSheetRetry:sheetItemId}});await flush();await flush();
  assert.equal(postCount,2);
  assert.match(notion.page(),/シートも進行中に更新済み/);
 }finally{globalThis.fetch=originalFetch;}
});

test('older saved tasks and legacy Notion UUIDs remain valid alongside spreadsheet task IDs',()=>{
 assert.deepEqual(workspaceValidate(workspaceFresh()).tasks,[]);
 const now='2026-11-29T00:00:00.000Z';
 const state={
  ...workspaceFresh(),
  tasks:[
   {id:'t-legacy',title:'旧Notion候補',project:'',createdAt:now,updatedAt:now,due:'2026-11-30',status:'todo',priority:'normal',detail:'',sourceNotionPage:legacyUuid,sourceNotionUrl:'https://www.notion.so/example'},
   {id:'t-sheet',title:'シート候補',project:'Player Lens',createdAt:now,updatedAt:now,due:'2026-12-01',status:'todo',priority:'high',detail:'メモ',sourceNotionPage:sheetItemId,sourceNotionUrl:sheetUrl+'#gid=0&range=A2'}
  ]
 };
 const validated=workspaceValidate(state);
 assert.equal(validated.tasks.length,2);
 assert.equal(validated.tasks[0].sourceNotionPage,legacyUuid);
 assert.equal(validated.tasks[1].sourceNotionPage,sheetItemId);
});

test('candidate prompt, priority and memo transfer to adopted task and refresh updates only prompt',()=>{
 let saved=0,seq=0,state=JSON.stringify(workspaceFresh());
 const previous={document:globalThis.document,location:globalThis.location,window:globalThis.window};
 globalThis.document={querySelector:()=>({addEventListener(){}}),addEventListener(){}};
 globalThis.location={hash:'#notion'};globalThis.window={innerWidth:1100};
 try{
  const workspace=createWorkspace({
   storage:{getItem:key=>key===WORKSPACE_KEY?state:null,setItem(key,v){if(key===WORKSPACE_KEY){state=v;saved++;}}},
   render(){},toast(){},icon:()=>'',escapeHTML:x=>String(x),getTimeRecords:()=>[],
   uid:()=>'prompt-task-'+(++seq),localDate:()=>'2026-11-29',startRecord(){}
  });
  workspace.promoteNotionCandidate({id:sheetItemId,title:'機動力型CPU',url:sheetUrl+'#gid=0&range=A2',status:'対応可能',day:'2026-12-01',project:'ベンチからの一手',priority:'高',memo:'実プレイ点検で確認',prompt:'最初の指示'});
  assert.equal(workspace.get().tasks[0].aiRequest,'最初の指示');
  assert.equal(workspace.get().tasks[0].priority,'high');
  assert.equal(workspace.get().tasks[0].detail,'実プレイ点検で確認');
  assert.equal(workspace.refreshNotionCandidatePrompts([{id:sheetItemId,prompt:'更新した指示'}]),1);
  assert.equal(workspace.get().tasks[0].aiRequest,'更新した指示');
  assert.equal(workspace.get().tasks[0].due,'2026-12-01');
  assert.equal(workspace.get().tasks[0].status,'todo');
  assert.equal(workspace.refreshNotionCandidatePrompts([{id:sheetItemId,prompt:'更新した指示'}]),0);
  assert.equal(saved,2);
  assert.equal(workspace.refreshNotionCandidatePrompts([{id:sheetItemId,prompt:''}]),1);
  assert.equal(workspace.get().tasks[0].aiRequest,'');
  assert.equal(workspace.get().tasks.length,1);
  assert.throws(()=>workspace.refreshNotionCandidatePrompts([{id:sheetItemId,prompt:'あ'.repeat(4001)}]),/プロンプト/);
 }finally{
  for(const [key,value] of Object.entries(previous)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}
 }
});
