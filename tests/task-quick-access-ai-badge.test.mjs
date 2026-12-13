// 案1（タスク詳細のよく使う項目整理・ホームおよび一覧でのAI状態見える化）の検証テスト
import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspace} from '../src/workspace.js';
import {workspaceFresh,workspaceChange,WORKSPACE_KEY} from '../src/workspace-model.js';

let seq=0;
const uid=()=>`case1-${++seq}`;
const today='2026-12-13';

function createHarness(initial){
  const store=new Map([[WORKSPACE_KEY,JSON.stringify(initial)]]);
  const handlers={};
  const prev=[globalThis.document,globalThis.location,globalThis.window];
  globalThis.document={
    querySelector:()=>({addEventListener(){}}),
    addEventListener:(name,fn)=>{(handlers[name]??=[]).push(fn);}
  };
  globalThis.location={hash:'#tasks'};
  globalThis.window={innerWidth:1200};
  const ui=createWorkspace({
    storage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)},
    render(){},
    toast(){},
    escapeHTML:v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
    icon:()=>'',
    getTimeRecords:()=>[],
    uid,
    localDate:()=>today,
    startRecord(){}
  });
  const saveTaskNote=(id,text)=>{
    for(const fn of handlers.submit||[]){
      fn({preventDefault(){},target:{matches:s=>s==='[data-workspace-save-note]',dataset:{workspaceSaveNote:'tasks',id},elements:{memo:{value:text}}}});
    }
  };
  const close=()=>{[globalThis.document,globalThis.location,globalThis.window]=prev;};
  return {ui,saveTaskNote,close};
}

function splitDetailByExtra(html){
  const idx=html.indexOf('<details class="work-detail-extra"');
  assert.ok(idx>=0,'詳細折りたたみが見つかりません');
  return {above:html.slice(0,idx),inside:html.slice(idx)};
}

test('タスク詳細：空の項目は折りたたみに保ち、中身がある項目だけ上に表示する',()=>{
  let w=workspaceFresh();
  w=workspaceChange(w,'tasks',{title:'通常タスク（空）',project:'観戦メモ',due:today,status:'todo',priority:'normal'},'',uid);
  w=workspaceChange(w,'tasks',{
    title:'AIタスク（中身あり）',project:'観戦メモ',due:today,status:'doing',priority:'high',
    assignee:'ai',aiService:'ChatGPT',aiState:'review',aiRequestedAt:'2026-12-13T01:00:00.000Z',
    workUrl:'https://example.com/work-page',memo:'確認ポイントをメモ済み'
  },'',uid);
  w=workspaceChange(w,'tasks',{
    title:'AIタスク（未依頼・日時なし）',project:'観戦メモ',due:today,status:'todo',priority:'normal',
    assignee:'ai',aiService:'',aiState:'not_requested'
  },'',uid);

  const h=createHarness(w);
  try{
    const [plain,richAi,freshAi]=h.ui.get().tasks;

    // 1. 空の通常タスク：作業リンク・AI依頼・タスクメモはいずれも折りたたみの上に出ない
    h.ui.click({dataset:{workspaceSelectTask:plain.id}});
    let part=splitDetailByExtra(h.ui.tasks());
    assert.doesNotMatch(part.above,/work-quick-link|work-ai-details|work-note-form/);
    assert.match(part.inside,/作業の内容・メモ・履歴を表示/);
    assert.match(part.inside,/id="work-task-note"/);

    // メモを書き込むと上部へ移動し、折りたたみ内と重複しない
    h.saveTaskNote(plain.id,'途中メモを追記');
    const afterAdd=h.ui.tasks();
    part=splitDetailByExtra(afterAdd);
    assert.match(part.above,/work-note-form-top/);
    assert.match(part.above,/途中メモを追記/);
    assert.doesNotMatch(part.inside,/id="work-task-note"/);
    assert.equal((afterAdd.match(/id="work-task-note"/g)||[]).length,1);
    assert.match(part.inside,/作業の内容・履歴を表示/);

    // メモを空に戻すと再び折りたたみに収まる
    h.saveTaskNote(plain.id,'   ');
    part=splitDetailByExtra(h.ui.tasks());
    assert.doesNotMatch(part.above,/work-note-form/);
    assert.match(part.inside,/id="work-task-note"/);

    // 2. 中身ありのAIタスク：AI状況・作業リンク・タスクメモがすべて折りたたみの上に出る
    h.ui.click({dataset:{workspaceSelectTask:richAi.id}});
    const richHtml=h.ui.tasks();
    part=splitDetailByExtra(richHtml);
    assert.match(part.above,/class="button secondary work-quick-link"/);
    assert.match(part.above,/https:\/\/example\.com\/work-page/);
    assert.match(part.above,/work-ai-details-top/);
    assert.match(part.above,/data-workspace-ai-status=/);
    assert.match(part.above,/work-ai-detail-times/);
    assert.match(part.above,/確認ポイントをメモ済み/);
    assert.doesNotMatch(part.inside,/work-ai-details/);
    assert.doesNotMatch(part.inside,/id="work-task-note"/);
    assert.equal((richHtml.match(/id="work-task-note"/g)||[]).length,1);

    // 3. 未依頼のAIタスク：AI状況は1タップで変えられるよう上に出すが、未記録の日時2箱は省いてコンパクトに保つ
    h.ui.click({dataset:{workspaceSelectTask:freshAi.id}});
    part=splitDetailByExtra(h.ui.tasks());
    assert.match(part.above,/work-ai-details-top/);
    assert.match(part.above,/data-workspace-ai-status=/);
    assert.doesNotMatch(part.above,/work-ai-detail-times/);
  }finally{
    h.close();
  }
});

test('ホーム・タスク一覧：AI確認待ち／依頼中／修正依頼中だけ控えめなバッジとホーム導線を表示する',()=>{
  let w=workspaceFresh();
  w=workspaceChange(w,'tasks',{title:'今日の確認待ち',project:'観戦メモ',due:today,status:'doing',priority:'normal',assignee:'ai',aiService:'ChatGPT',aiState:'review',aiRequestedAt:'2026-12-13T01:00:00.000Z'},'',uid);
  w=workspaceChange(w,'tasks',{title:'今日の依頼中',project:'観戦メモ',due:today,status:'todo',priority:'normal',assignee:'ai',aiService:'Codex',aiState:'requested',aiRequestedAt:'2026-12-13T02:00:00.000Z'},'',uid);
  w=workspaceChange(w,'tasks',{title:'明日の修正依頼中',project:'観戦メモ',due:'2026-12-14',status:'doing',priority:'normal',assignee:'ai',aiService:'Claude',aiState:'revision',aiRequestedAt:'2026-12-13T03:00:00.000Z'},'',uid);
  w=workspaceChange(w,'tasks',{title:'未依頼のAI',project:'観戦メモ',due:today,status:'todo',priority:'normal',assignee:'ai',aiState:'not_requested'},'',uid);
  w=workspaceChange(w,'tasks',{title:'確認済みのAI',project:'観戦メモ',due:today,status:'todo',priority:'normal',assignee:'ai',aiState:'done',aiRequestedAt:'2026-12-13T01:00:00.000Z',aiCheckedAt:'2026-12-13T01:10:00.000Z'},'',uid);
  w=workspaceChange(w,'tasks',{title:'完了済みのAI',project:'観戦メモ',due:today,status:'done',priority:'normal',assignee:'ai',aiState:'review',aiRequestedAt:'2026-12-13T01:00:00.000Z'},'',uid);
  w=workspaceChange(w,'tasks',{title:'自分の通常作業',project:'観戦メモ',due:today,status:'todo',priority:'normal',assignee:'self'},'',uid);

  const h=createHarness(w);
  try{
    const reviewTask=h.ui.get().tasks.find(t=>t.title==='今日の確認待ち');

    // タスク一覧の行：確認待ち・依頼中・修正依頼中のみバッジ表示
    const listHtml=h.ui.tasks();
    assert.match(listHtml,/今日の確認待ち[\s\S]*?work-ai-badge is-review">AI確認待ち/);
    assert.match(listHtml,/今日の依頼中[\s\S]*?work-ai-badge is-requested">AI依頼中/);
    assert.match(listHtml,/明日の修正依頼中[\s\S]*?work-ai-badge is-revision">AI修正依頼中/);

    // 未依頼・確認済み・自分の作業の行にはバッジを出さない
    const rows=listHtml.split('<div class="work-task-row slim-row').slice(1).map(chunk=>chunk.split('</div>')[0]);
    const rowFor=title=>{
      const found=rows.find(chunk=>chunk.includes(`<strong>${title}</strong>`));
      assert.ok(found,`行が見つかりません: ${title}`);
      return found;
    };
    assert.doesNotMatch(rowFor('未依頼のAI'),/work-ai-badge/);
    assert.doesNotMatch(rowFor('確認済みのAI'),/work-ai-badge/);
    assert.doesNotMatch(rowFor('自分の通常作業'),/work-ai-badge/);

    // ホーム画面：今日のタスク行にバッジ、上部に未完了AIの件数サマリー（確認待ち1件・依頼中2件）
    const homeHtml=h.ui.home(true);
    assert.match(homeHtml,/home-ai-summary/);
    assert.match(homeHtml,new RegExp(`data-workspace-select-task="${reviewTask.id}"`));
    assert.match(homeHtml,/AI確認待ち 1件/);
    assert.match(homeHtml,/AI依頼中 2件/);
    assert.match(homeHtml,/今日の確認待ち[\s\S]*?work-ai-badge is-review">AI確認待ち/);
    assert.match(homeHtml,/今日の依頼中[\s\S]*?work-ai-badge is-requested">AI依頼中/);
    // 完了済みのAIタスク行にはバッジが出ない
    const homeRows=homeHtml.split('<div class="home-doing-item ').slice(1);
    const doneHomeRow=homeRows.find(chunk=>chunk.includes('完了済みのAI'));
    assert.ok(doneHomeRow,'ホームの完了行が見つかりません');
    assert.doesNotMatch(doneHomeRow,/work-ai-badge/);
  }finally{
    h.close();
  }
});

test('ホーム：対象のAI確認待ち・依頼中がないときはAIサマリーを表示しない',()=>{
  let w=workspaceFresh();
  w=workspaceChange(w,'tasks',{title:'通常タスク',project:'観戦メモ',due:today,status:'todo',priority:'normal',assignee:'self'},'',uid);
  w=workspaceChange(w,'tasks',{title:'未依頼のAI',project:'観戦メモ',due:today,status:'todo',priority:'normal',assignee:'ai',aiState:'not_requested'},'',uid);
  const h=createHarness(w);
  try{
    const homeHtml=h.ui.home(true);
    assert.doesNotMatch(homeHtml,/home-ai-summary/);
    assert.doesNotMatch(homeHtml,/work-ai-badge/);
  }finally{
    h.close();
  }
});
