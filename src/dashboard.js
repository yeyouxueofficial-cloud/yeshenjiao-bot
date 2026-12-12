export function dashboardHtml(nonce = "") {
  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>夜神｜管理中心</title>
<style nonce="${nonce}">
:root{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color-scheme:light dark;--line:color-mix(in srgb,CanvasText 18%,transparent);--panel:color-mix(in srgb,Canvas 94%,CanvasText 6%);--accent:#fff}
*{box-sizing:border-box}body{margin:0;background:Canvas;color:CanvasText}header{position:sticky;top:0;background:Canvas;border-bottom:1px solid var(--line);padding:14px max(18px,calc((100vw - 1100px)/2));display:flex;align-items:center;justify-content:space-between;z-index:2}#guildSelectWrap{display:flex;align-items:center;gap:8px;white-space:nowrap}#guildSelect{width:auto;min-width:150px;max-width:260px;margin:0}main{max-width:1100px;margin:24px auto;padding:0 18px}h1{font-size:22px;margin:0}h2{font-size:18px;margin:24px 0 12px}.muted{opacity:.7;font-size:13px}.panel{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:16px;margin:14px 0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}.stat{font-size:28px;font-weight:700}.tabs{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0}.tabs button,button{border:1px solid var(--line);border-radius:9px;padding:9px 13px;background:transparent;color:inherit;cursor:pointer}.tabs button.active,button.primary{background:var(--accent);color:white;border-color:var(--accent)}button:disabled{opacity:.5;cursor:not-allowed}input,textarea,select{width:100%;padding:9px;border:1px solid var(--line);border-radius:8px;background:Canvas;color:CanvasText;margin:4px 0 10px}textarea{min-height:90px;resize:vertical}label{font-size:13px;display:block}.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px}.item{border-top:1px solid var(--line);padding:14px 0}.item:first-child{border-top:0}.actions{display:flex;gap:8px;flex-wrap:wrap}.danger{color:#888}.hidden{display:none!important}.error{color:#888}.pill{display:inline-block;border:1px solid var(--line);border-radius:99px;padding:2px 8px;font-size:12px}.login{max-width:440px;margin:12vh auto;text-align:center}.login p{line-height:1.6}.section{display:none}.section.active{display:block}.item pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}.toolbar{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap}

.section-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.section-head h2{margin:12px 0}.section-head input{max-width:320px;margin:0}
.tabs{position:sticky;top:65px;background:Canvas;padding:10px 0;z-index:1;overflow-x:auto;flex-wrap:nowrap}.tabs button{white-space:nowrap}
.item{min-width:0}.item pre{overflow-wrap:anywhere}.panel{min-width:0}
button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:3px solid color-mix(in srgb,var(--accent) 65%,transparent);outline-offset:2px}
.filter-empty{padding:14px 0;opacity:.7}
@media(max-width:640px){header{padding:12px 14px;gap:10px}header h1{font-size:18px}main{margin:14px auto;padding:0 12px}.panel{padding:12px;border-radius:11px}.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.stat{font-size:23px}.tabs{top:58px;margin:10px 0}.tabs button{padding:8px 10px;font-size:13px}.section-head{align-items:stretch}.section-head input{max-width:none;width:100%}.item .row{grid-template-columns:1fr}.actions button{flex:1 1 auto}}
:root[data-theme="light"]{color-scheme:light}:root[data-theme="dark"]{color-scheme:dark}
 .login-link{display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--accent);border-radius:9px;padding:9px 13px;background:var(--accent);color:white;text-decoration:none;font-weight:600}.login-link:focus-visible{outline:3px solid currentColor;outline-offset:3px}.module-toggle{display:flex;align-items:center;gap:10px;padding:9px 0}.module-toggle input{width:auto;margin:0}
</style>
</head>
<body>
<header><div><h1>夜神</h1><div class="muted">多伺服器管理中心</div></div><div class="actions"><label id="guildSelectWrap" class="hidden">管理伺服器<select id="guildSelect" aria-label="切換管理伺服器"></select></label><span id="who" class="muted"></span><button id="themeToggle" type="button" aria-label="切換主題">切換主題</button><button id="logout" class="hidden">登出</button></div></header>
<main>
<section id="login" class="panel login"><h2>工作人員登入</h2><p>使用 Discord 帳戶登入。只會顯示已安裝夜神，且你擁有伺服器管理權限或已配置工作人員權限的伺服器。</p><a class="login-link primary" href="/auth/login">使用 Discord 登入</a><p id="loginError" class="error"></p></section>
<section id="app" class="hidden">
<div class="toolbar"><div><strong>管理總覽</strong><div class="muted">管理操作會記錄於稽核紀錄</div></div><button id="refresh">重新整理</button></div>
<div id="overview" class="grid"></div>
<nav class="tabs" role="tablist" aria-label="管理功能" aria-orientation="horizontal">
<button id="tab-applications" type="button" role="tab" aria-controls="applications" aria-selected="true" tabindex="0" data-tab="applications" class="active">申請審核</button><button id="tab-modules" type="button" role="tab" aria-controls="modules" aria-selected="false" tabindex="-1" data-tab="modules">功能模組</button><button id="tab-cases" type="button" role="tab" aria-controls="cases" aria-selected="false" tabindex="-1" data-tab="cases">成員服務</button><button id="tab-suggestions" type="button" role="tab" aria-controls="suggestions" aria-selected="false" tabindex="-1" data-tab="suggestions">匿名意見</button><button id="tab-knowledge" type="button" role="tab" aria-controls="knowledge" aria-selected="false" tabindex="-1" data-tab="knowledge">知識庫</button><button id="tab-audit" type="button" role="tab" aria-controls="audit" aria-selected="false" tabindex="-1" data-tab="audit">操作紀錄</button>
</nav>
<section id="applications" class="section active" role="tabpanel" aria-labelledby="tab-applications" aria-hidden="false" tabindex="0"><div class="section-head"><h2>申請紀錄</h2><input id="applicationSearch" type="search" placeholder="搜尋申請編號、申請人或內容" aria-label="搜尋申請紀錄"></div><div class="muted">顯示最近 50 筆紀錄；搜尋範圍為目前載入的資料。</div><div id="applicationList" class="panel">載入中…</div><div id="applicationPager" class="actions"></div></section>
<section id="modules" class="section" role="tabpanel" aria-labelledby="tab-modules" aria-hidden="true" tabindex="0"><div class="section-head"><h2>伺服器功能模組</h2><span id="modulePlan" class="pill"></span></div><div class="muted">啟用或停用本伺服器的功能。設定只會影響目前選取的伺服器，變更會記錄於稽核紀錄。</div><div id="moduleList" class="panel">載入中…</div><div class="actions"><button id="moduleSave" class="primary" type="button">儲存功能設定</button></div><p id="moduleMessage" class="muted"></p></section>
<section id="cases" class="section" role="tabpanel" aria-labelledby="tab-cases" aria-hidden="true" tabindex="0"><div class="section-head"><h2>服務案件</h2><input id="caseSearch" type="search" placeholder="搜尋案件編號、主旨、會員或內容" aria-label="搜尋服務案件"></div><div class="muted">顯示最近更新的 50 筆案件；搜尋範圍為目前載入的資料。</div><div id="caseList" class="panel">載入中…</div><div id="casePager" class="actions"></div></section>
<section id="suggestions" class="section" role="tabpanel" aria-labelledby="tab-suggestions" aria-hidden="true" tabindex="0"><div class="section-head"><h2>匿名意見</h2><input id="suggestionSearch" type="search" placeholder="搜尋意見編號、分類或內容" aria-label="搜尋匿名意見"></div><div class="muted">顯示最近 50 筆意見；不會顯示提交者身份。</div><div id="suggestionList" class="panel">載入中…</div><div id="suggestionPager" class="actions"></div></section>
<section id="knowledge" class="section" role="tabpanel" aria-labelledby="tab-knowledge" aria-hidden="true" tabindex="0">
<h2>建立／編輯知識庫文章</h2><form id="knowledgeForm" class="panel">
<input type="hidden" id="articleId"><div class="row"><label>分類<input id="kbCategory" maxlength="40" required></label><label>標題<input id="kbTitle" maxlength="100" required></label></div>
<label>內容<textarea id="kbBody" maxlength="5000" required></textarea></label><label>可見身分組 ID（逗號分隔；留空代表所有成員）<input id="kbRoles" placeholder="例如 12345678901234567, 22345678901234567"></label>
<div class="actions"><button class="primary" type="submit">儲存文章</button><button type="button" id="kbClear">清空</button></div><p id="kbMessage" class="muted"></p>
</form><div class="section-head"><h2>文章列表</h2><input id="knowledgeSearch" type="search" placeholder="搜尋文章標題、分類或內容" aria-label="搜尋知識庫文章"></div><div class="muted">每頁顯示 50 篇，支援分頁；搜尋範圍為目前頁面。</div><div id="knowledgeList" class="panel">載入中…</div><div id="knowledgePager" class="actions"></div></section>
<section id="audit" class="section" role="tabpanel" aria-labelledby="tab-audit" aria-hidden="true" tabindex="0"><div class="section-head"><h2>操作紀錄</h2><input id="auditSearch" type="search" placeholder="搜尋操作者、動作或紀錄編號" aria-label="搜尋操作紀錄"></div><div class="muted">按時間倒序顯示管理操作，可分頁查看；不包含匿名提交者身份資料。</div><div id="auditList" class="panel">載入中…</div><div id="auditPager" class="actions"></div></section>
<p id="globalError" class="error"></p>
</section>
</main>
<script nonce="${nonce}">
const $=id=>document.getElementById(id);
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const statusLabels={pending:"待處理",reviewing:"審核中",needs_info:"等待補件",approved:"已批准",rejected:"已拒絕",withdrawn:"已撤回",open:"待處理",in_progress:"處理中",waiting_member:"等待成員回覆",resolved:"已解決",closed:"已關閉",received:"已收到",planned:"計劃處理",declined:"不予採納",completed:"已完成",published:"已發布",draft:"草稿",archived:"已封存"};
const statusName=value=>statusLabels[value]||value;



function renderPager(id,data,loader){
  const el=$(id),page=data.page||1,size=data.pageSize||50,total=data.total||0,pages=Math.max(1,Math.ceil(total/size));
  el.innerHTML='<button type="button" data-prev>上一頁</button><span class="muted">第 '+page+' / '+pages+' 頁 · 共 '+total+' 筆</span><button type="button" data-next>下一頁</button>';
  const prev=el.querySelector("[data-prev]"),next=el.querySelector("[data-next]");
  prev.disabled=page<=1;next.disabled=page>=pages;
  prev.onclick=()=>loader(page-1).catch(e=>$("globalError").textContent=e.message);
  next.onclick=()=>loader(page+1).catch(e=>$("globalError").textContent=e.message);
  applyWriteAccess();
}
function wireDashboardFilters(){
  const pairs=[["applicationSearch","applicationList"],["caseSearch","caseList"],["suggestionSearch","suggestionList"],["knowledgeSearch","knowledgeList"],["auditSearch","auditList"]];
  for(const [inputId,listId] of pairs){
    const input=$(inputId),list=$(listId);
    input.addEventListener("input",()=>{
      const term=input.value.trim().toLocaleLowerCase();let count=0;
      list.querySelectorAll(":scope > .item").forEach(item=>{const match=!term||item.textContent.toLocaleLowerCase().includes(term);item.hidden=!match;if(match)count++;});
      let empty=list.querySelector(".filter-empty");
      if(!empty){empty=document.createElement("p");empty.className="filter-empty";empty.textContent="沒有符合搜尋條件的紀錄。";list.append(empty);}
      empty.hidden=count!==0;
    });
    const observer=new MutationObserver(()=>input.dispatchEvent(new Event("input")));
    observer.observe(list,{childList:true,subtree:true});
  }
}
function initTheme(){
  const button=$("themeToggle");
  try{const saved=localStorage.getItem("ys-admin-theme");if(saved==="light"||saved==="dark")document.documentElement.dataset.theme=saved;}catch{}
  const sync=()=>{const dark=document.documentElement.dataset.theme==="dark";button.textContent=dark?"切換淺色":"切換深色";button.setAttribute("aria-pressed",String(dark));};
  button.onclick=()=>{const next=document.documentElement.dataset.theme==="dark"?"light":"dark";document.documentElement.dataset.theme=next;try{localStorage.setItem("ys-admin-theme",next)}catch{}sync();};
  sync();
}
let currentPermissions=new Set();
const canSee=section=>currentPermissions.has("read")||currentPermissions.has(section)||(section==="modules"&&currentPermissions.has("settings"));
function applyWriteAccess(){
  const domains=[["applications","[data-review]"],["cases","[data-case]"],["suggestions","[data-suggest]"],["knowledge","[data-edit-kb], [data-archive-kb]"]];
  for(const [permission,selector] of domains){
    const allowed=currentPermissions.has(permission);
    document.querySelectorAll(selector).forEach(button=>button.hidden=!allowed);
    const section=$(permission);
    if(section)section.querySelectorAll("input:not([type=search]),textarea,select").forEach(control=>{control.disabled=!allowed;});
  }
  $("knowledgeForm").hidden=!currentPermissions.has("knowledge");
}
const API_ERRORS={not_found_or_closed:"此申請已結案或不存在，無法再執行審核。紀錄已重新整理。",not_found:"找不到這筆紀錄。",invalid_input:"提交資料不完整或格式不正確。",origin_not_allowed:"安全檢查未通過，請重新載入頁面。",unauthorized:"登入已失效，請重新登入。",forbidden:"你沒有權限執行此操作。",rate_limited:"操作太頻繁，請稍後再試。"};
async function api(path,options={}){const response=await fetch(path,{credentials:"same-origin",...options,headers:{"Content-Type":"application/json",...(options.headers||{})}});if(response.status===401){showLogin("登入已失效，請重新登入。");throw new Error("登入已失效");}const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(API_ERRORS[data.error]||"操作未能完成，請稍後重試。");return data;}
function showLogin(error=""){ $("login").classList.remove("hidden");$("app").classList.add("hidden");$("logout").classList.add("hidden");$("loginError").textContent=error;}
async function loadGuilds(currentGuildId){
  const data=await api("/api/admin/guilds");
  const select=$("guildSelect");
  const items=Array.isArray(data.items)?data.items:[];
  select.innerHTML=items.map(item=>'<option value="'+esc(item.id)+'">'+esc(item.name||item.id)+'</option>').join("");
  select.value=currentGuildId||data.current_guild_id||"";
  $("guildSelectWrap").classList.toggle("hidden",items.length<2);
  select.onchange=async()=>{
    select.disabled=true;
    try{
      await api("/api/admin/select-guild",{method:"POST",body:JSON.stringify({guild_id:select.value})});
      location.reload();
    }catch(error){
      $("globalError").textContent=error.message;
      select.disabled=false;
    }
  };
}
function showApp(user){
  $("login").classList.add("hidden");$("app").classList.remove("hidden");$("logout").classList.remove("hidden");$("who").textContent="Discord："+user.user_id+" · "+(user.guild_name||user.guild_id||"");
  currentPermissions=new Set(Array.isArray(user.permissions)?user.permissions:[]);
  document.querySelectorAll("[data-tab]").forEach(button=>{
    const visible=canSee(button.dataset.tab);button.hidden=!visible;
    const section=$(button.dataset.tab);if(section)section.hidden=!visible;
  });
  $("overview").hidden=!currentPermissions.has("read");
  const first=[...document.querySelectorAll("[data-tab]")].find(button=>!button.hidden);
  if(first)setTab(first.dataset.tab);
  applyWriteAccess();
}
function setTab(name,moveFocus=false){
  const tabs=[...document.querySelectorAll('[role="tab"][data-tab]')];
  const selected=tabs.find(tab=>tab.dataset.tab===name&&!tab.hidden);
  if(!selected)return;
  tabs.forEach(tab=>{
    const active=tab===selected;
    tab.classList.toggle("active",active);
    tab.setAttribute("aria-selected",String(active));
    tab.tabIndex=active?0:-1;
  });
  document.querySelectorAll('[role="tabpanel"]').forEach(panel=>{
    const active=panel.id===name;
    panel.classList.toggle("active",active);
    panel.setAttribute("aria-hidden",String(!active));
  });
  if(moveFocus)selected.focus();
}
const dashboardTabs=[...document.querySelectorAll('[role="tab"][data-tab]')];
dashboardTabs.forEach(tab=>{
  tab.addEventListener("click",()=>setTab(tab.dataset.tab));
  tab.addEventListener("keydown",event=>{
    const visibleTabs=dashboardTabs.filter(item=>!item.hidden);
    const current=visibleTabs.indexOf(tab);
    let next=current;
    if(event.key==="ArrowRight")next=(current+1)%visibleTabs.length;
    else if(event.key==="ArrowLeft")next=(current-1+visibleTabs.length)%visibleTabs.length;
    else if(event.key==="Home")next=0;
    else if(event.key==="End")next=visibleTabs.length-1;
    else return;
    event.preventDefault();
    if(visibleTabs[next])setTab(visibleTabs[next].dataset.tab,true);
  });
});
const moduleDefinitions=[
  ["moderation","伺服器管理與秩序"],
  ["applications","申請表與審核"],
  ["cases","成員服務案件"],
  ["feedback","匿名意見與回饋"],
  ["knowledge","知識庫"],
  ["support_tickets","私人支援案件"],
  ["staff_tools","工作人員工具"]
];
async function loadModules(){
  const data=await api("/api/admin/modules");
  $("modulePlan").textContent="方案："+(data.plan_key||"free")+" · "+(data.subscription_status||"unknown");
  const modules=data.modules||{};
  $("moduleList").innerHTML=moduleDefinitions.map(([key,label])=>'<label class="module-toggle"><input type="checkbox" data-module="'+key+'" '+(modules[key]===true?"checked":"")+'> <span>'+label+'</span></label>').join("");
  $("moduleMessage").textContent="目前只管理功能開關；方案額度及付費權益尚未啟用。";
}
$("moduleSave").onclick=async()=>{
  const modules=Object.fromEntries(moduleDefinitions.map(([key])=>[key,$("moduleList").querySelector('[data-module="'+key+'"]').checked]));
  $("moduleSave").disabled=true;
  try{
    const result=await api("/api/admin/modules",{method:"POST",body:JSON.stringify({modules})});
    $("moduleMessage").textContent="已儲存功能設定。";
    $("modulePlan").textContent="方案："+(result.plan_key||"free");
  }catch(error){$("moduleMessage").textContent=error.message;}
  finally{$("moduleSave").disabled=false;}
};
async function loadOverview(){const d=await api("/api/admin/overview");$("overview").innerHTML=[["待處理申請",d.applications],["未結案服務",d.cases],["待處理意見",d.suggestions],["已發布文章",d.articles]].map(([k,v])=>'<div class="panel"><div class="muted">'+k+'</div><div class="stat">'+esc(v)+'</div></div>').join("");}
async function loadApplications(page=1){const d=await api("/api/admin/applications?page="+page);$("applicationList").innerHTML=d.items.length?d.items.map(x=>{let answers={};try{answers=JSON.parse(x.answers_json||"{}")}catch{}const text=Object.values(answers).map(a=>(a.label||"欄位")+"："+(a.value||"")).join("\\n");const terminal=["approved","rejected","withdrawn"].includes(x.status);const actions=terminal?'<p class="muted">此申請已結案，不能再次審核。</p>':'<label>審核說明<input id="note-'+esc(x.id)+'" maxlength="500" value="'+esc(x.review_note||"")+'"></label><div class="actions">'+["reviewing","needs_info","approved","rejected"].map(st=>'<button data-review="'+esc(x.id)+'" data-status="'+st+'">'+({reviewing:"開始審核",needs_info:"要求補件",approved:"批准",rejected:"拒絕"}[st])+'</button>').join("")+'</div>';return '<article class="item"><div class="toolbar"><strong>'+esc(x.form_key)+' · '+esc(x.id)+'</strong><span class="pill">'+esc(statusName(x.status))+'</span></div><div class="muted">申請人 '+esc(x.applicant_id)+' · '+esc(x.created_at)+'</div><pre>'+esc(text)+'</pre>'+actions+'</article>'}).join(""):"暫無申請紀錄";renderPager("applicationPager",d,loadApplications);$("applicationList").querySelectorAll("[data-review]").forEach(b=>b.onclick=async()=>{const buttons=[...$("applicationList").querySelectorAll('[data-review="'+b.dataset.review+'"]')];buttons.forEach(x=>{x.disabled=true;x.textContent="處理中…";});$("globalError").textContent="";try{await api("/api/admin/applications/review",{method:"POST",body:JSON.stringify({application_id:b.dataset.review,status:b.dataset.status,note:$("note-"+b.dataset.review).value})});await loadApplications(page);await loadOverview();}catch(e){$("globalError").textContent=e.message;await loadApplications(page).catch(()=>{});}});}
async function loadCases(page=1){const d=await api("/api/admin/cases?page="+page);$("caseList").innerHTML=d.items.length?d.items.map(x=>'<article class="item"><strong>'+esc(x.subject)+' · '+esc(x.id)+'</strong><div class="muted">'+esc(x.category)+' · '+esc(x.member_id)+' · '+esc(statusName(x.status))+'</div><pre>'+esc(x.description)+'</pre><div class="row"><label>狀態<select id="case-status-'+esc(x.id)+'">'+["open","in_progress","waiting_member","resolved","closed"].map(st=>'<option value="'+st+'" '+(st===x.status?"selected":"")+'>'+statusName(st)+'</option>').join("")+'</select></label><label>公開回覆<input id="case-reply-'+esc(x.id)+'" maxlength="1000"></label><label>內部備註<input id="case-note-'+esc(x.id)+'" maxlength="1000"></label></div><div class="actions"><button data-case="'+esc(x.id)+'">儲存處理</button><button type="button" data-case-messages="'+esc(x.id)+'">查看完整對話／內部備註</button></div><div id="case-messages-'+esc(x.id)+'" class="muted" hidden></div></article>').join(""):"暫無服務案件";renderPager("casePager",d,loadCases);$("caseList").querySelectorAll("[data-case]").forEach(b=>b.onclick=async()=>{const id=b.dataset.case;try{await api("/api/admin/cases/update",{method:"POST",body:JSON.stringify({case_id:id,status:$("case-status-"+id).value,reply:$("case-reply-"+id).value,internal_note:$("case-note-"+id).value})});await loadCases();await loadOverview();}catch(e){$("globalError").textContent=e.message;}});$("caseList").querySelectorAll("[data-case-messages]").forEach(b=>b.onclick=async()=>{const id=b.dataset.caseMessages,panel=$("case-messages-"+id);try{if(!panel.hidden){panel.hidden=true;return;}const d=await api("/api/admin/cases/messages?case_id="+encodeURIComponent(id));panel.innerHTML=d.items.length?d.items.map(m=>'<div class="panel"><strong>'+(m.internal?"內部備註":"公開訊息")+'</strong><div class="muted">'+esc(m.author_id)+' · '+esc(m.created_at)+'</div><pre>'+esc(m.body)+'</pre></div>').join(""):"暫無對話紀錄";panel.hidden=false;}catch(e){$("globalError").textContent=e.message;}});}
async function loadSuggestions(page=1){const d=await api("/api/admin/suggestions?page="+page);$("suggestionList").innerHTML=d.items.length?d.items.map(x=>'<article class="item"><strong>'+esc(x.category)+' · '+esc(x.id)+'</strong><div class="muted">'+esc(x.created_at)+' · '+esc(statusName(x.status))+'</div><pre>'+esc(x.body)+'</pre><div class="row"><label>狀態<select id="s-status-'+esc(x.id)+'">'+["received","reviewing","planned","declined","completed"].map(st=>'<option value="'+st+'" '+(st===x.status?"selected":"")+'>'+statusName(st)+'</option>').join("")+'</select></label><label>公開回覆<input id="s-reply-'+esc(x.id)+'" maxlength="500" value="'+esc(x.public_reply||"")+'"></label></div><button data-suggest="'+esc(x.id)+'">更新意見</button></article>').join(""):"暫無匿名意見";renderPager("suggestionPager",d,loadSuggestions);$("suggestionList").querySelectorAll("[data-suggest]").forEach(b=>b.onclick=async()=>{const id=b.dataset.suggest;try{await api("/api/admin/suggestions/update",{method:"POST",body:JSON.stringify({suggestion_id:id,status:$("s-status-"+id).value,public_reply:$("s-reply-"+id).value})});await loadSuggestions();await loadOverview();}catch(e){$("globalError").textContent=e.message;}});}
async function loadKnowledge(page=1){const d=await api("/api/admin/knowledge?page="+page);$("knowledgeList").innerHTML=d.items.length?d.items.map(x=>'<article class="item"><strong>'+esc(x.title)+' · '+esc(x.id)+'</strong><div class="muted">'+esc(x.category)+' · '+esc(statusName(x.status))+'</div><pre>'+esc(x.body)+'</pre><div class="actions"><button data-edit-kb="'+esc(x.id)+'">編輯</button><button data-archive-kb="'+esc(x.id)+'">封存</button></div></article>').join(""):"暫無文章";renderPager("knowledgePager",d,loadKnowledge);$("knowledgeList").querySelectorAll("[data-edit-kb]").forEach(b=>b.onclick=()=>{const x=d.items.find(a=>a.id===b.dataset.editKb);$("articleId").value=x.id;$("kbCategory").value=x.category;$("kbTitle").value=x.title;$("kbBody").value=x.body;let roles=[];try{roles=JSON.parse(x.visibility_role_ids_json||"[]")}catch{}$("kbRoles").value=roles.join(", ");setTab("knowledge");window.scrollTo({top:0,behavior:"smooth"});});$("knowledgeList").querySelectorAll("[data-archive-kb]").forEach(b=>b.onclick=async()=>{if(!confirm("確定封存這篇文章？"))return;try{await api("/api/admin/knowledge/archive",{method:"POST",body:JSON.stringify({article_id:b.dataset.archiveKb})});await loadKnowledge();await loadOverview();}catch(e){$("globalError").textContent=e.message;}});}
async function loadAudit(page=1){const d=await api("/api/admin/audit?page="+page);$("auditList").innerHTML=d.items.length?d.items.map(x=>'<article class="item"><strong>'+esc(x.action)+' · '+esc(x.target_type||"")+'</strong><div class="muted">操作者 '+esc(x.actor_id||"系統")+' · '+esc(x.created_at)+'</div><div>目標：'+esc(x.target_id||"—")+'</div><pre>'+esc(x.details_json||"{}")+'</pre></article>').join(""):"暫無操作紀錄";renderPager("auditPager",d,loadAudit);}
async function refresh(){
  $("globalError").textContent="";
  const tasks=[];
  if(currentPermissions.has("read"))tasks.push(loadOverview());
  if(canSee("applications"))tasks.push(loadApplications());\n  if(currentPermissions.has("settings"))tasks.push(loadModules());
  if(canSee("cases"))tasks.push(loadCases());
  if(canSee("suggestions"))tasks.push(loadSuggestions());
  if(canSee("knowledge"))tasks.push(loadKnowledge());
  if(canSee("audit"))tasks.push(loadAudit());
  await Promise.all(tasks);applyWriteAccess();
}
$("refresh").onclick=()=>refresh().catch(e=>$("globalError").textContent=e.message);
$("logout").onclick=async()=>{await fetch("/auth/logout",{method:"POST",credentials:"same-origin"});location.href="/dashboard";};
$("kbClear").onclick=()=>{$("knowledgeForm").reset();$("articleId").value="";$("kbMessage").textContent="";};
$("knowledgeForm").onsubmit=async e=>{e.preventDefault();try{const roles=$("kbRoles").value.split(",").map(x=>x.trim()).filter(Boolean);await api("/api/admin/knowledge/save",{method:"POST",body:JSON.stringify({article_id:$("articleId").value,category:$("kbCategory").value,title:$("kbTitle").value,body:$("kbBody").value,role_ids:roles})});$("kbMessage").textContent="已儲存。";$("knowledgeForm").reset();$("articleId").value="";await loadKnowledge();await loadOverview();}catch(err){$("kbMessage").textContent=err.message;}};
initTheme();wireDashboardFilters();
(async()=>{try{const me=await api("/api/admin/me");showApp(me);await loadGuilds(me.guild_id);await refresh();}catch(e){showLogin(new URLSearchParams(location.search).get("error")||"");}})();
</script>
</body></html>`;
}
