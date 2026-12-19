import {showGoalSheet} from './goal-sheet.js';
import {parseQuickTask,WORKSPACE_KEY,HABITS,workspaceFresh,workspaceValidate,workspaceChange,workspaceDelete,workspaceRescheduleTask,workspaceSetTaskDate,quickNoteTaskTitle,workspaceSetProjectVisibility,workspaceToggleHabit,workspaceSaveDiaryEntry,workspaceDeleteDiaryEntry,habitWeek,taskBuckets,firstRoutineDate,workspaceAdvanceTask,workspaceSetTaskStatus,workspaceAiPatch,workspaceSetAiState,dailyPlanner,dailyWorkForecast,workspaceToggleTaskStep,workspaceMoveLink,workspaceSetEventStatus,workspaceRecordReview,calendarPeriod,calendarItems,projectTaskStats,buildWorkspaceRequest,workspaceTaskProgress,workspaceTemplatePayload,workspaceEstimateSummary,workspaceTaskSort,taskWorkSummary,JARVIS_PROMPT_TYPES,buildJarvisPrompt,buildQuickNoteConsultPrompt} from './workspace-model.js';

export function createWorkspace({storage,render,toast,escapeHTML:esc,icon,getTimeRecords,uid,localDate,startRecord,onTaskCompleted,workTimer=null}){
  let value=workspaceFresh(),error='',filter='',search='',taskView='pending',quickSearch='',quickEditId='',pendingQuickNoteId='',formType='tasks',formId='';
  const expandedTaskGroups=new Set(),expandedTaskRows=new Set(),expandedDetailTasks=new Set();
  let taskFocus='overview',mobileTaskDetail=false,taskSort='default';
  let taskListPosition=0, projectListPosition=0, projectTab='work', taskOptionsOpen=false;
  let jarvisType='next_action', jarvisPeriod='last7';
  const states=[['pending','未完了'],['all','すべて'],['todo','未着手'],['doing','進行中'],['waiting','待機中'],['someday','いつかやる'],['done','完了済み']];
  const ranges=[['overview','全体'],['today','今日'],['upcoming','今後'],['undated','日付未定'],['overdue','期限超過']];
  const options=(items,current)=>items.map(([id,label])=>`<option value="${id}" ${current===id?'selected':''}>${label}</option>`).join('');
  let projectTaskId='';
  let actionView='today',actionDate=localDate();
  let selectedProject='',selectedTask='',reviewProject='',promptFilter='',projectSettingsOpen=false,habitDate=localDate(),calendarDate=localDate(),calendarView='day',calendarFlags={tasks:true,events:true,habits:true},savedSnapshot=JSON.stringify(workspaceFresh());
  const titles={projects:'プロジェクト',tasks:'タスク',notes:'以前のメモ',prompts:'プロンプト',templates:'タスクテンプレート',links:'毎日使うリンク',events:'個人予定'};
  const clean=t=>esc(t||'').replace(/\n/g,'<br>');
  const suggestedLinks=[{title:'プロ野球観戦メモ',url:'https://pro-baseball-watch-guide.com/'},{title:'Notion',url:'https://www.notion.so/'},{title:'ベンチからの一手',url:'https://bench-first.pages.dev/'},{title:'Player Lens',url:'https://pro-baseball-watch-guide.com/player-lens/'}];
  const timeText=mins=>`${Math.floor(mins/60)}時間${mins%60?`${mins%60}分`:''}`;
  const aiNames={not_requested:'未依頼',requested:'依頼中',review:'確認待ち',revision:'修正依頼中',done:'確認済み'};
  const aiBadgeLabels={review:'AI確認待ち',requested:'AI依頼中',revision:'AI修正依頼中'};
  const aiStateBadge=t=>{
    if(t.assignee!=='ai'||t.status==='done'||!aiBadgeLabels[t.aiState])return '';
    return `<span class="work-ai-badge is-${esc(t.aiState)}">${aiBadgeLabels[t.aiState]}</span>`;
  };
  const aiOptions=(state)=>Object.entries(aiNames).map(([id,name])=>`<option value="${id}" ${state===id?'selected':''}>${name}</option>`).join('');
  const formatStamp=iso=>iso?new Date(iso).toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
  const aiElapsed=t=>{if(!t.aiRequestedAt)return '未記録';const since=new Date(t.aiRequestedAt).getTime(),to=t.aiCheckedAt?new Date(t.aiCheckedAt).getTime():Date.now(),minutes=Math.max(0,Math.floor((to-since)/60000));return `${Math.floor(minutes/1440)}日${String(Math.floor(minutes%1440/60))}時間${String(minutes%60)}分`;};
  const aiStatusControl=t=>`<label class="work-ai-inline">AI状況<select data-workspace-ai-status="${esc(t.id)}" aria-label="${esc(t.title)}のAI状況" ${t.status==='done'?'disabled':''}>${aiOptions(t.aiState)}</select></label>`;
  const timeLabel=t=>t.startTime?` ・ ${esc(t.startTime)}${t.endTime?'〜'+esc(t.endTime):''}（予定）`:'';
  const timeEntries=(project='',taskId='')=>getTimeRecords().filter(r=>!r.deleted&&(taskId?r.taskId===taskId:r.project===project));
  function reload(){
    try{value=storage.getItem(WORKSPACE_KEY)?workspaceValidate(JSON.parse(storage.getItem(WORKSPACE_KEY))):workspaceFresh();savedSnapshot=JSON.stringify(value);error='';}
    catch{error='作業管理の保存データを読み取れません。データ保護のため編集を停止しました。';}
  }
  try{selectedProject=storage.getItem('toki-last-project')||'';}catch{/* Storage can be unavailable in private browsing. */}
  reload();
  const allNames=()=>[...new Set([
    ...value.projects.map(p=>p.title),...value.tasks.map(t=>t.project),
    ...value.notes.map(n=>n.project||'未分類'),
    ...value.prompts.map(p=>p.project),...value.templates.map(t=>t.project),
    ...getTimeRecords().filter(r=>!r.deleted).map(r=>r.project),
  ].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ja'));
  const names=()=>allNames().filter(n=>!value.hiddenProjects.includes(n));
  const projectOptions=(selected='')=>`<option value="">未分類</option>${[...new Set([...names(),...(selected?[selected]:[])])].map(n=>`<option value="${esc(n)}" ${selected===n?'selected':''}>${esc(n)}</option>`).join('')}`;
  function save(next){
    if(error)throw Error(error);
    const checked=workspaceValidate(next);
    // Detect another tab updating this workspace between editing and saving.
    const current=storage.getItem(WORKSPACE_KEY)?workspaceValidate(JSON.parse(storage.getItem(WORKSPACE_KEY))):workspaceFresh();
    if(JSON.stringify(current)!==savedSnapshot){reload();render();throw Error('別のタブで作業管理が更新されました。内容を確認して、もう一度操作してください。');}
    storage.setItem(WORKSPACE_KEY,JSON.stringify(checked));
    value=checked;savedSnapshot=JSON.stringify(checked);render();
  }
  const weekday=['日','月','火','水','木','金','土'];
  function repeatLabel(rule){return !rule?'':rule.type==='daily'?'毎日':rule.type==='weekly'?`毎週 ${rule.days.map(n=>weekday[n]).join('・')}曜`:`毎月${rule.monthDay}日`;}
  function completedLabel(t){return t.skipped?'スキップ':({done:'完了',doing:'進行中',waiting:'待機中',someday:'いつかやる',todo:'未着手'}[t.status]||'未着手');}
  function dated(t){return t.due?`期限 ${esc(t.due)}`:'期限なし';}
  const formatDay=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const makeDay=(date,amount)=>{const d=new Date(date+'T12:00:00');d.setDate(d.getDate()+amount);return formatDay(d);};
  const shiftMonth=(date,offset)=>{const d=new Date(date.slice(0,7)+'-01T12:00:00');d.setMonth(d.getMonth()+offset);return formatDay(d);};
  const weekdayLabel=day=>weekday[new Date(day+'T12:00:00').getDay()];
  const displayDay=day=>`${Number(day.slice(5,7))}月${Number(day.slice(8,10))}日（${weekdayLabel(day)}）`;
  const daysLate=(due,today)=>Math.round((Date.parse(today+'T00:00:00Z')-Date.parse(due+'T00:00:00Z'))/86400000);
  const taskOrder=(a,b)=>Number(a.status==='done')-Number(b.status==='done')||Number(b.status==='doing')-Number(a.status==='doing')||
    Number(b.priority==='high')-Number(a.priority==='high')||
    Number(a.priority==='low')-Number(b.priority==='low')||a.title.localeCompare(b.title,'ja');
  function overdueActions(t,today=localDate()){
    const tomorrow=makeDay(today,1);
    return `<div class="work-reschedule-actions" aria-label="${esc(t.title)}の予定日を変更">
      <button type="button" class="button secondary" data-workspace-reschedule="${esc(t.id)}" data-target-day="${today}">今日へ変更</button>
      <button type="button" class="button secondary" data-workspace-reschedule="${esc(t.id)}" data-target-day="${tomorrow}">明日へ変更</button>
      <details class="work-date-choice"><summary>日付を指定</summary><div class="work-date-choice-inner"><label>変更先<input type="date" value="${today}" aria-label="${esc(t.title)}の変更先日付"></label><button type="button" class="button secondary" data-workspace-reschedule-custom="${esc(t.id)}">変更</button></div></details>
    </div>`;
  }
  function overdueNotice(rows,compact=false){
    if(!rows.length)return '';
    const today=localDate(),recent=[...rows].sort((a,b)=>b.due.localeCompare(a.due));
    return `<aside class="work-overdue-notice${compact?' work-overdue-compact':''}" role="status"><strong>期限を過ぎた未完了タスクが${rows.length}件あります</strong><p>予定日は自動変更されません。確認して、必要なものだけ日付を変更してください。</p>${compact?`<div class="work-overdue-preview">${recent.slice(0,2).map(t=>`<div class="work-overdue-preview-item"><button type="button" class="work-overdue-title" data-workspace-select-task="${esc(t.id)}">${esc(t.title)}</button><small>${esc(t.due)}・${daysLate(t.due,today)}日経過</small>${overdueActions(t,today)}</div>`).join('')}</div><a href="#tasks" class="text-button">期限切れをすべて確認（${rows.length}件）</a>`:''}</aside>`;
  }
  const daySequence=(a,b)=>{const days=[];for(let day=a;day<=b;day=makeDay(day,1))days.push(day);return days;};
  function itemRow(t){
    const selected=typeof location!=='undefined'&&location.hash==='#projects'?projectTaskId:selectedTask;
    return `<div class="work-task-row slim-row ${selected===t.id?'selected':''}">
      <input type="checkbox" data-workspace-complete="${esc(t.id)}" aria-label="${esc(t.title)}の完了" ${t.status==='done'?'checked':''}>
      <button type="button" class="work-task-select" data-workspace-select-task="${esc(t.id)}" aria-pressed="${selected===t.id}">
        <strong>${esc(t.title)}</strong><small class="work-task-sub">${aiStateBadge(t)}<span>${esc(t.project||'未分類')} ・ ${dated(t)}</span></small>
      </button><span>${completedLabel(t)}</span></div>`;
  }
  const taskList=(arr,empty='タスクはありません。')=>arr.length?`<div class="work-task-list">${arr.map(itemRow).join('')}</div>`:`<p class="muted work-empty">${empty}</p>`;
  function visibleTask(id){return value.tasks.find(t=>t.id===id);}
  const progressBar=(done,total)=>`<div class="work-progress-track" role="progressbar" aria-valuenow="${total?Math.round(done/total*100):0}" aria-valuemin="0" aria-valuemax="100" aria-label="タスク完了率"><span style="width:${total?Math.round(done/total*100):0}%"></span></div>`;
  function copyPanel(project,taskId=''){
    const prompts=value.prompts.filter(p=>p.project===project).sort((a,b)=>Number(b.pinned)-Number(a.pinned));
    const related=value.tasks.filter(t=>t.project===project).sort((a,b)=>Number(a.status==='done')-Number(b.status==='done')||b.updatedAt.localeCompare(a.updatedAt));
    const links=value.links;
    return `<section class="work-detail-section work-copy-section"><h3>AI作業依頼：目標 → 現在地 → 結果</h3><p class="muted">目標・タスクの進捗・直近の振り返りを引き継ぎます。テキストをコピーするだけで、AIに自動送信はしません。</p><div class="work-copy-controls">
      ${!taskId?`<label>対象タスク<select data-work-copy-task><option value="">プロジェクト全体</option>${related.map(t=>`<option value="${esc(t.id)}">${esc(t.title)}（${esc(completedLabel(t))}）</option>`).join('')}</select></label>`:''}
      <label>追加する保存済みプロンプト<select data-work-copy-prompt><option value="">追加しない</option>${prompts.map(p=>`<option value="${esc(p.id)}" ${p===prompts[0]&&p.pinned?'selected':''}>${esc(p.title)}</option>`).join('')}</select></label>
      <label>関連リンク<select data-work-copy-link><option value="">追加しない</option>${links.map(l=>`<option value="${esc(l.id)}">${esc(l.title)}</option>`).join('')}</select></label>
      </div><label class="work-copy-instruction">今回AIに頼む作業（任意）<textarea data-work-copy-instruction maxlength="2000" rows="3" placeholder="省略すると対象タスク・直近の次の一手から自動作成します。自由に指定できます。"></textarea></label>
      <div class="workspace-actions"><button type="button" class="button primary" data-workspace-copy-context="${esc(project)}" data-task-id="${esc(taskId)}">${icon('copy')}依頼文をコピー</button>${project?`<button type="button" class="button secondary" data-workspace-new-review="${esc(project)}" data-task-id="${esc(taskId)}">作業結果を記録</button>`:''}</div></section>`;
  }
  function reviewHistory(project,taskId=''){
    const rows=value.reviews.filter(r=>r.project===project&&(!taskId||!r.taskId||r.taskId===taskId)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,5);
    return `<section class="work-detail-section work-review-history"><div class="work-section-head"><h3>作業結果と次への引き継ぎ</h3>${project?`<button class="button secondary" type="button" data-workspace-new-review="${esc(project)}" data-task-id="${esc(taskId)}">＋ 結果を記録</button>`:''}</div>${rows.length?rows.map(r=>`<div class="work-review-entry"><div class="work-review-heading"><strong>${esc(r.createdAt.slice(0,10))} ・ ${esc(r.title)}</strong><span class="${r.verified?'work-verified':''}">${r.verified?'確認済み':'未確認'}</span></div><p><b>結果：</b>${clean(r.outcome)}</p>${r.decisions?`<p><b>決めたこと：</b>${clean(r.decisions)}</p>`:''}${r.issues?`<p><b>残った問題：</b>${clean(r.issues)}</p>`:''}${r.nextAction?`<p><b>次の一手：</b>${clean(r.nextAction)}</p>`:''}<button type="button" class="text-button" data-workspace-delete="reviews:${esc(r.id)}">この記録を削除</button></div>`).join(''):'<p class="muted">まだ結果はありません。作業後に記録すると、次のAI依頼文に引き継がれます。</p>'}</section>`;
  }
  function openReview(project,taskId=''){
    if(!project||!allNames().includes(project))throw Error('先にプロジェクトを選んでください。');
    const form=document.querySelector('#work-review-form');
    form.reset();reviewProject=project;form.elements.project.value=project;
    const related=value.tasks.filter(t=>t.project===project);
    form.elements.taskId.innerHTML='<option value="">プロジェクト全体</option>'+related.map(t=>`<option value="${esc(t.id)}">${esc(t.title)}</option>`).join('');
    form.elements.taskId.value=related.some(t=>t.id===taskId)?taskId:'';
    form.elements.completeTask.disabled=!taskId||value.tasks.find(t=>t.id===taskId)?.status==='done';
    document.querySelector('#work-review-error').textContent='';
    document.querySelector('#work-review-dialog').showModal();
  }
  function copyText(text,message='コピーしました。'){
    const fallback=()=>{const field=document.createElement('textarea');field.value=text;field.setAttribute('readonly','');field.style.position='fixed';field.style.left='-9999px';document.body.append(field);field.select();const ok=document.execCommand('copy');field.remove();if(!ok)throw Error('コピーできませんでした。');toast(message);};
    if(typeof navigator!=='undefined'&&navigator.clipboard?.writeText)navigator.clipboard.writeText(text).then(()=>toast(message),()=>{try{fallback();}catch(e){toast(e.message);}});
    else fallback();
  }
  function jarvisPromptPanel({project='',task=null}={}){
    const periods=[['all','指定なし'],['today','今日'],['last7','直近7日間'],['this_month','今月']];
    const preview=buildJarvisPrompt({projects:value.projects,type:jarvisType,project,task,period:jarvisPeriod,today:localDate()});
    return `<section class="work-detail-section work-jarvis-section" aria-label="ジャビス用プロンプト">
      <div class="work-section-head"><h3>ジャビス用プロンプト</h3><small>コピーしてChatGPT Dotsへ貼り付け</small></div>
      <div class="work-copy-controls">
        <label>プロンプトの種類<select data-jarvis-type="1">${JARVIS_PROMPT_TYPES.map(item=>`<option value="${esc(item.id)}" ${jarvisType===item.id?'selected':''}>${esc(item.label)}</option>`).join('')}</select></label>
        <label>対象期間<select data-jarvis-period="1">${periods.map(([id,label])=>`<option value="${id}" ${jarvisPeriod===id?'selected':''}>${label}</option>`).join('')}</select></label>
      </div>
      <div class="workspace-actions">
        <button type="button" class="button primary" data-workspace-jarvis-copy="${esc(project)}" data-task-id="${esc(task?.id||'')}">${icon('copy')}ジャビス用プロンプトをコピー</button>
      </div>
      <details class="work-jarvis-preview"><summary>生成されるプロンプトを確認</summary><pre class="work-jarvis-text">${esc(preview)}</pre></details>
    </section>`;
  }
  function handoffCard(summary){
    const last=summary.latest;
    if(!last)return '';
    const span=last.startTime||last.endTime?`（${esc(last.startTime||'')}${last.startTime&&last.endTime?'〜':''}${esc(last.endTime||'')}）`:'';
    const outcomeText=last.outcome==='done'?'タスク完了':last.outcome==='continue'?'継続':'';
    return `<section class="work-detail-section work-handoff-card" aria-label="前回の作業引き継ぎ">
      <div class="work-section-head"><h3>前回の作業引き継ぎ</h3><small>${esc(last.date)}${span}${last.minutes>0?' ・ '+timeText(last.minutes):''}${outcomeText?' ・ '+outcomeText:''}</small></div>
      <dl class="work-handoff-list">
        ${last.did?`<div><dt>前回やったこと</dt><dd>${clean(last.did)}</dd></div>`:''}
        ${last.issues?`<div><dt>気づき・課題</dt><dd>${clean(last.issues)}</dd></div>`:''}
        ${last.nextAction?`<div class="work-handoff-next"><dt>次回やること</dt><dd>${clean(last.nextAction)}</dd></div>`:''}
      </dl>
      ${!last.did&&!last.issues&&!last.nextAction?'<p class="muted">前回は時間のみ記録されています。</p>':''}
    </section>`;
  }
  function taskTimerButtons(task,timer,startLabel='作業を開始'){
    if(!workTimer)return '';
    const id=esc(task.id);
    if(timer?.taskId===task.id){
      const toggle=timer.paused
        ?`<button type="button" class="button secondary" data-workspace-work-resume="${id}">再開</button>`
        :`<button type="button" class="button secondary" data-workspace-work-pause="${id}">一時停止</button>`;
      return `${toggle}<button type="button" class="button primary" data-workspace-work-finish="${id}">作業を終了</button>`;
    }
    return task.status==='done'?'':`<button type="button" class="button primary" data-workspace-work-start="${id}">${startLabel}</button>`;
  }
  function detailTask(t,showProjectOverdue=false){
    const records=timeEntries('',t.id),summary=taskWorkSummary(t.id,getTimeRecords(),value.reviews),minutes=summary.totalMinutes,progress=workspaceTaskProgress(t);
    const overdue=showProjectOverdue&&t.due&&t.due<localDate()&&!['done','waiting','someday'].includes(t.status);
    const timerButtons=taskTimerButtons(t,workTimer?.get?.());
    const hasWorkUrl=Boolean((t.workUrl||'').trim());
    const hasMemo=Boolean((t.memo||'').trim());
    const isAi=t.assignee==='ai';
    const hasAiTimes=Boolean(t.aiRequestedAt||t.aiCheckedAt);
    // 中身があるよく使う項目だけ折りたたみの上へ出し、空の項目は今までどおり折りたたみに保つ
    const aiDetailSection=isAi?`<section class="work-detail-section work-ai-details work-ai-details-top" aria-label="AI依頼の状況"><div class="work-section-head"><h3>AI依頼：${esc(t.aiService||'依頼先未設定')}</h3>${aiStateBadge(t)}</div><div class="work-ai-detail-layout"><div class="work-ai-detail-status">${aiStatusControl(t)}</div>${hasAiTimes?`<div class="work-ai-detail-times"><span><strong>依頼日時</strong>${esc(formatStamp(t.aiRequestedAt)||'未記録')}</span><span><strong>確認日時</strong>${esc(formatStamp(t.aiCheckedAt)||'未記録')}</span></div>`:''}</div><p class="muted">${hasAiTimes?`依頼から${t.aiCheckedAt?'確認':'現在'}までの経過：${esc(aiElapsed(t))}（待ち時間は作業時間に含めません）`:'状況を変更すると依頼・確認日時を記録します。待ち時間は作業時間に含めません。'}</p>${t.aiState==='done'&&t.status!=='done'?'<p class="work-ai-task-hint">AIの確認は済んでいますが、このタスクはまだ未完了です。完了した場合は状態を「完了」に変更してください。</p>':''}</section>`:'';
    const taskNoteForm=compact=>`<form class="work-note-form${compact?' work-note-form-top':''}" data-workspace-save-note="tasks" data-id="${esc(t.id)}"><label for="work-task-note">タスクメモ</label>${compact?'':'<p class="muted">作業途中の気づきや次にやることを残せます。</p>'}<textarea id="work-task-note" name="memo" rows="${compact?4:6}" maxlength="10000" placeholder="このタスクについてのメモ">${esc(t.memo||'')}</textarea><button class="button ${compact?'secondary':'primary'}" type="submit">メモを保存</button></form>`;
    return `<section class="panel work-detail" aria-label="タスク詳細">
      <div class="work-detail-head"><div><span class="work-eyebrow">タスク詳細</span><h2>${esc(t.title)}</h2><p class="workspace-meta">${esc(t.project||'未分類')} ・ ${dated(t)}${timeLabel(t)} ・ ${completedLabel(t)}${t.stage?' ・ '+esc(t.stage):''}</p></div><div class="workspace-actions"><button type="button" class="button secondary work-edit" data-workspace-edit="tasks:${esc(t.id)}">編集</button><button type="button" class="button secondary" data-workspace-delete="tasks:${esc(t.id)}">削除</button></div></div>
      <details class="work-inline-date"><summary>日付変更</summary><div class="work-inline-date-fields"><input type="date" value="${esc(t.due)}" aria-label="予定日"><button class="button secondary" data-workspace-inline-date="${esc(t.id)}">変更</button></div></details>
      <label>状態 <select data-workspace-status="${esc(t.id)}">${options(states.slice(2),t.status)}</select></label>
      <div class="work-task-quick"><div><strong>${progress.total?'次にやる作業':'最初の一手'}</strong><p>${progress.next?clean(progress.next):progress.total?'すべてチェック済み':'未設定'}${progress.total?` <small>（${progress.done}/${progress.total}件）</small>`:''}</p>${t.estimateMinutes!=null||minutes>0?`<p class="workspace-meta">${t.estimateMinutes!=null?`見積 ${t.estimateMinutes}分 ・ `:''}累計 ${minutes}分${summary.sessionCount?`（${summary.sessionCount}回）`:''}</p>`:''}</div><div class="work-task-quick-buttons">${timerButtons}${hasWorkUrl?`<a href="${esc(t.workUrl)}" class="button secondary work-quick-link" target="_blank" rel="noopener noreferrer">作業リンクを開く ↗</a>`:''}${isAi?`<button type="button" class="button secondary" data-workspace-task-copy="${esc(t.id)}">依頼文をコピー</button>`:''}<button type="button" class="button ${timerButtons?'secondary':'primary'}" data-workspace-record="${esc(t.id)}">時間を記録</button>${minutes>0?`<span class="work-time-tag">記録済 ${timeText(minutes)}</span>`:''}</div></div>
      ${aiDetailSection}
      ${handoffCard(summary)}
      ${t.steps.length?`<section class="work-detail-section"><h3>作業チェックリスト <small>${t.steps.filter(s=>s.done).length}/${t.steps.length}</small></h3><div class="work-step-list">${t.steps.map((s,i)=>`<label class="work-step"><input type="checkbox" data-workspace-step="${esc(t.id)}" data-index="${i}" ${s.done?'checked':''} ${t.status==='done'?'disabled':''}><span class="${s.done?'checked':''}">${esc(s.text)}</span></label>`).join('')}</div></section>`:''}
      ${hasMemo?taskNoteForm(true):''}
      ${overdue?`<aside class="work-overdue-notice" role="status"><strong>このタスクは期限を${daysLate(t.due,localDate())}日過ぎています</strong><p>予定日は自動変更されません。必要なら変更してください。</p>${overdueActions(t)}</aside>`:''}
      ${t.sourceNotionPage?`<div class="work-task-origin">${/docs\.google\.com\/spreadsheets/i.test(t.sourceNotionUrl)?`スプレッドシートの次回候補から登録：<a href="${esc(t.sourceNotionUrl)}" target="_blank" rel="noopener noreferrer">元のシートを開く</a>`:`Notionの次回候補から登録：<a href="${esc(t.sourceNotionUrl)}" target="_blank" rel="noopener noreferrer">元ページを開く</a>`}</div>`:''}
      <details class="work-detail-extra" data-workspace-detail-expanded="${esc(t.id)}" ${expandedDetailTasks.has(t.id)?'open':''}><summary>${hasMemo?'作業の内容・履歴を表示':'作業の内容・メモ・履歴を表示'}</summary><div class="work-detail-extra-body">
      ${t.dueHistory.length?`<section class="work-detail-section work-deadline-history"><h3>予定日の変更履歴</h3><p class="workspace-meta">最初の期限：${esc((t.originalDue||t.dueHistory[0].from))} ・ 現在の期限：${esc(t.due||'未設定')}</p><details><summary>変更履歴を見る（${t.dueHistory.length}件）</summary><ol>${[...t.dueHistory].reverse().map(h=>`<li>${esc(h.from)} → ${esc(h.to||'日付未定')}（${esc(formatStamp(h.at))}）</li>`).join('')}</ol></details></section>`:''}
      <section class="work-detail-section work-start-guide"><h3>作業の始め方</h3>
        <dl class="work-guide-grid">
          <div><dt>使用ツール</dt><dd>${esc(t.workTools||'未設定')}</dd></div>
          <div><dt>最初の一手</dt><dd>${t.firstStep?clean(t.firstStep):'<span class="muted">未設定（編集から追加できます）</span>'}</dd></div>
          <div><dt>完了条件</dt><dd>${t.taskDoneCriteria?clean(t.taskDoneCriteria):'<span class="muted">未設定</span>'}</dd></div>
        </dl>
        <div class="workspace-actions">${t.workUrl?`<a href="${esc(t.workUrl)}" class="button secondary" target="_blank" rel="noopener noreferrer">作業リンクを開く</a>`:'<span class="muted work-guide-link-empty">作業リンクは未登録です。</span>'}

        </div>

      </section>
      ${t.detail?`<section class="work-detail-section"><h3>タスクの内容</h3><p class="work-long-text">${clean(t.detail)}</p></section>`:''}
      ${(t.waitingFor||t.startCondition||t.reviewDate)?`<section class="work-detail-section"><h3>待機・確認の情報</h3>${t.waitingFor?`<p class="work-long-text"><strong>待機理由：</strong>${clean(t.waitingFor)}</p>`:''}${t.startCondition?`<p class="work-long-text"><strong>作業開始の条件：</strong>${clean(t.startCondition)}</p>`:''}${t.reviewDate?`<p class="workspace-meta">確認目安：${esc(t.reviewDate)}（作業期限とは別）</p>`:''}${['waiting','someday'].includes(t.status)?`<button type="button" class="button secondary" data-workspace-resume="${esc(t.id)}">未着手に戻す</button>`:''}</section>`: ['waiting','someday'].includes(t.status)?`<div class="workspace-actions"><button type="button" class="button secondary" data-workspace-resume="${esc(t.id)}">未着手に戻す</button></div>`:''}

      ${t.repeat?`<section class="work-detail-section"><h3>ルーチン：${esc(repeatLabel(t.repeat))}</h3><p class="muted">完了すると次回分を自動作成します。未完了分は1件のまま残ります。</p><div class="workspace-actions"><button type="button" class="button secondary" data-workspace-skip="${esc(t.id)}">今回だけスキップ</button><button type="button" class="button secondary" data-workspace-stop-repeat="${esc(t.id)}">繰り返しを解除</button></div></section>`:''}
      ${t.status!=='done'?`<div class="workspace-actions"><button type="button" class="button secondary" data-workspace-save-template="${esc(t.id)}">このタスクをテンプレートに保存</button></div>`:''}
      ${t.routineId?`<section class="work-detail-section"><h3>同じルーチンの履歴</h3><p class="muted">完了 ${value.tasks.filter(x=>x.routineId===t.routineId&&x.status==='done'&&!x.skipped).length}回 ・ スキップ ${value.tasks.filter(x=>x.routineId===t.routineId&&x.skipped).length}回</p></section>`:''}
      ${value.prompts.filter(p=>p.project===t.project).length?`<section class="work-detail-section"><h3>このプロジェクトのプロンプト</h3>${[...value.prompts.filter(p=>p.project===t.project)].sort((a,b)=>Number(b.pinned)-Number(a.pinned)).map(p=>`<div class="work-linked-prompt"><span>${p.pinned?'★ ':''}${esc(p.title)}</span><button type="button" class="button secondary" data-workspace-copy="${esc(p.id)}">コピー</button></div>`).join('')}</section>`:''}
      ${jarvisPromptPanel({project:t.project,task:t})}
      ${isAi?copyPanel(t.project,t.id):''}
      ${reviewHistory(t.project,t.id)}
      ${hasMemo?'':taskNoteForm(false)}
      <section class="work-detail-section"><div class="work-section-head"><h3>自分の作業記録：${timeText(minutes)}${summary.sessionCount?`（${summary.sessionCount}回）`:''}</h3><button type="button" class="button secondary" data-workspace-record="${esc(t.id)}">時間を記録</button></div>${recordHistory(records)}</section>
      </div></details>
    </section>`;
  }
  function recordHistory(records){
    if(!records.length)return '<p class="muted">記録はまだありません。</p>';
    const sorted=[...records].sort((a,b)=>b.date.localeCompare(a.date)||(b.endTime||b.startTime||'').localeCompare(a.endTime||a.startTime||'')||String(b.updatedAt||'').localeCompare(String(a.updatedAt||'')));
    return `<ul class="work-record-list">${sorted.slice(0,10).map(r=>{
      const clock=r.startTime||r.endTime?` ${esc(r.startTime||'')}${r.startTime&&r.endTime?'〜':''}${esc(r.endTime||'')}`:'';
      const outcome=r.outcome==='done'?'・完了':r.outcome==='continue'?'・継続':'';
      return `<li><span>${esc(r.date)}${clock} ・ ${esc(r.activity)}${outcome}</span><strong>${timeText(r.minutes)}</strong>${r.note?`<small>${clean(r.note)}</small>`:''}${r.issues?`<small>気づき・課題：${clean(r.issues)}</small>`:''}${r.nextAction?`<small>次回やること：${clean(r.nextAction)}</small>`:''}</li>`;
    }).join('')}</ul>`;
  }
  function detailProject(project){
    const p=value.projects.find(x=>x.title===project),records=timeEntries(project),minutes=records.reduce((s,r)=>s+r.minutes,0);
    const oldNotes=value.notes.filter(x=>(x.project||'未分類')===project),stats=projectTaskStats(value,project,records);
    return `<section class="panel work-detail" aria-label="プロジェクト詳細">
      <div class="work-detail-head"><div><span class="work-eyebrow">プロジェクト詳細</span><h2>${esc(project)}</h2><p class="workspace-meta">作業時間 ${timeText(minutes)} ・ タスク ${value.tasks.filter(t=>t.project===project).length}件</p></div>${p?`<button class="button secondary" type="button" data-workspace-edit="projects:${esc(p.id)}">編集</button>`:`<button class="button secondary" type="button" data-workspace-setup-project="${esc(project)}">目標を設定</button>`}</div>
      <details class="project-advanced"><summary>進捗・目標・作業段階</summary><section class="work-detail-section work-progress-section"><div class="work-section-head"><h3>進捗サマリー</h3><small>登録タスクを集計</small></div><div class="work-progress-count"><strong>${stats.total?stats.percent+'%':'—'}</strong><span>完了 ${stats.done}/${stats.total}件 ・ 待機 ${stats.waiting}件</span></div>${progressBar(stats.done,stats.total)}<div class="work-progress-meta"><span>作業時間 ${timeText(stats.minutes)}</span><span>最終作業日 ${stats.lastDay?esc(stats.lastDay):'記録なし'}</span></div><p class="muted">完了率はタスク数から計算します。ルーチンの過去の完了は重複集計せず、目標達成率とは区別します。</p></section>
      ${(p?.goal||p?.doneCriteria||p?.currentState)?`<section class="work-detail-section"><h3>今回の目標と完了条件</h3>${p.goal?`<p class="work-long-text"><strong>目標：</strong>${clean(p.goal)}</p>`:''}${p.doneCriteria?`<p class="work-long-text"><strong>完了条件：</strong>${clean(p.doneCriteria)}</p>`:''}${p.currentState?`<p class="work-long-text"><strong>現在地・課題：</strong>${clean(p.currentState)}</p>`:''}</section>`:''}
      ${stats.stages.length?`<section class="work-detail-section"><h3>作業段階</h3><p class="muted">段階ごとの完了数は、関連付けたタスクから自動計算されます。</p><div class="work-stage-list">${stats.stages.map((stage,i)=>`<div class="work-stage-item"><div class="work-stage-top"><strong>${i+1}. ${esc(stage.title)}</strong><span>${stage.total?stage.done+'/'+stage.total+'件完了':'タスク未設定'}</span></div>${progressBar(stage.done,stage.total)}<button type="button" class="button secondary" data-workspace-add-stage-task="${esc(stage.title)}" data-project="${esc(project)}">この段階にタスクを追加</button></div>`).join('')}</div>${stats.unassigned?`<p class="muted">段階未設定のタスク：${stats.unassigned}件（既存タスクも編集して関連付けできます）</p>`:''}</section>`:''}
      </details>${p?.description?`<section class="work-detail-section"><h3>概要</h3><p class="work-long-text">${clean(p.description)}</p></section>`:''}
      <section class="work-detail-section"><div class="work-section-head"><h3>プロジェクト別プロンプト</h3><button type="button" class="button secondary" data-workspace-new-prompt="${esc(project)}">追加</button></div>${value.prompts.filter(x=>x.project===project).length?[...value.prompts.filter(x=>x.project===project)].sort((a,b)=>Number(b.pinned)-Number(a.pinned)).map(x=>`<div class="work-linked-prompt"><span>${x.pinned?'★ ':''}${esc(x.title)}</span><button type="button" class="button secondary" data-workspace-copy="${esc(x.id)}">コピー</button><button type="button" class="button secondary" data-workspace-edit="prompts:${esc(x.id)}">編集</button></div>`).join(''):'<p class="muted">まだプロンプトはありません。</p>'}</section>
      ${jarvisPromptPanel({project})}
      ${copyPanel(project)}

      <form class="work-note-form" data-workspace-save-note="projects" data-project="${esc(project)}"><label for="work-project-note">プロジェクトメモ</label><p class="muted">目的・更新方針・今後の予定など。</p><textarea id="work-project-note" name="memo" rows="7" maxlength="10000" placeholder="このプロジェクトで覚えておきたいこと">${esc(p?.memo||'')}</textarea><button class="button primary" type="submit">メモを保存</button></form>
      ${oldNotes.length?`<section class="work-detail-section"><h3>以前のメモ（${oldNotes.length}件）</h3><p class="muted">旧クイックメモを削除せず、このプロジェクト内に表示しています。</p>${oldNotes.map(n=>`<div class="work-legacy-note"><strong>${esc(n.title)}</strong><p class="work-long-text">${clean(n.body)}</p><button type="button" class="button secondary" data-workspace-edit="notes:${esc(n.id)}">編集・移動</button><button type="button" class="button secondary" data-workspace-convert="${esc(n.id)}">タスクにする</button></div>`).join('')}</section>`:''}
      <a href="#prompts">全プロンプト管理</a>
    </section>`;
  }
  function tasks(notionControls='',syncNotice=''){
    const today=localDate(),tomorrow=makeDay(today,1),order=(a,b)=>workspaceTaskSort(a,b,taskSort);
    const all=value.tasks.filter(t=>(!filter||t.project===filter)&&(!search||`${t.title} ${t.detail} ${t.memo} ${t.project} ${t.waitingFor} ${t.startCondition} ${t.firstStep} ${t.steps.map(s=>s.text).join(' ')}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())));
    const byStatus=all.filter(t=>taskView==='all'||(taskView==='pending'?t.status!=='done':t.status===taskView));
    const late=t=>t.due&&t.due<today&&!['waiting','someday','done'].includes(t.status);
    const overdue=byStatus.filter(late);
    const inRange=t=>{
      switch(taskFocus){
        case 'today':return t.due===today;
        case 'upcoming':return t.due>today;
        case 'undated':return !t.due;
        case 'overdue':return late(t);
        default:return true;
      }
    };
    const matched=byStatus.filter(inRange);
    const groups=new Map();
    const dateOrder=t=>!t.due?'2':(t.due<today?'1':'0')+t.due;
    for(const t of [...matched].sort((a,b)=>dateOrder(a).localeCompare(dateOrder(b))||order(a,b))){
      if(taskFocus==='overview'&&late(t))continue;
      const key=t.due||'';
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(t);
    }
    const visible=[...groups.values()].flat();
    const picked=visible.find(t=>t.id===selectedTask)||visible[0];
    selectedTask=picked?.id||'';
    if(!picked)mobileTaskDetail=false;
    const sections=[...groups].map(([day,rows])=>{
      const label=day===today?'今日・'+displayDay(day):day===tomorrow?'明日・'+displayDay(day):day?displayDay(day):'日付未定';
      const limited=!search&&!expandedTaskRows.has(day);
      return `<section class="work-task-group"><h2>${label} <small>${rows.length}件</small></h2>${taskList(limited?rows.slice(0,8):rows)}
        ${rows.length>8&&!search?`<button class="text-button" data-workspace-task-more="${day}">${limited?'残り'+(rows.length-8)+'件を表示':'少なく表示'}</button>`:''}</section>`;
    }).join('');
    const estimate=workspaceEstimateSummary(all,getTimeRecords(),today);
    return `<div class="work-tasks-page${mobileTaskDetail?' mobile-detail-open':''}">
      <header class="compact-controls"><h1>タスク</h1>
        <select id="workspace-range" aria-label="表示範囲">${options(ranges,taskFocus)}</select>
        <select id="workspace-status-filter" aria-label="タスクの状態">${options(states,taskView)}</select>
        <button class="text-button" data-task-options="1" aria-expanded="${taskOptionsOpen}">検索</button>
        <button class="button primary" data-quick-task="tasks" aria-label="タスク追加" data-workspace-new="tasks">＋</button></header>
      ${error?`<p class="notice" role="alert">${esc(error)}</p>`:''}
      ${filter||search||taskSort!=='default'?`<small>${[filter,search,taskSort==='default'?'':'並び替え中'].filter(Boolean).map(esc).join(' ・ ')}</small>`:''}
      ${taskOptionsOpen?`<div class="task-options"><label>タスク検索<input type="search" id="workspace-search" value="${esc(search)}"></label><label>プロジェクト<select id="workspace-project-filter"><option value="">すべて</option>${[...new Set([...names(),...(filter?[filter]:[])])].map(n=>`<option value="${esc(n)}" ${filter===n?'selected':''}>${esc(n)}</option>`).join('')}</select></label><label>グループ内の並び順<select id="workspace-task-sort">${[['default','標準（進行・優先度順）'],['name','タスク名順'],['priority','優先度順'],['estimate','見積もりが短い順']].map(([key,label])=>`<option value="${key}" ${taskSort===key?'selected':''}>${label}</option>`).join('')}</select></label><button type="button" class="button secondary work-filter-clear" data-workspace-task-clear="1">クリア</button></div>`:''}
      ${syncNotice}
      ${taskFocus==='overview'&&overdue.length?`<button type="button" class="text-button" data-workspace-task-focus="overdue">期限を過ぎた未完了タスクが${overdue.length}件あります ›</button>`:''}
      <div class="work-task-layout"><div class="work-board panel">${sections||'<p>この条件のタスクはありません。</p>'}</div>
      <div class="work-tasks-detail-area">${picked?`<button class="button secondary work-mobile-back" data-workspace-task-back="1">一覧に戻る</button>`+detailTask(picked):''}</div></div>
      <details class="task-management"><summary>タスク管理</summary>${notionControls}<a href="#templates">テンプレート管理</a><p>今日の見積もり ${estimate.estimated}分 ・ 今日の実績 ${estimate.actual}分</p></details></div>`;
  }
  function projects(){
    const projectNames=names();if(!projectNames.includes(selectedProject))selectedProject=projectNames[0]||'';
    const projectTasks=value.tasks.filter(t=>t.project===selectedProject);
    if(projectTaskId&&!projectTasks.some(t=>t.id===projectTaskId))projectTaskId='';
    const group=(label,rows)=>rows.length?`<section class="work-task-group"><h2>${label} <small>${rows.length}件</small></h2>${taskList(rows)}</section>`:'';
    const active=projectTasks.filter(t=>['todo','doing'].includes(t.status)).sort(taskOrder);
    const waiting=projectTasks.filter(t=>['waiting','someday'].includes(t.status)).sort(taskOrder);
    const work=group('進行中',active.filter(t=>t.status==='doing'))+group('未着手',active.filter(t=>t.status==='todo'))+
      (waiting.length?`<details data-workspace-task-group="project-waiting" ${expandedTaskGroups.has('project-waiting')?'open':''}><summary>待機中・いつかやる ${waiting.length}件</summary>${taskList(waiting)}</details>`:'');
    const done=projectTasks.filter(t=>t.status==='done').sort((a,b)=>b.completedAt.localeCompare(a.completedAt));
    const hiddenNames=allNames().filter(n=>value.hiddenProjects.includes(n)),projectStats=new Map(projectNames.map(n=>[n,projectTaskStats(value,n)]));
    const history=()=>`<section class="panel">${reviewHistory(selectedProject)}<h3>最近の作業記録</h3><button class="text-button" data-workspace-record-project="${esc(selectedProject)}">時間を記録</button>${recordHistory(timeEntries(selectedProject))}${group('完了済みの履歴',done)}</section>`;
    const content=projectTab==='resources'?detailProject(selectedProject):projectTab==='history'?history():`<section class="panel work-project-tasks">${work||'<p>未完了タスクはありません。</p>'}</section>`;
    return `<div class="project-page"><header class="compact-controls"><h1>プロジェクト</h1><select id="project-switch" aria-label="プロジェクトを選択">${projectNames.map(n=>`<option ${n===selectedProject?'selected':''}>${esc(n)}</option>`).join('')}</select>
      <button type="button" class="text-button" data-goal-sheet="1">目標連携</button>
      ${selectedProject?`<button class="button primary" data-quick-task="project" data-workspace-new-task="${esc(selectedProject)}">＋タスク</button>`:''}</header>
      ${error?`<p class="notice" role="alert">${esc(error)}</p>`:''}
      <div class="work-project-layout project-columns"><nav class="panel work-project-nav ${projectSettingsOpen?'settings-open':''}" aria-label="プロジェクト一覧"><h2>プロジェクト一覧</h2>${projectNames.map(n=>`<button type="button" class="work-project-choice ${selectedProject===n?'selected':''}" data-workspace-select-project="${esc(n)}" aria-pressed="${selectedProject===n}"><span>${esc(n)}</span><small>${projectStats.get(n).total?projectStats.get(n).percent+'%':'—'}</small></button>`).join('')||'<p class="muted">表示中のプロジェクトはありません。</p>'}
        <button type="button" class="work-project-settings-toggle" data-workspace-manage-projects="1" aria-expanded="${projectSettingsOpen}">表示設定（非表示 ${hiddenNames.length}件）${projectSettingsOpen?' ▲':' ▼'}</button>
        ${projectSettingsOpen?`<div class="work-project-settings"><p>非表示にしてもタスク・メモ・時間記録は残り、タスク一覧でも確認できます。</p>${allNames().map(n=>`<div class="work-project-settings-row"><span title="${esc(n)}">${esc(n)}</span><button type="button" class="button secondary" data-workspace-project-visibility="${esc(n)}" data-visible="${value.hiddenProjects.includes(n)?'true':'false'}" aria-label="${esc(n)}を${value.hiddenProjects.includes(n)?'表示':'非表示'}にする">${value.hiddenProjects.includes(n)?'表示する':'隠す'}</button></div>`).join('')||'<p>プロジェクトはまだありません。</p>'}</div>`:''}</nav>
      <div class="project-content">${projectTaskId?`<button class="button secondary" data-project-back="${esc(projectTaskId)}">一覧に戻る</button>${detailTask(visibleTask(projectTaskId),true)}`:
        selectedProject?`<div class="segmented project-tabs">${[['work','作業'],['resources','資料'],['history','履歴']].map(([id,label])=>`<button class="${id===projectTab?'active':''}" aria-pressed="${id===projectTab}" data-project-tab="${id}">${label}</button>`).join('')}</div>${content}`:'<p>プロジェクトを追加してください。</p>'}
      <div class="project-management"><button class="text-button" data-workspace-new="projects">＋ 新規プロジェクト</button><button class="text-button mobile-project-settings" data-workspace-manage-projects="1">表示設定</button></div></div></div></div>`;
  }
  const latestQuickNotes=()=>[...value.quickNotes].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||b.id.localeCompare(a.id));
  const noteDate=iso=>new Date(iso).toLocaleString('ja-JP',{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  function quickInput(id){
    return `<form class="work-quick-form" data-workspace-quick-form="1"><label class="visually-hidden" for="${id}">ひとことメモの本文</label><textarea id="${id}" name="body" maxlength="4000" rows="3" required placeholder="思いついたことをひとこと。プロジェクトは決めなくてOK"></textarea><div class="work-quick-form-foot"><small>タイトル不要・日時は自動保存</small><div class="work-quick-form-actions"><button type="button" class="button secondary" data-workspace-quick-consult-draft="1">${icon('copy')}AI相談用にコピー</button><button type="submit" class="button primary">${icon('plus')}メモを保存</button></div></div></form>`;
  }
  function quickCard(note){
    const linked=value.tasks.find(t=>t.id===note.taskId);
    return `<article class="work-quick-card"><div class="work-quick-card-head"><time datetime="${esc(note.createdAt)}">${esc(noteDate(note.createdAt))}</time><div class="workspace-inline"><button class="icon-button" type="button" data-workspace-quick-edit="${esc(note.id)}" aria-label="メモを編集">${icon('edit')}</button><button class="icon-button" type="button" data-workspace-quick-delete="${esc(note.id)}" aria-label="メモを削除">${icon('trash')}</button></div></div><p class="work-quick-text">${clean(note.body)}</p><div class="work-quick-card-foot"><span class="work-quick-state">${linked?'タスク化済み ・ '+esc(linked.project||'未分類'):'メモ'}</span><div class="work-quick-card-actions"><button type="button" class="button secondary" data-workspace-quick-consult="${esc(note.id)}">${icon('copy')}AI相談用にコピー</button>${linked?`<button type="button" class="button secondary" data-workspace-quick-open-task="${esc(linked.id)}">タスクを開く</button>`:`<button type="button" class="button secondary" data-workspace-quick-to-task="${esc(note.id)}">${icon('plus')}タスクにする</button>`}</div></div></article>`;
  }
  function quickHome(compact=false){
    // The dashboard is for capture, not reviewing the archive; the full list lives at #quick-notes.
    if(compact)return `<section class="panel work-quick-panel home-card home-memo" aria-label="ひとことメモ"><div class="panel-heading"><h2>ひとことメモ</h2><a class="text-button" href="#quick-notes">一覧へ${value.quickNotes.length?'（'+value.quickNotes.length+'件）':''}</a></div>${quickInput('work-quick-home-input')}</section>`;
    const latest=latestQuickNotes().slice(0,3);
    return `<section class="panel work-quick-panel" aria-label="ひとことメモ"><div class="panel-heading"><h2>ひとことメモ</h2><a class="text-button" href="#quick-notes">すべて見る${value.quickNotes.length?'（'+value.quickNotes.length+'件）':''}</a></div>${quickInput('work-quick-home-input')}${latest.length?`<div class="work-quick-recent"><h3>最近のメモ</h3>${latest.map(quickCard).join('')}</div>`:''}</section>`;
  }
  function quickNotesPage(){
    const terms=quickSearch.trim().toLocaleLowerCase(),matched=latestQuickNotes().filter(n=>!terms||n.body.toLocaleLowerCase().includes(terms));
    return `<header class="page-heading"><div><h1>ひとことメモ</h1><p>思いついたことをすぐ保存。必要になったらプロジェクトを選んでタスク化できます。</p></div></header>${error?`<p class="notice" role="alert">${esc(error)}</p>`:''}
      <section class="panel work-quick-panel"><div class="panel-heading"><h2>メモを書く</h2><small>プロジェクト指定なし</small></div>${quickInput('work-quick-page-input')}</section>
      <section class="panel work-quick-panel work-quick-archive"><div class="panel-heading"><h2>メモ一覧 <small>${matched.length}件</small></h2></div><label class="work-quick-search">メモを検索<input id="work-quick-search" type="search" value="${esc(quickSearch)}" placeholder="メモの内容を検索"></label><div class="work-quick-list">${matched.map(quickCard).join('')||`<p class="muted">${terms?'一致するメモはありません。':'メモはまだありません。思いついたことを書いてみましょう。'}</p>`}</div></section>`;
  }
  function homeEvents(){
    const today=localDate(),upcoming=value.events.filter(e=>e.date>=today).sort((a,b)=>a.date.localeCompare(b.date)||(a.time||'').localeCompare(b.time||''));
    // At most one overdue item, so old unchecked events never bury today's upcoming plans.
    const overdue=value.events.filter(e=>e.date<today&&e.status!=='done').sort((a,b)=>b.date.localeCompare(a.date)).slice(0,1);
    const visible=[...overdue,...upcoming].slice(0,3);
    return `<section class="panel home-card home-events" aria-label="予定"><div class="panel-heading"><h2>予定 <small>${value.events.filter(e=>e.status!=='done').length}件</small></h2><a class="text-button" href="#calendar">カレンダーへ</a></div><div class="home-events-list">${visible.map(e=>`<div class="home-event-row ${e.status==='done'?'is-done':''}"><div class="home-event-text"><strong>${esc(e.title)}</strong><small>${esc(e.date.slice(5).replace('-','/'))} ${e.allDay?'終日':esc(e.time||'時刻なし')} ・ ${e.status==='done'?'完了':e.date<today?'日付経過':'予定'}</small></div><button type="button" class="button secondary" data-workspace-event-status="${esc(e.id)}" data-status="${e.status==='done'?'todo':'done'}" aria-label="${esc(e.title)}を${e.status==='done'?'予定に戻す':'完了にする'}">${e.status==='done'?'戻す':'完了'}</button></div>`).join('')||'<p class="muted">予定はありません。</p>'}</div><div class="home-card-actions"><button type="button" class="text-button" data-workspace-new-event="${today}">＋ 予定を追加</button></div></section>`;
  }

  // One daily task board, driven by the existing task store. No automatic rescheduling.
  function actionBoard(){
    const today=localDate(),tomorrow=makeDay(today,1);
    const weekEnd=makeDay(today,6-(new Date(today+'T12:00:00').getDay()+6)%7);
    const eligible=t=>!['waiting','someday'].includes(t.status);
    const rowsOn=day=>{
      const rows=value.tasks.filter(t=>eligible(t)&&t.due===day);
      return rows.sort(taskOrder);
    };
    const count=rows=>rows.filter(t=>t.status!=='done').length;
    const upcoming=value.tasks.filter(t=>eligible(t)&&t.due>=today&&t.due<=weekEnd&&t.status!=='done');
    const undated=value.tasks.filter(t=>eligible(t)&&!t.due).sort(taskOrder);
    const tabs=[['today','今日',count(rowsOn(today))],['tomorrow','明日',count(rowsOn(tomorrow))],['week','今週',upcoming.length],['undated','日付未定',undated.length]];
    const activeDay=actionView==='tomorrow'?tomorrow:actionView==='date'?actionDate:today;
    const card=t=>`<article class="action-todo ${t.status==='done'?'is-done':''}">
      <div class="action-todo-main">
        <button type="button" class="action-todo-title" data-workspace-select-task="${esc(t.id)}">${esc(t.title)}</button>
        <div class="action-todo-meta">${esc(t.project||'未分類')}${t.due?' ・ '+esc(displayDay(t.due)):' ・ 日付未定'}</div>
      </div>
      <label class="action-todo-status-label"><span class="visually-hidden">${esc(t.title)}の状態</span>
        <select class="action-todo-status" data-workspace-status="${esc(t.id)}" aria-label="${esc(t.title)}の状態">
          ${[['todo','未着手'],['doing','進行中'],['waiting','待機中'],['someday','いつかやる'],['done','完了']].map(([key,name])=>`<option value="${key}" ${t.status===key?'selected':''}>${name}</option>`).join('')}
        </select>
      </label>
      ${t.status!=='done'?`<details class="action-todo-date"><summary>予定日を変更</summary><div class="action-todo-date-fields"><input type="date" value="${esc(t.due||activeDay)}" aria-label="${esc(t.title)}の新しい予定日"><button class="button secondary" type="button" data-workspace-action-move="${esc(t.id)}">変更する</button></div></details>`:''}
    </article>`;
    const group=(label,rows)=>{
      const active=rows.filter(t=>t.status!=='done'),done=rows.filter(t=>t.status==='done');
      return `<section class="action-day-group"><h3>${esc(label)} <small>未完了 ${active.length}件</small></h3>
        ${active.length?`<div class="action-todo-list">${active.map(card).join('')}</div>`:'<p class="action-board-empty">未完了のタスクはありません。</p>'}
        ${done.length?`<details class="action-board-completed"><summary>完了済み ${done.length}件</summary><div class="action-todo-list">${done.map(card).join('')}</div></details>`:''}
      </section>`;
    };
    const contents=actionView==='week'
      ?daySequence(today,weekEnd).filter(d=>rowsOn(d).length).map(d=>group(displayDay(d),rowsOn(d))).join('')||'<p class="action-board-empty">今週の残りに予定されたタスクはありません。</p>'
      :actionView==='undated'
        ?group('日付未定（着手可能）',undated)
        :group(displayDay(activeDay),rowsOn(activeDay));
    const overdue=taskBuckets(value.tasks,today).overdue;
    return `<section class="panel action-board" aria-label="日別ToDo">
      <div class="panel-heading action-board-heading"><div><h2>これからやること</h2><p>今日のタスク・明日のタスクを日付で確認。変更・完了もここで操作できます。</p></div><a href="#tasks" class="text-button">タスク一覧へ</a></div>
      <div class="action-board-tabs" role="group" aria-label="タスクの表示期間">${tabs.map(([key,name,n])=>`<button type="button" class="${actionView===key?'active':''}" data-workspace-action-view="${key}" aria-pressed="${actionView===key}">${name}<small>${n}件</small></button>`).join('')}</div>
      <div class="action-board-date"><label for="workspace-action-date">日付を指定</label><input id="workspace-action-date" type="date" value="${esc(activeDay)}"><button type="button" class="text-button" data-workspace-action-view="today">今日に戻る</button></div>
      ${overdue.length?overdueNotice(overdue,true):''}
      <div class="action-board-content">${contents}</div>
      <div class="action-board-footer">${actionView==='undated'?'<button type="button" class="button secondary" data-workspace-new="tasks">＋ タスクを追加</button>':`<button type="button" class="button secondary" data-workspace-new-dated-task="${esc(activeDay)}">＋ ${actionView==='week'?'今日':'この日'}のタスクを追加</button>`}<p>待機中・いつかやるタスクは日別一覧に混ぜません。予定日は自動で繰り越しません。</p></div>
    </section>`;
  }

  function home(compact=false,syncButton=''){
    if(compact){
      const today=localDate();
      const todayTasks=value.tasks.filter(t=>t.due===today).sort((a,b)=>
        Number(b.status==='doing')-Number(a.status==='doing')||
        Number(a.status==='done')-Number(b.status==='done')||
        Number(b.priority==='high')-Number(a.priority==='high')||
        a.title.localeCompare(b.title,'ja'));
      const overdueCount=taskBuckets(value.tasks,today).overdue.length;
      const aiPending=value.tasks.filter(t=>t.assignee==='ai'&&t.status!=='done'&&aiBadgeLabels[t.aiState]);
      const aiReview=aiPending.filter(t=>t.aiState==='review');
      const aiWaiting=aiPending.filter(t=>t.aiState==='requested'||t.aiState==='revision');
      const aiLead=aiReview[0]||aiWaiting[0];
      const timer=workTimer?.get?.();
      const rows=todayTasks.map(t=>{
        const id=esc(t.id),active=timer?.taskId===t.id;
        const actionable=t.status==='todo'||t.status==='doing';
        return `<div class="home-doing-item ${t.status==='done'?'is-done':''}">
          <div class="action-preview-main"><button type="button" class="action-preview-title" data-workspace-select-task="${id}" title="${esc(t.title)}">${esc(t.title)}</button>
          <div class="home-doing-meta">${aiStateBadge(t)}<span class="home-doing-project">${esc(t.project||'未分類')}</span></div></div>
          <span class="home-task-status" data-status="${esc(t.status)}">${esc(completedLabel(t))}</span>
          ${actionable&&!timer?`<button type="button" class="text-button" data-workspace-work-start="${id}">開始</button>`:''}
          ${active?`<button type="button" class="text-button" data-workspace-work-finish="${id}" data-outcome="done">完了・記録</button>`:
            actionable?`<label><input type="checkbox" data-workspace-complete="${id}">完了</label>`:''}
        </div>`;
      });
      return `<section class="panel home-card home-doing" aria-label="今日のタスク">
        <div class="panel-heading"><h2>今日のタスク <small>${todayTasks.length}件</small></h2><button type="button" class="button primary" data-quick-task="home" data-workspace-new-dated-task="today">＋ 今日のタスク</button><a class="text-button" href="#tasks">タスク管理</a></div>
        ${overdueCount?`<a class="text-button" href="#tasks">期限を過ぎた未完了タスクが${overdueCount}件</a>`:''}
        ${aiLead?`<div class="home-ai-summary"><button type="button" class="home-ai-link" data-workspace-select-task="${esc(aiLead.id)}">${aiReview.length?`<span class="work-ai-badge is-review">AI確認待ち ${aiReview.length}件</span>`:''}${aiWaiting.length?`<span class="work-ai-badge is-requested">AI依頼中 ${aiWaiting.length}件</span>`:''}<span class="home-ai-link-go">確認する ›</span></button></div>`:''}
        <div class="home-doing-list">${rows.join('')||'<p class="muted home-doing-empty">今日のタスクはありません。</p>'}</div>
        <div class="home-card-actions">
          <a class="text-button" href="#notion-backlog">次回タスク候補を確認</a>
          <button type="button" class="button secondary" data-slack-report="today" aria-haspopup="dialog">Slackに日報を送信</button>
        </div>
        ${syncButton}</section>`;
    }
    const today=localDate(),b=taskBuckets(value.tasks,today),focus=[...b.overdue,...b.today,...value.tasks.filter(t=>t.status==='doing'&&!b.overdue.includes(t)&&!b.today.includes(t)),...b.upcoming].slice(0,6);
    const personal=value.events.filter(e=>e.date===today).sort((a,b)=>(a.time||'').localeCompare(b.time||''));
    return `
    <section class="panel work-today-events"><div class="panel-heading"><h2>今日の予定</h2><a class="text-button" href="#calendar">カレンダーを見る</a></div>${personal.length?personal.map(e=>`<div class="work-event-row ${e.status==='done'?'is-done':''}"><span class="work-type-dot event"></span><strong>${esc(e.title)}</strong><small>${e.status==='done'?'完了':e.allDay?'終日':esc(e.time||'時刻なし')}</small><button type="button" class="button secondary" data-workspace-event-status="${esc(e.id)}" data-status="${e.status==='done'?'todo':'done'}">${e.status==='done'?'戻す':'完了'}</button></div>`).join(''):'<p class="muted">今日の個人予定はありません。</p>'}<button type="button" class="button secondary" data-workspace-new-event="${today}">＋予定を追加</button></section>
    <section class="panel workspace-home"><div class="panel-heading"><h2>期限・進行中のタスク</h2><a class="text-button" href="#tasks">タスク一覧へ</a></div><div class="workspace-home-stats"><span>今日 ${b.today.length}件</span><span>期限切れ ${b.overdue.length}件</span><span>進行中 ${value.tasks.filter(x=>x.status==='doing').length}件</span></div>${overdueNotice(b.overdue,true)}${b.review.length?`<div class="work-review-reminder"><strong>確認目安が来た待機タスク ${b.review.length}件</strong><p>情報が出たか確認して、作業できるようになったら「未着手」に戻してください。</p>${taskList(b.review.slice(0,3))}<a href="#tasks" class="text-button">待機タスクを確認する</a></div>`:''}${focus.length?taskList(focus):'<p class="muted">今日のタスクはありません。やることを追加できます。</p>'}<div class="workspace-actions"><button type="button" class="button primary" data-workspace-new="tasks">${icon('plus')}タスクを追加</button><a class="button secondary" href="#projects">プロジェクトを開く</a></div></section>`;
  }
  function forecastHTML(day,now=new Date()){
    if(day!==localDate())return '';
    const state=workTimer?.get?.();
    const timer=state?{taskId:state.taskId,startedDate:state.startedDate,
      minutes:Math.floor((workTimer.elapsedMs?.(now.getTime())??0)/60000)}:null;
    const f=dailyWorkForecast(value,getTimeRecords(),day,now.getHours()*60+now.getMinutes(),timer);
    const duration=m=>m<60?m+'分':timeText(m);
    const finishTime=m=>{
      const days=Math.floor(m/1440);
      const prefix=days===0?'':days===1?'翌日 ':days+'日後 ';
      return prefix+[Math.floor(m/60)%24,m%60].map(x=>String(x).padStart(2,'0')).join(':');
    };
    const excluded=[];
    if(f.missing)excluded.push(`見積もり未設定 ${f.missing}件`);
    if(f.exhausted)excluded.push(`見積もり時間を使い切った未完了タスク ${f.exhausted}件`);
    const notes=[];
    if(f.timed)notes.push(`計測分 ${duration(f.timed)}を反映`);
    if(f.blocked)notes.push(`予定・休憩 ${duration(f.blocked)}を加算`);
    if(excluded.length)notes.push(`${excluded.join('、')}は予測外です。`);
    const remaining=f.remaining===0&&excluded.length?'未算出':duration(f.remaining);
    const finish=f.finish===null?'—':finishTime(f.finish);
    const next=calendarFlags.events&&f.nextEvent;
    return `<strong>残り作業 ${remaining}</strong><strong>終了予測 ${finish}</strong><span>今日の見積もり ${duration(f.estimated)}</span>`+
      (next?`<span>次の予定 ${esc(next.time)} ${esc(next.title)}</span>`:'')+
      (notes.length?`<span class="work-forecast-note">${notes.join(' ・ ')}</span>`:'');
  }
  function refreshForecast(){
    if(calendarView!=='day')return;
    const box=document.querySelector('#work-day-forecast');
    if(!box)return;
    const html=forecastHTML(calendarDate);
    if(box.innerHTML!==html)box.innerHTML=html;
  }
  function dailyPlannerHTML(day){
    const today=localDate(),timer=workTimer?.get?.();
    const plan=dailyPlanner(value,day,getTimeRecords(),{today,showTasks:calendarFlags.tasks,showEvents:calendarFlags.events});
    // Merge only the display. Keep event actions and time records independent.
    const lanes=[['self','自分の作業・予定'],['ai','AIに依頼']];
    const timed={
      self:plan.timeline.filter(item=>item.kind==='event'||item.assignee==='self'),
      ai:plan.timeline.filter(item=>item.assignee==='ai')
    };
    const untimed={
      self:[...plan.lanes.events,...plan.lanes.self].filter(item=>!item.time),
      ai:plan.lanes.ai.filter(item=>!item.time)
    };
    const minutes=time=>Number(time.slice(0,2))*60+Number(time.slice(3));
    const firstHour=plan.timeline.reduce((hour,item)=>Math.min(hour,Math.floor(minutes(item.time)/60)),7);
    const lastHour=plan.timeline.reduce((hour,item)=>Math.max(hour,Math.floor(minutes(item.time)/60)+1,
      item.endTime?Math.ceil(minutes(item.endTime)/60):0),22);
    const hours=Array.from({length:lastHour-firstHour},(_,index)=>firstHour+index);
    // Reserve a tap target for a point or a short booking. Only its actual duration is shaded.
    const minTarget=24;
    const gridMinutes=plan.timeline.reduce((end,item)=>Math.max(end,minutes(item.time)+minTarget),
      lastHour*60)-firstHour*60;
    const recordsByTask=new Map();
    const dayRecords=getTimeRecords().filter(r=>!r.deleted&&r.date===day);
    for(const record of dayRecords){
      if(!recordsByTask.has(record.taskId))recordsByTask.set(record.taskId,[]);
      recordsByTask.get(record.taskId).push(record);
    }
    const recordRows=rows=>rows.map(r=>`<li><button type="button" class="text-button" data-edit="${esc(r.id)}">${esc(r.activity||'時間記録')} ・ ${r.minutes}分を編集</button></li>`).join('');
    const displayedTasks=new Set([...plan.lanes.self,...plan.lanes.ai].filter(t=>!t.virtual).map(t=>t.id));
    const otherRecords=dayRecords.filter(r=>!displayedTasks.has(r.taskId));
    const isTiming=item=>!item.virtual&&timer?.taskId===item.id&&(day===today||day===timer.startedDate);
    function plannerActions(item){
      const manual=`<button type="button" class="work-planner-action" data-planner-date="${day}" data-planner-task="${esc(item.id)}">実績を記録</button>`;
      const active=isTiming(item);
      if(!active){
        if(!workTimer||day!==today||!['todo','doing'].includes(item.status))return manual;
        if(timer)return `<small>別のタスクを${timer.paused?'一時停止中':'計測中'}です。</small>${manual}`;
      }
      const status=active?`<small>${timer.paused?'一時停止中':'計測中'} ・ 開始 ${esc(timer.startTime)}</small>`:'';
      const ai=item.assignee==='ai';
      const hint=ai?'<small>依頼文の作成や確認を計測します。AIの応答を待つ間は一時停止してください。</small>':'';
      const buttons=taskTimerButtons(item,timer,ai?'自分の作業を開始':'作業を開始');
      return `${status}${hint}<div class="work-task-quick-buttons">${buttons}${active?'':manual}</div>`;
    }
    const card=item=>{
      if(item.kind==='event')return `<div class="work-planner-card is-event ${item.done?'is-done':''}"><button type="button" class="work-planner-open" data-workspace-edit="events:${esc(item.id)}"><strong>${esc(item.title)}</strong></button><small>${item.allDay?'終日':item.time?`${esc(item.time)}${item.endTime?'〜'+esc(item.endTime):''}`:'時刻未設定'} ・ ${item.done?'完了':'予定'}</small><button type="button" class="work-planner-action" data-workspace-event-status="${esc(item.id)}" data-status="${item.done?'todo':'done'}">${item.done?'戻す':'完了'}</button></div>`;
      const records=recordsByTask.get(item.id)||[];
      const actual=records.reduce((sum,r)=>sum+r.minutes,0);
      const actualLabel=`この日の実績 ${actual}分`;
      const tracking=item.virtual?'':`${item.estimateMinutes!=null?`<small>見積もり ${item.estimateMinutes}分</small>`:''}${records.length?`<details><summary>${actualLabel}</summary><ul>${recordRows(records)}</ul></details>`:`<small>${actualLabel}</small>`}${plannerActions(item)}`;
      return `<div class="work-planner-card ${item.assignee==='ai'?'is-ai':'is-self'} ${item.done?'is-done':''}"><button type="button" class="work-planner-open" data-workspace-select-task="${esc(item.id)}"><strong>${esc(item.title)}</strong></button>${item.virtual?'<small>ルーチン予定（予測）</small>':''}${item.time?`<small>${item.timeType==='依頼'?'依頼時刻':'予定'} ${esc(item.time)}${item.endTime?'〜'+esc(item.endTime):''}</small>`:''}${item.assignee==='ai'?`<small>${esc(item.aiService||'AI')} ・ ${esc(aiNames[item.aiState])}</small>${!item.done?`<select class="work-planner-ai-select" data-workspace-ai-status="${esc(item.id)}" aria-label="${esc(item.title)}のAI状況">${aiOptions(item.aiState)}</select>`:''}`:`<small>${item.done?'完了':'自分の作業'}</small>`}${tracking}</div>`;
    };
    let detailIndex=0;
    const marker=(item,origin=firstHour*60)=>{
      const id=`planner-detail-${detailIndex++}`;
      const time=item.allDay?'終日':item.time||'時刻未設定';
      const when=time+(item.endTime?'〜'+item.endTime:'');
      const start=item.time?minutes(item.time):0;
      const duration=item.endTime?minutes(item.endTime)-start:0;
      const position=item.time?` style="grid-row:${start-origin+1} / span ${Math.max(minTarget,duration)};--duration:${duration}px"`:'';
      return `<button type="button" data-kind="${item.kind}" aria-label="${esc((item.kind==='event'?'予定':item.assignee==='ai'?'AIに依頼':'自分の作業')+' '+when+' '+item.title)}" class="work-planner-marker ${duration?'has-duration':'at-point'} ${item.done?'is-done':''}"${position} popovertarget="${id}" title="${esc(when+' '+item.title)}"><span>${item.time||item.allDay?`<time>${esc(time)}</time> `:''}${esc(item.title)}</span></button>
        <div popover id="${id}" class="work-planner-popover" aria-label="${esc(item.title)}">${card(item)}<button type="button" class="text-button" popovertarget="${id}" popovertargetaction="hide">閉じる</button></div>`;
    };
    // Isolate overlapping tap targets so a single conflict won't narrow the entire day.
    const personalSlots=items=>{
      const groups=[];
      for(const item of items){
        const start=minutes(item.time),end=Math.max(start+minTarget,item.endTime?minutes(item.endTime):0);
        const last=groups.at(-1);
        if(!last||start>=last.end)groups.push({start,end,items:[item]});
        else{last.items.push(item);last.end=Math.max(last.end,end);}
      }
      return groups.map(({start,end,items})=>
        `<div class="work-planner-slots" style="top:${start-firstHour*60}px;--minutes:${end-start}">${items.map(item=>marker(item,start)).join('')}</div>`
      ).join('');
    };
    const hasUntimed=lanes.some(([lane])=>untimed[lane].length);
    return `<div class="work-day-planner"><div class="work-day-summary"><span id="work-day-forecast">${forecastHTML(day)}</span><span><strong>自分の作業記録：${esc(timeText(plan.selfMinutes))}</strong>（入力済みの合計）</span><span>AIタスク：${plan.lanes.ai.length}件</span><span>予定：${plan.lanes.events.length}件</span>${calendarFlags.habits&&day<=localDate()?`<span>習慣：${(value.habits[day]||[]).length}/${HABITS.length}件</span>`:''}</div><p class="muted">${day===today?'今から作業を始め、時間帯が決まった予定や休憩を挟む想定です。':'予定時間と実際の記録時間は別です。'}AIの待ち時間は含めません。AI状況は手動で更新します。</p>
      <div class="work-planner-grid" aria-label="${esc(day)}の1日手帳" style="--minutes:${gridMinutes}">
        <div class="work-planner-heading">時刻</div>${lanes.map(([,label])=>`<div class="work-planner-heading">${label}</div>`).join('')}
        <div class="work-planner-ruler">${hours.map(hour=>`<time>${String(hour).padStart(2,'0')}:00</time>`).join('')}</div>
        ${lanes.map(([lane,label])=>`<section class="work-planner-lane" data-lane="${lane}" aria-label="${label}">${lane==='self'?personalSlots(timed.self):`<div class="work-planner-slots">${timed.ai.map(item=>marker(item)).join('')}</div>`}</section>`).join('')}
        ${hasUntimed?`<div class="work-planner-undated-label">終日・<br>時刻未設定</div>${lanes.map(([lane,label])=>`<section class="work-planner-undated" data-lane="${lane}" aria-label="${label}（終日・時刻未設定）">${untimed[lane].map(item=>marker(item)).join('')}</section>`).join('')}`:''}
      </div>
      <section><h3>この日の作業記録</h3>${otherRecords.length?`<ul>${recordRows(otherRecords)}</ul>`:''}<button type="button" class="button secondary" data-planner-date="${day}">タスクなしで記録</button></section>
      <div class="workspace-actions work-planner-add"><button type="button" class="button secondary" data-workspace-new-dated-task="${esc(day)}">＋タスク</button><button type="button" class="button secondary" data-workspace-new-event="${esc(day)}">＋予定</button><button type="button" class="button secondary" data-workspace-new-ai-task="${esc(day)}">＋AIに依頼</button>${day<=today?`<button type="button" class="button secondary" data-slack-report="${esc(day)}">Slackに日報を送信</button>`:''}</div>
      <p class="muted">時刻未設定のタスクは下段に表示。AI依頼日時はその時刻の目印で、AIが作業していた時間帯ではありません。</p></div>`;
  }
  function calendar(){
    const period=calendarView==='day'?{start:calendarDate,end:calendarDate}:calendarPeriod(calendarView,calendarDate),days=calendarView==='day'?[]:daySequence(period.start,period.end),items=calendarItems(value,period.start,period.end,{...calendarFlags,today:localDate()}),picked=(items[calendarDate]||[]).sort((a,b)=>(a.time||'99:99').localeCompare(b.time||'99:99')||Number(b.kind==='task')-Number(a.kind==='task')),today=localDate();
    const formatItem=x=>x.kind==='habit'?`<div class="work-calendar-entry habit"><span>習慣</span><strong>${x.count}/${x.total} 達成</strong><a href="#habits">確認</a></div>`:x.kind==='event'?`<div class="work-calendar-entry event"><span>${x.done?'完了した予定':'予定'}</span><strong class="${x.done?'is-done':''}">${esc(x.title)}</strong><small>${x.allDay?'終日':esc(x.time||'時刻なし')+(x.endTime?'〜'+esc(x.endTime):'')}</small><button class="button secondary" data-workspace-event-status="${esc(x.id)}" data-status="${x.done?'todo':'done'}">${x.done?'予定に戻す':'完了にする'}</button><button class="button secondary" data-workspace-edit="events:${esc(x.id)}">編集</button><button class="button secondary" data-workspace-delete="events:${esc(x.id)}">削除</button>${value.events.find(e=>e.id===x.id)?.note?`<p>${clean(value.events.find(e=>e.id===x.id).note)}</p>`:''}</div>`:x.kind==='review'?`<div class="work-calendar-entry review"><span>確認目安</span><strong>${esc(x.title)}</strong><button class="button secondary" data-workspace-select-task="${esc(x.id)}">タスクを開く</button></div>`:`<div class="work-calendar-entry task"><span>${x.virtual?'ルーチン予定（予測）':x.done?'完了したタスク':value.tasks.find(t=>t.id===x.id)?.assignee==='ai'?'AIタスク':'タスク'}</span><strong>${esc(x.title)}</strong>${x.time?`<small>${esc(x.time)}${x.endTime?'〜'+esc(x.endTime):''}</small>`:''}<button class="button secondary" data-workspace-select-task="${esc(x.id)}">確認</button></div>`;
    return `<header class="page-heading"><div><h1>カレンダー</h1></div><button type="button" class="button primary" data-workspace-new-dated-task="${esc(calendarDate)}">${icon('plus')}タスクを追加</button></header>${error?`<p class="notice" role="alert">${esc(error)}</p>`:''}
    <section class="panel work-calendar"><div class="work-calendar-toolbar"><div class="segmented">${[['day','1日手帳'],['week','週'],['month','月']].map(([x,l])=>`<button type="button" data-workspace-calendar-view="${x}" class="${calendarView===x?'active':''}" aria-pressed="${calendarView===x}">${l}</button>`).join('')}</div><div class="work-calendar-controls"><button class="button secondary" type="button" data-workspace-calendar-shift="-1">前へ</button><strong>${esc(calendarView==='month'?calendarDate.slice(0,7).replace('-','年')+'月':calendarView==='day'?calendarDate:period.start+' 〜 '+period.end)}</strong><button class="button secondary" type="button" data-workspace-calendar-shift="1">次へ</button><button class="button secondary" type="button" data-workspace-calendar-today="1">今日</button></div></div>
    <div class="work-calendar-filters">${[['tasks','タスク'],['events','予定'],['habits','習慣']].map(([key,label])=>`<label class="work-calendar-filter ${key}"><input type="checkbox" data-workspace-calendar-filter="${key}" ${calendarFlags[key]?'checked':''}> ${label}</label>`).join('')}</div>
    ${calendarView==='day'?dailyPlannerHTML(calendarDate)+picked.filter(x=>x.kind==='review').map(formatItem).join(''):`<div class="work-calendar-grid">${['日','月','火','水','木','金','土'].map(n=>`<div class="work-calendar-weekday">${n}</div>`).join('')}${days.map((day)=>{const entries=items[day]||[];return `<button class="work-calendar-day ${day.slice(0,7)!==calendarDate.slice(0,7)?'outside':''} ${day===calendarDate?'selected':''} ${day===today?'today':''}" type="button" data-workspace-calendar-day="${day}" aria-pressed="${day===calendarDate}" aria-label="${day}：${entries.length}件"><strong>${Number(day.slice(-2))}</strong><span class="work-calendar-dots">${entries.some(e=>e.kind==='task')?'<i class="task"></i>':''}${entries.some(e=>e.kind==='event')?'<i class="event"></i>':''}${entries.some(e=>e.kind==='review')?'<i class="review"></i>':''}${entries.some(e=>e.kind==='habit'&&e.count)?'<i class="habit"></i>':''}</span>${calendarView==='week'?`<small>${entries.filter(e=>e.kind!=='habit').length}件</small>`:''}</button>`;}).join('')}</div>`}
    ${calendarView==='day'?'':`<div class="work-calendar-details"><div class="work-section-head"><h2>${esc(calendarDate)} の予定・タスク</h2><button type="button" class="button secondary" data-workspace-open-planner="${esc(calendarDate)}">1日手帳で見る</button><div class="workspace-actions"><button type="button" class="button secondary" data-workspace-new-event="${esc(calendarDate)}">＋予定</button><button type="button" class="button secondary" data-workspace-new-dated-task="${esc(calendarDate)}">＋タスク</button></div></div>${picked.length?picked.map(formatItem).join(''):'<p class="muted">この日に表示する項目はありません。</p>'}<p class="muted">繰り返しタスクの将来分は表示上の予測です。保存されるのは従来どおり完了・スキップ時の次回分だけです。</p></div>`}</section>`;
  }
  function linksHome(compact=false){
    const links=value.links;
    if(compact)return `<section class="panel work-daily-links home-links" aria-label="よく使うリンク"><div class="panel-heading"><h2>よく使うリンク</h2><a class="text-button" href="#links">${links.length?'すべて見る・編集':'リンクを登録'}</a></div>${links.length?`<div class="home-links-grid">${links.slice(0,6).map(l=>`<a class="home-link-tile" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" title="${esc(l.title)}（新しいタブで開く）"><span class="home-link-label">${esc(l.title)}</span><span class="home-link-arrow" aria-hidden="true">↗</span></a>`).join('')}</div>`:'<p class="muted home-links-empty">リンクを登録すると、ここからすぐ開けます。</p>'}</section>`;
    return `<section class="panel work-daily-links"><div class="panel-heading"><h2>毎日使うリンク</h2><a class="text-button" href="#links">${links.length?'編集・並べ替え':'リンクを登録'}</a></div>${links.length?`<div class="work-link-grid">${links.map(l=>`<a class="work-link-tile" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer"><span class="work-link-avatar" aria-hidden="true">↗</span><span>${esc(l.title)}</span><small>別タブで開く ↗</small></a>`).join('')}</div>`:'<p class="muted">普段確認するサイトを登録すると、ここからすぐ開けます。</p>'}</section>`;
  }
  function links(){
    const ready=suggestedLinks.filter(l=>!value.links.some(x=>x.url===l.url));
    return `<header class="page-heading"><div><h1>毎日使うリンク</h1><p>普段使うサイトに1タップで移動。作業確認のチェックやタスクは増えません。</p></div><button type="button" class="button primary" data-workspace-new="links">${icon('plus')}リンクを追加</button></header>
      ${error?`<p class="notice" role="alert">${esc(error)}</p>`:''}
      <section class="panel work-links-manage"><div class="work-section-head"><h2>登録済みリンク <small>${value.links.length}件</small></h2></div><div class="work-link-manage-list">${value.links.map((l,i)=>`<div class="work-link-manage-row"><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" class="work-link-open"><strong>${esc(l.title)}</strong><small>${esc(l.url)}</small></a><div class="work-link-controls"><button type="button" class="button secondary" data-workspace-move-link="${esc(l.id)}" data-direction="up" ${i===0?'disabled':''} aria-label="${esc(l.title)}を上へ">↑</button><button type="button" class="button secondary" data-workspace-move-link="${esc(l.id)}" data-direction="down" ${i===value.links.length-1?'disabled':''} aria-label="${esc(l.title)}を下へ">↓</button><button type="button" class="button secondary" data-workspace-edit="links:${esc(l.id)}">編集</button><button type="button" class="button secondary" data-workspace-delete="links:${esc(l.id)}">削除</button></div></div>`).join('')||'<p class="muted">まだリンクはありません。下の候補からワンタップで追加できます。</p>'}</div></section>
      ${ready.length?`<section class="panel work-link-suggestions"><h2>登録候補</h2><p class="muted">必要なサイトだけ追加してください。URLはいつでも編集できます。</p><div class="work-link-suggestions-list">${suggestedLinks.map((l,i)=>ready.some(x=>x.url===l.url)?`<button type="button" class="button secondary" data-workspace-suggest-link="${i}">＋ ${esc(l.title)}</button>`:'').join('')}</div></section>`:''}`;
  }
  function habitChecks(day,compact=false){
    const done=new Set(value.habits[day]||[]);
    return `<div class="habit-checks ${compact?'compact':''}">${HABITS.map(h=>`<label class="habit-item ${done.has(h.id)?'done':''}"><input type="checkbox" data-workspace-habit="${h.id}" data-date="${esc(day)}" ${done.has(h.id)?'checked':''}><span>${esc(h.label)}</span></label>`).join('')}</div>`;
  }
  function habitHome(){
    const today=localDate(),completed=(value.habits[today]||[]).length;
    return `<section class="panel habit-home"><div class="panel-heading"><h2>今日の習慣 <small>${completed}/${HABITS.length}</small></h2><a href="#habits" class="text-button">習慣の履歴</a></div>${habitChecks(today,true)}</section>`;
  }
  function habits(){
    const week=habitWeek(value,habitDate),selected=(value.habits[habitDate]||[]).length;
    const available=week.filter(d=>d.date<=localDate());
    const earned=available.reduce((a,d)=>a+d.count,0),possible=available.length*HABITS.length;
    const monthStart=habitDate.slice(0,7)+'-01',monthEnd=formatDay(new Date(Number(habitDate.slice(0,4)),Number(habitDate.slice(5,7)),0,12)),monthDays=daySequence(monthStart,monthEnd),monthEarned=monthDays.filter(d=>d<=localDate()).reduce((s,d)=>s+(value.habits[d]||[]).length,0);
    return `<header class="page-heading"><div><h1>習慣トラッカー</h1><p>プロジェクトとは別に、毎日の4項目をチェックします。</p></div><button type="button" class="button secondary" data-workspace-habit-today="1">今日へ戻る</button></header>
      <div class="habit-layout"><section class="panel"><div class="work-section-head"><div><span class="work-eyebrow">選択日</span><h2>${esc(habitDate)} <small>${selected}/${HABITS.length} 達成</small></h2></div></div>${habitChecks(habitDate)}<p class="muted">チェックはすぐ保存され、クラウド同期の対象になります。</p></section>
      <section class="panel"><div class="work-section-head"><div><span class="work-eyebrow">月曜〜日曜</span><h2>週間の達成率 <strong>${possible?Math.round(earned/possible*100):0}%</strong></h2><p class="muted">今日までの記録で集計</p></div></div><div class="habit-week">${week.map(d=>`<button type="button" data-workspace-habit-day="${esc(d.date)}" class="habit-day ${habitDate===d.date?'selected':''}"><span>${esc(d.date.slice(5))}</span><strong>${d.count}/${HABITS.length}</strong><span class="habit-meter"><span style="width:${d.count/HABITS.length*100}%"></span></span></button>`).join('')}</div><div class="workspace-actions"><button class="button secondary" type="button" data-workspace-habit-shift="-7">前の週</button><button class="button secondary" type="button" data-workspace-habit-shift="7">次の週</button></div></section></div>
    <section class="panel work-habit-month"><div class="work-section-head"><h2>月間の習慣：${esc(habitDate.slice(0,7))} <small>達成 ${monthEarned}回</small></h2><div class="workspace-actions"><button type="button" class="button secondary" data-workspace-habit-month="-1">前月</button><button type="button" class="button secondary" data-workspace-habit-month="1">次月</button></div></div><p class="muted">各日を押すと習慣をチェックできます。未来の日は達成率に含めません。</p><div class="work-habit-month-grid">${['日','月','火','水','木','金','土'].map(x=>`<span class="work-calendar-weekday">${x}</span>`).join('')}${Array.from({length:new Date(monthStart+'T12:00:00').getDay()},()=>'<span class="habit-blank"></span>').join('')}${monthDays.map(d=>{const count=(value.habits[d]||[]).length;return `<button class="habit-month-day ${habitDate===d?'selected':''} ${d>localDate()?'future':''}" data-workspace-habit-day="${d}" type="button" aria-label="${d}：${count}/${HABITS.length}達成"><span>${Number(d.slice(-2))}</span><strong>${d>localDate()?'—':count+'/'+HABITS.length}</strong></button>`}).join('')}</div></section>`;
  }
  function prompts(){
    const matches=value.prompts.filter(p=>!promptFilter||p.project===promptFilter).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.updatedAt.localeCompare(a.updatedAt));
    const options=[...new Set([...names(),...value.prompts.map(p=>p.project).filter(Boolean)])];
    return `<header class="page-heading"><div><h1>プロジェクト別プロンプト</h1><p>指示文を登録して、必要なときにコピーするだけ。AIとの接続設定は不要です。</p></div><button type="button" class="button primary" data-workspace-new="prompts">${icon('plus')}プロンプト追加</button></header>
      <div class="workspace-filter"><label>プロジェクト<select id="workspace-prompt-filter"><option value="">すべて</option>${options.map(n=>`<option value="${esc(n)}" ${promptFilter===n?'selected':''}>${esc(n)}</option>`).join('')}</select></label></div>
      <section class="panel">${jarvisPromptPanel({project:promptFilter})}</section>
      <div class="workspace-cards">${matches.map(p=>`<section class="panel workspace-memo"><div class="panel-heading"><h2>${p.pinned?'★ ':''}${esc(p.title)}</h2><div class="workspace-inline"><button type="button" class="icon-button" data-workspace-edit="prompts:${esc(p.id)}" aria-label="編集">${icon('edit')}</button><button type="button" class="icon-button" data-workspace-delete="prompts:${esc(p.id)}" aria-label="削除">${icon('trash')}</button></div></div><div class="workspace-meta">${esc(p.project||'未分類')} ${p.category?'・ '+esc(p.category):''}</div><p class="workspace-body">${clean(p.body)}</p><div class="workspace-actions"><button type="button" class="button secondary" data-workspace-copy="${esc(p.id)}">プロンプトをコピー</button><button type="button" class="button secondary" data-workspace-pin="${esc(p.id)}">${p.pinned?'固定を解除':'上部に固定'}</button></div></section>`).join('')||'<section class="panel"><p class="muted">このプロジェクトのプロンプトはまだありません。</p></section>'}</div>`;
  }
  function templates(){
    return `<header class="page-heading"><div><h1>タスクテンプレート</h1><p>何度も使う作業内容とチェックリストを保存します。テンプレートからタスクを追加しても、元のテンプレートは残ります。</p></div><button type="button" class="button primary" data-workspace-new="templates">${icon('plus')}テンプレート作成</button></header>
      <p class="muted work-help">使い方：①テンプレートを登録 → ②「この内容でタスク作成」 → ③期限を設定して保存。ルーチンも設定できます。</p>
      <div class="workspace-cards">${[...value.templates].reverse().map(t=>`<section class="panel workspace-memo"><div class="panel-heading"><h2>${esc(t.title)}</h2><div class="workspace-inline"><button type="button" class="icon-button" data-workspace-edit="templates:${esc(t.id)}" aria-label="編集">${icon('edit')}</button><button type="button" class="icon-button" data-workspace-delete="templates:${esc(t.id)}" aria-label="削除">${icon('trash')}</button></div></div><div class="workspace-meta">${esc(t.project||'未分類')} ・ チェック項目 ${t.steps.length}件</div>${t.detail?`<p class="workspace-body">${clean(t.detail)}</p>`:''}${t.steps.length?`<ul class="work-template-steps">${t.steps.map(s=>`<li>${esc(s.text)}</li>`).join('')}</ul>`:''}<div class="workspace-actions"><button type="button" class="button primary" data-workspace-use-template="${esc(t.id)}">この内容でタスク作成</button></div></section>`).join('')||'<section class="panel"><p class="muted">テンプレートはまだありません。よく使う作業を登録してください。</p></section>'}</div>`;
  }
  function quickTask(source,project){
    const dialog=document.querySelector('#quick-task'),form=dialog.querySelector('form');
    const {line,literal,estimate,custom,date}=form.elements;
    const result=form.querySelector('#qt-result'),warning=form.querySelector('#qt-error');
    const preview=form.querySelector('#qt-preview'),days=[...form.querySelectorAll('#qt-days button')];
    const fallback=source==='home'?'今日':'日付未定';
    const presets=[5,10,15,30,45,60,90,120];
    let manualDay,manualTime,composing=false,saving=false;
    estimate.options.length=1;
    for(const n of presets)estimate.add(new Option(n+'分',n));
    estimate.add(new Option('その他','custom'));
    form.elements.project.innerHTML=projectOptions(project);

    function draft(){
      const parsed=parseQuickTask(line.value,literal.checked);
      const day=manualDay??parsed.day??fallback;
      const today=localDate();
      const due=day==='今日'?today:day==='明日'?makeDay(today,1):day==='日付指定'?date.value:'';
      const minutes=manualTime===undefined?parsed.minutes??null:
        manualTime==='custom'?Number(custom.value):Number(manualTime)||null;
      return {title:parsed.title,day,due,estimateMinutes:minutes,project:form.elements.project.value};
    }
    function refresh(){
      warning.textContent='';
      form.querySelector('#qt-toggle').hidden=!line.value.trim()&&!literal.checked;
      try{
        const task=draft();
        preview.textContent=task.title?'登録名　'+task.title+'　／　'+(task.due||task.day):'';
        days.forEach(b=>b.setAttribute('aria-pressed',String(b.textContent===task.day)));
        date.hidden=task.day!=='日付指定';
        if(manualTime===undefined){
          const n=task.estimateMinutes;
          estimate.value=n===null?'':presets.includes(n)?String(n):'custom';
          custom.value=n??'';
        }
        custom.hidden=estimate.value!=='custom';
      }catch(e){preview.textContent='';warning.textContent=e.message;}
    }
    function reset(){
      form.reset();
      manualDay=manualTime=undefined;
      form.elements.project.value=project;
      refresh();
      line.focus();
    }
    function commit(detail){
      if(saving||composing)return;
      saving=true;
      try{
        const {day,...task}=draft();
        if(day==='日付指定'&&!task.due)throw Error('作業予定日を選択してください。');
        const n=task.estimateMinutes;
        if(n!==null&&(!Number.isInteger(n)||n<1||n>1440))throw Error('見積もりは1〜1440分で指定してください。');
        if(detail){dialog.close();open('tasks','',task);return;}
        if(!task.title)throw Error('タスク名を入力してください。');
        const next=workspaceChange(value,'tasks',{...task,status:'todo',priority:'normal',assignee:'self'},'',uid);
        const id=next.tasks.at(-1).id;
        save(next);
        result.querySelector('span').textContent='端末に保存しました。 '+task.title+'（'+(task.due||'日付未定')+'）';
        result.querySelector('button').onclick=()=>{
          if(!visibleTask(id)){warning.textContent='タスクが見つかりません。';return;}
          dialog.close();open('tasks',id);
        };
        result.hidden=false;
        reset();
      }catch(e){warning.textContent=e.message;}
      finally{saving=false;}
    }
    form.oninput=event=>{
      if(event.target===estimate)manualTime=estimate.value;
      refresh();
    };
    for(const b of days)b.onclick=()=>{manualDay=b.textContent;refresh();};
    for(const b of form.querySelectorAll('[data-close]'))b.onclick=()=>dialog.close();
    form.querySelector('#qt-detail').onclick=()=>commit(true);
    line.onpaste=event=>{
      if(/[\r\n]/.test(event.clipboardData.getData('text'))){
        event.preventDefault();warning.textContent='1件ずつ貼り付けてください。';
      }
    };
    const events=new AbortController();
    dialog.addEventListener('close',()=>events.abort(),{once:true});
    line.addEventListener('compositionstart',()=>{composing=true;},{signal:events.signal});
    line.addEventListener('compositionend',()=>{composing=false;refresh();},{signal:events.signal});
    line.onkeydown=event=>{
      if(event.key==='Enter'&&(event.repeat||event.isComposing||composing||event.keyCode===229))event.preventDefault();
    };
    form.onsubmit=event=>{event.preventDefault();event.stopPropagation();commit(false);};
    result.hidden=true;
    dialog.showModal();
    reset();
  }
  function open(type,id='',prefill=null){
    const item=prefill||value[type].find(x=>x.id===id),dialog=document.querySelector('#workspace-dialog'),f=document.querySelector('#workspace-form');
    if(!Object.hasOwn(titles,type))throw Error('入力種類が不正です。');
    pendingQuickNoteId='';formType=type;formId=prefill?'':id;f.reset();document.querySelector('#workspace-title').textContent=`${id?'編集':'追加'}：${titles[type]}`;
    f.elements.title.value=item?.title||'';f.elements.project.innerHTML=projectOptions(item?.project||'');f.elements.project.value=item?.project||'';
    f.elements.description.value=item?.description||'';if(f.elements.goal)f.elements.goal.value=item?.goal||'';if(f.elements.doneCriteria)f.elements.doneCriteria.value=item?.doneCriteria||'';if(f.elements.currentState)f.elements.currentState.value=item?.currentState||'';if(f.elements.stages)f.elements.stages.value=(item?.stages||[]).join('\n');f.elements.body.value=item?.body||'';f.elements.detail.value=item?.detail||'';
    f.elements.memo.value=item?.memo||'';f.elements.due.value=item?.due||'';
    for(const field of ['workTools','workUrl','firstStep','taskDoneCriteria','aiRequest'])if(f.elements[field])f.elements[field].value=item?.[field]||'';
    if(f.elements.startTime)f.elements.startTime.value=item?.startTime||'';
    if(f.elements.endTime)f.elements.endTime.value=item?.endTime||'';
    if(f.elements.assignee)f.elements.assignee.value=item?.assignee||'self';
    if(f.elements.aiService)f.elements.aiService.value=item?.aiService||'';
    if(f.elements.aiState)f.elements.aiState.value=item?.aiState||'not_requested';f.elements.priority.value=item?.priority||'normal';f.elements.status.value=item?.status||'todo';f.elements.category.value=item?.category||'';
    f.elements.steps.value=(item?.steps||[]).map(s=>s.text).join('\n');
    if(f.elements.estimateMinutes)f.elements.estimateMinutes.value=item?.estimateMinutes??'';
    const templateField=document.querySelector('#work-template-picker');
    if(templateField&&f.elements.taskTemplate){templateField.hidden=type!=='tasks'||!!id||!value.templates.length;const picker=f.elements.taskTemplate;picker.innerHTML='<option value="">選択しない</option>'+value.templates.map(t=>`<option value="${esc(t.id)}">${esc(t.project?`${t.project}：${t.title}`:t.title)}</option>`).join('');picker.value='';}
    f.elements.repeatType.value=item?.repeat?.type||'none';f.elements.monthDay.value=String(item?.repeat?.monthDay||1);
    f.querySelectorAll('[name="repeatDay"]').forEach(el=>el.checked=!!item?.repeat?.days.includes(Number(el.value)));
    f.elements.pinned.checked=item?.pinned||false;
    if(f.elements.reviewDate)f.elements.reviewDate.value=item?.reviewDate||'';
    if(f.elements.waitingFor)f.elements.waitingFor.value=item?.waitingFor||'';
    if(f.elements.startCondition)f.elements.startCondition.value=item?.startCondition||'';
    if(f.elements.url)f.elements.url.value=item?.url||'';
    if(f.elements.eventDate)f.elements.eventDate.value=item?.date||calendarDate;
    if(f.elements.allDay)f.elements.allDay.checked=item?.allDay??false;
    if(f.elements.eventTime)f.elements.eventTime.value=item?.time||'';if(f.elements.eventEndTime)f.elements.eventEndTime.value=item?.endTime||'';
    if(f.elements.eventNote)f.elements.eventNote.value=item?.note||'';if(f.elements.eventStatus)f.elements.eventStatus.value=item?.status||'todo';
    for(const wrap of f.querySelectorAll('[data-workspace-types]'))wrap.hidden=!wrap.dataset.workspaceTypes.split(',').includes(type);
    updateRepeatFields();
    updateWaitFields();
    const advanced=document.querySelector('#workspace-task-advanced');if(advanced)advanced.open=type==='projects';
    updateStageOptions(item?.stage||'');
    updateEventTime();
    updateAiFields();
    updateEndSuggestion();
    document.querySelector('#workspace-form-error').textContent='';dialog.showModal();
  }
  function updateStageOptions(selected=''){
    const f=document.querySelector('#workspace-form'),field=document.querySelector('#work-task-stage-field');
    if(!f?.elements.stage||!field)return;
    const project=f.elements.project.value,stages=value.projects.find(p=>p.title===project)?.stages||[];
    field.hidden=formType!=='tasks'||!stages.length;
    f.elements.stage.innerHTML='<option value="">段階を指定しない</option>'+stages.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('');
    f.elements.stage.value=stages.includes(selected)?selected:'';
  }
  function updateEndSuggestion(){
    const button=document.querySelector('#suggest-end');
    if(!button)return;
    const fields=document.querySelector('#workspace-form').elements;
    const start=fields.startTime?.value,minutes=Number(fields.estimateMinutes?.value);
    const [hour,minute]=(start||'').split(':').map(Number);
    const end=hour*60+minute+minutes;
    button.hidden=formType!=='tasks'||!start||!Number.isInteger(minutes)||minutes<1||end>=1440;
    if(button.hidden)return;
    button.dataset.endTime=[Math.floor(end/60),end%60].map(v=>String(v).padStart(2,'0')).join(':');
    button.textContent='終了を '+button.dataset.endTime+' に設定';
  }
  function updateAiFields(){
    const form=document.querySelector('#workspace-form'),settings=document.querySelector('#workspace-ai-settings');
    updateWaitFields();
    if(settings)settings.hidden=formType!=='tasks'||form?.elements.assignee?.value!=='ai';
  }
  function updateEventTime(){
    const f=document.querySelector('#workspace-form'),field=document.querySelector('#work-event-time');
    if(field)field.hidden=formType!=='events'||!!f.elements.allDay?.checked;
    if(formType==='events'&&f.elements.allDay?.checked&&f.elements.eventTime){f.elements.eventTime.value='';if(f.elements.eventEndTime)f.elements.eventEndTime.value='';}
  }
  function updateRepeatFields(){
    const f=document.querySelector('#workspace-form');
    const type=f.elements.repeatType.value;
    const days=document.querySelector('#workspace-weekdays'),month=document.querySelector('#workspace-monthday');
    if(days)days.hidden=type!=='weekly';
    if(month)month.hidden=type!=='monthly';
  }
  function updateWaitFields(){
    const f=document.querySelector('#workspace-form'),field=document.querySelector('#workspace-wait-fields');
    const waiting=['waiting','someday'].includes(f.elements.status.value);
    if(field)field.hidden=formType!=='tasks'||!waiting;
    const review=document.querySelector('#workspace-review-date');
    if(review)review.hidden=formType!=='tasks'||(!waiting&&f.elements.assignee?.value!=='ai');
  }
  function makeSteps(text,old=[]){
    const lines=text.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
    if(lines.length>30||lines.some(v=>v.length>200))throw Error('チェック項目は30件まで、1件200文字までです。');
    return lines.map((t,i)=>({text:t,done:old[i]?.text===t?old[i].done:false}));
  }
  function parseRepeat(f,old){
    const type=f.elements.repeatType.value||'none';
    if(type==='none')return null;
    const rule={type,days:[],monthDay:null};
    if(type==='weekly')rule.days=[...f.querySelectorAll('[name="repeatDay"]:checked')].map(x=>Number(x.value));
    if(type==='monthly')rule.monthDay=Number(f.elements.monthDay.value);
    if(type==='weekly'&&!rule.days.length)throw Error('繰り返す曜日を1つ以上選んでください。');
    const since=f.elements.due.value||localDate();
    // A changed rule/due date establishes a new first occurrence; untouched recurrence keeps its due date.
    const unchanged=old?.repeat&&JSON.stringify(old.repeat)===JSON.stringify(rule)&&old.due===f.elements.due.value;
    return {rule,due:unchanged?old.due:firstRoutineDate(rule,since)};
  }

  function refreshNotionCandidatePrompts(candidates){
    if(error)throw Error(error);
    if(!Array.isArray(candidates))throw Error('次回候補の形式が不正です。');
    const prompts=new Map();
    for(const candidate of candidates){
      if(!candidate||typeof candidate.id!=='string'||!Object.hasOwn(candidate,'prompt'))continue;
      if(typeof candidate.prompt!=='string'||candidate.prompt.length>4000)throw Error('AIプロンプトが長すぎるか形式が不正です。');
      prompts.set(candidate.id,candidate.prompt);
    }
    if(!prompts.size)return 0;
    let updated=0;
    const tasks=value.tasks.map(t=>{
      if(!t.sourceNotionPage||!prompts.has(t.sourceNotionPage))return t;
      const prompt=prompts.get(t.sourceNotionPage);
      if(t.aiRequest===prompt)return t;
      updated++;
      return {...t,aiRequest:prompt,updatedAt:new Date().toISOString()};
    });
    if(updated)save({...value,tasks});
    return updated;
  }
  function promoteNotionCandidate({id,title,url,status,day,project='',prompt='',priority='normal',memo='',role=''}) {
    if(error)throw Error(error);
    if(status!=='対応可能')throw Error('対応可能な候補だけを登録できます。');
    if(typeof id!=='string'||!/^[0-9a-zA-Z_-]{1,64}$/.test(id))throw Error('候補IDが不正です。');
    if(typeof title!=='string'||!title.trim()||title.length>160)throw Error('タスク名を確認してください。');
    if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('実行日を選んでください。');
    if(typeof url!=='string'||!/^https:\/\//i.test(url))throw Error('元の参照先リンクを確認できません。');
    if(typeof project!=='string'||project.length>80)throw Error('プロジェクト名が不正です。');
    if(typeof prompt!=='string'||prompt.length>4000)throw Error('AIプロンプトが長すぎるか形式が不正です。');
    if(typeof memo!=='string'||memo.length>4000)throw Error('根拠・メモが長すぎるか形式が不正です。');
    if(value.tasks.some(t=>t.sourceNotionPage===id))throw Error('この候補はすでにタスク登録されています。');
    const mappedPriority=({high:'high',normal:'normal',low:'low','高':'high','中':'normal','通常':'normal','低':'low'})[priority]||'normal';
    const next=workspaceChange(value,'tasks',{
      title:title.trim(),project,due:day,status:'todo',priority:mappedPriority,detail:memo.trim(),
      workTools:role,assignee:/AI|ChatGPT|Work|Codex|ジャビス/i.test(role)?'ai':'self',sourceNotionPage:id,sourceNotionUrl:url,aiRequest:prompt
    },'',uid);
    save(next);
    return next.tasks.find(t=>t.sourceNotionPage===id)?.id||'';
  }
  function click(button){
    try{
      if(button.dataset.goalSheet){
        if(error)throw Error(error);
        showGoalSheet({get:()=>value,names:allNames,save,storage,key:WORKSPACE_KEY,esc,uid,
          isCurrent:()=>{
            const raw=storage.getItem(WORKSPACE_KEY);
            return !error&&savedSnapshot===JSON.stringify(raw?workspaceValidate(JSON.parse(raw)):workspaceFresh());
          }});
        return true;
      }
      if(button.dataset.quickTask){
        const source=button.dataset.quickTask;
        quickTask(source,source==='project'?button.dataset.workspaceNewTask:source==='tasks'?filter:'');
        return true;
      }
      if(button.dataset.estimatePreset){
        document.querySelector('#workspace-form').elements.estimateMinutes.value=button.dataset.estimatePreset;
        updateEndSuggestion();return true;
      }
      if(button.id==='suggest-end'){
        document.querySelector('#workspace-form').elements.endTime.value=button.dataset.endTime;return true;
      }
      if(button.dataset.plannerDate){
        const task=value.tasks.find(t=>t.id===button.dataset.plannerTask);
        startRecord({date:button.dataset.plannerDate,project:task?.project,taskId:task?.id,activity:task?.title.slice(0,80)});return true;
      }
      if(button.dataset.workspaceActionView!==undefined){
        if(!['today','tomorrow','week','undated'].includes(button.dataset.workspaceActionView))throw Error('表示期間が不正です。');
        actionView=button.dataset.workspaceActionView;render();return true;
      }
      if(button.dataset.workspaceActionMove!==undefined){
        const id=button.dataset.workspaceActionMove;
        const due=button.closest?.('.action-todo')?.querySelector?.('input[type="date"]')?.value||'';
        const task=visibleTask(id);
        if(!task)throw Error('タスクが見つかりません。');
        if(task.due===due){toast('予定日は変更されていません。');return true;}
        save(workspaceSetTaskDate(value,id,due,uid));
        toast('予定日を変更しました。');return true;
      }
      if(button.dataset.workspaceTaskCopy!==undefined){
        const t=visibleTask(button.dataset.workspaceTaskCopy);
        if(!t)throw Error('タスクが見つかりません。');
        const request=t.aiRequest?.trim()||[
          '作業対象：'+t.title,
          t.project?'プロジェクト：'+t.project:'',
          t.detail?'内容：'+t.detail:'',
          t.firstStep?'最初の一手：'+t.firstStep:'',
          t.taskDoneCriteria?'完了条件：'+t.taskDoneCriteria:'',
          t.workTools?'使用ツール：'+t.workTools:'',
          t.workUrl?'参照先：'+t.workUrl:'',
          'この依頼について、指定した作業を進めてください。'
        ].filter(Boolean).join('\n');
        copyText(request);return true;
      }
      if(button.dataset.workspaceQuickEdit){
        const note=value.quickNotes.find(n=>n.id===button.dataset.workspaceQuickEdit);if(!note)throw Error('メモが見つかりません。');
        quickEditId=note.id;const form=document.querySelector('#quick-note-edit-form');form.elements.body.value=note.body;document.querySelector('#quick-note-form-error').textContent='';document.querySelector('#quick-note-dialog').showModal();return true;
      }
      if(button.dataset.workspaceQuickDelete){
        const note=value.quickNotes.find(n=>n.id===button.dataset.workspaceQuickDelete);if(!note)throw Error('メモが見つかりません。');
        if(!confirm('このひとことメモを削除しますか？関連するタスクは削除されません。'))return true;
        save(workspaceDelete(value,'quickNotes',note.id));toast('メモを削除しました。');return true;
      }
      if(button.dataset.workspaceQuickConsult){
        const note=value.quickNotes.find(n=>n.id===button.dataset.workspaceQuickConsult);if(!note)throw Error('メモが見つかりません。');
        const linkedTask=note.taskId?value.tasks.find(t=>t.id===note.taskId)||null:null;
        copyText(buildQuickNoteConsultPrompt({body:note.body,projects:names(),linkedTask}),'AI相談文をコピーしました。');return true;
      }
      if(button.dataset.workspaceQuickConsultDraft!==undefined){
        const form=button.closest?.('[data-workspace-quick-form]');
        const body=form?.elements?.body?.value??form?.querySelector?.('textarea[name="body"]')?.value??'';
        copyText(buildQuickNoteConsultPrompt({body,projects:names()}),'AI相談文をコピーしました。');return true;
      }
      if(button.dataset.workspaceQuickToTask){
        const note=value.quickNotes.find(n=>n.id===button.dataset.workspaceQuickToTask);if(!note)throw Error('メモが見つかりません。');
        if(note.taskId&&value.tasks.some(t=>t.id===note.taskId))throw Error('既にタスク化されています。');
        open('tasks','',{title:quickNoteTaskTitle(note.body),detail:note.body});pendingQuickNoteId=note.id;return true;
      }
      if(button.dataset.workspaceQuickOpenTask){
        const t=visibleTask(button.dataset.workspaceQuickOpenTask);if(!t)throw Error('関連タスクが見つかりません。');
        return click({dataset:{workspaceSelectTask:t.id}});
      }
      if(button.dataset.workspaceReschedule!==undefined||button.dataset.workspaceRescheduleCustom!==undefined){
        const id=button.dataset.workspaceReschedule??button.dataset.workspaceRescheduleCustom;
        const picker=button.closest?.('.work-date-choice')?.querySelector?.('input[type="date"]');
        const due=button.dataset.workspaceRescheduleCustom!==undefined?picker?.value:button.dataset.targetDay;
        const before=visibleTask(id);if(before?.due===due){toast('予定日は変更されていません。');return true;}
        save(workspaceRescheduleTask(value,id,due,uid));toast('予定日を変更しました。元の期限は履歴に残っています。');return true;
      }
      if(button.dataset.workspaceNewReview!==undefined){openReview(button.dataset.workspaceNewReview,button.dataset.taskId||'');return true;}
      if(button.dataset.workspaceEventStatus){save(workspaceSetEventStatus(value,button.dataset.workspaceEventStatus,button.dataset.status,uid));toast(button.dataset.status==='done'?'予定を完了にしました。':'予定に戻しました。');return true;}
      if(button.dataset.workspaceNewEvent){calendarDate=button.dataset.workspaceNewEvent;open('events','',{date:calendarDate});return true;}
      if(button.dataset.workspaceNewDatedTask){open('tasks','',{due:button.dataset.workspaceNewDatedTask==='today'?localDate():button.dataset.workspaceNewDatedTask});return true;}
      if(button.dataset.workspaceNewAiTask){open('tasks','',{due:button.dataset.workspaceNewAiTask,assignee:'ai',aiState:'not_requested'});return true;}
      if(button.dataset.workspaceOpenPlanner){calendarDate=button.dataset.workspaceOpenPlanner;calendarView='day';location.hash='#calendar';render();return true;}
      if(button.dataset.workspaceCalendarDay){calendarDate=button.dataset.workspaceCalendarDay;render();return true;}
      if(button.dataset.workspaceCalendarToday!==undefined){calendarDate=localDate();render();return true;}
      if(button.dataset.workspaceCalendarView){calendarView=button.dataset.workspaceCalendarView;render();return true;}
      if(button.dataset.workspaceCalendarShift){calendarDate=calendarView==='day'?makeDay(calendarDate,Number(button.dataset.workspaceCalendarShift)):calendarView==='week'?makeDay(calendarDate,7*Number(button.dataset.workspaceCalendarShift)):shiftMonth(calendarDate,Number(button.dataset.workspaceCalendarShift));render();return true;}
      if(button.dataset.workspaceHabitMonth){habitDate=shiftMonth(habitDate,Number(button.dataset.workspaceHabitMonth));render();return true;}
      if(button.dataset.workspaceResume){save(workspaceSetTaskStatus(value,button.dataset.workspaceResume,'todo',localDate(),uid));toast('未着手に戻しました。');return true;}
      if(button.dataset.workspaceMoveLink){save(workspaceMoveLink(value,button.dataset.workspaceMoveLink,button.dataset.direction));return true;}
      if(button.dataset.workspaceSuggestLink!==undefined){const l=suggestedLinks[Number(button.dataset.workspaceSuggestLink)];if(!l)throw Error('リンク候補が見つかりません。');if(value.links.some(x=>x.url===l.url))throw Error('このURLは登録済みです。');save(workspaceChange(value,'links',l,'',uid));toast('リンクを追加しました。');return true;}
      if(button.dataset.workspaceInlineDate!==undefined){const id=button.dataset.workspaceInlineDate,due=button.closest('.work-inline-date')?.querySelector('input[type="date"]')?.value;const task=visibleTask(id);if(task?.due===due)return true;save(workspaceSetTaskDate(value,id,due,uid));toast('予定日を変更しました。');return true;}
      if(button.dataset.workspaceTaskClear!==undefined){filter='';search='';taskView='pending';taskFocus='overview';taskSort='default';selectedTask='';mobileTaskDetail=false;render();return true;}
      if(button.dataset.workspaceApplyTemplate!==undefined){const f=document.querySelector('#workspace-form');if(formType!=='tasks'||formId)return true;const t=value.templates.find(x=>x.id===f.elements.taskTemplate.value);if(!t){toast('テンプレートを選択してください。');return true;}const p=workspaceTemplatePayload(t);f.elements.title.value=p.title;f.elements.project.innerHTML=projectOptions(p.project);f.elements.project.value=p.project;f.elements.detail.value=p.detail;f.elements.priority.value=p.priority;f.elements.steps.value=p.steps.map(s=>s.text).join('\n');if(f.elements.estimateMinutes)f.elements.estimateMinutes.value=p.estimateMinutes??'';updateEndSuggestion();updateStageOptions();toast('テンプレートを入力欄に反映しました。');return true;}
      if(button.dataset.workspaceNew){open(button.dataset.workspaceNew);return true;}
      if(button.dataset.workspaceNewPrompt!==undefined){open('prompts','',{project:button.dataset.workspaceNewPrompt});return true;}
      if(button.dataset.workspaceNewTask!==undefined){open('tasks','',{project:button.dataset.workspaceNewTask});return true;}
      if(button.dataset.workspaceAddStageTask!==undefined){open('tasks','',{project:button.dataset.project,stage:button.dataset.workspaceAddStageTask});return true;}
      if(button.dataset.workspaceSetupProject!==undefined){open('projects','',{title:button.dataset.workspaceSetupProject});return true;}
      if(button.dataset.workspaceWorkStart){workTimer?.start?.(button.dataset.workspaceWorkStart);return true;}
      if(button.dataset.workspaceWorkPause){workTimer?.pause?.();return true;}
      if(button.dataset.workspaceWorkResume){workTimer?.resume?.();return true;}
      if(button.dataset.workspaceWorkFinish){workTimer?.finish?.(button.dataset.outcome);return true;}
      if(button.dataset.workspaceJarvisCopy!==undefined){
        const container=button.closest?.('.work-jarvis-section');
        const type=container?.querySelector?.('[data-jarvis-type]')?.value||jarvisType;
        const period=container?.querySelector?.('[data-jarvis-period]')?.value||jarvisPeriod;
        const task=button.dataset.taskId?visibleTask(button.dataset.taskId):null;
        copyText(buildJarvisPrompt({projects:value.projects,type,project:button.dataset.workspaceJarvisCopy,task,period,today:localDate()}));
        return true;
      }
      if(button.dataset.workspaceCopyContext!==undefined){
        const container=button.closest?.('.work-copy-section'),promptId=container?.querySelector?.('[data-work-copy-prompt]')?.value||'',linkId=container?.querySelector?.('[data-work-copy-link]')?.value||'',taskId=button.dataset.taskId||container?.querySelector?.('[data-work-copy-task]')?.value||'',instruction=container?.querySelector?.('[data-work-copy-instruction]')?.value||'';
        copyText(buildWorkspaceRequest({workspace:value,project:button.dataset.workspaceCopyContext,taskId,promptId,linkId,instruction}));return true;
      }
      if(button.dataset.workspaceUseTemplate){const t=value.templates.find(x=>x.id===button.dataset.workspaceUseTemplate);if(!t)throw Error('テンプレートがありません。');open('tasks','',workspaceTemplatePayload(t));return true;}
      if(button.dataset.workspaceSaveTemplate){const t=visibleTask(button.dataset.workspaceSaveTemplate);if(!t)throw Error('タスクがありません。');open('templates','',workspaceTemplatePayload(t));return true;}
      if(button.dataset.workspaceSkip){const t=visibleTask(button.dataset.workspaceSkip);if(!t?.repeat)throw Error('ルーチンがありません。');if(!confirm('今回分だけスキップして、次の予定を作成しますか？'))return true;const next=workspaceAdvanceTask(value,t.id,localDate(),uid,true);selectedTask=next.tasks.find(x=>x.routineId===(t.routineId||t.id)&&x.status!=='done')?.id||'';save(next);toast('次回分を作成しました。');return true;}
      if(button.dataset.workspaceStopRepeat){const t=visibleTask(button.dataset.workspaceStopRepeat);if(!t?.repeat)throw Error('ルーチンがありません。');if(!confirm('このタスクの繰り返しを解除しますか？タスク自体は残ります。'))return true;save(workspaceChange(value,'tasks',{repeat:null},t.id,uid));toast('繰り返しを解除しました。');return true;}
      if(button.dataset.workspacePin){const p=value.prompts.find(x=>x.id===button.dataset.workspacePin);if(!p)throw Error('プロンプトがありません。');save(workspaceChange(value,'prompts',{pinned:!p.pinned},p.id,uid));return true;}
      if(button.dataset.workspaceEdit){const [type,id]=button.dataset.workspaceEdit.split(':');open(type,id);return true;}
      if(button.dataset.taskOptions){taskOptionsOpen=!taskOptionsOpen;render();if(taskOptionsOpen)document.querySelector('#workspace-search')?.focus?.();return true;}
      if(button.dataset.projectTab){projectTab=button.dataset.projectTab;projectTaskId='';render();return true;}
      if(button.dataset.projectBack){
        const id=projectTaskId;projectTaskId='';render();window.scrollTo?.(0,projectListPosition);
        const row=[...document.querySelectorAll('[data-workspace-select-task]')].find(el=>el.dataset.workspaceSelectTask===id);
        row?.focus({preventScroll:true});row?.scrollIntoView({block:'nearest'});return true;
      }
      if(button.dataset.workspaceSelectProject!==undefined){selectedProject=button.dataset.workspaceSelectProject;try{storage.setItem('toki-last-project',selectedProject);}catch{/* Keep the in-memory selection. */}projectTaskId='';projectTab='work';projectSettingsOpen=false;render();return true;}
      if(button.dataset.workspaceOverview!==undefined){projectTaskId='';projectTab='resources';render();return true;}
      if(button.dataset.workspaceTaskBack!==undefined){
        mobileTaskDetail=false;render();
        window.scrollTo?.(0,taskListPosition);
        const row=document.querySelector('.work-task-row.selected .work-task-select');
        row?.focus?.({preventScroll:true});
        row?.scrollIntoView?.({block:'nearest'});
        return true;}
      if(button.dataset.workspaceTaskFocus!==undefined){taskFocus=button.dataset.workspaceTaskFocus;selectedTask='';mobileTaskDetail=false;render();return true;}
      if(button.dataset.workspaceTaskMore!==undefined){const key=button.dataset.workspaceTaskMore;if(expandedTaskRows.has(key))expandedTaskRows.delete(key);else expandedTaskRows.add(key);render();return true;}
      if(button.dataset.workspaceSelectTask){
        if(location.hash==='#projects'){
          projectListPosition=window.scrollY;projectTaskId=button.dataset.workspaceSelectTask;render();
          if(window.innerWidth<=600)document.querySelector('.work-detail')?.scrollIntoView?.({block:'start'});
          return true;
        }
        if(location.hash==='#tasks')taskListPosition=window.scrollY;
        const task=visibleTask(button.dataset.workspaceSelectTask);
        if(!task)return true;
        selectedTask=task.id;
        mobileTaskDetail=window.innerWidth<=600;
        if(location.hash!=='#tasks'){
          taskFocus=task.due&&task.due<localDate()&&['todo','doing'].includes(task.status)?'overdue':'overview';
          taskView=task.status==='done'?'all':'pending';
          filter='';search='';location.hash='#tasks';
        }
        render();
        if(mobileTaskDetail)document.querySelector('.work-mobile-back')?.scrollIntoView?.({block:'start'});
        return true;
      }
      if(button.dataset.workspaceManageProjects!==undefined){projectSettingsOpen=!projectSettingsOpen;render();return true;}
      if(button.dataset.workspaceProjectVisibility!==undefined){
        const project=button.dataset.workspaceProjectVisibility,visible=button.dataset.visible==='true';
        if(!allNames().includes(project))throw Error('プロジェクトが見つかりません。');
        save(workspaceSetProjectVisibility(value,project,visible));
        toast(visible?'プロジェクトを再表示しました。':'プロジェクトを非表示にしました。');return true;
      }
      if(button.dataset.workspaceRecord){const t=visibleTask(button.dataset.workspaceRecord);if(!t)throw Error('タスクがありません。');startRecord({project:t.project,taskId:t.id});return true;}
      if(button.dataset.workspaceRecordProject!==undefined){startRecord({project:button.dataset.workspaceRecordProject});return true;}
      if(button.dataset.workspaceHabitShift){const d=new Date(habitDate+'T12:00:00');d.setDate(d.getDate()+Number(button.dataset.workspaceHabitShift));habitDate=localDate(d);render();return true;}
      if(button.dataset.workspaceHabitDay){habitDate=button.dataset.workspaceHabitDay;render();return true;}
      if(button.dataset.workspaceHabitToday!==undefined){habitDate=localDate();render();return true;}
      if(button.dataset.workspaceDelete){const [type,id]=button.dataset.workspaceDelete.split(':');if(type==='tasks'){
          const task=value.tasks.find(t=>t.id===id);if(!task)throw Error('タスクが見つかりません。');
          if(!confirm(`「${task.title}」を削除しますか？\nNotionに連携済みの場合は次回の同期でNotion側もアーカイブします。\n作業時間の記録は残ります。`))return true;
          selectedTask='';save(workspaceDelete(value,type,id));toast('タスクを削除しました。Notion側には同期時に反映されます。');return true;
        }
        if(!confirm('この項目を削除しますか？先にバックアップを保存してください。'))return true;save(workspaceDelete(value,type,id));toast('削除しました。');return true;}
      if(button.dataset.workspaceConvert){const note=value.notes.find(x=>x.id===button.dataset.workspaceConvert);if(!note)throw Error('メモがありません。');open('tasks','',{title:note.title,detail:note.body,project:note.project});return true;}
      if(button.dataset.workspaceCopy){
        const p=value.prompts.find(x=>x.id===button.dataset.workspaceCopy);if(!p)throw Error('プロンプトがありません。');
        copyText(p.body);return true;
      }
    }catch(e){toast(e.message);return true;}return false;
  }
  function change(target){
    if(['estimateMinutes','startTime'].includes(target.name)){updateEndSuggestion();return true;}
    if(target.id==='workspace-action-date'){
      const date=target.value;
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||formatDay(new Date(date+'T12:00:00'))!==date||date<'1900-01-01'||date>'2200-12-31'){toast('正しい日付を指定してください。');return true;}
      actionDate=date;actionView='date';render();return true;
    }
    if(target.dataset?.jarvisType){jarvisType=target.value;render();return true;}
    if(target.dataset?.jarvisPeriod){jarvisPeriod=target.value;render();return true;}
    if(target.id==='workspace-prompt-filter'){promptFilter=target.value;render();return true;}
    if(target.dataset?.workspaceCalendarFilter){calendarFlags[target.dataset.workspaceCalendarFilter]=target.checked;render();return true;}
    if(target.id==='workspace-project-name' || (target.name==='project'&&target.closest?.('#workspace-form'))){updateStageOptions();return true;}
    if(target.name==='taskId'&&target.closest?.('#work-review-form')){const task=value.tasks.find(t=>t.id===target.value);const f=document.querySelector('#work-review-form');f.elements.completeTask.disabled=!task||task.status==='done';if(f.elements.completeTask.disabled)f.elements.completeTask.checked=false;return true;}
    if(target.name==='allDay'){updateEventTime();return true;}
    if(target.name==='assignee'&&target.closest?.('#workspace-form')){updateAiFields();return true;}
    if(target.dataset?.workspaceAiStatus){
      try{save(workspaceSetAiState(value,target.dataset.workspaceAiStatus,target.value,uid));toast('AI依頼の状況を更新しました。');}
      catch(e){toast(e.message);render();}return true;
    }
    if(target.name==='repeatType'){updateRepeatFields();return true;}
    if(target.name==='status'&&formType==='tasks'){updateWaitFields();return true;}
    if(target.dataset?.workspaceStep!==undefined){try{save(workspaceToggleTaskStep(value,target.dataset.workspaceStep,Number(target.dataset.index),uid));}catch(e){toast(e.message);render();}return true;}
    if(target.id==='workspace-task-sort'){if(['default','name','priority','estimate'].includes(target.value)){taskSort=target.value;render();}return true;}
    if(target.id==='workspace-project-filter'){filter=target.value;selectedTask='';mobileTaskDetail=false;render();return true;}
    if(target.id==='project-switch')return click({dataset:{workspaceSelectProject:target.value}});
    if(target.id==='workspace-range')return click({dataset:{workspaceTaskFocus:target.value}});
    if(target.dataset?.workspaceComplete)return change({dataset:{workspaceStatus:target.dataset.workspaceComplete},value:target.checked?'done':'todo'});
    if(target.id==='workspace-status-filter'){taskView=target.value;selectedTask='';mobileTaskDetail=false;render();return true;}
    if(target.dataset?.workspaceStatus!==undefined){
      try{
        const t=visibleTask(target.dataset.workspaceStatus);
        if(!t)throw Error('タスクが見つかりません。');
        if(!['todo','doing','waiting','someday','done'].includes(target.value))throw Error('タスクの状態が不正です。');
        if(t.status!==target.value){const next=workspaceSetTaskStatus(value,t.id,target.value,localDate(),uid);if(t.repeat&&target.value==='done')selectedTask=next.tasks.find(x=>x.routineId===(t.routineId||t.id)&&x.status!=='done')?.id||'';save(next);toast(t.repeat&&target.value==='done'?'完了しました。次回分のタスクを作成しました。':'ステータスを更新しました。');if(target.value==='done')onTaskCompleted?.({taskId:t.id,project:t.project,title:t.title});}
      }catch(e){toast(e.message);render();}
      return true;
    }
    if(target.dataset?.workspaceHabit){try{save(workspaceToggleHabit(value,target.dataset.date,target.dataset.workspaceHabit));toast('習慣を保存しました。');}catch(e){toast(e.message);render();}return true;}
    return false;
  }
  function input(target){
    if(target.id==='work-quick-search'){quickSearch=target.value;const cursor=target.selectionStart;render();const field=document.querySelector('#work-quick-search');if(field){field.focus();field.setSelectionRange(cursor,cursor);}return true;}
    if(target.id!=='workspace-search')return false;
    search=target.value;if(search)selectedTask='';const cursor=target.selectionStart;render();const field=document.querySelector('#workspace-search');if(field){field.focus();field.setSelectionRange(cursor,cursor);}return true;
  }
  document.querySelector('#workspace-form').addEventListener('submit',event=>{
    event.preventDefault();try{
      const f=event.currentTarget,payload={title:f.elements.title.value.trim(),project:f.elements.project.value};
      if(formType==='links'){payload.project='';payload.url=f.elements.url.value.trim();}
      if(formType==='events'){Object.assign(payload,{project:'',date:f.elements.eventDate.value,allDay:f.elements.allDay.checked,time:f.elements.allDay.checked?'':f.elements.eventTime.value,endTime:f.elements.allDay.checked?'':(f.elements.eventEndTime?.value||''),note:f.elements.eventNote.value,status:f.elements.eventStatus?.value||'todo',completedAt:(f.elements.eventStatus?.value==='done')?(value.events.find(e=>e.id===formId)?.completedAt||new Date().toISOString()):''});}
      if(formType==='tasks'){
        const old=value.tasks.find(t=>t.id===formId);
        const rpt=parseRepeat(f,old);
        const assignee=f.elements.assignee?.value||'self',aiState=f.elements.aiState?.value||'not_requested';
        const previous=old?.assignee==='ai'?old:{assignee:'ai',aiState:'not_requested',aiRequestedAt:'',aiCheckedAt:''};
        const stateFields=assignee==='ai'?workspaceAiPatch(previous,aiState):{aiState:'not_requested',aiRequestedAt:'',aiCheckedAt:''};
        Object.assign(payload,{assignee,aiService:assignee==='ai'?(f.elements.aiService?.value.trim()||''):'',
          aiState:assignee==='ai'?aiState:'not_requested',aiRequestedAt:assignee==='ai'?(stateFields.aiRequestedAt??previous.aiRequestedAt):'',aiCheckedAt:assignee==='ai'?(stateFields.aiCheckedAt??previous.aiCheckedAt):'',
          workTools:f.elements.workTools?.value.trim()||'',workUrl:f.elements.workUrl?.value.trim()||'',firstStep:f.elements.firstStep?.value.trim()||'',taskDoneCriteria:f.elements.taskDoneCriteria?.value.trim()||'',aiRequest:f.elements.aiRequest?.value.trim()||'',startTime:f.elements.startTime?.value||'',endTime:f.elements.endTime?.value||'',stage:f.elements.stage?.value||'',due:rpt?.due||f.elements.due.value,status:f.elements.status.value,priority:f.elements.priority.value,detail:f.elements.detail.value,memo:f.elements.memo.value,steps:makeSteps(f.elements.steps.value,old?.steps),repeat:rpt?.rule||null,reviewDate:f.elements.reviewDate?.value||'',waitingFor:f.elements.waitingFor?.value||'',startCondition:f.elements.startCondition?.value||''});
        if(old?.due&&old.due!==payload.due){payload.dueHistory=[...old.dueHistory,{from:old.due,to:payload.due,at:new Date().toISOString()}].slice(-40);payload.originalDue=old.originalDue||old.due;}
        if(old?.status==='done'&&payload.repeat)throw Error('完了履歴にはルーチンを設定できません。新しいタスクを作成してください。');
      }
      if(['tasks','templates'].includes(formType)){const raw=f.elements.estimateMinutes?.value??'';payload.estimateMinutes=raw===''?null:Number(raw);}
      if(formType==='templates')Object.assign(payload,{detail:f.elements.detail.value,priority:f.elements.priority.value,steps:makeSteps(f.elements.steps.value)});
      if(formType==='projects'){
        const stages=(f.elements.stages?.value||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
        if(stages.length>12||stages.some(s=>s.length>100)||new Set(stages).size!==stages.length)throw Error('作業段階は12件まで・各100文字以内・同名不可です。');
        Object.assign(payload,{description:f.elements.description.value,memo:f.elements.memo.value,goal:f.elements.goal?.value||'',doneCriteria:f.elements.doneCriteria?.value||'',currentState:f.elements.currentState?.value||'',stages});
      }
      if(formType==='notes'||formType==='prompts')payload.body=f.elements.body.value;
      if(formType==='prompts'){payload.category=f.elements.category.value;payload.pinned=f.elements.pinned.checked;if(!payload.body.trim())throw Error('プロンプトの本文を入力してください。');}
      if(formType==='projects'&&value.projects.some(p=>p.title===payload.title&&p.id!==formId))throw Error('同じ名前のプロジェクトは既にあります。');
      if(formType==='projects'&&formId){const prev=value.projects.find(p=>p.id===formId);if(prev&&prev.title!==payload.title&&([...value.tasks,...value.notes,...value.prompts,...value.templates,...value.reviews].some(x=>x.project===prev.title)||getTimeRecords().some(r=>r.project===prev.title)))throw Error('記録があるプロジェクトの名前は変更できません。');}
      let next=workspaceChange(value,formType,payload,formId,uid);
      if(formType==='projects'&&formId){
        const before=value.projects.find(p=>p.id===formId),oldStages=before?.stages||[],newStages=payload.stages;
        if(before){
          // Preserve links by name on reorder; by original position on rename.
          const updated=next.tasks.map(t=>{
            if(t.project!==payload.title||!t.stage||newStages.includes(t.stage))return t;
            const previousIndex=oldStages.indexOf(t.stage);
            return {...t,stage:previousIndex<0||newStages.length<oldStages.length?'':(newStages[previousIndex]||''),updatedAt:new Date().toISOString()};
          });
          next=workspaceValidate({...next,tasks:updated});
        }
      }
      if(formType==='tasks'&&payload.status==='done'){
        const id=formId||next.tasks.at(-1)?.id;
        const old=value.tasks.find(t=>t.id===formId);
        if(!old||old.status!=='done'){
          // Save the edited/new task as pending first, then complete it exactly once.
          next=workspaceChange(next,'tasks',{status:'todo'},id,uid);
          next=workspaceAdvanceTask(next,id,localDate(),uid);
        }
      }
      if(formType==='tasks'&&pendingQuickNoteId){
        const source=value.quickNotes.find(n=>n.id===pendingQuickNoteId);
        if(!source||source.taskId&&value.tasks.some(t=>t.id===source.taskId))throw Error('元のメモが変更されました。メモ一覧からやり直してください。');
        const created=next.tasks.at(-1);if(!created)throw Error('タスクを作成できませんでした。');
        next=workspaceChange(next,'quickNotes',{taskId:created.id},source.id,uid);
      }
      if(formType==='tasks'){
        const savedId=next.tasks.find(t=>t.id===formId&&t.status!=='done')?.id||next.tasks.at(-1)?.id||'';
        if(location.hash==='#projects'){projectTaskId=savedId;if(payload.project)selectedProject=payload.project;}
        else selectedTask=savedId;
      }
      if(formType==='projects')selectedProject=payload.title;
      if(formType==='events')calendarDate=payload.date;
      const completedFromEdit=formType==='tasks'&&formId&&payload.status==='done'?value.tasks.find(t=>t.id===formId&&t.status!=='done'):null;
      save(next);pendingQuickNoteId='';document.querySelector('#workspace-dialog').close();toast(formType==='tasks'?'端末に保存しました。':'保存しました。');if(completedFromEdit)onTaskCompleted?.({taskId:completedFromEdit.id,project:completedFromEdit.project,title:completedFromEdit.title});
    }catch(e){document.querySelector('#workspace-form-error').textContent=e.message;}
  });
  // Preserve manually opened date groups when a task is selected or edited.
  document.addEventListener('toggle',event=>{
    const element=event.target,key=element?.dataset?.workspaceTaskGroup;
    if(!key)return;
    if(element.open)expandedTaskGroups.add(key);else expandedTaskGroups.delete(key);
  },true);
  document.addEventListener('toggle',event=>{const taskId=event.target?.dataset?.workspaceDetailExpanded;if(!taskId)return;if(event.target.open)expandedDetailTasks.add(taskId);else expandedDetailTasks.delete(taskId);},true);
  document.addEventListener('submit',event=>{
    const form=event.target;
    if(form.id==='work-review-form'){
      event.preventDefault();try{
        const f=form.elements;
        const completedFromReview=f.completeTask.checked?value.tasks.find(t=>t.id===f.taskId.value&&t.status!=='done'):null;
        const next=workspaceRecordReview(value,{project:reviewProject,taskId:f.taskId.value,outcome:f.outcome.value,decisions:f.decisions.value,issues:f.issues.value,nextAction:f.nextAction.value,verified:f.verified.checked,completeTask:f.completeTask.checked,createNextTask:f.createNextTask.checked},localDate(),uid);
        save(next);document.querySelector('#work-review-dialog').close();toast('作業結果を保存し、次の依頼に引き継ぎました。');if(completedFromReview)onTaskCompleted?.({taskId:completedFromReview.id,project:completedFromReview.project,title:completedFromReview.title});
      }catch(e){document.querySelector('#work-review-error').textContent=e.message;}return;
    }
    if(form.dataset?.workspaceQuickForm!==undefined&&form.matches('[data-workspace-quick-form]')){
      event.preventDefault();try{
        save(workspaceChange(value,'quickNotes',{body:form.elements.body.value},'',uid));toast('ひとことメモを保存しました。');
      }catch(e){toast(e.message);}return;
    }
    if(form.id==='quick-note-edit-form'){
      event.preventDefault();try{
        save(workspaceChange(value,'quickNotes',{body:form.elements.body.value},quickEditId,uid));document.querySelector('#quick-note-dialog').close();quickEditId='';toast('メモを更新しました。');
      }catch(e){document.querySelector('#quick-note-form-error').textContent=e.message;}return;
    }
    if(!form.matches('[data-workspace-save-note]'))return;
    event.preventDefault();try{
      const text=form.elements.memo.value,type=form.dataset.workspaceSaveNote;
      if(type==='tasks'){
        const t=visibleTask(form.dataset.id);if(!t)throw Error('タスクが見つかりません。');
        save(workspaceChange(value,'tasks',{memo:text},t.id,uid));
      }else if(type==='projects'){
        const project=form.dataset.project,found=value.projects.find(p=>p.title===project);
        save(workspaceChange(value,'projects',found?{memo:text}:{title:project,project:'',description:'',memo:text},found?.id||'',uid));
      }else throw Error('保存対象が不正です。');
      toast('メモを保存しました。');
    }catch(e){toast(e.message);}
  });
  function startTaskWork(taskId){
    const t=visibleTask(taskId);
    if(!t||t.status!=='todo')return;
    save(workspaceSetTaskStatus(value,t.id,'doing',localDate(),uid));
  }
  function completeTaskSilently(taskId){
    const t=visibleTask(taskId);
    if(!t||t.status==='done')return;
    const next=workspaceSetTaskStatus(value,t.id,'done',localDate(),uid);
    if(t.repeat)selectedTask=next.tasks.find(x=>x.routineId===(t.routineId||t.id)&&x.status!=='done')?.id||'';
    save(next);
  }
  function addDiaryLog(date,body){save(workspaceChange(value,'diaryLogs',{date,body},'',uid));}
  function updateDiaryLog(id,body){save(workspaceChange(value,'diaryLogs',{body},id,uid));}
  function deleteDiaryLog(id){save(workspaceDelete(value,'diaryLogs',id));}
  function saveDiaryEntry(date,payload){save(workspaceSaveDiaryEntry(value,date,payload));}
  function deleteDiaryEntry(date){save(workspaceDeleteDiaryEntry(value,date));}
  function toggleHabit(day,habitId){save(workspaceToggleHabit(value,day,habitId));}
  return {get:()=>value,visibleProjects:names,promoteNotionCandidate,refreshNotionCandidatePrompts,startTaskWork,completeTaskSilently,addDiaryLog,updateDiaryLog,deleteDiaryLog,saveDiaryEntry,deleteDiaryEntry,toggleHabit,error:()=>error,reload,home,actionBoard,quickHome,quickNotesPage,linksHome,links,tasks,projects,homeEvents,habitHome,habits,calendar,refreshForecast,prompts,templates,click,change,input};
}
