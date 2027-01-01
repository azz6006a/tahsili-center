"use strict";
const m=document.getElementById("m"),L=["أ","ب","ج","د"];
let groups=null,cache={};
const load=()=>{try{return JSON.parse(localStorage.getItem("th"))||{}}catch(e){return {}}};
let mem=load();const save=()=>{try{localStorage.setItem("th",JSON.stringify(mem))}catch(e){}};
function el(t,cls,text,parent=m){const e=document.createElement(t);if(cls)e.className=cls;if(text!=null)e.textContent=text;parent.appendChild(e);return e}
function link(href,text,cls="b",p=m){const a=el("a",cls,text,p);a.href=href;return a}
// النصوص الرياضية (أرقام وحروف لاتينية) تُعرض من اليسار لليمين داخل النص العربي
function tx(t,cls,s,parent=m){const e=el(t,cls,null,parent);String(s).split(/([^\u0600-\u06FF]*[A-Za-z0-9][^\u0600-\u06FF]*)/).forEach((x,i)=>{if(!x)return;if(i%2){const sp=x.match(/^\s*/)[0],ep=x.match(/\s*$/)[0];if(sp)e.append(sp);const b=document.createElement("bdi");b.dir="ltr";b.textContent=x.trim();e.append(b);if(ep&&ep!==x)e.append(ep)}else e.append(x)});return e}
// رسمة السؤال (اختيارية): q.img مسار الصورة وq.alt وصفها
function pic(q,p){if(!q.img)return;const e=el("img","pic",null,p);e.src=q.img;e.alt=q.alt||"رسمة السؤال"}
// q.pic (1 = حروف A B C D، و2 = حروف أ ب ج د): السؤال وخياراته كلها داخل الصورة بالحروف A B C D، فلا يُخلط ترتيبها ويُستخدم النص وصفًا للصورة فقط
const AB=["A","B","C","D"],lab=(q,k)=>(q.pic===1?AB:L)[k],order4=q=>q.pic?[0,1,2,3]:mix([0,1,2,3]);
function ask(q,p,pre=""){if(!q.pic){tx("p","",pre+q.q,p);return pic(q,p)}if(pre)el("p","",pre,p);pic(q,p);p.lastChild.classList.add("full")}
function opts(q,p){return q.pic?el("div",q.pic===2?"abcd ar":"abcd",null,p):p}
function opt(parent,k,text,cls,q){if(q&&q.pic){const b=el("button",cls||"",lab(q,k),parent);b.setAttribute("aria-label","الخيار "+lab(q,k));return b}const b=el("button",cls||"",null,parent);el("b","",L[k]+") ",b);tx("span","",text,b);return b}
async function getG(g){if(!cache[g.group]){const r=await fetch("data/"+g.file+"?v="+g.group+"-"+g.count+"-t");if(!r.ok)throw Error();cache[g.group]=await r.json()}return cache[g.group]}
// كل مادة لها مجموعاتها: g.d المادة، وg.n رقم المجموعة داخل المادة
const SUBJ=["الرياضيات","الفيزياء","الكيمياء","الأحياء"];
// g.sec==="leaks": مجموعات «قسم التسريبات»، ترقيمها مستقل ولا تظهر مع مجموعات المواد
const LK="قسم التسريبات",inSec=sec=>groups.filter(g=>(g.sec||"")===sec);
const bySubj=(d,sec="")=>inSec(sec).filter(g=>g.d===d).sort((a,b)=>a.n-b.n);
const label=g=>(g.sec?LK+" · ":"")+g.d+" · المجموعة "+g.n;
const subjHash=g=>(g.sec?"l/":"s/")+SUBJ.indexOf(g.d);
const nq=n=>n+(n%100>2&&n%100<11?" أسئلة":n%100>10?" سؤالًا":" سؤال");
// علامة «تم الحل»: mem["k"+رقم الملف] = عدد أسئلة المجموعة وقت التعليم، و0 = أرجعها الطالب بنفسه.
// إن زادت أسئلة المجموعة بعد التعليم رجعت إلى «لم يتم الحل» حتى لا تفوته الأسئلة الجديدة.
const nSol=g=>Math.min(g.count,Object.keys(mem["s"+g.group]||{}).length);
const isDone=g=>{const k=mem["k"+g.group];return k!=null?k>0&&k>=g.count:nSol(g)>=g.count};
const mark=(g,on)=>{mem["k"+g.group]=on?g.count:0;save()};
// نقل تقدم الطالب مرة واحدة من الترتيب القديم (مواد مختلطة) إلى مجموعات المواد، بحسب معرّف السؤال
async function migrate(){if(mem.v>=2)return migrate3();const A={},S={},had=Object.keys(mem).some(k=>/^[ds]\d+$/.test(k));
if(had){const Qs=await Promise.all(groups.map(getG));
Object.keys(mem).forEach(k=>{if(/^d\d+$/.test(k))Object.assign(A,mem[k]);if(/^s\d+$/.test(k))Object.assign(S,mem[k])});
Object.keys(mem).forEach(k=>{if(/^[dspf]\d+$/.test(k))delete mem[k]});
groups.forEach((g,j)=>{const d={},s={};Qs[j].forEach(q=>{if(A[q.id]!=null)d[q.id]=A[q.id];if(S[q.id])s[q.id]=1});
if(Object.keys(d).length){mem["d"+g.group]=d;mem["s"+g.group]=s}if(Qs[j].every(q=>s[q.id]))mem["f"+g.group]=1})}
delete mem.saved;mem.v=3;save()}
// نقل تقدم الطالب مرة واحدة عند فصل أسئلة التسريبات (ts-) عن مجموعات المواد
// [المجموعة القديمة، مجموعة التسريبات، عدد أسئلة التسريبات قبل النقل، وبعده، موضع أول سؤال منقول في القديمة]
// الأعداد ثابتة وقت النقل (2027-01-01) حتى يصح النقل ولو زادت المجموعات لاحقًا
const MOVES=[[71,123,43,50,43],[122,124,4,43,11],[78,125,32,50,21],[78,127,0,11,39],[88,126,17,51,16]],LEFT={71:43,122:11,78:21,88:16};
async function migrate3(){if(mem.v===3)return;
if(MOVES.some(([a,b])=>[a,b].some(n=>["d","s","k","p"].some(c=>mem[c+n]!=null)))){
const of=n=>groups.find(g=>g.group===n),Qs=await Promise.all(MOVES.map(([,b])=>getG(of(b))));
const was=(n,c)=>{const k=mem["k"+n];return k!=null?k>0&&k>=c:Object.keys(mem["s"+n]||{}).length>=c};
const src=Object.fromEntries(MOVES.map(([a])=>[a,was(a,50)])),last=mem.last,pos=mem["p"+last];
MOVES.forEach(([a,b,n0,n1,at],j)=>{const moved=Qs[j].slice(n0,n1),sa=mem["s"+a]||{},done=(src[a]||moved.every(q=>sa[q.id]))&&(!n0||was(b,n0));
moved.forEach((q,i)=>{["d","s"].forEach(c=>{const o=mem[c+a];if(o&&o[q.id]!=null){(mem[c+b]=mem[c+b]||{})[q.id]=o[q.id];delete o[q.id]}});
// كان واقفًا عند سؤال انتقل: يكمل من مكانه الجديد
if(last===a&&pos===at+i){mem.last=b;mem["p"+b]=n0+i}});
if(done)mem["k"+b]=n1});
Object.keys(src).forEach(a=>{const c=LEFT[a];if(mem["k"+a]>c)mem["k"+a]=c;if(mem["p"+a]>=c)delete mem["p"+a]})}
delete mem.saved;mem.v=3;save()}
const all=async()=>(await Promise.all(groups.map(getG))).flat();
function mix(a){a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
function home(){const total=groups.reduce((a,g)=>a+g.count,0);
if(!groups.length){el("p","","الموقع قيد التجهيز. ستظهر الأسئلة قريبًا.");return}
el("p","","منصة تدريبية مجانية للاستعداد لاختبار التحصيلي: رياضيات، فيزياء، كيمياء، أحياء. سؤال في كل شاشة، ولا تنتقل للتالي إلا بعد الإجابة الصحيحة.");
el("p","s","إجمالي الأسئلة: "+total+" · تُحفظ نتائجك على هذا الجهاز فقط. إن لاحظت خطأ فتحقق من مرجعك.");
if(mem.saved){const g=groups.find(x=>x.group===mem.saved.g);if(g)el("p","key","💾 تم الحفظ. بترجع للسؤال "+mem.saved.q+" في "+label(g)+".");delete mem.saved;save()}
const cur=groups.find(g=>g.group===mem.last&&mem["p"+g.group]!=null);
if(cur&&!isDone(cur))link("#g/"+cur.group,"أكمل "+label(cur)+" من السؤال "+(mem["p"+cur.group]+1),"b p");
el("h3","","اختر المادة");subs("");
const K=inSec("leaks");if(K.length){el("h3","",LK);const a=link("#l",null,"sub wide"),k=K.filter(isDone).length;
el("span","ic","🗂️",a).setAttribute("aria-hidden","true");el("b","",LK,a);el("span","s",nq(K.reduce((x,g)=>x+g.count,0))+" من ملفات التسريبات، مستقلة عن أسئلة الكتب",a);bar(k,K.length,a);el("span","s","تم حل "+k+" من "+K.length,a)}}
// بطاقات المواد: في الرئيسية وفي «قسم التسريبات»
function subs(sec){const box=el("div","subs");
SUBJ.forEach((d,j)=>{const gs=bySubj(d,sec);if(!gs.length)return;const a=link((sec?"#l/":"#s/")+j,null,"sub",box),k=gs.filter(isDone).length;
el("span","ic",ICON[j],a).setAttribute("aria-hidden","true");el("b","",d,a);el("span","s",nq(gs.reduce((x,g)=>x+g.count,0)),a);bar(k,gs.length,a);el("span","s","تم حل "+k+" من "+gs.length,a)})}
function leaks(){if(!inSec("leaks").length)return home();el("h2","","🗂️ "+LK);el("p","s","أسئلة ملفات التسريبات لحالها، مستقلة عن أسئلة الكتب. اختر المادة.");subs("leaks");link("#home","الرئيسية")}
const ICON=["📐","⚡","🧪","🧬"];
function bar(v,max,p){const b=el("span","bar",null,p);el("i","",null,b).style.width=v/max*100+"%"}
// صفحة المادة: قائمتان، «لم يتم الحل» و«تم الحل»
let tab=0;
function subject(j,sec=""){const d=SUBJ[j],gs=d?bySubj(d,sec):[];if(!gs.length)return home();let last=null;tab=0;
const draw=()=>{const y=scrollY;m.textContent="";el("h2","",ICON[j]+" "+(sec?LK+" · ":"")+d);const L2=[gs.filter(g=>!isDone(g)),gs.filter(isDone)];
const sg=el("div","seg");["لم يتم الحل","تم الحل"].forEach((t,i)=>{const b=el("button","",t+" ("+L2[i].length+")",sg);b.setAttribute("aria-pressed",tab===i);b.onclick=()=>{tab=i;last=null;draw()}});
const st=el("div","undo");st.setAttribute("role","status");if(last){const g=last;el("span","","نُقلت المجموعة "+g.n+" إلى «"+(isDone(g)?"تم الحل":"لم يتم الحل")+"»",st);el("button","","تراجع",st).onclick=()=>{mark(g,!isDone(g));last=null;draw()}}
if(!L2[tab].length)el("p","empty",tab?"ما فيه مجموعات هنا بعد. إذا خلصت مجموعة اضغط «تم الحل» وتنتقل إلى هذه القائمة.":"🎉 أنهيت كل مجموعات "+d+(sec?" في "+LK:"")+".");
L2[tab].forEach(g=>{const w=el("div","row"),a=link("#g/"+g.group,null,"go",w),n=nSol(g),k=mem["k"+g.group];el("span","no2",g.n,a);const t=el("span","tt",null,a);el("b","","المجموعة "+g.n,t);
el("span","s",(n?"حللت "+n+" من "+g.count:nq(g.count))+(k>0&&k<g.count?" · أُضيفت أسئلة جديدة":""),t);bar(n,g.count,t);
const b=el("button",tab?"back":"done",tab?"إرجاع":"تم الحل",w);b.setAttribute("aria-label",(tab?"إرجاع المجموعة ":"تم حل المجموعة ")+g.n);b.onclick=()=>{mark(g,!tab);last=g;draw()}});
if(sec)link("#l","كل مواد "+LK);scrollTo(0,y)};draw()}
// لا انتقال قبل اختيار الإجابة الصحيحة
function card(q,first,solved,onPick,p=m){const c=el("div","c",null,p);const h=el("div","s",null,c);el("span","tag",q.d,h);el("span","",q.t,h);ask(q,c);
const ob=opts(q,c),bs=q.o.map((o,i)=>opt(ob,i,o,"",q)),msg=el("p","",null,c);
const wrong=k=>{bs[k].className="no";bs[k].disabled=true;msg.textContent="❌ خطأ، حاول مرة أخرى."};
const right=()=>{bs.forEach(b=>b.disabled=true);bs[q.a].className="ok";msg.textContent="✅ صحيح: "+lab(q,q.a);if(q.e){tx("p","key","💡 "+q.e,c)}};
if(first!=null&&first!==q.a)wrong(first);if(solved)right();
else bs.forEach((b,i)=>b.onclick=()=>{const ok=i===q.a;if(ok)right();else wrong(i);onPick(i,ok)});return c}
async function group(n){const g=groups.find(x=>x.group===n);if(!g)return home();const Q=await getG(g),ans=mem["d"+n]||(mem["d"+n]={}),sol=mem["s"+n]||(mem["s"+n]={});
const ok=q=>sol[q.id];let i=mem["p"+n];if(!(i>=0&&i<Q.length)){i=Q.findIndex(q=>!ok(q));if(i<0)i=0}
const draw=()=>{mem["p"+n]=i;mem.last=n;save();m.textContent="";scrollTo(0,0);el("h2","",label(g));const pr=el("progress");pr.max=Q.length;pr.value=Q.filter(ok).length;const cn=el("div","s","");const upd=()=>{pr.value=Q.filter(ok).length;cn.textContent="السؤال "+(i+1)+" من "+Q.length+" · حللت "+pr.value};upd();
const q=Q[i];let nx;card(q,ans[q.id],ok(q),(k,right)=>{if(ans[q.id]==null)ans[q.id]=k;if(right){sol[q.id]=1;if(nx)nx.disabled=false;upd()}save()});
if(i<Q.length-1){nx=el("button","p","التالي");nx.disabled=!ok(q);nx.onclick=()=>{i++;draw()}}
else el("button","p","إنهاء وعرض النتيجة").onclick=()=>{const j=Q.findIndex(q=>!ok(q));if(j<0)return result(g,Q,ans);alert("بقي "+Q.filter(q=>!ok(q)).length+" سؤالًا بلا حل. سننتقل إلى أولها.");i=j;draw()};
if(i>0)el("button","","السابق").onclick=()=>{i--;draw()};
el("button","","💾 حفظ والخروج").onclick=()=>{mem.saved={g:n,q:i+1};save();location.hash="home"};
const dn=isDone(g);el("button",dn?"":"done",dn?"↩️ إرجاع إلى «لم يتم الحل»":"✓ تم الحل").onclick=()=>{mark(g,!dn);location.hash=subjHash(g)};
el("button","","إعادة هذه المجموعة من البداية").onclick=()=>{if(!confirm("تمسح إجاباتك في هذه المجموعة؟"))return;[ans,sol].forEach(o=>Object.keys(o).forEach(k=>delete o[k]));delete mem["k"+n];save();i=0;draw()}};draw()}
function result(g,Q,ans){const n=g.group;m.textContent="";mem["f"+n]=1;delete mem["p"+n];mark(g,1);const ok=Q.filter(q=>ans[q.id]===q.a);
el("h2","","✅ أنهيت "+label(g));el("p","","الصحيح من أول محاولة: "+ok.length+" من "+Q.length+" ("+Math.round(ok.length/Q.length*100)+"%)");
const t=el("table");const by={};Q.forEach(q=>{by[q.d]=by[q.d]||[0,0];by[q.d][1]++;if(ans[q.id]===q.a)by[q.d][0]++});
Object.entries(by).forEach(([k,v])=>{const r=el("tr","",null,t);el("td","",k,r);el("td","",v[0]+" / "+v[1],r)});
const rest=bySubj(g.d,g.sec).filter(x=>!isDone(x)),ng=rest.find(x=>x.n>g.n)||rest[0];if(ng)link("#g/"+ng.group,"التالي: "+label(ng),"b p");else el("p","s","لا توجد مجموعة جديدة في هذه المادة الآن. تابعنا، تنضاف أسئلة جديدة باستمرار.");
link("#"+subjHash(g),"كل مجموعات "+g.d+(g.sec?" في "+LK:""));link("#review","مراجعة الأخطاء");link("#home","الرئيسية")}
async function review(){const Q=await all();if(location.hash!=="#review")return;m.textContent="";el("h2","","مراجعة أخطائك");let n=0;
for(const g of groups){const a=mem["d"+g.group];if(!a)continue;for(const q of await getG(g))if(a[q.id]!=null&&a[q.id]!==q.a){n++;
const c=card(q,a[q.id],true);el("button","","أعد المحاولة",c).onclick=()=>{const x=document.createElement("div");c.replaceWith(x);card(q,null,false,()=>{},x)}}}
if(!n)el("p","","لا توجد أخطاء مسجلة على هذا الجهاز.")}
// اختبار: 50 سؤالًا عشوائيًّا بخيارات مخلوطة، النتيجة في النهاية
async function exam(){const Q=await all();if(location.hash!=="#exam")return;const byId=Object.fromEntries(Q.map(q=>[q.id,q]));
const N0=Math.min(50,Q.length);
const start=()=>{mem.t={i:0,ans:[],items:mix(Q).slice(0,N0).map(q=>[q.id,order4(q)])};save();draw()};
const draw=()=>{m.textContent="";scrollTo(0,0);const t=mem.t,N=t.items.length;
if(t.i>=N){el("h2","","نتيجة الاختبار");let ok=0;const by={};t.items.forEach(([id],j)=>{const q=byId[id];by[q.d]=by[q.d]||[0,0];by[q.d][1]++;if(t.ans[j]===q.a){ok++;by[q.d][0]++}});
el("h3","","درجتك: "+ok+" من "+N+" ("+Math.round(ok/N*100)+"%)");const tb=el("table");Object.entries(by).forEach(([k,v])=>{const r=el("tr","",null,tb);el("td","",k,r);el("td","",v[0]+" / "+v[1],r)});
el("h3","","الإجابات");t.items.forEach(([id,order],j)=>{const q=byId[id],c=el("div","c");ask(q,c,(j+1)+". ");const ob=opts(q,c);order.forEach((orig,k)=>opt(ob,k,q.o[orig],orig===q.a?"ok":orig===t.ans[j]?"no":"",q).disabled=true)});
el("button","p","اختبار جديد").onclick=start;return}
const [id,order]=t.items[t.i],q=byId[id];el("h2","","الاختبار");const pr=el("progress");pr.max=N;pr.value=t.i;el("div","s","السؤال "+(t.i+1)+" من "+N);
const c=el("div","c");ask(q,c);let sel=null;const ob=opts(q,c),bs=order.map((orig,k)=>opt(ob,k,q.o[orig],"",q));
const nx=el("button","p",t.i===N-1?"إنهاء وعرض الدرجة":"التالي");nx.disabled=true;
bs.forEach((b,k)=>b.onclick=()=>{sel=order[k];bs.forEach(x=>x.className="");b.className="sel";nx.disabled=false});
nx.onclick=()=>{t.ans[t.i]=sel;t.i++;save();draw()}};
m.textContent="";if(mem.t&&mem.t.i<mem.t.items.length&&mem.t.items.every(([id])=>byId[id])){mem.t.items.forEach(x=>{if(byId[x[0]].pic)x[1]=[0,1,2,3]});return draw()}
el("h2","","الاختبار");el("p","",N0+" سؤالًا عشوائيًّا من كل الأسئلة، والخيارات مخلوطة. لا تظهر الإجابات إلا في النهاية.");el("button","p","ابدأ الاختبار").onclick=start}
async function booklet(){const G=await Promise.all(groups.map(getG));if(location.hash!=="#booklet")return;m.textContent="";
const cv=el("div","cover");el("div","","مركز التحصيلي",cv);el("h2","","ملزمة أسئلة التحصيلي",cv);el("div","",G.flat().length+" سؤالًا مع الإجابة الصحيحة",cv);
el("button","p","طباعة أو حفظ PDF").onclick=()=>print();
G.forEach((Q,j)=>{el("h3","chap",label(groups[j]));const book=el("div","book");Q.forEach((q,i)=>{const c=el("section","bq",null,book),h=el("div","bh",null,c);el("span","num","السؤال "+(i+1),h);if(q.pic){ask(q,c);const r=el("div","o ok","الإجابة: ",c);el("b","",lab(q,q.a),r)}else{tx("p","",q.q,h);pic(q,c);
q.o.forEach((o,k)=>{const r=el("div",k===q.a?"o ok":"o",null,c);el("b","",L[k]+") ",r);tx("span","",o,r);if(k===q.a)el("i",""," ✔",r)})}if(i<Q.length-1)el("div","orn","❖",book).setAttribute("aria-hidden","true")})})}
// المقاطع: v.d المادة، وv.t الموضوع، وv.by القناة. يُقبل رابط مقطع أو قائمة تشغيل
function embed(url){const l=(url.match(/[?&]list=([\w-]+)/)||[])[1],id=(url.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/)||[])[1];
const base="https://www.youtube-nocookie.com/embed/";return id?base+id+(l?"?list="+l:""):l?base+"videoseries?list="+l:null}
async function videos(){let V=[];try{V=await(await fetch("data/videos.json",{cache:"no-store"})).json()}catch(e){}
if(location.hash!=="#videos")return;m.textContent="";el("h2","","شروحات يوتيوب");if(!V.length){el("p","","لا توجد مقاطع بعد.");return}
el("p","s","شروحات مجانية من قنوات على يوتيوب، مرتبة حسب المادة. المقاطع ملك لأصحابها.");
const ds=[...SUBJ,...new Set(V.map(v=>v.d||"عام").filter(d=>!SUBJ.includes(d)))].filter(d=>V.some(v=>(v.d||"عام")===d));
const chips=el("div","chips"),list=el("div");
const show=d=>{[...chips.children].forEach(b=>{const on=b.textContent===d;b.className=on?"p":"";b.setAttribute("aria-pressed",on)});list.textContent="";
V.filter(v=>(v.d||"عام")===d).forEach(v=>{const c=el("div","c",null,list),h=el("div","s",null,c);if(v.t)el("span","tag",v.t,h);if(v.by)el("span","","قناة: "+v.by,h);if(v.len)el("span",""," · "+v.len,h);el("h3","",v.title,c);
const src=embed(v.url);if(src){const b=el("button","p","▶ شغّل هنا",c);b.onclick=()=>{const f=document.createElement("iframe");f.className="v";f.src=src;f.title=v.title;f.allow="encrypted-media; picture-in-picture; fullscreen";f.allowFullscreen=true;f.referrerPolicy="strict-origin-when-cross-origin";b.replaceWith(f)}}
const a=link(v.url,"فتح في يوتيوب","s",c);a.target="_blank";a.rel="noopener"})};
ds.forEach(d=>{el("button","",d,chips).onclick=()=>show(d)});show(ds[0])}
// رفع ملف PDF بدون تسجيل؛ يُحفظ عند Cloudflare ويُعالج يوميًّا الساعة 6 صباحًا
const INBOX="https://tahsili-inbox.tahsili-center.workers.dev/upload";
function upload(){el("h2","","ارفع ملف أسئلة");el("p","","عندك ملف أسئلة تحصيلي؟ ارفعه هنا وبنضيف أسئلته للموقع بعد التحقق منها وحذف المكرر. ما يحتاج إيميل ولا تسجيل.");
el("p","s","ملف PDF فقط، وحجمه حتى 100 ميجا. الأسئلة الجديدة تظهر في الموقع عادة في اليوم التالي.");
const c=el("div","c"),f=el("input","",null,c);f.type="file";f.accept="application/pdf,.pdf";
const note=el("input","",null,c);note.placeholder="ملاحظة (اختياري): اسم الملزمة أو المادة";note.maxLength=200;
const go=el("button","p","رفع الملف",c),pr=el("progress","",null,c),msg=el("p","",null,c);pr.hidden=true;
go.onclick=()=>{const file=f.files[0];if(!file){msg.textContent="اختر ملف PDF أول.";return}
if(!/\.pdf$/i.test(file.name)&&file.type!=="application/pdf"){msg.textContent="الملف لازم يكون PDF.";return}
if(file.size>100*1024*1024){msg.textContent="الملف أكبر من 100 ميجا.";return}
const PART=8*1024*1024,N=Math.max(1,Math.ceil(file.size/PART)),id=[...crypto.getRandomValues(new Uint8Array(8))].map(b=>b.toString(16).padStart(2,"0")).join("");
go.disabled=true;pr.hidden=false;pr.max=file.size;pr.value=0;msg.textContent="جاري الرفع…";
const fail=t=>{go.disabled=false;msg.textContent="❌ "+t};
const send=(k,tries)=>{const chunk=file.slice(k*PART,Math.min(file.size,(k+1)*PART));
const x=new XMLHttpRequest();x.open("POST",INBOX);x.setRequestHeader("Content-Type","application/pdf");
x.setRequestHeader("X-File-Name",encodeURIComponent(file.name));x.setRequestHeader("X-Note",encodeURIComponent(note.value));
x.setRequestHeader("X-Upload-Id",id);x.setRequestHeader("X-Part",String(k));x.setRequestHeader("X-Parts",String(N));x.setRequestHeader("X-Size",String(file.size));
x.upload.onprogress=e=>{if(e.lengthComputable)pr.value=k*PART+e.loaded};
if(N>1)msg.textContent="جاري الرفع… الجزء "+(k+1)+" من "+N;
x.onload=()=>{let r={};try{r=JSON.parse(x.responseText)}catch(e){}
if(x.status===200){if(k+1<N)return send(k+1,0);go.disabled=false;pr.value=file.size;msg.textContent="✅ "+(r.message||"تم استلام الملف");f.value="";note.value=""}
else if(x.status>=500&&tries<2)setTimeout(()=>send(k,tries+1),2000);else fail(r.message||"تعذر الرفع، جرّب مرة ثانية.")};
x.onerror=()=>{if(tries<2)setTimeout(()=>send(k,tries+1),2000);else fail("تعذر الاتصال، تأكد من الإنترنت وجرّب مرة ثانية.")};x.send(chunk)};
send(0,0)}}
async function route(){if(groups===null)return;const h=location.hash.slice(1);m.textContent="";scrollTo(0,0);
const nav=["exam","review","booklet","videos","upload"].includes(h)?h:"home";
document.querySelectorAll("nav a").forEach(a=>a.hash==="#"+nav?a.setAttribute("aria-current","page"):a.removeAttribute("aria-current"));
try{if(h.startsWith("s/"))subject(+h.slice(2));else if(h==="l")leaks();else if(h.startsWith("l/"))subject(+h.slice(2),"leaks");else if(h.startsWith("g/"))await group(+h.slice(2));else if(h==="review")await review();else if(h==="exam")await exam();else if(h==="booklet")await booklet();else if(h==="videos")await videos();else if(h==="upload")upload();else home()}catch(e){m.textContent="تعذر تحميل البيانات. حدّث الصفحة."}}
addEventListener("hashchange",route);
try{navigator.storage&&navigator.storage.persist&&navigator.storage.persist()}catch(e){}
fetch("data/index.json",{cache:"no-store"}).then(r=>r.json()).then(async x=>{groups=x;await migrate();route()}).catch(()=>m.textContent="تعذر تحميل البيانات.");
