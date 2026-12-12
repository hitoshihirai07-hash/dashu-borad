// Plain text only. The preview and the read-only Slack command share this report.
export const SLACK_TEXT_LIMIT=2800;
export function slackLabel(value,limit=80){
  const text=String(value||'').replace(/\s+/g,' ').trim();
  return text.length>limit?text.slice(0,limit-1).replace(/[\uD800-\uDBFF]$/,'')+'…':text;
}
export function slackMinutes(n){
  return n<60?n+'分':Math.floor(n/60)+'時間'+(n%60?n%60+'分':'');
}
export function slackDayOffset(day,offset){
  const d=new Date(day+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()+offset);
  return d.toISOString().slice(0,10);
}
export function slackTasks(workspace,start,end=start){
  return workspace.tasks.filter(t=>t.due>=start&&t.due<=end&&!t.skipped&&!['waiting','someday'].includes(t.status))
    .sort((a,b)=>a.due.localeCompare(b.due)||(a.startTime||'99').localeCompare(b.startTime||'99'));
}
export function slackList(rows,format,limit=10){
  if(!rows.length)return 'なし';
  const lines=rows.slice(0,limit).map(row=>'・'+format(row));
  if(rows.length>limit)lines.push('ほか'+(rows.length-limit)+'件');
  return lines.join('\n');
}
export function slackDailyText(workspace,records,day,{details=false,comment=''}={}){
  const tasks=slackTasks(workspace,day);
  const done=tasks.filter(t=>t.status==='done');
  const estimated=tasks.reduce((sum,t)=>sum+(t.estimateMinutes??0),0);
  const unknown=tasks.filter(t=>t.estimateMinutes==null).length;
  const ai=tasks.filter(t=>t.assignee==='ai');
  const byProject=new Map();
  let total=0;
  for(const r of records){
    if(r.deleted||r.date!==day)continue;
    total+=r.minutes;
    const name=r.project||'未分類';
    byProject.set(name,(byProject.get(name)||0)+r.minutes);
  }
  const lines=[
    'ときの記録｜日報 '+day,
    '作業実績 '+slackMinutes(total)+'　見積もり '+slackMinutes(estimated)+(unknown?'（未設定 '+unknown+'件）':''),
    '当日予定のタスク　完了 '+done.length+' / '+tasks.length+'件'+(tasks.length?'（'+Math.round(100*done.length/tasks.length)+'%）':'')+'　未完了 '+(tasks.length-done.length)+'件',
    'AI依頼　依頼中 '+ai.filter(t=>['requested','revision'].includes(t.aiState)).length+'件　確認待ち '+ai.filter(t=>t.aiState==='review').length+'件　確認済み '+ai.filter(t=>t.aiState==='done').length+'件'
  ];
  if(details){
    const tomorrow=slackTasks(workspace,slackDayOffset(day,1)).find(t=>t.status!=='done');
    lines.push('','完了したタスク',slackList(done,t=>slackLabel(t.title),8),
      '','プロジェクト別の作業時間',slackList([...byProject].sort((a,b)=>b[1]-a[1]),([name,n])=>slackLabel(name,60)+'　'+slackMinutes(n),8));
    if(tomorrow)lines.push('','翌日の最初の候補　'+slackLabel(tomorrow.title));
  }
  if(comment.trim())lines.push('','振り返り',comment.trim().slice(0,500));
  return lines.join('\n');
}
