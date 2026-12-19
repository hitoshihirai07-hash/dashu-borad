import {KEY, localDate, uid, fresh, validate, revise, planMerge, resolveMerge, periodRange, shiftDate, activeRecords, inRange, groups, validDate, FIELD_PRESETS, byField, projectCount, recentRecordPresets} from './model.js';
import {createLifeLog} from './life-log.js';
import {openSlackReport} from './slack-ui.js';
import {createWorkspace} from './workspace.js';
import {createCloudSync} from './cloud-sync.js';
import {validateCloudData} from './cloud-schema.js';
import {createNotionUI} from './notion-ui.js';
import {createBaseball} from './baseball.js';
import {createDiary} from './diary.js';
let appUnlocked=location.protocol==='file:';
const $=s=>document.querySelector(s);
const escapeHTML=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths={copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 3"/>',home:'<path d="m3 10 9-7 9 7v10H15v-6H9v6H3z"/>',list:'<path d="M8 5h12M8 12h12M8 19h12M3 5h.1M3 12h.1M3 19h.1"/>',share:'<circle cx="18" cy="5" r="3"/><circle cx="5" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8 10 7-4M8 14l7 4"/>',save:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 3v6h8V3M8 21v-7h8v7"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18M7 14h2m3 0h2m3 0h.1M7 17h2m3 0h2"/>',grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',plus:'<path d="M12 5v14M5 12h14"/>',left:'<path d="m14 6-6 6 6 6"/>',right:'<path d="m10 6 6 6-6 6"/>',close:'<path d="m6 6 12 12M6 18 18 6"/>',file:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>',edit:'<path d="m15 4 5 5M4 20l5-1L21 7a2 2 0 0 0-5-5L4 14z"/>',trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',restore:'<path d="M4 10a8 8 0 1 1 1 8M4 4v6h6"/>',download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',upload:'<path d="M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5"/>',search:'<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>'};
paths.message='<path d="M4 4h16v13H9l-5 4zM8 9h8M8 12h5"/>';
const icon=name=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]||paths.file}</svg>`;
const hydrateIcons=()=>document.querySelectorAll('[data-icon]').forEach(el=>{el.outerHTML=icon(el.dataset.icon)});
const colors=['#327655','#76a68a','#aecbb3','#bb9d65','#709da0','#927fa2','#a77467','#78935f'];
const timeText=m=>m%60?`${Math.floor(m/60)?Math.floor(m/60)+'時間':''}${m%60}分`:`${m/60}時間`;
let storageError='',data=fresh(),mode='week',anchor=localDate(),view='dashboard',query='',activityFilter='',showDeleted=false,page=1,editing=null,deleting=null,mergePlan=null,mergeSnapshot='',toastTimer;
try{const raw=localStorage.getItem(KEY);if(raw)data=validate(JSON.parse(raw));}catch{storageError='端末内の記録を読み込めません。既存データを保護するため保存を停止しています。データ共有から救出ファイルを書き出してください。';}

let selectedField='all',breakdownKey='project',inputDefaults={field:'プロ野球',projects:{}};
try{const stored=JSON.parse(localStorage.getItem('toki-input-defaults-v2'));if(stored&&Object.hasOwn(FIELD_PRESETS,stored.field)&&stored.projects&&typeof stored.projects==='object')inputDefaults=stored;}catch{}
function fieldTabs(){return `<div class="segmented field-tabs" role="group" aria-label="分野で表示切替">${[['all','全体'],['プロ野球','プロ野球']].map(([value,label])=>`<button data-field="${value}" class="${selectedField===value?'active':''}" aria-pressed="${selectedField===value}">${label}</button>`).join('')}</div>`;}
const WORK_TIMER_KEY='toki-active-work-v1';
let workTimerState=null,workTimerInterval=null,pendingTimerFinish=false,pendingCompletionTimer=null;
const clockText=(d=new Date())=>`${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
const parseClockMinutes=v=>/^([01]\d|2[0-3]):[0-5]\d$/.test(v||'')?Number(v.slice(0,2))*60+Number(v.slice(3)):null;
const elapsedTimerMs=(s,now=Date.now())=>!s?0:(Number(s.accumulatedMs)||0)+(s.paused||!s.resumedAt?0:Math.max(0,now-s.resumedAt));
const formatTimerClock=ms=>{const sec=Math.max(0,Math.floor(ms/1000)),h=Math.floor(sec/3600),m=Math.floor((sec%3600)/60),s=sec%60;return h>0?`${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`:`${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;};
function loadWorkTimer(){
  try{
    const raw=localStorage.getItem(WORK_TIMER_KEY);if(!raw)return null;
    const parsed=JSON.parse(raw);
    if(!parsed||typeof parsed.taskId!=='string'||!parsed.taskId||!validDate(parsed.startedDate))return null;
    return {
      taskId:parsed.taskId,title:String(parsed.title||''),project:String(parsed.project||''),
      startedDate:parsed.startedDate,startTime:parseClockMinutes(parsed.startTime)!==null?parsed.startTime:'',
      accumulatedMs:Math.max(0,Number(parsed.accumulatedMs)||0),
      resumedAt:Number.isFinite(parsed.resumedAt)?parsed.resumedAt:null,paused:!!parsed.paused
    };
  }catch{return null;}
}
function saveWorkTimer(next){
  workTimerState=next;
  try{
    if(next)localStorage.setItem(WORK_TIMER_KEY,JSON.stringify(next));
    else if(typeof localStorage.removeItem==='function')localStorage.removeItem(WORK_TIMER_KEY);
    else localStorage.setItem(WORK_TIMER_KEY,'');
  }catch{/* ローカル保存不可時はメモリ上のみ維持 */}
  syncTimerTicker();renderWorkTimerBar();
}
function syncTimerTicker(){
  if(workTimerInterval&&typeof clearInterval==='function'){clearInterval(workTimerInterval);workTimerInterval=null;}
  if(workTimerState&&!workTimerState.paused&&typeof setInterval==='function'){
    workTimerInterval=setInterval(()=>{
      const node=$('#work-timer-elapsed');
      if(node&&workTimerState)node.textContent=formatTimerClock(elapsedTimerMs(workTimerState));
    },1000);
  }
}
function renderWorkTimerBar(){
  const bar=$('#work-timer-bar');if(!bar)return;
  if(!workTimerState){bar.hidden=true;bar.innerHTML='';return;}
  const task=workspace.get().tasks.find(t=>t.id===workTimerState.taskId);
  const title=task?.title||workTimerState.title||'作業中';
  bar.hidden=false;
  bar.innerHTML=`<div class="work-timer-inner"><div class="work-timer-info"><span class="work-timer-badge ${workTimerState.paused?'is-paused':''}">${workTimerState.paused?'一時停止中':'計測中'}</span><button type="button" class="text-button work-timer-title" data-workspace-select-task="${escapeHTML(workTimerState.taskId)}">${escapeHTML(title)}</button><span class="work-timer-meta">開始 ${escapeHTML(workTimerState.startTime||'--:--')} ・ <strong id="work-timer-elapsed">${formatTimerClock(elapsedTimerMs(workTimerState))}</strong></span></div><div class="work-timer-actions">${workTimerState.paused?'<button type="button" class="button secondary" data-work-timer="resume">再開</button>':'<button type="button" class="button secondary" data-work-timer="pause">一時停止</button>'}<button type="button" class="button primary" data-work-timer="finish">作業を終了</button><button type="button" class="text-button" data-work-timer="discard">破棄</button></div></div>`;
}
function startWorkTimer(taskId){
  const task=workspace.get().tasks.find(t=>t.id===taskId);
  if(!task)throw Error('タスクが見つかりません。');
  if(workTimerState&&workTimerState.taskId!==taskId)throw Error('別のタスクを計測中です。先に現在の作業を終了または破棄してください。');
  if(workTimerState&&workTimerState.taskId===taskId){
    if(workTimerState.paused)resumeWorkTimer();
    return;
  }
  if(task.status==='todo')workspace.startTaskWork(task.id);
  saveWorkTimer({taskId:task.id,title:task.title,project:task.project||'',startedDate:localDate(),startTime:clockText(),accumulatedMs:0,resumedAt:Date.now(),paused:false});
  render();toast(`「${task.title}」の作業を開始しました。`);
}
function pauseWorkTimer(){
  if(!workTimerState||workTimerState.paused)return;
  saveWorkTimer({...workTimerState,accumulatedMs:elapsedTimerMs(workTimerState),resumedAt:null,paused:true});
  render();toast('作業計測を一時停止しました。');
}
function resumeWorkTimer(){
  if(!workTimerState||!workTimerState.paused)return;
  saveWorkTimer({...workTimerState,resumedAt:Date.now(),paused:false});
  render();toast('作業計測を再開しました。');
}
function finishWorkTimer(outcome){
  if(!workTimerState)return;
  const elapsed=elapsedTimerMs(workTimerState);
  if(!workTimerState.paused){
    saveWorkTimer({...workTimerState,accumulatedMs:elapsed,resumedAt:null,paused:true});
    // Cancelling the record dialog leaves the timer paused and ready to resume.
    if(view==='calendar')render();
  }
  const s=workTimerState,task=workspace.get().tasks.find(t=>t.id===s.taskId);
  const minutes=Math.max(1,Math.min(1440,Math.round(elapsed/60000)));
  openRecord('',{
    date:s.startedDate,project:task?.project||s.project,taskId:task?.id||'',
    activity:(task?.title||s.title||'').slice(0,80),minutes,
    startTime:s.startTime,endTime:clockText(),
    outcome:outcome==='done'||task?.status==='done'?'done':'continue',fromTimer:true
  });
}
function discardWorkTimer(){
  if(!workTimerState)return;
  if(typeof confirm==='function'&&!confirm('計測中の作業時間を破棄しますか？タスク自体は削除されません。'))return;
  saveWorkTimer(null);pendingTimerFinish=false;render();toast('計測を破棄しました。');
}
const workTimerApi={get:()=>workTimerState,elapsedMs:now=>elapsedTimerMs(workTimerState,now),start:startWorkTimer,pause:pauseWorkTimer,resume:resumeWorkTimer,finish:finishWorkTimer,discard:discardWorkTimer};
function updateRecordAiHint(){
  const f=$('#record-form'),id=f?.elements?.taskId?.value,task=workspace.get().tasks.find(t=>t.id===id),hint=$('#record-ai-note');
  if(hint)hint.hidden=task?.assignee!=='ai';
  const wrap=$('#record-outcome-wrap'),outcomeField=f?.elements?.outcome,outcomeHint=$('#record-outcome-hint');
  if(wrap){
    wrap.hidden=!id;
    if(id&&outcomeField&&!outcomeField.value&&!editing)outcomeField.value=task?.status==='done'?'done':'continue';
    if(outcomeHint)outcomeHint.textContent=task?.status==='done'?'このタスクはすでに完了しています。作業記録を追加保存します。':'「作業終了して継続」を選ぶと、タスクは未完了のまま今回の記録だけ保存します。';
  }
}
function updateTaskCandidates(taskId=''){const f=$('#record-form');if(!f?.elements?.taskId)return;const project=f.elements.project.value;const items=workspace.get().tasks.filter(t=>project?(t.project===project||t.id===taskId):(t.status!=='done'||t.id===taskId));f.elements.taskId.innerHTML='<option value="">タスク指定なし</option>'+items.map(t=>`<option value="${escapeHTML(t.id)}" ${t.id===taskId?'selected':''}>${escapeHTML(t.title)}${t.status==='done'?'【完了】':''}${t.project?'（'+escapeHTML(t.project)+'）':''}</option>`).join('');f.elements.taskId.value=items.some(t=>t.id===taskId)?taskId:'';updateRecordAiHint();}
function updateCandidates(project){
  const f=$('#record-form'),field=f.elements.field.value,preset=FIELD_PRESETS[field]||FIELD_PRESETS['その他'];
  const records=byField(activeRecords(data),field);
  const hidden=new Set(workspace.get().hiddenProjects);const projects=[...new Set([...preset.projects,...records.map(r=>r.project),...workspace.get().projects.map(p=>p.title),...(project?[project]:[])])].filter(p=>!hidden.has(p)||p===project);
  f.elements.project.innerHTML=projects.map(p=>`<option value="${escapeHTML(p)}">${escapeHTML(p)}</option>`).join('')+'<option value="__custom__">＋ 新しいプロジェクト</option>';
  f.elements.project.value=projects.includes(project)?project:projects[0];
  $('#custom-project-label').hidden=true;f.elements.customProject.required=false;f.elements.customProject.value='';
  updateTaskCandidates();
  $('#activities').innerHTML=[...new Set([...preset.activities,...records.map(r=>r.activity)])].map(a=>`<option value="${escapeHTML(a)}">`).join('');
}
function rememberInput(field,project){if(!Object.hasOwn(FIELD_PRESETS,field))return;inputDefaults={field,projects:{...inputDefaults.projects,[field]:project}};try{syncedStorage.setItem('toki-input-defaults-v2',JSON.stringify(inputDefaults));}catch{}}
let savedSnapshot=JSON.stringify(data);
const syncedStorage={getItem:key=>localStorage.getItem(key),setItem:(key,value)=>cloud.setItem(key,value)};
const lifeLog=createLifeLog({storage:syncedStorage,render,toast,download,icon,escapeHTML,getTimeRecords:()=>data.records});
const workspace=createWorkspace({storage:syncedStorage,render,toast,download,icon,escapeHTML,getTimeRecords:()=>data.records,uid,localDate,startRecord:options=>openRecord('',options),onTaskCompleted:promptCompletedTask,workTimer:workTimerApi});
workTimerState=loadWorkTimer();
// Update only the forecast so an open planner card or form keeps its focus.
function refreshPlannerClock(){
  if(appUnlocked&&view==='calendar'&&!document.hidden)workspace.refreshForecast();
}
if(typeof setInterval==='function')setInterval(refreshPlannerClock,30000);
document.addEventListener('visibilitychange',refreshPlannerClock);

function promptCompletedTask({taskId,title}){
  const dialog=$('#task-completion-dialog');if(!dialog)return;
  pendingCompletionTimer=null;
  if(workTimerState&&workTimerState.taskId===taskId){
    const elapsed=elapsedTimerMs(workTimerState);
    pendingCompletionTimer={date:workTimerState.startedDate,startTime:workTimerState.startTime,endTime:clockText(),minutes:Math.max(1,Math.min(1440,Math.round(elapsed/60000)))};
    if(!workTimerState.paused)saveWorkTimer({...workTimerState,accumulatedMs:elapsed,resumedAt:null,paused:true});
  }
  const total=activeRecords(data).filter(r=>r.taskId===taskId).reduce((n,r)=>n+r.minutes,0);
  $('#task-completion-title').textContent=title;
  $('#task-completion-existing').textContent=(pendingCompletionTimer?`計測中だった時間：${timeText(pendingCompletionTimer.minutes)}。`:'')+(total>0?`これまでの累計：${timeText(total)}。必要なら記録できます。`:'');
  dialog.dataset.taskId=taskId;dialog.showModal();
}
$('#task-record-no').addEventListener('click',()=>{
  const dialog=$('#task-completion-dialog'),taskId=dialog.dataset.taskId;
  dialog.close();
  if(workTimerState&&workTimerState.taskId===taskId)saveWorkTimer(null);
  pendingCompletionTimer=null;
});
$('#task-record-yes').addEventListener('click',()=>{
  const dialog=$('#task-completion-dialog'),taskId=dialog.dataset.taskId;dialog.close();
  const task=workspace.get().tasks.find(t=>t.id===taskId);
  if(!task){pendingCompletionTimer=null;toast('完了したタスクが見つかりません。');return;}
  const timerInfo=pendingCompletionTimer;pendingCompletionTimer=null;
  openRecord('',{project:task.project,taskId:task.id,activity:task.title.slice(0,80),outcome:'done',...(timerInfo?{...timerInfo,fromTimer:true}:{})});
});
const notion=createNotionUI({escapeHTML,render,toast,cloud:{prepareNotionSync:()=>cloud.prepareNotionSync(),refresh:()=>cloud.refresh()},workspace});
const baseball=createBaseball({escapeHTML,render,toast});
const diary=createDiary({escapeHTML,render,toast,icon,getTimeRecords:()=>data.records,lifeLog,workspace,startRecord:options=>openRecord('',options),localDate,validDate,shiftDate});
 const cloud=createCloudSync({storage:(()=>{try{return localStorage;}catch{return {getItem(){throw Error('端末保存を利用できません。');},setItem(){throw Error('端末保存を利用できません。');},removeItem(){}};}})(),download,backupDecorator:async snapshot=>{
  if(location.protocol==='file:'){
    toast('オフライン版では試合管理のD1データを取得できません。端末の記録のみ保存しました。');
    return {...snapshot,exportedAt:new Date().toISOString(),backupNote:'オフライン版のため試合管理のD1データは含みません。'};
  }
  const response=await fetch('/api/baseball/archive',{credentials:'same-origin',cache:'no-store'});
  const baseballArchive=await response.json().catch(()=>({}));
  if(!response.ok||baseballArchive.format!=='toki-baseball-archive-v1')throw Error(baseballArchive.error||'試合管理を取得できなかったため、全データのバックアップを中止しました。');
  return {format:'toki-complete-backup-v2',version:2,exportedAt:new Date().toISOString(),cloud:snapshot,baseball:baseballArchive};
},onApply(){
  try{const raw=localStorage.getItem(KEY);data=raw?validate(JSON.parse(raw)):fresh();savedSnapshot=JSON.stringify(data);storageError='';}
  catch{storageError='クラウドから取得した時間記録を確認できません。書き込みを停止しました。';}
  try{const v=JSON.parse(localStorage.getItem('toki-input-defaults-v2'));if(v&&v.projects)inputDefaults=v;}catch{}
  lifeLog.onStorage({key:null});workspace.reload();render();
},onUnauthorized(){showAuth();},onStatus(){const badge=$('#save-status');if(badge){const state=cloud.status(),labels={loading:'接続中',local:'端末保存',setup:'初回設定',choose:'確認待ち',ready:'同期済み',unchecked:'端末保存',dirty:'端末保存済み',conflict:'競合あり',error:'同期エラー'};badge.textContent=labels[state]||state;badge.dataset.cloudStatus=state;}
  const box=$('#cloud-panel-container');if(box)box.innerHTML=cloud.panel();
}});
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,5000);}
function persist(next){
  if(storageError)throw Error(storageError);
  const checked=validate(next);
  try{const raw=localStorage.getItem(KEY);const current=raw?JSON.stringify(validate(JSON.parse(raw))):JSON.stringify(fresh());if(current!==savedSnapshot){data=raw?validate(JSON.parse(raw)):fresh();savedSnapshot=JSON.stringify(data);render();throw Error('別のタブで記録が更新されました。内容を確認して、もう一度操作してください。');}cloud.setItem(KEY,JSON.stringify(checked));}catch(err){if(err.message.includes('別のタブ')||err.message.includes('クラウド'))throw err;throw Error('端末に保存できません。空き容量やブラウザーの保存設定を確認してください。入力内容は閉じずに残しています。');}
  data=checked;savedSnapshot=JSON.stringify(data);if(!cloud.isRemote())$('#save-status').textContent='端末に保存済み';render();
}
function heading(title,subtitle,add=true){return `<header class="page-heading"><div><h1>${title}</h1><p>${subtitle}</p></div>${add?`<button class="button primary" data-action="add">${icon('plus')}時間を記録</button>`:''}</header>`;}
function emptyTable(message='まだ記録がありません'){return `<div class="empty-state">${icon('file')}<p>${message}</p><small>「時間を記録」から、はじめてみましょう。</small></div>`;}
function recordNoteSummary(r){
  const parts=[];
  if(r.note)parts.push(escapeHTML(r.note));
  if(r.issues)parts.push(`<div class="record-sub-note"><strong>気づき・課題：</strong>${escapeHTML(r.issues)}</div>`);
  if(r.nextAction)parts.push(`<div class="record-sub-note"><strong>次回：</strong>${escapeHTML(r.nextAction)}</div>`);
  return parts.length?parts.join(''):'—';
}
function recordTable(records){return `<div class="table-wrap"><table><thead><tr><th scope="col">日付</th><th scope="col">活動</th><th scope="col">時間</th><th scope="col" class="note-heading">メモ</th><th scope="col"><span class="visually-hidden">操作</span></th></tr></thead><tbody>${records.map(r=>`<tr><td class="record-date">${r.date.replaceAll('-','/')}${r.startTime||r.endTime?`<div class="record-clock">${escapeHTML(r.startTime||'')}${r.startTime&&r.endTime?'〜':''}${escapeHTML(r.endTime||'')}</div>`:''}</td><td><div class="record-activity"><i></i>${escapeHTML(r.activity)}${r.outcome==='done'?'<span class="status-chip work-outcome-done">完了</span>':r.outcome==='continue'?'<span class="status-chip work-outcome-continue">継続</span>':''}${r.deleted?'<span class="status-chip">削除済み</span>':''}</div><div class="record-classification">${escapeHTML(r.field)} · ${escapeHTML(r.project)}</div></td><td class="record-time">${timeText(r.minutes)}</td><td class="record-note">${recordNoteSummary(r)}</td><td class="record-actions">${r.deleted?`<button class="icon-button" data-restore="${escapeHTML(r.id)}" aria-label="${escapeHTML(r.activity)}を復元">${icon('restore')}</button>`:`<button class="icon-button" data-edit="${escapeHTML(r.id)}" aria-label="${escapeHTML(r.activity)}を編集">${icon('edit')}</button><button class="icon-button" data-delete="${escapeHTML(r.id)}" aria-label="${escapeHTML(r.activity)}を削除">${icon('trash')}</button>`}</td></tr>`).join('')}</tbody></table></div>`;}
function chart(records,range){
  let bins=[];
  if(mode==='day'){bins=groups(records);}else{let d=new Date(range.start+'T12:00:00');while(localDate(d)<=range.end){const date=localDate(d);bins.push([date,records.filter(r=>r.date===date).reduce((s,r)=>s+r.minutes,0)]);d.setDate(d.getDate()+1);}}
  if(!bins.length)bins=[['',0]];
  const baseWidth=window.innerWidth<=600?330:560;
  const width=mode==='day'?Math.max(baseWidth,bins.length*65):baseWidth,height=230,left=35,right=12,top=12,bottom=34,plotH=height-top-bottom,plotW=width-left-right;
  const max=Math.max(5,Math.ceil(Math.max(...bins.map(b=>b[1]/60))/5)*5);
  const barSpace=plotW/bins.length;
  let svg=`<svg viewBox="0 0 ${width} ${height}" ${width>baseWidth?`style="min-width:${width}px"`:''} role="img" aria-label="${escapeHTML(mode==='day'?'活動ごとの作業時間':'日付ごとの作業時間')}"><title>${escapeHTML(bins.map(([k,v])=>`${k}: ${timeText(v)}`).join('、'))}</title>`;
  for(let i=0;i<=5;i++){const y=top+i*plotH/5;svg+=`<line x1="${left}" x2="${width-right}" y1="${y}" y2="${y}" stroke="#eaf0ec"/><text x="${left-9}" y="${y+4}" text-anchor="end">${Number((max-i*max/5).toFixed(1))}</text>`;}
  bins.forEach(([label,minutes],i)=>{const x=left+i*barSpace,barH=minutes/60/max*plotH,bw=Math.min(34,barSpace*.54);const date=new Date(label+'T12:00:00');let tick=mode==='day'?(label.length>7?label.slice(0,6)+'…':label):mode==='week'?`${date.getDate()} ${['日','月','火','水','木','金','土'][date.getDay()]}`:`${date.getDate()}`;
    svg+=`<g><title>${escapeHTML(label)}：${timeText(minutes)}</title><rect x="${x+(barSpace-bw)/2}" y="${top+plotH-barH}" width="${bw}" height="${Math.max(0,barH)}" rx="3" fill="${mode==='day'?colors[i%colors.length]:'#327655'}"/>${(mode!=='month'||i%(baseWidth<400?5:3)===0||i===bins.length-1)?`<text x="${x+barSpace/2}" y="${height-10}" text-anchor="middle">${escapeHTML(tick)}</text>`:''}</g>`;
  });
  svg+='</svg>';
  return `<div class="chart-label">（時間）</div><div class="trend">${svg}${!records.length?'<div class="chart-empty"><span>最初の記録から、振り返りをはじめましょう</span></div>':''}</div>`;
}
function breakdown(records){const entries=groups(records,breakdownKey),total=entries.reduce((s,e)=>s+e[1],0);let offset=0;const circles=entries.map(([name,v],i)=>{const percent=v/total*100;const c=`<circle cx="50" cy="50" r="40" fill="none" stroke="${colors[i%colors.length]}" stroke-width="13" pathLength="100" stroke-dasharray="${percent} ${100-percent}" stroke-dashoffset="${-offset}"><title>${escapeHTML(name)}：${timeText(v)}</title></circle>`;offset+=percent;return c;}).join('');return `<div class="breakdown-body"><div class="donut-wrap"><svg viewBox="0 0 100 100" role="img" aria-label="${breakdownKey==='project'?'プロジェクト':'活動'}別の時間配分"><circle cx="50" cy="50" r="40" fill="none" stroke="#e6f0eb" stroke-width="13"/>${circles}</svg><div class="donut-center">${total?`<strong>${Number((total/60).toFixed(2))}</strong>時間`:'まだ記録が<br>ありません'}</div></div>${total?`<div class="legend">${entries.map(([name,v],i)=>`<div class="legend-row"><i style="background:${colors[i%colors.length]}"></i><span class="activity-name">${escapeHTML(name)}</span><strong>${timeText(v)}</strong><small>${Math.round(v/total*100)}%</small></div>`).join('')}</div>`:'<p class="breakdown-empty">時間を記録すると、<br>ここに時間の内訳が表示されます。</p>'}</div>`;}
let recordTab='history';
const routePositions=new Map();
if(window.history)window.history.scrollRestoration='manual';

function quickRecordPanel(){
  const today=localDate(),hasToday=activeRecords(data).some(r=>r.date===today),recent=recentRecordPresets(byField(data.records,selectedField),3);
  if(!recent.length)return '';
  return `<section class="panel quick-record-panel ${hasToday?'':'needs-record'}"><div class="quick-record-copy"><h2>${hasToday?'最近の活動をすぐ記録':'今日はまだ時間記録がありません'}</h2><p>${hasToday?'よく使う活動を、今日の記録として1クリックで追加できます。':'忘れる前に、最近使った活動からそのまま今日へ追加できます。'}</p></div><div class="quick-record-actions">${recent.map((r,i)=>`<button class="quick-record-button" data-quick-record="${i}"><strong>${escapeHTML(r.activity)}</strong><span>${escapeHTML(r.project)} · ${timeText(r.minutes)}</span></button>`).join('')}</div></section>`;
}
function dashboard(){
  // One compact operational home; detailed histories, charts and filters remain on their own pages.
  const today=localDate(),todayMinutes=activeRecords(data).filter(r=>r.date===today).reduce((sum,r)=>sum+r.minutes,0);
  const todayTime=todayMinutes?`${Math.floor(todayMinutes/60)?Math.floor(todayMinutes/60)+'時間':''}${todayMinutes%60?todayMinutes%60+'分':''}`:'0分';
  return `<div class="home-dashboard"><h1 class="visually-hidden">今日の作業と記録</h1>
  <div class="home-stage-work">${workspace.home(true,notion.syncButton())}${workspace.linksHome(true)}</div>
  <div class="home-dashboard-grid home-stage-life">
    ${workspace.quickHome(true)}${workspace.habitHome()}${lifeLog.home()}
    <section class="panel home-card home-time" aria-label="時間の記録"><div class="panel-heading"><h2>時間の記録</h2><a class="text-button" href="#diary">日記</a><a class="text-button" href="#records">記録を確認</a></div><div class="home-time-summary"><span>今日の合計</span><strong>${todayTime}</strong></div><button type="button" class="button primary home-time-add" data-action="add">${icon('plus')}時間を記録</button></section>
  </div>
</div>`;
}
function timeReport(){const range=periodRange(mode,anchor),records=inRange(byField(activeRecords(data),selectedField),range),total=records.reduce((s,r)=>s+r.minutes,0),days=new Set(records.map(r=>r.date)).size;let label=mode==='month'?`${anchor.slice(0,4)}年${Number(anchor.slice(5,7))}月`:mode==='day'?`${anchor.replaceAll('-','/')}（${['日','月','火','水','木','金','土'][new Date(anchor+'T12:00:00').getDay()]}）`:`${range.start.replaceAll('-','/')} – ${range.end.slice(5).replace('-','/')}`;
  return `<section class="time-report"><div class="panel-heading"><h2>時間の集計・グラフ</h2><small>期間を切り替えて振り返る</small></div>`+`<div class="toolbar"><div class="segmented" role="group" aria-label="集計期間">${[['day','日'],['week','週'],['month','月']].map(([id,name])=>`<button class="${mode===id?'active':''}" data-mode="${id}" aria-pressed="${mode===id}">${name}</button>`).join('')}</div><div class="date-control"><button class="icon-button" data-shift="-1" aria-label="前の期間">${icon('left')}</button><div class="date-input-wrap">${icon('calendar')}<span>${label}</span><input id="anchor-date" type="date" value="${anchor}" min="1900-01-01" max="2200-12-31" aria-label="表示する日付"></div><button class="icon-button" data-shift="1" aria-label="次の期間">${icon('right')}</button></div><button class="text-button" data-action="today">今日に戻る</button></div><section class="stats" aria-label="期間の集計">${[['clock','合計の時間',Number((total/60).toFixed(2)),'時間'],['calendar','記録した日数',days,'日'],['grid','プロジェクト数',projectCount(records),'件']].map(([ic,l,v,u])=>`<div class="stat">${icon(ic)}<div><div class="stat-label">${l}</div><div class="stat-value"><strong>${v}</strong>${u}</div></div></div>`).join('')}</section><div class="charts"><section class="panel"><div class="panel-heading"><h2>時間の推移</h2><small>${mode==='day'?'活動別':'日別'}</small></div>${chart(records,range)}</section><section class="panel"><div class="panel-heading"><h2>${breakdownKey==='project'?'プロジェクト別':'活動の内訳'}</h2></div><div class="segmented breakdown-tabs" role="group" aria-label="内訳の種類">${[['project','プロジェクト別'],['activity','活動別']].map(([key,label])=>`<button data-breakdown="${key}" class="${breakdownKey===key?'active':''}" aria-pressed="${breakdownKey===key}">${label}</button>`).join('')}</div>${breakdown(records)}</section></div></section>`;
}
const sortRecords=records=>[...records].sort((a,b)=>b.date.localeCompare(a.date)||b.updatedAt.localeCompare(a.updatedAt)||a.id.localeCompare(b.id));
function matchingRecords(){return sortRecords(byField(data.records,selectedField).filter(r=>r.deleted===showDeleted&&(!activityFilter||r.activity===activityFilter)&&(!query||`${r.field} ${r.project} ${r.activity} ${r.note} ${r.issues||''} ${r.nextAction||''} ${r.date}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))));}
function listResults(){const records=matchingRecords();const pages=Math.max(1,Math.ceil(records.length/25));page=Math.min(page,pages);return `<div class="panel-heading"><h2>${showDeleted?'削除済みの記録':'すべての記録'}</h2><small>${records.length}件 ・ ${timeText(records.reduce((s,r)=>s+r.minutes,0))}</small></div>${recordTable(records.slice((page-1)*25,page*25))}${!records.length?emptyTable(query||activityFilter?'条件に合う記録がありません':showDeleted?'削除済みの記録はありません':'まだ記録がありません'):''}${records.length>25?`<div class="pagination"><button class="button secondary" data-page="-1" ${page<=1?'disabled':''}>前へ</button><span>${page} / ${pages} ページ</span><button class="button secondary" data-page="1" ${page>=pages?'disabled':''}>次へ</button></div>`:''}`;}
function recordsPage(){
  const header=`<header class="record-heading"><h1>時間の記録</h1><button class="button primary" data-action="add">${icon('plus')}時間を記録</button></header>`;
  const tabs=`<div class="segmented record-tabs" role="group" aria-label="時間記録の表示">${[['history','履歴'],['report','集計']].map(([id,label])=>`<button type="button" class="${recordTab===id?'active':''}" aria-pressed="${recordTab===id}" data-record-tab="${id}">${label}</button>`).join('')}</div>`;
  const top=header+tabs+fieldTabs();
  if(recordTab==='report')return top+timeReport();
  const today=localDate();
  const minutes=byField(activeRecords(data),selectedField).filter(record=>record.date===today).reduce((sum,record)=>sum+record.minutes,0);
  return top+`<p class="record-total">今日の合計 <strong>${timeText(minutes)}</strong></p><div class="list-tools"><div class="search">${icon('search')}<input id="record-search" aria-label="記録を検索" type="search" placeholder="プロジェクト・活動・メモなどで検索" value="${escapeHTML(query)}"></div><select id="activity-filter" aria-label="活動で絞り込み"><option value="">すべての活動</option>${[...new Set(byField(data.records,selectedField).map(r=>r.activity))].sort().map(a=>`<option value="${escapeHTML(a)}" ${a===activityFilter?'selected':''}>${escapeHTML(a)}</option>`).join('')}</select><label><input id="deleted-filter" type="checkbox" ${showDeleted?'checked':''}>削除済みを表示</label></div><section class="panel" id="list-results">${listResults()}</section>`+quickRecordPanel();
}
function sharePage(){return heading('設定','データ共有・バックアップ・Notionの同期管理。',false)+notion.settingsPanel()+`<div id="cloud-panel-container">${cloud.panel()}</div><div class="share-grid"><section class="panel share-panel"><h2>全データの一括バックアップ</h2><p>生活ログ・歩数などの健康情報、時間・睡眠設定・タスク・予定・メモ・習慣・プロンプトに加え、試合・全選手成績・観戦メモ・Notion連携履歴も1つのJSONへ保存します。試合管理にはログイン済みのCloudflare版が必要です。</p><button class="button primary" data-cloud="backup">${icon('download')}全データをバックアップ</button><button class="button secondary" data-action="cloud-import">一括バックアップを復元</button><p class="muted">復元前に試合記録の追加・重複・競合を確認し、既存の試合やメモは上書きしません。タスク・生活記録の置換は別途確認します。</p><p class="muted">JSONには個人情報が含まれるため、他人と共有しないでください。</p></section><section class="panel share-panel"><h2>時間記録だけの書き出し・統合</h2><p>従来の時間記録のJSON/CSV書き出しと、別のファイルとの競合確認つき統合も残しています。</p><div class="download-row"><button class="button secondary" data-action="export">時間記録JSON</button><button class="button secondary" data-action="csv">CSV</button><button class="button secondary" data-action="import">時間記録を統合</button></div></section></div><section class="panel help"><h2>同期で困ったら</h2><p>クラウドと端末の内容が違う場合、自動的に上書きしません。先に「全データをバックアップ」で退避してから、クラウドの内容を読み込んでください。</p><p>接続できない場合や競合した場合は、その時点の端末の記録を消さず、保存と同期状態を確認します。複数端末が同じデータを編集すると、後からの保存は競合として停止されます。</p><p>持ち運び用HTMLはオフライン時に端末保存だけで動作します。ログイン・クラウド同期を利用するときはCloudflare上のHTTPS URLを使ってください。</p><button class="button secondary" data-action="portable">持ち運び用サイトHTML</button>${storageError?'<button class="button secondary" data-action="rescue">保存データの救出</button>':''}</section>`;}

const journalTabs=[['journal','記録トップ','grid'],['diary','日記','file'],['records','時間記録','clock'],['life-log','生活ログ','calendar'],['habits','習慣','list'],['quick-notes','ひとことメモ','file'],['notion-memos','Notionメモ','file']];
const parentRoutes={diary:'journal',records:'journal','life-log':'journal',habits:'journal','quick-notes':'journal','notion-memos':'journal',templates:'tasks','notion-backlog':'tasks',notion:'tasks',prompts:'projects',links:'dashboard'};
function recordNav(current){return '<nav class="section-tabs" aria-label="記録の種類">'+journalTabs.map(([id,label])=>'<a href="#'+id+'" '+(current===id?'aria-current="page"':'')+'>'+label+'</a>').join('')+'</nav>';}
function journalPage(){return heading('記録','時間・生活・習慣・メモをここから確認します。',false)+'<div class="journal-grid">'+journalTabs.slice(1).map(([id,label,ico])=>'<a class="panel journal-tile" href="#'+id+'">'+icon(ico)+'<strong>'+label+'</strong><span>開く →</span></a>').join('')+'</div>';}
function subpageBack(current){const parents={templates:['tasks','タスクに戻る'],prompts:['projects','プロジェクトに戻る'],links:['dashboard','ホームに戻る'],'notion-backlog':['tasks','タスクに戻る'],notion:['tasks','タスクに戻る']};if(journalTabs.some(([id])=>id===current)&&current!=='journal')return recordNav(current);const p=parents[current];return p?'<nav class="section-tabs" aria-label="戻る"><a href="#'+p[0]+'">← '+p[1]+'</a></nav>':'';}
let lastSidebarView=null;
function syncSidebarGroups(nextView){
  if(lastSidebarView===nextView)return;
  lastSidebarView=nextView;
  document.querySelectorAll('.desktop-nav .sidebar-group').forEach(group=>{
    const current=Boolean(group.querySelector(`[data-nav="${nextView}"]`));
    group.classList.toggle('has-current',current);
    if(current)group.open=true;
  });
}
// The browser extension owns chat content. This public view only explains setup.
function beeperPage(){
  return heading('Beeper','未接続',false)+`<section class="panel beeper-setup">
    <h2>この画面で拡張機能を確認できません</h2>
    <p>Windowsで「ときの記録」を開いているブラウザに、専用の拡張機能を読み込んでください。</p>
    <ol>
      <li>Chrome は <code>chrome://extensions/</code>、Edge は <code>edge://extensions/</code> をアドレスバーに入力します。</li>
      <li>「ときの記録 － Beeper」が有効か確認します。未登録の場合は、補助プログラムを設定したPCで開発者モードをオンにし、次のフォルダーを読み込みます。
        <p><code>%LOCALAPPDATA%\\TokiNoKiroku\\Beeper\\extension</code></p></li>
      <li>この画面を再読み込みし、Beeper Desktopを起動して「接続する」を押します。</li>
    </ol>
    <p class="muted">アプリとして開いている場合も、インストールに使ったブラウザと同じプロフィールで設定してください。会話や認証情報はこのページに入力しないでください。</p>
  </section>`;
}
function render(){if(!appUnlocked)return;const previousView=view;view=['dashboard','records','share','life-log','tasks','projects','habits','calendar','prompts','templates','links','quick-notes','notion','baseball','beeper','journal','diary','notion-memos','notion-backlog'].includes(location.hash.slice(1))?location.hash.slice(1):location.hash==='#notes'?'projects':'dashboard';
  if(previousView!==view)routePositions.set(previousView,window.scrollY);
  const navView=parentRoutes[view]||view;document.querySelectorAll('[data-nav]').forEach(el=>{el.classList.toggle('active',el.dataset.nav===navView);if(el.dataset.nav===navView)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');});syncSidebarGroups(navView);$('#main').innerHTML=(['choose','conflict','error'].includes(cloud.status())?'<div class="notice storage-alert" role="alert">同期の確認が必要です。<a href="#share">同期の詳細を見る</a></div>':'')+(storageError?`<div class="notice storage-alert" role="alert">${escapeHTML(storageError)}</div>`:'')+subpageBack(view)+({dashboard,records:recordsPage,share:sharePage,journal:journalPage,diary:diary.page,'life-log':lifeLog.page,tasks:()=>workspace.tasks(notion.taskControls(),notion.taskNotice()),projects:workspace.projects,habits:workspace.habits,calendar:workspace.calendar,prompts:workspace.prompts,templates:workspace.templates,links:workspace.links,'quick-notes':workspace.quickNotesPage,notion:notion.page,'notion-memos':()=>notion.page('memos'),'notion-backlog':()=>notion.page('backlog'),beeper:beeperPage,baseball:baseball.page}[view])();const foot=document.querySelector('footer a');foot.href=view==='life-log'?'#life-log':'#share';foot.textContent=view==='life-log'?'生活ログのページ内でバックアップ':'ファイルでバックアップ・共有';hydrateIcons();
  if(previousView!==view)window.scrollTo(0,routePositions.get(view)||0);
}
function openRecord(id='',defaults={}){
  editing=id?data.records.find(r=>r.id===id):null;
  pendingTimerFinish=!!defaults.fromTimer;
  const form=$('#record-form');form.reset();
  const targetTaskId=editing?.taskId||defaults.taskId||'';
  const targetTask=targetTaskId?workspace.get().tasks.find(t=>t.id===targetTaskId):null;
  form.elements.date.value=editing?.date||defaults.date||localDate();
  form.elements.activity.value=editing?.activity||defaults.activity||targetTask?.title?.slice(0,80)||'';
  form.elements.minutes.value=editing?.minutes||defaults.minutes||30;
  form.elements.note.value=editing?.note||'';
  if(form.elements.startTime)form.elements.startTime.value=editing?.startTime||defaults.startTime||'';
  if(form.elements.endTime)form.elements.endTime.value=editing?.endTime||defaults.endTime||'';
  if(form.elements.issues)form.elements.issues.value=editing?.issues||'';
  if(form.elements.nextAction)form.elements.nextAction.value=editing?.nextAction||'';
  $('#record-title').textContent=editing?'記録を編集':defaults.fromTimer?'作業終了を記録':'時間を記録';
  $('#form-error').textContent='';
  const linked=defaults.project?data.records.find(r=>r.project===defaults.project&&!r.deleted):null;
  const field=editing?.field||linked?.field||inputDefaults.field;
  form.elements.field.innerHTML=[...new Set([...Object.keys(FIELD_PRESETS),field])].map(v=>`<option value="${escapeHTML(v)}">${escapeHTML(v)}</option>`).join('');
  form.elements.field.value=field;
  updateCandidates(editing?.project||defaults.project||(!workspace.get().hiddenProjects.includes(inputDefaults.projects[field])?inputDefaults.projects[field]:''));
  updateTaskCandidates(targetTaskId);
  if(form.elements.outcome){
    form.elements.outcome.value=editing?(editing.outcome||''):(defaults.outcome??(targetTaskId?(targetTask?.status==='done'?'done':'continue'):''));
  }
  updateRecordAiHint();
  $('#record-dialog').showModal();
}
function download(content,name,type){const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
function exportJSON(){download(JSON.stringify({...data,exportedAt:new Date().toISOString()},null,2),`ときの記録_${localDate()}_${Date.now()}.json`,'application/json');toast('共有ファイルの保存を開始しました。');}
function exportCSV(){const cell=v=>'"'+String(v).replace(/^[=+\-@\t\r]/,"'$&").replaceAll('"','""')+'"';const outcomeLabel=v=>v==='done'?'タスク完了':v==='continue'?'作業終了して継続':'';const rows=[['日付','活動','時間（分）','メモ','分野','プロジェクト','開始時刻','終了時刻','作業結果','気づき・課題','次回やること'],...sortRecords(activeRecords(data)).map(r=>[r.date,r.activity,r.minutes,r.note,r.field,r.project,r.startTime||'',r.endTime||'',outcomeLabel(r.outcome),r.issues||'',r.nextAction||''])];download('\uFEFF'+rows.map(row=>row.map(cell).join(',')).join('\r\n'),`ときの記録_${localDate()}.csv`,'text/csv;charset=utf-8');toast('CSVの保存を開始しました。');}
async function restoreCompleteBackup(source){
  if(source.format!=='toki-complete-backup-v2'||source.version!==2||!source.baseball)
    throw Error('統合バックアップの形式が正しくありません。');
  validateCloudData(source.cloud);
  const request=async action=>{
    const res=await fetch('/api/baseball/archive',{
      method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action,archive:source.baseball})
    });
    const result=await res.json().catch(()=>({}));
    if(!res.ok)throw Error(result.error||'試合管理の復元に失敗しました。');
    return result;
  };
  const preview=await request('preview');
  const {summary}=preview;
  const confirmation='試合管理バックアップを確認しました。\n'
    +'新しく追加：'+summary.missing+'件\n同じ内容：'+summary.identical+'件\n内容の違う既存記録：'+summary.conflicts+'件\n'
    +'既存の試合・成績・メモは上書きせず、未登録分のみ追加します。続行しますか？';
  if(!confirm(confirmation))return;
  const restored=await request('restore');
  toast('試合記録を'+restored.created+'件追加しました。既存データは保持しました。');
  if(location.hash==='#baseball')baseball.load();
  if(confirm('このバックアップにはタスク・時間・生活ログなどの健康情報も含まれます。\nそれらの既存データをバックアップ内容で置き換えますか？\n※「キャンセル」なら現在のタスク・生活ログを保持します。')){
    await cloud.restore(source.cloud);
    toast('試合記録と、選択したタスク・生活ログの復元を処理しました。');
  }
}
async function importFile(file){if(!file)return;try{if(file.size>10*1024*1024)throw Error('ファイルが大きすぎます。10MB以下のJSONを選んでください。');const incoming=validate(JSON.parse(await file.text()));mergePlan=planMerge(data,incoming);mergeSnapshot=JSON.stringify(data);$('#merge-error').textContent='';$('#merge-content').innerHTML=`<div class="merge-summary"><span>追加 <strong>${mergePlan.added}件</strong></span><span>更新 <strong>${mergePlan.updated}件</strong></span><span>変更なし <strong>${mergePlan.unchanged}件</strong></span><span>確認が必要 <strong>${mergePlan.conflicts.length}件</strong></span></div><p class="muted">現在の記録は、保存するまで変更されません。削除状態も統合されます。</p>${mergePlan.conflicts.map((c,i)=>`<section class="conflict"><h3>${i+1}. 同じ記録が両方の端末で変更されています</h3><div class="conflict-options">${[['local','この端末を残す'],['incoming','読み込む方を残す']].map(([key,title])=>{const r=c[key];return `<label><input type="radio" name="conflict-${i}" value="${key}" data-conflict-index="${i}"><strong>${title}</strong><span>${r.deleted?'【削除済み】 ':''}${escapeHTML(r.date)} / ${escapeHTML(r.activity)} / ${timeText(r.minutes)}</span><span>${escapeHTML(r.field)} / ${escapeHTML(r.project)}</span><span>${escapeHTML(r.note)||'メモなし'}</span></label>`;}).join('')}</div></section>`).join('')}`;$('#merge-dialog').showModal();}catch(error){toast(error instanceof SyntaxError?'JSONを読み込めません。書き出した共有ファイルを選んでください。':error.message);}finally{$('#import-file').value='';}}
document.addEventListener('click',event=>{const button=event.target.closest('button');if(!button)return;
  try{
    if(button.dataset.slackReport){
      const day=button.dataset.slackReport==='today'?localDate():button.dataset.slackReport;
      if(!appUnlocked||!validDate(day))return;
      if(storageError||workspace.error())return toast('データの読み込みエラーを解消してから日報を作成してください。');
      openSlackReport({day,workspace:workspace.get(),records:data.records,
        dialog:$('#slack-report-dialog'),toast,online:location.protocol!=='file:'}).catch(()=>toast('日報を開けませんでした。'));
      return;
    }
    if(button.dataset.workTimer){
      const act=button.dataset.workTimer;
      if(act==='pause')pauseWorkTimer();else if(act==='resume')resumeWorkTimer();else if(act==='finish')finishWorkTimer();else if(act==='discard')discardWorkTimer();
      return;
    }
    if(button.dataset.recordMinutes){$('#record-form').elements.minutes.value=button.dataset.recordMinutes;return;}
    if(button.dataset.close){if(button.dataset.close==='record-dialog')pendingTimerFinish=false;$('#'+button.dataset.close).close();return;}
    if(lifeLog.click(button))return;
    if(diary.click(button))return;
    if(notion.click(button))return;
    if(baseball.click(button))return;
    if(workspace.click(button))return;
    if(button.dataset.cloud){cloud.act(button.dataset.cloud).catch(e=>toast(e.message));return;}
    if(button.dataset.recordTab){
      recordTab=button.dataset.recordTab;
      render();
      document.querySelector(`[data-record-tab="${recordTab}"]`)?.focus();
      return;
    }
    if(button.dataset.field){selectedField=button.dataset.field;activityFilter='';page=1;breakdownKey='project';render();return;}
    if(button.dataset.breakdown){breakdownKey=button.dataset.breakdown;render();return;}
    if(button.dataset.mode){mode=button.dataset.mode;render();return;}
    if(button.dataset.shift){const next=shiftDate(mode,anchor,Number(button.dataset.shift));if(validDate(next)){anchor=next;render();}return;}
    if(button.dataset.page){page+=Number(button.dataset.page);$('#list-results').innerHTML=listResults();return;}
    if(button.dataset.edit){openRecord(button.dataset.edit);return;}
    if(button.dataset.delete){deleting=data.records.find(r=>r.id===button.dataset.delete);$('#delete-description').textContent=`${deleting.date} ・ ${deleting.activity} ・ ${timeText(deleting.minutes)}`;$('#delete-dialog').showModal();return;}
    if(button.dataset.restore){const r=data.records.find(r=>r.id===button.dataset.restore);persist({...data,records:data.records.map(x=>x.id===r.id?revise(r,{...r,deleted:false}):x)});toast('記録を復元しました。');return;}
    if(button.dataset.quickRecord!==undefined){const preset=recentRecordPresets(byField(data.records,selectedField),3)[Number(button.dataset.quickRecord)];if(!preset)throw Error('最近の活動を見つけられませんでした。');const r=revise(null,{...preset,date:localDate(),note:'',deleted:false});persist({...data,records:[...data.records,r]});rememberInput(r.field,r.project);anchor=r.date;toast(`${r.activity}を${timeText(r.minutes)}で記録しました。`);return;}
    const action=button.dataset.action;
    if(action==='add')openRecord();
    if(action==='today'){anchor=localDate();render();}
    if(action==='export')exportJSON();
    if(action==='csv')exportCSV();
    if(action==='import')$('#import-file').click();
    if(action==='portable'){download(portableDocument,'ときの記録.html','text/html;charset=utf-8');toast('サイトの保存を開始しました。記録の移動にはJSONも保存してください。');}
    if(action==='cloud-import')$('#cloud-import-file').click();
    if(action==='rescue'){download(localStorage.getItem(KEY)||'','ときの記録_救出.txt','text/plain');}
  }catch(error){toast(error.message);}
});
document.addEventListener('change',event=>{if(lifeLog.change(event.target))return;if(diary.change(event.target))return;if(notion.change(event.target))return;if(baseball.change(event.target))return;if(workspace.change(event.target))return;if(['startTime','endTime'].includes(event.target.name)&&event.target.closest?.('#record-form')){const f=$('#record-form'),s=parseClockMinutes(f.elements.startTime?.value),e=parseClockMinutes(f.elements.endTime?.value);if(s!==null&&e!==null){const diff=(e-s+1440)%1440;f.elements.minutes.value=String(Math.min(1440,diff||1));}return;}if(event.target.name==='taskId'&&event.target.closest?.('#record-form'))updateRecordAiHint();if(event.target.name==='field'){const remembered=inputDefaults.projects[event.target.value];updateCandidates(workspace.get().hiddenProjects.includes(remembered)?'':remembered);}if(event.target.name==='project'){const custom=event.target.value==='__custom__';$('#custom-project-label').hidden= !custom;$('#record-form').elements.customProject.required=custom;if(custom)$('#record-form').elements.customProject.focus();updateTaskCandidates();}if(event.target.id==='anchor-date'&&validDate(event.target.value)){anchor=event.target.value;render();}if(event.target.id==='activity-filter'){activityFilter=event.target.value;page=1;$('#list-results').innerHTML=listResults();}if(event.target.id==='deleted-filter'){showDeleted=event.target.checked;page=1;$('#list-results').innerHTML=listResults();}});
document.addEventListener('input',event=>{if(lifeLog.input(event.target))return;if(diary.input(event.target))return;if(notion.input(event.target))return;if(workspace.input(event.target))return;if(baseball.input(event.target))return;if(event.target.id==='record-search'){query=event.target.value;page=1;$('#list-results').innerHTML=listResults();}});
document.addEventListener('submit',event=>{if(diary.submit(event))return;if(notion.submit(event))return;if(baseball.submit(event))return;});
document.addEventListener('keydown',event=>{baseball.keydown(event);});
 $('#record-form').addEventListener('submit',event=>{
  event.preventDefault();
  try{
    if(editing&&data.records.find(r=>r.id===editing.id)?.rev!==editing.rev)throw Error('この記録は別のタブで更新されました。閉じてから開き直してください。');
    const f=event.currentTarget;
    const taskId=f.elements.taskId?.value||'';
    const outcome=taskId?(f.elements.outcome?.value||''):'';
    const values={
      taskId,field:f.elements.field.value,
      project:(f.elements.project.value==='__custom__'?f.elements.customProject.value:f.elements.project.value).trim(),
      date:f.elements.date.value,activity:f.elements.activity.value.trim(),
      minutes:Number(f.elements.minutes.value),note:f.elements.note.value,
      startTime:f.elements.startTime?.value||'',endTime:f.elements.endTime?.value||'',
      outcome,issues:f.elements.issues?.value||'',nextAction:f.elements.nextAction?.value||'',
      deleted:false
    };
    if(!values.activity)throw Error('活動名を入力してください。');
    if(values.taskId&&!workspace.get().tasks.some(t=>t.id===values.taskId))throw Error('関連タスクが見つかりません。');
    const r=revise(editing,values);
    persist({...data,records:editing?data.records.map(x=>x.id===editing.id?r:x):[...data.records,r]});
    rememberInput(r.field,r.project);anchor=r.date;
    let completedNow=false;
    if(values.taskId&&values.outcome==='done'){
      const target=workspace.get().tasks.find(t=>t.id===values.taskId);
      if(target&&target.status!=='done'){workspace.completeTaskSilently(target.id);completedNow=true;}
    }
    if(pendingTimerFinish||(workTimerState&&values.taskId&&workTimerState.taskId===values.taskId&&values.outcome==='done')){
      pendingTimerFinish=false;saveWorkTimer(null);
    }
    render();$('#record-dialog').close();
    toast(editing?'記録を更新しました。':completedNow?'作業記録を保存し、タスクを完了にしました。':values.outcome==='continue'?'作業記録を保存しました（タスクは未完了のまま継続）。':'時間を記録しました。');
  }catch(error){$('#form-error').textContent=error.message;}
});
$('#delete-apply').addEventListener('click',()=>{try{if(data.records.find(r=>r.id===deleting.id)?.rev!==deleting.rev)throw Error('この記録は更新されています。閉じてから確認し直してください。');persist({...data,records:data.records.map(r=>r.id===deleting.id?revise(r,{...r,deleted:true}):r)});$('#delete-dialog').close();toast('削除しました。削除済みの一覧から復元できます。');}catch(error){toast(error.message);}});
$('#import-file').addEventListener('change',event=>importFile(event.target.files[0]));
$('#cloud-import-file').addEventListener('change',async event=>{const file=event.target.files[0];if(!file)return;try{if(file.size>16_000_000)throw Error('バックアップは16MBまでです。');const source=JSON.parse(await file.text());if(source?.format==='toki-complete-backup-v2')await restoreCompleteBackup(source);else await cloud.restore(source);}catch(e){toast(e.message);}finally{event.target.value='';}});
$('#merge-apply').addEventListener('click',()=>{try{if(JSON.stringify(data)!==mergeSnapshot)throw Error('確認中に記録が変更されました。閉じて、ファイルを読み込み直してください。');const choices={};$('#merge-content').querySelectorAll('input:checked').forEach(input=>{choices[mergePlan.conflicts[Number(input.dataset.conflictIndex)].local.id]=input.value;});persist(resolveMerge(mergePlan,choices));$('#merge-dialog').close();toast('記録を統合して保存しました。');}catch(error){$('#merge-error').textContent=error.message;}});
window.addEventListener('hashchange',()=>{const extra=document.querySelector('.mobile-more');if(extra)extra.open=false;render();if(location.hash==='#baseball')baseball.load();});
// CSS handles home resizing without destroying active inputs.
window.addEventListener('storage',event=>{lifeLog.onStorage(event);if(event.key==='toki-workspace-v1'||event.key===null){workspace.reload();render();}if(event.key!==KEY&&event.key!==null)return;try{data=event.newValue&&event.key===KEY?validate(JSON.parse(event.newValue)):fresh();savedSnapshot=JSON.stringify(data);render();toast('別のタブの変更を反映しました。');}catch{storageError='別のタブの保存データを読み込めません。バックアップを確認してください。';render();}});
// Capture the unrendered document: portable downloads must never contain personal data.
const portableDocument='<!doctype html>\n'+document.documentElement.outerHTML;
// A visible login form is the only entry to the hosted app. The static HTML remains public.
const authScreen=$('#auth-screen'),authForm=$('#auth-form'),authError=$('#auth-error'),authLoading=$('#auth-loading');
let authBusy=false;
function showAuth(message=''){
  appUnlocked=false;document.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());$('#main').textContent='';
  $('.sidebar').inert=true;$('.workspace').inert=true;authScreen.hidden=false;authForm.hidden=false;authLoading.hidden=true;
  authError.textContent=message;
}
async function authCall(url,options={}){
  const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...options});
  const result=await response.json().catch(()=>({error:'サーバーの応答を読み取れません。'}));
  return {ok:response.ok,...result};
}
async function afterLogin(){appUnlocked=true;authScreen.hidden=true;$('.sidebar').inert=false;$('.workspace').inert=false;renderWorkTimerBar();syncTimerTicker();render();if(location.hash==='#baseball')await baseball.load();}
authForm.addEventListener('submit',async e=>{
  e.preventDefault();if(authBusy)return;authBusy=true;
  const button=authForm.querySelector('button[type="submit"]');button.disabled=true;authError.textContent='';
  try{const fields=new FormData(authForm);const response=await authCall('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:fields.get('email'),password:fields.get('password')})});
    if(!response.ok)throw Error(response.error||'ログインできませんでした。');authForm.elements.password.value='';await afterLogin();
  }catch(error){showAuth(error.message);}finally{authBusy=false;button.disabled=false;}
});
$('#logout-button').addEventListener('click',async()=>{
  if(cloud.status()!=='ready'&&cloud.status()!=='setup')return toast('同期完了または初回登録後にログアウトしてください。');
  if(cloud.status()==='setup'&&nonEmptyCloudData(collectCloudData(localStorage)))return toast('現在の端末データをバックアップ・クラウド登録してからログアウトしてください。');
  try{const response=await authCall('/api/logout',{method:'POST'});if(!response.ok)throw Error(response.error||'ログアウトできませんでした。');
    // Preserve unsent data. Clear local synchronized copies only when server confirms all updates.
    if(cloud.status()==='ready')for(const key of CLOUD_KEYS)localStorage.removeItem(key);
     baseball.clearDrafts();
    localStorage.removeItem('toki-sync-ack-revision-v1');localStorage.removeItem('toki-sync-pending-v1');
    location.reload();
  }catch(e){toast(e.message);}
});
hydrateIcons();
if(location.protocol==='file:'){authScreen.hidden=true;$('.sidebar').inert=false;$('.workspace').inert=false;renderWorkTimerBar();syncTimerTicker();render();cloud.init().catch(e=>toast(e.message));}
else{authForm.hidden=true;authLoading.hidden=false;authCall('/api/session').then(response=>response.ok?afterLogin():showAuth(response.error||'')).catch(()=>showAuth('サーバーに接続できません。'));}
if(['https:','http:'].includes(location.protocol)&&window.isSecureContext&&'serviceWorker' in navigator){const link=document.createElement('link');link.rel='manifest';link.href='./manifest.webmanifest';document.head.append(link);navigator.serviceWorker.register('./sw.js').catch(()=>{});}
