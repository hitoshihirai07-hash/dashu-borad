import {verifySession} from '../../../src/server-auth.js';

const DEFAULT_SHEET_URL='https://docs.google.com/spreadsheets/d/1iVXIOmBlTsNsuNE1sJE1ASopWL_BVX7TOqR77YY9Ito/edit';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const validId=x=>typeof x==='string'&&/^[0-9a-zA-Z_-]{1,64}$/.test(x);
const safeUrl=x=>typeof x==='string'&&/^https:\/\/[^\s]+$/i.test(x)?x:'';
const validGasUrl=x=>{
 if(typeof x!=='string')return '';
 const trimmed=x.trim();
 return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/i.test(trimmed)?trimmed:'';
};
const validDay=x=>{
 if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return false;
 const [y,m,d]=x.split('-').map(Number);
 const dt=new Date(Date.UTC(y,m-1,d));
 return dt.getUTCFullYear()===y&&dt.getUTCMonth()===m-1&&dt.getUTCDate()===d;
};
const cleanText=(value,max)=>String(value??'').trim().slice(0,max);

async function parseGasResponse(res,fallbackError){
 const text=await res.text().catch(()=>'');
 let data={};
 try{data=text?JSON.parse(text):{};}catch{
  throw Error('スプレッドシート連携の応答形式が不正です。GASのデプロイ設定（アクセスできるユーザー：全員）を確認してください。');
 }
 if(!res.ok||data.ok===false){
  throw Error(data.error||('スプレッドシート連携エラー ('+res.status+'): '+fallbackError));
 }
 return data;
}

export async function onRequest({request,env}){
 if(!['GET','POST'].includes(request.method))return json({error:'GET・POSTのみ対応しています。'},405);
 if(request.method==='POST'&&request.headers.get('Origin')!==new URL(request.url).origin){
  return json({error:'別サイトからは更新できません。'},403);
 }
 if(!env.DB)return json({error:'認証用DBの設定がありません。'},503);
 let owner;try{owner=await verifySession(request,env);}catch{return json({error:'認証設定を確認してください。'},503);}
 if(!owner)return json({error:'ログインが必要です。'},401);

 const gasUrl=validGasUrl(env.SHEETS_BACKLOG_URL);
 const secret=typeof env.SHEETS_BACKLOG_SECRET==='string'?env.SHEETS_BACKLOG_SECRET.trim():'';
 if(!gasUrl||!secret){
  return json({error:'スプレッドシート連携の設定（SHEETS_BACKLOG_URL・SHEETS_BACKLOG_SECRET）を確認してください。'},503);
 }

 if(request.method==='POST'){
  let body;
  try{body=await request.json();}catch{return json({error:'更新内容の形式が不正です。'},400);}
  if(body?.action==='goalRead'||body?.action==='goalSync'){
   const payload={action:body.action,secret};
   if(body.action==='goalSync'){
    if(typeof body.version!=='string'||!body.version||!Array.isArray(body.changes)||!body.changes.length||
       body.changes.some(c=>!c||typeof c.id!=='string'||typeof c.name!=='string'||!Number.isInteger(c.row)))
      return json({error:'目標の同期内容を確認してください。'},400);
    payload.version=body.version;
    payload.changes=body.changes.map(({id,name,row,goal,done,oldName})=>row?{id,name,row,oldName}:{id,name,row,goal,done});
   }
   try{
    const response=await fetch(gasUrl,{method:'POST',headers:{'Content-Type':'application/json'},redirect:'follow',body:JSON.stringify(payload)});
    const data=await parseGasResponse(response,'目標を取得できませんでした。');
    if(data.ok!==true||typeof data.version!=='string'||!data.version||!Array.isArray(data.rows)||
       data.rows.some(r=>!r||!Number.isInteger(r.row)||r.row<2||typeof r.invalid!=='boolean'||
         ![r.id,r.name,r.goal,r.done,r.status].every(v=>typeof v==='string')))throw Error('GASの応答を確認してください。');
    return json({version:data.version,rows:data.rows.map(({id,name,goal,done,status,row,invalid})=>({id,name,goal,done,status,row,invalid}))});
   }catch(e){
    const reason=String(e.message);
    return json({error:reason.startsWith('シートが変更')?'シートが変更されました。再取得してください。':
     '目標の連携に失敗しました。GASの更新・接続設定・シートの見出しを確認し、再取得してください。'},502);
   }
  }
  const id=typeof body?.id==='string'?body.id.trim():'';
  const day=typeof body?.day==='string'?body.day.trim():'';
  if(!validId(id))return json({error:'候補IDが不正です。'},400);
  if(!validDay(day))return json({error:'実行日の形式が不正です。'},400);
  try{
   const res=await fetch(gasUrl,{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    redirect:'follow',
    body:JSON.stringify({secret,action:'promote',id,day,status:'進行中'})
   });
   const data=await parseGasResponse(res,'スプレッドシートを更新できませんでした。');
   return json({ok:true,id:data.id||id,status:data.status||'進行中',due:data.due||day});
  }catch(e){
   return json({error:e.message||'スプレッドシートを更新できませんでした。'},502);
  }
 }

 try{
  const endpoint=new URL(gasUrl);
  endpoint.searchParams.set('secret',secret);
  const res=await fetch(endpoint.toString(),{method:'GET',redirect:'follow'});
  const data=await parseGasResponse(res,'次回候補を取得できませんでした。');
  const sheetUrl=safeUrl(data.sheetUrl)||DEFAULT_SHEET_URL;
  const rows=Array.isArray(data.items)?data.items:[];
  const items=[];
  for(const row of rows){
   if(!row||typeof row!=='object')continue;
   const id=typeof row.id==='string'?row.id.trim():'';
   const title=cleanText(row.title,160);
   const status=cleanText(row.status,32);
   if(!validId(id)||!title||status!=='対応可能')continue;
   const prompt=String(row.prompt??'').trim();
   if(prompt.length>4000)throw Error('「'+title+'」のAIプロンプトが4000文字を超えています。スプレッドシートで短くしてください。');
   items.push({
    id,
    title,
    status,
    url:safeUrl(row.url)||sheetUrl,
    prompt,
    project:cleanText(row.project,80),
    role:cleanText(row.role,80),
    priority:cleanText(row.priority,20),
    memo:cleanText(row.memo,1000)
   });
   if(items.length>=1000)throw Error('候補が多いため取得を中断しました。スプレッドシート側で整理してください。');
  }
  return json({items,sheetUrl});
 }catch(e){
  return json({error:e.message||'次回候補を取得できません。'},502);
 }
}
