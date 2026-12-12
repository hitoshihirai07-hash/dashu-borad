// 既存 doPost の認証後、promote 判定の前から呼ぶ。ロックは doPost の finally で解放。
function handleGoals_(body, lock) {
  lock.waitLock(10000);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Goal・目標管理');
  if (ss.getId() !== '1iVXIOmBlTsNsuNE1sJE1ASopWL_BVX7TOqR77YY9Ito' ||
      !sheet || sheet.getSheetId() !== 198620271) throw Error('対象シートを確認してください。');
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
  // RichTextValue keeps IDs, leading zeros and text starting with "=" literal.
  const text = v=>SpreadsheetApp.newRichTextValue().setText(v).build();
  for (const c of body.changes) {
    if (c.row) {
      const pair = sheet.getRange(c.row,1,1,2).getValues()[0];
      if (pair[0]!==c.id||pair[1]!==c.oldName) throw Error('シートが変更されました。再取得してください。');
      sheet.getRange(c.row,2).setRichTextValue(text(c.name));
    } else {
      const at = sheet.getLastRow()+1;
      if (at>sheet.getMaxRows()) sheet.insertRowAfter(at-1);
      const target = sheet.getRange(at,1,1,7);
      if (!target.isBlank()) throw Error('追加位置が変更されました。再取得してください。');
      const today = Utilities.formatDate(new Date(),ss.getSpreadsheetTimeZone(),'yyyy-MM-dd');
      target.setRichTextValues([[c.id,c.name,c.goal,c.done,'','検討中',today].map(text)]);
    }
  }
  SpreadsheetApp.flush();
  return jsonResponse_({ok:true,...read()});
}
