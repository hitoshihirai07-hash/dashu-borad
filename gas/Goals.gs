// 既存 doPost の認証後、promote 判定の前から呼ぶ。ロックは doPost の finally で解放。
function handleGoals_(body, lock) {
  lock.waitLock(10000);
  const GOAL_SPREADSHEET_ID = '1iVXIOmBlTsNsuNE1sJE1ASopWL_BVX7TOqR77YY9Ito';
  const GOAL_SHEET_NAME = 'Goal・目標管理';
  const GOAL_SHEET_GID = 198620271;
  const active = SpreadsheetApp.getActiveSpreadsheet();
  const ss = (active && active.getId() === GOAL_SPREADSHEET_ID)
    ? active
    : SpreadsheetApp.openById(GOAL_SPREADSHEET_ID);
  const sheet = ss.getSheetByName(GOAL_SHEET_NAME);
  if (ss.getId() !== GOAL_SPREADSHEET_ID || !sheet || sheet.getSheetId() !== GOAL_SHEET_GID)
    throw Error('対象シートを確認してください。');
  function read() {
    const range = sheet.getRange(1, 1, Math.max(1, sheet.getLastRow()), 7);
    const data = range.getValues();
    const formulas = range.getFormulas();
    const version = Utilities.base64EncodeWebSafe(Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256, JSON.stringify([data, formulas]), Utilities.Charset.UTF_8));
    if (JSON.stringify(data.shift()) !== JSON.stringify(['プロジェクトID','プロジェクト名','目標','完了条件','目標期限','設定状態','更新日']))
      throw Error('Goal・目標管理のA1〜G1を確認してください。');
    const rows = data.map(([id,name,goal,done,stateDate,status],i)=>({
      row:i+2,id:String(id),name:String(name),goal:String(goal),done:String(done),status:String(status),
      invalid:formulas[i+1].slice(0,2).some(Boolean)||typeof id!=='string'||typeof name!=='string'
    })).filter((r,i)=>data[i].some(v=>v!=='')||formulas[i+1].some(Boolean));
    return {version,rows};
  }
  const before = read();
  if (body.action === 'goalRead') return jsonResponse_({ok:true,...before});
  if (body.action !== 'goalSync' || before.version !== body.version || !Array.isArray(body.changes))
    throw Error('シートが変更されました。再取得してください。');
  const seen = new Set(), names = new Set();
  const valid = (v,n)=>typeof v==='string' && v.length<=n;
  for (const c of body.changes) {
    const matches = before.rows.filter(r=>r.id.trim()===c.id);
    if (!valid(c.id,160)||!valid(c.name,160)||!c.id.trim()||!c.name.trim()||
        seen.has(c.id)||names.has(c.name)||before.rows.some(r=>r.name.trim()===c.name && r.id!==c.id))
      throw Error('プロジェクトID・名称が不正または重複しています。');
    seen.add(c.id); names.add(c.name);
    if (c.row===0) {
      if (matches.length||!valid(c.goal,1600)||!valid(c.done,1600)) throw Error('追加内容を確認してください。');
    } else if (matches.length!==1||matches[0].invalid||matches[0].id!==c.id||
               matches[0].row!==c.row||matches[0].name!==c.oldName) throw Error('対象行を再取得してください。');
  }
  // A〜D列のみ RichTextValue で書き込み（先頭0・"="もそのまま保持し、先頭'を混ぜない）。E列は空欄のまま触らず、F・G列は通常値で書く。
  const toRich = v => SpreadsheetApp.newRichTextValue().setText(String(v)).build();
  const updates = body.changes.filter(c => c.row > 0);
  const adds = body.changes.filter(c => !c.row);
  for (const c of updates) {
    const pair = sheet.getRange(c.row, 1, 1, 2).getValues()[0];
    if (pair[0] !== c.id || pair[1] !== c.oldName) throw Error('シートが変更されました。再取得してください。');
    const nameCell = sheet.getRange(c.row, 2);
    nameCell.setNumberFormat('@');
    nameCell.setRichTextValue(toRich(c.name));
  }
  if (adds.length) {
    const lastDataRow = before.rows.reduce((max, r) => Math.max(max, r.row), 1);
    const startRow = Math.max(lastDataRow, sheet.getLastRow()) + 1;
    const endRow = startRow + adds.length - 1;
    if (endRow > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), endRow - sheet.getMaxRows());
    const block = sheet.getRange(startRow, 1, adds.length, 7);
    if (!block.isBlank()) throw Error('追加位置が変更されました。再取得してください。');
    const textRange = sheet.getRange(startRow, 1, adds.length, 4);
    textRange.setNumberFormat('@');
    textRange.setRichTextValues(adds.map(c => [toRich(c.id), toRich(c.name), toRich(c.goal), toRich(c.done)]));
    sheet.getRange(startRow, 6, adds.length, 1).setValues(adds.map(() => ['検討中']));
    const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
    const dateRange = sheet.getRange(startRow, 7, adds.length, 1);
    dateRange.setNumberFormat('yyyy-mm-dd');
    dateRange.setValues(adds.map(() => [today]));
  }
  SpreadsheetApp.flush();
  return jsonResponse_({ok:true,...read()});
}
