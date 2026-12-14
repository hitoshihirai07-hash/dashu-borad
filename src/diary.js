import {LIFE_FIELDS, lifeWeekday} from './life-model.js';
import {HABITS} from './workspace-model.js';

export const DIARY_START_DATE = '2026-12-14';

export function createDiary({
  escapeHTML: esc,
  render,
  toast,
  icon,
  getTimeRecords = () => [],
  lifeLog,
  workspace,
  startRecord,
  localDate,
  validDate,
  shiftDate
}) {
  const SUMMARY_DB_URL = 'https://app.notion.com/p/85209f03f2f44d1793e66a2f8052b64c';
  let anchor = localDate();
  let mode = 'day';
  let search = '';
  let items = [];
  let loaded = false;
  let busy = false;
  let message = '';
  let pageBodies = new Map();
  let draftBody = '';
  let editingId = '';
  let editDraft = '';
  let editingEntryDate = '';
  const entryDrafts = new Map();
  let listPage = 1;

  const isDiaryDate = day => typeof day === 'string' && day >= DIARY_START_DATE;
  const isOffline = () => typeof location !== 'undefined' && location.protocol === 'file:';
  const safeLink = url => typeof url === 'string' && /^https?:\/\//i.test(url) ? url : '';
  const fmtNum = n => n === null || n === undefined ? '—' : String(Number(n.toFixed(2)));
  const fmtInt = n => n === null || n === undefined ? '—' : Math.round(n).toLocaleString('ja-JP');
  const fmtMinutes = m => {
    if (!m) return '0分';
    const h = Math.floor(m / 60), min = m % 60;
    return `${h ? h + '時間' : ''}${min ? min + '分' : ''}`;
  };
  const fmtClock = iso => {
    if (!iso) return '';
    const d = new Date(iso);
    if (!Number.isFinite(+d)) return '';
    return d.toLocaleTimeString('ja-JP', {hour: '2-digit', minute: '2-digit'});
  };
  const fmtDateTime = iso => {
    if (!iso) return '';
    const d = new Date(iso);
    if (!Number.isFinite(+d)) return '';
    return d.toLocaleString('ja-JP', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'});
  };
  const displayDate = day => `${day.replaceAll('-', '/')}（${lifeWeekday(day)}）`;

  async function api(url) {
    const res = await fetch(url, {credentials: 'same-origin', cache: 'no-store'});
    const data = await res.json().catch(() => ({error: 'サーバーの応答を読み込めません。'}));
    if (!res.ok) throw Error(data.error || 'Notionの運営まとめを取得できませんでした。');
    return data;
  }

  async function loadBody(pageId, force = false) {
    if (!pageId || isOffline()) return;
    if (!force && pageBodies.has(pageId)) return;
    pageBodies.set(pageId, {loading: true});
    render();
    try {
      const data = await api('/api/notion/daily-summary?page_id=' + encodeURIComponent(pageId));
      pageBodies.set(pageId, {
        loading: false,
        blocks: Array.isArray(data.blocks) ? data.blocks : [],
        truncated: !!data.truncated,
        editedAt: data.editedAt || ''
      });
    } catch (e) {
      pageBodies.set(pageId, {loading: false, error: e.message || '本文を取得できませんでした。'});
    }
    render();
  }

  function ensureBodiesForDate(day, force = false) {
    if (!loaded || isOffline() || isDiaryDate(day)) return;
    const matches = items.filter(x => x.date === day);
    for (const item of matches) loadBody(item.id, force);
  }

  async function loadSummaries() {
    if (busy) return;
    if (isOffline()) {
      toast('オフライン版ではNotionの運営まとめを取得できません。Cloudflare版でログインしてご利用ください。');
      return;
    }
    busy = true;
    message = 'Notionから過去の運営まとめを取得しています…';
    render();
    try {
      const data = await api('/api/notion/daily-summary');
      items = Array.isArray(data.items) ? data.items : [];
      pageBodies.clear();
      loaded = true;
      message = `過去の運営まとめを ${items.length}件取得しました。`;
      busy = false;
      render();
      if (mode !== 'day' || isDiaryDate(anchor)) toast(message);
      ensureBodiesForDate(anchor, true);
    } catch (e) {
      busy = false;
      message = e.message || '運営まとめの取得に失敗しました。';
      toast(message);
      render();
    }
  }

  function runsHTML(runs = []) {
    return (Array.isArray(runs) ? runs : []).map(x => {
      let s = esc(x.text || '');
      if (x.code) s = '<code>' + s + '</code>';
      if (x.bold) s = '<strong>' + s + '</strong>';
      if (x.italic) s = '<em>' + s + '</em>';
      if (x.underline) s = '<u>' + s + '</u>';
      if (x.strikethrough) s = '<s>' + s + '</s>';
      const link = safeLink(x.href);
      return link ? '<a href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">' + s + '</a>' : s;
    }).join('');
  }

  function blockHTML(block) {
    const type = block.type || '';
    const inner = runsHTML(block.runs);
    const children = (block.children || []).map(blockHTML).join('');
    let html = '';
    if (/^heading_[123]$/.test(type)) {
      const tag = {heading_1: 'h4', heading_2: 'h5', heading_3: 'h6'}[type];
      html = `<${tag}>${inner}</${tag}>`;
    } else if (type === 'bulleted_list_item') {
      html = `<div class="notion-block-list">• <span>${inner}</span></div>`;
    } else if (type === 'numbered_list_item') {
      html = `<div class="notion-block-list">– <span>${inner}</span></div>`;
    } else if (type === 'to_do') {
      html = `<div class="notion-block-list"><input type="checkbox" disabled ${block.checked ? 'checked' : ''} aria-label="Notionのチェック項目"> <span>${inner}</span></div>`;
    } else if (type === 'toggle') {
      html = `<div class="notion-block-toggle">▸ ${inner}</div>`;
    } else if (type === 'quote') {
      html = `<blockquote>${inner}</blockquote>`;
    } else if (type === 'callout') {
      html = `<aside>${esc(block.icon || '💡')} ${inner}</aside>`;
    } else if (type === 'code') {
      html = `<pre><code>${inner}</code></pre>`;
    } else if (type === 'divider') {
      html = '<hr>';
    } else if (type === 'table') {
      html = `<div class="notion-block-table"><table><tbody>${children}</tbody></table></div>`;
    } else if (type === 'table_row') {
      html = `<tr>${(block.cells || []).map(cell => `<td>${runsHTML(cell)}</td>`).join('')}</tr>`;
    } else if (type === 'image' || type === 'file' || type === 'pdf' || type === 'video') {
      const link = safeLink(block.url);
      const label = type === 'image' ? '画像を開く' : type === 'pdf' ? 'PDFを開く' : type === 'video' ? '動画を開く' : 'ファイルを開く';
      html = link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${label}</a>` : '<span class="muted">添付ファイル</span>';
      if (block.caption?.length) html += `<div class="muted">${runsHTML(block.caption)}</div>`;
    } else if (type === 'bookmark' || type === 'embed' || type === 'link_preview') {
      const link = safeLink(block.url);
      html = link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${inner || esc(link)}</a>` : inner;
    } else if (type === 'child_page' || type === 'child_database') {
      html = '<p class="muted">Notionの子ページ（Notionで開いて確認してください）</p>';
    } else if (type === 'column_list' || type === 'column' || type === 'synced_block' || type === 'unsupported') {
      html = '';
    } else {
      html = inner ? `<p>${inner}</p>` : '';
    }
    if (type === 'table' || type === 'table_row') return html;
    return `<div class="notion-page-block">${html}${children ? `<div class="notion-page-children">${children}</div>` : ''}</div>`;
  }

  function summaryBodyHTML(pageId) {
    const state = pageBodies.get(pageId);
    if (!state || state.loading) {
      return '<div class="notion-page-body diary-notion-body"><p class="muted" role="status">運営まとめの内容を読み込み中…</p></div>';
    }
    if (state.error) {
      return `<div class="notion-page-body diary-notion-body"><p class="error" role="alert">${esc(state.error)}</p><button type="button" class="button secondary" data-diary-body-retry="${esc(pageId)}">内容を再取得</button></div>`;
    }
    return `<div class="notion-page-body diary-notion-body">
      <h4>今日のまとめ本文</h4>
      ${state.blocks.length ? state.blocks.map(blockHTML).join('') : '<p class="muted">本文の記載はありません。</p>'}
      ${state.truncated ? '<p class="muted">本文が長いため一部省略しています。残りはNotionで確認してください。</p>' : ''}
    </div>`;
  }

  function diaryEntryPanel() {
    const entry = workspace.get().diaryEntries?.[anchor] || null;
    const isEditing = Boolean(entry && editingEntryDate === anchor);
    const draft = entryDrafts.get(anchor);

    if (entry && !isEditing) {
      const edited = Boolean(entry.updatedAt && entry.updatedAt !== entry.createdAt);
      const stamp = edited ? fmtDateTime(entry.updatedAt) : fmtDateTime(entry.createdAt);
      return `<section class="panel diary-entry-panel" aria-label="日記">
        <div class="panel-heading">
          <div>
            <h2>日記</h2>
            <small>${displayDate(anchor)}${stamp ? ` ・ ${edited ? '更新 ' : '記録 '}${esc(stamp)}` : ''}</small>
          </div>
          <div class="diary-entry-head-actions">
            <button type="button" class="button secondary" data-diary-entry-edit="${esc(anchor)}">${icon('edit')}編集</button>
            <button type="button" class="button secondary diary-entry-delete-btn" data-diary-entry-delete="${esc(anchor)}">${icon('trash')}削除</button>
          </div>
        </div>
        <article class="diary-entry-card">
          ${entry.title ? `<h3 class="diary-entry-title">${esc(entry.title)}</h3>` : ''}
          <p class="diary-entry-body">${esc(entry.body)}</p>
        </article>
      </section>`;
    }

    const titleVal = draft ? draft.title : (entry ? entry.title : '');
    const bodyVal = draft ? draft.body : (entry ? entry.body : '');
    return `<section class="panel diary-entry-panel" aria-label="日記">
      <div class="panel-heading">
        <div>
          <h2>${isEditing ? '日記を編集' : '日記'}</h2>
          <small>${displayDate(anchor)}（D1同期・バックアップ対象）</small>
        </div>
      </div>
      <form id="diary-entry-form" class="diary-entry-form" data-diary-entry-date="${esc(anchor)}">
        <label class="diary-entry-field">
          <span>タイトル <span class="muted">（任意・160文字まで）</span></span>
          <input id="diary-entry-title" type="text" name="title" maxlength="160" value="${esc(titleVal)}" placeholder="タイトルを入力（空欄でも保存できます）">
        </label>
        <label class="diary-entry-field">
          <span>本文 <span class="muted">（必須・10,000文字まで）</span></span>
          <textarea id="diary-entry-body" name="body" rows="8" maxlength="10000" required placeholder="今日あったこと、考えたこと、振り返りを自由に記録…">${esc(bodyVal)}</textarea>
        </label>
        <div class="diary-entry-form-actions">
          <small class="muted">${displayDate(anchor)} に保存（ときの記録内で完結・1日1件）</small>
          <div class="diary-entry-form-buttons">
            ${isEditing ? '<button type="button" class="button secondary" data-diary-action="cancel-entry-edit">キャンセル</button>' : ''}
            <button type="submit" class="button primary">${isEditing ? '変更を保存' : '日記を保存'}</button>
          </div>
        </div>
      </form>
    </section>`;
  }

  function summaryPanel() {
    const dayItems = items.filter(x => x.date === anchor);
    const latest = items.find(x => x.date && !isDiaryDate(x.date));
    return `<section class="panel diary-summary-panel" aria-label="過去の運営まとめ">
      <div class="panel-heading">
        <div>
          <h2>過去の運営まとめ</h2>
          <small>Notion「今日の運営まとめ」DB（2026/12/13以前・閲覧専用）</small>
        </div>
        <a class="text-button" href="${SUMMARY_DB_URL}" target="_blank" rel="noopener noreferrer">Notion DBを開く</a>
      </div>
      ${isOffline()
        ? '<p class="muted">オフライン版ではNotionの運営まとめを取得できません。Cloudflare版ログイン時に取得・閲覧できます。</p>'
        : !loaded
          ? `<div class="diary-summary-prompt">
              <p class="muted">手動取得方式です。ボタンを押すと、Notionから2026/12/13以前の運営まとめと中の内容を取得して表示します。</p>
              <button type="button" class="button secondary" data-diary-action="load" ${busy ? 'disabled' : ''}>${busy ? '取得中…' : '過去の運営まとめを取得'}</button>
            </div>`
          : dayItems.length
            ? dayItems.map(item => `<article class="diary-summary-entry">
                <div class="diary-summary-head">
                  <h3>${esc(item.title)}</h3>
                  ${item.url ? `<a class="text-button" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">Notionで開く</a>` : ''}
                </div>
                <div class="diary-summary-tags">
                  ${item.category ? `<span class="diary-chip diary-chip-kind">${esc(item.category)}</span>` : ''}
                  ${(item.fields || []).map(f => `<span class="diary-chip">${esc(f)}</span>`).join('')}
                </div>
                ${item.summary ? `<div class="diary-summary-overview"><strong>概要</strong><p>${esc(item.summary)}</p></div>` : ''}
                ${summaryBodyHTML(item.id)}
              </article>`).join('')
            : `<div class="diary-empty-inline">
                <p class="muted">この日の運営まとめはありません。</p>
                ${latest && latest.date !== anchor ? `<button type="button" class="button secondary" data-diary-jump="${esc(latest.date)}">最新のまとめ（${esc(latest.date.replaceAll('-', '/'))}）を見る</button>` : ''}
              </div>`}
      ${message ? `<p class="diary-status-note" role="status">${esc(message)}</p>` : ''}
    </section>`;
  }

  function logsPanel() {
    const logs = (workspace.get().diaryLogs || [])
      .filter(x => x.date === anchor)
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    return `<section class="panel diary-logs-panel" aria-label="気になったこと・日記ログ">
      <div class="panel-heading">
        <div>
          <h2>気になったこと・ログ</h2>
          <small>${logs.length ? `${logs.length}件` : 'その日の気づきや補足を記録'}</small>
        </div>
      </div>
      <form id="diary-log-form" class="diary-log-form">
        <label class="visually-hidden" for="diary-log-input">気になったこと</label>
        <textarea id="diary-log-input" name="body" rows="3" maxlength="2000" placeholder="この日を振り返って気になったこと、残しておきたいメモを記入…">${esc(draftBody)}</textarea>
        <div class="diary-log-form-actions">
          <small class="muted">${displayDate(anchor)} に保存（D1同期・バックアップ対象）</small>
          <button type="submit" class="button primary">${icon('plus')}ログを残す</button>
        </div>
      </form>
      <div class="diary-log-list">
        ${logs.length ? logs.map(log => editingId === log.id
          ? `<form class="diary-log-edit-form" data-diary-edit-form="${esc(log.id)}">
              <textarea name="body" rows="3" maxlength="2000" required>${esc(editDraft)}</textarea>
              <div class="diary-log-item-actions">
                <button type="submit" class="button primary">保存</button>
                <button type="button" class="button secondary" data-diary-action="cancel-edit">キャンセル</button>
              </div>
            </form>`
          : `<article class="diary-log-item">
              <div class="diary-log-item-body">
                <p>${esc(log.body)}</p>
                <small class="muted">${esc(fmtClock(log.createdAt) || log.date)}${log.updatedAt && log.updatedAt !== log.createdAt ? '（編集済）' : ''}</small>
              </div>
              <div class="diary-log-item-actions">
                <button type="button" class="icon-button" data-diary-edit="${esc(log.id)}" aria-label="ログを編集">${icon('edit')}</button>
                <button type="button" class="icon-button" data-diary-delete="${esc(log.id)}" aria-label="ログを削除">${icon('trash')}</button>
              </div>
            </article>`).join('')
          : '<p class="muted diary-empty-copy">この日の気になったことログはまだありません。</p>'}
      </div>
    </section>`;
  }

  function lifePanel() {
    const r = (lifeLog?.getRecords?.() || []).find(x => x.date === anchor);
    const h = (lifeLog?.getHealth?.() || []).find(x => x.date === anchor);
    if (!r && !h) {
      return `<section class="panel diary-side-panel" aria-label="この日の生活ログ">
        <div class="panel-heading">
          <h2>生活ログ</h2>
          <a class="text-button" href="#life-log">生活ログ画面</a>
        </div>
        <p class="muted diary-empty-copy">この日の生活ログはまだありません。</p>
        <button type="button" class="button secondary" data-diary-life-edit="${esc(anchor)}">${icon('plus')}この日の生活ログを記録</button>
      </section>`;
    }

    const coreMetrics = r ? [
      ['睡眠', r.sleep !== null ? `${fmtNum(r.sleep)}時間` : '—'],
      ['体調', r.condition !== null ? `${fmtNum(r.condition)} / 5` : '—'],
      ['気分', r.mood !== null ? `${fmtNum(r.mood)} / 5` : '—'],
      ['疲労感', r.fatigue !== null ? `${fmtNum(r.fatigue)} / 5` : '—']
    ] : [];
    const extraMetrics = [];
    if (r?.walk !== null && r?.walk !== undefined) extraMetrics.push(`歩いた時間 ${fmtNum(r.walk)}分`);
    if (r?.exercise !== null && r?.exercise !== undefined) extraMetrics.push(`運動 ${fmtNum(r.exercise)}分`);
    if (r?.wake || r?.bed) extraMetrics.push(`起床 ${r.wake ? r.wake.slice(0, 5) : '—'} / 前日就寝 ${r.bed ? r.bed.slice(0, 5) : '—'}`);
    if (r?.temperature !== null && r?.temperature !== undefined) extraMetrics.push(`体温 ${fmtNum(r.temperature)}℃`);
    if (h) extraMetrics.push(`歩数 ${fmtInt(h.steps)}歩（${fmtNum(h.distanceKm)}km）`);

    const mealFields = LIFE_FIELDS.filter(f => ['breakfast', 'lunch', 'dinner'].includes(f.key) && r?.[f.key]);
    const choiceFields = LIFE_FIELDS.filter(f => f.type === 'choice' && r?.[f.key]);
    const textFields = LIFE_FIELDS.filter(f => f.group === 2 && f.type === 'text' && r?.[f.key]);

    return `<section class="panel diary-side-panel" aria-label="この日の生活ログ">
      <div class="panel-heading">
        <h2>生活ログ</h2>
        <button type="button" class="text-button" data-diary-life-edit="${esc(anchor)}">${icon('edit')}${r ? '編集' : '記録する'}</button>
      </div>
      ${coreMetrics.length ? `<div class="diary-kpi-grid">${coreMetrics.map(([label, val]) => `<div class="diary-kpi"><span>${label}</span><strong>${esc(val)}</strong></div>`).join('')}</div>` : ''}
      ${extraMetrics.length ? `<div class="diary-meta-chips">${extraMetrics.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
      ${textFields.length ? `<dl class="diary-life-notes">${textFields.map(f => `<div><dt>${esc(f.label)}</dt><dd>${esc(r[f.key])}</dd></div>`).join('')}</dl>` : ''}
      ${(mealFields.length || choiceFields.length) ? `<details class="diary-life-details"><summary>食事・生活チェックを見る</summary>
        ${mealFields.length ? `<dl class="diary-life-notes">${mealFields.map(f => `<div><dt>${esc(f.label)}</dt><dd>${esc(r[f.key])}</dd></div>`).join('')}</dl>` : ''}
        ${choiceFields.length ? `<div class="diary-meta-chips">${choiceFields.map(f => `<span>${esc(f.label)}：${esc(r[f.key])}</span>`).join('')}</div>` : ''}
      </details>` : ''}
    </section>`;
  }

  function habitsPanel() {
    const doneIds = new Set(workspace.get().habits?.[anchor] || []);
    return `<section class="panel diary-side-panel" aria-label="この日の習慣チェック">
      <div class="panel-heading">
        <h2>習慣チェック</h2>
        <small>${doneIds.size} / ${HABITS.length}</small>
      </div>
      <div class="diary-habit-grid">
        ${HABITS.map(h => {
          const checked = doneIds.has(h.id);
          return `<label class="habit-item diary-habit-item ${checked ? 'done' : ''}">
            <input type="checkbox" data-diary-habit="${esc(h.id)}" ${checked ? 'checked' : ''}>
            <span>${esc(h.label)}</span>
          </label>`;
        }).join('')}
      </div>
    </section>`;
  }

  function timePanel() {
    const records = getTimeRecords()
      .filter(r => !r.deleted && r.date === anchor)
      .sort((a, b) => (a.startTime || '99:99').localeCompare(b.startTime || '99:99') || (a.updatedAt || '').localeCompare(b.updatedAt || '') || (a.id || '').localeCompare(b.id || ''));
    const total = records.reduce((sum, r) => sum + (Number(r.minutes) || 0), 0);

    return `<section class="panel diary-side-panel" aria-label="この日の時間記録">
      <div class="panel-heading">
        <div>
          <h2>時間記録</h2>
          <small>${records.length ? `${records.length}件 ・ 合計 ${fmtMinutes(total)}` : '記録なし'}</small>
        </div>
        <button type="button" class="text-button" data-diary-add-time="${esc(anchor)}">${icon('plus')}記録</button>
      </div>
      ${records.length
        ? `<ul class="diary-time-list">${records.map(r => `<li>
            <div class="diary-time-head">
              <strong>${esc(r.activity)}</strong>
              <span>${fmtMinutes(r.minutes)}</span>
            </div>
            <div class="diary-time-meta">${esc(r.project)}${r.startTime || r.endTime ? ` ・ ${esc(r.startTime || '')}${r.startTime && r.endTime ? '〜' : ''}${esc(r.endTime || '')}` : ''}</div>
            ${r.note ? `<p class="diary-time-note">${esc(r.note)}</p>` : ''}
            ${r.issues ? `<p class="diary-time-sub"><strong>気づき・課題：</strong>${esc(r.issues)}</p>` : ''}
          </li>`).join('')}</ul>`
        : '<p class="muted diary-empty-copy">この日の時間記録はまだありません。</p>'}
    </section>`;
  }

  function buildDayIndex() {
    const map = new Map();
    const ensure = day => {
      if (!validDate(day)) return null;
      if (!map.has(day)) map.set(day, {date: day, entry: null, summaries: [], logs: [], life: null, health: null, times: [], habits: []});
      return map.get(day);
    };
    for (const [day, entry] of Object.entries(workspace.get().diaryEntries || {})) {
      if (!entry) continue;
      const row = ensure(day);
      if (row) row.entry = entry;
    }
    for (const s of items) { const row = ensure(s.date); if (row) row.summaries.push(s); }
    for (const l of (workspace.get().diaryLogs || [])) { const row = ensure(l.date); if (row) row.logs.push(l); }
    for (const r of (lifeLog?.getRecords?.() || [])) { const row = ensure(r.date); if (row) row.life = r; }
    for (const h of (lifeLog?.getHealth?.() || [])) { const row = ensure(h.date); if (row) row.health = h; }
    for (const t of getTimeRecords().filter(r => !r.deleted)) { const row = ensure(t.date); if (row) row.times.push(t); }
    for (const [day, ids] of Object.entries(workspace.get().habits || {})) {
      if (ids?.length) { const row = ensure(day); if (row) row.habits = ids; }
    }
    return [...map.values()].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }

  function matchesSearch(dayRow, q) {
    if (!q) return true;
    const needle = q.toLocaleLowerCase();
    const parts = [dayRow.date, dayRow.date.replaceAll('-', '/')];
    if (dayRow.entry) parts.push(dayRow.entry.title || '', dayRow.entry.body || '');
    for (const s of dayRow.summaries) parts.push(s.title, s.summary, ...(s.fields || []));
    for (const l of dayRow.logs) parts.push(l.body);
    if (dayRow.life) {
      for (const f of LIFE_FIELDS.filter(x => x.type === 'text')) parts.push(dayRow.life[f.key] || '');
    }
    for (const t of dayRow.times) parts.push(t.project, t.activity, t.note, t.issues || '', t.nextAction || '');
    return parts.join(' ').toLocaleLowerCase().includes(needle);
  }

  function listHTML() {
    const q = search.trim();
    const rows = buildDayIndex().filter(row => matchesSearch(row, q));
    const perPage = 15;
    const pages = Math.max(1, Math.ceil(rows.length / perPage));
    listPage = Math.min(Math.max(listPage, 1), pages);
    const slice = rows.slice((listPage - 1) * perPage, listPage * perPage);

    return `<section class="panel diary-list-panel" aria-label="日記の振り返り一覧">
      <div class="panel-heading">
        <div>
          <h2>${q ? `「${esc(q)}」の検索結果` : '記録のある日一覧'}</h2>
          <small>${rows.length}日分${!loaded && !isOffline() ? '（過去の運営まとめを検索に含めるには上部から取得してください）' : ''}</small>
        </div>
      </div>
      ${slice.length
        ? `<div class="diary-index-list">${slice.map(row => {
            const totalMin = row.times.reduce((s, r) => s + (Number(r.minutes) || 0), 0);
            const firstSummary = row.summaries[0];
            const titleText = row.entry?.title || firstSummary?.title || '';
            const rawSnippet = row.entry?.body
              || firstSummary?.summary
              || row.logs[0]?.body
              || row.life?.oneLine
              || row.life?.reflection
              || row.times.map(t => t.activity).slice(0, 3).join(' / ')
              || '';
            const snippet = rawSnippet.replace(/\s+/g, ' ').trim();
            return `<button type="button" class="diary-index-row ${row.date === anchor ? 'is-current' : ''}" data-diary-jump="${esc(row.date)}">
              <div class="diary-index-top">
                <strong>${displayDate(row.date)}</strong>
                <div class="diary-index-badges">
                  ${row.entry ? '<span class="diary-badge is-diary">日記</span>' : ''}
                  ${row.summaries.length ? '<span class="diary-badge is-summary">運営まとめ</span>' : ''}
                  ${row.logs.length ? `<span class="diary-badge is-log">ログ ${row.logs.length}</span>` : ''}
                  ${row.life ? '<span class="diary-badge">生活ログ</span>' : ''}
                  ${totalMin ? `<span class="diary-badge">${fmtMinutes(totalMin)}</span>` : ''}
                  ${row.habits.length ? `<span class="diary-badge">習慣 ${row.habits.length}/${HABITS.length}</span>` : ''}
                </div>
              </div>
              ${titleText ? `<div class="diary-index-title">${esc(titleText)}</div>` : ''}
              ${snippet ? `<p class="diary-index-snippet">${esc(snippet)}</p>` : ''}
            </button>`;
          }).join('')}</div>`
        : `<p class="empty-state">${q ? '条件に合う日の記録が見つかりませんでした。' : 'まだ記録がありません。'}</p>`}
      ${pages > 1 ? `<div class="pagination">
        <button type="button" class="button secondary" data-diary-list-page="-1" ${listPage <= 1 ? 'disabled' : ''}>前へ</button>
        <span>${listPage} / ${pages}</span>
        <button type="button" class="button secondary" data-diary-list-page="1" ${listPage >= pages ? 'disabled' : ''}>次へ</button>
      </div>` : ''}
    </section>`;
  }

  function page() {
    const primaryPanel = isDiaryDate(anchor) ? diaryEntryPanel() : summaryPanel();
    return `<div class="diary-page">
      <header class="page-heading">
        <div>
          <h1>日記</h1>
          <p>日々の日記と、生活ログ・時間・習慣・気づきを1日ごとに記録・確認できます（2026/12/13以前は過去の運営まとめを閲覧）。</p>
        </div>
        <div class="diary-head-actions">
          ${!isOffline() ? `<button type="button" class="button secondary" data-diary-action="load" ${busy ? 'disabled' : ''}>${busy ? '取得中…' : loaded ? '過去の運営まとめを更新' : '過去の運営まとめを取得'}</button>` : ''}
        </div>
      </header>
      <div class="diary-toolbar">
        <div class="search diary-search">
          ${icon('search')}
          <input id="diary-search" type="search" value="${esc(search)}" aria-label="日記を検索" placeholder="日記・過去の運営まとめ・生活ログ・活動・メモを検索">
        </div>
        <div class="diary-controls">
          <div class="segmented diary-mode-tabs" role="group" aria-label="日記の表示切替">
            <button type="button" data-diary-mode="day" class="${mode === 'day' ? 'active' : ''}" aria-pressed="${mode === 'day'}">日別</button>
            <button type="button" data-diary-mode="list" class="${mode === 'list' ? 'active' : ''}" aria-pressed="${mode === 'list'}">一覧</button>
          </div>
          ${mode === 'day' ? `<div class="date-control">
            <button type="button" class="icon-button" data-diary-shift="-1" aria-label="前の日">${icon('left')}</button>
            <div class="date-input-wrap">${icon('calendar')}<span>${displayDate(anchor)}</span><input id="diary-anchor" type="date" value="${anchor}" min="1900-01-01" max="2200-12-31" aria-label="日記の日付を選択"></div>
            <button type="button" class="icon-button" data-diary-shift="1" aria-label="次の日">${icon('right')}</button>
          </div>
          <button type="button" class="text-button" data-diary-action="today">今日</button>` : ''}
        </div>
      </div>
      ${mode === 'list'
        ? listHTML()
        : `<div class="diary-layout">
            <div class="diary-main-col">${primaryPanel}${logsPanel()}</div>
            <div class="diary-side-col">${lifePanel()}${habitsPanel()}${timePanel()}</div>
          </div>`}
    </div>`;
  }

  function jumpToDate(day) {
    if (!validDate(day)) return;
    anchor = day;
    mode = 'day';
    editingId = '';
    editDraft = '';
    render();
    ensureBodiesForDate(anchor);
  }

  function click(button) {
    const b = button.dataset;
    if (b.diaryMode) {
      mode = b.diaryMode;
      listPage = 1;
      render();
      if (mode === 'day') ensureBodiesForDate(anchor);
      return true;
    }
    if (b.diaryShift) {
      const next = shiftDate('day', anchor, Number(b.diaryShift));
      if (validDate(next)) jumpToDate(next);
      return true;
    }
    if (b.diaryJump) {
      jumpToDate(b.diaryJump);
      return true;
    }
    if (b.diaryListPage) {
      listPage += Number(b.diaryListPage);
      render();
      return true;
    }
    if (b.diaryBodyRetry) {
      loadBody(b.diaryBodyRetry, true);
      return true;
    }
    if (b.diaryLifeEdit) {
      lifeLog?.openRecord?.(b.diaryLifeEdit);
      return true;
    }
    if (b.diaryAddTime) {
      startRecord?.({date: b.diaryAddTime});
      return true;
    }
    if (b.diaryEntryEdit) {
      const day = b.diaryEntryEdit;
      const target = workspace.get().diaryEntries?.[day];
      if (!target) { toast('編集対象の日記が見つかりません。'); return true; }
      editingEntryDate = day;
      if (!entryDrafts.has(day)) entryDrafts.set(day, {title: target.title || '', body: target.body || ''});
      render();
      return true;
    }
    if (b.diaryEntryDelete) {
      const day = b.diaryEntryDelete;
      if (typeof confirm === 'function' && !confirm('この日の日記を削除しますか？')) return true;
      const prevEditing = editingEntryDate;
      const prevDraft = entryDrafts.get(day);
      try {
        if (editingEntryDate === day) editingEntryDate = '';
        entryDrafts.delete(day);
        workspace.deleteDiaryEntry(day);
        toast('日記を削除しました。');
      } catch (e) {
        editingEntryDate = prevEditing;
        if (prevDraft) entryDrafts.set(day, prevDraft);
        render();
        toast(e.message);
      }
      return true;
    }
    if (b.diaryEdit) {
      const target = (workspace.get().diaryLogs || []).find(x => x.id === b.diaryEdit);
      if (!target) { toast('編集対象のログが見つかりません。'); return true; }
      editingId = target.id;
      editDraft = target.body;
      render();
      return true;
    }
    if (b.diaryDelete) {
      if (typeof confirm === 'function' && !confirm('このログを削除しますか？')) return true;
      workspace.deleteDiaryLog(b.diaryDelete);
      if (editingId === b.diaryDelete) { editingId = ''; editDraft = ''; }
      toast('ログを削除しました。');
      return true;
    }
    if (!b.diaryAction) return false;
    if (b.diaryAction === 'load') loadSummaries();
    else if (b.diaryAction === 'today') jumpToDate(localDate());
    else if (b.diaryAction === 'cancel-edit') { editingId = ''; editDraft = ''; render(); }
    else if (b.diaryAction === 'cancel-entry-edit') {
      if (editingEntryDate) entryDrafts.delete(editingEntryDate);
      editingEntryDate = '';
      render();
    }
    return true;
  }

  function change(node) {
    if (node.id === 'diary-anchor' && validDate(node.value)) {
      jumpToDate(node.value);
      return true;
    }
    if (node.dataset?.diaryHabit) {
      try {
        workspace.toggleHabit(anchor, node.dataset.diaryHabit);
      } catch (e) {
        toast(e.message);
      }
      return true;
    }
    return false;
  }

  function input(node) {
    if (node.id === 'diary-search') {
      search = node.value;
      listPage = 1;
      if (search.trim()) mode = 'list';
      const pos = node.selectionStart;
      render();
      const field = typeof document !== 'undefined' ? document.querySelector('#diary-search') : null;
      field?.focus();
      if (typeof pos === 'number') field?.setSelectionRange(pos, pos);
      return true;
    }
    if (node.id === 'diary-entry-title' || node.id === 'diary-entry-body') {
      const form = node.closest?.('#diary-entry-form');
      const day = validDate(form?.dataset?.diaryEntryDate) ? form.dataset.diaryEntryDate : anchor;
      const saved = workspace.get().diaryEntries?.[day];
      const current = entryDrafts.get(day) || {title: saved?.title || '', body: saved?.body || ''};
      if (node.id === 'diary-entry-title') current.title = node.value;
      if (node.id === 'diary-entry-body') current.body = node.value;
      entryDrafts.set(day, current);
      return true;
    }
    if (node.id === 'diary-log-input') {
      draftBody = node.value;
      return true;
    }
    if (node.closest?.('[data-diary-edit-form]') && node.name === 'body') {
      editDraft = node.value;
      return true;
    }
    return false;
  }

  function submit(event) {
    const form = event.target;
    if (form.id === 'diary-entry-form') {
      event.preventDefault();
      const day = validDate(form.dataset?.diaryEntryDate) ? form.dataset.diaryEntryDate : anchor;
      const prevEditing = editingEntryDate;
      const prevDraft = entryDrafts.get(day);
      try {
        const title = String(form.elements.title?.value || '');
        const body = String(form.elements.body?.value || '');
        if (!body.trim()) { toast('日記の本文を入力してください。'); return true; }
        const existed = Boolean(workspace.get().diaryEntries?.[day]);
        editingEntryDate = '';
        entryDrafts.delete(day);
        workspace.saveDiaryEntry(day, {title, body});
        toast(existed ? '日記を更新しました。' : '日記を保存しました。');
      } catch (e) {
        editingEntryDate = prevEditing;
        if (prevDraft) entryDrafts.set(day, prevDraft);
        render();
        toast(e.message);
      }
      return true;
    }
    if (form.id === 'diary-log-form') {
      event.preventDefault();
      try {
        const body = String(form.elements.body?.value || '').trim();
        if (!body) { toast('気になったことを入力してください。'); return true; }
        workspace.addDiaryLog(anchor, body);
        draftBody = '';
        toast('日記ログを保存しました。');
      } catch (e) {
        toast(e.message);
      }
      return true;
    }
    if (form.dataset?.diaryEditForm) {
      event.preventDefault();
      try {
        const id = form.dataset.diaryEditForm;
        const body = String(form.elements.body?.value || '').trim();
        if (!body) { toast('内容を入力してください。'); return true; }
        workspace.updateDiaryLog(id, body);
        editingId = '';
        editDraft = '';
        toast('日記ログを更新しました。');
      } catch (e) {
        toast(e.message);
      }
      return true;
    }
    return false;
  }

  return {
    page,
    click,
    change,
    input,
    submit,
    loadSummaries,
    getAnchor: () => anchor
  };
}
