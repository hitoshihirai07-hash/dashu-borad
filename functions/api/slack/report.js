import {verifySession} from '../../../src/server-auth.js';
import {SLACK_TEXT_LIMIT} from '../../../src/slack-report.js';
import {slackJson,slackMessage,slackBody} from '../../../src/slack-server.js';
import {validDate} from '../../../src/model.js';

const fail=(error,status)=>slackJson({error},status);
export async function onRequest({request,env}){
  if(!['GET','POST'].includes(request.method))return fail('許可されていない操作です。',405);
  if(request.method==='POST'&&request.headers.get('Origin')!==new URL(request.url).origin)return fail('送信元が一致しません。',403);
  try{
    if(!await verifySession(request,env))return fail('ログインし直してください。',401);
  }catch{return fail('ログイン設定を確認してください。',503);}
  const url=env.SLACK_WEBHOOK_URL?.trim(),channel=env.SLACK_CHANNEL_NAME?.trim();
  if(!/^https:\/\/hooks\.slack\.com\/services\/[\w-]+\/[\w-]+\/[\w-]+$/.test(url||'')||!channel||channel.length>100)
    return fail('Slackの送信先が未設定です。CloudflareでWebhookとチャンネル名を設定してください。',503);
  // Refuse stale confirmations after any change to the configured destination.
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(url+'\n'+channel));
  const destination=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  if(request.method==='GET')return slackJson({channel,destination});
  if(request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/json')return fail('JSONで送信してください。',415);
  let body;
  try{body=JSON.parse(await slackBody(request,16384));}catch{return fail('日報を読み取れません。',400);}
  if(body?.destination!==destination)return fail('送信先が変わりました。プレビューを開き直してください。',409);
  if(!validDate(body.day)||typeof body.text!=='string'||body.text.length>SLACK_TEXT_LIMIT||
      !body.text.startsWith('ときの記録｜日報 '+body.day+'\n')||body.confirmed!==true)
    return fail('日報の日付と内容を確認してください。',400);
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
  try{
    // workerd only supports manual or follow. Keep reports on the configured webhook.
    const result=await fetch(url,{method:'POST',redirect:'manual',signal:controller.signal,
      headers:{'Content-Type':'application/json; charset=utf-8'},body:JSON.stringify(slackMessage(body.text))});
    if(result.status>=300&&result.status<400)return fail('転送先への送信を停止しました。SlackのWebhook URLを確認してください。',502);
    if(result.status===429)return fail('送信回数の上限です。しばらく待ってください。',429);
    if(!result.ok||(await result.text()).trim()!=='ok')return fail('Slackが送信を受け付けませんでした。送信先を確認してください。',502);
    return slackJson({ok:true});
  }catch{return fail('送信結果を確認できません。再送前にSlackを確認してください。',502);}
  finally{clearTimeout(timeout);}
}
