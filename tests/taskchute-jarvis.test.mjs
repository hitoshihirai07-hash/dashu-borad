// タスクシュート型作業記録・計測・前回引き継ぎ・ジャビス用プロンプトの検証テスト
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {KEY,fresh,revise,validate,planMerge,resolveMerge,localDate,shiftDate} from '../src/model.js';
import {LIFE_FIELDS} from '../src/life-model.js';
import {WORKSPACE_KEY,workspaceFresh,workspaceChange,taskWorkSummary,JARVIS_PROMPT_TYPES,buildJarvisPrompt} from '../src/workspace-model.js';

const script=['model.js','life-model.js','life-store.js','life-log.js','workspace-model.js','cloud-schema.js','cloud-sync.js','workspace.js','notion-ui.js','diary.js','baseball-model.js','baseball-data-model.js','baseball-schedule-2027.js','baseball-notes.js','baseball-data.js','baseball-calendar.js','baseball.js','app.js']
  .map(file=>readFileSync(new URL('../src/'+file,import.meta.url),'utf8').replace(/^export /gm,'').replace(/^import .*?;\r?\n/gm,'')).join('\n');

function createAppHarness(initialStorage={}){
  const storage=new Map(Object.entries(initialStorage));
  const elements=new Map(),docEvents={},winEvents={},copied=[];
  const makeEl=id=>{
    if(!elements.has(id))elements.set(id,{
      id,innerHTML:'',textContent:'',value:'',hidden:false,checked:false,disabled:false,dataset:{},events:{},
      addEventListener(k,fn){this.events[k]=fn;},
      showModal(){this.open=true;},close(){this.open=false;},
      querySelector(sel){
        if(sel==='[data-jarvis-type]')return makeEl('jarvis-type');
        if(sel==='[data-jarvis-period]')return makeEl('jarvis-period');
        return null;
      },
      querySelectorAll(){return [];},
      closest(){return this;},
      focus(){},
      reset(){for(const e of Object.values(this.elements||{}))e.value='';},
      append(){},remove(){},click(){},setAttribute(){},removeAttribute(){}
    });
    return elements.get(id);
  };
  makeEl('#record-form').elements=Object.fromEntries(['field','project','customProject','taskId','date','startTime','endTime','outcome','activity','minutes','note','issues','nextAction'].map(n=>[n,makeEl('rec-'+n)]));
  makeEl('#life-form').elements=Object.fromEntries(['date',...LIFE_FIELDS.map(f=>f.key)].map(n=>[n,makeEl('life-'+n)]));
  makeEl('#workspace-form').elements=Object.fromEntries(['title','project','description','body','detail','due','priority','status','category','memo','steps','repeatType','monthDay','pinned'].map(n=>[n,makeEl('ws-'+n)]));
  makeEl('#sleep-preset-form').elements=Object.fromEntries(Array.from({length:7},(_,i)=>[`wake-${i}`,`bed-${i}`]).flat().map(n=>[n,makeEl('sleep-'+n)]));
  const document={
    querySelector:makeEl,querySelectorAll:()=>[],
    documentElement:{outerHTML:'<html>shell</html>'},
    addEventListener:(k,fn)=>{(docEvents[k]??=[]).push(fn);},
    body:{append(){}},head:{append(){}},
    createElement:()=>({setAttribute(){},style:{},select(){},remove(){}}),
    execCommand:()=>true
  };
  const sandbox={
    document,
    window:{innerWidth:1365,addEventListener:(k,fn)=>{(winEvents[k]??=[]).push(fn);},scrollTo(){}},
    localStorage:{
      getItem:k=>storage.get(k)??null,
      setItem:(k,v)=>storage.set(k,String(v)),
      removeItem:k=>storage.delete(k)
    },
    location:{hash:'#tasks',protocol:'file:'},
    navigator:{clipboard:{writeText:async text=>{copied.push(text);}}},
    confirm:()=>true,
    crypto:webcrypto,Blob,
    URL:{createObjectURL:()=>'blob:test',revokeObjectURL(){}},
    setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},
    fetch:async()=>({ok:true,json:async()=>({items:[]})}),
    console
  };
  vm.runInNewContext(script,sandbox);
  const emitDoc=(type,event)=>{for(const fn of docEvents[type]||[])fn(event);};
  const click=dataset=>emitDoc('click',{target:{closest:()=>({dataset,closest:()=>makeEl('jarvis-box')})}});
  const change=(target)=>emitDoc('change',{target});
  const submitRecord=()=>makeEl('#record-form').events.submit({preventDefault(){},currentTarget:makeEl('#record-form')});
  const readRecords=()=>JSON.parse(storage.get(KEY)||JSON.stringify(fresh()));
  const readWorkspace=()=>JSON.parse(storage.get(WORKSPACE_KEY)||JSON.stringify(workspaceFresh()));
  return {storage,makeEl,click,change,submitRecord,readRecords,readWorkspace,copied,html:()=>makeEl('#main').innerHTML,timerBar:()=>makeEl('#work-timer-bar'),nav:h=>{sandbox.location.hash=h;for(const fn of winEvents.hashchange||[])fn();}};
}

test('時間記録の任意フィールド（開始/終了時刻・結果・気づき・次回やること）の後方互換と検証',()=>{
  const legacy=revise(null,{date:'2026-12-01',field:'プロ野球',project:'Player Lens',activity:'調査',minutes:20,note:'',deleted:false});
  const checkedLegacy=validate({...fresh(),records:[legacy]});
  assert.equal(checkedLegacy.records[0].startTime,undefined);
  assert.equal(checkedLegacy.records[0].outcome,undefined);

  const rich=revise(null,{
    date:'2026-12-02',field:'プロ野球',project:'Player Lens',taskId:'task-1',
    activity:'機能実装',minutes:45,startTime:'20:00',endTime:'20:45',
    outcome:'continue',note:'検索処理を実装',issues:'境界ケースの確認が必要',nextAction:'テストと公開',deleted:false
  });
  const checkedRich=validate({...fresh(),records:[rich]});
  assert.equal(checkedRich.records[0].startTime,'20:00');
  assert.equal(checkedRich.records[0].endTime,'20:45');
  assert.equal(checkedRich.records[0].outcome,'continue');
  assert.equal(checkedRich.records[0].issues,'境界ケースの確認が必要');
  assert.equal(checkedRich.records[0].nextAction,'テストと公開');

  // 深夜をまたぐ開始/終了時刻も許容
  const overnight=revise(null,{...rich,id:'overnight',startTime:'23:45',endTime:'00:15',minutes:30});
  assert.equal(validate({...fresh(),records:[overnight]}).records[0].endTime,'00:15');

  // 不正値の拒否
  assert.throws(()=>validate({...fresh(),records:[{...rich,startTime:'25:00'}]}));
  assert.throws(()=>validate({...fresh(),records:[{...rich,outcome:'invalid'}]}));
  assert.throws(()=>validate({...fresh(),records:[{...rich,issues:'あ'.repeat(1001)}]}));
  assert.throws(()=>validate({...fresh(),records:[{...rich,nextAction:'あ'.repeat(1001)}]}));

  // マージ競合検出と解決が新フィールドでも正しく動作する
  const a=revise(rich,{...rich,nextAction:'Aの次手順'});
  const b=revise(rich,{...rich,nextAction:'Bの次手順'});
  const plan=planMerge({...fresh(),records:[a]},{...fresh(),records:[b]});
  assert.equal(plan.conflicts.length,1);
  const merged=resolveMerge(plan,{[rich.id]:'incoming'});
  assert.equal(merged.records[0].nextAction,'Bの次手順');
});

test('同一タスクへの複数作業記録・累計作業時間・前回作業の引き継ぎサマリー',()=>{
  const r1=revise(null,{date:'2026-12-01',field:'プロ野球',project:'Player Lens',taskId:'t1',activity:'Player Lensの機能改善',minutes:20,startTime:'09:00',endTime:'09:20',outcome:'continue',note:'既存コードの調査',issues:'データ構造が複雑',nextAction:'実装に着手',deleted:false});
  const r2=revise(null,{date:'2026-12-02',field:'プロ野球',project:'Player Lens',taskId:'t1',activity:'Player Lensの機能改善',minutes:45,startTime:'10:00',endTime:'10:45',outcome:'continue',note:'機能実装',issues:'テスト未作成',nextAction:'テスト・公開',deleted:false});
  const r3=revise(null,{date:'2026-12-03',field:'プロ野球',project:'Player Lens',taskId:'t1',activity:'Player Lensの機能改善',minutes:25,startTime:'11:00',endTime:'11:25',outcome:'done',note:'テスト・公開',issues:'',nextAction:'',deleted:false});
  const summary=taskWorkSummary('t1',[r1,r2,r3],[]);
  assert.equal(summary.totalMinutes,90);
  assert.equal(summary.sessionCount,3);
  assert.equal(summary.latest.date,'2026-12-03');
  assert.equal(summary.latest.minutes,25);
  assert.equal(summary.latest.did,'テスト・公開');

  // 記録がないタスクでは latest は null（不要な表示領域を作らないため）
  const empty=taskWorkSummary('t-none',[r1,r2,r3],[]);
  assert.equal(empty.totalMinutes,0);
  assert.equal(empty.sessionCount,0);
  assert.equal(empty.latest,null);
});

test('作業計測の開始・中断・再開・再読込維持・継続保存・完了分離・前回引き継ぎ表示',()=>{
  const today=localDate();
  let ws=workspaceFresh();
  ws=workspaceChange(ws,'tasks',{title:'Player Lensの機能改善',project:'Player Lens',status:'todo',priority:'normal',due:today,detail:''},'',()=>'task-pl');
  ws=workspaceChange(ws,'tasks',{title:'記録なしタスク',project:'Player Lens',status:'todo',priority:'normal',due:today,detail:''},'',()=>'task-empty');
  const h=createAppHarness({[WORKSPACE_KEY]:JSON.stringify(ws)});

  // 初期状態：記録がないタスク詳細には「前回の作業引き継ぎ」を表示しない
  assert.doesNotMatch(h.html(),/前回の作業引き継ぎ/);

  // 作業開始 → 未着手(todo)が自動的に進行中(doing)になり、計測バーが表示される
  h.click({workspaceWorkStart:'task-pl'});
  assert.equal(h.readWorkspace().tasks.find(t=>t.id==='task-pl').status,'doing');
  assert.equal(h.timerBar().hidden,false);
  assert.match(h.timerBar().innerHTML,/計測中/);

  // 一時停止 → 再開
  h.click({workTimer:'pause'});
  assert.match(h.timerBar().innerHTML,/一時停止中/);
  h.click({workTimer:'resume'});
  assert.match(h.timerBar().innerHTML,/計測中/);

  // ページ再読み込み後も計測状態が維持される
  const reloaded=createAppHarness(Object.fromEntries(h.storage.entries()));
  assert.equal(reloaded.timerBar().hidden,false);
  assert.match(reloaded.timerBar().innerHTML,/Player Lensの機能改善/);

  // 作業終了 → ポップアップが開き、既定は「作業終了して継続(continue)」
  reloaded.click({workTimer:'finish'});
  assert.equal(reloaded.makeEl('#record-dialog').open,true);
  assert.equal(reloaded.makeEl('rec-outcome').value,'continue');

  // 文章入力欄がすべて空欄でも正常に保存でき、タスクは未完了（doing）のまま維持される
  reloaded.makeEl('rec-minutes').value='20';
  reloaded.makeEl('rec-note').value='';
  reloaded.makeEl('rec-issues').value='';
  reloaded.makeEl('rec-nextAction').value='';
  reloaded.submitRecord();
  assert.equal(reloaded.makeEl('#form-error').textContent,'');
  assert.equal(reloaded.readRecords().records.length,1);
  assert.equal(reloaded.readWorkspace().tasks.find(t=>t.id==='task-pl').status,'doing');
  assert.equal(reloaded.timerBar().hidden,true);

  // 2回目の作業記録（メモ・気づき・次回やること入力、継続保存）
  reloaded.click({workspaceWorkStart:'task-pl'});
  reloaded.click({workTimer:'finish'});
  reloaded.makeEl('rec-minutes').value='45';
  reloaded.makeEl('rec-note').value='機能実装を実施';
  reloaded.makeEl('rec-issues').value='モバイル幅の余白要確認';
  reloaded.makeEl('rec-nextAction').value='テストして公開する';
  reloaded.makeEl('rec-outcome').value='continue';
  reloaded.submitRecord();
  assert.equal(reloaded.readRecords().records.length,2);
  assert.equal(reloaded.readWorkspace().tasks.find(t=>t.id==='task-pl').status,'doing');
  // 次回やることから勝手に新規タスクが作成されないこと
  assert.equal(reloaded.readWorkspace().tasks.length,2);

  // タスク詳細に累計時間（65分・2回）と「前回の作業引き継ぎ」が表示される
  const detailHtml=reloaded.html();
  assert.match(detailHtml,/前回の作業引き継ぎ/);
  assert.match(detailHtml,/機能実装を実施/);
  assert.match(detailHtml,/モバイル幅の余白要確認/);
  assert.match(detailHtml,/テストして公開する/);
  assert.match(detailHtml,/累計 65分（2回）/);

  // 3回目の作業記録で「タスク完了にする(done)」を選ぶと完了になる
  reloaded.click({workspaceWorkStart:'task-pl'});
  reloaded.click({workTimer:'finish'});
  reloaded.makeEl('rec-minutes').value='25';
  reloaded.makeEl('rec-outcome').value='done';
  reloaded.submitRecord();
  assert.equal(reloaded.readRecords().records.length,3);
  assert.equal(reloaded.readWorkspace().tasks.find(t=>t.id==='task-pl').status,'done');
});

test('ジャビス用プロンプト7種の生成とプロジェクト・タスク・期間の反映、UIコピー',async()=>{
  assert.equal(JARVIS_PROMPT_TYPES.length,7);
  for(const spec of JARVIS_PROMPT_TYPES){
    const text=buildJarvisPrompt({
      type:spec.id,project:'Player Lens',task:{title:'検索機能の改善',project:'Player Lens'},period:'last7',today:'2026-12-03'
    });
    assert.match(text,new RegExp(spec.label));
    assert.match(text,/【対象プロジェクト】Player Lens/);
    assert.match(text,/【対象タスク】検索機能の改善/);
    assert.match(text,/【対象期間】直近7日間（2026-11-27〜2026-12-03）/);
    assert.match(text,/ときの記録 連携タスクDB/);
    assert.match(text,/情報が確認できない場合は不明としてください/);
    assert.match(text,/私の承認なしにタスクの登録・編集・完了処理、Notionの変更、開発、実装を行わないでください/);
  }

  // UI上からコピーできること
  let ws=workspaceFresh();
  ws=workspaceChange(ws,'tasks',{title:'検索機能の改善',project:'Player Lens',status:'todo',priority:'normal',due:'2026-12-03',detail:''},'',()=>'task-j');
  const h=createAppHarness({[WORKSPACE_KEY]:JSON.stringify(ws)});
  h.makeEl('jarvis-type').value='improvement_plan';
  h.makeEl('jarvis-period').value='today';
  h.click({workspaceJarvisCopy:'Player Lens',taskId:'task-j'});
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(h.copied.length,1);
  assert.match(h.copied[0],/プロジェクトの改善案作成/);
  assert.match(h.copied[0],/Player Lens/);
  assert.match(h.copied[0],/検索機能の改善/);
});

test('1日手帳で開始・中断・再開・終了を行い、継続と完了を保存時に選べる',()=>{
  const today=localDate();
  let ws=workspaceFresh();
  for(const [id,startTime] of [['draft','09:00'],['next','']]){
    ws=workspaceChange(ws,'tasks',{title:id,due:today,startTime,project:'記事',priority:'normal',status:'todo'},'',()=>id);
  }
  const h=createAppHarness({[WORKSPACE_KEY]:JSON.stringify(ws)});
  h.nav('#calendar');
  assert.match(h.html(),/data-workspace-work-start="draft"/);
  assert.match(h.html(),/data-workspace-work-start="next"/);
  h.click({workspaceWorkStart:'draft'});
  assert.match(h.html(),/自分の作業・予定/);
  assert.match(h.html(),/data-workspace-work-pause="draft"/);
  assert.match(h.html(),/data-workspace-work-finish="draft"/);
  assert.doesNotMatch(h.html(),/data-workspace-work-start=|data-planner-task="draft"/);
  assert.match(h.html(),/data-planner-task="next"/);
  assert.equal(h.readWorkspace().tasks[0].status,'doing');
  h.click({workspaceWorkPause:'draft'});
  assert.match(h.html(),/data-workspace-work-resume="draft"/);
  h.click({workspaceWorkResume:'draft'});
  assert.match(h.html(),/data-workspace-work-pause="draft"/);
  h.click({workspaceWorkFinish:'draft'});
  assert.equal(h.makeEl('#record-dialog').open,true);
  assert.equal(h.makeEl('rec-taskId').value,'draft');
  assert.equal(h.makeEl('rec-date').value,today);
  assert.equal(h.makeEl('rec-outcome').value,'continue');
  h.click({close:'record-dialog'});
  assert.equal(h.readRecords().records.length,0);
  assert.match(h.html(),/data-workspace-work-resume="draft"/);
  h.click({workspaceWorkResume:'draft'});
  h.click({workspaceWorkFinish:'draft'});
  h.makeEl('rec-minutes').value='17';
  h.submitRecord();
  assert.equal(h.readRecords().records.length,1);
  assert.equal(h.readWorkspace().tasks[0].status,'doing');
  assert.match(h.html(),/この日の実績 17分/);
  assert.match(h.html(),/data-workspace-work-start="draft"/);
  h.click({workspaceWorkStart:'draft'});
  h.click({workspaceWorkFinish:'draft'});
  h.makeEl('rec-minutes').value='8';
  h.makeEl('rec-outcome').value='done';
  h.submitRecord();
  assert.equal(h.readWorkspace().tasks[0].status,'done');
  assert.equal(h.timerBar().hidden,true);
  assert.match(h.html(),/この日の実績 25分/);
  assert.doesNotMatch(h.html(),/data-workspace-work-start="draft"/);
  assert.match(h.html(),/data-workspace-work-start="next"/);
});

test('手帳は予定や別日のタスクを計測せず、AI依頼の状況と手動の作業計測を分ける',()=>{
  const today=localDate(),tomorrow=shiftDate('day',today,1);
  let ws=workspaceFresh();
  ws=workspaceChange(ws,'events',{title:'会議',date:today,time:'11:00'},'',()=>'meeting');
  ws=workspaceChange(ws,'tasks',{title:'明日の作業',due:tomorrow,priority:'normal',status:'todo'},'',()=>'later');
  ws=workspaceChange(ws,'tasks',{title:'要約',due:today,priority:'normal',status:'todo',assignee:'ai',aiState:'review'},'',()=>'ai');
  const h=createAppHarness({[WORKSPACE_KEY]:JSON.stringify(ws)});
  h.nav('#calendar');
  assert.match(h.html(),/data-workspace-event-status="meeting"/);
  assert.doesNotMatch(h.html(),/data-workspace-work-start="meeting"/);
  assert.match(h.html(),/data-workspace-work-start="ai">自分の作業を開始/);
  assert.equal(h.timerBar().hidden,true);
  h.click({workspaceCalendarShift:'1'});
  assert.match(h.html(),/data-planner-task="later"/);
  assert.doesNotMatch(h.html(),/data-workspace-work-start=/);
  h.click({workspaceCalendarShift:'-1'});
  h.click({workspaceWorkStart:'ai'});
  h.click({workspaceWorkFinish:'ai'});
  h.makeEl('rec-minutes').value='5';
  h.submitRecord();
  assert.equal(h.readWorkspace().tasks.find(t=>t.id==='ai').aiState,'review');
  assert.equal(h.readRecords().records[0].taskId,'ai');
  assert.match(h.html(),/自分の作業記録：0時間5分/);
});

test('1日手帳は一時停止中の実働分だけを引き、破棄と保存のどちらでも二重に引かない',()=>{
  const today=localDate();
  const ws=workspaceChange(workspaceFresh(),'tasks',{title:'原稿',due:today,status:'doing',priority:'normal',estimateMinutes:60},'',()=>'article');
  const timer={taskId:'article',startedDate:today,startTime:'08:00',paused:true,accumulatedMs:15*60000,resumedAt:null};
  const h=createAppHarness({[WORKSPACE_KEY]:JSON.stringify(ws),'toki-active-work-v1':JSON.stringify(timer)});
  h.nav('#calendar');
  assert.match(h.html(),/残り作業 45分/);
  assert.match(h.html(),/計測分 15分を反映/);
  assert.match(h.html(),/自分の作業記録：0時間<\/strong>/);
  h.click({workTimer:'discard'});
  assert.match(h.html(),/残り作業 1時間/);
  h.click({workspaceWorkStart:'article'});
  h.click({workspaceWorkFinish:'article'});
  h.makeEl('rec-minutes').value='25';
  h.submitRecord();
  assert.match(h.html(),/残り作業 35分/);
  assert.match(h.html(),/自分の作業記録：0時間25分/);
  assert.doesNotMatch(h.html(),/計測分 .*を反映/);
  h.click({workspaceCalendarShift:'1'});
  assert.doesNotMatch(h.html(),/残り作業|終了予測/);
});
