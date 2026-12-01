/* Technology Store — editable maintenance landing page, categories, services and indicative prices. */
(() => {
'use strict';
let data=null,loaded=false,busy=false,dirty=false;
const $=id=>document.getElementById(id);
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const validPermission=()=>typeof window.hasPermission==='function'&&window.hasPermission('manage_settings');
const notify=(text,error=false)=>{const box=$('techCatalogNotice');if(box){box.textContent=text;box.classList.toggle('is-error',error);}};
function newId(prefix,arr){let id;do{id=prefix+Math.random().toString(36).slice(2,9);}while(arr.some(x=>x.id===id));return id;}
async function api(url,opts={}){const req=window.adminFetch||window.fetch.bind(window);const res=await req(url,{...opts,cache:'no-store'});let payload={};try{payload=await res.json()}catch(_){}if(!res.ok)throw new Error(payload.message||'حدث خطأ أثناء الاتصال');return payload;}
function move(list,id,offset){const from=list.findIndex(x=>x.id===id);const to=from+offset;if(from<0||to<0||to>=list.length)return;[list[from],list[to]]=[list[to],list[from]];changed();render();}
function changed(){dirty=true;notify('عندك تعديلات غير محفوظة. اضغط «حفظ ونشر» لإظهارها في المتجر.');}
const category=(id)=>data.categories.find(c=>c.id===id);
const service=(id)=>data.services.find(s=>s.id===id);
function renderCategories(){
 const box=$('techCatCategories');
 box.innerHTML=data.categories.map((c,i)=>`<div class="tech-catalog-item" data-kind="category" data-id="${esc(c.id)}">
   <div class="tech-catalog-index"><strong>${i+1}</strong><span>قسم</span></div>
   <label>اسم القسم<input data-field="title" maxlength="80" value="${esc(c.title)}" required></label>
   <label>وصف مختصر<input data-field="description" maxlength="160" value="${esc(c.description)}"></label>
   <label class="tech-catalog-icon-field">رمز القسم<input data-field="icon" maxlength="8" value="${esc(c.icon)}"></label>
   <label class="tech-catalog-check"><input type="checkbox" data-field="enabled" ${c.enabled?'checked':''}> ظاهر</label>
   <div class="tech-catalog-item-actions"><button type="button" data-action="up" title="لأعلى" ${i===0?'disabled':''}>↑</button><button type="button" data-action="down" title="لأسفل" ${i===data.categories.length-1?'disabled':''}>↓</button><button type="button" data-action="remove" class="tech-catalog-danger">حذف</button></div>
 </div>`).join('');
}
function renderServices(){
 const box=$('techCatServices');
 box.innerHTML=data.services.map((s,i)=>`<div class="tech-catalog-item tech-catalog-service" data-kind="service" data-id="${esc(s.id)}">
   <div class="tech-catalog-index"><strong>${i+1}</strong><span>خدمة</span></div>
   <label>اسم الخدمة<input data-field="title" maxlength="100" value="${esc(s.title)}" required></label>
   <label>القسم<select data-field="categoryId">${data.categories.map(c=>`<option value="${esc(c.id)}" ${s.categoryId===c.id?'selected':''}>${esc(c.title)}</option>`).join('')}</select></label>
   <label class="tech-catalog-wide">وصف قصير<input data-field="description" maxlength="220" value="${esc(s.description)}"></label>
   <label>نوع السعر<select data-field="priceType"><option value="quote" ${s.priceType==='quote'?'selected':''}>بعد الفحص</option><option value="from" ${s.priceType==='from'?'selected':''}>يبدأ من (استرشادي)</option><option value="fixed" ${s.priceType==='fixed'?'selected':''}>سعر توضيحي (استرشادي)</option></select></label>
   <label>السعر بالجنيه<input data-field="price" type="number" min="0" max="1000000" step="1" value="${s.price==null?'':esc(s.price)}" placeholder="لا يوجد" ${s.priceType==='quote'?'disabled':''}></label>
   <label class="tech-catalog-check"><input type="checkbox" data-field="enabled" ${s.enabled?'checked':''}> ظاهر</label>
   <div class="tech-catalog-item-actions"><button type="button" data-action="up" title="لأعلى" ${i===0?'disabled':''}>↑</button><button type="button" data-action="down" title="لأسفل" ${i===data.services.length-1?'disabled':''}>↓</button><button type="button" data-action="remove" class="tech-catalog-danger">حذف</button></div>
 </div>`).join('');
}
function render(){if(!data)return;
 [['techCatHeroTitle','heroTitle'],['techCatHeroDescription','heroDescription'],['techCatSectionTitle','sectionTitle'],['techCatSectionDescription','sectionDescription'],['techCatPrimaryCta','primaryCta'],['techCatSecondaryCta','secondaryCta'],['techCatRequestTitle','requestTitle'],['techCatRequestDescription','requestDescription'],['techCatTrackTitle','trackTitle'],['techCatTrackDescription','trackDescription'],['techCatFooterTagline','footerTagline']].forEach(([id,key])=>$(id).value=data[key]||'');
 $('techCatShowPrices').checked=data.showPrices!==false;
 $('techCatShowHeroVisual').checked=data.showHeroVisual!==false;
 $('techCatHighlights').value=Array.isArray(data.highlights)?data.highlights.join('\n'):'';
 $('techCatProcessSteps').value=Array.isArray(data.processSteps)?data.processSteps.join('\n'):'';
 renderCategories();renderServices();
}
async function load(force=false){
 if(!validPermission())return;
 if(loaded&&!force)return;
 notify('جاري تحميل بيانات صفحة الصيانة...');
 try{const response=await api('/api/admin/maintenance/catalog');
    if(!Array.isArray(response.categories)||!Array.isArray(response.services))throw new Error('بيانات الخدمة غير مكتملة');
    data=JSON.parse(JSON.stringify(response));loaded=true;dirty=false;render();notify('جاهز للتعديل. الأسعار غير ملزمة ويتم تأكيدها مع العميل.');
 }catch(err){notify(err.message,true);}
}
function updateField(target){
 if(!data||!target.dataset.field)return;
 const row=target.closest('.tech-catalog-item');if(!row)return;
 const entry=row.dataset.kind==='category'?category(row.dataset.id):service(row.dataset.id);
 if(!entry)return;
 const field=target.dataset.field;
 if(field==='enabled')entry.enabled=target.checked;
 else if(field==='price')entry.price=target.value===''?null:Number(target.value);
 else entry[field]=target.value;
 if(field==='priceType'){
   const priceControl=row.querySelector('[data-field="price"]');priceControl.disabled=entry.priceType==='quote';
   if(entry.priceType==='quote'){entry.price=null;priceControl.value='';}
 }
 changed();
}
function handleAction(event){
 const btn=event.target.closest('button');if(!btn||!data)return;
 if(btn.dataset.catalogAction){
  if(btn.dataset.catalogAction==='add-category'){
    if(data.categories.length>=25)return notify('الحد الأقصى 25 قسمًا.',true);
    data.categories.push({id:newId('cat_',data.categories),title:'قسم جديد',description:'',icon:'🔧',enabled:true});
  }else if(btn.dataset.catalogAction==='add-service'){
    if(data.services.length>=150)return notify('الحد الأقصى 150 خدمة.',true);
    if(!data.categories.length)return notify('أضف قسمًا قبل إضافة الخدمات.',true);
    data.services.push({id:newId('svc_',data.services),categoryId:data.categories[0].id,title:'خدمة جديدة',description:'',priceType:'quote',price:null,enabled:true});
  }
  changed();render();return;
 }
 const row=btn.closest('.tech-catalog-item');if(!row)return;
 const isCat=row.dataset.kind==='category',list=isCat?data.categories:data.services,id=row.dataset.id;
 switch(btn.dataset.action){
  case 'up':return move(list,id,-1);
  case 'down':return move(list,id,1);
  case 'remove':{
   if(isCat&&data.categories.length<=1)return notify('لا يمكن حذف آخر قسم. يمكنك إخفاؤه بدلًا من حذفه.',true);
   const count=isCat?data.services.filter(s=>s.categoryId===id).length:0;
   if(!confirm(isCat?`هل تريد حذف هذا القسم${count?' ومعه '+count+' خدمة مرتبطة به':''}؟ لن يتم تطبيق الحذف إلا بعد الحفظ.`:'حذف الخدمة من الكتالوج؟ الطلبات القديمة لن تُحذف.'))return;
   const i=list.findIndex(x=>x.id===id);if(i>=0)list.splice(i,1);
   if(isCat)data.services=data.services.filter(s=>s.categoryId!==id);
   changed();render();return;
  }
 }
}
async function save(){
 if(!data||busy||!validPermission())return;
 const payload={heroTitle:$('techCatHeroTitle').value,heroDescription:$('techCatHeroDescription').value,
   sectionTitle:$('techCatSectionTitle').value,sectionDescription:$('techCatSectionDescription').value,
   primaryCta:$('techCatPrimaryCta').value,secondaryCta:$('techCatSecondaryCta').value,
   requestTitle:$('techCatRequestTitle').value,requestDescription:$('techCatRequestDescription').value,
   trackTitle:$('techCatTrackTitle').value,trackDescription:$('techCatTrackDescription').value,
   footerTagline:$('techCatFooterTagline').value,showPrices:$('techCatShowPrices').checked,
   showHeroVisual:$('techCatShowHeroVisual').checked,
   highlights:$('techCatHighlights').value.split('\n').map(x=>x.trim()).filter(Boolean).slice(0,3),
   processSteps:$('techCatProcessSteps').value.split('\n').map(x=>x.trim()).filter(Boolean).slice(0,4),
   categories:data.categories,services:data.services};
 if(!payload.categories.length)return notify('يجب وجود قسم واحد على الأقل.',true);
 if(payload.categories.some(c=>!c.title.trim())||payload.services.some(s=>!s.title.trim()))return notify('راجع أسماء الأقسام والخدمات قبل الحفظ.',true);
 if(payload.services.some(s=>s.priceType!=='quote'&&(!Number.isFinite(s.price)||s.price===null||s.price<0)))return notify('اكتب سعرًا استرشاديًا صحيحًا لكل خدمة اخترت لها سعرًا.',true);
 busy=true;const button=$('techCatSave');button.disabled=true;button.textContent='جاري الحفظ...';
 try{const result=await api('/api/admin/maintenance/catalog',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});data=result.catalog;dirty=false;render();notify('✓ تم حفظ الأقسام والخدمات والأسعار بنجاح. افتح المعاينة لرؤية التعديلات.');}
 catch(err){notify(err.message,true);}finally{busy=false;button.disabled=false;button.textContent='حفظ ونشر التعديلات';}
}
function boot(){
 if(!$('tab-maintenance-catalog'))return;
 const before=window.switchTab;
 if(typeof before==='function')window.switchTab=function(name,...args){
   const result=before(name,...args);
   $('tab-maintenance-catalog').style.display=validPermission()?'flex':'none';
   if(name==='maintenance-catalog')load();
   return result;
 };
 $('tab-maintenance-catalog').style.display=validPermission()?'flex':'none';
 $('techCatSave').addEventListener('click',save);
 $('techCatReload').addEventListener('click',()=>{if(dirty&&!confirm('هل تريد تجاهل التعديلات غير المحفوظة؟'))return;load(true);});
 const editor=$('panel-maintenance-catalog');
 editor.addEventListener('click',handleAction);
 editor.addEventListener('input',event=>{
   if(event.target.closest('.tech-catalog-item'))updateField(event.target);
   else if(event.target.matches('input,textarea,select'))changed();
 });
 editor.addEventListener('change',event=>{
   if(!event.target.closest('.tech-catalog-item'))changed();
   if(event.target.closest('.tech-catalog-item')){
     updateField(event.target);
     if(event.target.dataset.field==='categoryId')renderServices();
     if(event.target.closest('[data-kind="category"]')&&event.target.dataset.field==='title')renderServices();
   }
 });
 window.addEventListener('beforeunload',event=>{if(dirty&&document.getElementById('panel-maintenance-catalog')&&!document.getElementById('panel-maintenance-catalog').classList.contains('hidden')){event.preventDefault();event.returnValue='';}});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
})();
