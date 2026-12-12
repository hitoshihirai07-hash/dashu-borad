import {validDate} from './model.js';
import {parseQuickTask,WORKSPACE_KEY} from './workspace-model.js';
import {validateCloudData} from './cloud-schema.js';
import {slackDayOffset,slackMinutes} from './slack-report.js';
import {slackClock} from './slack-queries.js';

export const taskUsage='使い方　/toki 追加 記事の下書き 明日 30分\n日付を省くと今日になります。時刻は 10:00、プロジェクトは #野球 のように指定できます。';

// Only the command and option tokens are normalized. Keep the title as entered.
export function parseSlackTask(input,today){
  if(/[\r\n\u0000]/.test(input))throw Error('タスクは1件ずつ入力してください。');
  let date='',startTime='',project='';
  const name=[],estimates=[];
  for(const token of input.trim().split(/\s+/u)){
    const value=token.normalize('NFKC');
    if(/^(今日|明日|未定|日付未定|\d{4}-\d{1,2}-\d{1,2})$/.test(value)){
      if(date)throw Error('日付は1つだけ指定してください。');
      date=value;
    }else if(/^\d{1,2}:\d{1,2}$/.test(value)){
      if(startTime)throw Error('開始時刻は1つだけ指定してください。');
      if(!/^([01]?\d|2[0-3]):[0-5]\d$/.test(value))throw Error('開始時刻は 09:30 の形式で指定してください。');
      startTime=value.padStart(5,'0');
    }else if(/^[+-]?\d+(?:\.\d+)?(?:分|時間)$/.test(value)){
      estimates.push(token);
    }else if(/^[#＃]/.test(token)){
      if(project||token.length<2||token.length>81)throw Error('プロジェクト名は1つ、80文字以内で指定してください。');
      project=token.slice(1);
    }else name.push(token);
  }
  const {title,minutes}=parseQuickTask([...name,...estimates].join(' '));
  if(!title)throw Error('タスク名を入力してください。');
  const due=!date||date==='今日'?today:date==='明日'?slackDayOffset(today,1):date.endsWith('未定')?'':date;
  if(due&&!validDate(due))throw Error('日付は実在する日を YYYY-MM-DD で指定してください。');
  if(startTime&&!due)throw Error('開始時刻を指定する場合は日付を決めてください。');
  return {title,due,startTime,estimateMinutes:minutes??null,project,status:'todo',priority:'normal',assignee:'self'};
}

async function taskId(requestId){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(requestId));
  return 'slack-'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}

export async function addSlackTask({db,owner,input,requestId,now}){
  let fields;
  try{fields=parseSlackTask(input,slackClock(now).day);}
  catch(e){return e.message+'\n'+taskUsage;}
  const id=await taskId(requestId),stamp=now.toISOString();
  const task={...fields,id,createdAt:stamp,updatedAt:stamp};
  // A single conditional write adds the task and records the append-only revision range.
  // On a racing update, always re-read the latest snapshot before trying again.
  for(let attempt=0;attempt<2;attempt++){
    const row=await db.prepare('SELECT revision,payload FROM app_state WHERE owner=?').bind(owner).first();
    if(!row)return '未登録です。ときの記録の「設定 → 端末間の同期」でクラウド利用を開始してください。';
    const state=JSON.parse(row.payload);
    const workspace=JSON.parse(state.sections[WORKSPACE_KEY]);
    if(workspace.tasks.some(t=>t.id===id)||workspace.deletedTaskIds?.includes(id))
      return 'このリクエストは処理済みです。重複登録はしていません。';
    if(workspace.tasks.length>=10000)return 'タスクが上限の1万件に達したため追加できません。';
    workspace.tasks.push(task);
    state.sections[WORKSPACE_KEY]=JSON.stringify(workspace);
    validateCloudData(state);
    const count=state.slackAppends?.revision===row.revision?state.slackAppends.count:0;
    state.slackAppends={revision:row.revision+1,count:count+1};
    const packed=JSON.stringify(state);
    if(new TextEncoder().encode(packed).length>1_800_000)return 'クラウド容量の上限を超えるため追加できません。';
    const result=await db.prepare('UPDATE app_state SET revision=revision+1,payload=?,updated_at=? WHERE owner=? AND revision=?')
      .bind(packed,stamp,owner,row.revision).run();
    if(result.meta?.changes===1){
      const info=[task.due||'日付未定',task.startTime,task.estimateMinutes&&slackMinutes(task.estimateMinutes),task.project&&'#'+task.project];
      return 'クラウドにタスクを追加しました。\n'+task.title+'\n'+info.filter(Boolean).join(' ・ ')+
        '\n手帳への反映は「設定 → 端末間の同期 → 接続・更新を確認」から行えます。';
    }
  }
  return '別の更新と重なり、追加できませんでした。少し待ってからもう一度お試しください。';
}
