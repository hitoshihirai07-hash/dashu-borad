// Only opaque fingerprints and the last successful operation are kept on this device.
const historyKey='toki-goal-sheet-v1';
async function fingerprint(project){
  const data=new TextEncoder().encode(JSON.stringify([project.goal,project.doneCriteria]));
  const bytes=await crypto.subtle.digest('SHA-256',data);
  return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
}

export async function planGoals(state,names,rows,history,exporting){
  const issues=[],changes=[],candidates=[],matched=[];
  let excluded=0,same=0;
  const projects=state.projects;
  const hidden=new Set(state.hiddenProjects);
  const unknown=names.filter(name=>!projects.some(p=>p.title===name));
  for(const name of unknown){
    if(!hidden.has(name))issues.push(name+'：名称のみ（IDなし）');
    else excluded++;
  }
  const blocked=new Set();
  for(const r of rows){
    const id=r.id.trim(),name=r.name.trim();
    const p=projects.find(p=>p.id===id);
    const collision=projects.find(x=>x.title===name&&x.id!==id);
    let reason='';
    if(!id||r.id!==id||r.invalid)reason='IDまたは名称の形式が不正';
    else if(rows.filter(x=>x.id.trim()===id).length>1)reason='ID重複';
    else if(!p||collision)reason='ID不一致・削除済みの可能性';
    else if(!name||rows.filter(x=>x.name.trim()===name).length>1)reason='名称が空欄または重複';
    else if(!exporting&&r.name!==p.title)reason='名称不一致。先に一覧を同期してください';
    if(reason){
      issues.push(r.row+'行目 '+(name||id)+'：'+reason);
      blocked.add(id);
      if(collision)blocked.add(collision.id);
    }
  }
  for(const p of projects){
    const {id,title:name,goal,doneCriteria:done}=p;
    if(blocked.has(id))continue;
    if(hidden.has(name)){excluded++;continue;}
    if(!id.trim()||id!==id.trim()||!name.trim()||name!==name.trim()||projects.filter(x=>x.title===name).length!==1){
      issues.push(name+'：ID・名称の空白または重複');continue;
    }
    const r=rows.find(x=>x.id===id);
    if(exporting){
      if(!r)changes.push({id,name,goal,done,row:0});
      else if(r.name!==name)changes.push({id,name,oldName:r.name,row:r.row});
      else same++;
      if(!r||(r.goal===goal&&r.done===done))matched.push(p);
      continue;
    }
    if(!r||r.status==='検討中'){excluded++;continue;}
    if(r.status!=='確定'||!r.goal.trim()||r.goal.length>1600||r.done.length>1600){
      issues.push(r.row+'行目 '+name+'：設定状態・目標・文字数を確認してください');continue;
    }
    const patch={goal:r.goal,doneCriteria:r.done.trim()?r.done:done};
    if(patch.goal===goal&&patch.doneCriteria===done){same++;matched.push(p);continue;}
    const base=history.get(id);
    // A different local value or an unknown baseline requires explicit resolution.
    const conflict=base?base!==await fingerprint(p):Boolean(goal||done);
    candidates.push({p,patch,conflict});
  }
  return {changes,candidates,matched,issues,excluded,same};
}

export function showGoalSheet({get,names,save,storage,key,esc,isCurrent}){
  const dialog=document.querySelector('#goal-sheet');
  const summary=dialog.querySelector('[role=status]'),body=dialog.querySelector('section');
  const buttons=dialog.querySelectorAll('[data-direction]');
  const last=dialog.querySelector('small');
  let previous;
  try{previous=JSON.parse(storage.getItem(historyKey)||'{}');}catch{previous={};}
  const history=new Map(Array.isArray(previous?.hashes)?previous.hashes.filter(Array.isArray):[]);
  last.textContent='最終同期（この端末） '+(previous?.at||'未実施');
  body.replaceChildren();summary.textContent='';
  dialog.showModal();

  async function api(action,extra={}){
    const response=await fetch('/api/notion/backlog',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action,...extra}),cache:'no-store'});
    const data=await response.json();
    if(!response.ok||!Array.isArray(data.rows)||!data.version)throw Error(data.error||'GASの設定を確認してください。');
    return data;
  }
  function busy(on){
    for(const button of dialog.querySelectorAll('button'))button.disabled=on;
    dialog.oncancel=on?e=>e.preventDefault():null;
  }
  async function run(fn){
    busy(true);summary.textContent='確認中…';
    try{await fn();}
    catch(e){body.replaceChildren();summary.textContent='要確認・エラー 1件　'+e.message;}
    finally{busy(false);}
  }
  async function start(exporting){
    body.replaceChildren();
    const state=get(),stored=storage.getItem(key),baseline=JSON.stringify(state);
    const stale=()=>{throw Error('データが変わりました。再取得してください。');};
    function check(){
      if(!dialog.open||!isCurrent()||storage.getItem(key)!==stored||JSON.stringify(get())!==baseline)stale();
    }
    if(!isCurrent())stale();
    const {rows,version}=await api('goalRead');
    const plan=await planGoals(state,names(),rows,history,exporting);
    const {changes,candidates,matched,issues,excluded,same}=plan;
    check();
    const details=issues.map(i=>'<p>'+esc(i)+'</p>').join('');
    const added=changes.filter(c=>!c.row).length;
    async function finish(updated,skipped=0){
      body.innerHTML=details;
      summary.textContent='新規追加 '+added+'件 ／ 更新 '+updated+'件 ／ 変更なし '+same+'件 ／ 対象外 '+(excluded+skipped)+'件 ／ 要確認・エラー '+issues.length+'件';
      const at=new Date().toLocaleString('ja-JP');
      last.textContent='最終同期（この端末） '+at;
      try{
        for(const p of matched)history.set(p.id,await fingerprint(p));
        storage.setItem(historyKey,JSON.stringify({at,hashes:[...history]}));
      }catch{summary.textContent+='（端末に同期履歴を保存できませんでした）';}
    }
    if(exporting){
      if(changes.length){
        const after=await api('goalSync',{changes,version});
        if(changes.some(c=>after.rows.filter(r=>r.id===c.id&&r.name===c.name).length!==1))stale();
        check();
      }
      return finish(changes.length-added);
    }
    if(!candidates.length)return finish(0);
    const conflicts=candidates.filter(c=>c.conflict).length;
    summary.textContent='反映候補 '+candidates.length+'件 ／ 競合・比較元不明 '+conflicts+'件 ／ 要確認・エラー '+issues.length+'件。選択した内容だけを反映します。';
    const diff=(label,a,b)=>'<p>'+label+'　'+esc(a||'未設定')+' → '+esc(b||'未設定')+'</p>';
    body.innerHTML=candidates.map(({p,patch,conflict},i)=>
      '<article><label><input type="checkbox" value="'+i+'"> '+esc(p.title)+
      (conflict?'（競合・比較元不明を含む。シートの内容を採用）':'')+'</label>'+
      diff('目標',p.goal,patch.goal)+diff('完了条件',p.doneCriteria,patch.doneCriteria)+'</article>'
    ).join('')+'<button class="button primary" type="button">選択した目標を反映</button>'+details;
    body.querySelector('button').onclick=()=>{
      const picked=[...body.querySelectorAll('input:checked')].map(el=>candidates[Number(el.value)]);
      if(!picked.length){summary.textContent='反映する目標を選択してください。';return;}
      if(!confirm(picked.length+'件の目標を端末に反映します。よろしいですか？'))return;
      run(async()=>{
        check();
        if((await api('goalRead')).version!==version)stale();
        check();
        const patches=new Map(picked.map(c=>[c.p.id,c.patch]));
        const updatedAt=new Date().toISOString();
        const projects=state.projects.map(p=>patches.has(p.id)?{...p,...patches.get(p.id),updatedAt}:p);
        save({...state,projects});
        matched.push(...projects.filter(p=>patches.has(p.id)));
        await finish(picked.length,candidates.length-picked.length);
      });
    };
  }
  for(const b of buttons)b.onclick=()=>run(()=>start(b.dataset.direction==='out'));
}
