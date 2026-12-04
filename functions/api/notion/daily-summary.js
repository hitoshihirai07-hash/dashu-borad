import {verifySession} from '../../../src/server-auth.js';

const DS = '68bf4bd7-08e8-40ad-8d68-4e4769386b7e';
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  }
});
const plain = a => (a || []).map(x => x.plain_text ?? x.text?.content ?? '').join('');
const safeUrl = value => typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null;

// 日付プロパティを優先し、未設定時のみタイトル先頭の YYYY/MM/DD から補完する
function extractDate(page, title) {
  const raw = page.properties?.['日付']?.date?.start;
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const match = String(title || '').match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (!match) return '';
  return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
}

function decode(page) {
  const title = plain(page.properties?.['日報']?.title);
  return {
    id: page.id,
    title: title || '無題の日報',
    date: extractDate(page, title),
    summary: plain(page.properties?.['概要']?.rich_text),
    fields: (page.properties?.['分野']?.multi_select || []).map(x => x.name).filter(Boolean),
    category: page.properties?.['記録区分']?.select?.name || '',
    createdAt: page.created_time || '',
    editedAt: page.last_edited_time || '',
    url: safeUrl(page.url) || ''
  };
}

async function notion(env, path, method = 'GET', data) {
  let r;
  for (let attempt = 0; attempt < 3; attempt++) {
    r = await fetch('https://api.notion.com/v1/' + path, {
      method,
      headers: {
        Authorization: 'Bearer ' + env.NOTION_TOKEN,
        'Notion-Version': '2026-03-11',
        'Content-Type': 'application/json'
      },
      ...(data ? {body: JSON.stringify(data)} : {})
    });
    if (r.status !== 429 || attempt === 2) break;
    await new Promise(resolve => setTimeout(resolve, Math.min(5, Math.max(1, Number(r.headers.get('Retry-After')) || 1)) * 1000));
  }
  const result = await r.json().catch(() => ({}));
  if (!r.ok) {
    const hint = (r.status === 403 || r.status === 404)
      ? '（Notionの「今日の運営まとめ」DBにインテグレーションが接続されているか確認してください）'
      : '';
    throw Error('Notion API ' + r.status + ': ' + (result.message || '接続に失敗しました') + hint);
  }
  return result;
}

const textRuns = value => (Array.isArray(value) ? value : []).map(part => ({
  text: String(part.plain_text ?? part.text?.content ?? part.equation?.expression ?? ''),
  href: safeUrl(part.href ?? part.text?.link?.url),
  bold: !!part.annotations?.bold,
  italic: !!part.annotations?.italic,
  underline: !!part.annotations?.underline,
  strikethrough: !!part.annotations?.strikethrough,
  code: !!part.annotations?.code
}));

function displayBlock(block) {
  const type = block.type;
  const data = block[type] || {};
  return {
    id: block.id,
    type,
    runs: textRuns(data.rich_text || data.title || data.caption),
    checked: !!data.checked,
    language: typeof data.language === 'string' ? data.language : '',
    icon: data.icon?.type === 'emoji' ? data.icon.emoji : null,
    url: safeUrl(data.external?.url || data.file?.url || data.url),
    caption: textRuns(data.caption),
    cells: type === 'table_row' ? (data.cells || []).map(textRuns) : undefined,
    hasColumnHeader: !!data.has_column_header,
    children: []
  };
}

async function pageBlocks(env, blockId, depth, budget) {
  if (depth > 5) {
    budget.truncated = true;
    return [];
  }
  const blocks = [];
  let cursor = null;
  do {
    if (budget.remaining <= 0) {
      budget.truncated = true;
      break;
    }
    const params = new URLSearchParams({page_size: String(Math.min(100, budget.remaining))});
    if (cursor) params.set('start_cursor', cursor);
    const data = await notion(env, 'blocks/' + blockId + '/children?' + params);
    for (const raw of data.results || []) {
      if (budget.remaining <= 0) {
        budget.truncated = true;
        break;
      }
      budget.remaining--;
      const block = displayBlock(raw);
      if (raw.has_children) {
        if (depth === 5) budget.truncated = true;
        else block.children = await pageBlocks(env, raw.id, depth + 1, budget);
      }
      blocks.push(block);
    }
    cursor = data.has_more ? data.next_cursor : null;
    if (cursor && budget.remaining <= 0) budget.truncated = true;
  } while (cursor && budget.remaining > 0);
  return blocks;
}

export async function onRequest({request, env}) {
  if (request.method !== 'GET') return json({error: 'この操作は許可されていません。'}, 405);
  if (!env.NOTION_TOKEN || !env.DB) return json({error: 'CloudflareのNOTION_TOKENまたはD1設定がありません。'}, 503);
  let user;
  try {
    user = await verifySession(request, env);
  } catch {
    return json({error: 'ログイン設定を確認してください。'}, 503);
  }
  if (!user) return json({error: 'ログインが必要です。'}, 401);

  try {
    const id = env.NOTION_DAILY_SUMMARY_DATA_SOURCE_ID || DS;
    const pageId = new URL(request.url).searchParams.get('page_id');
    if (pageId !== null) {
      if (!/^[a-f0-9-]{36}$/i.test(pageId)) return json({error: '日報IDが不正です。'}, 400);
      const page = await notion(env, 'pages/' + pageId);
      if (page.parent?.data_source_id !== id) return json({error: '別のデータベースのページは表示できません。'}, 403);
      const budget = {remaining: 300, truncated: false};
      const blocks = await pageBlocks(env, pageId, 0, budget);
      return json({
        id: pageId,
        url: safeUrl(page.url) || '',
        blocks,
        truncated: budget.truncated,
        editedAt: page.last_edited_time || ''
      });
    }

    let cursor;
    const rows = [];
    do {
      const r = await notion(env, 'data_sources/' + id + '/query', 'POST', {
        page_size: 100,
        sorts: [{property: '日付', direction: 'descending'}],
        ...(cursor ? {start_cursor: cursor} : {})
      });
      rows.push(...(r.results || []));
      cursor = r.has_more ? r.next_cursor : null;
      if (rows.length > 5000) throw Error('運営まとめが多すぎるため取得を停止しました。');
    } while (cursor);

    const items = rows
      .filter(p => !p.archived && !p.in_trash)
      .map(decode)
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.editedAt || '').localeCompare(a.editedAt || ''));

    return json({items});
  } catch (e) {
    return json({error: e.message || 'Notionの運営まとめを取得できませんでした。'}, 502);
  }
}
