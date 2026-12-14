import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {onRequest as dailySummaryApi} from '../functions/api/notion/daily-summary.js';
import {createDiary, DIARY_START_DATE} from '../src/diary.js';
import {createWorkspace} from '../src/workspace.js';
import {WORKSPACE_KEY, workspaceFresh, workspaceChange, workspaceDelete, workspaceValidate, workspaceToggleHabit, workspaceSaveDiaryEntry, workspaceDeleteDiaryEntry} from '../src/workspace-model.js';
import {collectCloudData, validateCloudData, nonEmptyCloudData} from '../src/cloud-schema.js';
import {validDate, shiftDate, uid} from '../src/model.js';

const escapeHTML = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const DS = '68bf4bd7-08e8-40ad-8d68-4e4769386b7e';
const pageA = '11111111-1111-4111-8111-111111111111';
const pageB = '22222222-2222-4222-8222-222222222222';
const originalFetch = globalThis.fetch;
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function authRequest(url, method = 'GET') {
  const token = 'v2.' + 'B'.repeat(43);
  const key = '__toki_session_v2__:' + createHash('sha256').update(token).digest('hex');
  return {
    request: new Request(url, {method, headers: {Cookie: 'toki_owner_session=' + token}}),
    env: {
      NOTION_TOKEN: 'test-only-token',
      OWNER_EMAIL: 'owner@example.com',
      LOGIN_PASSWORD: 'unused',
      DB: {
        prepare() {
          return {
            bind(value) {
              assert.equal(value, key);
              return {first: async () => ({payload: JSON.stringify({email: 'owner@example.com', expires: Date.now() + 60000})})};
            }
          };
        }
      }
    }
  };
}
const jsonRes = (data, status = 200) => new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json'}});

test('daily-summary API: 未認証・不正メソッド・不正IDを拒否する', async () => {
  const denied = await dailySummaryApi({
    request: new Request('https://example.test/api/notion/daily-summary'),
    env: {NOTION_TOKEN: 't', DB: {}, OWNER_EMAIL: 'a', LOGIN_PASSWORD: 'b'}
  });
  assert.equal(denied.status, 401);

  const {request: postReq, env: postEnv} = authRequest('https://example.test/api/notion/daily-summary', 'POST');
  assert.equal((await dailySummaryApi({request: postReq, env: postEnv})).status, 405);

  const {request: badReq, env: badEnv} = authRequest('https://example.test/api/notion/daily-summary?page_id=invalid');
  assert.equal((await dailySummaryApi({request: badReq, env: badEnv})).status, 400);
});

test('daily-summary API: 一覧とページ本文を取得し、別DBのページは403で拒否する', async () => {
  const {request, env} = authRequest('https://example.test/api/notion/daily-summary');
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    assert.equal(opts.headers.Authorization, 'Bearer test-only-token');
    if (u.includes('/data_sources/' + DS + '/query')) {
      return jsonRes({
        results: [
          {
            id: pageA,
            archived: false,
            in_trash: false,
            url: 'https://app.notion.com/p/pageA',
            created_time: '2026-12-03T13:00:00Z',
            last_edited_time: '2026-12-03T13:10:00Z',
            properties: {
              '日報': {title: [{plain_text: '2026/12/03｜ときの記録改修'}]},
              '日付': {date: {start: '2026-12-03'}},
              '概要': {rich_text: [{plain_text: '日記機能の検討を進めた。'}]},
              '分野': {multi_select: [{name: 'Notion/Obsidian'}, {name: 'その他'}]},
              '記録区分': {select: {name: '当日記録'}}
            }
          },
          {
            id: pageB,
            archived: false,
            in_trash: false,
            url: 'https://app.notion.com/p/pageB',
            created_time: '2026-12-02T13:00:00Z',
            last_edited_time: '2026-12-02T13:10:00Z',
            properties: {
              '日報': {title: [{plain_text: '2026/12/02｜X投稿とMLB調査'}]},
              '日付': {date: null},
              '概要': {rich_text: [{plain_text: '背番号変更の投稿を実施。'}]},
              '分野': {multi_select: [{name: 'SNS'}]},
              '記録区分': {select: {name: '当日記録'}}
            }
          },
          {
            id: '33333333-3333-4333-8333-333333333333',
            archived: true,
            properties: {'日報': {title: [{plain_text: '削除済み'}]}}
          }
        ],
        has_more: false
      });
    }
    throw Error('unexpected URL ' + u);
  };
  try {
    const res = await dailySummaryApi({request, env});
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.items.length, 2);
    assert.equal(data.items[0].date, '2026-12-03');
    assert.deepEqual(data.items[0].fields, ['Notion/Obsidian', 'その他']);
    assert.equal(data.items[1].date, '2026-12-02');
  } finally {
    globalThis.fetch = originalFetch;
  }

  const {request: bodyReq, env: bodyEnv} = authRequest('https://example.test/api/notion/daily-summary?page_id=' + pageA);
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.endsWith('/pages/' + pageA)) {
      return jsonRes({id: pageA, parent: {data_source_id: DS}, url: 'https://app.notion.com/p/pageA', last_edited_time: '2026-12-03T13:10:00Z'});
    }
    if (u.includes('/blocks/' + pageA + '/children?')) {
      return jsonRes({
        results: [
          {id: 'b1', type: 'bulleted_list_item', bulleted_list_item: {rich_text: [{plain_text: 'プロ野球観戦メモ', annotations: {bold: true}}, {plain_text: '：記事更新'}]}, has_children: false}
        ],
        has_more: false
      });
    }
    throw Error('unexpected URL ' + u);
  };
  try {
    const res = await dailySummaryApi({request: bodyReq, env: bodyEnv});
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.blocks.length, 1);
    assert.equal(data.blocks[0].runs[0].bold, true);
    assert.equal(data.blocks[0].runs[0].text, 'プロ野球観戦メモ');
  } finally {
    globalThis.fetch = originalFetch;
  }

  globalThis.fetch = async () => jsonRes({id: pageA, parent: {data_source_id: 'other-db'}, url: ''});
  try {
    const blocked = await dailySummaryApi({request: bodyReq, env: bodyEnv});
    assert.equal(blocked.status, 403);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('diaryLogs データモデル: CRUD・バリデーション・後方互換・クラウド非空判定', () => {
  // 旧バックアップ（diaryLogsキーなし）の互換性
  const legacy = workspaceFresh();
  delete legacy.diaryLogs;
  assert.deepEqual(workspaceValidate(legacy).diaryLogs, []);

  let w = workspaceFresh();
  w = workspaceChange(w, 'diaryLogs', {date: '2026-12-03', body: '睡眠リズムをもう少し整えたい'}, '', uid);
  assert.equal(w.diaryLogs.length, 1);
  assert.equal(w.diaryLogs[0].date, '2026-12-03');

  w = workspaceChange(w, 'diaryLogs', {body: '睡眠リズムを23時台に戻したい'}, w.diaryLogs[0].id, uid);
  assert.equal(w.diaryLogs[0].body, '睡眠リズムを23時台に戻したい');

  assert.throws(() => workspaceChange(w, 'diaryLogs', {date: '2026-12-03', body: '   '}, '', uid), /入力/);
  assert.throws(() => workspaceChange(w, 'diaryLogs', {date: '2026-02-30', body: '不正日付'}, '', uid), /不正/);

  const map = new Map([['toki-workspace-v1', JSON.stringify(w)]]);
  const bundle = collectCloudData({getItem: k => map.get(k) ?? null});
  assert.equal(validateCloudData(bundle).format, 'toki-cloud-state-v1');
  assert.equal(nonEmptyCloudData(bundle), true);

  w = workspaceDelete(w, 'diaryLogs', w.diaryLogs[0].id);
  assert.equal(w.diaryLogs.length, 0);
});

test('日記UI: 手動取得でまとめと本文を表示し、生活ログ・時間・習慣・気になったことログを日別に確認・操作できる', async () => {
  let wsState = workspaceFresh();
  wsState = workspaceToggleHabit(wsState, '2026-12-03', 'walk');
  wsState = workspaceChange(wsState, 'diaryLogs', {date: '2026-12-03', body: '夕方少し眠気が出た'}, '', uid);

  const openedLifeDates = [];
  const openedTimeDefaults = [];
  const toasts = [];
  const workspaceStub = {
    get: () => wsState,
    addDiaryLog(date, body) { wsState = workspaceChange(wsState, 'diaryLogs', {date, body}, '', uid); },
    updateDiaryLog(id, body) { wsState = workspaceChange(wsState, 'diaryLogs', {body}, id, uid); },
    deleteDiaryLog(id) { wsState = workspaceDelete(wsState, 'diaryLogs', id); },
    toggleHabit(day, habitId) { wsState = workspaceToggleHabit(wsState, day, habitId); }
  };
  const lifeStub = {
    getRecords: () => [{
      date: '2026-12-03', weekday: '木', sleep: 7.5, condition: 4, fatigue: 2, mood: 4,
      water: 4, walk: 35, exercise: null, wake: '07:00:00', bed: '23:30:00', temperature: null, temperatureTime: '',
      breakfast: 'トースト', lunch: 'そば', dinner: '焼き魚', lateMeal: 'なし', out: 'あり', bath: 'あり', screen: 'いいえ', rest: 'はい',
      reflection: '作業が予定通り進んだ', good: '散歩できた', concern: '', tomorrow: '早めに寝る', oneLine: '良い一日', plannedBed: ''
    }],
    getHealth: () => [{date: '2026-12-03', steps: 8420, distanceKm: 6.1, calories: 280, speedKmh: 4.5}],
    openRecord: d => openedLifeDates.push(d)
  };
  // 実データ同様、時間記録には createdAt がなく updatedAt のみ・同日複数件（時刻なし含む）でもエラーにならないこと
  const timeRecords = [
    {id: 't1', date: '2026-12-03', startTime: '09:30', endTime: '10:30', project: 'ときの記録', activity: '日記設計', minutes: 60, note: '構成案作成', issues: '本文表示の確認', deleted: false, updatedAt: '2026-12-03T01:00:00Z'},
    {id: 't2', date: '2026-12-03', project: 'ときの記録', activity: '動作確認', minutes: 30, note: '', deleted: false, updatedAt: '2026-12-03T02:00:00Z'},
    {id: 't3', date: '2026-12-03', project: 'SNS', activity: '投稿確認', minutes: 15, note: '', deleted: false, updatedAt: '2026-12-03T03:00:00Z'}
  ];

  const diary = createDiary({
    escapeHTML,
    render() {},
    toast: m => toasts.push(m),
    icon: () => '',
    getTimeRecords: () => timeRecords,
    lifeLog: lifeStub,
    workspace: workspaceStub,
    startRecord: opts => openedTimeDefaults.push(opts),
    localDate: () => '2026-12-03',
    validDate,
    shiftDate
  });

  // 初期表示：自動取得せず、生活ログ・歩数・習慣・時間記録・気になったことログが見える
  const initialHtml = diary.page();
  assert.match(initialHtml, /過去の運営まとめを取得/);
  assert.match(initialHtml, /class="button secondary" data-diary-action="load"/);
  assert.match(initialHtml, /7\.5時間/);
  assert.match(initialHtml, /8,420歩/);
  assert.match(initialHtml, /1 \/ 4/);
  assert.match(initialHtml, /日記設計/);
  assert.match(initialHtml, /夕方少し眠気が出た/);

  // 手動取得で一覧と当日の本文（中の内容）も自動で取得される
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('?page_id=' + pageA)) {
      return jsonRes({
        id: pageA,
        blocks: [
          {id: 'blk1', type: 'bulleted_list_item', runs: [{text: 'プロ野球観戦メモ', bold: true}, {text: '：<script>alert(1)</script>更新'}], children: []}
        ],
        truncated: false
      });
    }
    return jsonRes({
      items: [{
        id: pageA,
        title: '2026/12/03｜ときの記録改修',
        date: '2026-12-03',
        summary: '日記機能の実装方針を確認した。',
        fields: ['Notion/Obsidian'],
        category: '当日記録',
        url: 'https://app.notion.com/p/pageA'
      }]
    });
  };
  try {
    diary.click({dataset: {diaryAction: 'load'}});
    await flush();
    await flush();
    const loadedHtml = diary.page();
    assert.match(loadedHtml, /2026\/12\/03｜ときの記録改修/);
    assert.match(loadedHtml, /日記機能の実装方針を確認した。/);
    assert.match(loadedHtml, /<strong>プロ野球観戦メモ<\/strong>：&lt;script&gt;alert\(1\)&lt;\/script&gt;更新/);
    assert.doesNotMatch(loadedHtml, /<script>alert\(1\)<\/script>/);
  } finally {
    globalThis.fetch = originalFetch;
  }

  // 気になったことログの新規追加
  diary.submit({
    target: {id: 'diary-log-form', elements: {body: {value: '次回は検索の使い勝手も見たい'}}},
    preventDefault() {}
  });
  assert.equal(wsState.diaryLogs.length, 2);
  assert.match(diary.page(), /次回は検索の使い勝手も見たい/);

  // 習慣チェックの切り替え
  diary.change({dataset: {diaryHabit: 'baseball'}});
  assert.ok(wsState.habits['2026-12-03'].includes('baseball'));
  assert.match(diary.page(), /2 \/ 4/);

  // 生活ログ編集・時間記録追加の呼び出し
  diary.click({dataset: {diaryLifeEdit: '2026-12-03'}});
  diary.click({dataset: {diaryAddTime: '2026-12-03'}});
  assert.deepEqual(openedLifeDates, ['2026-12-03']);
  assert.deepEqual(openedTimeDefaults, [{date: '2026-12-03'}]);

  // 一覧・検索モードで横断検索し、日付クリックで日別表示へ戻る
  diary.click({dataset: {diaryMode: 'list'}});
  const listHtml = diary.page();
  assert.match(listHtml, /2026\/12\/03｜ときの記録改修/);
  assert.match(listHtml, /運営まとめ/);
  assert.match(listHtml, /ログ 2/);

  diary.click({dataset: {diaryShift: '-1'}});
  assert.equal(diary.getAnchor(), '2026-12-02');
  assert.match(diary.page(), /この日の運営まとめはありません/);
});

test('diaryEntries データモデル: CRUD・バリデーション・最大5000日・後方互換・クラウド非空判定・workspace連携', () => {
  // 旧バックアップ（diaryEntriesキーなし）の後方互換
  const legacy = workspaceFresh();
  delete legacy.diaryEntries;
  assert.deepEqual(workspaceValidate(legacy).diaryEntries, {});

  // 作成（タイトルあり・タイトル空欄）と更新（createdAt保持）
  let w = workspaceFresh();
  w = workspaceSaveDiaryEntry(w, '2026-12-14', {title: '  新日記のスタート  ', body: '今日からときの記録内で日記を書く。'});
  assert.equal(w.diaryEntries['2026-12-14'].title, '新日記のスタート');
  assert.equal(w.diaryEntries['2026-12-14'].body, '今日からときの記録内で日記を書く。');
  const firstCreatedAt = w.diaryEntries['2026-12-14'].createdAt;

  w = workspaceSaveDiaryEntry(w, '2026-12-14', {title: '', body: 'タイトルなしでも更新できる。\n2行目の記録。'});
  assert.equal(w.diaryEntries['2026-12-14'].title, '');
  assert.equal(w.diaryEntries['2026-12-14'].body, 'タイトルなしでも更新できる。\n2行目の記録。');
  assert.equal(w.diaryEntries['2026-12-14'].createdAt, firstCreatedAt);

  // バリデーション（必須・文字数・日付・最大5,000日）
  assert.throws(() => workspaceSaveDiaryEntry(w, '2026-12-14', {title: 'タイトルのみ', body: '   '}), /本文を入力/);
  assert.throws(() => workspaceSaveDiaryEntry(w, '2026-12-14', {title: 'あ'.repeat(161), body: '本文'}), /160文字/);
  assert.throws(() => workspaceSaveDiaryEntry(w, '2026-12-14', {title: '', body: 'い'.repeat(10001)}), /10,000文字/);
  assert.throws(() => workspaceSaveDiaryEntry(w, '2026-02-30', {title: '', body: '不正日付'}), /日付が不正/);

  const tooMany = workspaceFresh();
  const baseTime = new Date('2010-01-01T00:00:00Z');
  for (let i = 0; i < 5001; i++) {
    const d = new Date(baseTime.getTime() + i * 86400000).toISOString().slice(0, 10);
    tooMany.diaryEntries[d] = {title: '', body: 'ok', createdAt: '2026-12-14T00:00:00Z', updatedAt: '2026-12-14T00:00:00Z'};
  }
  assert.throws(() => workspaceValidate(tooMany), /件数が不正/);

  // diaryEntries のみでもクラウド非空判定が true になること
  const map = new Map([[WORKSPACE_KEY, JSON.stringify(w)]]);
  const bundle = collectCloudData({getItem: k => map.get(k) ?? null});
  assert.equal(validateCloudData(bundle).format, 'toki-cloud-state-v1');
  assert.equal(nonEmptyCloudData(bundle), true);

  // 削除（存在しない日の削除もエラーにならない）
  w = workspaceDeleteDiaryEntry(w, '2026-12-14');
  assert.deepEqual(w.diaryEntries, {});
  assert.deepEqual(workspaceDeleteDiaryEntry(w, '2026-12-14').diaryEntries, {});

  // createWorkspace 経由の saveDiaryEntry / deleteDiaryEntry 永続化
  const oldDoc = globalThis.document;
  const oldLoc = globalThis.location;
  const oldWin = globalThis.window;
  globalThis.document = {
    querySelector: () => ({addEventListener() {}}),
    addEventListener() {}
  };
  globalThis.location = {hash: '#diary'};
  globalThis.window = {innerWidth: 1200};
  try {
    const storageMap = new Map();
    const storage = {getItem: k => storageMap.get(k) ?? null, setItem: (k, v) => storageMap.set(k, v)};
    let renders = 0;
    const ws = createWorkspace({
      storage,
      render: () => { renders++; },
      toast() {},
      icon: () => '',
      escapeHTML,
      getTimeRecords: () => [],
      uid,
      localDate: () => '2026-12-14',
      startRecord() {}
    });
    ws.saveDiaryEntry('2026-12-14', {title: '保存確認', body: 'D1同期対象の本文'});
    assert.equal(ws.get().diaryEntries['2026-12-14'].title, '保存確認');
    assert.equal(JSON.parse(storageMap.get(WORKSPACE_KEY)).diaryEntries['2026-12-14'].body, 'D1同期対象の本文');
    assert.ok(renders >= 1);

    ws.deleteDiaryEntry('2026-12-14');
    assert.equal(ws.get().diaryEntries['2026-12-14'], undefined);
    assert.deepEqual(JSON.parse(storageMap.get(WORKSPACE_KEY)).diaryEntries, {});
  } finally {
    globalThis.document = oldDoc;
    globalThis.location = oldLoc;
    globalThis.window = oldWin;
  }
});

test('日記UI: 境界日（2026-12-14）切替・日記CRUD・編集時の下書き保持・既存パネル維持', () => {
  assert.equal(DIARY_START_DATE, '2026-12-14');
  let wsState = workspaceFresh();
  let renderCount = 0;
  const toasts = [];
  const workspaceStub = {
    get: () => wsState,
    addDiaryLog(date, body) { wsState = workspaceChange(wsState, 'diaryLogs', {date, body}, '', uid); renderCount++; },
    updateDiaryLog(id, body) { wsState = workspaceChange(wsState, 'diaryLogs', {body}, id, uid); renderCount++; },
    deleteDiaryLog(id) { wsState = workspaceDelete(wsState, 'diaryLogs', id); renderCount++; },
    saveDiaryEntry(date, payload) { wsState = workspaceSaveDiaryEntry(wsState, date, payload); renderCount++; },
    deleteDiaryEntry(date) { wsState = workspaceDeleteDiaryEntry(wsState, date); renderCount++; },
    toggleHabit(day, habitId) { wsState = workspaceToggleHabit(wsState, day, habitId); renderCount++; }
  };

  const diary = createDiary({
    escapeHTML,
    render: () => { renderCount++; },
    toast: m => toasts.push(m),
    icon: () => '',
    getTimeRecords: () => [],
    lifeLog: {getRecords: () => [], getHealth: () => [], openRecord() {}},
    workspace: workspaceStub,
    startRecord() {},
    localDate: () => '2026-12-14',
    validDate,
    shiftDate
  });

  // 2026-12-14（境界日当日）：未記入フォーム表示＋補助ボタン＋既存パネル維持
  const day14Empty = diary.page();
  assert.match(day14Empty, /id="diary-entry-form"/);
  assert.match(day14Empty, /id="diary-entry-title"/);
  assert.match(day14Empty, /id="diary-entry-body"/);
  assert.doesNotMatch(day14Empty, /diary-summary-panel/);
  assert.match(day14Empty, /class="button secondary" data-diary-action="load"[^>]*>過去の運営まとめを取得<\/button>/);
  assert.match(day14Empty, /気になったこと・ログ/);
  assert.match(day14Empty, /生活ログ/);
  assert.match(day14Empty, /習慣チェック/);
  assert.match(day14Empty, /時間記録/);

  // 2026-12-13（境界日前日）：従来の過去の運営まとめパネルへ切替
  diary.click({dataset: {diaryShift: '-1'}});
  assert.equal(diary.getAnchor(), '2026-12-13');
  const day13Html = diary.page();
  assert.match(day13Html, /diary-summary-panel/);
  assert.match(day13Html, /過去の運営まとめ/);
  assert.doesNotMatch(day13Html, /id="diary-entry-form"/);

  // 2026-12-14へ戻して新規作成（XSSエスケープ確認含む）
  diary.click({dataset: {diaryShift: '1'}});
  assert.equal(diary.getAnchor(), '2026-12-14');
  diary.submit({
    target: {
      id: 'diary-entry-form',
      dataset: {diaryEntryDate: '2026-12-14'},
      elements: {
        title: {value: '初回の日記<b>テスト</b>'},
        body: {value: '夕方散歩した。<script>alert(1)</script>\n明日は記事を書く。'}
      }
    },
    preventDefault() {}
  });
  const savedCard = diary.page();
  assert.match(savedCard, /diary-entry-card/);
  assert.match(savedCard, /初回の日記&lt;b&gt;テスト&lt;\/b&gt;/);
  assert.match(savedCard, /夕方散歩した。&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(savedCard, /<script>alert\(1\)<\/script>/);
  assert.match(savedCard, /data-diary-entry-edit="2026-12-14"/);
  assert.match(savedCard, /data-diary-entry-delete="2026-12-14"/);

  // 編集開始 → 下書き入力 → 習慣チェック（再描画）や別日移動・復帰を挟んでも下書き保持
  diary.click({dataset: {diaryEntryEdit: '2026-12-14'}});
  assert.match(diary.page(), /id="diary-entry-form"/);
  diary.input({id: 'diary-entry-title', value: '書きかけのタイトル'});
  diary.input({id: 'diary-entry-body', value: '書きかけの本文（保持されること）'});
  diary.change({dataset: {diaryHabit: 'walk'}});
  let editingHtml = diary.page();
  assert.match(editingHtml, /書きかけのタイトル/);
  assert.match(editingHtml, /書きかけの本文（保持されること）/);

  // 12/15へ移動しても12/14の下書きは混ざらず、12/14へ戻ると編集下書きが保持されている
  diary.click({dataset: {diaryShift: '1'}});
  assert.equal(diary.getAnchor(), '2026-12-15');
  assert.doesNotMatch(diary.page(), /書きかけのタイトル/);
  assert.doesNotMatch(diary.page(), /書きかけの本文（保持されること）/);
  diary.click({dataset: {diaryShift: '-1'}});
  editingHtml = diary.page();
  assert.match(editingHtml, /書きかけのタイトル/);
  assert.match(editingHtml, /書きかけの本文（保持されること）/);

  // 編集キャンセルで元の保存内容へ戻る
  diary.click({dataset: {diaryAction: 'cancel-entry-edit'}});
  assert.match(diary.page(), /初回の日記&lt;b&gt;テスト&lt;\/b&gt;/);
  assert.doesNotMatch(diary.page(), /書きかけの本文/);

  // タイトル空欄での更新保存
  diary.click({dataset: {diaryEntryEdit: '2026-12-14'}});
  diary.submit({
    target: {
      id: 'diary-entry-form',
      dataset: {diaryEntryDate: '2026-12-14'},
      elements: {title: {value: ''}, body: {value: 'タイトル空欄の更新本文'}}
    },
    preventDefault() {}
  });
  const untitledCard = diary.page();
  assert.match(untitledCard, /タイトル空欄の更新本文/);
  assert.doesNotMatch(untitledCard, /diary-entry-title/);

  // 削除すると未記入フォームに戻る
  diary.click({dataset: {diaryEntryDelete: '2026-12-14'}});
  assert.equal(wsState.diaryEntries['2026-12-14'], undefined);
  assert.match(diary.page(), /id="diary-entry-form"/);
  assert.ok(renderCount > 0);
});

test('日記UI: 一覧・検索モードで日記タイトル・本文を横断検索し、日記バッジと運営まとめバッジを区別表示する', async () => {
  let wsState = workspaceFresh();
  wsState = workspaceSaveDiaryEntry(wsState, '2026-12-14', {
    title: '球春到来に向けた準備',
    body: 'Player Lensのデータ設計を見直した。\n構成メモも更新。'
  });
  wsState = workspaceSaveDiaryEntry(wsState, '2026-12-15', {
    title: '',
    body: 'タイトルなしの散歩メモと読書の感想。'
  });

  const diary = createDiary({
    escapeHTML,
    render() {},
    toast() {},
    icon: () => '',
    getTimeRecords: () => [],
    lifeLog: {getRecords: () => [], getHealth: () => [], openRecord() {}},
    workspace: {
      get: () => wsState,
      saveDiaryEntry(date, payload) { wsState = workspaceSaveDiaryEntry(wsState, date, payload); },
      deleteDiaryEntry(date) { wsState = workspaceDeleteDiaryEntry(wsState, date); },
      addDiaryLog() {},
      updateDiaryLog() {},
      deleteDiaryLog() {},
      toggleHabit() {}
    },
    startRecord() {},
    localDate: () => '2026-12-14',
    validDate,
    shiftDate
  });

  // 過去の運営まとめ（2026-12-13）を取得
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('?page_id=')) return jsonRes({id: pageA, blocks: [], truncated: false});
    return jsonRes({
      items: [{
        id: pageA,
        title: '2026/12/13｜旧Notion最終まとめ',
        date: '2026-12-13',
        summary: '運営まとめの最終回を記録した。',
        fields: ['その他'],
        category: '当日記録',
        url: 'https://app.notion.com/p/pageA'
      }]
    });
  };
  try {
    diary.click({dataset: {diaryAction: 'load'}});
    await flush();
    await flush();
  } finally {
    globalThis.fetch = originalFetch;
  }

  // 一覧モード：日記バッジと運営まとめバッジが区別表示され、スニペットも出る
  diary.click({dataset: {diaryMode: 'list'}});
  const allList = diary.page();
  assert.match(allList, /<span class="diary-badge is-diary">日記<\/span>/);
  assert.match(allList, /<span class="diary-badge is-summary">運営まとめ<\/span>/);
  assert.match(allList, /球春到来に向けた準備/);
  assert.match(allList, /Player Lensのデータ設計を見直した。 構成メモも更新。/);
  assert.match(allList, /タイトルなしの散歩メモと読書の感想。/);
  assert.match(allList, /2026\/12\/13｜旧Notion最終まとめ/);

  // 日記タイトルで検索
  diary.input({id: 'diary-search', value: '球春到来'});
  const byTitle = diary.page();
  assert.match(byTitle, /data-diary-jump="2026-12-14"/);
  assert.doesNotMatch(byTitle, /data-diary-jump="2026-12-15"/);
  assert.doesNotMatch(byTitle, /data-diary-jump="2026-12-13"/);

  // 日記本文で検索
  diary.input({id: 'diary-search', value: '読書の感想'});
  const byBody = diary.page();
  assert.match(byBody, /data-diary-jump="2026-12-15"/);
  assert.doesNotMatch(byBody, /data-diary-jump="2026-12-14"/);
  assert.doesNotMatch(byBody, /data-diary-jump="2026-12-13"/);

  // 過去の運営まとめで検索し、クリックで過去日の運営まとめ表示へ遷移
  diary.input({id: 'diary-search', value: '最終回'});
  const bySummary = diary.page();
  assert.match(bySummary, /data-diary-jump="2026-12-13"/);
  assert.doesNotMatch(bySummary, /data-diary-jump="2026-12-14"/);
  assert.doesNotMatch(bySummary, /data-diary-jump="2026-12-15"/);

  diary.click({dataset: {diaryJump: '2026-12-13'}});
  assert.equal(diary.getAnchor(), '2026-12-13');
  assert.match(diary.page(), /diary-summary-panel/);
});
