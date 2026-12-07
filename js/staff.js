
const pad=n=>String(n).padStart(2,"0");
const mins=t=>{const [h,m]=t.split(":").map(Number);return h*60+m};
// 中文／越南文：t() 在 js/staff-i18n.js；餅皮推估、訂購雞肉維持中文(用 formatDateZh)
const t=(zh,v)=>(window.I18N?I18N.t(zh,v):zh);
const isVi=()=>!!(window.I18N&&I18N.lang==="vi");
const fmtHours=n=>t("{n} 小時",{n:Number.isInteger(n)?n:n.toFixed(1)});
const formatDateZh=key=>{const d=new Date(key+"T00:00:00");return `${d.getMonth()+1}/${d.getDate()}(${"日一二三四五六"[d.getDay()]})`};
const formatDate=key=>{if(!isVi())return formatDateZh(key);const d=new Date(key+"T00:00:00");return `${I18N.DOW_VI[d.getDay()]} ${d.getDate()}/${d.getMonth()+1}`};
const monthLabel=(y,m)=>isVi()?`Tháng ${m+1}/${y}`:`${y} 年 ${m+1} 月`;
const toDateKey=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const byId=id=>document.getElementById(id);
const uid=p=>p+Math.random().toString(36).slice(2,9);
let data=null, staffEmployeeId=sessionStorage.getItem("smartSchedulerStaffId");
let activeWindow=null;
let calendarDate=new Date();
let selectedAvailabilityDate=null;
let availEditable=true;
let calJumpedToTarget=false; // 首次開放時把月曆跳到可填月份一次，之後尊重使用者的月份切換
let myView="list";           // 我的班表檢視：list(預設)／calendar
let myCalendarDate=new Date(); // 我的班表月曆目前顯示的月份

// 寫入雲端(逐月比對只寫有變動的月份)。尚未同步完成時會被擋下：還原成雲端版本、提示並回傳 false
function persist(){
  const r=Cloud.save(data);
  if(r&&!r.ok){
    const snap=Cloud.snapshotData();if(snap)data=snap;
    toast(r.reason==="not-ready"?t("尚未與雲端同步完成，這次沒有儲存。請等畫面上方顯示「● 已同步」後再試一次。"):t("目前無法連線雲端，這次沒有儲存，請確認網路後再試。"),"error");
    closeDaySheet();renderStaff();
    return false;
  }
  return true;
}
function save(){if(persist())renderStaff()}
// 雲端資料依月份存放：員工端需要的月份(我的班表前後約三個月、填寫區間、正在看的月份)自動載入並即時同步
function ymKey(d){return toDateKey(d).slice(0,7)}
function staffEnsureMonths(){
  if(!window.Cloud||!Cloud.ensureMonths)return;
  const lo=new Date();lo.setMonth(lo.getMonth()-3);const hi=new Date();hi.setMonth(hi.getMonth()+3);
  const shiftMonths=new Set(Cloud.monthsBetween(toDateKey(lo),toDateKey(hi)));
  shiftMonths.add(ymKey(myCalendarDate));
  const availMonths=new Set([ymKey(calendarDate)]);
  const w=activeWindow||getActiveWindow();
  if(w&&w.targetStart&&w.targetEnd)Cloud.monthsBetween(w.targetStart,w.targetEnd).forEach(m=>availMonths.add(m));
  Cloud.ensureMonths([...shiftMonths],["shifts"]);
  Cloud.ensureMonths([...availMonths],["avail"]);
}
// 雲端連線狀態燈：沿用後台的視覺，讓員工也能看出資料是否已同步
function updateSyncStatus(s){
  const el=byId("syncStatus");if(!el)return;
  const map={init:["◌","初始化"],connecting:["◌","連線中"],synced:["●","已同步"],saving:["◌","儲存中"],offline:["○","離線暫存"],local:["◍","本機模式"],error:["✕","雲端錯誤"]};
  const m=map[s]||map.local;el.className="sync-badge "+s;el.dataset.st=s;el.textContent=`${m[0]} ${t(m[1])}`;
}
/* 非阻斷式提示(Toast)：與後台共用同一套樣式；重要/錯誤 10 秒可暫停與手動關 */
function toastHost(){let h=byId("toastHost");if(!h){h=document.createElement("div");h.id="toastHost";h.className="toast-host";document.body.appendChild(h);}return h;}
function toast(msg,type="info",ms){
  const dur=ms!=null?ms:(type==="success"?4000:10000);
  const el=document.createElement("div");el.className="toast toast-"+type;el.dataset.dur=dur;
  el.innerHTML=`<span class="toast-msg"></span><button class="toast-close" type="button" aria-label="關閉">×</button><span class="toast-bar"></span>`;
  el.querySelector(".toast-msg").textContent=msg;
  toastHost().appendChild(el);
  requestAnimationFrame(()=>el.classList.add("show"));
  const bar=el.querySelector(".toast-bar");
  let remaining=dur,start=0,timer=null;
  const dismiss=()=>{if(timer)clearTimeout(timer);el.classList.remove("show");el.classList.add("hide");setTimeout(()=>el.remove(),220);};
  const run=()=>{if(dur<=0)return;start=Date.now();bar.style.transition=`width ${remaining}ms linear`;requestAnimationFrame(()=>{bar.style.width="0%";});timer=setTimeout(dismiss,remaining);};
  const pause=()=>{if(dur<=0||!timer)return;clearTimeout(timer);timer=null;remaining=Math.max(0,remaining-(Date.now()-start));bar.style.transition="none";bar.style.width=(remaining/dur*100)+"%";};
  el.addEventListener("mouseenter",pause);el.addEventListener("mouseleave",run);
  el.addEventListener("touchstart",pause,{passive:true});el.addEventListener("touchend",run);
  el.querySelector(".toast-close").addEventListener("click",dismiss);
  run();
  return el;
}
function storeCfg(){return data?.settings||{}}
function bizStart(){return storeCfg().businessStart||"08:30"}
function bizEnd(){return storeCfg().businessEnd||"21:00"}

/* ---------- 加入行事曆(.ics 下載 + Google 一鍵，iPhone / Google 通用) ---------- */
function icsDT(dateKey,hhmm){const [h,m]=hhmm.split(":");return dateKey.replace(/-/g,"")+"T"+pad(Number(h))+pad(Number(m))+"00";} // 浮動當地時間
function icsEsc(s){return String(s||"").replace(/\\/g,"\\\\").replace(/;/g,"\\;").replace(/,/g,"\\,").replace(/\r?\n/g,"\\n");}
function shiftTitle(s){const w=worktype(s.workTypeId);const sub=(s.subWork||"").trim()?"＋"+s.subWork.trim():"";const store=(storeCfg().storeName||"").trim();return (store?store+" ":"")+((w&&w.name)||"班次")+sub;}
function shiftDesc(s){const d=[];const br=shiftBreakLabel(s);if(br)d.push("休息 "+br+"(不計薪)");if((s.note||"").trim())d.push("備註："+s.note.trim());return d.join("\n");}
function shiftVEvent(s){
  const dtstamp=new Date().toISOString().replace(/[-:]/g,"").replace(/\.\d+/,"");
  const desc=shiftDesc(s),loc=(storeCfg().storeName||"").trim();
  return ["BEGIN:VEVENT","UID:"+(s.id||uid("s"))+"@tsai-scheduler","DTSTAMP:"+dtstamp,
    "DTSTART:"+icsDT(s.date,s.start),"DTEND:"+icsDT(s.date,s.end),
    "SUMMARY:"+icsEsc(shiftTitle(s)),desc?"DESCRIPTION:"+icsEsc(desc):"",loc?"LOCATION:"+icsEsc(loc):"",
    "END:VEVENT"].filter(Boolean).join("\r\n");
}
function buildICS(shifts){return ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Tsai Scheduler//TW//ZH","CALSCALE:GREGORIAN",...shifts.map(shiftVEvent),"END:VCALENDAR"].join("\r\n");}
function downloadICS(filename,text){const blob=new Blob([text],{type:"text/calendar;charset=utf-8"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);}
function myUpcoming(){if(!data||!staffEmployeeId)return [];const today=toDateKey(new Date());return data.shifts.filter(s=>s.employeeId===staffEmployeeId&&s.date>=today&&s.published!==false).sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start));}
function addAllToCalendar(){
  const ups=myUpcoming();
  if(!ups.length){toast(t("目前沒有即將到來的已公布班表可加入行事曆。"));return;}
  downloadICS(`${(storeCfg().storeName||"班表").trim()}_我的班表.ics`,buildICS(ups));
}
function addShiftToCalendar(id){const s=data&&data.shifts.find(x=>x.id===id);if(!s)return;downloadICS(`${(storeCfg().storeName||"班表").trim()}_${s.date}.ics`,buildICS([s]));}
function googleCalUrl(s){
  const p=new URLSearchParams({action:"TEMPLATE",text:shiftTitle(s),dates:icsDT(s.date,s.start)+"/"+icsDT(s.date,s.end)});
  const desc=shiftDesc(s);if(desc)p.set("details",desc);
  const loc=(storeCfg().storeName||"").trim();if(loc)p.set("location",loc);
  return "https://calendar.google.com/calendar/render?"+p.toString();
}
window.addShiftToCalendar=addShiftToCalendar;
window.addAllToCalendar=addAllToCalendar;

/* ---------- 班表公布通知(顯示幾號～幾號已更新) ---------- */
function renderPublishUpdates(e){
  const el=byId("publishUpdateBanner");if(!el)return;
  const log=(data&&data.settings&&data.settings.publishLog)||[];
  const seenKey="staffSeenPublish:"+e.id;
  const lastSeen=Number(localStorage.getItem(seenKey)||0);
  // 只顯示「比上次看過還新」且該員工在該範圍內有已公布班次的更新
  const news=log.filter(p=>p.at>lastSeen&&data.shifts.some(s=>s.employeeId===e.id&&s.published!==false&&s.date>=p.start&&s.date<=p.end));
  if(!news.length){el.className="publish-update-banner hidden";el.innerHTML="";return;}
  const ranges=[...new Set(news.slice().sort((a,b)=>a.start.localeCompare(b.start)).map(p=>`${formatDate(p.start)}～${formatDate(p.end)}`))];
  el.className="publish-update-banner";
  el.innerHTML=`<div class="pub-update-main"><strong>${t("📢 班表已更新")}</strong><span>${t("{ranges} 的班表已公布，記得查看並加入行事曆。",{ranges:ranges.join("、")})}</span></div><button type="button" class="ghost-btn small-btn" id="dismissPubBtn">${t("知道了")}</button>`;
  byId("dismissPubBtn").onclick=()=>{localStorage.setItem(seenKey,String(Date.now()));el.className="publish-update-banner hidden";el.innerHTML="";};
}
function bizStep(){return Number(storeCfg().timeStep)||30}
function timeOptions(selected=""){
  const s=mins(bizStart()),e=mins(bizEnd()),step=bizStep();
  let out="";
  if(selected&&(mins(selected)<s||mins(selected)>e))out+=`<option selected>${selected}</option>`;
  for(let m=s;m<=e;m+=step){const h=Math.floor(m/60)%24,t=`${pad(h)}:${pad(m%60)}`;out+=`<option ${t===selected?"selected":""}>${t}</option>`}
  return out
}
// 依「員工班別免扣休息」＞「工作是否套用休息」與店家休息時段，計算此班的休息(不計薪)
function shiftBreakMin(s){
  if(employee(s.employeeId)?.noBreak)return 0;
  const w=worktype(s.workTypeId);if(!w||!w.applyBreak)return 0;
  const bs=storeCfg().breakStart,be=storeCfg().breakEnd;if(!bs||!be)return 0;
  return Math.max(0,Math.min(mins(s.end),mins(be))-Math.max(mins(s.start),mins(bs)));
}
function shiftBreakLabel(s){
  if(employee(s.employeeId)?.noBreak)return "";
  const w=worktype(s.workTypeId);if(!w||!w.applyBreak)return "";
  const bs=storeCfg().breakStart,be=storeCfg().breakEnd;if(!bs||!be)return "";
  const st=Math.max(mins(s.start),mins(bs)),en=Math.min(mins(s.end),mins(be));
  if(en<=st)return "";
  return `${pad(Math.floor(st/60))}:${pad(st%60)}～${pad(Math.floor(en/60))}:${pad(en%60)}`;
}
function durationHours(s){return Math.max(0,(mins(s.end)-mins(s.start)-shiftBreakMin(s))/60)}
function employee(id){return data.employees.find(x=>x.id===id)}
function worktype(id){return data.workTypes.find(x=>x.id===id)}
function applyStaffBranding(){
  // 品牌名稱與標題固定寫在 HTML(蔡叔叔比薩屋｜員工班表系統)，不再依店名動態覆蓋；商標吃 HTML 內的 icon <img>
}
function getWindows(){return data?.settings?.availabilityWindows||[]}
function getActiveWindow(){
  const today=toDateKey(new Date());
  return getWindows()
    .filter(w=>w.enabled&&today>=w.openStart&&today<=w.openEnd)
    .sort((a,b)=>a.openEnd.localeCompare(b.openEnd))[0]||null
}
function getNextWindow(){
  const today=toDateKey(new Date());
  return getWindows().filter(w=>w.enabled&&w.openStart>today).sort((a,b)=>a.openStart.localeCompare(b.openStart))[0]||null
}
function inTargetRange(date){return activeWindow&&date>=activeWindow.targetStart&&date<=activeWindow.targetEnd}
function closedDays(){return data?.settings?.closedDays||[]}
function holidayList(){return data?.settings?.holidays||[]}
function nhName(key){return (data?.settings?.nationalHolidays||[]).find(h=>h.date===key)?.name||""}
function isClosedDay(key){
  if(holidayList().some(h=>h.date===key))return true; // 特定休息日(國定假日／臨時公休)
  return closedDays().includes(new Date(key+"T00:00:00").getDay());
}
function canFill(key){return inTargetRange(key)&&!isClosedDay(key)}
// 兩個時段是否重疊(HH:MM 字串可直接比較)
function rangesOverlap(s1,e1,s2,e2){return s1<e2&&s2<e1;}
// 該日是否為後台「預設全部可上班」(與後台 isAutoAvailableDate 同邏輯)：公休不算
function isAutoAvail(key){
  if(isClosedDay(key))return false;
  const w=getWindows().filter(x=>x.enabled).find(x=>key>=x.targetStart&&key<=x.targetEnd);
  if(w&&w.defaultAvailable)return true;
  return (data?.settings?.autoAvailableDates||[]).includes(key);
}
function login(){
  const no=byId("staffNoInput").value.trim().toUpperCase();
  const pin=(byId("staffPinInput")?.value||"").trim();
  const e=data?.employees?.find(x=>x.active&&x.employeeNo.toUpperCase()===no);
  if(!e){byId("staffLoginError").textContent=t("找不到此員工編號，如有疑問請洽主管。");return}
  if((e.pin||"0000")!==pin){byId("staffLoginError").textContent=t("PIN 碼不正確，如有疑問請洽主管。");return}
  staffEmployeeId=e.id;sessionStorage.setItem("smartSchedulerStaffId",e.id);byId("staffLoginError").textContent="";
  const pi=byId("staffPinInput");if(pi)pi.value="";
  renderStaff()
}
function logout(){
  staffEmployeeId=null;sessionStorage.removeItem("smartSchedulerStaffId");
  byId("staffPortal").classList.add("hidden");byId("staffLoginCard").classList.remove("hidden");byId("staffNoInput").value="";const pi=byId("staffPinInput");if(pi)pi.value=""
}
// 網址參數直接跳頁籤：index.html?go=stock(今日打烊剩餘)／dough(餅皮推估)／chicken(訂購雞肉)
// 登入後才跳(只跳一次)；沒有權限的頁籤(按鈕隱藏)就停在我的班表
let staffGoTab=(()=>{try{const g=new URLSearchParams(location.search).get("go");return ["stock","dough","chicken","availability","mySchedule"].includes(g)?g:null;}catch(e){return null;}})();
function applyStaffGo(){
  if(!staffGoTab)return;
  const g=staffGoTab;staffGoTab=null;
  try{const u=new URL(location.href);u.searchParams.delete("go");history.replaceState(null,"",u.pathname+u.search+u.hash);}catch(e){}
  const b=document.querySelector(`.staff-tab[data-staff-tab="${g}"]`);
  if(b&&!b.hidden){b.click();try{b.scrollIntoView({block:"nearest",inline:"center"});}catch(e){}}
}
function renderStaff(){
  staffEnsureMonths();
  if(!staffEmployeeId)return;
  const e=employee(staffEmployeeId);
  if(!e){logout();return}
  byId("staffLoginCard").classList.add("hidden");
  byId("staffPortal").classList.remove("hidden");
  applyStaffBranding();
  byId("staffWelcome").textContent=t("{name}，你好",{name:e.name});
  // 餅皮推估分頁：僅「餅皮／餅皮＋雞肉」角色可見
  const dTab=byId("doughTabBtn");
  if(dTab){
    const show=canDough();
    dTab.hidden=!show;
    if(show)initDough();
    else if(dTab.classList.contains("active")){ // 角色被改掉時退回我的班表
      document.querySelectorAll(".staff-tab,.staff-tab-panel").forEach(x=>x.classList.remove("active"));
      byId("mySchedulePanel").classList.add("active");document.querySelector('[data-staff-tab="mySchedule"]').classList.add("active");
    }
  }

  // 訂購雞肉分頁：僅「雞肉／餅皮＋雞肉」角色可見
  const cTab=byId("chickenTabBtn");
  if(cTab){
    const showC=canChicken();
    cTab.hidden=!showC;
    if(showC)initChicken();
    else if(cTab.classList.contains("active")){
      document.querySelectorAll(".staff-tab,.staff-tab-panel").forEach(x=>x.classList.remove("active"));
      byId("mySchedulePanel").classList.add("active");document.querySelector('[data-staff-tab="mySchedule"]').classList.add("active");
    }
  }

  applyStaffGo();
  const today=toDateKey(new Date());
  // 顯示前後約三個月的班表
  const lo=new Date();lo.setMonth(lo.getMonth()-3);const loKey=toDateKey(lo);
  const hi=new Date();hi.setMonth(hi.getMonth()+3);const hiKey=toDateKey(hi);
  // 只顯示「已公布」的班次(未公布/草稿的 published===false 不顯示；舊資料無此欄位視為已公布)
  const mine=data.shifts.filter(s=>s.employeeId===e.id&&s.date>=loKey&&s.date<=hiKey&&s.published!==false);
  const upcoming=mine.filter(s=>s.date>=today).sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start));
  const ended=mine.filter(s=>s.date<today).sort((a,b)=>(b.date+b.start).localeCompare(a.date+a.start));
  const next=upcoming[0];

  byId("nextShiftCard").innerHTML=next?`
    <div>
      <span class="eyebrow">${t("下一班")}</span>
      <h2>${formatDate(next.date)}　${next.start}～${next.end}</h2>
      <p>${worktype(next.workTypeId)?.name||t("未命名工作")}${next.note?`・${next.note}`:""}</p>
    </div>
    <div class="next-shift-time">${next.start}</div>
  `:`<div><span class="eyebrow">${t("下一班")}</span><h2>${t("目前尚未排班")}</h2><p>${t("完成排班後會顯示在這裡。")}</p></div>`;

  renderPublishUpdates(e);
  const shiftItem=(s,withCal)=>{const w=worktype(s.workTypeId),c=w?.color||"#999",br=shiftBreakLabel(s);const subTxt=(s.subWork||"").trim()?`＋${s.subWork.trim()}`:"";
    const cal=withCal?`<div class="shift-cal"><button type="button" class="cal-mini" onclick="addShiftToCalendar('${s.id}')">${t("📅 加入行事曆")}</button><a class="cal-mini google" href="${googleCalUrl(s)}" target="_blank" rel="noopener">${t("Google 行事曆")}</a></div>`:"";
    return `<div class="list-item"><div class="list-icon" style="background:${c}22;color:${c}">●</div><div class="list-main"><strong>${formatDate(s.date)}｜${w?.name||t("未命名工作")}${subTxt}</strong><span>${s.start}～${s.end}・${t("計薪 {h}",{h:fmtHours(durationHours(s))})}</span>${br?`<span class="shift-break">${t("休息 {br}(不計薪)",{br})}</span>`:""}${s.note?`<span class="shift-note">${t("備註：{note}",{note:s.note})}</span>`:""}${cal}</div></div>`};
  const group=(title,arr,empty,withCal)=>`<div class="shift-group"><div class="shift-group-head">${title}<span>${arr.length}</span></div>${arr.length?arr.map(s=>shiftItem(s,withCal)).join(""):`<div class="empty-state">${empty}</div>`}</div>`;
  byId("staffShiftList").innerHTML=group(t("即將到來"),upcoming,t("目前沒有即將到來的班表"),true)+group(t("已結束"),ended,t("近三個月沒有已結束的班表"),false);
  const calAllBtn=byId("addAllCalBtn");if(calAllBtn)calAllBtn.style.display=upcoming.length?"":"none";
  applyMyView();renderMyCalendar();

  activeWindow=getActiveWindow();
  const nextWindow=getNextWindow();
  const banner=byId("availabilityWindowBanner");
  const closed=byId("availabilityClosedMessage");
  const quickBlock=byId("quickWeekBlock");
  const sheet=byId("daySheetBackdrop");

  if(activeWindow){
    availEditable=true;
    banner.className="availability-window-banner open";
    banner.innerHTML=`<strong>${t("{name}已開放填寫可上班時間囉",{name:activeWindow.name})}</strong><span>${t("開放填寫：{a}～{b}",{a:formatDate(activeWindow.openStart),b:formatDate(activeWindow.openEnd)})}</span><span>${t("可填日期：{a}～{b}",{a:formatDate(activeWindow.targetStart),b:formatDate(activeWindow.targetEnd)})}</span>${activeWindow.note?`<small>${activeWindow.note}</small>`:""}`;
    closed.classList.add("hidden");
    quickBlock.classList.remove("hidden");
    if(selectedAvailabilityDate&&!canFill(selectedAvailabilityDate))selectedAvailabilityDate=null;
    // 月曆首次跳到可填月份一次(不預選日期、不預開編輯卡，讓月曆當主角；逐日改成點日期才彈出)
    if(!calJumpedToTarget){
      const d=new Date(activeWindow.targetStart+"T00:00:00");
      calendarDate=new Date(d.getFullYear(),d.getMonth(),1);
      calJumpedToTarget=true;
    }
    renderAvailabilityCalendar();
    updateQuickWeekClosedDays();
    updateQuickWeekPreview();
  }else{
    // 非開放期間：仍顯示月曆，供檢視近期填寫紀錄(唯讀)
    availEditable=false;
    banner.className="availability-window-banner closed";
    banner.innerHTML=nextWindow?`<strong>${t("目前尚未開放填寫")}</strong><span>${t("下一次開放：{a}～{b}，填寫 {c}～{d} 的可上班時間。",{a:formatDate(nextWindow.openStart),b:formatDate(nextWindow.openEnd),c:formatDate(nextWindow.targetStart),d:formatDate(nextWindow.targetEnd)})}</span>`:`<strong>${t("目前尚未開放填寫")}</strong><span>${t("請等待主管公告下一次填寫期間。")}</span>`;
    closed.classList.remove("hidden");
    closed.innerHTML=t("目前非開放填寫期間，以下為你近三個月填寫的紀錄(僅供檢視，無法修改)。");
    quickBlock.classList.add("hidden");
    if(sheet)sheet.classList.add("hidden");
    renderAvailabilityCalendar();
  }
}
function renderAvailabilityCalendar(){
  staffEnsureMonths();
  const editable=availEditable;
  const y=calendarDate.getFullYear(),m=calendarDate.getMonth();
  byId("staffCalendarMonthLabel").textContent=monthLabel(y,m);
  const first=new Date(y,m,1),start=new Date(y,m,1-((first.getDay()+6)%7));
  let html="";
  for(let i=0;i<42;i++){
    const day=new Date(start);day.setDate(start.getDate()+i);
    const key=toDateKey(day),inMonth=day.getMonth()===m,closed=isClosedDay(key);
    const inRange=editable&&inTargetRange(key),allowed=editable&&inRange&&!closed;
    const record=data.availability.find(a=>a.employeeId===staffEmployeeId&&a.date===key);
    let cls="pending",summary="";
    if(closed){cls="closed";summary=t("公休")} // 公休(每週公休／特定休息日)一律顯示，含超出開放範圍的未來公休
    else if(record?.unavailable){cls="unavailable";summary=t("不可排")}
    else if(record){cls="available";summary=(record.start2&&record.end2)?`${record.start}～${record.end}<br>${record.start2}～${record.end2}`:`${record.start}～${record.end}`}
    else if(isAutoAvail(key)){cls="available is-default";summary=t("可上班(預設)")}
    else if(inRange){summary=t("未填")}
    const showSummary=closed||(editable?(inRange||isAutoAvail(key)):(!!record||isAutoAvail(key)));
    const dim=editable&&!allowed;
    const clickAttr=allowed?`onclick="selectAvailabilityDate('${key}')"`:(editable?"disabled":"");
    const nh=closed?"":nhName(key);
    html+=`<button class="employee-cal-day ${!inMonth?"muted":""} ${dim?"disabled":""} ${(editable&&key===selectedAvailabilityDate)?"selected":""} ${cls}" ${clickAttr}>
      <span class="day-number">${day.getDate()}</span>
      ${nh?`<small class="emp-holiday">${nh}</small>`:""}
      ${showSummary?`<small>${summary}</small>`:""}
    </button>`
  }
  byId("staffAvailabilityCalendar").innerHTML=html;
}
function selectAvailabilityDate(key){
  if(!canFill(key))return;
  selectedAvailabilityDate=key;renderAvailabilityCalendar();loadSelectedDay();openDaySheet()
}
// 逐日編輯小卡：點日期彈出、儲存或關閉後收起
function openDaySheet(){
  const b=byId("daySheetBackdrop");if(!b)return;
  b.classList.remove("hidden");document.body.classList.add("sheet-open");
}
function closeDaySheet(){
  const b=byId("daySheetBackdrop");if(!b)return;
  b.classList.add("hidden");document.body.classList.remove("sheet-open");
}
/* ---------- 我的班表：列表／月曆切換 ---------- */
function myShiftsOn(key){
  if(!data||!staffEmployeeId)return [];
  return data.shifts.filter(s=>s.employeeId===staffEmployeeId&&s.date===key&&s.published!==false).sort((a,b)=>mins(a.start)-mins(b.start));
}
function applyMyView(){
  document.querySelectorAll("#myViewTabs .seg-btn").forEach(b=>b.classList.toggle("active",b.dataset.myview===myView));
  const list=byId("staffShiftList"),cal=byId("myCalendarView");
  if(list)list.classList.toggle("hidden",myView!=="list");
  if(cal)cal.classList.toggle("hidden",myView!=="calendar");
  const calAllBtn=byId("addAllCalBtn");if(calAllBtn)calAllBtn.style.display=myUpcoming().length?"":"none";
}
function setMyView(v){myView=v;applyMyView();renderMyCalendar();}
function renderMyCalendar(){
  staffEnsureMonths();
  const grid=byId("myScheduleCalendar");if(!grid)return;
  const y=myCalendarDate.getFullYear(),m=myCalendarDate.getMonth();
  const lbl=byId("myCalendarMonthLabel");if(lbl)lbl.textContent=monthLabel(y,m);
  const first=new Date(y,m,1),start=new Date(y,m,1-((first.getDay()+6)%7));
  const todayKey=toDateKey(new Date());
  let html="";
  for(let i=0;i<42;i++){
    const day=new Date(start);day.setDate(start.getDate()+i);
    const key=toDateKey(day),inMonth=day.getMonth()===m,closed=isClosedDay(key);
    const ss=myShiftsOn(key);
    let cls="pending",body="",clickAttr="";
    if(closed){cls="closed";body=`<small>${t("公休")}</small>`;}
    else if(ss.length){
      cls="available";clickAttr=`onclick="selectMyDay('${key}')"`;
      const lines=ss.slice(0,2).map(s=>{const w=worktype(s.workTypeId);return `<small class="ms-cell"><span class="ms-nm"><i class="ms-dot" style="background:${w?.color||'#999'}"></i>${w?.name||t("班")}</span><span class="ms-tm">${s.start}～<wbr>${s.end}</span></small>`}).join("");
      body=lines+(ss.length>2?`<small class="ms-more">+${ss.length-2}</small>`:"");
    }
    const nh=closed?"":nhName(key);
    html+=`<button class="employee-cal-day ${!inMonth?"muted":""} ${key===todayKey?"is-today":""} ${cls}" ${clickAttr}>
      <span class="day-number">${day.getDate()}</span>
      ${nh?`<small class="emp-holiday">${nh}</small>`:""}
      ${body}
    </button>`;
  }
  grid.innerHTML=html;
}
function selectMyDay(key){
  const ss=myShiftsOn(key),closed=isClosedDay(key),nh=nhName(key);
  byId("myDayTitle").textContent=formatDate(key);
  let body;
  if(closed){body=`<div class="empty-state">${t("本日店休(公休)")}${nh?`・${nh}`:""}</div>`;}
  else if(!ss.length){body=`<div class="empty-state">${t("這天沒有排班")}${nh?`(${nh})`:""}${isVi()?".":"。"}</div>`;}
  else{
    body=ss.map(s=>{const w=worktype(s.workTypeId),c=w?.color||"#999",br=shiftBreakLabel(s),subTxt=(s.subWork||"").trim()?`＋${s.subWork.trim()}`:"";
      return `<div class="list-item"><div class="list-icon" style="background:${c}22;color:${c}">●</div><div class="list-main"><strong>${w?.name||t("未命名工作")}${subTxt}</strong><span>${s.start}～${s.end}・${t("計薪 {h}",{h:fmtHours(durationHours(s))})}</span>${br?`<span class="shift-break">${t("休息 {br}(不計薪)",{br})}</span>`:""}${s.note?`<span class="shift-note">${t("備註：{note}",{note:s.note})}</span>`:""}<div class="shift-cal"><button type="button" class="cal-mini" onclick="addShiftToCalendar('${s.id}')">${t("📅 加入行事曆")}</button><a class="cal-mini google" href="${googleCalUrl(s)}" target="_blank" rel="noopener">${t("Google 行事曆")}</a></div></div></div>`;
    }).join("");
  }
  byId("myDayBody").innerHTML=body;
  const b=byId("myDaySheetBackdrop");if(b){b.classList.remove("hidden");document.body.classList.add("sheet-open");}
}
function closeMyDaySheet(){const b=byId("myDaySheetBackdrop");if(!b)return;b.classList.add("hidden");document.body.classList.remove("sheet-open");}
function loadSelectedDay(){
  if(!selectedAvailabilityDate)return;
  byId("availabilitySelectedDateTitle").textContent=formatDate(selectedAvailabilityDate);
  const a=data.availability.find(x=>x.employeeId===staffEmployeeId&&x.date===selectedAvailabilityDate);
  byId("availabilityStart").innerHTML=timeOptions(a&&!a.unavailable?a.start:bizStart());
  byId("availabilityEnd").innerHTML=timeOptions(a&&!a.unavailable?a.end:bizEnd());
  // 第二時段：有填就帶入並勾選，否則收起
  const has2=!!(a&&!a.unavailable&&a.start2&&a.end2);
  byId("availabilityStart2").innerHTML=timeOptions(has2?a.start2:"17:00");
  byId("availabilityEnd2").innerHTML=timeOptions(has2?a.end2:bizEnd());
  byId("availabilitySeg2Toggle").checked=has2;
  byId("availabilitySeg2Row").classList.toggle("hidden",!has2);
  const badge=byId("availabilityDayStatus");
  if(a?.unavailable){badge.textContent=t("不可排班");badge.className="badge warn"}
  else if(a){badge.textContent=t("已填寫");badge.className="badge ok"}
  else if(isAutoAvail(selectedAvailabilityDate)){badge.textContent=t("預設可上班(未修改)");badge.className="badge ok"}
  else{badge.textContent=t("尚未填寫");badge.className="badge"}
}
function flashSaved(msg){byId("availabilitySaved").textContent=msg;setTimeout(()=>byId("availabilitySaved").textContent="",1600)}
function showToast(msg){
  let t=byId("staffToast");
  if(!t){t=document.createElement("div");t.id="staffToast";t.className="toast";document.body.appendChild(t)}
  t.textContent=msg;t.classList.add("show");
  clearTimeout(t._timer);t._timer=setTimeout(()=>t.classList.remove("show"),1900);
}
function upsertAvailability(key,fields){
  let a=data.availability.find(x=>x.employeeId===staffEmployeeId&&x.date===key);
  if(!a){a={id:uid("a"),employeeId:staffEmployeeId,date:key};data.availability.push(a)}
  Object.assign(a,fields);
}
// 單日快速：整天可上班(帶入店家最早上班~最晚下班)或整天不行
function quickDaySet(type){
  if(!selectedAvailabilityDate||!canFill(selectedAvailabilityDate))return;
  const label=formatDate(selectedAvailabilityDate);
  upsertAvailability(selectedAvailabilityDate,type==="yes"?{unavailable:false,start:bizStart(),end:bizEnd(),start2:null,end2:null}:{unavailable:true,start:bizStart(),end:bizEnd(),start2:null,end2:null});
  if(!persist())return;
  renderAvailabilityCalendar();closeDaySheet();showToast(t(type==="yes"?"{d} 整天可上班，已儲存":"{d} 設為不可上班，已儲存",{d:label}));
}
function renderQuickWeekDays(){
  const el=byId("quickWeekDays");if(!el)return;
  el.innerHTML=[1,2,3,4,5,6,0].map(d=>`<button type="button" class="qw-day" data-d="${d}">${isVi()?I18N.DOW_VI[d]:"日一二三四五六"[d]}</button>`).join("");
  el.querySelectorAll(".qw-day").forEach(b=>b.onclick=()=>{if(b.disabled)return;b.classList.toggle("on");updateQuickWeekPreview()});
}
// 店家每週公休日(例如週一)自動排除：快速設定不讓員工選到，避免填了又被系統忽略
function updateQuickWeekClosedDays(){
  const cds=closedDays();
  document.querySelectorAll("#quickWeekDays .qw-day").forEach(b=>{
    const isClosed=cds.includes(Number(b.dataset.d));
    b.disabled=isClosed;
    b.classList.toggle("qw-closed",isClosed);
    b.title=isClosed?t("店家公休日，無需填寫"):"";
    if(isClosed)b.classList.remove("on");
  });
}
// 快速設定的白話預覽：讓員工按下去前就知道會套用哪些天、什麼時間
function updateQuickWeekPreview(){
  const el=byId("quickWeekPreview");if(!el)return;
  if(!activeWindow){el.textContent="";return}
  const order=[1,2,3,4,5,6,0];
  const days=[...document.querySelectorAll("#quickWeekDays .qw-day.on")].map(b=>Number(b.dataset.d)).sort((a,b)=>order.indexOf(a)-order.indexOf(b));
  if(!days.length){el.className="qw-preview hint";el.textContent=t("先勾選上面的星期，再選時間，按下方按鈕一次套用整月。");return}
  const names=days.map(d=>isVi()?I18N.DOW_VI[d]:"週"+"日一二三四五六"[d]).join(isVi()?", ":"、");
  const s=byId("quickWeekStart").value,e=byId("quickWeekEnd").value;
  const use2=byId("quickWeekSeg2Toggle").checked;
  const seg2=use2?`、${byId("quickWeekStart2").value}～${byId("quickWeekEnd2").value}`:"";
  el.className="qw-preview";
  el.textContent=t("會把 {a}～{b} 的 {names} 設成 {time} 可上班，個別日之後還能改。",{a:formatDate(activeWindow.targetStart),b:formatDate(activeWindow.targetEnd),names,time:`${s}～${e}${seg2}`});
}
// 整週快速套用：把選定星期在本次可填範圍內的每一天設為可上班或不可上班
function quickWeekApply(type){
  if(!activeWindow)return;
  const days=[...document.querySelectorAll("#quickWeekDays .qw-day.on")].map(b=>Number(b.dataset.d));
  if(!days.length){toast(t("請先勾選要套用的星期"),"error");return}
  const start=byId("quickWeekStart").value,end=byId("quickWeekEnd").value;
  if(type==="available"&&mins(end)<=mins(start)){toast(t("最晚可下班必須晚於最早可上班"),"error");return}
  const use2=type==="available"&&byId("quickWeekSeg2Toggle").checked;
  const start2=byId("quickWeekStart2").value,end2=byId("quickWeekEnd2").value;
  if(use2){
    if(mins(end2)<=mins(start2)){toast(t("第二時段的結束必須晚於開始"),"error");return}
    if(rangesOverlap(start,end,start2,end2)){toast(t("第一與第二時段不可重疊"),"error");return}
  }
  const seg2={start2:use2?start2:null,end2:use2?end2:null};
  const endD=new Date(activeWindow.targetEnd+"T00:00:00");let count=0;
  for(let d=new Date(activeWindow.targetStart+"T00:00:00");d<=endD;d.setDate(d.getDate()+1)){
    const key=toDateKey(d);
    if(!canFill(key)||!days.includes(d.getDay()))continue;
    upsertAvailability(key,type==="available"?{unavailable:false,start,end,...seg2}:{unavailable:true,start,end,start2:null,end2:null});
    count++;
  }
  if(!persist())return;
  renderAvailabilityCalendar();
  // 恢復每週預設：清除星期選取
  document.querySelectorAll("#quickWeekDays .qw-day.on").forEach(b=>b.classList.remove("on"));
  updateQuickWeekPreview();
  showToast(t(type==="available"?"已設定 {n} 天可上班":"已設定 {n} 天不可上班",{n:count}));
}
function saveSelectedDay(){
  if(!activeWindow||!selectedAvailabilityDate||!canFill(selectedAvailabilityDate))return;
  const start=byId("availabilityStart").value,end=byId("availabilityEnd").value;
  if(mins(end)<=mins(start)){toast(t("結束時間必須晚於開始時間"),"error");return}
  const use2=byId("availabilitySeg2Toggle").checked;
  const start2=byId("availabilityStart2").value,end2=byId("availabilityEnd2").value;
  if(use2&&mins(end2)<=mins(start2)){toast(t("第二時段的結束必須晚於開始"),"error");return}
  if(use2&&rangesOverlap(start,end,start2,end2)){toast(t("第一與第二時段不可重疊"),"error");return}
  let a=data.availability.find(x=>x.employeeId===staffEmployeeId&&x.date===selectedAvailabilityDate);
  if(!a){a={id:uid("a"),employeeId:staffEmployeeId,date:selectedAvailabilityDate};data.availability.push(a)}
  Object.assign(a,{unavailable:false,start,end,start2:use2?start2:null,end2:use2?end2:null}); // 指定時段＝可上班；整天不行請用上方按鈕
  const label=formatDate(selectedAvailabilityDate);
  if(!persist())return;
  renderAvailabilityCalendar();closeDaySheet();showToast(t("{d} 已儲存",{d:label}));
}
/* ---------- 今日打烊剩餘(盤點庫存，寫入獨立文件 poultry_stock_YYYY-MM) ---------- */
let stockSelDate=null, stockDays={}, stockSubbed=new Set();
function stockCol(){try{if(window.firebase&&firebase.apps.length)return firebase.firestore().collection("scheduler");}catch(e){}return null;}
function fmtStockTime(ms){if(!ms)return "";const d=new Date(ms);return `${d.getMonth()+1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;}
// 盤點日期固定為「當日」(不再可選前幾天)
function renderStockToday(){
  stockSelDate=toDateKey(new Date());
  const el=byId("stockToday");if(el)el.innerHTML=t("📅 盤點日期：<b>{d}</b>(當日)",{d:formatDate(stockSelDate)});
}
// 後台操作者顯示：舊紀錄的「管理者」「後台管理者」一律顯示成「系統」
const whoS=n=>String(n||"").replace(/^(後台)?管理者/,"系統");
const stockNum=id=>{const el=byId(id);return el?Math.max(0,Math.floor(Number(el.value)||0)):0;};
// 雞肉／餅皮各自是否已提交(回傳 {by,byName,at} 或 null)；相容舊版合併紀錄
function chickenSub(rec){
  if(!rec)return null;
  if(rec.chicken&&rec.chicken.at)return rec.chicken;
  if(rec.at&&(rec.leg!=null||rec.fil!=null||rec.wing!=null))return {by:rec.by,byName:rec.byName,at:rec.at};
  return null;
}
function doughSub(rec){
  if(!rec)return null;
  if(rec.dough&&rec.dough.at)return rec.dough;
  if(rec.at&&(rec.t9!=null||rec.s9!=null||rec.t12!=null||rec.s12!=null))return {by:rec.by,byName:rec.byName,at:rec.at};
  return null;
}
// 雞肉與餅皮各一張卡：已提交→鎖定唯讀；未提交→可填＋送出鈕(互不影響)
function renderStockCards(){
  const rec=stockDays[stockSelDate]||null;
  // 雞肉
  const cSub=chickenSub(rec),cEd=byId("stockChickenEditor"),cLk=byId("stockChickenLocked"),cBd=byId("stockChickenBadge");
  if(cEd&&cLk&&cBd){
    if(cSub){
      cEd.classList.add("hidden");cLk.classList.remove("hidden");
      cLk.innerHTML=`<div class="sc-done"><b class="ck-leg">${t("腿")} ${rec.leg||0}</b>　<b class="ck-fil">${t("排")} ${rec.fil||0}</b>　<b class="ck-wing">${t("翅")} ${rec.wing||0}</b></div><div class="sc-who">${t("填寫人：")}<b>${whoS(cSub.byName)||"？"}</b>・${fmtStockTime(cSub.at)}</div><div class="sc-hint">${t("已提交後不可重複填寫，如需更正請洽主管。")}</div>`;
      cBd.textContent=t("已提交");cBd.className="sc-badge done";
    }else{
      cEd.classList.remove("hidden");cLk.classList.add("hidden");
      ["stockLeg","stockFil","stockWing"].forEach(id=>{const el=byId(id);if(el)el.value="";});
      cBd.textContent=t("尚未填寫||剩餘");cBd.className="sc-badge wait";
    }
  }
  // 餅皮
  const dSub=doughSub(rec),dEd=byId("stockDoughEditor"),dLk=byId("stockDoughLocked"),dBd=byId("stockDoughBadge");
  if(dEd&&dLk&&dBd){
    if(dSub){
      dEd.classList.add("hidden");dLk.classList.remove("hidden");
      dLk.innerHTML=`<div class="sc-done pz">${t("9吋")} ${t("厚")}<b>${rec.t9||0}</b>／${t("薄")}<b>${rec.s9||0}</b>　·　${t("12吋")} ${t("厚")}<b>${rec.t12||0}</b>／${t("薄")}<b>${rec.s12||0}</b></div><div class="sc-who">${t("填寫人：")}<b>${whoS(dSub.byName)||"？"}</b>・${fmtStockTime(dSub.at)}</div><div class="sc-hint">${t("已提交後不可重複填寫，如需更正請洽主管。")}</div>`;
      dBd.textContent=t("已提交");dBd.className="sc-badge done";
    }else{
      dEd.classList.remove("hidden");dLk.classList.add("hidden");
      ["stockT9","stockS9","stockT12","stockS12"].forEach(id=>{const el=byId(id);if(el)el.value="";});
      dBd.textContent=t("尚未填寫||剩餘");dBd.className="sc-badge wait";
    }
  }
}
function subscribeStock(){
  const c=stockCol();if(!c)return;
  const m=toDateKey(new Date()).slice(0,7);
  if(stockSubbed.has(m))return;stockSubbed.add(m);
  c.doc("poultry_stock_"+m).onSnapshot(snap=>{
    const days=(snap.data()&&snap.data().days)||{};
    Object.keys(stockDays).forEach(dk=>{if(dk.slice(0,7)===m&&!(dk in days))delete stockDays[dk];}); // 後台刪除的紀錄也要移除
    Object.keys(days).forEach(dk=>stockDays[dk]=days[dk]);
    if(byId("stockPanel")&&byId("stockPanel").classList.contains("active"))renderStockCards();
    if(byId("chickenPanel")&&byId("chickenPanel").classList.contains("active"))renderChickenStaff();
  },err=>console.warn("stock snapshot",err));
}
function initStock(){renderStockToday();subscribeStock();renderStockCards();}
/* 打烊盤點防呆：今天沒班、或還沒到晚上 6 點，先跳提醒確認（同一天確認過就不再問） */
function hasShiftToday(){
  const t=toDateKey(new Date());
  return ((data&&data.shifts)||[]).some(s=>s.employeeId===staffEmployeeId&&s.date===t&&s.published!==false);
}
function askStockGuard(icon,title,msg){
  return new Promise(resolve=>{
    const bd=byId("stockGuard");if(!bd){resolve(true);return;}
    byId("sgIcon").textContent=icon;byId("sgTitle").textContent=title;byId("sgMsg").textContent=msg;
    bd.classList.remove("hidden");
    const done=ok=>{bd.classList.add("hidden");byId("sgYes").onclick=null;byId("sgNo").onclick=null;resolve(ok);};
    byId("sgYes").onclick=()=>done(true);
    byId("sgNo").onclick=()=>done(false);
  });
}
function backToMySchedule(){const b=document.querySelector('.staff-tab[data-staff-tab="mySchedule"]');if(b)b.click();}
async function enterStockTab(){
  initStock();
  const today=toDateKey(new Date()),key="stockGuardOK_"+today;
  try{if(sessionStorage.getItem(key))return;}catch(e){}
  const rec=stockDays[today];
  if(chickenSub(rec)&&doughSub(rec))return;   // 今天兩項都已填完，只是看紀錄，不用提醒
  if(!hasShiftToday()){
    const ok=await askStockGuard("📅",t("你今天沒有排班"),t("系統顯示你今天沒有上班。\n打烊剩餘一般由當天上班的同事填寫。\n確定要由你來填嗎？"));
    if(!ok){backToMySchedule();return;}
  }
  if(new Date().getHours()<18){
    const ok=await askStockGuard("🕕",t("現在還沒打烊喔"),t("這一頁是填「打烊後」剩下的雞肉和餅皮。\n現在還不到晚上 6 點，數量可能還會變動。\n確定現在就要填嗎？"));
    if(!ok){backToMySchedule();return;}
  }
  try{sessionStorage.setItem(key,"1");}catch(e){}
}
// 雞肉／餅皮各自提交；只寫自己那部分＋填寫人時間，merge 不影響另一項
function saveStockPart(part){
  const c=stockCol();if(!c){toast(t("尚未連線，請確認網路後再送出。"),"error");return;}
  const e=staffEmployeeId&&employee(staffEmployeeId);if(!e)return;
  stockSelDate=toDateKey(new Date());
  const rec=stockDays[stockSelDate]||null;
  if(part==="chicken"&&chickenSub(rec)){toast(t("雞肉剩餘今天已提交，不可重複填寫"),"error");return;}
  if(part==="dough"&&doughSub(rec)){toast(t("餅皮剩餘今天已提交，不可重複填寫"),"error");return;}
  const meta={by:staffEmployeeId,byName:e.name,at:Date.now()};
  const patch=(part==="chicken")
    ? {leg:stockNum("stockLeg"),fil:stockNum("stockFil"),wing:stockNum("stockWing"),chicken:meta,by:staffEmployeeId,byName:e.name,at:meta.at}
    : {t9:stockNum("stockT9"),s9:stockNum("stockS9"),t12:stockNum("stockT12"),s12:stockNum("stockS12"),dough:meta,by:staffEmployeeId,byName:e.name,at:meta.at};
  c.doc("poultry_stock_"+stockSelDate.slice(0,7)).set({days:{[stockSelDate]:patch},updatedAt:Date.now()},{merge:true})
    .then(()=>{const n=byId("stockSaved");if(n){n.textContent=t(part==="chicken"?"🍗 雞肉剩餘 已送出":"🍕 餅皮剩餘 已送出");setTimeout(()=>{n.textContent="";},3000);}renderStockCards();})
    .catch(err=>toast(t("送出失敗：{e}",{e:(err&&err.message||err)}),"error"));
}
/* ---------- 餅皮推估(角色＝餅皮／餅皮＋雞肉 才看得到) ---------- */
// 推估公式在 js/dough-core.js(與後台共用同一份)；員工頁只提供資料、顯示結果
const DC=window.DoughCore, {DOUGH_TYPES,DOUGH_LABEL}=DC;
let pizzaCfg=DC.normalizePizza(null), doughReports={}, doughSubbed=new Set(), doughConfigSubbed=false;
function myRole(){const e=staffEmployeeId&&employee(staffEmployeeId);return (e&&e.role)||"一般";}
// 「餅皮＋雞肉」＝兩者都有(舊資料的「管理者」同義)
function canDough(){const r=myRole();return r==="餅皮"||r==="餅皮＋雞肉"||r==="管理者";}
function canChicken(){const r=myRole();return r==="雞肉"||r==="餅皮＋雞肉"||r==="管理者";}
// 雞肉設定(批發商、推估參數、版本、公斤換算)：與後台同一份 poultry_config
let chickenCfg=window.ChickenCore?window.ChickenCore.normalizeConfig(null):null;
// 有新資料時，重畫正在看的餅皮／雞肉分頁
function refreshPoultryPanels(){if(byId("stockPanel")&&byId("stockPanel").classList.contains("active"))renderStockCards();if(byId("doughPanel")&&byId("doughPanel").classList.contains("active"))renderDoughStaff();if(byId("chickenPanel")&&byId("chickenPanel").classList.contains("active"))renderChickenStaff();}
function natHolidayS(key){return (data?.settings?.nationalHolidays||[]).find(h=>h.date===key)?.name||"";}
function predictDoughS(targetKey){return DC.predictDough(targetKey,{reports:doughReports,stock:stockDays,cfg:pizzaCfg,today:toDateKey(new Date()),isClosed:isClosedDay,natHoliday:natHolidayS});}
function nextOpenDaysS(n){const out=[],d=new Date();for(let i=0;i<40&&out.length<n;i++){const k=toDateKey(d);if(!isClosedDay(k))out.push(k);d.setDate(d.getDate()+1);}return out;}
function subscribeDough(){
  const c=stockCol();if(!c)return;
  if(!doughConfigSubbed){doughConfigSubbed=true;
    c.doc("poultry_config").onSnapshot(snap=>{const d=snap.data();pizzaCfg=DC.normalizePizza(d&&d.pizza);if(window.ChickenCore)chickenCfg=window.ChickenCore.normalizeConfig(d);refreshPoultryPanels();},err=>console.warn("pizza config",err));
  }
  const now=new Date();
  for(let i=0;i<3;i++){const mk=ymKey(new Date(now.getFullYear(),now.getMonth()-i,1));
    if(!doughSubbed.has(mk)){doughSubbed.add(mk);
      c.doc("poultry_"+mk).onSnapshot(snap=>{const days=(snap.data()&&snap.data().days)||{};Object.keys(days).forEach(dk=>doughReports[dk]=days[dk]);refreshPoultryPanels();},err=>console.warn("dough report",err));
    }
    // 過去月份的剩餘盤點也需要(算製作量用)；當月由 subscribeStock 處理
    if(!stockSubbed.has(mk)){stockSubbed.add(mk);
      c.doc("poultry_stock_"+mk).onSnapshot(snap=>{const days=(snap.data()&&snap.data().days)||{};Object.keys(stockDays).forEach(dk=>{if(dk.slice(0,7)===mk&&!(dk in days))delete stockDays[dk];});Object.keys(days).forEach(dk=>stockDays[dk]=days[dk]);refreshPoultryPanels();},err=>console.warn("stock month",err));
    }
  }
}
function initDough(){subscribeDough();renderDoughStaff();}
// 員工頁餅皮推估：只顯示「當日」(不顯示未來日期)
// 員工端：未來 2 個營業日的建議量＋可展開「怎麼來的」與參考日子的銷售明細(不顯示營業額)
// 最近一次有填「餅皮剩餘」的日子(今天以前，含今天)：給員工參考
function renderDoughLeft(){
  const el=byId("doughLeftCard");if(!el)return;
  const today=toDateKey(new Date());
  const k=Object.keys(stockDays).filter(d=>d<=today&&doughSub(stockDays[d])).sort().pop();
  if(!k){el.innerHTML="";el.classList.add("hidden");return;}
  const r=stockDays[k],sub=doughSub(r);
  el.classList.remove("hidden");
  el.innerHTML=`<div class="dl-h">📦 最近一次打烊剩餘<small>${formatDateZh(k)}・${whoS(sub.byName)||"？"}填寫</small></div>
    <div class="dl-nums">${DOUGH_TYPES.map(t=>`<span><i>${DOUGH_LABEL[t]}</i><b>${Number(r[t])||0}</b></span>`).join("")}</div>`;
}
function renderDoughStaff(){
  renderDoughLeft();
  const box=byId("doughStaffList");if(!box)return;
  const days=nextOpenDaysS(2);
  if(!days.length){box.innerHTML=`<div class="empty-state">近期都公休，沒有餅皮推估。</div>`;return;}
  const cells=(o,hi)=>DOUGH_TYPES.map(t=>o?`<td${hi&&hi[t]?' class="hi"':""}>${o[t]}</td>`:`<td class="mut">—</td>`).join("");
  const head=`<tr><th></th>${DOUGH_TYPES.map(t=>`<th>${DOUGH_LABEL[t].replace("吋","")}</th>`).join("")}</tr>`;
  box.innerHTML=days.map((k,i)=>{
    const p=predictDoughS(k),anyFloor=DOUGH_TYPES.some(t=>p.src[t]==="floor");
    const hiAvg={},hiFl={};DOUGH_TYPES.forEach(t=>{hiAvg[t]=p.isWeekend&&p.src[t]==="avg";hiFl[t]=p.src[t]==="floor";});
    const how=`<table class="dgs-tbl"><thead>${head}</thead><tbody>
        <tr><td>近 ${p.n||p.N} 個${p.sampleName}平均賣出</td>${cells(p.avg,hiAvg)}</tr>
        ${p.isWeekend?`<tr><td>假日最少要備</td>${cells(p.floor,hiFl)}</tr>`:""}
        <tr class="sum"><td>✔ 建議<small>未扣剩餘餅皮</small></td>${cells(p.rec)}</tr></tbody></table>
      <div class="dgs-explain">${!p.n?`還沒有${p.sampleName}的銷售資料${p.isWeekend?"，先用假日最少要備的量。":"。"}`:p.isWeekend?"六日／假日：每一格取「平均賣出」和「假日最少要備」比較多的那個(有底色的是採用的)。":`平日：用近 ${p.n} 個${p.sampleName}的平均賣出量。`}</div>
      ${p.n?`<div class="dgs-sub">參考的 ${p.n} 天實際賣出</div>
      <table class="dgs-tbl"><thead>${head.replace("<th></th>","<th>日期</th>")}</thead><tbody>
        ${p.samples.map(x=>`<tr><td>${formatDateZh(x.date)}</td>${cells(x.sold)}</tr>`).join("")}</tbody></table>`:""}`;
    return `<div class="dgs-card"><div class="dgs-h">${formatDateZh(k)}${i===0&&k===toDateKey(new Date())?`<span class="dgs-today">今天</span>`:""}<span class="dgs-tag${p.isWeekend?" wk":""}">${p.label}</span></div>
      <div class="dgs-nums">${DOUGH_TYPES.map(t=>`<span><i>${DOUGH_LABEL[t]}</i><b>${p.rec?p.rec[t]:0}</b></span>`).join("")}</div>
      <div class="dgs-note dgs-noleft">※ 建議量未扣剩餘餅皮</div>
      ${!p.n?`<div class="dgs-note">同星期資料累積中${p.floor?"・暫用假日最少要備的量":""}</div>`:(anyFloor?`<div class="dgs-note">已套「假日最少要備」</div>`:"")}
      <details class="dgs-how"><summary>看怎麼來的</summary>${how}</details></div>`;
  }).join("");
}
/* ---------- 訂購雞肉(角色＝雞肉／餅皮＋雞肉)：計算在 js/chicken-core.js(與後台共用)，員工只能改公斤 ---------- */
const CC=window.ChickenCore;
let chickenOrders={}, chickenOrderSubbed=new Set(), chickenKgEdit={}, chickenSubmitting=false;
const ymOfKey=k=>k.slice(0,7);
function chickenDefSup(){const c=chickenCfg;return c.suppliers.find(s=>s.id===c.defaultSupplier)||c.suppliers[0];}
function chickenCtx(){const c=chickenCfg;return{reports:doughReports,stock:stockDays,today:toDateKey(new Date()),hour:new Date().getHours(),isClosed:isClosedDay,natHoliday:natHolidayS,off:CC.supplierOffOf(chickenDefSup()),pred:c.pred,predHistory:c.predHistory,purchase:c.purchase,orders:chickenOrders};}
function subscribeChickenOrders(){
  const c=stockCol();if(!c)return;
  const now=new Date();
  [-1,0,1].forEach(i=>{const mk=ymKey(new Date(now.getFullYear(),now.getMonth()+i,1));   // 上個月也要(「上次」參考)
    if(chickenOrderSubbed.has(mk))return;chickenOrderSubbed.add(mk);
    c.doc("poultry_order_"+mk).onSnapshot(snap=>{const o=(snap.data()&&snap.data().orders)||{};Object.keys(chickenOrders).forEach(k=>{if(ymOfKey(k)===mk&&!(k in o))delete chickenOrders[k];});Object.assign(chickenOrders,o);refreshPoultryPanels();},err=>console.warn("order snapshot",err));
  });
}
function initChicken(){subscribeDough();subscribeStock();subscribeChickenOrders();renderChickenStaff();}
const ocTime=ms=>{if(!ms)return"";const d=new Date(ms);return `${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;};
const ocDeliverLine=(del,uses)=>`<b>${CC.mdw(del)}</b> 到貨醃製，供 <b>${uses.map(CC.mdw).join("、")}</b> 炸烤使用`;
const ocNeed=(o,lab)=>`<div class="oc-need">${CC.PARTS3.map(p=>`<span><i>${CC.PART_NAME[p]} ${lab}</i><b class="oc-c-${p}">${o[p]}<small>隻</small></b></span>`).join("")}</div>`;
// 已訂購的單實際叫貨隻數(公斤換算；存檔時已記下就用存的)
function ocOrderPcs(o,ctx){const kg=o.orderKg||{},r={};CC.PARTS3.forEach(p=>r[p]=(o.kgPieces&&o.kgPieces[p]!=null)?o.kgPieces[p]:CC.kgToPieces(kg[p],p,ctx));return r;}
// 已訂購的單：展開看每天需求、扣剩餘、要訂、實際叫貨(公斤與換算隻數)
function ocOrderDetail(o,ctx){
  const uses=(o.useDays||[]).slice().sort(),pd=o.perDay||{},ds=o.deductStock,kg=o.orderKg||{},net=o.totalPieces||null;
  const pcs={};CC.PARTS3.forEach(p=>pcs[p]=(o.kgPieces&&o.kgPieces[p]!=null)?o.kgPieces[p]:CC.kgToPieces(kg[p],p,ctx));
  const sum={};CC.PARTS3.forEach(p=>sum[p]=uses.reduce((t,u)=>t+(Number((pd[u]||{})[p])||0),0));
  const sd=ds&&ds.date?CC.mdw(ds.date):"";
  const cells=(f)=>CC.PARTS3.map(p=>`<td>${f(p)}</td>`).join("");
  return `<details class="oc-how"><summary>看訂購內容</summary>
    <table class="oc-tbl"><thead><tr><th></th><th>腿(隻)</th><th>排(隻)</th><th>翅(隻)</th></tr></thead><tbody>
      ${uses.map(u=>`<tr><td>${CC.mdw(u)} 需求</td>${cells(p=>(pd[u]||{})[p]!=null?pd[u][p]:"—")}</tr>`).join("")}
      ${uses.length>1?`<tr><td>合計需求</td>${cells(p=>sum[p])}</tr>`:""}
      <tr><td>扣剩餘<small>${ds?(sd?`${sd} 打烊剩餘`:"已扣剩餘"):"沒有扣剩餘"}</small></td>${cells(p=>ds?"−"+(ds[p]||0):"—")}</tr>
      ${net?`<tr><td>要訂(隻)</td>${cells(p=>net[p])}</tr>`:""}
      <tr class="sum"><td>實際叫貨<small>公斤換算(無條件捨去)</small></td>${cells(p=>`${kg[p]||0} 公斤<small>≈ ${pcs[p]} 隻</small>`)}</tr>
    </tbody></table></details>`;
}
// 預覽卡片：每個使用日的預估依據
function ocPreviewDetail(pl){
  return `<details class="oc-how"><summary>看怎麼來的</summary>
    <table class="oc-tbl"><thead><tr><th></th><th>腿(隻)</th><th>排(隻)</th><th>翅(隻)</th></tr></thead><tbody>
      ${pl.uses.map(u=>{const p=pl.preds[u],r=pl.perDay[u];const why=CC.predWhy(p);return `<tr><td>${CC.mdw(u)} ${p.group||""}<small>${why}</small></td>${CC.PARTS3.map(x=>`<td>${r[x]}</td>`).join("")}</tr>`;}).join("")}
      ${pl.uses.length>1?`<tr class="sum"><td>合計預估(隻)</td>${CC.PARTS3.map(x=>`<td>${pl.sum[x]}</td>`).join("")}</tr>`:""}
    </tbody></table></details>`;
}
// 近 2 個可下單日：今天(可送出／已訂購／休市)＋之後的下單日(預覽或已訂購)
function chickenCards(){
  const ctx=chickenCtx(),T=ctx.today,sup=chickenDefSup(),off=ctx.off,cards=[];
  const ord=chickenOrders[T];
  if(ord)cards.push({k:T,type:"locked",order:ord,today:true});
  else if(CC.isTempOff(T,off))cards.push({k:T,type:"stop",off:CC.isTempOff(T,off),sup,today:true});
  else{const plan=CC.orderPlan(T,off,ctx);if(plan)cards.push({k:T,type:"today",plan,sup,today:true});}
  for(let i=1;i<=14&&cards.length<2;i++){const k=CC.addDays(T,i);
    if(chickenOrders[k]){cards.push({k,type:"locked",order:chickenOrders[k]});continue;}
    const plan=CC.orderPlan(k,off,ctx);if(plan)cards.push({k,type:"preview",plan,sup});}
  return{cards,ctx};
}
function renderChickenStaff(){
  const box=byId("chickenOrderList");if(!box||!CC||!chickenCfg)return;
  const {cards,ctx}=chickenCards();
  if(!cards.length){box.innerHTML=`<div class="empty-state">近兩週沒有可下單日。</div>`;return;}
  box.innerHTML=cards.map(c=>{
    const title=`${CC.mdw(c.k)} ${c.today?"今天下單":"下次下單"}`;
    if(c.type==="stop")return `<div class="oc-card"><div class="oc-h"><span class="oc-day">${CC.mdw(c.k)}</span><span class="oc-pill stop">🚚 休市</span></div>
      <div class="oc-stopbox">${c.sup.name}今天休市${c.off.note?`(${c.off.note})`:""}。<br><b>今天請聯絡管理者訂購。</b></div></div>`;
    if(c.type==="locked"){const o=c.order,by=o.orderedBy,staff=by&&by.via==="staff",kg=o.orderKg||{};
      const lock=o.status!=="ordered"?`🔒 後台有尚未確認的訂購單，請洽管理者。`:staff?`🔒 <b>${by.name||"員工"}</b> ${ocTime(o.orderedAt)} 已送出訂購<br>如需修改，請洽管理者。`:`🔒 已由<b>${(()=>{const n=whoS(by&&by.name)||"系統";return n==="系統"?n:n+"(後台)";})()}</b>訂購${o.orderedAt?`(${ocTime(o.orderedAt)})`:""}`;
      return `<div class="oc-card"><div class="oc-h"><span class="oc-day">${title}</span><span class="oc-pill done">已訂購</span></div>
        <div class="oc-sub">${o.supplierName||""}<br>${ocDeliverLine(o.deliveryDay,o.useDays||[])}</div>
        ${ocNeed(ocOrderPcs(o,ctx),"已訂")}
        ${ocOrderDetail(o,ctx)}
        <div class="oc-lab">實際訂購(公斤)</div>
        <div class="oc-kg">${CC.PARTS3.map(p=>`<label><span>${{leg:"🍗",fil:"🥩",wing:"🪽"}[p]} ${CC.partLabel(p,ctx)}</span><div class="oc-kgv">${kg[p]||0}</div><small>≈ ${ocOrderPcs(o,ctx)[p]} 隻</small></label>`).join("")}</div>
        <div class="oc-lock">${lock}</div></div>`;}
    const pl=c.plan;
    if(c.type==="preview")return `<div class="oc-card"><div class="oc-h"><span class="oc-day">${title}</span><span class="oc-pill pre">預覽</span></div>
      <div class="oc-sub">${c.sup.name}<br>${ocDeliverLine(pl.del,pl.uses)}</div>${ocNeed(pl.sum,"預估")}
      ${ocPreviewDetail(pl)}
      <div class="oc-note">下單當天才能送出(會扣當天最新的打烊剩餘)。</div></div>`;
    // 今天：可送出
    const kg=chickenKgEdit[c.k]||pl.kg, sd=pl.stock?CC.mdw(pl.stock.date):"";
    const rows=pl.uses.map(u=>{const p=pl.preds[u],r=pl.perDay[u];const why=CC.predWhy(p);
      // 上次同日型的實際叫貨(只顯示參考)
      const last=CC.lastSameType(u,ctx),lv=last&&last.actual;
      const lastRow=lv?`<tr class="oc-last"><td>參考：上次 ${CC.mdw(last.date)} 炸烤的實際叫貨</td>${CC.PARTS3.map(x=>`<td>${lv[x]}</td>`).join("")}</tr>`:"";
      return `<tr><td>${CC.mdw(u)} ${p.group||""}<small>${why}</small></td>${CC.PARTS3.map(x=>`<td>${r[x]}</td>`).join("")}</tr>${lastRow}`;}).join("");
    return `<div class="oc-card" data-od="${c.k}"><div class="oc-h"><span class="oc-day">${title}</span><span class="oc-pill wait">待訂購</span></div>
      <div class="oc-sub">${c.sup.name}<br>${ocDeliverLine(pl.del,pl.uses)}</div>${ocNeed(pl.net,"要訂")}
      <details class="oc-how"><summary>看怎麼來的</summary>
        <table class="oc-tbl"><thead><tr><th></th><th>腿(隻)</th><th>排(隻)</th><th>翅(隻)</th></tr></thead><tbody>${rows}
          ${pl.uses.length>1?`<tr><td>合計需求</td>${CC.PARTS3.map(x=>`<td>${pl.sum[x]}</td>`).join("")}</tr>`:""}
          <tr><td>扣剩餘<small>${pl.stock?`${sd} 打烊剩餘`:"沒有可扣的紀錄，不扣"}</small></td>${CC.PARTS3.map(x=>`<td>${pl.stock?"−"+pl.stock[x]:"—"}</td>`).join("")}</tr>
          <tr class="sum"><td>要訂(隻)</td>${CC.PARTS3.map(x=>`<td>${pl.net[x]}</td>`).join("")}</tr></tbody></table>
        <div class="oc-note">公斤＝隻數 × 每支克數 ÷ 1000，四捨五入；可依實際叫貨調整下方公斤。</div></details>
      ${pl.stock?"":`<div class="oc-stopbox">⚠ ${CC.stockNoneMsg(pl.stockInfo)}${pl.stockInfo&&pl.stockInfo.status==="needToday"?"":"<br>請確認店內實際剩餘再調整公斤。"}</div>`}
      <div class="oc-lab">實際訂購(公斤)・只要改這裡</div>
      <div class="oc-kg">${CC.PARTS3.map(p=>`<label><span>${{leg:"🍗",fil:"🥩",wing:"🪽"}[p]} ${CC.partLabel(p,ctx)}</span><input type="number" inputmode="numeric" min="0" data-kg="${p}" value="${kg[p]}"><small data-pcs="${p}"></small></label>`).join("")}</div>
      <button class="oc-btn" data-submit="${c.k}">確認送出訂購</button></div>`;
  }).join("");
  // 今天的卡片：公斤即時換算隻數；送出
  const card=box.querySelector(".oc-card[data-od]");
  if(card){const od=card.dataset.od,pl=cards.find(c=>c.k===od).plan;
    // 只有員工實際改過公斤才記住(資料還在載入時的預設值不記，之後會自動更新成正確建議量)
    const sync=(edited)=>{const kg={};card.querySelectorAll("input[data-kg]").forEach(i=>{kg[i.dataset.kg]=Math.max(0,Math.floor(Number(i.value)||0));});if(edited)chickenKgEdit[od]=kg;
      CC.PARTS3.forEach(p=>{const pcs=CC.kgToPieces(kg[p],p,ctx),d=pcs-pl.net[p];card.querySelector(`[data-pcs="${p}"]`).innerHTML=`≈ ${pcs} 隻${d<0?`<em>比需求少 ${-d}</em>`:d>0?`<em class="more">比需求多 ${d}</em>`:""}`;});};
    card.querySelectorAll("input[data-kg]").forEach(i=>i.oninput=()=>sync(true));sync(false);
    card.querySelector("[data-submit]").onclick=()=>submitChickenOrder(od,pl);}
}
// 送出：再確認一次這天還沒有訂購單(避免和後台同時下單)，寫入訂購單＋各使用日紀錄，並記錄訂購人
async function submitChickenOrder(od,pl){
  if(chickenSubmitting)return;
  const c=stockCol();if(!c){toast("尚未連線，請確認網路後再送出。","error");return;}
  const e=staffEmployeeId&&employee(staffEmployeeId);if(!e)return;
  const ctx=chickenCtx(),sup=chickenDefSup(),kg=chickenKgEdit[od]||pl.kg;   // 沒改過＝系統建議公斤
  if(CC.PARTS3.every(p=>!kg[p])){toast("公斤數都是 0，請確認後再送出。","error");return;}
  const msg=`確定送出 ${CC.mdw(od)} 的雞肉訂購？\n\n${sup.name}・${CC.mdw(pl.del)} 到貨\n${CC.PARTS3.map(p=>`${CC.partLabel(p,ctx)} ${kg[p]} 公斤`).join("、")}\n\n送出後不能修改，如需修改請洽管理者。`;
  if(!confirm(msg))return;
  chickenSubmitting=true;
  const ym=ymOfKey(od),ref=c.doc("poultry_order_"+ym);
  try{
    if(ref.get){const snap=await ref.get();const ex=snap.data()&&snap.data().orders&&snap.data().orders[od];if(ex){chickenOrders[od]=ex;toast("這天已經有人訂購了。","error");renderChickenStaff();return;}}
    const now=Date.now(),kgPieces={};CC.PARTS3.forEach(p=>kgPieces[p]=CC.kgToPieces(kg[p],p,ctx));
    const order={supplier:sup.id,supplierName:sup.name,orderDay:od,deliveryDay:pl.del,useDays:pl.uses.slice(),perDay:pl.perDay,deductStock:pl.stock?{leg:pl.stock.leg,fil:pl.stock.fil,wing:pl.stock.wing,date:pl.stock.date}:null,totalPieces:pl.net,orderKg:kg,kgPieces,status:"ordered",createdAt:now,updatedAt:now,orderedAt:now,orderedBy:{id:e.id,name:e.name,via:"staff"}};
    const writes=[ref.set({orders:{[od]:order},updatedAt:now},{merge:true})];
    const byYm={};pl.uses.forEach(u=>{(byYm[ymOfKey(u)]=byYm[ymOfKey(u)]||{})[u]={order:pl.perDay[u],orderKg:kg,supplyRef:{ym,od}};});
    Object.keys(byYm).forEach(m=>writes.push(c.doc("poultry_"+m).set({days:byYm[m],updatedAt:now},{merge:true})));
    await Promise.all(writes);
    chickenOrders[od]=order;delete chickenKgEdit[od];toast("🛒 已送出訂購","success");renderChickenStaff();
  }catch(err){console.error(err);toast("送出失敗："+(err&&err.message||err),"error");}
  finally{chickenSubmitting=false;}
}
document.addEventListener("DOMContentLoaded",()=>{
  applyStaffBranding();
  byId("staffLoginBtn").onclick=login;
  byId("staffNoInput").addEventListener("keydown",e=>{if(e.key==="Enter")login()});
  byId("staffPinInput")?.addEventListener("keydown",e=>{if(e.key==="Enter")login()});
  byId("staffLogoutBtn").onclick=logout;
  byId("addAllCalBtn").onclick=addAllToCalendar;
  document.querySelectorAll(".staff-tab").forEach(b=>b.onclick=()=>{document.querySelectorAll(".staff-tab,.staff-tab-panel").forEach(x=>x.classList.remove("active"));b.classList.add("active");byId(b.dataset.staffTab+"Panel").classList.add("active");if(b.dataset.staffTab==="stock")enterStockTab();if(b.dataset.staffTab==="dough")initDough();if(b.dataset.staffTab==="chicken")initChicken();});
  byId("stockChickenBtn")?.addEventListener("click",()=>saveStockPart("chicken"));
  byId("stockDoughBtn")?.addEventListener("click",()=>saveStockPart("dough"));
  // 我的班表：列表／月曆切換、月份切換、當天明細小卡
  document.querySelectorAll("#myViewTabs .seg-btn").forEach(b=>b.onclick=()=>setMyView(b.dataset.myview));
  byId("myPrevMonthBtn")?.addEventListener("click",()=>{myCalendarDate.setMonth(myCalendarDate.getMonth()-1);renderMyCalendar()});
  byId("myNextMonthBtn")?.addEventListener("click",()=>{myCalendarDate.setMonth(myCalendarDate.getMonth()+1);renderMyCalendar()});
  byId("myDaySheetClose")?.addEventListener("click",closeMyDaySheet);
  byId("myDaySheetBackdrop")?.addEventListener("click",e=>{if(e.target.id==="myDaySheetBackdrop")closeMyDaySheet()});
  byId("availabilityStart").innerHTML=timeOptions("16:00");
  byId("availabilityEnd").innerHTML=timeOptions("22:00");
  byId("availabilityStart2").innerHTML=timeOptions("17:00");
  byId("availabilityEnd2").innerHTML=timeOptions("22:00");
  byId("availabilitySeg2Toggle").addEventListener("change",e=>byId("availabilitySeg2Row").classList.toggle("hidden",!e.target.checked));
  byId("saveAvailabilityBtn").onclick=saveSelectedDay;
  // 逐日編輯小卡：關閉鈕與點背景關閉
  byId("daySheetClose")?.addEventListener("click",closeDaySheet);
  byId("daySheetBackdrop")?.addEventListener("click",e=>{if(e.target.id==="daySheetBackdrop")closeDaySheet()});
  byId("staffPrevMonthBtn").onclick=()=>{calendarDate.setMonth(calendarDate.getMonth()-1);renderAvailabilityCalendar()};
  byId("staffNextMonthBtn").onclick=()=>{calendarDate.setMonth(calendarDate.getMonth()+1);renderAvailabilityCalendar()};
  renderQuickWeekDays();
  // 中文／越南文切換：寫死的文字由 I18N.applyStatic 換；動態內容重畫一次
  if(window.I18N){
    I18N.applyStatic();
    byId("langBtn")?.addEventListener("click",()=>I18N.setLang(I18N.lang==="vi"?"zh":"vi"));
    I18N.onChange(()=>{
      const sb=byId("syncStatus");if(sb&&sb.dataset.st)updateSyncStatus(sb.dataset.st);
      document.querySelectorAll("#quickWeekDays .qw-day").forEach(b=>{const d=Number(b.dataset.d);b.textContent=isVi()?I18N.DOW_VI[d]:"日一二三四五六"[d];});
      const le=byId("staffLoginError");if(le)le.textContent="";
      if(staffEmployeeId&&data){renderStaff();renderStockToday();renderStockCards();if(selectedAvailabilityDate&&!byId("daySheetBackdrop")?.classList.contains("hidden"))loadSelectedDay();}
    });
  }
  byId("quickWeekStart").innerHTML=timeOptions(bizStart());
  byId("quickWeekEnd").innerHTML=timeOptions(bizEnd());
  byId("quickWeekStart2").innerHTML=timeOptions("17:00");
  byId("quickWeekEnd2").innerHTML=timeOptions(bizEnd());
  byId("quickWeekSeg2Toggle").addEventListener("change",e=>{byId("quickWeekSeg2Row").classList.toggle("hidden",!e.target.checked);updateQuickWeekPreview()});
  ["quickWeekStart","quickWeekEnd","quickWeekStart2","quickWeekEnd2"].forEach(id=>byId(id)?.addEventListener("change",updateQuickWeekPreview));
  byId("quickDayYes").onclick=()=>quickDaySet("yes");
  byId("quickDayNo").onclick=()=>quickDaySet("no");
  byId("quickWeekAvailable").onclick=()=>quickWeekApply("available");
  byId("quickWeekUnavailable").onclick=()=>quickWeekApply("unavailable");
  // 讀取雲端資料(未設定 Firebase 時退回本機)
  Cloud.init((d)=>{
    data=d||null;
    applyStaffBranding();
    if(!data)byId("staffLoginError").textContent="尚未有資料，如有疑問請洽主管。";
    if(staffEmployeeId&&data)renderStaff();
  },updateSyncStatus,msg=>toast(msg,"error"));
});
window.selectAvailabilityDate=selectAvailabilityDate;
window.selectMyDay=selectMyDay;
