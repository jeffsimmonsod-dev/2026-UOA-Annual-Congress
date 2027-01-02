/*
 * The presenter's live question page: one self-contained HTML page (no login, no
 * app, no outside files), large enough for a projector. All question text is
 * written with textContent, never as HTML.
 */
const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const STYLE = `
*{box-sizing:border-box}
:root{--blue:#0e6a92;--ink:#13202b;--soft:#566573;--line:#d6dee5;--bg:#f4f7f9}
body{margin:0;background:var(--bg);color:var(--ink);font:400 18px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header{background:var(--blue);color:#fff;padding:20px clamp(16px,4vw,56px);display:flex;gap:16px 32px;align-items:center;flex-wrap:wrap}
header div{flex:1 1 320px;min-width:0}
h1{margin:0;font-size:clamp(22px,2.6vw,38px);line-height:1.2;text-wrap:balance}
header p{margin:6px 0 0;font-size:clamp(15px,1.3vw,20px);opacity:.92}
button{font-family:inherit;font-size:16px;font-weight:600;min-height:44px;padding:0 18px;border-radius:10px;border:1.5px solid var(--line);background:#fff;color:var(--ink);cursor:pointer}
button:hover{border-color:var(--blue)}button:focus-visible{outline:3px solid #f2b134;outline-offset:2px}button:disabled{opacity:.5;cursor:default}
header button{background:transparent;color:#fff;border-color:rgba(255,255,255,.6)}header button:hover{border-color:#fff}
main{padding:24px clamp(16px,4vw,56px) 96px}
#status{min-height:26px;margin:0 0 12px;color:var(--soft);font-size:16px}
#status.bad{color:#a32020;font-weight:600}
ol{list-style:none;margin:0;padding:0;display:grid;gap:14px}
li{background:#fff;border:1px solid var(--line);border-radius:14px;padding:clamp(16px,1.8vw,28px);display:grid;grid-template-columns:auto 1fr auto;gap:12px clamp(16px,2.4vw,36px);align-items:center}
.votes{min-width:64px;text-align:center;color:var(--blue);font-weight:700;font-size:clamp(28px,3vw,46px);line-height:1;font-variant-numeric:tabular-nums}
.votes small{display:block;margin-top:6px;font-size:14px;font-weight:500;color:var(--soft)}
.text{margin:0;font-size:clamp(22px,2.5vw,38px);line-height:1.3;overflow-wrap:anywhere}
.actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}
.actions .main{background:var(--blue);border-color:var(--blue);color:#fff}
li.done{background:#e9eef1}li.done .text,li.done .votes{color:#66737e;font-size:clamp(18px,1.7vw,26px)}
body.clean .actions{display:none}
#empty{text-align:center;padding:12vh 16px;color:var(--soft);font-size:clamp(20px,2vw,30px)}
#undo{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:var(--ink);color:#fff;border-radius:12px;padding:10px 12px 10px 20px;display:flex;gap:16px;align-items:center}
[hidden]{display:none!important}
@media(max-width:760px){li{grid-template-columns:auto 1fr}.actions{grid-column:1/-1;justify-content:stretch}.actions button{flex:1}}
`;

// Refreshes every 5 s while the page is visible. After 4 hours without a click it
// stops and asks, so a forgotten browser tab doesn't keep the database awake.
const SCRIPT = `
(function(){
var base=location.pathname.replace(/\\/$/,'')+'/questions',list=document.getElementById('list'),empty=document.getElementById('empty'),
status=document.getElementById('status'),undo=document.getElementById('undo'),undoButton=undo.querySelector('button'),clean=document.getElementById('clean');
var last='',touched=Date.now(),version=0,undoTimer,gone=false,IDLE=4*60*60*1000;
function say(text,bad){status.textContent=text;status.className=bad?'bad':''}
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e}
function button(label,cls,run){var b=el('button',cls,label);b.type='button';b.addEventListener('click',run);return b}
function draw(questions){
  var key=JSON.stringify(questions);if(key===last)return;last=key;
  list.replaceChildren.apply(list,questions.map(function(q){
    var li=el('li',q.answered?'done':''),votes=el('div','votes',q.upvotes);votes.appendChild(el('small','',q.upvotes===1?'upvote':'upvotes'));
    var actions=el('div','actions');
    actions.appendChild(button(q.answered?'Not answered':'Mark answered',q.answered?'':'main',function(){change(q.id,{answered:!q.answered})}));
    actions.appendChild(button('Hide','',function(){change(q.id,{hidden:true},function(){offerUndo(q.id)})}));
    li.append(votes,el('p','text',q.body),actions);return li;
  }));
  empty.hidden=questions.length>0;
  var open=questions.filter(function(q){return !q.answered}).length;
  document.title=(open?'('+open+') ':'')+document.title.replace(/^\\(\\d+\\) /,'');
}
function offerUndo(id){undo.hidden=false;clearTimeout(undoTimer);undoTimer=setTimeout(function(){undo.hidden=true},12000);
  undoButton.onclick=function(){undo.hidden=true;change(id,{hidden:false})}}
function ended(){gone=true;last='';list.replaceChildren();empty.hidden=true;undo.hidden=true;say('This link no longer works. Please ask UOA staff for a new one.',true)}
function read(response){if(response.status===404&&!response.url.match(/questions\\/\\d+$/)){ended();return null}
  return response.json().catch(function(){return{}}).then(function(data){if(!response.ok)throw new Error(data.error||'');return data})}
function load(){
  if(gone||document.hidden)return;
  if(Date.now()-touched>IDLE){say('Paused. Click anywhere to keep showing new questions.',true);return}
  var mine=++version;
  fetch(base,{cache:'no-store'}).then(read).then(function(data){if(data&&mine===version){draw(data.questions);say('Live. New questions appear on their own.')}})
  .catch(function(){if(mine===version)say('No connection. Trying again…',true)});
}
function change(id,body,after){
  var mine=++version;
  fetch(base+'/'+id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(read)
  .then(function(data){if(!data)return;if(mine===version)draw(data.questions);if(after)after()})
  .catch(function(error){say(error.message||'That did not save. Please try again.',true);setTimeout(load,1500)});
}
clean.addEventListener('click',function(){var on=document.body.classList.toggle('clean');clean.textContent=on?'Show buttons':'Hide buttons for projector'});
document.addEventListener('click',function(){var was=Date.now()-touched>IDLE;touched=Date.now();if(was)load()});
document.addEventListener('visibilitychange',load);
load();setInterval(load,5000);
})();
`;

function shell(title: string, nonce: string, body: string, script = ""): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)}</title><style nonce="${nonce}">${STYLE}</style></head>
<body>${body}${script ? `<script nonce="${nonce}">${script}</script>` : ""}</body></html>`;
}

/** "13:30" or "1:30 PM" -> "1:30 PM". */
function clock(value: string | null): string {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value ?? "");
  if (!match) return value ?? "";
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? "AM" : "PM"}`;
}

export function presenterPage(
  course: { title: string; speakers: string[]; day: string | null; startTime: string | null; room: string | null; conferenceName: string },
  nonce: string,
): string {
  const details = [course.speakers.join(", "), [course.day, clock(course.startTime)].filter(Boolean).join(" "), course.room].filter(Boolean).join(" · ");
  return shell(`Questions: ${course.title}`, nonce, `
<header><div><h1>${escapeHtml(course.title)}</h1><p>${escapeHtml(details)}</p></div><button type="button" id="clean">Hide buttons for projector</button></header>
<main><p id="status" role="status">Loading questions…</p><ol id="list"></ol>
<p id="empty" hidden>No questions yet.<br>Attendees can ask from this course's page in the ${escapeHtml(course.conferenceName)} app.</p></main>
<div id="undo" role="status" hidden>Question hidden <button type="button">Undo</button></div>`, SCRIPT);
}

export function presenterGonePage(nonce: string): string {
  return shell("Link no longer works", nonce,
    `<main><p id="empty">This link no longer works.<br>Please ask UOA staff for a new one.</p></main>`);
}
