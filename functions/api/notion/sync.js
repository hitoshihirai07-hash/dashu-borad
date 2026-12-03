import {verifySession} from '../../../src/server-auth.js';
import {KEY as RECORD_KEY,validate as validateRecords} from '../../../src/model.js';
import {workspaceValidate,workspaceFresh,workspaceSetTaskStatus,workspaceChange} from '../../../src/workspace-model.js';
import {validateCloudData} from '../../../src/cloud-schema.js';

const TASK_DS='01d03e12-6072-4471-834f-05105134ac65';
const WORK_SUMMARY_MARKER='[ときの記録サマリー]';
const WORK_LOG_ID_RE=/\[log:([^\]]+)\]/;
const MAX_WORK_SYNC_PAGES=10;
const labels={todo:'未着手',doing:'進行中',waiting:'待機中',someday:'いつか',done:'完了'};
const revLabels=Object.fromEntries(Object.entries(labels).map(([a,b])=>[b,a]));
const priorities={high:'高',normal:'通常',low:'低'};
const revPriorities=Object.fromEntries(Object.entries(priorities).map(([a,b])=>[b,a]));
const outcomeLabels={done:'タスク完了',continue:'作業終了して継続'};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
const plain=s=>{const value=String(s??'');return value?Array.from({length:Math.ceil(value.length/1800)},(_,i)=>({text:{content:value.slice(i*1800,(i+1)*1800)}})):[];};
const text=p=>(p?.rich_text||p?.title||[]).map(x=>x.plain_text??x.text?.content??'').join('');
const blockText=b=>text(b?.[b?.type]);
// Notionページ本文に保存する作業サマリー文を生成する
function buildWorkSummaryText(task,taskRecords){
  const total=taskRecords.reduce((sum,r)=>sum+r.minutes,0);
  const latest=taskRecords[taskRecords.length-1]||null;
  const latestNext=[...taskRecords].reverse().find(r=>r.nextAction)?.nextAction||'';
  const lines=[WORK_SUMMARY_MARKER];
  if(taskRecords.length){
    const lastClock=latest.startTime||latest.endTime?` ${latest.startTime||''}${latest.startTime&&latest.endTime?'〜':''}${latest.endTime||''}`:'';
    lines.push(`累計作業時間: ${total}分（${taskRecords.length}回） / 最終作業日時: ${latest.date}${lastClock}`);
  }
  if(latestNext)lines.push(`最新の次回やること: ${latestNext}`);
  if(task.workUrl)lines.push(`関連リンク: ${task.workUrl}`);
  return lines.join('\n').slice(0,1900);
}
// 各作業記録を1ブロックの判別しやすいMarkdown風テキストに整形する（[log:ID]で重複を防止）
function buildWorkLogText(r){
  const clock=r.startTime||r.endTime?` ${r.startTime||''}${r.startTime&&r.endTime?'〜':''}${r.endTime||''}`:'';
  const result=outcomeLabels[r.outcome]?`・${outcomeLabels[r.outcome]}`:'';
  const lines=[`### ${r.date}${clock}（${r.minutes}分${result}） [log:${r.id}]`];
  if(r.note)lines.push(`- やったこと: ${r.note}`);
  if(r.issues)lines.push(`- 気づき・課題: ${r.issues}`);
  if(r.nextAction)lines.push(`- 次回やること: ${r.nextAction}`);
  return lines.join('\n').slice(0,1900);
}
const paragraphBlock=content=>({object:'block',type:'paragraph',paragraph:{rich_text:plain(content)}});
// ページ直下の既存ブロックを読み取り、管理済みサマリーと記録IDブロックを検出する（手動追記は対象外）
async function scanManagedBlocks(env,pageId){
  let cursor,summaryBlockId=null,summaryText='',logBlocks=new Map(),count=0;
  do{
    const params=new URLSearchParams({page_size:'100'});
    if(cursor)params.set('start_cursor',cursor);
    const res=await notion(env,'blocks/'+pageId+'/children?'+params);
    for(const b of res.results||[]){
      count++;
      const body=blockText(b);
      if(!summaryBlockId&&body.startsWith(WORK_SUMMARY_MARKER)){summaryBlockId=b.id;summaryText=body;}
      const m=body.match(WORK_LOG_ID_RE);
      if(m&&!logBlocks.has(m[1]))logBlocks.set(m[1],{id:b.id,text:body});
    }
    cursor=res.has_more&&count<500?res.next_cursor:null;
  }while(cursor);
  return {summaryBlockId,summaryText,logBlocks};
}
// タスクの作業サマリー・作業記録ログをNotionページ本文へ冪等に反映する
async function syncTaskWorkBody(env,pageId,task,taskRecords,prevWork={}){
  const summaryText=buildWorkSummaryText(task,taskRecords);
  const desiredLogs=taskRecords.map(r=>({id:r.id,text:buildWorkLogText(r)}));
  const digest=JSON.stringify({summaryText,logs:desiredLogs});
  if(prevWork.digest===digest)return {changed:false,work:prevWork};
  const scanned=await scanManagedBlocks(env,pageId);
  let summaryBlockId=scanned.summaryBlockId||null;
  const toAppend=[];
  let mutated=false;
  if(summaryBlockId){
    if(scanned.summaryText!==summaryText){
      await notion(env,'blocks/'+summaryBlockId,'PATCH',{paragraph:{rich_text:plain(summaryText)}});
      mutated=true;
    }
  }else{
    toAppend.push({kind:'summary',block:paragraphBlock(summaryText)});
  }
  const nextLogBlocks={...(prevWork.logBlocks||{})};
  for(const entry of desiredLogs){
    const existing=scanned.logBlocks.get(entry.id);
    if(existing){
      nextLogBlocks[entry.id]={id:existing.id,text:entry.text};
      if(existing.text!==entry.text){
        await notion(env,'blocks/'+existing.id,'PATCH',{paragraph:{rich_text:plain(entry.text)}});
        mutated=true;
      }
    }else{
      toAppend.push({kind:'log',id:entry.id,block:paragraphBlock(entry.text)});
    }
  }
  for(let i=0;i<toAppend.length;i+=50){
    const chunk=toAppend.slice(i,i+50);
    const appended=await notion(env,'blocks/'+pageId+'/children','PATCH',{children:chunk.map(x=>x.block)});
    mutated=true;
    const created=appended.results||[];
    chunk.forEach((item,idx)=>{
      const blockId=created[idx]?.id;
      if(!blockId)return;
      if(item.kind==='summary')summaryBlockId=blockId;
      else nextLogBlocks[item.id]={id:blockId,text:desiredLogs.find(x=>x.id===item.id)?.text||''};
    });
  }
  return {changed:mutated,work:{digest,summaryText,summaryBlockId,logBlocks:nextLogBlocks}};
}
// Notion側「プロジェクト」のselect型を正とし、rich_text型も読み取れるようにする
const selectText=p=>p?.type==='select'?(p.select?.name||''):(p?.select?.name??text(p));
const projectProperty=(value,type='select')=>{
 if(type==='rich_text')return {rich_text:plain(value||'')};
 const name=String(value??'').trim();
 return {select:name?{name}:null};
};
const canonical=t=>({title:t.title,status:t.status,due:t.due||'',priority:t.priority||'normal',project:String(t.project||'').trim(),detail:t.detail||'',completedAt:t.completedAt||''});
const fingerprint=t=>JSON.stringify(canonical(t));
const decode=p=>({
 id:text(p.properties?.['ダッシュボードID'])||'notion-'+p.id,
 title:text(p.properties?.['タスク名']),
 status:revLabels[p.properties?.['状態']?.status?.name]||'todo',
 due:p.properties?.['予定日']?.date?.start?.slice(0,10)||'',
 priority:revPriorities[p.properties?.['優先度']?.select?.name]||'normal',
 project:selectText(p.properties?.['プロジェクト']),
 detail:text(p.properties?.['詳細']),
 completedAt:p.properties?.['完了日時']?.date?.start||'',
 notionId:p.id,notionEdited:p.last_edited_time
});
const props=(t,projectType='select')=>({
 'タスク名':{title:plain(t.title)},
 '状態':{status:{name:labels[t.status]||labels.todo}},
 '予定日':{date:t.due?{start:t.due}:null},
 '優先度':{select:{name:priorities[t.priority]||'通常'}},
 'プロジェクト':projectProperty(t.project,projectType),
 '詳細':{rich_text:plain(t.detail||'')},
 '完了日時':{date:t.completedAt?{start:t.completedAt}:null},
 'ダッシュボードID':{rich_text:plain(t.id)}
});
async function notion(env,path,method='GET',body){
 let response;for(let attempt=0;attempt<3;attempt++){response=await fetch('https://api.notion.com/v1/'+path,{method,headers:{'Authorization':'Bearer '+env.NOTION_TOKEN,'Notion-Version':'2026-03-11','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  if(response.status!==429||attempt===2)break;
  const wait=Math.min(5,Math.max(1,Number(response.headers.get('Retry-After'))||1));
  await new Promise(resolve=>setTimeout(resolve,wait*1000));}
 const result=await response.json().catch(()=>({}));
 if(!response.ok)throw Error('Notion API ('+response.status+'): '+(result.message||'通信失敗'));
 return result;
}
async function list(env){
 let cursor,rows=[];do{
  const response=await notion(env,'data_sources/'+(env.NOTION_TASK_DATA_SOURCE_ID||TASK_DS)+'/query','POST',{page_size:100,...(cursor?{start_cursor:cursor}:{})});
  rows.push(...(response.results||[]));cursor=response.has_more?response.next_cursor:null;
  if(rows.length>10000)throw Error('Notion件数が上限を超えました');
 }while(cursor);
 const projectType=rows.find(x=>x.properties?.['プロジェクト']?.type)?.properties?.['プロジェクト']?.type==='rich_text'?'rich_text':'select';
 return {items:rows.filter(x=>!x.in_trash).map(decode),projectType};
}
const freshTask=(r,at)=>({
 id:r.id,title:r.title,project:r.project,createdAt:at,updatedAt:at,
 status:r.status,priority:r.priority,due:r.due,detail:r.detail,completedAt:r.completedAt,
 startTime:'',endTime:'',assignee:'self',aiService:'',aiState:'not_requested',aiRequestedAt:'',aiCheckedAt:'',
 memo:'',stage:'',steps:[],repeat:null,routineId:'',skipped:false,reviewDate:'',waitingFor:'',
 startCondition:'',dueHistory:[],originalDue:''
});
export async function onRequest({request,env}){
 if(!['GET','POST'].includes(request.method))return json({error:'GET・POSTのみ対応しています。'},405);
 if(request.method==='POST'&&request.headers.get('Origin')!==new URL(request.url).origin)return json({error:'別サイトから同期できません。'},403);
 if(!env.DB||!env.NOTION_TOKEN)return json({error:'CloudflareのD1・NOTION_TOKEN設定が必要です。'},503);
 let owner;try{owner=await verifySession(request,env);}catch{return json({error:'認証設定を確認してください。'},503);}
 if(!owner)return json({error:'ログインが必要です。'},401);
 const stateRow=await env.DB.prepare('SELECT revision,payload FROM app_state WHERE owner=?').bind(owner).first();
 if(!stateRow)return json({error:'まずダッシュボードのクラウド同期を開始してください。'},409);
 const mapKey='__notion_bridge_v1__:'+owner;
 const row=await env.DB.prepare('SELECT revision,payload FROM app_state WHERE owner=?').bind(mapKey).first();
 if(request.method==='GET')return json({configured:true,initialized:!!row});
 let state;try{state=validateCloudData(JSON.parse(stateRow.payload));}catch{return json({error:'保存データ形式を確認できません。'},409);}
 let workspace;try{workspace=workspaceValidate(JSON.parse(state.sections['toki-workspace-v1']));}catch{return json({error:'タスクデータの形式が不正です。'},409);}
 let recordStore;try{recordStore=validateRecords(JSON.parse(state.sections[RECORD_KEY]));}catch{return json({error:'時間記録の形式が不正です。'},409);}
 const recordsByTask=new Map();
 for(const r of recordStore.records){
  if(r.deleted||!r.taskId)continue;
  if(!recordsByTask.has(r.taskId))recordsByTask.set(r.taskId,[]);
  recordsByTask.get(r.taskId).push(r);
 }
 for(const rows of recordsByTask.values()){
  rows.sort((a,b)=>a.date.localeCompare(b.date)||(a.startTime||a.endTime||'').localeCompare(b.startTime||b.endTime||'')||String(a.updatedAt||'').localeCompare(String(b.updatedAt||''))||a.id.localeCompare(b.id));
 }

 const links=row?JSON.parse(row.payload):{};
 const resolutions=(await request.json().catch(()=>({}))).resolutions||{};
 if(!resolutions||typeof resolutions!=='object'||Array.isArray(resolutions)||Object.entries(resolutions).some(([id,c])=>!id||id.length>160||!['local','notion'].includes(c)))return json({error:'解決方法が不正です。'},400);
 const updates=[],conflicts=[],newLinks={...links},now=new Date().toISOString();
 // プロパティ同期のリンク更新時に既存の作業記録同期メタデータを保持する
 const setLink=(id,entry)=>{const prevWork=newLinks[id]?.work;newLinks[id]=prevWork?{...entry,work:prevWork}:entry;};
 let remote,projectType='select';try{({items:remote,projectType}=await list(env));}catch(e){return json({error:e.message},502);}
 const remoteById=new Map(remote.map(x=>[x.id,x]));
 const original=workspace.tasks;let tasks=[...original],changed=false;
 const deleted=new Set(workspace.deletedTaskIds);
 const keys=Object.keys(canonical({title:'',status:'',due:'',priority:'',project:'',detail:'',completedAt:''}));
 const conflict=(id,title,reason,local,notion,fields=[])=>conflicts.push({id,title,reason,local:local?canonical(local):null,notion:notion?canonical(notion):null,fields});
 const adopt=(local,other)=>{
  if(local.status!==other.status)tasks=workspaceSetTaskStatus({...workspace,tasks},local.id,other.status,now.slice(0,10),()=>crypto.randomUUID()).tasks;
  const current=tasks.find(t=>t.id===local.id);if(!current)throw Error('タスクが見つかりません');
  const patched={...current,...canonical(other),completedAt:other.status==='done'?(other.completedAt||current.completedAt||now):'',updatedAt:now};
  tasks=tasks.map(t=>t.id===local.id?patched:t);changed=true;return patched;
 };
 const remove=id=>{tasks=tasks.filter(t=>t.id!==id);deleted.add(id);changed=true;};
 const patch=async(other,properties)=>{
  const fresh=await notion(env,'pages/'+other.notionId);
  if(fresh.in_trash||fresh.last_edited_time!==other.notionEdited)throw Error('Notionが同期中に変更されました。再同期してください。');
  await notion(env,'pages/'+other.notionId,'PATCH',properties);
 };
 const create=async(local)=>{
  const page=await notion(env,'pages','POST',{parent:{type:'data_source_id',data_source_id:env.NOTION_TASK_DATA_SOURCE_ID||TASK_DS},properties:props(local,projectType)});
  setLink(local.id,{page:page.id,local:fingerprint(local),remote:fingerprint(local)});
  updates.push(local.title+'：Notionへ追加');
 };
 try{
  for(const id of deleted){
   const other=remoteById.get(id),previous=links[id],choice=resolutions[id];
   if(!other){delete newLinks[id];continue;}
   if(previous&&previous.page!==other.notionId){conflict(id,other.title,'NotionページIDの不一致',null,other);continue;}
   if((!previous||previous.remote!==fingerprint(other))&&!choice){conflict(id,other.title,'削除済みタスクがNotion側で変更・存在しています',null,other);continue;}
   if(choice==='notion'){
    const restored=freshTask(other,now);tasks.push(restored);deleted.delete(id);changed=true;
    setLink(id,{page:other.notionId,local:fingerprint(restored),remote:fingerprint(other)});updates.push(other.title+'：Notionから復元');
   }else{await patch(other,{in_trash:true});delete newLinks[id];updates.push(other.title+'：Notion側もアーカイブ');}
  }
  for(const local of original){
   if(deleted.has(local.id))continue;
   if(local.status==='done'&&!links[local.id]&&!remoteById.has(local.id))continue;
   const other=remoteById.get(local.id),previous=links[local.id],choice=resolutions[local.id],lh=fingerprint(local);
   if(other&&previous&&previous.page!==other.notionId){conflict(local.id,local.title,'NotionページIDの不一致',local,other);continue;}
   if(!other){
    if(previous&&!choice){conflict(local.id,local.title,'Notion側に見つかりません',local,null);continue;}
    if(previous&&choice==='notion'){remove(local.id);delete newLinks[local.id];updates.push(local.title+'：Notion側の削除を採用');continue;}
    await create(local);continue;
   }
   const rh=fingerprint(other);
   if(!previous){
    if(lh!==rh&&!choice){conflict(local.id,local.title,'初回の内容が異なります',local,other);continue;}
    if(choice==='local'){await patch(other,{properties:props(local,projectType)});setLink(local.id,{page:other.notionId,local:lh,remote:lh});updates.push(local.title+'：ときの記録を採用');continue;}
    if(choice==='notion'){const next=adopt(local,other);setLink(local.id,{page:other.notionId,local:fingerprint(next),remote:rh});updates.push(local.title+'：Notionを採用');continue;}
    setLink(local.id,{page:other.notionId,local:lh,remote:rh});continue;
   }
   if(lh===rh){setLink(local.id,{page:other.notionId,local:lh,remote:rh});continue;}
   if(choice==='local'){await patch(other,{properties:props(local,projectType)});setLink(local.id,{page:other.notionId,local:lh,remote:lh});updates.push(local.title+'：ときの記録を採用');continue;}
   if(choice==='notion'){const next=adopt(local,other);setLink(local.id,{page:other.notionId,local:fingerprint(next),remote:rh});updates.push(local.title+'：Notionを採用');continue;}
   const lc=lh!==previous.local,rc=rh!==previous.remote;
   if(!lc&&!rc)continue;
   if(lc&&!rc){await patch(other,{properties:props(local,projectType)});setLink(local.id,{page:other.notionId,local:lh,remote:lh});updates.push(local.title+'：Notionへ反映');continue;}
   if(rc&&!lc){
    if(local.repeat&&['waiting','someday'].includes(other.status)){conflict(local.id,local.title,'ルーチンの待機状態は手動確認',local,other);continue;}
    const next=adopt(local,other);setLink(local.id,{page:other.notionId,local:fingerprint(next),remote:rh});updates.push(local.title+'：ときの記録へ反映');continue;
   }
   let baseLocal,baseRemote;
   try{baseLocal=JSON.parse(previous.local);baseRemote=JSON.parse(previous.remote);}catch{conflict(local.id,local.title,'同期履歴が不正です',local,other);continue;}
   const left=canonical(local),right=canonical(other);
   const fields=keys.filter(k=>left[k]!==baseLocal[k]&&right[k]!==baseRemote[k]&&left[k]!==right[k]);
   if(fields.length){conflict(local.id,local.title,'両方で同じ項目が変更されています',local,other,fields);continue;}
   const merged={...right};for(const key of keys)if(left[key]!==baseLocal[key])merged[key]=left[key];
   if(local.repeat&&['waiting','someday'].includes(merged.status)){conflict(local.id,local.title,'ルーチンの待機状態は手動確認',local,other);continue;}
   if(fingerprint(merged)!==rh)await patch(other,{properties:props(merged,projectType)});
   const next=adopt(local,merged);setLink(local.id,{page:other.notionId,local:fingerprint(next),remote:fingerprint(next)});
   updates.push(local.title+'：別項目の変更を自動統合');
  }
  for(const other of remote){
   if(deleted.has(other.id)||tasks.some(t=>t.id===other.id)||original.some(t=>t.id===other.id))continue;
   if(links[other.id]){
    if(!resolutions[other.id]){conflict(other.id,other.title,'ときの記録側で見つかりません',null,other);continue;}
    if(resolutions[other.id]==='local'){await patch(other,{in_trash:true});delete newLinks[other.id];deleted.add(other.id);changed=true;updates.push(other.title+'：Notion側をアーカイブ');continue;}
   }
   const added=freshTask(other,now);if(!added.title.trim())continue;
   tasks.push(added);changed=true;setLink(other.id,{page:other.notionId,local:fingerprint(added),remote:fingerprint(other)});
   updates.push(other.title+'：Notionから追加');
  }
  // 作業記録または関連リンクがある同期済みタスクのページ本文を反映（未変更タスクはスキップ、1回最大MAX_WORK_SYNC_PAGES件）
  const conflictIds=new Set(conflicts.map(c=>c.id));
  let syncedWorkPages=0,remainingWorkSyncCount=0;
  for(const task of tasks){
   if(deleted.has(task.id)||conflictIds.has(task.id))continue;
   const link=newLinks[task.id];
   if(!link?.page)continue;
   const taskRecords=recordsByTask.get(task.id)||[];
   if(!taskRecords.length&&!task.workUrl&&!link.work)continue;
   const nextDigest=JSON.stringify({summaryText:buildWorkSummaryText(task,taskRecords),logs:taskRecords.map(r=>({id:r.id,text:buildWorkLogText(r)}))});
   if(link.work?.digest===nextDigest)continue;
   if(syncedWorkPages>=MAX_WORK_SYNC_PAGES){remainingWorkSyncCount++;continue;}
   const result=await syncTaskWorkBody(env,link.page,task,taskRecords,link.work||{});
   newLinks[task.id]={...link,work:result.work};
   syncedWorkPages++;
   if(result.changed)updates.push(task.title+'：作業記録をNotionページ本文へ反映');
  }
  if(changed||deleted.size!==workspace.deletedTaskIds.length){
   const revised=workspaceValidate({...workspace,tasks,deletedTaskIds:[...deleted]});
   const next=validateCloudData({...state,sections:{...state.sections,'toki-workspace-v1':JSON.stringify(revised)}});
   const packed=JSON.stringify(next);
   if(new TextEncoder().encode(packed).length>1800000)throw Error('保存容量の上限です');
   const write=await env.DB.prepare('UPDATE app_state SET revision=revision+1,payload=?,updated_at=? WHERE owner=? AND revision=?').bind(packed,now,owner,stateRow.revision).run();
   if(write.meta?.changes!==1)return json({error:'他端末で更新されました。再同期してください。'},409);
  }
  const packed=JSON.stringify(newLinks);
  const saved=row?await env.DB.prepare('UPDATE app_state SET revision=revision+1,payload=?,updated_at=? WHERE owner=? AND revision=?').bind(packed,now,mapKey,row.revision).run():await env.DB.prepare('INSERT INTO app_state (owner,revision,payload,updated_at) VALUES (?,1,?,?) ON CONFLICT(owner) DO NOTHING').bind(mapKey,packed,now).run();
  if(saved.meta?.changes!==1)return json({error:'同期履歴を更新できませんでした。再同期してください。'},409);
  return json({updated:updates,conflicts,taskCount:tasks.length,changed:changed||deleted.size!==workspace.deletedTaskIds.length,remainingWorkSyncCount});
 }catch(e){return json({error:'同期を中断しました。途中までNotionに反映された可能性があります。再同期してください。 '+e.message},502);}
}
