# スプレッドシート連携（次回タスク候補）の導入手順

「ときの記録」の **次回タスク候補** 画面を、Googleスプレッドシート「Sora Office 連携タスク管理」（`次回候補タスク` シート）と連携させるための初期設定手順です。
※ Notionの「タスク同期」と「メモ」機能は変更せずそのまま残ります。

---

## 全体の仕組み（無料・シート非公開・CSV/コミット不要）

1. スプレッドシート内の **Google Apps Script（GAS）Webアプリ** が、合言葉（シークレットトークン）を確認したうえで `次回候補タスク` シートの読み取りと更新を行います。
2. Cloudflare Pages Functions（`/api/notion/backlog`）が、ログイン済みセッションを確認したうえでサーバー側から GAS を呼び出します。
3. スプレッドシートを編集したあと、ときの記録で **「候補を取得・更新」** を押すだけで即時反映されます。
4. ときの記録で **「この日でToDoに登録」** を押すと、ときの記録にタスクを作成すると同時に、スプレッドシート側の `状態` を **`進行中`**、`予定日` を **指定した実行日（`YYYY-MM-DD`）** に自動更新します。

---

## 手順1：GoogleスプレッドシートにGASを設定する（初回のみ）

1. スプレッドシート **「Sora Office 連携タスク管理」** を開きます。
2. 上部メニューの **「拡張機能」 → 「Apps Script」** を開きます。
3. エディタに最初から入っているコードを削除し、下記のコードをすべて貼り付けて保存（Ctrl+S）します。

```javascript
const SHEET_NAME = '次回候補タスク';
const ALLOWED_STATUSES = ['対応可能', '進行中', '確認待ち', '保留', '完了'];

function jsonResponse_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

function timingSafeEqual_(a, b) {
  const left = String(a || '');
  const right = String(b || '');
  if (!left || left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}

function verifySecret_(provided) {
  const expected = PropertiesService.getScriptProperties().getProperty('API_SECRET') || '';
  return Boolean(expected) && timingSafeEqual_(provided, expected);
}

function getHeaderMap_(headerRow) {
  const map = {};
  for (let i = 0; i < headerRow.length; i++) {
    const name = String(headerRow[i] || '').trim();
    if (name && map[name] === undefined) map[name] = i;
  }
  return map;
}

function getTargetSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error('シート「' + SHEET_NAME + '」が見つかりません。');
  return { ss, sheet };
}

function doGet(e) {
  try {
    const secret = e && e.parameter ? e.parameter.secret : '';
    if (!verifySecret_(secret)) {
      return jsonResponse_({ ok: false, error: '認証に失敗しました。' });
    }

    const { ss, sheet } = getTargetSheet_();
    const values = sheet.getDataRange().getDisplayValues();
    if (values.length < 2) {
      return jsonResponse_({ ok: true, sheetUrl: ss.getUrl(), items: [] });
    }

    const cols = getHeaderMap_(values[0]);
    if (cols['ID'] === undefined || cols['状態'] === undefined || cols['タスク名'] === undefined) {
      return jsonResponse_({ ok: false, error: '必要な列（ID・状態・タスク名）が見つかりません。' });
    }

    const baseUrl = ss.getUrl();
    const gid = sheet.getSheetId();
    const items = [];

    for (let r = 1; r < values.length; r++) {
      const row = values[r];
      const id = String(row[cols['ID']] || '').trim();
      const status = String(row[cols['状態']] || '').trim();
      const title = String(row[cols['タスク名']] || '').trim();
      if (!id || !title || status !== '対応可能') continue;

      items.push({
        id: id,
        title: title,
        status: status,
        project: cols['プロジェクト'] !== undefined ? String(row[cols['プロジェクト']] || '').trim() : '',
        role: cols['担当役割'] !== undefined ? String(row[cols['担当役割']] || '').trim() : '',
        priority: cols['優先度'] !== undefined ? String(row[cols['優先度']] || '').trim() : '',
        prompt: cols['AIプロンプト'] !== undefined ? String(row[cols['AIプロンプト']] || '').trim() : '',
        memo: cols['根拠・メモ'] !== undefined ? String(row[cols['根拠・メモ']] || '').trim() : '',
        url: baseUrl + '#gid=' + gid + '&range=A' + (r + 1)
      });
    }

    return jsonResponse_({ ok: true, sheetUrl: baseUrl, items: items });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err && err.message ? err.message : '候補を取得できませんでした。' });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const body = JSON.parse(raw);

    if (!verifySecret_(body.secret)) {
      return jsonResponse_({ ok: false, error: '認証に失敗しました。' });
    }

    if (body.action !== 'promote') {
      return jsonResponse_({ ok: false, error: '未対応の操作です。' });
    }

    const targetId = String(body.id || '').trim();
    const due = String(body.day || '').trim();
    const nextStatus = String(body.status || '進行中').trim();

    if (!targetId) {
      return jsonResponse_({ ok: false, error: 'IDが指定されていません。' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) {
      return jsonResponse_({ ok: false, error: '予定日の形式が不正です。' });
    }
    if (ALLOWED_STATUSES.indexOf(nextStatus) === -1) {
      return jsonResponse_({ ok: false, error: '許可されていない状態です。' });
    }

    lock.waitLock(10000);
    const { sheet } = getTargetSheet_();
    const values = sheet.getDataRange().getDisplayValues();
    if (values.length < 2) {
      return jsonResponse_({ ok: false, error: '対象データがありません。' });
    }

    const cols = getHeaderMap_(values[0]);
    if (cols['ID'] === undefined || cols['状態'] === undefined) {
      return jsonResponse_({ ok: false, error: '必要な列（ID・状態）が見つかりません。' });
    }

    let targetRow = -1;
    for (let r = 1; r < values.length; r++) {
      if (String(values[r][cols['ID']] || '').trim() === targetId) {
        targetRow = r + 1;
        break;
      }
    }
    if (targetRow === -1) {
      return jsonResponse_({ ok: false, error: '対象のIDがスプレッドシートに見つかりません。' });
    }

    sheet.getRange(targetRow, cols['状態'] + 1).setValue(nextStatus);
    if (cols['予定日'] !== undefined) {
      const dueCell = sheet.getRange(targetRow, cols['予定日'] + 1);
      dueCell.setNumberFormat('yyyy-mm-dd');
      dueCell.setValue(due);
    }
    SpreadsheetApp.flush();

    return jsonResponse_({ ok: true, id: targetId, status: nextStatus, due: due });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err && err.message ? err.message : 'スプレッドシートの更新に失敗しました。' });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}
```

---

## 手順2：合言葉（`API_SECRET`）をGASに登録する

1. Apps Script 画面の左メニューから **「プロジェクトの設定」（歯車アイコン）** を開きます。
2. 下部にある **「スクリプト プロパティ」 → 「スクリプト プロパティを追加」** を押します。
3. 以下を入力して保存します。
   - **プロパティ**：`API_SECRET`
   - **値**：任意の長いランダム文字列（英数字32文字以上を推奨。例：パスワード生成ツールで作った文字列）

---

## 手順3：GASをWebアプリとしてデプロイする

1. Apps Script 画面の右上 **「デプロイ」 → 「新しいデプロイ」** を押します。
2. 種類の選択（歯車アイコン）から **「ウェブアプリ」** を選びます。
3. 次のように設定して **「デプロイ」** を押します。
   - **次のユーザーとして実行**：`自分`
   - **アクセスできるユーザー**：`全員`（`API_SECRET` が一致しないアクセスはすべて拒否されます）
4. 初回のみ承認画面が出るので、ご自身のGoogleアカウントで許可します。
   （「このアプリはGoogleで確認されていません」と出た場合は「詳細」→「（無題のプロジェクト）に移動」→「許可」）
5. 表示された **ウェブアプリのURL**（`https://script.google.com/macros/s/.../exec`）をコピーします。

> **注意**：スプレッドシート自体の共有設定は **非公開のまま** で問題ありません。

---

## 手順4：Cloudflare Pages の Secret に登録する

1. Cloudflare ダッシュボードで「ときの記録（`dashu-borad`）」の Pages プロジェクトを開きます。
2. **Settings → Variables and Secrets** で、以下の2つを **Secret（暗号化）** として追加します。
   - `SHEETS_BACKLOG_URL`：手順3でコピーしたウェブアプリのURL
   - `SHEETS_BACKLOG_SECRET`：手順2で設定した `API_SECRET` と同じ文字列
3. 設定を反映するため、Cloudflare Pages を再デプロイします（または今回のPUSH後のデプロイ後に設定した場合は再デプロイを実行します）。

> **注意**：`SHEETS_BACKLOG_URL` や `SHEETS_BACKLOG_SECRET` は GitHub・フロントエンドコード・チャットには貼り付けないでください。

---

## 手順5：動作確認

1. 「ときの記録」にログインし、**「タスク」 → 「次回タスク候補」** を開きます。
2. **「候補を取得・更新」** を押し、`状態 = 対応可能` のタスクが表示されることを確認します。
3. 任意の候補で **実行日** を指定して **「この日でToDoに登録」** を押します。
4. ときの記録のタスク一覧に登録され、スプレッドシート側で該当行の `状態` が **`進行中`**、`予定日` が **指定した日付** に変わっていれば完了です。
