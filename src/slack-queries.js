import {dailyWorkForecast,projectTaskStats} from './workspace-model.js';
import {slackDailyText,slackDayOffset,slackLabel,slackList,slackMinutes,slackTasks} from './slack-report.js';

export const slackHelp='ときの記録｜/toki の使い方\n/toki 追加 記事の下書き 明日 30分　タスクを追加\n/toki　今日の状況\n/toki 日報　今日の集計\n/toki 昨日　昨日の日報\n/toki 予定　今日の予定\n/toki 今日　今日の予定とタスク\n/toki 明日　明日の予定とタスク\n/toki 残り　作業時間と終了予測\n/toki AI　未確認の依頼\n/toki 週間　今週の実績\n/toki 目標　プロジェクトの進捗\n/toki 期限　期限切れタスク';
export function slackClock(date){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date);
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
  return {day:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute,minutes:Number(p.hour)*60+Number(p.minute)};
}

export function slackQuery(command,ws,records,now){
  const {day,minutes}=slackClock(now);
  const active=t=>!t.skipped&&['todo','doing'].includes(t.status);
  const range=t=>t.time?t.time+(t.endTime?'〜'+t.endTime:''):t.allDay?'終日':'時刻未定';
  const title=t=>slackLabel(t.title);
  if(command==='日報'||command==='昨日')return slackDailyText(ws,records,command==='昨日'?slackDayOffset(day,-1):day,{details:true});
  if(['今日','明日','予定'].includes(command)){
    const date=command==='明日'?slackDayOffset(day,1):day;
    const events=ws.events.filter(e=>e.date===date).sort((a,b)=>a.time.localeCompare(b.time));
    let text=date+' の予定\n'+slackList(events,e=>range(e)+' '+title(e)+(e.status==='done'?'（完了）':''));
    if(command!=='予定'){
      const tasks=slackTasks(ws,date).filter(active);
      text+='\n\n未完了タスク '+tasks.length+'件\n'+slackList(tasks,t=>(t.startTime?t.startTime+' ':'')+(t.assignee==='ai'?'[AI] ':'')+title(t)+(t.estimateMinutes?' '+slackMinutes(t.estimateMinutes):''));
    }
    return text;
  }
  if(command===''||command==='残り'){
    const f=dailyWorkForecast(ws,records,day,minutes);
    const tasks=slackTasks(ws,day).filter(active);
    const lines=[day+' の作業状況','未完了 '+tasks.length+'件　見積もり '+slackMinutes(f.estimated)];
    if(!command){
      const doing=tasks.filter(t=>t.status==='doing'&&t.assignee==='self');
      if(doing.length)lines.push('今日の進行中タスク',slackList(doing,title,5));
    }
    if(f.finish!==null){
      const days=Math.floor(f.finish/1440);
      const time=[Math.floor(f.finish/60)%24,f.finish%60].map(v=>String(v).padStart(2,'0')).join(':');
      lines.push('残り作業 '+slackMinutes(f.remaining)+'　終了予測 '+(days===0?'':days===1?'翌日 ':days+'日後 ')+time);
      if(f.blocked)lines.push('予定・休憩 '+slackMinutes(f.blocked)+'を加算');
    }else lines.push(tasks.length?'終了予測は未算出です。':'残り作業なし');
    if(f.missing||f.exhausted)lines.push('予測外　見積もり未設定 '+f.missing+'件、見積もり到達 '+f.exhausted+'件');
    if(f.nextEvent)lines.push('次の予定 '+f.nextEvent.time+' '+title(f.nextEvent));
    lines.push('AI確認待ち '+ws.tasks.filter(t=>t.status!=='done'&&t.assignee==='ai'&&t.aiState==='review').length+'件');
    lines.push('端末で計測中の時間は含みません。');
    return lines.join('\n');
  }
  if(command==='ai'){
    const names={requested:'依頼中',revision:'修正依頼中',review:'確認待ち'};
    const items=ws.tasks.filter(t=>t.assignee==='ai'&&t.status!=='done'&&names[t.aiState]);
    return 'AI依頼 '+items.length+'件\n'+slackList(items,t=>names[t.aiState]+'　'+title(t),20);
  }
  if(command==='期限'){
    const items=ws.tasks.filter(t=>active(t)&&t.due&&t.due<day).sort((a,b)=>a.due.localeCompare(b.due));
    return '期限切れ '+items.length+'件\n'+slackList(items,t=>t.due+' '+title(t),20);
  }
  if(command==='週間'){
    const start=slackDayOffset(day,-((new Date(day+'T00:00:00Z').getUTCDay()+6)%7));
    const tasks=slackTasks(ws,start,day);
    const minutes=records.filter(r=>!r.deleted&&r.date>=start&&r.date<=day).reduce((n,r)=>n+r.minutes,0);
    return '今週の実績 '+start+'〜'+day+'\n作業時間 '+slackMinutes(minutes)+'\n期間内に予定したタスク　完了 '+tasks.filter(t=>t.status==='done').length+' / '+tasks.length+'件';
  }
  if(command==='目標'){
    const projects=ws.projects.filter(p=>!ws.hiddenProjects.includes(p.title));
    return 'プロジェクト別のタスク進捗\n'+slackList(projects,p=>{
      const stats=projectTaskStats(ws,p.title);
      return title(p)+'　'+stats.done+' / '+stats.total+'件'+(p.goal?'　目標 '+slackLabel(p.goal,70):'');
    },12);
  }
  return slackHelp;
}
