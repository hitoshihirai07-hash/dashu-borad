import {slackDailyText,SLACK_TEXT_LIMIT} from './slack-report.js';

export async function openSlackReport({day,workspace,records,dialog,toast,online,fetcher=globalThis.fetch}){
  const form=dialog.querySelector('form'),{details,comment}=form.elements;
  const preview=dialog.querySelector('pre'),channel=dialog.querySelector('[data-slack-channel]');
  const status=dialog.querySelector('[role="status"]'),send=dialog.querySelector('[type="submit"]');
  const cancel=dialog.querySelector('[data-close]');
  let destination='',sending=false;
  const current=()=>dialog.open&&form.onsubmit===submit;
  const update=()=>{
    preview.textContent=slackDailyText(workspace,records,day,{details:details.checked,comment:comment.value});
    send.disabled=!destination||sending||preview.textContent.length>SLACK_TEXT_LIMIT;
  };
  async function submit(event){
    event.preventDefault();
    if(!current()||!destination||sending||send.disabled)return;
    sending=true;
    send.disabled=cancel.disabled=details.disabled=comment.disabled=true;
    status.textContent='送信中です…';
    try{
      const response=await fetcher('/api/slack/report',{method:'POST',credentials:'same-origin',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({day,text:preview.textContent,destination,confirmed:true})});
      const result=await response.json();
      if(!current())return;
      if(!response.ok||!result.ok){
        status.textContent=result.error||'送信できませんでした。送信先を確認してください。';
        if(response.status===409)destination='';
        return;
      }
      dialog.close();
      toast('Slackに日報を送信しました。');
    }catch{
      if(current())status.textContent='送信結果が不明です。再送前にSlackを確認してください。';
    }finally{
      sending=false;
      if(current()){
        cancel.disabled=details.disabled=comment.disabled=false;
        update();
      }
    }
  }
  form.reset();
  details.disabled=comment.disabled=cancel.disabled=false;
  form.onsubmit=submit;
  form.oninput=update;
  dialog.oncancel=e=>{if(sending)e.preventDefault();};
  channel.textContent=online?'送信先を確認中…':'プレビューのみ';
  status.textContent=online?'':'送信にはCloudflareの公開版にログインしてください。';
  update();
  dialog.showModal();
  if(!online)return;
  try{
    const response=await fetcher('/api/slack/report',{credentials:'same-origin',cache:'no-store'});
    const result=await response.json();
    if(!current())return;
    if(!response.ok||!result.channel||!result.destination){
      channel.textContent='送信先を確認できません';
      status.textContent=result.error||'Slackの設定を確認してください。';
      return;
    }
    destination=result.destination;
    channel.textContent='送信先　'+result.channel;
    update();
  }catch{
    if(!current())return;
    channel.textContent='送信先を確認できません';
    status.textContent='通信状態とSlackの設定を確認して、開き直してください。';
  }
}
