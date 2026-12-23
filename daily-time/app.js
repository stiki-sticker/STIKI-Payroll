const API_URL = "https://stiki-payroll-random.stiki-admin.workers.dev/";
const $ = id => document.getElementById(id);
const loginView = $("login-view");
const attendanceView = $("attendance-view");
const loginForm = $("login-form");
const loginMessage = $("login-message");
const actionMessage = $("action-message");
const EVENT_LABELS = {TIME_IN:"Time In",BREAK_START:"Break Started",BREAK_END:"Break Ended",TIME_OUT:"Time Out"};
let session = null;
let currentStatus = "NOT_STARTED";
let busy = false;

async function callApi(payload) {
  const response = await fetch(API_URL,{
    method:"POST",
    redirect:"follow",
    headers:{"Content-Type":"text/plain;charset=utf-8"},
    body:JSON.stringify(payload),
    cache:"no-store"
  });
  if(!response.ok) throw new Error("STIKI service returned HTTP "+response.status+".");
  const result = await response.json();
  if(!result || result.ok !== true) throw new Error(result?.error || "The request could not be completed.");
  return result;
}
function showMessage(target,message,isError=false){
  target.textContent=message;
  target.className="message"+(isError?" error":"");
  target.hidden=false;
}
function displayLogin(){
  session=null;
  sessionStorage.removeItem("stiki.daily.session");
  loginView.hidden=false;
  attendanceView.hidden=true;
  $("password").value="";
}
function showAttendance(user){
  loginView.hidden=true;
  attendanceView.hidden=false;
  $("employee-name").textContent="Hello, "+(user.name||user.fullName||user.userId||"there");
  $("employee-meta").textContent=[user.employeeId,user.positionTitle].filter(Boolean).join(" · ");
  $("today-date").textContent=new Intl.DateTimeFormat("en-PH",{weekday:"long",year:"numeric",month:"long",day:"numeric",timeZone:"Asia/Manila"}).format(new Date());
}
function formatTime(value){
  const date=new Date(value);
  if(Number.isNaN(date.getTime())) return String(value||"—");
  return new Intl.DateTimeFormat("en-PH",{hour:"numeric",minute:"2-digit",timeZone:"Asia/Manila"}).format(date);
}
function updateButtons(status){
  currentStatus=status;
  const allowed={
    NOT_STARTED:["time-in"],
    TIME_IN:["break-start","time-out"],
    BREAK_START:["break-end"],
    BREAK_END:["break-start","time-out"],
    TIME_OUT:[]
  };
  ["time-in","break-start","break-end","time-out"].forEach(id=>{
    $(id).disabled=busy || !allowed[status]?.includes(id);
  });
  const labels={NOT_STARTED:"Not started",TIME_IN:"Working",BREAK_START:"On break",BREAK_END:"Working",TIME_OUT:"Workday completed"};
  $("status-label").textContent=labels[status]||"Attendance status";
}
async function loadToday(){
  const result=await callApi({action:"getAttendanceStatus",sessionToken:session.token});
  updateButtons(result.status||"NOT_STARTED");
  const events=Array.isArray(result.events)?result.events:[];
  $("last-event").textContent=events.length
    ? "Last recorded: "+(EVENT_LABELS[events[events.length-1].eventType]||events[events.length-1].eventType)+" at "+formatTime(events[events.length-1].eventAt)
    : "You have not recorded an attendance event today.";
  $("events-list").innerHTML=events.length?events.map(event=>
    '<div class="event-row"><span class="event-name">'+escapeHtml(EVENT_LABELS[event.eventType]||event.eventType)+'</span><time class="event-time">'+escapeHtml(formatTime(event.eventAt))+'</time></div>'
  ).join(""):'<p class="muted">No attendance events recorded today.</p>';
}
function escapeHtml(value){
  return String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
}
async function restoreSession(){
  const raw=sessionStorage.getItem("stiki.daily.session");
  if(!raw) return;
  try{
    const saved=JSON.parse(raw);
    const result=await callApi({action:"validateSession",sessionToken:saved.token});
    session={token:saved.token,user:result.user};
    showAttendance(result.user);
    await loadToday();
  }catch(error){
    displayLogin();
  }
}
loginForm.addEventListener("submit",async event=>{
  event.preventDefault();
  const userId=$("user-id").value.trim();
  const password=$("password").value;
  if(!/^\d{1,12}$/.test(userId)) return showMessage(loginMessage,"Enter the numbers after STIKI-. Example: 0001.",true);
  if(password.length<1||password.length>128) return showMessage(loginMessage,"Enter a password of up to 128 characters.",true);
  const button=$("sign-in-button");
  button.disabled=true;button.textContent="Signing in…";loginMessage.hidden=true;
  try{
    const result=await callApi({action:"userIdLogin",userId,password});
    if(!result.token||!result.user) throw new Error("The STIKI service returned an incomplete session.");
    session={token:result.token,user:result.user};
    sessionStorage.setItem("stiki.daily.session",JSON.stringify({token:result.token}));
    $("password").value="";
    showAttendance(result.user);
    await loadToday();
  }catch(error){showMessage(loginMessage,error.message||"Sign-in failed.",true);}
  finally{button.disabled=false;button.textContent="Sign in";}
});
async function recordEvent(eventType){
  if(busy||!session) return;
  const prompts={
    TIME_IN:"Confirm that you are starting your workday now.",
    BREAK_START:"Confirm that you are starting your break now.",
    BREAK_END:"Confirm that you are ending your break and resuming work.",
    TIME_OUT:"Confirm that you are ending your workday now."
  };
  if(!window.confirm(prompts[eventType])) return;
  busy=true;updateButtons(currentStatus);actionMessage.hidden=true;
  try{
    const requestId=(crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+"-"+Math.random().toString(36).slice(2)+Math.random().toString(36).slice(2));
    await callApi({action:"recordAttendanceEvent",sessionToken:session.token,requestId,eventType});
    showMessage(actionMessage,EVENT_LABELS[eventType]+" recorded successfully.");
    await loadToday();
  }catch(error){
    showMessage(actionMessage,error.message||"Attendance event could not be recorded.",true);
    try{await loadToday();}catch(refreshError){console.warn(refreshError);}
  }finally{busy=false;updateButtons(currentStatus);}
}
$("time-in").addEventListener("click",()=>recordEvent("TIME_IN"));
$("break-start").addEventListener("click",()=>recordEvent("BREAK_START"));
$("break-end").addEventListener("click",()=>recordEvent("BREAK_END"));
$("time-out").addEventListener("click",()=>recordEvent("TIME_OUT"));
$("refresh-button").addEventListener("click",async()=>{
  try{await loadToday();showMessage(actionMessage,"Attendance refreshed.");}
  catch(error){showMessage(actionMessage,error.message,true);}
});
$("sign-out-button").addEventListener("click",async()=>{
  if(!session)return;
  const token=session.token;
  try{await callApi({action:"logout",sessionToken:token});}
  catch(error){console.warn("STIKI logout:",error.message);}
  finally{displayLogin();}
});
if("serviceWorker" in navigator){
  window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(error=>console.warn("Daily Time service worker:",error)));
}
restoreSession();