import {addSlackTask,taskUsage} from '../../../src/slack-tasks.js';
import {KEY,validate} from '../../../src/model.js';
import {WORKSPACE_KEY,workspaceValidate} from '../../../src/workspace-model.js';
import {slackBody,slackJson,slackMessage} from '../../../src/slack-server.js';
import {slackClock,slackQuery,slackHelp} from '../../../src/slack-queries.js';

const privateReply=text=>slackJson({response_type:'ephemeral',...slackMessage(text)});
async function verifySlack(request,raw,secret){
  const stamp=request.headers.get('X-Slack-Request-Timestamp')||'';
  const sig=request.headers.get('X-Slack-Signature')||'';
  if(!/^\d{10}$/.test(stamp)||Math.abs(Date.now()/1000-Number(stamp))>300||!/^v0=[a-f0-9]{64}$/.test(sig))return false;
  const enc=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const bytes=Uint8Array.from(sig.slice(3).match(/../g),pair=>parseInt(pair,16));
  return crypto.subtle.verify('HMAC',key,bytes,enc.encode('v0:'+stamp+':'+raw));
}
export async function onRequest({request,env}){
  const denied=()=>slackJson({error:'Forbidden'},403);
  if(request.method!=='POST')return slackJson({error:'Method not allowed'},405);
  if(request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/x-www-form-urlencoded')return denied();
  const secret=env.SLACK_SIGNING_SECRET?.trim(),team=env.SLACK_TEAM_ID?.trim(),user=env.SLACK_USER_ID?.trim();
  if(!secret||!team||!user)return denied();
  const raw=await slackBody(request,16384);
  if(!raw||!await verifySlack(request,raw,secret))return denied();
  const form=new URLSearchParams(raw);
  if(form.get('command')!=='/toki'||form.get('team_id')!==team||form.get('user_id')!==user)return denied();
  const input=(form.get('text')||'').trim();
  const command=input.normalize('NFKC').toLowerCase();
  const add=input.match(/^(?:追加|add)(?:\s+([\s\S]*))?$/i);
  if(add&&!add[1])return privateReply(taskUsage);
  if(['help','ヘルプ','?'].includes(command))return privateReply(slackHelp);
  const owner=env.OWNER_EMAIL?.trim().toLowerCase();
  if(!owner||!env.DB)return privateReply('ときの記録のクラウド設定を確認してください。');
  if(add){
    const requestId=form.get('trigger_id')||request.headers.get('X-Slack-Signature');
    try{
      return privateReply(await addSlackTask({db:env.DB,owner,input:add[1],requestId,now:new Date()}));
    }catch{return privateReply('登録結果を確認できません。再登録前に手帳や /toki 今日 で確認してください。');}
  }
  try{
    const row=await env.DB.prepare('SELECT payload,updated_at FROM app_state WHERE owner=?').bind(owner).first();
    if(!row)return privateReply('同期データがありません。ときの記録の設定でクラウドに同期してください。');
    const sections=JSON.parse(row.payload).sections;
    const ws=workspaceValidate(JSON.parse(sections[WORKSPACE_KEY]));
    const {records}=validate(JSON.parse(sections[KEY]));
    const last=row.updated_at?slackClock(new Date(row.updated_at)):null;
    const stamp=last?'最終同期 '+last.day+' '+last.time+'（日本時間）':'クラウド保存分（日本時間）';
    return privateReply(stamp+'\n'+slackQuery(command,ws,records,new Date()));
  }catch{return privateReply('同期データを読み込めません。ときの記録の設定で同期状況を確認してください。');}
}
