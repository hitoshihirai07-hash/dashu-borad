import {SLACK_TEXT_LIMIT} from './slack-report.js';

export function slackJson(data,status=200){
  return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
export function slackMessage(text){
  // Never turn user-provided text into Slack mentions, links or formatting.
  const plain=text.length>SLACK_TEXT_LIMIT?text.slice(0,SLACK_TEXT_LIMIT-1).replace(/[\uD800-\uDBFF]$/,'')+'…':text;
  return {text:plain.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),
    mrkdwn:false,unfurl_links:false,unfurl_media:false,
    blocks:[{type:'section',text:{type:'plain_text',text:plain,emoji:false}}]};
}
export async function slackBody(request,limit){
  if(Number(request.headers.get('Content-Length'))>limit||!request.body)return null;
  const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
  let bytes=0,body='';
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)return body+decoder.decode();
      bytes+=value.byteLength;
      if(bytes>limit){await reader.cancel();return null;}
      body+=decoder.decode(value,{stream:true});
    }
  }catch{return null;}
}
