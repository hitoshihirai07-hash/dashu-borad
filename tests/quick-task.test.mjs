import test from 'node:test';
import assert from 'node:assert/strict';
import {parseQuickTask, workspaceFresh, workspaceChange, workspaceValidate} from '../src/workspace-model.js';

test('only trailing standalone tokens are interpreted',()=>{
  assert.deepEqual(parseQuickTask(' Player Lens　明日 ３０分 '),{title:'Player Lens',day:'明日',minutes:30});
  assert.deepEqual(parseQuickTask('記事 2時間 今日'),{title:'記事',day:'今日',minutes:120});
  for(const title of ['明日の予定','30分で確認','確認 来週','記事 1時間30分'])
    assert.equal(parseQuickTask(title).title,title);
  assert.equal(parseQuickTask('予定 未定').day,'日付未定');
  assert.equal(parseQuickTask('確認 今日',true).title,'確認 今日');
  assert.equal(parseQuickTask('明日 15分').title,'');
});
test('invalid and ambiguous input needs correction',()=>{
  for(const text of ['確認 今日 明日','確認 10分 2時間','記事 0分','記事 1441分','記事 -5分','記事 1.5時間','1\n2','あ'.repeat(161)])
    assert.throws(()=>parseQuickTask(text));
  assert.equal(parseQuickTask('作業 24時間').minutes,1440);
});
test('ordinary workspace tasks survive serialization and editing',()=>{
  const {title,minutes}=parseQuickTask('作業 45分');
  const state=workspaceChange(workspaceFresh(),'tasks',{title,estimateMinutes:minutes,priority:'normal',status:'todo',project:'',due:''},'',()=> 'quick-1');
  const restored=workspaceValidate(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(restored,state);
  const edited=workspaceChange(restored,'tasks',{title:'変更'},'quick-1');
  assert.equal(edited.tasks.length,1);
  assert.equal(edited.tasks[0].estimateMinutes,45);
  assert.equal(edited.tasks[0].title,'変更');
});
