import {SupabaseAPI} from './api.js?v=0.4.27';
import {esc,dec2,dec4,fromDec2,formatMoney,formatQty,formatCount,localYear,icon,debounce,barcodePrefixAdvice} from './util.js?v=0.4.27';
import {parseCatalogueXlsx,inspectInvoiceXlsx,parseInvoiceRows,INVOICE_FIELDS} from './xlsx.js?v=0.4.27';
import {makeImportedXlsx,offerImportedDownload,makeInventoryXlsx,offerInventoryDownload} from './xlsx-export.js?v=0.4.27';
import {createBarcodeVideoDecoder,decodeBarcodePhoto} from './barcode-decoder.js?v=0.4.27';
const APP_VERSION='0.4.27';
const ENTRY_SEARCH_PAGE_SIZE=50;
const isIOSKeyboardClient=()=>/iPhone|iPad|iPod/i.test(navigator.userAgent||'')||(/Mac/i.test(navigator.platform||'')&&navigator.maxTouchPoints>1);

// Desktop webcams need their own constraints and camera picker. Mobile stays on
// the v0.4.12 rear-camera path (including iPadOS Safari's desktop-like UA).
function isDesktopCameraClient(){
 const ua=navigator.userAgent||'';
 if(navigator.userAgentData?.mobile===true||/Android|iPhone|iPad|iPod/i.test(ua))return false;
 if(/Mac/i.test(navigator.platform||'')&&navigator.maxTouchPoints>1)return false;
 return true;
}
const root=document.getElementById('app');
const currentYear=localYear();
const years=[]; // Years are loaded from actual inventory rows by the database.
const cashOptions=['1.stāvs','2.stāvs','Tirgus'];
const cashLabel=v=>v==='1.stāvs'?'1. stāvs':v==='2.stāvs'?'2. stāvs':v;
let units=['gabali','komplekti','metri','kg'];
let unitLabels={'gabali':'gab.','komplekti':'kompl.','metri':'m','kg':'kg'};
const unitLabel=v=>unitLabels[v]||v||'';
let unitChoices=units.map(v=>({value:v,label:unitLabel(v)}));
const compactMoney=v=>v==null?'—':'€'+money(v).replace(/\s*€$/u,'');
const autocompleteOff='autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true"';
const ANOMALY_THRESHOLD_FIELDS=[
 {key:'markup_min_pz',rule:'ANO-04',group:'Cenu diagnostika',label:'Minim\u0101l\u0101 PZ cena uzcenojuma p\u0101rbaudei',unit:'EUR',min:0,max:100000,step:'0.01',decimals:2},
 {key:'markup_max_pct',rule:'ANO-04',group:'Cenu diagnostika',label:'Maksim\u0101lais uzcenojums',unit:'%',min:0,max:10000,step:'0.01',decimals:2},
 {key:'median_min_count',rule:'ANO-05',group:'Cenu diagnostika',label:'Minim\u0101lais sal\u012bdzin\u0101mu ievadu skaits',unit:'ieraksti',min:3,max:1000,step:'1',decimals:0},
 {key:'median_factor',rule:'ANO-05',group:'Cenu diagnostika',label:'B\u016btiska cenu l\u0113ciena koeficients',unit:'\u00d7',min:1.01,max:100,step:'0.01',decimals:2},
 {key:'median_min_price',rule:'ANO-05',group:'Cenu diagnostika',label:'Mazākā salīdzināmā mediānas cena',unit:'EUR',min:0,max:100000,step:'0.01',decimals:2},
 {key:'quantity_max',rule:'ANO-06',group:'Daudzums un summas',label:'Daudzums vien\u0101 ievad\u0113 p\u0101rsniedz',unit:'vien.',min:0.01,max:100000000,step:'0.01',decimals:2},
 {key:'year_growth_pct',rule:'ANO-06Y',group:'Daudzums un summas',label:'Daudzuma pieaugums pret iepriek\u0161\u0113jo gadu',unit:'%',min:0,max:10000,step:'0.01',decimals:2},
 {key:'year_growth_min_prev_qty',rule:'ANO-06Y',group:'Daudzums un summas',label:'Minimālais iepriekšējā gada daudzums',unit:'vien.',min:0,max:100000000,step:'0.01',decimals:2},
 {key:'amount_mismatch_min',rule:'ANO-14',group:'Daudzums un summas',label:'Minim\u0101l\u0101 summas neatbilst\u012bba',unit:'EUR',min:0.01,max:10000,step:'0.01',decimals:2},
 {key:'line_total_max',rule:'ANO-15',group:'Daudzums un summas',label:'PZ vai PL rindas summa p\u0101rsniedz',unit:'EUR',min:0.01,max:100000000,step:'0.01',decimals:2},
 {key:'name_min_chars',rule:'ANO-18',group:'Teksts un atk\u0101rtojumi',label:'Minim\u0101lais nosaukuma garums',unit:'rakstz.',min:1,max:200,step:'1',decimals:0},
 {key:'repeat_pair_seconds',rule:'ANO-21',group:'Teksts un atk\u0101rtojumi',label:'Divu identisku ievadu interv\u0101ls',unit:'sek.',min:1,max:3600,step:'1',decimals:0},
 {key:'repeat_burst_count',rule:'ANO-23',group:'Teksts un atk\u0101rtojumi',label:'\u0100tru atk\u0101rtojumu skaits',unit:'ievades',min:3,max:10,step:'1',decimals:0},
 {key:'repeat_burst_seconds',rule:'ANO-23',group:'Teksts un atk\u0101rtojumi',label:'\u0100tru atk\u0101rtojumu interv\u0101ls',unit:'sek.',min:1,max:3600,step:'1',decimals:0},
];
// The 029 migration extends 024's shared configuration from 12 to 14 fields.
// Never send a partial form: the server intentionally rejects it and an unsafe
// auto-fill would silently overwrite an administrator's saved values.
function anomalySettingsSchemaProblem(config){
 const actual=config?.values;
 if(!actual||typeof actual!=='object'||Array.isArray(actual))return 'Datubāze neatgrieza anomāliju sliekšņu konfigurāciju.';
 const expected=ANOMALY_THRESHOLD_FIELDS.map(field=>field.key);
 const missing=expected.filter(key=>!Object.prototype.hasOwnProperty.call(actual,key));
 const extra=Object.keys(actual).filter(key=>!expected.includes(key));
 if(missing.length||extra.length){
  return `Anomāliju sliekšņu struktūra neatbilst lietotnei (${Object.keys(actual).length} saņemti, ${expected.length} nepieciešami). ${missing.length?'Trūkst: '+missing.join(', ')+'. ':''}${extra.length?'Nezināmi lauki: '+extra.join(', ')+'. ':''}Pārbaudiet Supabase migrāciju 029 un pārlādējiet lietotni.`;
 }
 if(!Number.isSafeInteger(Number(config.revision))||Number(config.revision)<1)return 'Anomāliju sliekšņu konfigurācijas revīzija nav derīga. Saglabāšana apturēta.';
 if(expected.some(key=>typeof actual[key]!=='number'||!Number.isFinite(actual[key])))return 'Datubāze atgrieza nederīgas anomāliju sliekšņu vērtības. Saglabāšana apturēta.';
 return '';
}
const ANOMALY_RULES=[
 ['ANO-04','Cenu attiecība','Brīdina, ja plaukta cena ir zemāka par iegādes cenu vai uzcenojums pārsniedz slieksni.','PZ 2 €, PL 1 €'],
 ['ANO-05','Neparasta preces cena','Cenu lēciena koeficientu pārbauda tikai tad, ja salīdzināmās cenas mediāna sasniedz minimālo cenu. Tas samazina kļūdainus brīdinājumus par centu cenu izmaiņām.','Mediāna 0,05 € → cena 0,15 € netiek pārbaudīta, ja minimums ir 0,50 €'],
 ['ANO-06','Pārāk liels daudzums','Vienā ierakstā ievadītais daudzums pārsniedz iestatīto robežu.','Ievadīti 250 gab.'],
 ['ANO-06Y','Daudzums salīdzinājumā ar iepriekšējo gadu','Daudzuma pieauguma procentu pārbauda tikai tad, ja iepriekšējā gada daudzums sasniedz norādīto minimumu.','Pērn 2, šogad 6 — nebrīdina, ja iepriekšējā gada minimums ir 10; pērn 40, šogad 80 — pārbauda'],
 ['ANO-07','Nepozitīvs daudzums','Atrod vēsturiskus ierakstus ar nulles vai negatīvu daudzumu.','Daudzums 0'],
 ['ANO-10','Svītrkods pie vairākām precēm','Viens svītrkods norādīts precēm ar dažādiem kodiem vai nosaukumiem.','Viens EAN diviem dažādiem nosaukumiem'],
 ['ANO-11','Kods ar dažādiem nosaukumiem','Vienam preces kodam atrasti vairāki nosaukumi.','Kods 1001 ir arī citai precei'],
 ['ANO-13','Nesakrītošas mērvienības','Vienādai precei izmantotas dažādas mērvienības vai katalogam neatbilstoša mērvienība.','Vienreiz gabali, citreiz kilogrami'],
 ['ANO-14','Rindas summas neatbilstība','Saglabātā summa atšķiras no daudzuma un cenas reizinājuma.','3 gab. × 2 € nav 6 €'],
 ['ANO-15','Neparasti liela rindas summa','PZ vai PL kopsumma vienā ierakstā pārsniedz iestatīto robežu.','Kopējā summa 800 €'],
 ['ANO-18','Pārāk īss nosaukums','Preces nosaukums ir īsāks par iestatīto rakstzīmju skaitu.','Nosaukums “AB”'],
 ['ANO-19','Nosaukumā tikai cipari','Nosaukums nesatur burtus un ir veidots tikai no cipariem.','Nosaukums “12345”'],
 ['ANO-20','Neatļauta kase','Ierakstā norādīta kase, kas nav pieejamo kasu sarakstā.','Kase “Noliktava”'],
 ['ANO-21','Ātri atkārtota ievade','Tā pati prece ar vienādiem datiem drīz ievadīta atkārtoti.','Divi vienādi ieraksti 30 sekundēs'],
 ['ANO-23','Vairāki ātri atkārtojumi','Īsā intervālā vairākkārt ievadīta identiska prece.','Trīs vienādas ievades 15 sekundēs']
];
const nav=[['entry','Datu ievade','edit'],['scanner','Savienojums','phone'],['inventory','Preču saraksts','list'],['catalogue','Katalogs','box'],['stats','Statistika','chart'],['review','Ierakstu pārbaude','shield'],['admin','Administrācija','settings']];
const safeNum=(v)=>String(v??'').trim().replace(',','.');
const money=(v)=>formatMoney(v);
const signedMoney=v=>{
 if(v===null||v===undefined||v==='')return '—';
 const formatted=money(v);
 try{const amount=dec4(String(v));return amount>0n?'+'+formatted:amount<0n?'−'+formatted.replace(/^[-−]/,''):formatted}
 catch{return Number(v)>0?'+'+formatted:formatted}
};
const inputMoney=v=>v===null||v===undefined||v===''?'':Number(String(v).replace(',','.')).toFixed(2);
const inputPz=v=>{if(v===null||v===undefined||v==='')return '';const n=String(v).replace(',','.');if(!/^\d+(\.\d{1,4})?$/.test(n))return n;const [whole,frac='']=n.split('.');return whole+'.'+frac.padEnd(2,'0').replace(/0+$/,'').padEnd(2,'0')};
const canonical=v=>String(v||'').trim().toLocaleLowerCase('lv').replace(/\s+/g,' ');
const dateLV=v=>v?new Intl.DateTimeFormat('lv-LV',{timeZone:'Europe/Riga',dateStyle:'medium',timeStyle:'short'}).format(new Date(v)):'Nav datuma';
const auditDateTimeLV=v=>v?new Intl.DateTimeFormat('lv-LV',{timeZone:'Europe/Riga',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date(v)):'Nav datuma';
const dateCompactLV=v=>v?new Intl.DateTimeFormat('lv-LV',{timeZone:'Europe/Riga',year:'2-digit',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(v)):'—';
const actionLV={create:'Pievienots',replace:'Labots',void:'Anulēts',update:'Labots',hide:'Izņemts no kataloga'};
const cashFilter=[{value:'',label:'Visas'},...cashOptions.map(v=>({value:v,label:cashLabel(v)}))];
const eattr=esc;
const options=(arr,selected)=>arr.map(x=>{const item=x!==null&&typeof x==='object';const val=item?x.value:x;const label=item?x.label:x;return `<option value="${eattr(val)}" ${String(val)===String(selected)?'selected':''} ${item&&x.disabled&&String(val)!==String(selected)?'disabled':''}>${esc(label)}</option>`}).join('');
const fields=(id,label,value='',type='text',extra='')=>`<div class="form-field"><label for="${id}">${esc(label)}</label><input class="field" id="${id}" type="${type}" value="${eattr(value)}" ${autocompleteOff} ${extra}></div>`;
const fieldSelect=(id,label,values,selected)=>`<div class="form-field"><label for="${id}">${esc(label)}</label><select class="field" id="${id}">${options(values,selected)}</select></div>`;
class InventoryApp{
 constructor(){
  this.api=new SupabaseAPI(window.APP_CONFIG||{});this.me=null;
  this.section='entry';this.year=currentYear;this.config={active_year:currentYear,year_closed:false};this.search='';this.cash='';this.inventorySort='recent';this.inventoryDirection='desc';this.catalogueSort='alpha';this.catalogueDirection='asc';this.inventoryUser='';this.userCounts={};this.diagnostics=null;this.diagnosticError='';this.anomalyConfig=null;this.anomalyConfigError='';this.anomalyShowApproved=false;this.reviewLoadLabel='';this.anomalySelections=new Set();this.anomalyPendingKeys=new Set();this.anomalyBatchAttemptedReport=null;this.anomalyGroupCache=new Map();this.anomalyExpandedGroups=new Set();this.anomalyOpenBands=new Set();this.anomalyRulesConfig=null;this.anomalyRulesDesired=null;this.anomalyRulesOptimistic=null;this.anomalyRulesSaving=false;this.anomalyRulesSavePromise=null;this.anomalyRulesSaveFailed=null;this.anomalySettingsSaving=false;this.anomalyRulesError='';this.backupLast=null;this.backupBusy=false;this.importVatRate=21;this.importedXlsxBlob=null;this.statsCash='';this.offset=0;this.invPageSize=50;this.catPageSize=50;this.expandedRow=-1;this.expandedDetails=[];this.inlineHistory={};this.xlsxRows=[];this.xlsxInspection=null;this.xlsxEdits={};this.xlsxIgnoredRows=new Set();this.xlsxParseProblems=[];this.xlsxPreview=null;this.xlsxFileName='';this.importedSourceName='';this.xlsxConflictRows=[];this.xlsxResolutions={};this.xlsxNeedsRecheck=false;this.nextYearPreview=null;this.modalStack=[];this.daily=[];
  this.catalogue=[];this.inventory=[];this.entryResults=[];this.entryResultsHasMore=false;this.entryResultsLoadingMore=false;this.entryResultsMoreError=false;this.entrySearchParams=null;this.entryQuery='';this.entryDraft={code:'',name:'',barcode:'',quantity:'1.00',unit:'gabali',invoice_price:'',shelf_price:'',cash:'2.stāvs',note:''};this.entryRequestId=null;this.entrySeq=0;this.entryCatalogueOpen=false;this.entrySearchEnabled=true;this.entryForceSearch=false;this.entrySearchSuppressed=false;this.entrySearchState='idle';this.entryNoMatchAwaitNext=false;this.entryUnitManual=false;this.entryBarcodeFallbackCode='';this.entryBarcodeFallback=false;this.entryLinkedCatalogue=null;this.scanSource='entry';this.detail=null;this.stats=null;this.recordStatistics=null;this.statsFinanceError='';this.users=[];this.userStatusFilter='all';this.modal=null;this.suggest=[];this.busy=false;this.scanner=null;this.flash='';
  this.navHistoryReady=false;this.navigationSequence=0;this.lastSavedEntry=null;this.highlightEntryId=null;this.spotlightPending=false;
  this.entryRecentError=false;this.entryRecentLimit=10;
  this.entryRecentEnabled=window.innerWidth>=1180;this.entryDesktopMode=window.matchMedia('(min-width:1180px)').matches;
  this.entryInitialRows=[];this.entrySessionRows=new Map();this.entryFeedHead=null;this.entryFeedCursor=null;
  this.entryBarcodeFallbackDismissedFor='';this.iosKeyboardScrollTimer=null;this.entryRecentPulse=new Set();this.entryFeedBusy=false;this.entryPollTimer=null;this.entryFeedYear=null;
  this.inventoryViewSnapshot=null;this.inventorySeenCursor=0;this.inventoryMarkerYear=null;this.inventoryUnreadCount=0;
  this.spotlightTimer=null;
  this.desktopPairId=null;this.desktopPairBusy=false;this.desktopPairWarningShown=false;this.mobilePairId=null;this.mobilePairBusy=false;this.mobileSendBusy=false;this.remoteScanner=null;this.remoteScannerTimer=null;this.mobileScanMessage='';this.mobileScanSucceeded=false;this.lastCompletedMobilePairId=null;
  this.dailyChartObserver=null;this.dailyChartRows=[];this.dailyChartWidth=0;this.inventoryYears=null;this.catalogueYears=null;this.catalogueYear=currentYear;this.financeSidebar=null;this.financeSidebarAt=0;this.financeSidebarAttemptAt=0;this.financeSidebarAttemptYear=null;this.financeSidebarAttemptUser=null;this.financeSidebarBusy=false;this.entryForceSearch=false;this.entrySearchSuppressed=false;this.isPhone=()=>window.matchMedia('(max-width:700px)').matches;
  window.addEventListener('popstate',e=>this.onBrowserBack(e));window.addEventListener('online',()=>this.renderNetworkStatus());window.addEventListener('offline',()=>this.renderNetworkStatus());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){if(this.section==='entry'&&this.showEntryRecent)this.pollEntryFeed().catch(()=>{});this.refreshSidebarFinance().catch(()=>{});}});
  this.pageCountKey='';this.pageCount=0;
  this.exportYear=null;this.exportBusy=false;
  this.entryPollTimer=setInterval(()=>{if(!document.hidden&&this.section==='entry'&&this.showEntryRecent)this.pollEntryFeed().catch(()=>{});},8000);
  window.addEventListener('resize',debounce(()=>{const desktop=window.matchMedia('(min-width:1180px)').matches;if(desktop!==this.entryDesktopMode){this.entryDesktopMode=desktop;if(this.section==='entry'){this.readQuickDraft();this.displaySection();if(this.showEntryRecent)this.loadEntryRecent().then(()=>this.pollEntryFeed()).catch(()=>{});}}if(this.section==='entry')this.updateEntryCodeWidth();},120));
  this.backupClock=setInterval(()=>this.updateBackupAge(),60000);
  // Refresh administrator totals without waiting for navigation or a manual reload.
  this.financePollTimer=setInterval(()=>{if(!document.hidden&&this.me&&this.isAdmin)this.refreshSidebarFinance().catch(()=>{});},60000);
  this.pairPollTimer=setInterval(()=>{if(!document.hidden&&this.me){if(this.desktopPairId)this.pollDesktopPair().catch(()=>{});if(this.section==='scanner')this.pollMobilePair().catch(()=>{});}},1800);
  this.debouncedSearch=debounce(()=>this.section==='entry'?this.lookupEntry():this.loadSection(true),380);
  if(isIOSKeyboardClient()&&window.visualViewport){
   const adjust=()=>this.updateIOSKeyboardViewport();
   window.visualViewport.addEventListener('resize',adjust,{passive:true});
   window.visualViewport.addEventListener('scroll',adjust,{passive:true});
   window.addEventListener('orientationchange',adjust,{passive:true});
  }
  // Audit v0.4.20: inventory-list-style clickable summary rows, one level of detail.
  root.addEventListener('touchstart',e=>{if(this.section==='entry'&&e.target.closest('#entry-catalogue-panel')){const f=document.activeElement;if(f?.matches?.('#e-code,#e-name,#e-barcode'))f.blur();}},{passive:true});root.addEventListener('scroll',e=>{if(e.target?.id==='entry-results'&&e.target.scrollHeight-e.target.scrollTop-e.target.clientHeight<140&&this.entryResultsHasMore)this.loadMoreEntryResults().catch(()=>{});},true);
  root.addEventListener('click',e=>{if(e.target.classList?.contains('modal-backdrop')&&this.modal?.type==='quick-entry-success'){this.closeModal();return;}this.click(e)});root.addEventListener('focusin',e=>{
   if(this.section==='entry'&&this.entrySearchState==='empty'&&e.target.closest('.entry-form input, .entry-form select'))this.dismissEmptyCatalogue();
   if(isIOSKeyboardClient()&&e.target.matches('input:not([type=checkbox]):not([type=radio]),textarea,select')){
    this.updateIOSKeyboardViewport();this.scheduleIOSFocusVisibility();
    setTimeout(()=>this.scheduleIOSFocusVisibility(),320);
   }
  });root.addEventListener('focusout',e=>{this.blur(e);if(isIOSKeyboardClient())setTimeout(()=>this.updateIOSKeyboardViewport(),150);});root.addEventListener('submit',e=>{if(e.target.id==='quick-entry-form'){e.preventDefault();this.saveQuickEntry().catch(err=>this.toast(err.message,'error'))}else if(e.target.id==='user-form'){e.preventDefault();this.saveUser().catch(err=>this.toast(err.message,'error'))}});root.addEventListener('change',e=>this.change(e));
  root.addEventListener('keydown',e=>{
   if(e.target.id!=='e-barcode'||e.key!=='Enter'||e.isComposing||!this.current||this.busy)return;
   const code=e.target.value.trim();if(!code||/^\d+$/.test(code))return;
   e.preventDefault();this.readQuickDraft();
   this.handleBarcodeLookup(code).catch(error=>this.toast(error.message||'Kataloga meklēšana neizdevās','error'));
  });
  root.addEventListener('dragover',e=>{const target=e.target.closest?.('[data-xlsx-drop]');if(!target||!Array.from(e.dataTransfer?.types||[]).includes('Files'))return;e.preventDefault();e.dataTransfer.dropEffect='copy';target.classList.add('is-dragover');});
  root.addEventListener('dragleave',e=>{const target=e.target.closest?.('[data-xlsx-drop]');if(target&&!target.contains(e.relatedTarget))target.classList.remove('is-dragover');});
  root.addEventListener('drop',e=>{const target=e.target.closest?.('[data-xlsx-drop]');if(!target)return;e.preventDefault();target.classList.remove('is-dragover');const files=e.dataTransfer?.files;if(!files?.length)return;if(files.length!==1){this.toast('Izvēlies vienu XLS vai XLSX failu.','warn');return;}this.loadInvoiceFile(files[0]);});
root.addEventListener('input',e=>this.input(e));root.addEventListener('keydown',e=>{if(e.key==='Escape'&&this.modal)this.closeModal();if((e.key==='Enter'||e.key===' ')&&e.target.matches('tr.group-row[data-action=details],tr.audit-band-summary[data-action=anomaly-band-toggle]')){e.preventDefault();e.target.click()}});
 }
 // iOS changes only the visual viewport when its keyboard opens. Maintain enough
 // scrollable document space and move the focused field above the keyboard.
 updateIOSKeyboardViewport(){
  if(!isIOSKeyboardClient()||!window.visualViewport)return;
  const vv=window.visualViewport;
  const inset=Math.max(0,Math.round(window.innerHeight-vv.height-vv.offsetTop));
  const focused=document.activeElement;
  const editable=!!focused?.matches?.('input:not([type=checkbox]):not([type=radio]),textarea,select');
  const open=editable&&inset>110;
  document.documentElement.style.setProperty('--ios-keyboard-inset',open?`${inset}px`:'0px');
  document.documentElement.classList.toggle('ios-keyboard-open',open);
  if(open)this.scheduleIOSFocusVisibility();
 }
 scheduleIOSFocusVisibility(){
  if(!isIOSKeyboardClient())return;
  clearTimeout(this.iosKeyboardScrollTimer);
  this.iosKeyboardScrollTimer=setTimeout(()=>{
   const el=document.activeElement,vv=window.visualViewport;
   if(!vv||!el?.matches?.('input:not([type=checkbox]):not([type=radio]),textarea,select'))return;
   const usableTop=vv.offsetTop+14,usableBottom=vv.offsetTop+vv.height-25;
   const rect=el.getBoundingClientRect();
   const delta=rect.bottom>usableBottom?rect.bottom-usableBottom+12:rect.top<usableTop?rect.top-usableTop-12:0;
   if(Math.abs(delta)<=6)return;
   // Modal forms scroll inside their own container; the main entry form scrolls
   // the document. Handle both, and never move the scanner's video preview.
   const modalScroll=el.closest('.modal');
   if(modalScroll&&modalScroll.scrollHeight>modalScroll.clientHeight){
    const before=modalScroll.scrollTop;
    modalScroll.scrollTop+=delta;
    const remainder=delta-(modalScroll.scrollTop-before);
    if(Math.abs(remainder)>6)window.scrollBy({top:remainder,behavior:'auto'});
   }else window.scrollBy({top:delta,behavior:'auto'});
  },110);
 }
 dismissibleNotices(host){
  host?.querySelectorAll('.notice.info, .notice.warn-strong, .barcode-fallback-banner').forEach(el=>{
   if(el.querySelector('.notice-close'))return;
   el.classList.add('notice-dismissible');
   const close=document.createElement('button');close.type='button';close.className='notice-close';
   close.dataset.action='dismiss-notice';close.setAttribute('aria-label','Aizvērt paziņojumu');close.title='Aizvērt';
   close.textContent='×';el.appendChild(close);
  });
 }
 yearFilter(id,year,choices){
  const years=[...new Set([Number(this.config.active_year),Number(year),...(choices||[]).map(Number)])].filter(v=>Number.isInteger(v)&&v>=2000&&v<=2100).sort((a,b)=>b-a);
  return `<label class="list-year-filter"><span>Gads</span><select class="field" id="${id}" aria-label="Skata gads">${options(years,year)}</select></label>`;
 }
 get isAdmin(){return this.me?.role==='admin'}
 async loadAccountingSettings(){
  const options=await this.api.inventoryUnits();
  if(!Array.isArray(options)||!options.length)throw Error('Nav uzstādītas mērvienības (migrācija 018)');
  unitLabels=Object.fromEntries(options.map(r=>[r.unit,r.short_label||r.unit]));
  units=options.filter(r=>r.active).map(r=>r.unit);
  unitChoices=options.map(r=>({value:r.unit,label:unitLabel(r.unit),disabled:!r.active}));
  if(this.isAdmin)this.importVatRate=Number(await this.api.importVatRate());
 }

 get showEntryRecent(){return this.entryRecentEnabled&&window.matchMedia('(min-width:1180px)').matches}
 get current(){return !this.config.year_closed&&(this.section!=='inventory'||this.year===Number(this.config.active_year))}
 restoreViewYear(){
  const active=Number(this.config.active_year);let selected=active;let catalogue=active;
  try{selected=Number(localStorage.getItem('inventory_view_year_'+this.me.id))||active;
   catalogue=Number(localStorage.getItem('catalogue_view_year_'+this.me.id))||active;}catch{}
  this.year=Number.isInteger(selected)&&selected>=2000&&selected<=active?selected:active;
  this.catalogueYear=Number.isInteger(catalogue)&&catalogue>=2000&&catalogue<=active?catalogue:active;
 }
 renderNetworkStatus(){const status=root.querySelector('#network-state');if(status)status.textContent=navigator.onLine?'Tiešsaistē':'Bezsaistē'}
 financeSidebarMarkup(){const s=this.financeSidebar;if(!s)return '<span class="sidebar-finance-wait">Summu kopsavilkums…</span>';return `<div class="side-finance-title"><span>${esc(this.config.active_year)}</span></div><div><span>PL summa</span><strong>${money(s.shelf_total)}</strong></div><div><span>PZ summa</span><strong>${money(s.invoice_total)}</strong></div><div class="side-finance-balance"><span class="sr-only">Starpība</span><span class="side-finance-amount mono">${signedMoney(s.difference)}</span></div>`}
 backupAgeText(){
  if(!this.backupLast)return 'Rezerves kopija vēl nav sagatavota';
  const elapsed=Math.max(0,Math.floor((Date.now()-new Date(this.backupLast).getTime())/60000));
  if(!Number.isFinite(elapsed))return 'Pēdējais kopijas laiks nav pieejams';
  if(elapsed===0)return 'Pēdējā kopija: tikko';
  if(elapsed<60)return `Pēdējā kopija: pirms ${elapsed} min.`;
  if(elapsed<1440)return `Pēdējā kopija: pirms ${Math.floor(elapsed/60)} st.`;
  return `Pēdējā kopija: pirms ${Math.floor(elapsed/1440)} d.`;
 }
 updateBackupAge(){const el=root.querySelector('#backup-last-age');if(el)el.textContent=this.backupAgeText()}
 async refreshBackupLast(){if(!this.isAdmin||!this.me)return;
  try{this.backupLast=await this.api.backupLast(Number(this.config.active_year));this.updateBackupAge()}
  catch(error){const el=root.querySelector('#backup-last-age');if(el)el.textContent='Pēdējās kopijas laiks nav pieejams';}
 }
 backupFilename(date=new Date()){
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Riga',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(date).map(p=>[p.type,p.value]));
  return `Inventarizacijas_rezerves_kopija_${parts.year}-${parts.month}-${parts.day}_${parts.hour}-${parts.second}.sql`;
 }
 async downloadBackup(){
  if(!this.isAdmin||this.backupBusy)return;
  if(!navigator.onLine)throw Error('Rezerves kopijai nepieciešams savienojums ar serveri');
  this.backupBusy=true;const button=root.querySelector('[data-action="download-backup"]');if(button){button.disabled=true;button.textContent='Sagatavo kopiju…';}
  try{
   // This picker must run BEFORE any network await: browser user activation is transient.
   // Chromium/Edge allow choosing a folder and filename. Other browsers control the download directory.
   const filename=this.backupFilename();
   let handle=null;
   if(typeof window.showSaveFilePicker==='function'){
    try{handle=await window.showSaveFilePicker({suggestedName:filename,types:[{description:'SQL rezerves kopija',accept:{'application/sql':['.sql']}}]});}
    catch(error){
     if(error?.name==='AbortError')return; // User cancelled: do not generate or record a backup.
     this.toast('Mapes izvēle šajā pārlūkā neizdevās; fails tiks lejupielādēts pārlūka izvēlētajā mapē.','warn');
    }
   }
   const year=Number(this.config.active_year),response=await this.api.inventoryBackup(year);
   if(!response||typeof response.sql!=='string'||!response.sql.startsWith('-- AssetAudit gada '))throw Error('Serveris neatgrieza derīgu SQL rezerves kopiju');
   const date=new Date(response.generated_at);
   if(!Number.isFinite(date.getTime()))throw Error('Nederīgs rezerves kopijas laiks');
   const blob=new Blob([response.sql],{type:'application/sql;charset=utf-8'});
   if(handle){
    const writable=await handle.createWritable();
    try{await writable.write(blob);await writable.close()}
    catch(error){try{await writable.abort()}catch{};throw error;}
   }else{
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
   }
   this.backupLast=response.generated_at;this.updateBackupAge();
   this.toast(handle?'Rezerves kopija saglabāta izvēlētajā mapē.':'Rezerves kopija lejupielādēta. Saglabāšanas mapi nosaka pārlūka iestatījumi.');
  }finally{this.backupBusy=false;if(button?.isConnected){button.disabled=false;button.innerHTML=`${icon('download',14)} Rezerves kopija`;}}
 }
 async refreshSidebarFinance(force=false){
  if(!this.isAdmin||!this.me||this.financeSidebarBusy||!navigator.onLine)return;
  const user=this.me.id,year=Number(this.config.active_year);
  if(!force&&this.financeSidebarAttemptUser===user&&this.financeSidebarAttemptYear===year&&Date.now()-this.financeSidebarAttemptAt<60000)return;
  this.financeSidebarBusy=true;this.financeSidebarAttemptAt=Date.now();this.financeSidebarAttemptYear=year;this.financeSidebarAttemptUser=user;
  try{const totals=await this.api.adminStats(year,'');
   if(!this.me||this.me.id!==user||Number(this.config.active_year)!==year)return;
   this.financeSidebar=totals;this.financeSidebarAt=Date.now();
   const host=root.querySelector('#sidebar-finance');if(host)host.innerHTML=this.financeSidebarMarkup();
  }catch{}finally{this.financeSidebarBusy=false}
 }
 async openInventoryAuditBand(group,band){
  // The chosen member is an exact UUID, not a code/name text filter.
  const row=band?.rows?.find(r=>r.findingIndex>=0)||band?.rows?.[0];if(!row)return;
  await this.openInventoryContext({entryId:row.entry_id,year:Number(row.year||this.year)});
 }
 async openInventoryContext(target){
  if(!target?.entryId){this.toast('Ieraksta identifikators nav pieejams.','warn');return;}
  const year=Number(target.year||this.config.active_year),seq=this.navigationSequence;
  this.toast('Meklējam precīzu ierakstu sarakstā…');
  const located=await this.api.inventoryLocateEntry(year,target.entryId,this.invPageSize);
  if(seq!==this.navigationSequence)return;
  if(!located?.found||!located.group){this.toast('Ieraksts vairs nav pieejams sarakstā.','warn');return;}
  this.year=year;this.inventoryUser='';this.inventorySort='recent';this.inventoryDirection='desc';
  this.lastSavedEntry=null;this.highlightEntryId=null;this.spotlightPending=false;
  await this.navigateSection('inventory',{searchOverride:'',offsetOverride:Number(located.offset)});
  const navSeq=seq+1;
  if(this.navigationSequence!==navSeq||this.section!=='inventory'||Number(this.year)!==year||this.search||this.cash||this.inventoryUser||this.offset!==Number(located.offset))return;
  const g=located.group;
  const same=(a,b)=>{if(a==null||b==null)return a==null&&b==null;try{return dec4(a)===dec4(b)}catch{return false}};
  const i=this.inventory.findIndex(row=>row.code===g.code&&row.name===g.name&&same(row.invoice_price,g.invoice_price)&&same(row.shelf_price,g.shelf_price)&&row.cash===g.cash&&row.unit===g.unit);
  if(i<0){this.toast('Saraksts mainījies. Mēģini atvērt ierakstu vēlreiz.','warn');return;}
  const details=await this.api.inventoryDetails(this.inventory[i],year,'');
  if(navSeq!==this.navigationSequence||this.section!=='inventory'||this.search||this.cash||this.inventoryUser||Number(this.year)!==year)return;
  if(!Array.isArray(details)||!details.some(row=>String(row.entry_id)===String(target.entryId))){this.toast('Ieraksts mainījies. Mēģini vēlreiz.','warn');return;}
  this.expandedDetails=details;this.expandedRow=i;this.inlineHistory={};this.displaySection();
  const detail=[...root.querySelectorAll('.detail-record[data-entry-id]')].find(el=>el.dataset.entryId===String(target.entryId)&&el.getClientRects().length);
  if(detail){detail.scrollIntoView({block:'center',behavior:'auto'});detail.classList.add('spotlight-once');
   clearTimeout(this.spotlightTimer);this.spotlightTimer=setTimeout(()=>{detail.classList.remove('spotlight-once');detail.classList.add('spotlight-settled')},1750);}
 }
 async boot(){
  if(this.api.configured&&this.api.session?.access_token){
   try{this.me=await this.api.me();this.config=await this.api.config();await this.loadAccountingSettings();this.restoreViewYear();this.initialiseNavigation();await this.loadSection();if(this.isAdmin)this.refreshBackupLast().catch(()=>{})}
   catch(e){
     if(e.status===401){this.api.session=null;this.api.store();this.me=null;this.login('Sesija ir beigusies. Pieslēdzieties vēlreiz.');}
     else this.startupProblem(e);
   }
  }else this.login();
 }
 login(message='',email=''){
  this.entryFeedHead=null;this.entryFeedCursor=null;this.entryFeedYear=null;this.entryInitialRows=[];this.entrySessionRows.clear();this.inventoryViewSnapshot=null;
  this.modal=null;this.stopScan();this.stopRemoteScanner();this.desktopPairId=null;this.mobilePairId=null;this.mobileScanSucceeded=false;this.lastCompletedMobilePairId=null;this.mobileScanMessage='';this.modalStack=[];
  root.innerHTML=`<div class="login-screen"><section class="login-form-area"><div class="login-form"><h1>Inventarizācija</h1>${message?`<div role="alert" class="notice error">${esc(message)}</div>`:''}${!this.api.configured?`<div class="notice error">Supabase konfigurācija nav pieejama.</div>`:''}<form id="login-form" class="layout-stack" novalidate><div class="form-field"><label for="login-email">E-pasts</label><input class="field" id="login-email" type="email" autocomplete="username" autocapitalize="none" spellcheck="false" value="${esc(email)}" required></div><div class="form-field"><label for="login-pass">Parole</label><input class="field" id="login-pass" type="password" autocomplete="current-password" required></div><button class="btn primary block" type="submit" ${!this.api.configured?'disabled':''}>Pieslēgties</button></form></div></section></div>`;
  root.querySelector('#login-form')?.addEventListener('submit',e=>{e.preventDefault();this.loginNow()});
  root.querySelector('#login-email')?.focus();
 }
  async loginNow(){
    let email='';
    try{
      this.setBusy(true);
      email=root.querySelector('#login-email')?.value.trim();
      const pass=root.querySelector('#login-pass')?.value||'';
      if(!email)throw Error('Ievadiet e-pastu');
      if(!/^\S+@\S+\.\S+$/.test(email))throw Error('Ievadiet derīgu e-pasta adresi');
      if(!pass)throw Error('Ievadiet paroli');
      this.me=await this.api.login(email,pass);
    }catch(e){this.login(e.message,email);this.busy=false;return;}
    try{
      this.config=await this.api.config();
      await this.loadAccountingSettings();
      this.restoreViewYear();
      this.section='entry';
      this.initialiseNavigation();
      await this.loadSection();
      if(this.isAdmin)this.refreshBackupLast().catch(()=>{});
    }catch(e){this.startupProblem(e);}
    finally{this.busy=false;}
  }
  startupProblem(error){
    this.modal=null;this.stopScan();this.modalStack=[];
    const setup=error?.code==='MIGRATIONS_REQUIRED';
    const title=setup?'Nepieciešams datubāzes atjauninājums':'Neizdevās atvērt inventarizāciju';
    const detail=setup
      ?'Pieslēgšanās izdevās, taču inventarizācijas gada statusa funkcija nav pieejama. Pārbaudiet, vai Supabase datubāzē ir izpildītas migrācijas 005 un 006. Ja ir, atjaunojiet API shēmas kešatmiņu. Līdz tam datu ievade ir apturēta.'
      :'Pieslēgšanās sesija ir saglabāta. Pārbaudiet savienojumu vai datubāzes iestatījumus un mēģiniet vēlreiz.';
    root.innerHTML=`<div class="login-screen"><section class="login-form-area startup-problem" role="alert"><h1>${esc(title)}</h1><p>${esc(detail)}</p>${!setup?`<p class="startup-detail">${esc(error?.message||'Nezināma kļūda')}</p>`:''}<div class="startup-actions"><button type="button" class="btn primary" id="retry-startup">Pārbaudīt vēlreiz</button><button type="button" class="btn secondary" id="leave-startup">Izrakstīties</button></div></section></div>`;
    root.querySelector('#retry-startup')?.addEventListener('click',()=>this.boot());
    root.querySelector('#leave-startup')?.addEventListener('click',async()=>{await this.api.logout();this.me=null;this.login();});
  }
 initialiseNavigation(){
  // Keep a history entry for every app section, not a full page navigation.
  const target=new URL(location.href);target.hash='section='+encodeURIComponent(this.section);
  history.replaceState({assetAuditSection:this.section},'',target);
  try{
   const value=Number(localStorage.getItem('entry_recent_limit_'+this.me.id));
   if([5,10,20,50].includes(value))this.entryRecentLimit=value;
   const on=localStorage.getItem('entry_recent_enabled_'+this.me.id);
   if(on!==null)this.entryRecentEnabled=on==='1';
  }catch{}
  try{const cash=localStorage.getItem('entry_last_cash_'+this.me.id);if(cashOptions.includes(cash))this.entryDraft.cash=cash}catch{}
  this.navHistoryReady=true;
 }
 async navigateSection(id,{fromHistory=false,searchOverride=null,offsetOverride=0}={}){
  if(!nav.some(([name])=>name===id)||id==='admin'&&!this.isAdmin||(id==='scanner'&&!window.matchMedia('(max-width:700px)').matches))return;
  if(this.section==='entry')this.readQuickDraft();
  if(this.section==='scanner'&&id!=='scanner'){this.stopRemoteScanner();this.mobilePairId=null;this.mobileScanSucceeded=false;this.lastCompletedMobilePairId=null;this.mobileScanMessage='';}
  if(this.section==='entry'&&id!=='entry'&&this.desktopPairId){const old=this.desktopPairId;this.desktopPairId=null;this.api.remoteScannerCancel(old).catch(()=>{});} 
  if(id!=='inventory'&&this.section==='inventory'){
   this.lastSavedEntry=null;this.highlightEntryId=null;this.spotlightPending=false;
   this.inventoryViewSnapshot=null;this.inventoryMarkerYear=null;
  }
  this.section=id;this.search=searchOverride!==null?String(searchOverride):'';this.cash='';this.offset=Math.max(0,Number(offsetOverride)||0);this.expandedRow=-1;this.expandedDetails=[];this.inlineHistory={};
  if(!fromHistory&&this.navHistoryReady){const target=new URL(location.href);target.hash='section='+encodeURIComponent(id);history.pushState({assetAuditSection:id},'',target)}
  const seq=++this.navigationSequence;
  await this.loadSection();
  if(seq!==this.navigationSequence)return;
 }
 onBrowserBack(event){
  if(!this.me)return;
  const state=event.state;
  const fromHash=location.hash.startsWith('#section=')?decodeURIComponent(location.hash.slice(9)):null;
  const next=state?.assetAuditSection||fromHash;
  if(this.modal){this.modal=null;this.modalStack=[];this.stopScan();this.renderModal()}
  if(next&&next!==this.section)this.navigateSection(next,{fromHistory:true}).catch(e=>this.toast(e.message,'error'));
 }
 navButton(id,title,ico){return `<button class="nav-item ${this.section===id?'active':''}" data-action="nav" data-id="${id}" aria-current="${this.section===id?'page':'false'}"><span class="nav-icon">${icon(ico)}</span><span class="nav-label">${id==='admin'&&window.matchMedia('(max-width:700px)').matches?'Admin.':id==='inventory'?'<span class="nav-inventory-first">Preču</span> <span class="nav-inventory-last">saraksts</span>':id==='review'&&window.matchMedia('(max-width:700px)').matches?'Pārbaude':title}</span></button>`}
shell(){
  const selected=nav.filter(n=>(this.isAdmin||n[0]!=='admin')&&(n[0]!=='scanner'||window.matchMedia('(max-width:700px)').matches));
  const title=nav.find(n=>n[0]===this.section)?.[1]||'Inventarizācija';
  root.innerHTML=`<div class="shell"><aside class="sidebar"><div class="brand"><strong>Inventarizācija</strong></div><nav aria-label="Galvenā navigācija">${selected.map(n=>this.navButton(...n)).join('')}</nav><div class="sidebar-spacer"></div>${this.isAdmin?`<div class="sidebar-finance" id="sidebar-finance">${this.financeSidebarMarkup()}</div><div class="sidebar-backup"><button class="btn secondary sidebar-backup-button" type="button" data-action="download-backup" ${this.backupBusy?'disabled':''}>${icon('download',14)} ${this.backupBusy?'Sagatavo kopiju…':'Rezerves kopija'}</button><span id="backup-last-age" class="sidebar-backup-age">${this.backupAgeText()}</span></div>`:''}<div class="side-user"><div class="side-user-main"><strong>${esc(this.me?.display_name||'Lietotājs')}</strong><span>${this.isAdmin?'Administrators':'Lietotājs'}</span></div><button class="icon-btn side-logout" data-action="logout" title="Iziet" aria-label="Iziet">${icon('logout')}<span>Iziet</span></button></div></aside><main class="main"><header class="topbar"><h1>${esc(title)}</h1><div class="top-actions"><span class="small-status" id="network-state" aria-live="polite">${navigator.onLine?'Tiešsaistē':'Bezsaistē'}</span><button class="btn secondary" data-action="refresh" title="Pārlādēt datus" aria-label="Pārlādēt datus">${icon('refresh',18)}</button></div></header><div id="workspace"></div></main><div class="mobile-nav" style="--nav-count:${selected.length}" aria-label="Mobilā navigācija">${selected.map(n=>this.navButton(...n)).join('')}</div></div><div id="overlay-host"></div><div class="toast-holder" id="toast-host"></div>`;
 }
 banners(){
  if(this.section==='entry'&&this.config.year_closed)return `<div class="notice warn-strong" role="alert">${icon('alert')}<div><strong>Datu ievade nav atļauta.</strong>${this.config.active_year}. gada inventarizācija ir noslēgta.</div></div>`;
  if(this.section==='inventory'&&Number(this.year)!==Number(this.config.active_year))return `<div class="notice warn-strong year-view-alert" role="alert">${icon('alert')} Skata gads ${esc(this.year)} atšķiras no aktīvā inventarizācijas gada ${esc(this.config.active_year)}. Datu ievade attiecas tikai uz aktīvo gadu.</div>`;
  return '';
 }
 async countPages(){
  if(!['inventory','catalogue'].includes(this.section))return;
  const key=this.section==='inventory'?[this.me?.id,this.section,this.year,this.search,this.cash,this.inventoryUser].join('|'):[this.me?.id,this.section,this.search,this.catalogueYear].join('|');
  if(this.pageCountKey===key)return;
  const count=this.section==='inventory'?await this.api.inventoryGroupCount(Number(this.year),this.search,this.cash,this.inventoryUser):await this.api.catalogueItemCountYear(this.catalogueYear,this.search);
  this.pageCount=Math.max(0,Number(count)||0);this.pageCountKey=key;
 }
 pageFooter(size){
  const total=this.pageCount;
  const pages=Math.max(1,Math.ceil(total/size));const current=Math.min(pages,Math.floor(this.offset/size)+1);
  const selector=pages<=250?`<select class="field small page-select" id="page-select" aria-label="Atlasīt saraksta lapu">${options(Array.from({length:pages},(_,i)=>({value:i+1,label:`${i+1} / ${pages}`})),current)}</select>`:`<input class="field small page-number" id="page-select" type="number" min="1" max="${pages}" value="${current}" aria-label="Atlasīt saraksta lapu">`;
  return `<div class="field-row list-pages"><button class="btn secondary small" data-action="page-first" ${this.offset===0?'disabled':''} title="Pirmā lapa">Pirmā</button><button class="btn secondary small" data-action="page-prev" ${this.offset===0?'disabled':''}>Iepriekšējā</button>${selector}<button class="btn secondary small" data-action="page-next" ${current>=pages?'disabled':''}>Nākamā ${icon('chevron',15)}</button><button class="btn secondary small" data-action="page-last" ${current>=pages?'disabled':''} title="Pēdējā lapa">Pēdējā</button></div>`;
 }
 async loadSection(keepInput=false){
  const loadingStats=this.section==='stats';
  const loadToken=(this.statsLoadToken=(this.statsLoadToken||0)+1);
  // Never leave a full-page statistics overlay behind when navigating away
  // while an older request remains in flight.
  document.querySelector('#stats-loading-backdrop')?.remove();
  if(loadingStats){const el=document.createElement('div');el.id='stats-loading-backdrop';el.className='stats-loading-backdrop';el.setAttribute('role','status');el.setAttribute('aria-live','polite');el.innerHTML='<div class="stats-loading-dialog"><span class="stats-loading-spinner" aria-hidden="true"></span><strong>Ielāde...</strong><span>Nolasām izvēlētā gada statistiku</span></div>';document.body.append(el)}
  try{
   if(this.section==='scanner'){
    this.shell();this.displaySection();await this.pollMobilePair();return;
   }
   if(this.section==='entry'){
    this.shell();this.displaySection();
    await this.loadEntryRecent();
    if(this.showEntryRecent)await this.pollEntryFeed();
    if(this.entrySearchEnabled&&this.entryCatalogueOpen&&this.entryHasSufficientQuery()&&this.current)await this.lookupEntry();
    return;
   }
   if(['inventory','stats','review','admin'].includes(this.section)&&this.inventoryYears===null){
    try{const choices=await this.api.inventoryYears();this.inventoryYears=(choices||[]).map(x=>Number(x.year)).filter(x=>Number.isInteger(x)&&x>=2000&&x<=2100).sort((a,b)=>b-a)}catch{this.inventoryYears=[]}
    if(!this.inventoryYears.includes(Number(this.year)))this.year=this.inventoryYears[0]||Number(this.config.active_year);
   }
   if(this.section==='catalogue'&&this.catalogueYears===null){
    const years=await this.api.catalogueYears();
    if(!Array.isArray(years))throw Error('Kataloga gada filtrs nav pieejams. Uzstādi SQL migrāciju 035.');
    this.catalogueYears=years.map(row=>Number(row.year)).filter(y=>Number.isInteger(y)&&y>=2000&&y<=Number(this.config.active_year));
    if(!this.catalogueYears.includes(Number(this.catalogueYear))&&Number(this.catalogueYear)!==Number(this.config.active_year))this.catalogueYear=Number(this.config.active_year);
   }
   if(['inventory','catalogue'].includes(this.section)){await this.countPages();const pageSize=this.section==='inventory'?this.invPageSize:this.catPageSize;this.offset=Math.min(this.offset,Math.max(0,Math.ceil(this.pageCount/pageSize)-1)*pageSize);}
   if(this.section==='inventory'){
    if(this.isAdmin&&!this.users.length)this.users=(await this.api.adminUsers()).users||[];
    // Viewing historical inventory years is allowed; writing remains restricted by this.current.
    if(this.inventoryViewSnapshot===null||this.inventoryMarkerYear!==Number(this.year)){
     // Anomaly/read watermark feature paused at user's request. Do not write new view state.
     this.inventoryViewSnapshot=0;this.inventoryMarkerYear=Number(this.year);
    }
    this.inventory=await this.api.inventoryList({year:Number(this.year),search:this.search,cash:this.cash,sort:this.inventorySort,direction:this.inventoryDirection,user:this.inventoryUser,limit:this.invPageSize,offset:this.offset});
    this.inventoryUnreadCount=0; // Read/unread controls remain paused.
   }
   else if(this.section==='catalogue')this.catalogue=await this.api.catalogueSearchSortedYear(this.catalogueYear,this.search,this.offset,this.catPageSize,this.catalogueSort,this.catalogueDirection);
   else if(this.section==='stats'){
    const y=Number(this.year),cash=this.statsCash;
    this.daily=[];this.stats={entry_count:'—',group_count:'—'};this.recordStatistics=null;this.statsFinanceError='';
    // The count-only statistics RPC is intentionally independent of the slow
    // anomaly calculation. Financial totals are requested ONLY for admins.
    const [daily,records,finance]=await Promise.allSettled([
     this.api.inventoryDaily(y,cash),
     this.api.inventoryRecordStatistics(y,cash),
     this.isAdmin?this.api.adminStats(y,cash):Promise.resolve(null)
    ]);
    if(loadToken!==this.statsLoadToken||this.section!=='stats'||Number(this.year)!==y||this.statsCash!==cash)return;
    if(records.status==='rejected')throw records.reason;
    const recordData=records.value;
    if(!recordData||!recordData.inventory||!recordData.catalogue)throw Error('Serveris neatgrieza ierakstu statistikas rādītājus. Pārbaudiet migrāciju 032.');
    this.daily=daily.status==='fulfilled'?daily.value||[]:[];
    this.recordStatistics=recordData;
    this.stats={entry_count:recordData.entry_count,group_count:recordData.group_count};
    if(this.isAdmin){
     if(finance.status==='fulfilled'&&finance.value)this.stats={...this.stats,invoice_total:finance.value.invoice_total,shelf_total:finance.value.shelf_total,difference:finance.value.difference};
     else this.statsFinanceError='Finanšu kopsummas neizdevās ielādēt.';
    }
   }
   else if(this.section==='review'){
    const y=Number(this.year),cash=this.statsCash,approved=this.anomalyShowApproved;
    this.diagnostics=null;this.diagnosticError='';this.anomalySelections.clear();this.anomalyDisplayedGroups=[];this.anomalyGroupCache.clear();this.anomalyExpandedGroups.clear();this.anomalyOpenBands.clear();
    // First render a scoped loading indicator. The navigation stays usable even
    // during a lengthy diagnostic RPC, and stale completions are discarded.
    this.shell();this.displaySection();
    if(y>=2026){
     try{
      const findings=await this.api.inventoryAnomalies(y,cash,approved);
      if(loadToken!==this.statsLoadToken||this.section!=='review'||Number(this.year)!==y||this.statsCash!==cash||this.anomalyShowApproved!==approved)return;
      if(!findings||!Array.isArray(findings.findings))throw Error('Serveris neatgrieza korektu ierakstu pārbaudes rezultātu');
      this.diagnostics=findings;
     }catch(error){
      if(loadToken!==this.statsLoadToken||this.section!=='review'||Number(this.year)!==y||this.statsCash!==cash||this.anomalyShowApproved!==approved)return;
      this.diagnosticError=error?.message||'Neizdevās nolasīt ierakstu pārbaudes datus';
     }
    }
    if(loadToken!==this.statsLoadToken||this.section!=='review')return;
    this.displaySection();return;
   }
   else if(this.section==='admin'&&this.isAdmin){
    this.users=(await this.api.adminUsers()).users||[];
    const counts=await this.api.adminUserCounts(this.year);
    this.userCounts=Object.fromEntries(counts.map(r=>[r.user_id,Number(r.entry_count)]));
    this.anomalyConfigError='';
    try{
     const incoming=await this.api.adminAnomalyThresholds();
     const problem=anomalySettingsSchemaProblem(incoming);
     if(problem){this.anomalyConfig=null;this.anomalyConfigError=problem;}
     else this.anomalyConfig=incoming;
    }catch(error){this.anomalyConfig=null;this.anomalyConfigError=error?.message||'Neizdevās nolasīt sliekšņus';}
    this.anomalyRulesError='';
    try{this.anomalyRulesConfig=await this.api.adminAnomalyRules();this.anomalyRulesDesired=null;this.anomalyRulesOptimistic=null;}catch(error){this.anomalyRulesConfig=null;this.anomalyRulesError=error?.message||'Neizdevās nolasīt pārbaudes noteikumus';}
   }
   if(this.section==='inventory'&&this.spotlightPending&&this.lastSavedEntry&&this.lastSavedEntry.year===Number(this.year)){
     const idx=this.inventory.findIndex(r=>this.groupIsHighlighted(r));
     if(idx!==-1){this.expandedRow=-1;this.expandedDetails=[];this.highlightEntryId=this.lastSavedEntry.entryId||'context';this.spotlightPending=false;}
   }
   this.shell();this.displaySection();
   if(this.section==='inventory'&&this.spotlightPending===false&&this.highlightEntryId)this.pulseInventorySpotlight();
   if(keepInput){const f=root.querySelector('#search-input');if(f){f.focus();f.setSelectionRange(f.value.length,f.value.length)}}
  }catch(e){this.shell();this.displaySection();this.toast(e.message,'error')}
  finally{if(loadingStats&&loadToken===this.statsLoadToken)document.querySelector('#stats-loading-backdrop')?.remove()}
 }
  displaySection(){const host=root.querySelector('#workspace');if(!host)return;
  if(this.dailyChartObserver){this.dailyChartObserver.disconnect();this.dailyChartObserver=null;}
  this.dailyChartWidth=0;
  host.innerHTML=this.banners()+(this.section==='entry'?this.entryView():this.section==='scanner'?this.scannerView():this.section==='inventory'?this.inventoryView():this.section==='catalogue'?this.catalogueView():this.section==='stats'?this.statsView():this.section==='review'?this.reviewView():this.adminView());
  if(this.section==='entry')this.updateEntryCodeWidth();
  this.dismissibleNotices(host);
  if(this.section==='stats')this.observeDailyChart();if(this.isAdmin)this.refreshSidebarFinance();
  if(this.section==='review'&&this.diagnostics&&!this.diagnosticError)this.hydrateAnomalyGroupsBatch().catch(()=>{});
  // Keep the single refresh control in the shared topbar at every viewport.
 }
 // Fixed initial snapshot and a separate, append-only session collection.
 // The record-count selector applies only to the starting snapshot, never to session arrivals.
 async ensureEntryFeed(){
  const year=Number(this.config.active_year);
  if(this.entryFeedHead!==null&&this.entryFeedYear===year)return;
  this.entryFeedYear=year;
  this.entryFeedHead=Number(await this.api.inventoryFeedHead(year));
  this.entryFeedCursor=this.entryFeedHead;
  this.entrySessionRows=new Map();
  await this.loadEntryRecent();
 }
 async loadEntryRecent(){
  if(!this.showEntryRecent)return;
  try{
   if(this.entryFeedHead===null||this.entryFeedYear!==Number(this.config.active_year)){
    const year=Number(this.config.active_year);
    this.entryFeedYear=year;
    this.entryFeedHead=Number(await this.api.inventoryFeedHead(year));
    this.entryFeedCursor=this.entryFeedHead;
    this.entrySessionRows=new Map();
   }
   this.entryInitialRows=[]; // Session-only panel: do not prepopulate with historical records.
   this.entryRecentError=false;
  }catch{
   this.entryRecentError=true;
  }
  this.renderEntryRecent();
 }
 async pollEntryFeed(){
  if(!this.showEntryRecent||this.entryFeedBusy||this.entryFeedHead===null)return;
  this.entryFeedBusy=true;
  const year=Number(this.config.active_year);
  const newIds=[];
  try{
   // Page through all committed additions in small bounded requests. No desktop refresh needed.
   for(let page=0;page<100;page++){
    const batch=await this.api.inventoryFeedPage(year,{after:this.entryFeedCursor,limit:200,ascending:true});
    if(!Array.isArray(batch)||!batch.length)break;
    for(const row of batch){
     const id=Number(row.feed_id);
     if(!Number.isSafeInteger(id)||id<=this.entryFeedCursor)continue;
     this.entryFeedCursor=id;
     this.entrySessionRows.set(id,row);
     if(row.action!=='void')newIds.push(id);
    }
    if(batch.length<200)break;
   }
   this.entryRecentError=false;
   if(newIds.length){newIds.forEach(x=>this.entryRecentPulse.add(x));this.renderEntryRecent();}
  }catch{this.entryRecentError=true;this.renderEntryRecent();}
  finally{this.entryFeedBusy=false;}
  if(newIds.length){
   setTimeout(()=>{
    for(const id of newIds)this.entryRecentPulse.delete(id);
    root.querySelectorAll('.entry-recent-table tr.is-pulsing').forEach(el=>el.classList.remove('is-pulsing'));
   },2000);
  }
 }
 get entryRecentRows(){
  const combined=new Map();
  for(const r of this.entryInitialRows||[])combined.set(Number(r.feed_id),r);
  for(const [id,r] of this.entrySessionRows)combined.set(id,r);
  return [...combined.values()].filter(r=>r.action!=='void').sort((a,b)=>Number(b.feed_id)-Number(a.feed_id));
 }
 renderEntryRecent(){const target=root.querySelector('#entry-recent-items');if(target)target.innerHTML=this.entryRecentBody();}
 entryRecentBody(){
  if(this.entryRecentError&&this.entryRecentRows.length===0)return '<div class="lookup-empty" role="status">Neizdevās ielādēt pēdējos ierakstus. Inventarizācijas ievade joprojām ir pieejama.</div>';
  if(!this.entryRecentRows.length)return '<div class="lookup-empty">Šajā sesijā vēl nav pievienotu ierakstu.</div>';
  let sessionToneIndex=0;
  return `<div class="table-wrap always-visible"><table class="data-table entry-recent-table"><thead><tr><th>Kods</th><th>Nosaukums</th><th>Svītrkods</th><th class="right">Daudzums</th><th>Mērv.</th><th class="right">PZ cena</th><th class="right">PL cena</th><th>Kase</th><th></th></tr></thead><tbody>${this.entryRecentRows.map((r,i)=>`<tr data-feed-id="${eattr(r.feed_id)}" class="${this.entryRecentPulse.has(Number(r.feed_id))?'is-pulsing':''} ${this.entrySessionRows.has(Number(r.feed_id))?'is-session-item session-tone-'+((sessionToneIndex++%2)?'b':'a'):''}"><td class="mono recent-code" title="${eattr(r.code||'')}">${esc(r.code||'—')}</td><td class="recent-name" title="${eattr(r.name)}">${esc(r.name)}</td><td class="mono recent-barcode" title="${eattr(r.barcode||'')}">${esc(r.barcode||'—')}</td><td class="right mono">${formatQty(r.quantity)}</td><td>${esc(unitLabel(r.unit))}</td><td class="right mono">${money(r.invoice_price)}</td><td class="right mono">${r.shelf_price==null?'—':money(r.shelf_price)}</td><td>${esc(cashLabel(r.cash))}</td><td><button type="button" class="btn small secondary" data-action="open-recent-entry" data-i="${i}" aria-label="Apskatīt ${eattr(r.name)} preču sarakstā">Apskatīt sarakstā</button></td></tr>`).join('')}</tbody></table></div>`;
 }
 entryRecentOptions(){return `<div class="entry-recent-options"><label class="entry-recent-toggle"><input type="checkbox" id="entry-recent-enabled" ${this.entryRecentEnabled?'checked':''}><span>Rādīt pēdējos ierakstus</span></label></div>`;}
 entryRecentView(){return `<section class="card entry-recent" ${!this.showEntryRecent?'hidden':''} aria-label="Pēdējās inventarizācijas pozīcijas"><div class="entry-recent-head"><h2>Pēdējie preču saraksta ieraksti</h2></div><div id="entry-recent-items">${this.entryRecentBody()}</div></section>`;}
scannerView(){
  const linked=!!this.mobilePairId;
  const succeeded=this.mobileScanSucceeded&&!linked;
  return `<section class="card remote-scanner-page"><div class="remote-scanner-head">${icon('phone',26)}<div><h2>Telefona skeneris</h2><p>${succeeded?'Nosūtīšana apstiprināta.':linked?'Savienojums ar datoru ir aktīvs.':'Savienojums ar datoru nav aktivizēts.'}</p></div></div>${succeeded?`<div class="remote-scan-success" role="status" aria-live="polite" aria-label="Svītrkods nosūtīts"><span class="remote-scan-success-circle" aria-hidden="true">${icon('check',62)}</span><strong>Svītrkods nosūtīts</strong><p>Savienojums ar datoru ir pārtraukts.</p></div>`:linked?`<div class="remote-scanner-video" id="remote-scanner-video"><video id="remote-video" autoplay muted playsinline></video><div class="barcode-target"></div><button type="button" class="camera-torch-btn" data-action="toggle-torch" data-scanner="remote" aria-pressed="false" aria-label="Ieslēgt kameras apgaismojumu" disabled>☀ Gaisma nav pieejama</button></div><div class="camera-tune-controls" data-camera-controls="remote"><label class="camera-tune-zoom" hidden>Tālummaiņa <input type="range" data-camera-zoom="remote" min="1" max="4" step="0.1" value="1"><output data-camera-zoom-value="remote">1×</output></label><label class="camera-tune-focus" hidden>Fokuss (tuvāk) <input type="range" data-camera-focus="remote" min="0" max="1" step="0.1" value="0"><output data-camera-focus-value="remote">Auto</output></label></div><p class="camera-scanner-help">Ja tuvumā attēls ir izplūdis, nedaudz attālini kameru un izmanto tālummaiņu vai fokusa slēdzi, ja tas ir pieejams.</p><div class="remote-scanner-controls"><button type="button" class="btn secondary" data-action="remote-start-camera">${icon('scan',16)} Ieslēgt kameru</button><label class="btn secondary barcode-photo-btn" for="remote-barcode-photo">${icon('camera',16)} Uzņemt fotoattēlu</label><input type="file" accept="image/*" capture="environment" id="remote-barcode-photo" hidden><div class="form-field"><label for="remote-manual-barcode">Svītrkods (manuāli)</label><div class="field-row"><input class="field" id="remote-manual-barcode" inputmode="text" ${autocompleteOff} maxlength="100" placeholder="Ievadiet svītrkodu"><button type="button" class="btn primary" data-action="remote-send-manual">Nosūtīt</button></div></div></div>`:`<div class="notice info remote-scanner-idle">Lai izmantotu skeneri, datorā pie svītrkoda lauka aktivizējiet savienojuma pogu.</div>`}${!succeeded?`<p class="remote-scan-status" id="remote-scan-status" role="status">${esc(this.mobileScanMessage)}</p>`:''}</section>`;
 }
 updateDesktopPairButton(){
  const button=root.querySelector('.remote-desktop-btn');if(!button)return;
  button.classList.toggle('is-active',!!this.desktopPairId);
  button.setAttribute('aria-pressed',this.desktopPairId?'true':'false');
  const title=this.desktopPairId?'Pārtraukt telefona savienojumu':'Savienot telefona skeneri';
  button.title=title;button.setAttribute('aria-label',title);
  button.disabled=this.desktopPairBusy;
 }
 async toggleDesktopPair(){
  if(this.desktopPairBusy)return;
  this.desktopPairBusy=true;this.updateDesktopPairButton();
  try{
   if(this.desktopPairId){const old=this.desktopPairId;this.desktopPairId=null;await this.api.remoteScannerCancel(old);this.toast('Telefona savienojums pārtraukts');}
   else{
    const id=crypto.randomUUID();await this.api.remoteScannerActivate(id);this.desktopPairWarningShown=false;
    if(this.section!=='entry'){await this.api.remoteScannerCancel(id);return;}
    this.desktopPairId=id;this.toast('Telefona skeneris aktivizēts uz 5 minūtēm');
   }
  }finally{this.desktopPairBusy=false;this.updateDesktopPairButton()}
 }
 async pollDesktopPair(){
  if(!this.desktopPairId||this.desktopPairBusy)return;
  const id=this.desktopPairId;
  this.desktopPairBusy=true;
  try{
   const r=await this.api.remoteScannerReceive(id);
   this.desktopPairWarningShown=false;
   if(this.desktopPairId!==id)return;
   if(r?.status==='closed'){this.desktopPairId=null;this.updateDesktopPairButton();this.toast('Telefona skenera savienojums beidzies');}
   else if(r?.status==='received'){
    this.desktopPairId=null;this.updateDesktopPairButton();
    const barcode=String(r.barcode||'').trim();
    if(barcode&&this.section==='entry'){
     this.readQuickDraft();this.fillQuickDraft({barcode});
     try{await this.handleBarcodeLookup(barcode)}catch(e){this.toast(e.message||'Kataloga meklēšana neizdevās','error')}
     if(!this.entryBarcodeFallback)this.toast('Svītrkods saņemts no telefona');
    }
   }
  }catch(e){if(this.desktopPairId===id&&!this.desktopPairWarningShown){this.desktopPairWarningShown=true;this.toast('Neizdevās pārbaudīt telefona savienojumu; mēģināšu atkārtoti.','warn')}}
  finally{this.desktopPairBusy=false;this.updateDesktopPairButton()}
 }
 async pollMobilePair(){
  if(this.section!=='scanner'||this.mobilePairBusy||this.mobileSendBusy||!this.me)return;
  this.mobilePairBusy=true;
  try{
   const rows=await this.api.remoteScannerMobileState();
   if(this.section!=='scanner'||this.mobileSendBusy)return;
   const next=rows?.[0]?.request_id||null;
   if(next&&next===this.lastCompletedMobilePairId)return;
   if(next!==this.mobilePairId){
    this.stopRemoteScanner();this.mobilePairId=next;
    if(next){this.mobileScanSucceeded=false;this.lastCompletedMobilePairId=null;}
    if(next)this.mobileScanMessage='Noskenējiet svītrkodu. Pēc veiksmīgas nosūtīšanas savienojums tiks pārtraukts.';
    this.displaySection();
    if(next){
     const iOS=/iPad|iPhone|iPod/i.test(navigator.userAgent)||(/Macintosh/i.test(navigator.userAgent)&&navigator.maxTouchPoints>1);
     if(iOS)this.setMobileScanMessage('Savienojums aktīvs. Nospied “Ieslēgt kameru”, lai Safari piešķirtu kameras atļauju.');
     else this.startRemoteScanner().catch(()=>{});
    }
   }
  }catch(e){if(this.section==='scanner')this.setMobileScanMessage('Savienojumu pašlaik nevar pārbaudīt. Mēģināšu atkārtoti.')}
  finally{this.mobilePairBusy=false}
 }
 stopRemoteScanner(){
  if(this.remoteScannerTimer)clearTimeout(this.remoteScannerTimer);
  this.remoteScannerTimer=null;
  const s=this.remoteScanner;this.remoteScanner=null;if(s)s.active=false;
  if(s?.stream)s.stream.getTracks().forEach(t=>t.stop());
 }
 async startRemoteScanner(){
  const id=this.mobilePairId;
  if(this.section!=='scanner'||!id||this.remoteScanner)return;
  const box=root.querySelector('#remote-scanner-video'),video=root.querySelector('#remote-video');
  if(!box||!video)return;
  if(!navigator.mediaDevices?.getUserMedia){
   this.setMobileScanMessage('Kamera nav pieejama. Pamēģini svītrkoda fotoattēlu vai manuālu ievadi.');return;
  }
  try{
   const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false});
   if(this.section!=='scanner'||this.mobilePairId!==id){stream.getTracks().forEach(t=>t.stop());return;}
   const scanner={id,stream,active:true};this.remoteScanner=scanner;
   video.srcObject=stream;await video.play();await this.bindTorchButton(scanner,'remote');
   const detector=createBarcodeVideoDecoder();
   scanner.decoder=detector;
   const scan=async()=>{
    if(this.remoteScanner!==scanner||this.mobilePairId!==id||this.section!=='scanner')return;
    if(!document.hidden){
     try{
      const found=await detector.detect(video);
      if(this.remoteScanner!==scanner||this.mobilePairId!==id||this.section!=='scanner')return;
      if(found[0]?.rawValue){await this.remoteSendCode(found[0].rawValue);return;}
     }catch{}
    }
    if(this.remoteScanner===scanner)this.remoteScannerTimer=setTimeout(scan,detector.engine==='native'?200:300);
   };scan();
  }catch{this.stopRemoteScanner();this.setMobileScanMessage('Kamera nav pieejama. Pārbaudi atļaujas, mēģini svītrkoda fotoattēlu vai ievadi kodu manuāli.')}
 }
 setMobileScanMessage(value){this.mobileScanMessage=value;const el=root.querySelector('#remote-scan-status');if(el)el.textContent=value;}
 async remoteSendCode(value){
  const id=this.mobilePairId,code=String(value||'').trim();
  if(!id||this.mobileSendBusy||!code)return;
  this.stopRemoteScanner();
  this.mobileSendBusy=true;
  try{
   const ok=await this.api.remoteScannerSend(id,code);
   if(this.mobilePairId!==id)return;
   this.mobilePairId=null;
   this.mobileScanSucceeded=ok===true;
   this.lastCompletedMobilePairId=ok===true?id:null;
   this.mobileScanMessage=ok?'Svītrkods nosūtīts datoram. Savienojums aizvērts.':'Savienojums ir beidzies. Aktivizējiet to atkārtoti datorā.';
   this.displaySection();
  }catch(e){this.mobileScanSucceeded=false;this.mobileScanMessage=e.message;this.mobilePairId=null;this.displaySection()}
  finally{this.mobileSendBusy=false}
 }
 resetBarcodeFallback(){this.entryBarcodeFallbackDismissedFor='';this.entryBarcodeFallbackCode='';this.entryBarcodeFallback=false;this.entryLinkedCatalogue=null;}
 barcodeNotFoundNotice(){this.entryBarcodeFallbackDismissedFor='';root.querySelectorAll('.toast.scan-miss').forEach(el=>el.remove());this.toast('Svītrkods nav atrasts. Meklē pēc koda vai nosaukuma.','scan-miss',3500);}
 barcodeFallbackMarkup(){
  const barcode=this.entryBarcodeFallbackCode;
  if(barcode&&this.entryBarcodeFallbackDismissedFor===barcode)return '';
  if(!barcode||String(this.entryDraft.barcode||'').trim()!==barcode)return '';
  const linked=this.entryLinkedCatalogue;
  if(linked)return `<div class="barcode-fallback-banner is-linked"><span>${icon('check',19)} <strong>Izvēlēta kataloga prece bez svītrkoda:</strong> ${esc(linked.code||'Bez koda')} · ${esc(linked.name)}. Saglabājot ievadi, svītrkods <span class="mono">${esc(barcode)}</span> tiks piesaistīts pēc datubāzes pārbaudes.</span></div>`;
  return ''; // Unmatched barcodes use a short transient toast, not a persistent banner.
 }
 entryView(){
  const x=this.entryDraft,disabled=!this.current?'disabled':'';
  const searchInput=(id,label,value,placeholder,maxlength)=>`<div class="form-field search-entry-field"><label for="${id}">${esc(label)}</label><div class="clearable-input"><input class="field" id="${id}" value="${eattr(value)}" placeholder="${esc(placeholder)}" maxlength="${maxlength}" ${autocompleteOff} ${disabled}><button class="clear-entry-field" type="button" data-action="clear-entry-field" data-field="${id}" title="Notīrīt ${esc(label.toLowerCase())}" aria-label="Notīrīt ${esc(label.toLowerCase())}" ${disabled}>${icon('close',14)}</button></div></div>`;
  return `<div class="entry-workspace">
    <section class="entry-search-sticky card" aria-label="Preces meklēšana un ievade">
      <div class="entry-heading"><h2>Preces identificēšana</h2></div>
      <div class="entry-search-fields">${searchInput('e-code','Preces kods',x.code,'Kods',50)}${searchInput('e-name','Nosaukums *',x.name,'Nosaukums',200)}<div class="form-field search-entry-field"><label for="e-barcode">Svītrkods</label><div class="clearable-input barcode-search"><span class="barcode-input-wrap"><input class="field" id="e-barcode" value="${eattr(x.barcode)}" maxlength="100" ${autocompleteOff} inputmode="numeric" placeholder="Svītrkods" ${disabled}><button class="clear-entry-field" type="button" data-action="clear-entry-field" data-field="e-barcode" aria-label="Notīrīt svītrkodu" ${disabled}>${icon('close',14)}</button></span><button class="btn secondary remote-desktop-btn ${this.desktopPairId?'is-active':''}" type="button" data-action="toggle-remote-scanner" aria-pressed="${this.desktopPairId?'true':'false'}" title="${this.desktopPairId?'Pārtraukt telefona savienojumu':'Aktivizēt skenēšanu no telefona'}" aria-label="${this.desktopPairId?'Pārtraukt telefona savienojumu':'Savienot telefona skeneri'}" ${disabled}>${icon('phone',18)}</button><button class="btn secondary scan-sticky" type="button" data-action="scan-entry" ${disabled}>${icon('scan',17)} Skenēt</button></div></div></div>
      <div id="entry-barcode-prefix" class="entry-barcode-prefix" aria-live="polite" ${!barcodePrefixAdvice(x.barcode)?'hidden':''}>${this.barcodePrefixMarkup()}</div>
      <div id="entry-barcode-fallback" class="entry-barcode-fallback" role="status" aria-live="polite" ${!this.barcodeFallbackMarkup()?'hidden':''}>${this.barcodeFallbackMarkup()}</div>
    </section>
    <section class="card entry-catalogue" id="entry-catalogue-panel" ${!this.entryCatalogueOpen||!this.entrySearchEnabled?'hidden':''} aria-label="Kataloga meklēšanas rezultāti"><header class="entry-catalogue-heading"><h2>Kataloga rezultāti</h2></header><div class="entry-results" id="entry-results" role="status" aria-live="polite">${this.renderEntryResults()}</div></section>
    <section class="card entry-form"><form id="quick-entry-form" autocomplete="off" novalidate><div class="entry-heading"><h2>Inventarizācijas ieraksts</h2></div><fieldset ${disabled} class="entry-fieldset"><div class="entry-fields">
      <div class="form-field entry-price"><label for="e-pz">Pavadzīmes cena *</label><div class="clearable-input monetary-input"><span class="currency-prefix" aria-hidden="true">€</span><input class="field" id="e-pz" ${autocompleteOff} inputmode="decimal" value="${eattr(inputPz(x.invoice_price))}"><button class="clear-entry-field" type="button" data-action="clear-entry-field" data-field="e-pz" aria-label="Notīrīt pavadzīmes cenu">${icon('close',14)}</button></div></div>
      <div class="form-field entry-price"><label for="e-pl">Plaukta cena *</label><div class="clearable-input monetary-input"><span class="currency-prefix" aria-hidden="true">€</span><input class="field" id="e-pl" ${autocompleteOff} inputmode="decimal" value="${eattr(inputMoney(x.shelf_price))}"><button class="clear-entry-field" type="button" data-action="clear-entry-field" data-field="e-pl" aria-label="Notīrīt plaukta cenu">${icon('close',14)}</button></div></div>
      <div class="entry-qty-cash-row"><div class="form-field entry-quantity"><div class="qty-labels"><label for="e-qty">Daudzums *</label><label for="e-unit">Mērvienība</label></div><div class="qty-row"><div class="qty-control"><button type="button" class="qty-btn qty-minus" data-action="qty-minus" aria-label="Samazināt daudzumu">−</button><input class="field qty-input" id="e-qty" ${autocompleteOff} inputmode="decimal" value="${eattr(x.quantity)}"><button type="button" class="qty-btn qty-plus" data-action="qty-plus" aria-label="Palielināt daudzumu">+</button></div><select class="field entry-unit-select" id="e-unit">${options(unitChoices,x.unit)}</select></div></div>
      <div class="form-field entry-floor"><span class="cash-label">Kase</span><div class="cash-options" role="group" aria-label="Kase">${cashOptions.map(v=>`<button type="button" class="cash-choice ${x.cash===v?'is-selected':''}" data-action="select-entry-cash" data-cash="${eattr(v)}" aria-pressed="${x.cash===v?'true':'false'}">${esc(cashLabel(v))}</button>`).join('')}</div></div></div>
      <div class="form-field entry-comment"><label for="e-note">Komentārs</label><div class="clearable-input"><input class="field" id="e-note" ${autocompleteOff} value="${eattr(x.note)}" maxlength="255"><button class="clear-entry-field" type="button" data-action="clear-entry-field" data-field="e-note" aria-label="Notīrīt komentāru">${icon('close',14)}</button></div></div>
    </div><div class="entry-bottom"><div class="inline-msg" id="quick-entry-warning"></div><div class="entry-actions"><button class="btn secondary" type="button" data-action="clear-entry">Notīrīt</button><button class="btn primary" type="submit">Saglabāt</button></div></div></fieldset></form></section>
    ${this.entryRecentOptions()}
    ${this.entryRecentView()}
  </div>`;
 }
 entrySearchFilters(){
  const code=String(this.entryDraft.code||'').trim(),name=String(this.entryDraft.name||'').trim(),barcode=String(this.entryDraft.barcode||'').trim();
  if(this.entryBarcodeFallback){
   if(code.length<2&&name.length<3)return {code:'',name:'',barcode:''};
   return {code,name,barcode:''};
  }
  const sufficient=code.length>=2||name.length>=3||/^\d{7,}$/.test(barcode);
  if(!sufficient&&!this.entryForceSearch)return {code:'',name:'',barcode:''};
  return {code,name,barcode:/^\d+$/.test(barcode)?barcode:''};
 }
 entryHasSufficientQuery(){return Object.values(this.entrySearchFilters()).some(Boolean)}

 renderEntryResults(){
  if(this.entrySearchState==='loading')return '<div class="lookup-empty lookup-loading" role="status">Meklējam katalogā…</div>';
  if(this.entrySearchState==='error')return '<div class="lookup-empty">Meklēšana neizdevās. Pārbaudi savienojumu un mēģini vēlreiz.</div>';
  if(this.entrySearchState==='empty')return `<button type="button" class="lookup-empty dismiss-empty-results" data-action="dismiss-empty-catalogue">${this.entryBarcodeFallback?'Pēc koda un nosaukuma katalogā nekas nav atrasts.':'Katalogā nekas nav atrasts.'} <span>Pieskarties, lai aizvērtu</span></button>`;
  if(this.entrySearchState!=='results')return this.entryBarcodeFallback?'<div class="lookup-empty">Ievadi vismaz 2 koda vai 3 nosaukuma rakstzīmes, lai meklētu bez svītrkoda filtra.</div>':'<div class="lookup-empty">Meklēšana sākas no 2 koda rakstzīmēm, 3 nosaukuma rakstzīmēm vai 7 svītrkoda cipariem.</div>';
  const rows=(this.entryResults||[]).map((r,i)=>`<button type="button" class="lookup-row compact-lookup" data-action="pick-entry-catalogue" data-i="${i}" title="${eattr(r.name)}"><span class="lookup-code mono">${esc(r.code||'—')}</span><span class="lookup-row-name">${esc(r.name)}</span><span class="lookup-prices mono">${compactMoney(r.invoice_price)} <span class="price-separator">|</span> ${compactMoney(r.shelf_price)}</span><span class="lookup-year mono">${esc(r.source_year??'—')}</span></button>`).join('');
  return rows+(this.entryResultsHasMore||this.entryResultsLoadingMore?`<button type="button" class="entry-load-more" data-action="entry-load-more" ${this.entryResultsLoadingMore?'disabled':''}>${this.entryResultsLoadingMore?'Ielādējam nākamos…':this.entryResultsMoreError?'Ielāde neizdevās — mēģināt vēlreiz':'Rādīt nākamos rezultātus'}</button>`:'');
 }
 async lookupEntry(){
  const seq=++this.entrySeq;
  if(!this.entrySearchEnabled||!this.entryHasSufficientQuery()||this.section!=='entry'){this.entrySearchState='idle';this.entryCatalogueOpen=false;this.updateEntryResults();return}
  const params=this.entrySearchFilters();
  this.entryResults=[];this.entryResultsHasMore=false;this.entryResultsLoadingMore=false;this.entryResultsMoreError=false;this.entrySearchParams=params;
  this.entrySearchState='loading';this.entryCatalogueOpen=true;this.updateEntryResults();
  try{
   const results=await this.api.catalogueSearchFields(params,0,ENTRY_SEARCH_PAGE_SIZE);
   if(seq!==this.entrySeq||this.section!=='entry'||!this.entrySearchEnabled)return;
   if(['code','name','barcode'].some(k=>params[k]!==this.entrySearchFilters()[k]))return;
   this.entryResults=Array.isArray(results)?results:[];
   this.entryResultsHasMore=this.entryResults.length===ENTRY_SEARCH_PAGE_SIZE;
   this.entrySearchState=this.entryResults.length?'results':'empty';this.entryNoMatchAwaitNext=!this.entryResults.length;
   if(!this.entryBarcodeFallback&&!this.entryResults.length&&params.barcode){
    // Also support USB/Bluetooth scanners that type into the barcode input,
    // not only the camera/remote scanner which calls handleBarcodeLookup().
    const scanned=String(this.entryDraft.barcode||'').trim();
    if(scanned===params.barcode){
     this.entryBarcodeFallbackCode=scanned;this.entryBarcodeFallback=true;this.entrySearchSuppressed=false;
     this.barcodeNotFoundNotice();
     if(params.code||params.name){await this.lookupEntry();return;}
     this.entrySearchState='idle';this.entryCatalogueOpen=true;
    }
   }
   this.updateEntryResults();
   const scroller=root.querySelector('#entry-results');if(scroller)scroller.scrollTop=0;
  }catch(e){if(seq===this.entrySeq){this.entrySearchState='error';this.entryNoMatchAwaitNext=false;this.updateEntryResults();this.toast(e.message||'Kataloga meklēšana neizdevās','error')}}
 }
 async loadMoreEntryResults(){
  if(this.section!=='entry'||!this.entryCatalogueOpen||!this.entrySearchEnabled||this.entrySearchState!=='results'||!this.entryResultsHasMore||this.entryResultsLoadingMore||!this.entrySearchParams)return;
  const seq=this.entrySeq,params={...this.entrySearchParams},offset=this.entryResults.length;
  this.entryResultsLoadingMore=true;this.entryResultsMoreError=false;this.updateEntryResults();
  try{
   const rows=await this.api.catalogueSearchFields(params,offset,ENTRY_SEARCH_PAGE_SIZE);
   if(seq!==this.entrySeq||this.section!=='entry'||!this.entryCatalogueOpen||!this.entrySearchEnabled)return;
   const page=Array.isArray(rows)?rows:[];
   this.entryResults.push(...page);
   this.entryResultsHasMore=page.length===ENTRY_SEARCH_PAGE_SIZE;
  }catch(e){if(seq===this.entrySeq){this.entryResultsMoreError=true;this.toast('Neizdevās ielādēt nākamos kataloga rezultātus','error')}}
  finally{if(seq===this.entrySeq){this.entryResultsLoadingMore=false;this.updateEntryResults();}}
 }
 dismissEmptyCatalogue(){if(this.entrySearchState!=='empty')return;this.entryNoMatchAwaitNext=false;this.entryCatalogueOpen=false;this.entrySearchState='idle';this.updateEntryResults();}
 barcodePrefixMarkup(){
  const advice=barcodePrefixAdvice(this.entryDraft.barcode);if(!advice)return '';
  return `<span>Pārbaudi svītrkodu: <strong>${esc(advice.raw)}</strong>. ${advice.candidate?'Iespējams lieks prefikss.':'Iespējams lieks prefikss; pārbaudi oriģinālo kodu.'}</span>${advice.candidate?`<button class="btn secondary" type="button" data-action="correct-entry-barcode" ${!this.current?'disabled':''}>Labot uz ${esc(advice.candidate)}</button>`:''}`;
 }
 updateEntryBarcodePrefix(){
  const node=root.querySelector('#entry-barcode-prefix');if(!node)return;
  const html=this.barcodePrefixMarkup();if(node.innerHTML!==html)node.innerHTML=html;node.hidden=!html;
 }
 // Mobile grid sizing is derived from the current input's actual font metrics.
 // The CSS variable is ignored by the existing desktop/tablet grid rules.
 updateEntryCodeWidth(){
  const fields=root.querySelector('.entry-search-fields'),field=root.querySelector('#e-code');
  if(!fields||!field)return;
  const text=field.value;
  let width=90;
  if(text){
   let textWidth=Array.from(text).length*12,reserve=38;
   try{
    const style=getComputedStyle(field);
    const px=value=>parseFloat(value)||0;
    reserve=Math.max(38,px(style.paddingLeft)+px(style.paddingRight)+px(style.borderLeftWidth)+px(style.borderRightWidth)+3);
    const ctx=this.entryCodeMeasureContext||(this.entryCodeMeasureContext=document.createElement('canvas').getContext('2d'));
    if(ctx){
     ctx.font=`${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
     textWidth=ctx.measureText(text).width+px(style.letterSpacing)*Array.from(text).length;
    }
   }catch{/* Conservative per-character fallback if font measurement is unavailable. */}
   width=Math.min(150,Math.max(90,Math.ceil(textWidth+reserve)));
  }
  const value=width+'px';
  if(fields.style.getPropertyValue('--entry-code-width')!==value)fields.style.setProperty('--entry-code-width',value);
 }
 confirmBarcodeField(id){
  const field=root.querySelector('#'+id);const advice=barcodePrefixAdvice(field?.value);
  if(!advice)return true;
  if(advice.candidate&&window.confirm(`Svītrkods ${advice.raw}: iespējams lieks prefikss. Vai aizstāt ar ${advice.candidate}?`)){
   field.value=advice.candidate;if(this.modal)this.modal.requestId=null;return true;
  }
  return window.confirm(`Pārbaudīts svītrkods ${advice.raw}. Vai saglabāt nemainītu?`);
 }
 updateEntryResults(){const panel=root.querySelector('#entry-catalogue-panel');if(panel)panel.hidden=!this.entryCatalogueOpen||!this.entrySearchEnabled;const target=root.querySelector('#entry-results');if(target){const top=target.scrollTop;target.innerHTML=this.renderEntryResults();target.scrollTop=top}const notice=root.querySelector('#entry-barcode-fallback');if(notice){const html=this.barcodeFallbackMarkup();notice.hidden=!html;notice.innerHTML=html;this.dismissibleNotices(notice)}this.updateEntryBarcodePrefix()}
 handleEntrySearchChange({clearing=false}={}){
  const wasEmpty=this.entrySearchState==='empty';
  this.entrySeq++;this.entryResultsHasMore=false;this.entryResultsLoadingMore=false;this.entryResultsMoreError=false;this.entrySearchParams=null;
  this.entryQuery=[this.entryDraft.code,this.entryDraft.name,this.entryDraft.barcode].map(v=>v.trim()).filter(Boolean).join(' ');
  if(clearing){this.entryForceSearch=true;this.entrySearchSuppressed=false;}
  else if(!this.entryBarcodeFallback&&(wasEmpty||this.entrySearchSuppressed)){this.entrySearchSuppressed=true;this.entryCatalogueOpen=false;this.entrySearchState='idle';this.updateEntryResults();return;}
  this.entryNoMatchAwaitNext=false;
  if(!this.entryHasSufficientQuery()){this.entryForceSearch=false;this.entryCatalogueOpen=this.entryBarcodeFallback;this.entrySearchState='idle';this.updateEntryResults();return;}
  this.entrySearchState='loading';this.entryCatalogueOpen=true;this.updateEntryResults();this.debouncedSearch();
 }

 readQuickDraft(){
  const map={code:'e-code',barcode:'e-barcode',name:'e-name',invoice_price:'e-pz',shelf_price:'e-pl',cash:'e-cash',unit:'e-unit',quantity:'e-qty',note:'e-note'};
  for(const [k,id] of Object.entries(map)){const f=root.querySelector('#'+id);if(f)this.entryDraft[k]=f.value}
  this.updateEntryCodeWidth();this.updateEntryBarcodePrefix();
 }
 fillQuickDraft(values){
  this.entryDraft={...this.entryDraft,...values};
  const map={code:'e-code',barcode:'e-barcode',name:'e-name',invoice_price:'e-pz',shelf_price:'e-pl',cash:'e-cash',unit:'e-unit',quantity:'e-qty',note:'e-note'};
  for(const [k,id] of Object.entries(map)){const f=root.querySelector('#'+id);if(f)f.value=this.entryDraft[k]??''}
  this.updateEntryCodeWidth();this.updateEntryBarcodePrefix();
  root.querySelectorAll('.cash-choice').forEach(b=>{const selected=b.dataset.cash===this.entryDraft.cash;b.classList.toggle('is-selected',selected);b.setAttribute('aria-pressed',selected?'true':'false')});
  this.entryRequestId=null;this.quickPriceWarning();
 }
 pickEntryProduct(item){
  const focused=document.activeElement;if(isIOSKeyboardClient()&&focused?.matches?.('#e-code,#e-name,#e-barcode'))focused.blur();
  this.readQuickDraft();
  const x=this.entryDraft;
  const barcode=String(x.barcode||'').trim();
  if(this.entryBarcodeFallback&&barcode===this.entryBarcodeFallbackCode&&String(item.barcode||'').trim()&&String(item.barcode).trim()!==barcode){
   this.toast('Šai kataloga precei jau ir cits svītrkods. Lai izmantotu šo preci, vispirms pārbaudi un notīri ieskenēto svītrkodu.','warn');
   return;
  }
  const claim=this.entryBarcodeFallback&&barcode===this.entryBarcodeFallbackCode&&!String(item.barcode||'').trim();
  this.entryLinkedCatalogue=claim?{item_id:item.item_id,revision:Number(item.revision),code:item.code||'',name:item.name,invoice_price:item.invoice_price,barcode}:null;
  if(!claim)this.resetBarcodeFallback();
  const sameIdentity=String(x.code||'').trim()===String(item.code||'').trim()&&String(x.name||'').trim()===String(item.name||'').trim()&&(!x.barcode||String(x.barcode).trim()===String(item.barcode||'').trim());
  const keepPrice=sameIdentity&&Boolean(x.invoice_price||x.shelf_price);
  this.fillQuickDraft({code:item.code??'',name:item.name??'',invoice_price:keepPrice&&x.invoice_price?x.invoice_price:inputPz(item.invoice_price),shelf_price:keepPrice&&x.shelf_price?x.shelf_price:inputMoney(item.shelf_price),barcode:item.barcode||x.barcode||'',...(item.unit&&!this.entryUnitManual?{unit:item.unit}:{})});
  // Quantity is always user-owned and is never changed when choosing a catalogue item.
  this.debouncedSearch?.cancel?.();this.barcodeLookupSeq=(this.barcodeLookupSeq||0)+1;
  this.entryCatalogueOpen=false;this.entrySearchState='idle';this.entryNoMatchAwaitNext=false;this.entrySeq++;this.updateEntryResults(); // Keep scanned/selected item readable; do not summon the mobile keyboard.
 }
 quickPriceWarning(){
  const f=root.querySelector('#quick-entry-warning');if(!f)return;
  const pz=this.entryDraft.invoice_price,pl=this.entryDraft.shelf_price;
  if(this.entryLinkedCatalogue&&pz&&String(pz).replace(',','.')!==String(this.entryLinkedCatalogue.invoice_price).replace(',','.')){
   try{if(dec4(pz)!==dec4(this.entryLinkedCatalogue.invoice_price)){f.textContent='PZ cena mainīta — saglabājot pārbaudīsim jaunu variantu.';return}}catch{}
  }
  f.textContent=(['0','0.0','0.00','0,0','0,00'].includes(pz)||['0','0.0','0.00','0,0','0,00'].includes(pl))?'Cena 0,00 € nav atļauta.':(pz&&pl&&Number(safeNum(pl))<Number(safeNum(pz))?'Brīdinājums: plaukta cena ir mazāka par pavadzīmes cenu.':'');
 }
inventoryView(){return `<div class="layout-stack"><div class="toolbar">${this.yearFilter('inventory-year-select',this.year,this.inventoryYears)}<div class="search-field has-clear-search">${icon('search',18)}<input id="search-input" ${autocompleteOff} placeholder="Kods, nosaukums vai svītrkods" value="${eattr(this.search)}" aria-label="Meklēt ievadītās preces pēc koda, nosaukuma vai svītrkoda"><button type="button" class="clear-entry-field clear-search-field" data-action="clear-search" aria-label="Notīrīt meklēšanu" title="Notīrīt">${icon('close',14)}</button></div><select class="field" id="cash-select" aria-label="Kase">${options(cashFilter,this.cash)}</select><select class="field" id="inventory-sort" aria-label="Kārtot preču sarakstu pēc">${options([{value:'recent',label:'Pievienošanas laiks'},{value:'alpha',label:'Nosaukums'},{value:'code',label:'Preces kods'},{value:'barcode',label:'Svītrkods'},{value:'quantity',label:'Daudzums'},{value:'unit',label:'Mērvienība'},{value:'invoice_price',label:'Pavadzīmes cena'},{value:'shelf_price',label:'Plaukta cena'},{value:'invoice_total',label:'Pavadzīmes summa'},{value:'shelf_total',label:'Plaukta summa'},{value:'entry_count',label:'Ievažu skaits'},{value:'cash',label:'Kase'}],this.inventorySort)}</select><select class="field sort-direction" id="inventory-direction" aria-label="Preču saraksta secība">${options([{value:'asc',label:'↑ Augoši'},{value:'desc',label:'↓ Dilstoši'}],this.inventoryDirection)}</select>${this.isAdmin?`<select class="field" id="inventory-user" aria-label="Ieraksta autors">${options([{value:'',label:'Visi lietotāji'},...this.users.map(u=>({value:u.id,label:u.display_name||u.email_address}))],this.inventoryUser)}</select>`:''}<label class="page-size">Rindas lapā <select class="field" id="inventory-page-size">${options([25,50,100],this.invPageSize)}</select></label></div>${this.inventoryTable()}</div>`}
 groupIsHighlighted(g){const h=this.lastSavedEntry;if(!h||Number(h.year)!==Number(this.year))return false;if(h.name&&g.name!==h.name)return false;if(h.code&&String(g.code||'')!==String(h.code))return false;for(const k of ['invoice_price','shelf_price']){if(h[k]!==undefined&&h[k]!==null&&String(g[k]??'')!==String(h[k])){if(Number(g[k])!==Number(h[k]))return false}}if(h.cash&&g.cash!==h.cash)return false;if(h.unit&&g.unit!==h.unit)return false;return true}
 groupIsUnread(g){return typeof g.has_unread==='boolean'?g.has_unread:Number(g.last_feed_id||0)>Number(this.inventorySeenCursor||0);}
 pulseInventorySpotlight(){
  const id=this.highlightEntryId;
  const groupIndex=this.inventory.findIndex(g=>this.groupIsHighlighted(g));
  const el=groupIndex>=0?root.querySelector('.group-row[data-i="'+groupIndex+'"]'):null;
  if(el){el.scrollIntoView({block:'center',behavior:'auto'});el.classList.add('spotlight-once');
    if(groupIndex>=0)root.querySelector('.compact-mobile-row[data-i="'+groupIndex+'"]')?.classList.add('spotlight-once');
    clearTimeout(this.spotlightTimer);this.spotlightTimer=setTimeout(()=>{
      root.querySelectorAll('.spotlight-once').forEach(n=>{n.classList.remove('spotlight-once');n.classList.add('spotlight-settled')});
      this.highlightEntryId=null;this.lastSavedEntry=null;
    },1750);
  }else{this.highlightEntryId=null;this.lastSavedEntry=null;}
 }
 detailsMarkup(){const arr=this.expandedDetails||[],g=this.inventory[this.expandedRow];
  return `<div class="expanded-wrap"><div class="expanded-title">Atsevišķās ievades (${arr.length})</div><div class="detail-scroll" role="region" aria-label="Atsevišķo preču ievadu tabula" tabindex="0"><div class="detail-grid"><div class="detail-inline detail-header" aria-hidden="true"><span>Kods</span><span>Nosaukums</span><span>Daudzums</span><span>Vien.</span><span>PZ cena</span><span>PL cena</span><span>PZ summa</span><span>PL summa</span><span>Kase</span><span>Autors / laiks</span><span>Darbības</span></div>${arr.map((d,i)=>`<div class="detail-record" data-entry-id="${eattr(d.entry_id)}"><div class="detail-inline"><span class="detail-code mono" title="${eattr(g?.code||'')}">${esc(g?.code||'—')}</span><span class="detail-name" title="${eattr(g?.name||'')}">${esc(g?.name||'Prece')}</span><span class="detail-qty mono">${formatQty(d.quantity)}</span><span class="detail-unit">${esc(unitLabel(d.unit))}</span><span class="detail-price-pz mono" title="${eattr(money(d.invoice_price??g?.invoice_price))}">${money(d.invoice_price??g?.invoice_price)}</span><span class="detail-price-pl mono" title="${eattr(d.shelf_price==null&&g?.shelf_price==null?'—':money(d.shelf_price??g?.shelf_price))}">${d.shelf_price==null&&g?.shelf_price==null?'—':money(d.shelf_price??g?.shelf_price)}</span><span class="detail-sum-pz mono" title="${eattr(money(d.invoice_total))}">${money(d.invoice_total)}</span><span class="detail-sum-pl mono" title="${eattr(d.shelf_total==null?'—':money(d.shelf_total))}">${d.shelf_total==null?'—':money(d.shelf_total)}</span><span class="detail-cash">${esc(cashLabel(g?.cash||''))}</span><span class="detail-author" title="${eattr((d.author_name||'Nav norādīts')+' · '+dateLV(d.recorded_at)+(d.barcode?' · Svītrkods: '+d.barcode:'')+(d.note?' · '+d.note:''))}"><span class="detail-author-name">${esc(d.author_name||'Nav norādīts')}</span><time class="detail-author-time" datetime="${eattr(d.recorded_at||'')}">${esc(dateLV(d.recorded_at))}</time>${d.note?`<span class="detail-author-note">${esc(d.note)}</span>`:''}</span><div class="detail-actions">${this.current?`<button class="btn small secondary" data-action="edit-inline-entry" data-i="${i}">${icon('edit',14)} Labot</button><button class="btn small danger" data-action="void-inline-entry" data-i="${i}" title="Anulēt">${icon('trash',14)}<span class="detail-action-caption">Anulēt</span></button>`:''}${this.isAdmin?`<button class="btn small secondary history-toggle" data-action="history-inline-entry" data-i="${i}" aria-expanded="${!!this.inlineHistory[d.entry_id]}" aria-label="${this.inlineHistory[d.entry_id]?'Sakļaut':'Izvērst'} ieraksta vēsturi">${icon('clock',14)} <span class="history-toggle-text">Vēsture</span><span class="history-toggle-chevron">${icon('chevron',13)}</span></button>`:''}</div></div>${this.inlineHistory[d.entry_id]?`<div class="detail-history">${this.historyMarkup(this.inlineHistory[d.entry_id])}</div>`:''}</div>`).join('')}</div></div></div>`;
 }
 historyMarkup(items){return (items||[]).map(r=>`<div class="history-record" role="row" title="${eattr((r.code||'')+' '+(r.name||'')+' '+(r.note||''))}"><span class="history-action" title="Notikuma tips">${esc(actionLV[r.action]||r.action||'Izmaiņa')}</span><span class="history-date" title="${eattr(dateLV(r.recorded_at))} · ${eattr(r.author_name||'Nav norādīts')}">${esc(dateCompactLV(r.recorded_at))}</span><span class="history-author" title="${eattr(r.author_name||'Nav norādīts')}">${esc(r.author_name||'—')}</span><span class="history-qty mono" title="Daudzums">${formatQty(r.quantity)} ${esc(unitLabel(r.unit))}</span><span class="history-money mono" title="Pavadzīmes un plaukta cena">PZ ${money(r.invoice_price)} · PL ${r.shelf_price==null?'—':money(r.shelf_price)}</span><span class="history-cash" title="Kase">${esc(cashLabel(r.cash||''))}</span><span class="history-note" title="${eattr(r.note||'')}">${esc(r.note||'')}</span></div>`).join('')||'<p>Vēsture nav pieejama.</p>'}
 inventoryTable(){const arr=Array.isArray(this.inventory)?this.inventory:[];
  const rows=arr.map((r,i)=>`<tr class="group-row ${this.expandedRow===i?'expanded':''}" data-action="details" data-i="${i}" role="button" tabindex="0" aria-expanded="${this.expandedRow===i}"><td class="expand-cell"><span class="expand-icon">${icon('chevron',15)}</span></td><td class="code mono">${esc(r.code||'—')}</td><td class="name-cell" title="${eattr(r.name)}">${esc(r.name)}</td><td class="code mono barcode-cell" title="${eattr(r.barcode||'')}">${esc(r.barcode||'—')}</td><td class="right mono">${formatQty(r.quantity)}</td><td>${esc(unitLabel(r.unit))}</td><td class="right mono">${money(r.invoice_price)}</td><td class="right mono">${r.shelf_price==null?'—':money(r.shelf_price)}</td><td class="right mono">${money(r.invoice_total)}</td><td class="right mono">${money(r.shelf_total)}</td><td class="cash-cell">${esc(cashLabel(r.cash))}</td></tr>${this.expandedRow===i?`<tr class="details-row"><td colspan="11">${this.detailsMarkup()}</td></tr>`:''}`).join('');
  return `<section class="card"><div class="panel-title"><h2>Ievadītās preces</h2><span class="tag">${this.year}. gads</span></div>${arr.length?`<div class="table-wrap inventory-table-scroll" role="region" aria-label="Preču saraksta tabula; mazākos ekrānos ritināma horizontāli" tabindex="0"><table class="data-table inventory-table"><colgroup><col style="width:3%"><col style="width:7%"><col style="width:20%"><col style="width:10%"><col style="width:7%"><col style="width:5%"><col style="width:10%"><col style="width:10%"><col style="width:10%"><col style="width:10%"><col style="width:8%"></colgroup><thead><tr><th aria-label="Izvērst"></th><th>ID / kods</th><th>Nosaukums</th><th>Svītrkods</th><th class="right">Daudzums</th><th>Vien.</th><th class="right">PZ cena</th><th class="right">PL cena</th><th class="right">PZ summa</th><th class="right">PL summa</th><th>Kase</th></tr></thead><tbody>${rows}</tbody></table></div><div class="mobile-rows"><div class="mobile-list">${arr.map((r,i)=>`<div><button class="mobile-card compact-mobile-row" data-action="details" data-i="${i}" aria-expanded="${this.expandedRow===i}"><span class="compact-code mono">${esc(r.code||'—')}</span><span class="compact-name" title="${eattr(r.name)}">${esc(r.name)}</span><span class="compact-qty mono">${formatQty(r.quantity)} ${esc(unitLabel(r.unit))}</span><span class="compact-money mono">PZ ${money(r.invoice_price)} · PL ${r.shelf_price==null?'—':money(r.shelf_price)}</span><span class="compact-cash" title="Kase">${esc(cashLabel(r.cash||'—'))}</span><span class="compact-chevron">${icon('chevron',13)}</span></button>${this.expandedRow===i?this.detailsMarkup():''}</div>`).join('')}</div></div>`:`<div class="empty-state"><strong>Šajā atlasē nav ierakstu.</strong></div>`}<div class="table-footer"><span>${arr.length?this.offset+1:0}–${this.offset+arr.length} (rādītas ${arr.length})</span>${this.pageFooter(this.invPageSize)}</div></section>`;
 }
 catalogueView(){const arr=Array.isArray(this.catalogue)?this.catalogue:[];return `<div class="layout-stack"><div class="toolbar">${this.yearFilter('catalogue-year-select',this.catalogueYear,this.catalogueYears)}<div class="search-field has-clear-search">${icon('search',18)}<input id="search-input" ${autocompleteOff} value="${eattr(this.search)}" placeholder="Kods un/vai nosaukums, svītrkods" aria-label="Meklēt preču katalogā"><button type="button" class="clear-entry-field clear-search-field" data-action="clear-search" aria-label="Notīrīt meklēšanu" title="Notīrīt">${icon('close',14)}</button></div><select class="field" id="catalogue-sort" aria-label="Kārtot katalogu pēc">${options([{value:'alpha',label:'Nosaukums'},{value:'recent',label:'Pievienošanas laiks'},{value:'code',label:'Preces kods'},{value:'barcode',label:'Svītrkods'},{value:'invoice_price',label:'Pavadzīmes cena'},{value:'shelf_price',label:'Plaukta cena'},{value:'unit',label:'Mērvienība'},{value:'source_year',label:'Avota gads'}],this.catalogueSort)}</select><select class="field sort-direction" id="catalogue-direction" aria-label="Kataloga secība">${options([{value:'asc',label:'↑ Augoši'},{value:'desc',label:'↓ Dilstoši'}],this.catalogueDirection)}</select><label class="page-size">Rindas lapā <select class="field" id="catalogue-page-size">${options([25,50,100],this.catPageSize)}</select></label>${this.isAdmin&&Number(this.catalogueYear)===Number(this.config.active_year)?`<button class="btn secondary" data-action="xlsx-import">${icon('upload',17)} Pievienot kataloga preces no faila</button><button class="btn primary" data-action="new-cat">${icon('plus')} Jauna prece</button>`:''}</div><div class="card"><div class="panel-title"><h2>Preču katalogs</h2></div>${arr.length?`<div class="table-wrap"><table class="data-table catalogue-table"><colgroup><col style="width:128px"><col><col style="width:95px"><col style="width:95px"><col style="width:178px"><col style="width:115px"><col style="width:69px"><col style="width:126px"></colgroup><thead><tr><th>Kods</th><th>Nosaukums</th><th class="right">PZ cena</th><th class="right">PL cena</th><th>Svītrkods</th><th>Mērvienība</th><th>Gads</th><th></th></tr></thead><tbody>${arr.map((r,i)=>`<tr><td class="code mono">${esc(r.code||'—')}</td><td class="name-cell">${esc(r.name)}</td><td class="right mono">${money(r.invoice_price)}</td><td class="right mono">${r.shelf_price==null?'—':money(r.shelf_price)}</td><td class="mono">${esc(r.barcode||'—')}</td><td>${esc(unitLabel(r.unit)||'—')}</td><td>${esc(r.source_year||'—')}</td><td><button class="btn small secondary catalogue-edit-button" data-action="${this.isAdmin&&Number(this.catalogueYear)===Number(this.config.active_year)?'edit-cat':'see-cat'}" data-i="${i}">${this.isAdmin&&Number(this.catalogueYear)===Number(this.config.active_year)?`${icon('edit',15)} Labot`:'Skatīt'}</button></td></tr>`).join('')}</tbody></table></div><div class="mobile-rows"><div class="mobile-list">${arr.map((r,i)=>`<button class="mobile-card compact-mobile-row catalogue-mobile-row" data-action="${this.isAdmin&&Number(this.catalogueYear)===Number(this.config.active_year)?'edit-cat':'see-cat'}" data-i="${i}"><span class="compact-code mono">${esc(r.code||'—')}</span><span class="compact-name" title="${eattr(r.name)}">${esc(r.name)}</span><span class="compact-money mono">PZ ${compactMoney(r.invoice_price)} · PL ${compactMoney(r.shelf_price)}</span><span class="compact-chevron">${icon('chevron',13)}</span></button>`).join('')}</div></div>`:`<div class="empty-state"><strong>Nav atrastu preču</strong><span>Mēģiniet citu nosaukumu vai kodu.</span></div>`}<div class="table-footer"><span>${arr.length?this.offset+1:0}–${this.offset+arr.length} (rādītas ${arr.length})</span>${this.pageFooter(this.catPageSize)}</div></div></div>`;}
 dailyBarMarkup(rows){
  if(!rows.length)return '<p class="lookup-empty">\u0160im gadam nav datu.</p>';
  this.dailyChartRows=rows;this.dailyChartWidth=0;
  return `<div class="daily-bar-shell"><div id="daily-bar-chart" class="daily-bar-responsive" role="region" tabindex="0" aria-label="Dienas ierakstu stabi\u0146u diagramma; garam periodam ritin\u0101ma horizont\u0101li"><div class="daily-bar-track">${this.dailyBarSvg(rows,360)}</div></div><div class="daily-bar-tooltip" role="status" hidden></div></div>`;
 }
 dailyBarSvg(rows,availableWidth){
  const count=rows.length;
  const width=Math.max(200,Math.floor(availableWidth),count*12+54);
  const height=236,left=43,right=14,top=16,bottom=37;
  const plotWidth=width-left-right,plotHeight=height-top-bottom;
  const vals=rows.map(r=>Math.max(0,Number(r.entry_count)||0));
  const max=Math.max(1,...vals);
  const magnitude=Math.pow(10,Math.floor(Math.log10(max)));
  const step=Math.max(1,Math.ceil(max/(4*magnitude))*magnitude),axisMax=Math.max(step,Math.ceil(max/step)*step);
  const y=n=>top+plotHeight*(1-n/axisMax),slot=plotWidth/count;
  const barWidth=Math.min(24,Math.max(3,slot*0.76));
  const grid=Array.from({length:Math.floor(axisMax/step)+1},(_,i)=>{
   const value=i*step,yy=y(value);
   return `<line x1="${left}" y1="${yy}" x2="${width-right}" y2="${yy}" stroke="#e1e8ec"/><text x="${left-9}" y="${yy+4}" text-anchor="end" font-size="11" fill="#65727b">${value}</text>`;
  }).join('');
  const labelStep=Math.max(1,Math.ceil(82/slot));
  const dateLabels=rows.map((r,i)=>{
   if(i%labelStep!==0&&i!==count-1)return '';
   const day=String(r.day||''),label=/^\d{4}-\d{2}-\d{2}$/.test(day)?`${day.slice(8)}.${day.slice(5,7)}.`:day;
   return `<text x="${(left+slot*(i+.5)).toFixed(1)}" y="${height-11}" text-anchor="middle" font-size="11" fill="#65727b">${esc(label)}</text>`;
  }).join('');
  const bars=rows.map((r,i)=>{
   const value=vals[i],h=Math.max(0,y(0)-y(value)),bx=left+slot*i+(slot-barWidth)/2,by=y(value);
   return `<rect class="daily-bar" data-day="${eattr(r.day)}" data-count="${eattr(value)}" tabindex="0" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${h.toFixed(1)}" rx="1" fill="#406f8a" role="img" aria-label="${eattr(r.day)}: ${eattr(value)} ieraksti"><title>${esc(value)}</title></rect>`;
  }).join('');
  return `<svg class="daily-bars" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Stabi\u0146u diagramma: dien\u0101 pievienoto ierakstu skaits"><g>${grid}</g>${bars}${dateLabels}</svg>`;
 }
 observeDailyChart(){
  if(this.dailyChartObserver){this.dailyChartObserver.disconnect();this.dailyChartObserver=null;}
  const host=root.querySelector('#daily-bar-chart'),track=host?.querySelector('.daily-bar-track');if(!host||!track)return;
  const render=()=>{
   if(!track.isConnected)return;
   const width=Math.floor(host.clientWidth);
   if(width<150||width===this.dailyChartWidth)return;
   const initialLeft=host.scrollLeft;this.dailyChartWidth=width;
   track.innerHTML=this.dailyBarSvg(this.dailyChartRows,width);
   host.scrollLeft=initialLeft;
  };
  render();
  // The native SVG <title> can be delayed; show an immediate exact value for
  // pointer hover and keyboard focus without moving or resizing the chart.
  const shell=host.closest('.daily-bar-shell'),tip=shell?.querySelector('.daily-bar-tooltip');
  const hideTip=()=>{if(tip)tip.hidden=true;};
  const showTip=bar=>{
   if(!tip||!bar?.classList?.contains('daily-bar'))return hideTip();
   const count=Number(bar.dataset.count)||0;
   tip.textContent=count.toLocaleString('lv-LV');
   tip.hidden=false;
   const r=bar.getBoundingClientRect(),outer=shell.getBoundingClientRect();
   const maxLeft=Math.max(6,outer.width-tip.offsetWidth-6);
   tip.style.left=Math.max(6,Math.min(maxLeft,r.left-outer.left+r.width/2-tip.offsetWidth/2))+'px';
   tip.style.top=Math.max(5,r.top-outer.top-tip.offsetHeight-9)+'px';
  };
  host.addEventListener('pointerover',e=>showTip(e.target.closest?.('.daily-bar')));
  host.addEventListener('pointermove',e=>{const bar=e.target.closest?.('.daily-bar');if(bar)showTip(bar);});
  host.addEventListener('pointerleave',hideTip);
  host.addEventListener('focusin',e=>{const bar=e.target.closest?.('.daily-bar');if(bar)showTip(bar);});
  host.addEventListener('focusout',hideTip);
  host.addEventListener('scroll',hideTip,{passive:true});
  if(typeof ResizeObserver!=='undefined'){
   this.dailyChartObserver=new ResizeObserver(render);
   this.dailyChartObserver.observe(host);
  }
 }
 statisticsSummaryPanels(){
  const d=this.recordStatistics;
  if(!d)return '';
  const inv=d.inventory||{},cat=d.catalogue||{};
  const metric=(label,value)=>`<div class="diagnostic-metric"><span>${esc(label)}</span><strong class="mono">${esc(value==null?'—':formatCount(value))}</strong></div>`;
  const block=(title,subtitle,rows)=>`<section class="card panel diagnostic-card"><div class="panel-title"><h2>${esc(title)}</h2></div><p class="tip diagnostic-sub">${esc(subtitle)}</p><div class="diagnostic-metrics">${rows.map(row=>metric(...row)).join('')}</div></section>`;
  const inventoryMetrics=[['Aktīvie ieraksti',inv.entries],['Unikālās pozīcijas',inv.positions],['Ar preces kodu',inv.with_code],['Ar svītrkodu',inv.with_barcode],['Ar PL cenu',inv.with_shelf_price],['Ar mērvienību',inv.with_unit],['Bez koda un svītrkoda',inv.without_both],['Anulēti',inv.voided]];
  const catalogueMetrics=[['Aktīvās preces',cat.items],['Ar preces kodu',cat.with_code],['Ar svītrkodu',cat.with_barcode],['Ar PL cenu',cat.with_shelf_price],['Ar mērvienību',cat.with_unit],['Bez koda un svītrkoda',cat.without_both]];
  return `<section class="statistics-summary" aria-label="Ierakstu un kataloga statistika"><div class="diagnostic-pair">${block('Inventarizācijas ieraksti',`${d.year}. gada spēkā esošie ieraksti`,inventoryMetrics)}${block('Katalogs',`Aktīvā ${d.catalogue_year}. gada kataloga aizpildījums · neatkarīgi no kases`,catalogueMetrics)}</div></section>`;
 }
 statsView(){const s=this.stats||{},allDays=this.daily||[];const first=allDays.findIndex(d=>Number(d.entry_count)>0);let last=-1;for(let i=allDays.length-1;i>=0;i--){if(Number(allDays[i].entry_count)>0){last=i;break;}}const daily=first<0?[]:allDays.slice(first,last+1);
  const yearsAvailable=this.inventoryYears?.length?this.inventoryYears:[this.config.active_year];
  return `<div class="layout-stack"><div class="toolbar"><label class="page-size">Gads <select class="field" id="stats-year">${options(yearsAvailable,this.year)}</select></label><label class="page-size">Kase <select class="field" id="stats-cash">${options(cashFilter,this.statsCash)}</select></label></div><div class="kpi-row stats-kpi-row" aria-label="Inventarizācijas rādītāji"><section class="card kpi stats-kpi-count"><div class="meta">Ievades ieraksti</div><div class="value mono">${esc(s.entry_count??'—')}</div></section><section class="card kpi stats-kpi-count"><div class="meta">Unikālās pozīcijas</div><div class="value mono">${esc(s.group_count??'—')}</div></section>${this.isAdmin?`<section class="card kpi stats-kpi-money"><div class="meta">Plauktu summa</div><div class="value mono">${money(s.shelf_total)}</div></section><section class="card kpi stats-kpi-money"><div class="meta">Pavadzīmju summa</div><div class="value mono">${money(s.invoice_total)}</div></section><section class="card kpi stats-kpi-money stats-kpi-balance"><div class="meta">Bilance (PL − PZ)</div><div class="value mono">${signedMoney(s.difference)}</div></section>`:''}</div>${this.isAdmin?'<p class="stats-kpi-note">Kopsummas redzamas tikai administratoram.</p>':''}${this.isAdmin&&this.statsFinanceError?`<div class="notice error">${esc(this.statsFinanceError)}</div>`:''}${this.statisticsSummaryPanels()}<section class="card panel stats-daily-panel"><div class="panel-title"><h2>Dien\u0101 pievienoto ierakstu skaits</h2><span class="chart-period">${daily.length?`${esc(daily[0].day)} \u2013 ${esc(daily[daily.length-1].day)}`:`${esc(this.year)}. gad\u0101 nav ievad\u012btu ierakstu`}</span></div>${this.dailyBarMarkup(daily)}</section></div>`;
 }

 reviewView(){
  const available=this.inventoryYears?.length?this.inventoryYears:[this.config.active_year];
  const loading=Number(this.year)>=2026&&!this.diagnostics&&!this.diagnosticError;
  return `<div class="layout-stack record-check-layout"><div class="toolbar record-check-toolbar"><label class="page-size">Gads <select class="field" id="review-year">${options(available,this.year)}</select></label><label class="page-size">Kase <select class="field" id="review-cash">${options(cashFilter,this.statsCash)}</select></label></div>${loading?`<section class="card panel record-check-loading" role="status" aria-live="polite"><span class="stats-loading-spinner" aria-hidden="true"></span><div><strong>${esc(this.reviewLoadLabel||'Pārbaudām ierakstus…')}</strong><p class="tip">Datu pārbaude var aizņemt laiku. Šajā laikā vari atvērt citas sadaļas.</p></div></section>`:this.diagnosticsView()}</div>`;
 }

 filteredUsers(){
  return this.users.map((user,index)=>({user,index})).filter(({user})=>{
   if(this.userStatusFilter==='active'&&!user.active)return false;
   if(this.userStatusFilter==='inactive'&&user.active)return false;
   return true;
  });
 }
 userTableRows(){
  const users=this.filteredUsers();
  if(!users.length)return '<tr><td colspan="6" class="empty-users">Nav lietotāju, kas atbilst izvēlētajiem filtriem.</td></tr>';
  return users.map(({user:u,index:i})=>`<tr><td><strong>${esc(u.display_name||'—')}</strong>${u.id===this.me?.id?' <span class="user-self">Tavs konts</span>':''}</td><td>${esc(u.email_address||'—')}</td><td>${u.role==='admin'?'Administrators':'Lietotājs'}</td><td><span class="user-status ${u.active?'is-active':'is-inactive'}">${u.active?'Aktīvs':'Deaktivizēts'}</span></td><td class="mono">${this.userCounts[u.id]??0}</td><td class="user-actions"><button type="button" class="btn small secondary" data-action="edit-user" data-i="${i}">Labot</button>${u.id!==this.me?.id?`<button type="button" class="btn small ${u.active?'danger':'secondary'}" data-action="toggle-user" data-i="${i}">${u.active?'Deaktivizēt':'Aktivizēt'}</button>`:''}</td></tr>`).join('');
 }
  userMobileCards(){
  const users=this.filteredUsers();
  if(!users.length)return '<div class="empty-users" role="status">Nav lietotāju, kas atbilst izvēlētajiem filtriem.</div>';
  return `<div class="users-mobile-list">${users.map(({user:u,index:i})=>`<article class="user-mobile-card" aria-label="Lietotājs ${eattr(u.display_name||u.email_address||'bez vārda')}"><div class="user-mobile-top"><div class="user-mobile-identity"><strong>${esc(u.display_name||'—')}</strong>${u.id===this.me?.id?' <span class="user-self">Tavs konts</span>':''}<div class="user-mobile-email">${esc(u.email_address||'—')}</div></div><span class="user-status ${u.active?'is-active':'is-inactive'}">${u.active?'Aktīvs':'Deaktivizēts'}</span></div><div class="user-mobile-bottom"><span class="user-mobile-role">${u.role==='admin'?'Administrators':'Lietotājs'} · ${this.userCounts[u.id]??0} ieraksti</span><div class="user-actions"><button type="button" class="btn small secondary" data-action="edit-user" data-i="${i}">Labot</button>${u.id!==this.me?.id?`<button type="button" class="btn small ${u.active?'danger':'secondary'}" data-action="toggle-user" data-i="${i}">${u.active?'Deaktivizēt':'Aktivizēt'}</button>`:''}</div></div></article>`).join('')}</div>`;
 }
 refreshUserRows(){
  const body=root.querySelector('#users-table-body');if(body)body.innerHTML=this.userTableRows();
  const mobile=root.querySelector('#users-mobile-list');if(mobile)mobile.innerHTML=this.userMobileCards();
  const count=root.querySelector('#users-count');if(count)count.textContent=`Rādīti ${this.filteredUsers().length} no ${this.users.length} lietotājiem`;
 }
 anomalyActionEntry(button){
  if(button.dataset.related){
   for(const finding of this.diagnostics?.findings||[]){
    const item=(finding.related_entries||[]).find(r=>String(r.entry_id)===button.dataset.related);
    if(item)return item;
   }
   for(const group of this.anomalyDisplayedGroups||[]){
    for(const item of group.items.values())if(String(item.entry_id)===button.dataset.related)return item;
   }
   return null;
  }
  return this.diagnostics?.findings?.[Number(button.dataset.i)];
 }
 anomalyIsDone(f){return !!(f?.reviewed||f?.locallyResolved)}
 anomalyKey(f){return f?String(f.entry_id)+'|'+String(f.rule_code):''}
 anomalyIsPending(f){return this.anomalyPendingKeys.has(this.anomalyKey(f))}
 anomalyPatchRow(index){
  const finding=this.diagnostics?.findings?.[index];if(!finding)return;
  const old=root.querySelector(`.anomaly-entry-row[data-finding-index="${index}"]`);
  if(!old)return;
  const group=(this.anomalyDisplayedGroups||[]).find(g=>g.primary.includes(index));
  old.outerHTML=this.anomalyRowMarkup({...finding,findingIndex:index},group,old.dataset.auditBand||'');
 }
 syncAnomalyReviewControls(){
  // One card = one logical issue group. The database still records every
  // entry_id + rule_code review separately; never expose that count as the
  // number of products or records in the UI.
  const groups=this.anomalyDisplayedGroups||this.anomalyGroups();
  const activeGroups=groups.filter(g=>g.primary.some(i=>{
   const f=this.diagnostics?.findings?.[i];return f&&!this.anomalyIsDone(f);
  })).length;
  const count=root.querySelector('#anomaly-summary-count');
  if(count){const acceptedGroups=groups.filter(g=>g.primary.every(i=>this.anomalyIsDone(this.diagnostics?.findings?.[i]))).length;
   count.textContent=this.anomalyShowApproved?`${activeGroups} pārbaudāmas · ${acceptedGroups} pārbaudītas`:`${activeGroups} ${activeGroups===1?'pārbaudāma grupa':'pārbaudāmas grupas'}`;}
  for(const [i,group] of groups.entries()){
   const host=root.querySelector(`.anomaly-group[data-anomaly-group-index="${i}"]`);
   if(!host)continue;
   const findings=this.diagnostics?.findings||[];
   const active=group.primary.filter(index=>findings[index]&&!this.anomalyIsDone(findings[index])&&!this.anomalyIsPending(findings[index]));
   const pending=group.primary.some(index=>this.anomalyIsPending(findings[index]));
   const done=group.primary.every(index=>this.anomalyIsDone(findings[index]));
   const review=host.querySelector('[data-action="anomaly-group-accept"]');
   if(review){
    review.disabled=!!group.stale||!active.length||!this.current||Number(this.year)!==Number(this.config.active_year)||this.config.year_closed;
    review.classList.toggle('is-processing',pending&&!active.length);
    review.classList.toggle('is-accepted',done);
    review.setAttribute('aria-pressed',done?'true':'false');
    review.innerHTML=pending&&!active.length?'Apstrādā':`${icon('check',15)} Pārbaudīts`;
   }
   const status=host.querySelector('[data-anomaly-card-status]');
   if(status){
    status.textContent=group.stale?'Jāatsvaidzina':pending&&!active.length?'Apstrādā':done?'Pārbaudīta grupa':'Jāpārbauda';
    status.classList.toggle('is-done',done);
   }
  }
 }
 markAnomalyDone(indices,resolved=false){
  for(const index of indices){
   const f=this.diagnostics?.findings?.[index];if(!f||this.anomalyIsDone(f))continue;
   if(resolved)f.locallyResolved=true;else f.reviewed=true;
   const key=f.entry_id+'|'+f.rule_code;this.anomalySelections.delete(key);
   if(this.diagnostics.finding_count!=null)this.diagnostics.finding_count=Math.max(0,Number(this.diagnostics.finding_count)-1);
   if(!resolved)this.diagnostics.accepted_count=Number(this.diagnostics.accepted_count||0)+1;
   this.anomalyPatchRow(index);
  }
  this.syncAnomalyReviewControls();
 }
 async acceptVisibleAnomalies(indices,groupAction=false){
  const source=this.diagnostics,year=Number(this.year);
  if(!source||!Array.isArray(source.findings))return;
  const selected=[...new Set(indices)].filter(i=>{const f=source.findings[i];return f&&!this.anomalyIsDone(f)&&!this.anomalyIsPending(f)});
  if(!selected.length)return;
  const payload=selected.map(i=>{const f=source.findings[i];return {entry_id:f.entry_id,rule_code:f.rule_code}});
  const keys=payload.map(this.anomalyKey.bind(this));
  for(const key of keys){this.anomalyPendingKeys.add(key);this.anomalySelections.delete(key)}
  for(const i of selected)this.anomalyPatchRow(i);
  this.syncAnomalyReviewControls();
  try{
   await this.api.acceptAnomalies(year,payload);
   if(this.section==='review'&&Number(this.year)===year&&this.diagnostics?.findings){
    const currentIndexes=this.diagnostics.findings.flatMap((f,i)=>keys.includes(this.anomalyKey(f))?[i]:[]);
    // Mark after clearing pending; success remains visible as green in the same row.
    for(const key of keys)this.anomalyPendingKeys.delete(key);
    this.markAnomalyDone(currentIndexes);
   }
   this.toast(groupAction?'Grupas pārbaude saglabāta audita vēsturē.':payload.length===1?'Pārbaude saglabāta audita vēsturē.':`${payload.length} pārbaudes saglabātas audita vēsturē.`);
  }catch(error){
   this.toast('Pārbaudi neizdevās saglabāt: '+(error?.message||'savienojuma kļūda'),'error');
  }finally{
   for(const key of keys)this.anomalyPendingKeys.delete(key);
   if(this.section==='review'&&Number(this.year)===year&&this.diagnostics?.findings){
    for(const [i,f] of this.diagnostics.findings.entries())if(keys.includes(this.anomalyKey(f)))this.anomalyPatchRow(i);
    this.syncAnomalyReviewControls();
   }
  }
 }
 async reconcileAnomalyEdit(payload,result){
  // Only mutate existing anomaly rows. The rest of the record-check page keeps
  // DOM identity, scroll and selected checkboxes while the edit is assessed.
  if(this.section!=='review'||!this.diagnostics)return;
  const id=String(payload.p_entry_id||'');if(!id)return;
  const original=this.diagnostics,originalYear=Number(this.year);
  let fresh=null;
  try{fresh=await this.api.inventoryAnomalies(Number(this.year),this.statsCash,this.anomalyShowApproved)}
  catch(error){this.toast('Labojums saglabāts, bet anomāliju statusu nevarēja pārbaudīt: '+(error?.message||'savienojuma kļūda'),'warn')}
  if(this.section!=='review'||this.diagnostics!==original||Number(this.year)!==originalYear)return;
  const qty=dec2(payload.p_quantity),pz=dec4(payload.p_invoice_price),pl=dec2(payload.p_shelf_price);
  const total=scaled=>(scaled<0n?'-':'')+String((scaled<0n?-scaled:scaled)/100n)+'.'+String((scaled<0n?-scaled:scaled)%100n).padStart(2,'0');
  const edited={entry_id:id,event_id:result?.event_id||undefined,revision:result?.revision,
   code:payload.p_code,name:payload.p_name,barcode:payload.p_barcode,
   quantity:payload.p_quantity,unit:payload.p_unit,invoice_price:payload.p_invoice_price,
   shelf_price:payload.p_shelf_price,invoice_total:total((qty*pz+5000n)/10000n),
   shelf_total:total((qty*pl+50n)/100n),cash:payload.p_cash,note:payload.p_note,
   author_name:this.me?.display_name||'Nav norādīts',recorded_at:new Date().toISOString()};
  const current=this.diagnostics.findings||[],matching=[];
  for(let i=0;i<current.length;i++){
   const f=current[i],affects=String(f.entry_id)===id||(f.related_entries||[]).some(r=>String(r.entry_id)===id);
   if(affects){
    const newer=fresh?.findings?.find(candidate=>String(candidate.entry_id)===String(f.entry_id)&&candidate.rule_code===f.rule_code);
    if(String(f.entry_id)===id)Object.assign(f,edited);
    if(newer)Object.assign(f,newer);
    matching.push({index:i,persists:!!newer});
   }
   for(const context of f.related_entries||[])if(String(context.entry_id)===id)Object.assign(context,edited);
  }
  // A full finding response has a 150-row cap. Do not label a missing rule
  // resolved if the cap prevents proving that it is absent.
  const reliable=!!fresh&&Array.isArray(fresh.findings)&&fresh.findings.length<150;
  for(const {index,persists} of matching){
   this.anomalyPatchRow(index);
   if(!persists&&reliable)this.markAnomalyDone([index],true);
  }
  for(const row of root.querySelectorAll('.anomaly-entry-row[data-context-only="true"]')){
   if(row.dataset.entryId!==id||Number(row.dataset.recordYear||this.year)!==Number(this.year))continue;
   const context=(this.anomalyDisplayedGroups||[]).flatMap(g=>[...g.items.values()]).find(r=>String(r.entry_id)===id);
   const group=(this.anomalyDisplayedGroups||[]).find(g=>(g.comparison||g.identityConflict)&&[...g.items.values()].some(r=>String(r.entry_id)===id));
   if(context)Object.assign(context,edited);
   row.outerHTML=this.anomalyRowMarkup({...edited,...(context||{}),findingIndex:-1,contextOnly:true},group,row.dataset.auditBand||'');
  }
  if(!reliable&&matching.length)this.toast('Rinda atjaunināta. Pārbaudes statusam nepieciešama pilna diagnostikas pārlāde.','warn');
  this.anomalyGroupCache.clear(); // Invalidate every lazy group after a record revision.
  // The representative may have changed group identity/quantity. Until the
  // fresh diagnostic is loaded, never show an old calculated group summary
  // as current or allow a one-click bulk review based on stale membership.
  for(const [gi,group] of (this.anomalyDisplayedGroups||[]).entries()){
   if(!group.primary.some(i=>String(this.diagnostics?.findings?.[i]?.entry_id)===id)&&
      ![...group.items.values()].some(r=>String(r.entry_id)===id))continue;
   group.stale=true;
   const card=root.querySelector(`.anomaly-group[data-anomaly-group-index="${gi}"]`);
   const insight=card?.querySelector('[data-anomaly-card-insight]');
   if(insight)insight.innerHTML='<div class="anomaly-stale-notice">Ieraksts labots. Atjauno pārbaudi, lai pārrēķinātu grupas kopsavilkumu. <button type="button" class="btn small secondary" data-action="refresh">Atjaunot pārbaudi</button></div>';
   const table=card?.querySelector('.audit-table-scroll');if(table)table.hidden=true;
  }
  this.syncAnomalyReviewControls();
  this.refreshSidebarFinance(true).catch(()=>{});
 }
 anomalyGroups(){
  const findings=this.diagnostics?.findings||[],groups=new Map();
  findings.forEach((finding,index)=>{
   const groupId=String(finding.rule_code||'')+'|'+String(finding.group_key||finding.entry_id||index);
   if(!groups.has(groupId))groups.set(groupId,{id:groupId,key:String(finding.group_key||''),issue:finding.issue,advice:finding.advice,rule:finding.rule_code,items:new Map(),primary:[],comparison:['ANO-05','ANO-06Y'].includes(finding.rule_code),identityConflict:['ANO-10','ANO-11','ANO-13'].includes(finding.rule_code)});
   const group=groups.get(groupId);
   group.primary.push(index);
   group.items.set(String(finding.year||this.year)+'|'+String(finding.entry_id),{...finding,findingIndex:index});
  });
  for(const group of groups.values()){
   const full=this.diagnostics?.group_context?.[group.id];
   if(group.comparison&&full?.complete&&Array.isArray(full.current)&&Array.isArray(full.previous)){
    const own=new Map(group.primary.map(i=>[String(findings[i]?.entry_id),i]));
    const all=new Map();
    for(const record of [...full.current,...full.previous]){
     const year=Number(record.year||this.year),index=year===Number(this.year)?own.get(String(record.entry_id)):undefined;
     all.set(String(year)+'|'+String(record.entry_id),{...record,findingIndex:index===undefined?-1:index,contextOnly:index===undefined});
    }
    // Defensive: a server/context mismatch must never silently hide the flagged entry.
    for(const i of group.primary){const f=findings[i],key=String(f.year||this.year)+'|'+String(f.entry_id);if(!all.has(key))all.set(key,{...f,findingIndex:i});}
    group.items=all;group.complete=true;group.allCashRegisters=!!full.all_cash_registers;
    if(group.rule==='ANO-06Y'){const pz=new Set([...all.values()].map(r=>{try{return String(dec4(r.invoice_price))}catch{return String(r.invoice_price??'')}}));if(pz.size>1){group.complete=false;group.stale=true;}}
   }else{
    for(const index of group.primary){
     const f=findings[index];
     for(const related of Array.isArray(f.related_entries)?f.related_entries:[]){
      if(!group.comparison&&group.items.size>=24)break;
      const key=String(related.year||this.year)+'|'+String(related.entry_id);
      if(!group.items.has(key))group.items.set(key,{...related,findingIndex:-1,contextOnly:true});
     }
    }
   }
   if(group.identityConflict){
    const cached=this.anomalyGroupCache.get(String(this.year)+'|'+group.id);
    if(cached?.complete&&Array.isArray(cached.members)){
     const own=new Map(group.primary.map(i=>[String(findings[i]?.entry_id),i]));
     group.items=new Map(cached.members.map(r=>{const idx=own.get(String(r.entry_id));return [String(this.year)+'|'+String(r.entry_id),{...r,findingIndex:idx===undefined?-1:idx,contextOnly:idx===undefined,...(idx===undefined?{}:{reviewed:findings[idx]?.reviewed,locallyResolved:findings[idx]?.locallyResolved})}];}));
     group.complete=true;
    }
   }
   if(group.comparison){
    const rows=[...group.items.values()];
    const sort=(a,b)=>new Date(b.recorded_at||0)-new Date(a.recorded_at||0)||String(b.entry_id).localeCompare(String(a.entry_id));
    group.thisYear=rows.filter(r=>Number(r.year||this.year)===Number(this.year)).sort(sort);
    group.previousYear=rows.filter(r=>Number(r.year||this.year)===Number(this.year)-1).sort(sort);
   }
  }
  return [...groups.values()];
 }
 async hydrateAnomalyGroupsBatch(){
  if(this.section!=='review'||!this.diagnostics||this.anomalyBatchPromise||this.anomalyBatchAttemptedReport===this.diagnostics)return;
  const groups=(this.anomalyDisplayedGroups||[]).filter(g=>g.identityConflict&&!g.complete&&g.key);
  if(!groups.length)return;
  const report=this.diagnostics,year=Number(this.year);
  // Avoid repeated failed RPCs on each repaint. A fresh diagnostic may try again.
  this.anomalyBatchAttemptedReport=report;
  this.anomalyBatchPromise=(async()=>{
   // One server request per 40 groups, not one request per row/variant.
   for(let start=0;start<groups.length;start+=40){
    const portion=groups.slice(start,start+40);
    let data;
    try{data=await this.api.inventoryAnomalyGroupsBatch(year,portion.map(g=>({rule:g.rule,group_key:g.key})));}
    catch(error){
     if(this.section==='review'&&this.diagnostics===report){
      for(const group of portion){
       const i=this.anomalyDisplayedGroups.indexOf(group),host=root.querySelector(`.anomaly-group[data-anomaly-group-index="${i}"]`),state=host?.querySelector('[data-anomaly-group-state]');
       if(state){state.hidden=false;state.textContent=error?.code==='PGRST202'?'Nepieciešama SQL migrācija 039 precīzām grupu kopsummām.':'Grupas datus neizdevās ielādēt. Atver rindu, lai mēģinātu vēlreiz.';}
      }
     }
     break;
    }
    if(this.section!=='review'||this.diagnostics!==report||Number(this.year)!==year)return;
    for(const result of data?.groups||[]){
     const group=portion.find(g=>g.rule===result.rule&&g.key===result.group_key);
     if(!group||result.complete!==true||!Array.isArray(result.members))continue;
     this.applyFullAnomalyGroup(group,result);
     const i=this.anomalyDisplayedGroups.indexOf(group),host=root.querySelector(`.anomaly-group[data-anomaly-group-index="${i}"]`);
     if(i>=0&&host)host.outerHTML=this.anomalyGroupMarkup(group,i);
    }
   }
  })();
  try{await this.anomalyBatchPromise}finally{this.anomalyBatchPromise=null;}
 }
 applyFullAnomalyGroup(group,response){
  const own=new Map(group.primary.map(i=>[String(this.diagnostics?.findings?.[i]?.entry_id),i]));
  const year=Number(this.year);
  const received=new Set(response.members.map(r=>String(r.entry_id)));
  // A stale or inconsistent response must not hide a genuine finding.
  if(group.primary.some(i=>!received.has(String(this.diagnostics?.findings?.[i]?.entry_id))))return false;
  group.items=new Map(response.members.map(r=>{
   const idx=own.get(String(r.entry_id));
   return [String(year)+'|'+String(r.entry_id),{...r,findingIndex:idx===undefined?-1:idx,contextOnly:idx===undefined,...(idx===undefined?{}:{reviewed:this.diagnostics.findings[idx]?.reviewed,locallyResolved:this.diagnostics.findings[idx]?.locallyResolved})}];
  }));
  group.complete=true;
  this.anomalyGroupCache.set(String(year)+'|'+group.id,{...response,year,group_key:group.key});
  return true;
 }
 anomalyRowMarkup(row,group,bandKey=''){
  // One native table row per inventory event. No sticky actions, grid columns or
  // per-record approval: a grouped discrepancy is accepted once at group level.
  const idx=Number.isInteger(row.findingIndex)?row.findingIndex:-1,flagged=idx>=0;
  const rowYear=Number(row.year||this.year),historical=rowYear!==Number(this.year);
  const canWrite=!historical&&this.current&&Number(this.year)===Number(this.config.active_year)&&!this.config.year_closed;
  const actionRef=flagged?`data-i="${idx}"`:`data-related="${eattr(row.entry_id)}"`;
  const price=v=>v==null||v===''?'—':money(v);
  const note=[row.author_name||'Nav norādīts',auditDateTimeLV(row.recorded_at),row.note].filter(Boolean).join(' · ');
  // Keep the numeric quantity separate from the unit, just as in Precu saraksts.
  const amount=formatQty(row.quantity);
  return `<tr class="anomaly-entry-row audit-detail-row ${historical?'audit-reference':'audit-current'}" data-audit-band="${eattr(bandKey)}" data-entry-id="${eattr(row.entry_id)}" data-record-year="${rowYear}" ${flagged?`data-finding-index="${idx}"`:'data-context-only="true"'}>
   <td class="mono" data-label="Kods">${esc(row.code||'—')}</td>
   <td class="audit-product-name" data-label="Nosaukums"><span>${esc(row.name||'Bez nosaukuma')}</span><small>${esc(note)}</small></td>
   <td class="mono audit-barcode" data-label="Svītrkods">${esc(row.barcode||'—')}</td>
   <td class="right mono audit-quantity" data-label="Daudzums">${amount}</td>
   <td data-label="Vien.">${esc(unitLabel(row.unit)||'—')}</td>
   <td class="right mono audit-price" data-label="PZ cena">${price(row.invoice_price)}</td>
   <td class="right mono audit-price" data-label="PL cena">${price(row.shelf_price)}</td>
   <td class="right mono audit-total" data-label="PZ summa">${this.anomalyTotalMoney(row.invoice_total)}</td>
   <td class="right mono audit-total" data-label="PL summa">${this.anomalyTotalMoney(row.shelf_total)}</td>
   <td class="audit-cash" data-label="Kase">${esc(cashLabel(row.cash||'—'))}</td>
   <td class="audit-table-actions" data-label="Darbības"><div class="audit-row-actions">
    ${canWrite?`<button type="button" class="btn small secondary" data-action="anomaly-edit" ${actionRef}>Labot</button><button type="button" class="btn small danger" data-action="anomaly-void" ${actionRef}>Anulēt</button>`:''}
   </div></td>
  </tr>`;
 }
 anomalyExactMoney(values){
  // Totals in the DB may have >4 fractional digits (4-digit PZ price times
  // quantity). Add the ORIGINAL decimals, then round the total ONCE to cents.
  // Avoid float tails and avoid rounding each event before summing.
  if(!values.length)return '—';
  try{
   const parts=values.map(value=>{
    if(value===null||value===undefined||value==='')throw Error('Missing monetary value');
    const m=/^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value).trim().replace(',','.'));
    if(!m||(m[3]||'').length>40)throw Error('Invalid monetary value');
    return {negative:m[1]==='-',integer:m[2],fraction:m[3]||''};
   });
   const scale=Math.max(2,...parts.map(p=>p.fraction.length));
   const factor=10n**BigInt(scale),centFactor=10n**BigInt(scale-2);
   let total=0n;
   for(const p of parts){
    const whole=BigInt(p.integer)*factor+BigInt(p.fraction.padEnd(scale,'0')||'0');
    total+=p.negative?-whole:whole;
   }
   const absolute=total<0n?-total:total;
   const cents=(absolute+centFactor/2n)/centFactor;
   return money(fromDec2(total<0n?-cents:cents));
  }catch{return '—'}
 }
 anomalyTotalMoney(value){return this.anomalyExactMoney([value]);}
 anomalySumMoney(rows,field){return this.anomalyExactMoney(rows.map(row=>row[field]));}
 anomalyYearSummary(rows,year,rule){
  const quantity=rows.reduce((sum,row)=>sum+Number(row.quantity||0),0);
  const median=values=>{const v=values.filter(n=>Number.isFinite(n)&&n>0).sort((a,b)=>a-b);if(!v.length)return '—';const mid=(v.length-1)/2;return money((v[Math.floor(mid)]+v[Math.ceil(mid)])/2)};
  // Match the server's ANO-05 median sample: only rows with BOTH PZ and PL > 0.
  const pricedRows=rows.filter(r=>Number(r.invoice_price)>0&&Number(r.shelf_price)>0);
  const price=rule==='ANO-05'?` · PZ mediāna ${median(pricedRows.map(r=>Number(r.invoice_price)))} · PL mediāna ${median(pricedRows.map(r=>Number(r.shelf_price)))}`:'';
  return `${rows.length} ${rows.length===1?'ievade':'ievades'} · Kopējais daudzums ${formatQty(quantity)}${price}`;
 }
 anomalyIdentityTitle(group){
  const first=[...group.items.values()][0]||{};
  if(group.rule==='ANO-10')return `Sv\u012btrkods ${esc(first.barcode||'\u2014')}`;
  if(group.rule==='ANO-11')return `Preces kods ${esc(first.code||'\u2014')}`;
  if(group.rule==='ANO-13')return `Prece ${esc(first.code||'\u2014')} \u00b7 ${esc(first.name||'\u2014')}`;
  return `${esc(first.code||'\u2014')} \u00b7 ${esc(first.name||'\u2014')}`;
 }
 anomalyVariants(group){
  const variants=new Map();
  for(const row of group.items.values()){
   const key=this.auditProductBandKey(row);
   const title=`${esc(row.code||'—')} · ${esc(row.name||'—')} · ${money(row.invoice_price)}${group.rule==='ANO-13'?` · ${esc(unitLabel(row.unit)||'—')}`:''}`;
   if(!variants.has(key))variants.set(key,{key,title,rows:[]});
   variants.get(key).rows.push(row);
  }
  return [...variants.values()].map(v=>({...v,quantity:v.rows.reduce((t,r)=>t+(Number(r.quantity)||0),0)}))
   .sort((a,b)=>a.title.localeCompare(b.title,'lv'));
 }
 anomalyVariantMarkup(group){
  const variants=this.anomalyVariants(group);
  const rows=[...group.items.values()];
  const allQty=rows.reduce((t,r)=>t+(Number(r.quantity)||0),0);
  // Quantities in different units cannot be summed meaningfully.
  const units=new Set(rows.map(row=>String(row.unit||'').trim().toLowerCase()));
  const totalLabel=units.size===1?`${formatQty(allQty)} ${esc(unitLabel(rows[0]?.unit)||'')}`:'da\u017e\u0101das m\u0113rvien\u012bbas';
  const summary=`<div class="anomaly-identity-total"><strong>${this.anomalyIdentityTitle(group)}</strong><span>${variants.length} ${variants.length===1?'variants':'varianti'} \u00b7 ${rows.length} ${rows.length===1?'ievade':'ievades'} \u00b7 ${totalLabel}</span></div>`;
  const sections=variants.map((variant,i)=>`<details class="anomaly-variant-block"><summary class="anomaly-variant-header"><span class="anomaly-disclosure-chevron">${icon('chevron',16)}</span><strong>${variant.title}</strong><span>${variant.rows.length} ${variant.rows.length===1?'ievade':'ievades'} \u00b7 ${new Set(variant.rows.map(row=>String(row.unit||'').trim().toLowerCase())).size===1?`${formatQty(variant.quantity)} ${esc(unitLabel(variant.rows[0]?.unit)||'')}`:'da\u017e\u0101das m\u0113rvien\u012bbas'}</span></summary><div class="anomaly-variant-rows">${variant.rows.map(row=>this.anomalyRowMarkup(row,group)).join('')}</div></details>`).join('');
  return `${summary}<div class="anomaly-identity-variants">${sections||'<p class="anomaly-year-empty">Nav akt\u012bvu ierakstu</p>'}</div>`;
 }
 async ensureAnomalyGroupEntries(group,host){
  if(!group.identityConflict||group.complete||group.loading)return;
  group.loading=true;
  const hint=host.querySelector('[data-anomaly-group-state]');
  if(hint){hint.hidden=false;hint.textContent='Ielādējam grupas ievades…';}
  const expectedYear=Number(this.year),expectedId=group.id;
  try{
   const response=await this.api.inventoryAnomalyGroupEntries(expectedYear,group.rule,group.key);
   if(this.section!=='review'||Number(this.year)!==expectedYear||
       !Array.isArray(response?.members)||response.complete!==true||
       String(response.group_key)!==group.key||Number(response.year)!==expectedYear)
    throw Error('Serveris neatgrieza pilnu izvēlētās grupas sastāvu');
   if(!this.applyFullAnomalyGroup(group,response))throw Error('Grupas sastāvs nesakrīt ar anomālijas atradumiem; pārlādē datus');
   if(host.isConnected&&this.anomalyDisplayedGroups?.includes(group)){
    const index=this.anomalyDisplayedGroups.indexOf(group);
    host.outerHTML=this.anomalyGroupMarkup(group,index);
   }
  }catch(error){
   if(hint?.isConnected){hint.hidden=false;hint.textContent=(error?.code==='PGRST202'?'Nepieciešama SQL migrācija 038. ':'')+(error?.message||'Neizdevās ielādēt pilnu grupu')+' · Lūdzu atkārtoti atver šo rindu.';}
  }finally{group.loading=false}
 }
 anomalyQuantityTotal(rows,includeUnit=true){
  if(!rows.length)return '—';
  const units=new Set(rows.map(r=>canonical(r.unit)));
  if(units.size!==1)return 'Dažādas mērvienības';
  try{
   const quantity=rows.reduce((total,row)=>total+dec2(String(row.quantity??'').replace(',','.')),0n);
   const result=formatQty(fromDec2(quantity));
   return includeUnit?`${result} ${esc(unitLabel(rows[0].unit)||'')}`:result;
  }catch{return '—'}
 }
 anomalyCountLabel(group){
  const count=group.items.size;
  return group.identityConflict&&!group.complete?'Ielādē ievades…':`${count} ${count===1?'ievade':'ievades'}`;
 }
 anomalyBriefIdentity(group){
  const first=(group.primary||[]).map(i=>this.diagnostics?.findings?.[i]).find(Boolean)||[...group.items.values()][0]||{};
  if(group.identityConflict)return this.anomalyIdentityTitle(group);
  return `${esc(first.code||'Bez koda')} · ${esc(first.name||'Bez nosaukuma')}`;
 }
 anomalyMetric(label,value,note=''){
  return `<div class="anomaly-metric"><span>${esc(label)}</span><strong>${value}</strong>${note?`<small>${esc(note)}</small>`:''}</div>`;
 }
 anomalyCardSummary(group){
  const rows=[...group.items.values()],first=this.diagnostics?.findings?.[group.primary[0]]||rows[0]||{};
  const metrics=[];const notes=[];const metric=(label,value,note)=>metrics.push(this.anomalyMetric(label,value,note));
  const amount=v=>v==null?'—':this.anomalyTotalMoney(v);
  const median=values=>{
   const data=values.filter(x=>Number.isFinite(x)&&x>0).sort((a,b)=>a-b);
   if(!data.length)return '—';const m=(data.length-1)/2;
   return money((data[Math.floor(m)]+data[Math.ceil(m)])/2);
  };
  const range=(values)=>{
   const data=values.filter(v=>Number.isFinite(v));if(!data.length)return '—';
   const min=Math.min(...data),max=Math.max(...data);return min===max?money(min):`${money(min)} – ${money(max)}`;
  };
  if(group.rule==='ANO-06Y'){
   const current=group.thisYear||[],previous=group.previousYear||[];
   if(group.complete){
    const c=current.reduce((t,r)=>t+(Number(r.quantity)||0),0),p=previous.reduce((t,r)=>t+(Number(r.quantity)||0),0);
    metric(String(this.year-1),this.anomalyQuantityTotal(previous),`${previous.length} ievades`);
    metric(String(this.year),this.anomalyQuantityTotal(current),`${current.length} ievades`);
    metric('Pieaugums',p>0?`${c>p?'+':''}${Number(((c-p)*100/p).toFixed(1)).toLocaleString('lv-LV')}%`:'—');
   }else{metric('Salīdzinājums','Nepilni dati');notes.push('Nav saņemts pilns abu gadu salīdzinājums.');}
   notes.push('Daudzumi aptver visas kases, arī tad, ja atlasīta viena kase.');
  }else if(group.rule==='ANO-05'){
   const current=group.thisYear||rows.filter(r=>Number(r.year||this.year)===Number(this.year));
   const priced=current.filter(r=>Number(r.invoice_price)>0&&Number(r.shelf_price)>0);
   metric('PZ mediāna',group.complete?median(priced.map(r=>Number(r.invoice_price))):'Nav pilnas izlases',group.complete?`${priced.length} cenas`:undefined);
   metric('PL mediāna',group.complete?median(priced.map(r=>Number(r.shelf_price))):'Nav pilnas izlases');
   metric('PZ cenas',range(current.map(r=>Number(r.invoice_price))));
   metric('PL cenas',range(current.map(r=>Number(r.shelf_price))));
   notes.push('Mediāna no šī gada salīdzināmām cenām visās kasēs; iepriekšējais gads ir atskaitei.');
   if(!group.complete)notes.push('Pilns salīdzināšanas sastāvs nav apstiprināts.');
  }else if(group.identityConflict){
   const variants=this.anomalyVariants(group);
   const variantName=group.rule==='ANO-11'?'Nosaukumi':group.rule==='ANO-10'?'Preču varianti':'Mērvienības';
   metric(variantName,group.complete?String(variants.length):'Ielādē…');
   metric('Ievades',group.complete?String(rows.length):'Ielādē…');
   metric('Kopējais daudzums',group.complete?this.anomalyQuantityTotal(rows):'Ielādē…');
   const detailed=variants.slice(0,5).map(v=>{
    const units=new Set(v.rows.map(row=>canonical(row.unit)));
    const qty=units.size===1?`${formatQty(v.quantity)} ${esc(unitLabel(v.rows[0]?.unit)||'')}`:'dažādas mērvienības';
    return `<span class="anomaly-variant-pill"><strong>${v.title}</strong><span>${v.rows.length} iev. · ${qty}</span></span>`;
   }).join('');
   if(detailed&&group.complete)metrics.push(`<div class="anomaly-variant-overview">${detailed}${variants.length>5?`<span class="anomaly-variant-more">+${variants.length-5} varianti</span>`:''}</div>`);
   if(!group.complete)notes.push('Ielādējam grupas kopsavilkumu…');
  }else{
   // One-record rules: show the actionable numbers before the detail rows.
   const q=Number(first.quantity||0),pz=Number(first.invoice_price),pl=Number(first.shelf_price);
   switch(group.rule){
    case 'ANO-04':
     metric('PZ cena',money(first.invoice_price));metric('PL cena',money(first.shelf_price));
     metric('Uzcenojums',Number.isFinite(pz)&&pz>0&&Number.isFinite(pl)?`${Number(((pl/pz-1)*100).toFixed(1)).toLocaleString('lv-LV')}%`:'—');break;
    case 'ANO-06':case 'ANO-07':
     metric('Daudzums',`${formatQty(q)} ${esc(unitLabel(first.unit)||'')}`);break;
    case 'ANO-14':{
     metric('PZ summa',amount(first.invoice_total));metric('PL summa',amount(first.shelf_total));
     const exactTotal=(price,scale)=>{
      if(price===null||price===undefined||price==='')return '—';
      try{
       const quantity=dec2(String(first.quantity)),cost=scale===4?dec4(String(price)):dec2(String(price));
       const divisor=scale===4?10000n:100n,raw=quantity*cost,abs=raw<0n?-raw:raw;
       const cents=((abs+divisor/2n)/divisor)*(raw<0n?-1n:1n);
       const a=cents<0n?-cents:cents;
       return money((cents<0n?'-':'')+String(a/100n)+'.'+String(a%100n).padStart(2,'0'));
      }catch{return '—'}
     };
     metric('Aprēķinātā PZ summa',exactTotal(first.invoice_price,4));
     metric('Aprēķinātā PL summa',exactTotal(first.shelf_price,2));break;
    }
    case 'ANO-15':metric('PZ summa',amount(first.invoice_total));metric('PL summa',amount(first.shelf_total));break;
    case 'ANO-18':metric('Nosaukuma garums',`${String(first.name||'').trim().length} rakstz.`);break;
    case 'ANO-19':metric('Nosaukums',esc(first.name||'—'));break;
    case 'ANO-20':metric('Norādītā kase',esc(cashLabel(first.cash||'—')));break;
    case 'ANO-21':case 'ANO-23':
     metric('Saistītās ievades',`${rows.length}`);metric('Daudzums',this.anomalyQuantityTotal(rows));
     notes.push('Apskati ievades laikus, lai pārbaudītu atkārtojumu.');break;
    default:
     metric('Daudzums',`${formatQty(q)} ${esc(unitLabel(first.unit)||'')}`);
     metric('PZ cena',money(first.invoice_price));metric('PL cena',money(first.shelf_price));
   }
  }
  // The SQL issue/reason explains the condition; never identify the SQL
  // representative as the "incorrect" record in symmetric conflicts.
  return `<div class="anomaly-metric-grid">${metrics.join('')}</div>${notes.length?`<p class="anomaly-summary-hint">${notes.map(esc).join(' ')}</p>`:''}`;
 }
 anomalyBandId(group,band){return `${this.year}|${group.id}|${band.key}`}
 auditProductBandKey(row){
  // Match exact stored spelling in the list and numeric PZ at four decimals.
  let price;try{price=String(dec4(row.invoice_price))}catch{price=String(row.invoice_price??'')}
  return JSON.stringify([String(row.code??''),String(row.name??''),price,String(row.unit??'')]);
 }
 anomalyGroupBands(group){
  const rows=[...group.items.values()],bands=new Map();
  for(const row of rows){
   const year=Number(row.year||this.year),reference=year!==Number(this.year);
   const key=JSON.stringify([year,this.auditProductBandKey(row)]);
   if(!bands.has(key))bands.set(key,{key,label:`${year}. gads`,rows:[],reference,complete:!group.comparison&&!group.identityConflict||!!group.complete});
   bands.get(key).rows.push(row);
  }
  return [...bands.values()].sort((a,b)=>Number(a.reference)-Number(b.reference));
 }
 anomalyColumnGroup(){
  return '<colgroup><col style="width:7%"><col style="width:18%"><col style="width:10%"><col style="width:8%"><col style="width:5%"><col style="width:8%"><col style="width:8%"><col style="width:9%"><col style="width:9%"><col style="width:7%"><col style="width:11%"></colgroup>';
 }
 anomalyGroupBandMarkup(group,band,groupIndex){
  const open=this.anomalyOpenBands.has(this.anomalyBandId(group,band));
  const count=band.rows.length,partial=!band.complete;
  const norm=value=>String(value??'').trim().replace(/\s+/g,' ').toLocaleLowerCase('lv');
  const singleValue=(field,display)=>{
   const values=[...new Set(band.rows.map(r=>norm(r[field])))];
   if(values.length!==1)return 'Dažādi';
   return display(band.rows[0][field]);
  };
  // Incomplete group samples MUST NOT be presented as complete totals.
  const qty=partial?'Ielādē…':this.anomalyQuantityTotal(band.rows,false);
  const sumField=field=>partial?'Ielādē…':this.anomalySumMoney(band.rows,field);
  const priceField=field=>{
   if(partial)return 'Ielādē…';
   const values=band.rows.filter(r=>r[field]!=null&&r[field]!=='').map(r=>Number(r[field])).filter(Number.isFinite);
   if(values.length!==band.rows.length)return '—';
   const min=Math.min(...values),max=Math.max(...values);
   return min===max?money(min):`${money(min)} – ${money(max)}`;
  };
  const title='';
  const arrow=`<span class="audit-expand-icon expand-icon" aria-hidden="true">${icon('chevron',15)}</span>`;
  return `<tr class="audit-band-label ${band.reference?'audit-reference':''}"><th colspan="11"><span><strong>${esc(band.label)}</strong> ${title?`<span>${title}</span>`:''}</span><small>${partial?'Ielādē ievades…':`${count} ${count===1?'ievade':'ievades'}`}</small></th></tr>
    <tr class="group-row audit-band-summary ${open?'expanded':''} ${band.reference?'audit-reference':'audit-current'}" data-action="anomaly-band-toggle" data-g="${groupIndex}" data-band="${eattr(band.key)}" data-audit-summary-band="${eattr(band.key)}" role="button" tabindex="0" aria-expanded="${open?'true':'false'}" aria-label="${eattr(band.label)}: ${open?'sakļaut':'izvērst'} ievades">
     <td class="mono audit-summary-code" data-label="Kods">${arrow}<span>${singleValue('code',v=>esc(v||'—'))}</span></td>
     <td class="audit-product-name" data-label="Nosaukums"><strong>${singleValue('name',v=>esc(v||'—'))}</strong></td>
     <td class="mono audit-barcode" data-label="Svītrkods">${singleValue('barcode',v=>esc(v||'—'))}</td>
     <td class="right mono audit-quantity" data-label="Daudzums">${qty}</td>
     <td data-label="Vien.">${singleValue('unit',v=>esc(unitLabel(v)||'—'))}</td>
     <td class="right mono audit-price" data-label="PZ cena">${priceField('invoice_price')}</td>
     <td class="right mono audit-price" data-label="PL cena">${priceField('shelf_price')}</td>
     <td class="right mono audit-total" data-label="PZ summa">${sumField('invoice_total')}</td>
     <td class="right mono audit-total" data-label="PL summa">${sumField('shelf_total')}</td>
     <td class="audit-cash" data-label="Kase">${singleValue('cash',v=>esc(cashLabel(v||'—')))}</td>
     <td class="audit-table-actions" data-label="Darbības"><div class="audit-row-actions"><button type="button" class="btn small secondary audit-band-list" data-action="anomaly-band-open-list" data-g="${groupIndex}" data-band="${eattr(band.key)}">Apskatīt sarakstā</button></div></td>
    </tr>
    ${band.rows.map(row=>{
      const markup=this.anomalyRowMarkup(row,group,band.key);
      return open?markup:markup.replace('<tr class=', '<tr hidden class=');
    }).join('')}`;
 }
 anomalyHeadlineSummary(group){
  if(group.stale)return '<span class="audit-refresh-hint">Ieraksti mainījušies. Pirms pārbaudes atjauno grupu.</span>';
  if(group.rule==='ANO-06Y'){
   const current=(group.thisYear||[]),previous=(group.previousYear||[]);
   if(!group.complete)return 'Nepilns divu gadu salīdzinājums';
   const units=new Set([...current,...previous].map(r=>canonical(r.unit)));
   const c=current.reduce((t,r)=>t+(Number(r.quantity)||0),0),p=previous.reduce((t,r)=>t+(Number(r.quantity)||0),0);
   const diff=units.size===1&&p>0?`${c>p?'+':''}${Number(((c-p)*100/p).toFixed(1)).toLocaleString('lv-LV')}%`:'nav salīdzināms';
   return `<strong>Daudzuma izmaiņa: ${esc(diff)}</strong>`;
  }
  if(group.rule==='ANO-05'){
   if(!group.complete)return 'Nepilna cenu salīdzināšanas izlase';
   const samples=(group.thisYear||[]).filter(r=>Number(r.invoice_price)>0&&Number(r.shelf_price)>0);
   const median=field=>{const values=samples.map(r=>Number(r[field])).sort((a,b)=>a-b);if(!values.length)return '—';const m=(values.length-1)/2;return money(((values[Math.floor(m)]+values[Math.ceil(m)])/2).toFixed(4))};
   return `<strong>PZ mediāna: ${median('invoice_price')}</strong><strong>PL mediāna: ${median('shelf_price')}</strong><span>${samples.length} salīdzināmas cenas</span>`;
  }
  if(group.identityConflict){
   const bands=this.anomalyVariants(group),partial=!group.complete;
   return partial?'<strong>Ielādē grupas datus…</strong>':`<strong>${bands.length} ${bands.length===1?'variants':'varianti'}</strong><span>${group.items.size} ${group.items.size===1?'ievade':'ievades'}</span>`;
  }
  // Keep the existing per-rule numerical diagnosis without its former large tile cards.
  return this.anomalyCardSummary(group);
 }
 anomalyGroupMarkup(group,index){
  const findings=this.diagnostics?.findings||[];
  const active=group.primary.filter(i=>findings[i]&&!this.anomalyIsDone(findings[i])&&!this.anomalyIsPending(findings[i]));
  const pending=group.primary.some(i=>this.anomalyIsPending(findings[i]));
  const done=group.primary.every(i=>this.anomalyIsDone(findings[i]));
  const canWrite=this.current&&Number(this.year)===Number(this.config.active_year)&&!this.config.year_closed;
  const title=ANOMALY_RULES.find(r=>r[0]===group.rule)?.[1]||group.issue||'Iespējama neatbilstība';
  const bands=this.anomalyGroupBands(group);
  return `<article class="anomaly-group audit-v059 audit-v060 ${group.comparison?'anomaly-comparison':''} ${group.identityConflict?'anomaly-identity-conflict':''}" data-anomaly-group-index="${index}">
   <div class="anomaly-card-header"><div class="anomaly-card-heading"><span class="anomaly-card-rule">${esc(group.rule)} · ${esc(title)}</span><h3>${this.anomalyBriefIdentity(group)}</h3></div>
   <div class="anomaly-card-controls"><span class="anomaly-card-status ${done?'is-done':''}" data-anomaly-card-status>${pending&&!active.length?'Apstrādā':done?'Pārbaudīta grupa':'Jāpārbauda'}</span>
    <button class="btn small anomaly-accept-button anomaly-group-review ${done?'is-accepted':''}" data-action="anomaly-group-accept" data-g="${index}" aria-pressed="${done?'true':'false'}" title="Pārbaudīt visu neatbilstības grupu; atskaites ieraksti netiek apstiprināti" ${active.length&&canWrite&&!group.stale?'':'disabled'}>${pending&&!active.length?'Apstrādā':`${icon('check',15)} Pārbaudīts`}</button></div></div>
   <div class="anomaly-card-insight" data-anomaly-card-insight>${this.anomalyHeadlineSummary(group)}</div>
   <div class="audit-table-scroll"><table class="data-table audit-table">${this.anomalyColumnGroup()}
    <thead><tr><th>Kods</th><th>Nosaukums</th><th>Svītrkods</th><th class="right">Daudzums</th><th>Vien.</th><th class="right">PZ cena</th><th class="right">PL cena</th><th class="right">PZ summa</th><th class="right">PL summa</th><th>Kase</th><th>Darbības</th></tr></thead>
    <tbody>${bands.map(b=>this.anomalyGroupBandMarkup(group,b,index)).join('')}</tbody></table></div>
   <p class="anomaly-group-state" data-anomaly-group-state role="status" hidden></p>
  </article>`;
 }
 async toggleAnomalyBand(index,bandKey){
  const group=(this.anomalyDisplayedGroups||[])[index];if(!group)return;
  const openKey=this.anomalyBandId(group,{key:bandKey});
  const isOpening=!this.anomalyOpenBands.has(openKey);
  if(isOpening)this.anomalyOpenBands.add(openKey);else this.anomalyOpenBands.delete(openKey);
  let host=root.querySelector(`.anomaly-group[data-anomaly-group-index="${index}"]`);
  if(!host)return;
  if(isOpening&&group.identityConflict&&!group.complete){
   // The batched summary request normally supplies exact full data automatically.
   // Older databases retain the migration-038 fallback when the user expands a row.
   if(this.anomalyBatchPromise)await this.anomalyBatchPromise.catch(()=>{});
   if(this.section!=='review'||!(this.anomalyDisplayedGroups||[]).includes(group))return;
   if(!group.complete){
    await this.ensureAnomalyGroupEntries(group,host);
    if(!group.complete){this.anomalyOpenBands.delete(openKey);return;}
   }
  }
  host=root.querySelector(`.anomaly-group[data-anomaly-group-index="${index}"]`);
  if(host)host.outerHTML=this.anomalyGroupMarkup(group,index);
 }
 diagnosticsView(){
  if(Number(this.year)<2026)return '<section class="card panel"><div class="panel-title"><h2>Datu diagnostika</h2></div><p class="tip">Vēsturisko inventarizācijas gadu (pirms 2026) datu diagnostika ir izslēgta.</p></section>';
  if(this.diagnosticError)return `<section class="card panel diagnostic-card"><div class="panel-title"><h2>Ierakstu pārbaude</h2></div><div class="anomaly-toolbar"><label class="switches"><input type="checkbox" id="anomaly-show-accepted" ${this.anomalyShowApproved?'checked':''}> Rādīt arī apstiprinātās</label><button type="button" class="btn small secondary" data-action="refresh">${icon('refresh',14)} Mēģināt vēlreiz</button></div><div class="notice error" role="alert">${esc(this.diagnosticError)}</div></section>`;
  const data=this.diagnostics;if(!data)return '';
  const findings=Array.isArray(data.findings)?data.findings:[];
  this.anomalyDisplayedGroups=this.anomalyGroups();
  const openGroups=this.anomalyDisplayedGroups.filter(g=>g.primary.some(i=>!this.anomalyIsDone(findings[i]))).length;
  const approvedGroups=this.anomalyDisplayedGroups.length-openGroups;
  const summaryText=this.anomalyShowApproved?`${openGroups} pārbaudāmas · ${approvedGroups} pārbaudītas`:`${openGroups} ${openGroups===1?'pārbaudāma grupa':'pārbaudāmas grupas'}`;
  return `<section class="admin-diagnostics" aria-label="Ierakstu pārbaude">
   <section class="card panel diagnostic-card"><div class="panel-title"><h2>Datu anomālijas</h2><span class="tag" id="anomaly-summary-count">${summaryText}</span></div>
   <div class="anomaly-toolbar"><label class="switches"><input type="checkbox" id="anomaly-show-accepted" ${this.anomalyShowApproved?'checked':''}> Rādīt arī apstiprinātās</label></div>
   ${findings.length?`<div class="diagnostic-issues">${this.anomalyDisplayedGroups.map((group,index)=>this.anomalyGroupMarkup(group,index)).join('')}</div>${findings.length>=150?'<p class="tip">Šobrīd parādīti pirmie 150 atradumi. Lai pārbaudītu pārējos, vispirms apstrādā šos un pārlādē ierakstu pārbaudi.</p>':''}`:'<div class="notice info">Aktīvu anomāliju nav.</div>'}
   </section></section>`;
 }
 async exportInventoryData(){
  if(!this.isAdmin||this.exportBusy)return;
  const year=Number(this.exportYear??this.config.active_year);
  const available=new Set([Number(this.config.active_year),...(this.inventoryYears||[]).map(Number)]);
  if(!available.has(year))throw Error('Izvēlētais inventarizācijas gads nav pieejams');
  this.exportBusy=true;
  const button=root.querySelector('[data-action="export-inventory"]');
  const oldMarkup=button?.innerHTML;
  if(button){button.disabled=true;button.textContent='Ielādē ierakstus…';}
  try{
   const all=[];
   let afterFeed=null,afterKey=null,asOf=null;
   // Fixed-snapshot keyset pagination of GROUPS, never individual entry rows.
   while(true){
    const page=await this.api.adminInventoryExportPage(year,afterFeed,afterKey,asOf,500);
    if(!Array.isArray(page))throw Error('Nederīga eksporta servera atbilde');
    if(page.length===0)break;
    if(!asOf){asOf=page[0].snapshot_at;if(!asOf)throw Error('Trūkst eksporta atskaites laika');}
    const last=page.at(-1);
    if(last?.sort_feed==null||!last.group_key||
       (afterFeed===String(last.sort_feed)&&afterKey===last.group_key)||
       page.some(r=>r.snapshot_at!==asOf))throw Error('Eksporta lapošanas secība nav derīga');
    all.push(...page);afterFeed=String(last.sort_feed);afterKey=last.group_key;
    if(all.length>1048573)throw Error('Pārsniegts Excel rindas limits; sazinies ar administratoru');
    if(button)button.textContent=`Sagatavo eksportu (${all.length} ieraksti)…`;
    if(page.length<500)break;
   }
   if(button)button.textContent='Veido XLSX failu…';
   const blob=await makeInventoryXlsx(all,year);
   offerInventoryDownload(blob,year);
   this.toast(`Eksportētas ${all.length} grupētas preču pozīcijas (${year}).`);
  }finally{
   this.exportBusy=false;
   if(button&&button.isConnected){button.disabled=false;button.innerHTML=oldMarkup;}
  }
 }
 anomalyRulesView(){
  if(!this.isAdmin)return '';
  const config=this.anomalyRulesConfig,enabled=this.anomalyRulesOptimistic||config?.enabled;
  const heading='<div class="panel-title"><h2>Datu integritātes pārbaudes noteikumi</h2></div>';
  if(this.anomalyRulesError)return `<section class="card panel admin-anomaly-settings">${heading}<div class="notice error">${esc(this.anomalyRulesError)}</div><p class="tip">Nepieciešama datubāzes migrācija 028.</p></section>`;
  if(!enabled)return '';
  const values=this.anomalyConfig?.values;
  const thresholdInfo=this.anomalyConfigError?`<div class="notice error" role="alert">Sliekšņu saglabāšana apturēta: ${esc(this.anomalyConfigError)} Slēdži paliek pieejami.</div>`:!values?'<div class="notice error">Sliekšņi nav ielādēti. Slēdži paliek pieejami.</div>':'';
  const rows=ANOMALY_RULES.map(([key,title,description,example])=>{
   const thresholds=values?ANOMALY_THRESHOLD_FIELDS.filter(f=>f.rule===key).map(f=>`<div class="form-field anomaly-setting"><label for="anomaly-${f.key}">${esc(f.label)}</label><div class="anomaly-setting-input"><input class="field" id="anomaly-${f.key}" data-anomaly-threshold="${f.key}" aria-label="${esc(f.label)}" type="number" inputmode="decimal" step="${f.step}" min="${f.min}" max="${f.max}" value="${eattr(values[f.key])}" required><span class="anomaly-setting-unit">${esc(f.unit)}</span></div></div>`).join(''):'';
   return `<div class="anomaly-rule-row" data-rule-row="${key}"><div class="anomaly-rule-description"><strong>${esc(title)} <span class="anomaly-rule-id">${esc(key)}</span></strong><span>${esc(description)}</span><small>Piemērs: ${esc(example)}</small></div>${thresholds?`<div class="anomaly-rule-params">${thresholds}</div>`:''}<label class="anomaly-rule-control" title="${esc(title)}"><input type="checkbox" role="switch" data-anomaly-rule="${key}" ${enabled[key]?'checked':''} aria-label="${esc(title)}"><span class="anomaly-switch-track" aria-hidden="true"></span></label></div>`;
  }).join('');
  const actions=values?`<div class="anomaly-settings-actions"><button class="btn primary" type="button" data-action="save-anomaly-thresholds" ${this.anomalySettingsSaving?'disabled':''}>${this.anomalySettingsSaving?'Saglabā…':'Saglabāt sliekšņus'}</button></div>`:'';
  return `<section class="card panel admin-anomaly-settings">${heading}<p class="tip">Kopīgi visas platformas iestatījumi. Jebkurš administrators var mainīt tos visiem lietotājiem. Slēdži ieslēdz vai izslēdz diagnostikas brīdinājumus; sliekšņi nosaka šo brīdinājumu robežas. Obligātās datu korektuma un piekļuves pārbaudes nav izslēdzamas.</p>${thresholdInfo}<div class="anomaly-rules-list">${rows}</div>${actions}<p class="sr-only anomaly-save-feedback" id="anomaly-rules-save-status" role="status" aria-live="polite">${this.anomalyRulesSaving?'Saglabā noteikumus…':''}</p></section>`;
 }
 async persistAnomalyRules(){
  // A shared revision is used for BOTH rule switches and numeric thresholds.
  // Return the in-flight operation so the threshold save can queue behind it
  // instead of silently dropping the first click.
  if(this.anomalyRulesSaving)return this.anomalyRulesSavePromise;
  if(!this.anomalyRulesConfig||!this.isAdmin)return;
  this.anomalyRulesSaving=true;this.anomalyRulesSaveFailed=null;
  const work=(async()=>{
   try{
    while(this.anomalyRulesDesired){
     const desired=this.anomalyRulesDesired;this.anomalyRulesDesired=null;
     const status=root.querySelector('#anomaly-rules-save-status');if(status)status.textContent='Saglabā noteikumus…';
     try{
      const updated=await this.api.saveAnomalyRules(desired,this.anomalyRulesConfig.revision);
      this.anomalyRulesConfig=updated;
      if(this.anomalyConfig)this.anomalyConfig.revision=updated.revision;
     }catch(error){
      this.anomalyRulesSaveFailed=error;
      this.anomalyRulesDesired=null;this.anomalyRulesOptimistic=null;
      const refreshed=await this.api.adminAnomalyRules().catch(()=>null);
      if(refreshed){this.anomalyRulesConfig=refreshed;if(this.anomalyConfig)this.anomalyConfig.revision=refreshed.revision;}
      for(const input of root.querySelectorAll('[data-anomaly-rule]'))input.checked=!!this.anomalyRulesConfig?.enabled?.[input.dataset.anomalyRule];
      this.toast('Noteikumus neizdevās saglabāt: '+(error?.message||'savienojuma kļūda'),'error');break;
     }
    }
   }finally{
    this.anomalyRulesSaving=false;this.anomalyRulesOptimistic=null;
    const status=root.querySelector('#anomaly-rules-save-status');
    if(status)status.textContent=this.anomalyRulesSaveFailed?'Noteikumu izmaiņas nav saglabātas.':'Izmaiņas ir saglabātas.';
   }
  })();
  this.anomalyRulesSavePromise=work;
  try{await work;}finally{if(this.anomalyRulesSavePromise===work)this.anomalyRulesSavePromise=null;}
 }
 async saveAnomalySettings(){
  if(!this.isAdmin||!this.anomalyConfig||this.busy||this.anomalySettingsSaving)return;
  const schemaProblem=anomalySettingsSchemaProblem(this.anomalyConfig);
  if(schemaProblem){this.toast(schemaProblem,'error');return;}
  const values={};
  for(const f of ANOMALY_THRESHOLD_FIELDS){
   const input=root.querySelector('#anomaly-'+f.key);
   if(!input)throw Error('Nav pieejams sliekšņa lauks: '+f.label);
   const raw=String(input.value||'').trim().replace(',','.');
   const expression=f.decimals===0?/^\d+$/:/^\d+(?:\.\d{1,2})?$/;
   const value=Number(raw);
   if(!expression.test(raw)||!Number.isFinite(value)||value<f.min||value>f.max||!input.checkValidity()){
    input.focus();throw Error('Nederīga vērtība: '+f.label);
   }
   values[f.key]=value;
  }
  // Do not await a complete admin refresh after the write: it performs unrelated
  // RPCs (users, statistics, rules), which made the button appear stuck despite
  // a completed server transaction. Keep the entered draft in the live form.
  this.anomalySettingsSaving=true;this.setBusy(true);
  const submit=root.querySelector('[data-action="save-anomaly-thresholds"]');
  if(submit){submit.disabled=true;submit.textContent='Saglabā…';}
  const initial=this.anomalyConfig;
  try{
   if(this.anomalyRulesSavePromise)await this.anomalyRulesSavePromise;
   if(this.anomalyRulesSaveFailed)throw Error('Noteikumu slēdža saglabāšana neizdevās. Sliekšņu izmaiņas nav nosūtītas; lūdzu pārbaudiet noteikumus un mēģiniet vēlreiz.');
   let saved;
   try{saved=await this.api.saveAnomalyThresholds(values,this.anomalyConfig.revision);}
   catch(error){
    const revisionConflict=(error?.code==='PT409'||error?.code==='40001')||/changed in another session|mainīti citā sesijā/i.test(String(error?.message||''));
    if(revisionConflict){
     // First check the latest configuration; retry ONCE only when no numeric
     // threshold has changed since the user's form was loaded. A concurrent
     // switch save increments the same revision but changes no thresholds.
     const latest=await this.api.adminAnomalyThresholds();
     const problem=anomalySettingsSchemaProblem(latest);
     if(problem)throw Error(problem);
     const keys=ANOMALY_THRESHOLD_FIELDS.map(f=>f.key);
     if(keys.every(k=>latest.values[k]===values[k])){saved=latest;}
     else if(keys.every(k=>latest.values[k]===initial.values[k])){
      saved=await this.api.saveAnomalyThresholds(values,latest.revision);
     }else{
      throw Error('Anomāliju sliekšņi mainīti citā sesijā. Drošības dēļ izmaiņas nav pārrakstītas. Atsvaidziniet administrācijas skatu, pārskatiet vērtības un saglabājiet no jauna.');
     }
    }else if(error?.code==='REQUEST_TIMEOUT'){
     // After an aborted write the commit status is UNKNOWN; never blindly
     // retry. A read can establish success without creating another audit event.
     const latest=await this.api.adminAnomalyThresholds().catch(()=>null);
     if(latest&&!anomalySettingsSchemaProblem(latest)&&ANOMALY_THRESHOLD_FIELDS.every(f=>latest.values[f.key]===values[f.key]))saved=latest;
     else throw Error('Saglabāšanas pieprasījums beidzās bez apstiprinājuma. Neveiciet atkārtotu mēģinājumu, pirms administrācijas skats nav atsvaidzināts un vērtības pārbaudītas.');
    }else throw error;
   }
   const responseProblem=anomalySettingsSchemaProblem(saved);
   if(responseProblem)throw Error('Servera saglabāšanas atbilde nav derīga: '+responseProblem);
   this.anomalyConfig=saved;
   if(this.anomalyRulesConfig)this.anomalyRulesConfig.revision=saved.revision;
   this.toast('Anomāliju sliekšņi saglabāti.');
  }finally{
   this.anomalySettingsSaving=false;this.setBusy(false);
   const current=root.querySelector('[data-action="save-anomaly-thresholds"]');
   if(current){current.disabled=false;current.textContent='Saglabāt sliekšņus';}
  }
 }
 adminView(){
  if(!this.isAdmin)return '<div class="notice error">Tikai administratoram.</div>';
  return `<div class="layout-stack admin-layout"><section class="card panel admin-year-panel"><div class="panel-title"><h2>Inventarizācijas gads</h2></div><div class="key-value"><span>Aktīvais gads</span><strong>${this.config.active_year}</strong></div><div class="key-value"><span>Statuss</span><strong>${this.config.year_closed?'Noslēgts':'Atvērts'}</strong></div><div class="admin-buttons">${!this.config.year_closed?`<button class="btn danger" data-action="close-year">Noslēgt šī gada inventarizāciju</button>`:''}<button class="btn secondary" data-action="new-year-wizard">Konfigurēt jaunu inventarizāciju</button></div></section><section class="card panel"><div class="panel-title"><h2>Lietotāju administrēšana</h2><button class="btn primary" data-action="new-user">${icon('plus')} Pievienot lietotāju</button></div><div class="user-toolbar"><div class="form-field"><label for="user-status-filter">Kontu statuss</label><select class="field" id="user-status-filter">${options([{value:'all',label:'Visi'},{value:'active',label:'Aktīvie'},{value:'inactive',label:'Deaktivizētie'}],this.userStatusFilter)}</select></div><div class="users-count" id="users-count">Rādīti ${this.filteredUsers().length} no ${this.users.length} lietotājiem</div></div><div class="table-wrap users-desktop-table"><table class="data-table"><thead><tr><th>Lietotājs</th><th>E-pasts</th><th>Loma</th><th>Statuss</th><th>Ieraksti (${this.year})</th><th>Darbības</th></tr></thead><tbody id="users-table-body">${this.userTableRows()}</tbody></table></div><div class="mobile-rows users-mobile" id="users-mobile-list">${this.userMobileCards()}</div></section><section class="card panel admin-export-panel"><div class="panel-title"><h2>Inventarizācijas ierakstu eksports</h2></div><div class="field-row admin-export-controls"><div class="form-field"><label for="admin-export-year">Eksportējamais gads</label><select class="field" id="admin-export-year">${options([...new Set([Number(this.config.active_year),...(this.inventoryYears||[]).map(Number)])].sort((a,b)=>b-a),this.exportYear??Number(this.config.active_year))}</select></div><button class="btn secondary" type="button" data-action="export-inventory">${icon('download',17)} Lejupielādēt ierakstus (XLSX)</button></div></section><div class="admin-compact-panels"><section class="card panel admin-units-panel"><div class="panel-title"><h2>Mērvienības</h2></div><div class="unit-admin-list">${Object.entries(unitLabels).map(([value,label])=>`<div class="unit-admin-row">${units.includes(value)?`<button class="btn small secondary" data-action="deactivate-unit" data-unit="${eattr(value)}">Deaktivizēt</button>`:'<span class="tag">Neaktīva</span>'}<span class="unit-admin-name">${esc(value)} (${esc(label)})</span></div>`).join('')}</div><div class="field-row"><input id="new-unit-name" class="field" maxlength="32" placeholder="Jauna mērvienība" aria-label="Jauna mērvienība" ${autocompleteOff}><input id="new-unit-short" class="field" maxlength="20" placeholder="Saīsinājums" aria-label="Mērvienības saīsinājums" ${autocompleteOff}><button class="btn secondary" data-action="add-unit">Pievienot</button></div></section><section class="card panel admin-vat-panel"><div class="panel-title"><h2>Importa PVN likme</h2></div><p class="tip">Likmi piemēro tikai importētajai PL cenai turpmākajos importos. PZ cena netiek mainīta.</p><div class="field-row"><input class="field" type="number" id="import-vat-rate" inputmode="decimal" min="0" max="100" step="0.01" value="${eattr(this.importVatRate)}" aria-label="PVN likme procentos"><span>%</span><button class="btn secondary" data-action="save-import-vat">Saglabāt likmi</button></div></section></div>${this.anomalyRulesView()}<footer class="app-version" aria-label="Aplikācijas versija">Versija <span class="mono">v${esc(APP_VERSION)}</span> </footer></div>`;
 }

  renderModal(){const h=root.querySelector('#overlay-host');if(!h)return;if(!this.modal){h.innerHTML='';return}const m=this.modal;
 let body='',title='',sub='';
 if(m.type==='entry'){
  const x=m.data||{};const edit=!!m.edit;title=edit?'Labot inventarizācijas ierakstu':'Jauna preces ievade';sub=edit?`Iepriekšējā versija #${x.revision||1} tiks saglabāta vēsturē.`:`${this.year}. gada inventarizācija`;
  body=`<div class="form-grid">${fields('f-code','Preces kods (var būt tukšs)',x.code||'')}${fields('f-barcode','Svītrkods (ja pieejams)',x.barcode||'')}<div class="form-field full"><label for="f-name">Nosaukums *</label><input class="field" id="f-name" value="${eattr(x.name||'')}" ${autocompleteOff} maxlength="200" placeholder="Ievadiet vai meklējiet preci"><div id="suggestions" class="suggestions hidden"></div></div>${fields('f-qty','Daudzums *',x.quantity??'1.00','text','inputmode="decimal"')}${fieldSelect('f-unit','Mērvienība',unitChoices,x.unit||'gabali')}${fields('f-pz','Pavadzīmes cena, € *',inputPz(x.invoice_price),'text','inputmode="decimal"')}${fields('f-pl','Plaukta cena, € *',inputMoney(x.shelf_price),'text','inputmode="decimal"')}${fieldSelect('f-cash','Kase',cashOptions,x.cash||cashOptions[0])}<div class="form-field"><label>Svītrkoda nolasīšana</label><button class="btn secondary" type="button" data-action="scan">${icon('scan')} Atvērt kameru</button></div><div class="form-field full"><label for="f-note">Komentārs</label><textarea class="field" id="f-note" ${autocompleteOff} maxlength="255">${esc(x.note||'')}</textarea></div></div><div id="entry-warning" class="inline-msg"></div><div class="modal-actions"><button class="btn secondary" data-action="close">Atcelt</button><button class="btn primary" data-action="save-entry" ${this.busy?'disabled':''}>${icon('check')} ${edit?'Saglabāt labojumu':'Saglabāt ierakstu'}</button></div>`;
 } else if(m.type==='details'){
  title=m.group.name;sub=`${m.group.code||'Bez koda'} · ${m.group.cash} · ${this.year}. gads`;
  body=`<div class="key-value"><span class="k">Pavadzīmes cena</span><span class="v">${money(m.group.invoice_price)}</span></div><div class="key-value"><span class="k">Plaukta cena</span><span class="v">${money(m.group.shelf_price)}</span></div><div class="key-value"><span class="k">Kopējais daudzums</span><span class="v">${formatQty(m.group.quantity)} ${esc(unitLabel(m.group.unit))}</span></div><h3 style="margin:20px 0 10px">Atsevišķie ievades ieraksti (${m.items.length})</h3><div class="mini-list">${m.items.map((r,i)=>`<div class="mini-line"><div><div class="title">${esc(m.group.code||'—')} · ${esc(m.group.name)} · ${formatQty(r.quantity)} ${esc(unitLabel(r.unit))}</div><div class="mini-entry-finance">PZ ${money(r.invoice_price??m.group.invoice_price)} · PL ${money(r.shelf_price??m.group.shelf_price)} · PZ summa ${money(r.invoice_total)} · PL summa ${money(r.shelf_total)}</div><small>${esc(r.author_name||'Nav norādīts')} · ${esc(dateLV(r.recorded_at))} · ${r.legacy_id?'ID '+esc(r.legacy_id):'Versija '+esc(r.revision)} ${r.note?' · '+esc(r.note):''}</small></div>${true?`<div class="field-row">${this.current?`<button class="btn small secondary" data-action="edit-entry" data-i="${i}">${icon('edit',15)} Labot</button><button class="btn small danger" data-action="void-entry" data-i="${i}" title="Anulēt">${icon('trash',15)}</button>`:''}${this.isAdmin?`<button class="btn small secondary" data-action="history-entry" data-i="${i}" title="Vēsture">${icon('clock',15)}</button>`:''}</div>`:''}</div>`).join('')}</div>${this.isAdmin?`<div class="modal-actions"><button class="btn secondary" data-action="close">Aizvērt</button></div>`:''}`;
 } else if(m.type==='catalogue'){
  const x=m.data||{};title=m.edit?'Labot kataloga preci':m.readonly?'Kataloga ieraksts':'Jauna kataloga prece';sub=m.edit?'Labojumi saglabā vēsturisko versiju.':'Preces cenas tiek uzskaitītas atsevišķi.';
  const disabled=m.readonly?'disabled':'';
  if(m.readonly){
   sub=x.code?`Preces kods: ${x.code}`:'Kataloga prece';
   body=`<div class="catalogue-readonly-summary"><div class="key-value"><span class="k">Nosaukums</span><span class="v">${esc(x.name||'—')}</span></div><div class="key-value"><span class="k">Mērvienība</span><span class="v">${esc(unitLabel(x.unit)||'—')}</span></div><div class="key-value"><span class="k">Pavadzīmes cena</span><span class="v">${money(x.invoice_price)}</span></div><div class="key-value"><span class="k">Plaukta cena</span><span class="v">${x.shelf_price==null?'—':money(x.shelf_price)}</span></div></div><div class="modal-actions"><button class="btn secondary" data-action="close">Aizvērt</button></div>`;
  }else body=`<div class="form-grid">${fields('c-code','Preces kods (neobligāts)',x.code||'','text',disabled)}${fields('c-barcode','Svītrkods',x.barcode||'','text',disabled)}<div class="form-field full"><label for="c-name">Preces nosaukums *</label><input class="field" id="c-name" ${autocompleteOff} value="${eattr(x.name||'')}" ${disabled}></div>${fields('c-pz','Pavadzīmes cena, € *',inputPz(x.invoice_price),'text',`${disabled} inputmode="decimal"`)}${fields('c-pl','Plaukta cena, € (ja zināma)',inputMoney(x.shelf_price),'text',`${disabled} inputmode="decimal"`)}<div class="form-field"><label for="c-unit">Mērvienība</label><select class="field" id="c-unit" ${disabled}>${options([{value:'',label:'Nav norādīta'},...unitChoices],x.unit||'')}</select></div></div>${m.readonly?`<div class="modal-actions"><button class="btn secondary" data-action="close">Aizvērt</button></div>`:`<div class="modal-actions">${m.edit?`<button class="btn secondary" data-action="history-cat">${icon('clock',15)} Vēsture</button><button class="btn danger" data-action="hide-cat">${icon('trash',15)} Izņemt no kataloga</button>`:''}<button class="btn secondary" data-action="close">Atcelt</button><button class="btn primary" data-action="save-cat">${icon('check')} Saglabāt</button></div>`}`;
}else if(m.type==='history'){
   title=m.heading||'Izmaiņu vēsture';sub='Izmaiņu secība, jaunākā augšā.';
   body=`<div class="detail-history">${this.historyMarkup(m.items)}</div><div class="modal-actions"><button class="btn secondary" data-action="close">${this.modalStack.length?'Atpakaļ':'Aizvērt'}</button></div>`;
 }else if(m.type==='barcode-options'){
   title='Precizēt svītrkodu';sub='Šim svītrkodam ir vairākas cenu versijas. Izvēlies pareizo — nevienu neizvēlamies automātiski.';
   body=`<div class="entry-results">${(m.items||[]).map((r,i)=>`<button type="button" class="lookup-row" data-action="pick-scan-variant" data-i="${i}"><strong>${esc(r.name)}</strong><span>${esc(r.code||'Bez koda')} · ${money(r.invoice_price)} / ${money(r.shelf_price)}</span></button>`).join('')}</div><div class="modal-actions"><button class="btn secondary" data-action="close">Aizvērt</button></div>`;
 }else if(m.type==='scan'){
   const desktopCamera=isDesktopCameraClient();
   title='Nolasīt svītrkodu';sub='Novietojiet preces svītrkodu kameras rāmī.';
   const cameraPicker=desktopCamera?`<div class="form-field"><label for="scan-desktop-camera">Datora kamera</label><select class="field" id="scan-desktop-camera" disabled><option value="">Pieslēdz kameru…</option></select><div id="scan-desktop-status" role="status" aria-live="polite"></div></div>`:'';
   body=`<div class="barcode-view" id="barcode-view"><span>Sagatavojam kameru...</span><video id="scan-video" autoplay muted playsinline></video><div class="barcode-target"></div><button type="button" class="camera-torch-btn" data-action="toggle-torch" data-scanner="local" aria-pressed="false" aria-label="Ieslēgt kameras apgaismojumu" disabled>☀ Gaisma nav pieejama</button></div>${cameraPicker}<div class="camera-tune-controls" data-camera-controls="local"><label class="camera-tune-zoom" hidden>Tālummaiņa <input type="range" data-camera-zoom="local" min="1" max="4" step="0.1" value="1"><output data-camera-zoom-value="local">1×</output></label><label class="camera-tune-focus" hidden>Fokuss (tuvāk) <input type="range" data-camera-focus="local" min="0" max="1" step="0.1" value="0"><output data-camera-focus-value="local">Auto</output></label></div><p class="camera-scanner-help">${desktopCamera?'Rādi svītrkodu datora kamerai. Ja ir vairākas kameras, izvēlies vajadzīgo.':'Neliels svītrkods? Attālini telefonu, lai kamera nofokusētu. Ja pieejams, regulē tālummaiņu vai fokusu.'}</p><div class="scan-manual"><label class="btn secondary barcode-photo-btn" for="local-barcode-photo">${icon('camera',16)} ${desktopCamera?'Izvēlēties attēlu':'Uzņemt fotoattēlu'}</label><input type="file" accept="image/*" ${desktopCamera?'':'capture="environment" '}id="local-barcode-photo" hidden><label for="scan-manual">Svītrkods</label><div class="inline-lookup"><input class="field" id="scan-manual" ${autocompleteOff}><button class="btn secondary" type="button" data-action="scan-manual-search">Meklēt</button></div></div><div class="modal-actions"><button class="btn secondary" data-action="scan-stop">Atcelt</button></div>`;
 }else if(m.type==='catalogue-price-choice'){
   title='Kataloga cenas atjaunināšana';sub='Inventarizācijas ieraksts tiks saglabāts abos gadījumos.';
   body=`<p class="confirm-text">${esc(m.message)}</p><div class="modal-actions"><button type="button" class="btn secondary" data-action="catalogue-price-keep">Atstāt esošo kataloga ierakstu</button><button type="button" class="btn primary" data-action="catalogue-price-update">Atjaunināt katalogu</button></div>`;
 }else if(m.type==='confirm-password'){
   title=m.title||'Apstipriniet ar paroli';sub='Inventariz\u0101cijas gada p\u0101rvald\u012bba';
   body=`<p class="confirm-text">${esc(m.message||'Apstiprin\u0101t darb\u012bbu?')}</p><div class="form-field"><label for="year-confirm-password">Administratora parole *</label><input type="password" class="field" id="year-confirm-password" autocomplete="current-password" required></div><div class="modal-actions"><button type="button" class="btn secondary" data-action="close">Atcelt</button><button type="button" class="btn danger" data-action="confirmed-password">Apstiprin\u0101t</button></div>`;
 }else if(m.type==='confirm'){
   title='Apstiprināt darbību';sub='Darbība tiks reģistrēta audita vēsturē.';
   body=`<p class="confirm-text">${esc(m.message||'Vai apstiprināt?')}</p><div class="modal-actions"><button class="btn secondary" data-action="close">Atcelt</button><button class="btn danger" data-action="confirmed">Apstiprināt</button></div>`;
}else if(m.type==='user'){
   const x=m.data||{};title=m.edit?'Labot lietotāju':'Izveidot lietotāju';sub='Kontu var mainīt tikai administrators.';
   body=`<div class="form-grid"><div class="form-field full"><label for="u-email">E-pasts *</label><input class="field" id="u-email" type="email" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="254" value="${eattr(x.email_address||'')}" ${m.edit?'disabled':'required'}></div>${fields('u-name','Vārds',x.display_name||'')}${fieldSelect('u-role','Loma',[{value:'staff',label:'Lietotājs'},{value:'admin',label:'Administrators'}],x.role||'staff')}<div class="form-field full"><label for="u-password">${m.edit?'Iestatīt jaunu paroli (neobligāti)':'Sākotnējā parole *'}</label><input class="field" id="u-password" type="text" autocomplete="off" spellcheck="false" minlength="8" maxlength="128" ${m.edit?'':'required'}><small class="muted">Parole redzama tikai ievadīšanas laikā. Pēc saglabāšanas administrators to vairs nevar apskatīt. Vismaz 8 rakstzīmes; Supabase drošības iestatījumi var prasīt vairāk.</small></div>${m.edit?`<div class="form-field full user-active-control"><label class="user-active-label" for="u-active"><input type="checkbox" id="u-active" ${x.active?'checked':''}><span>Lietotājs ir aktīvs</span></label></div>`:''}</div><div class="modal-actions"><button class="btn secondary" type="button" data-action="close">Atcelt</button><button class="btn primary" type="submit">Saglabāt</button></div>`;
 }else if(m.type==='self-password'){
  title='Mainīt savu paroli';sub='Tikai administrators var iestatīt jaunu paroli.';
  body=`<div class="form-field"><label for="self-new-password">Jaunā parole</label><input class="field" id="self-new-password" type="text" autocomplete="off" minlength="8" maxlength="128" spellcheck="false" required></div><div class="modal-actions"><button class="btn secondary" data-action="close">Atcelt</button><button class="btn primary" data-action="save-self-password">Iestatīt paroli</button></div>`;
 }else if(m.type==='quick-entry-success'){
  title='Prece pievienota';sub='Ieraksts veiksmīgi saglabāts inventarizācijā.';
  body=this.isPhone()?`<div class="entry-save-confirm" role="status"><div class="entry-save-check" aria-hidden="true">${icon('check',62)}</div><strong>Prece pievienota</strong><div class="entry-save-name">${esc(m.name||'')}</div><dl><dt>Pavadzīmes cena</dt><dd>${money(m.invoice_price)}</dd><dt>Plaukta cena</dt><dd>${m.shelf_price==null?'—':money(m.shelf_price)}</dd><dt>Daudzums</dt><dd>${formatQty(m.quantity||'1.00')} ${esc(unitLabel(m.unit||'gabali'))}</dd><dt>Kase</dt><dd>${esc(cashLabel(m.cash||''))}</dd></dl><button class="btn primary continue-large" type="button" data-action="continue-entry">Turpināt</button></div>`:`<div class="success-note"><div class="notice info"><div><strong>${esc(m.name||'Ieraksts saglabāts')}</strong><div>${formatQty(m.quantity||'1.00')} ${esc(unitLabel(m.unit||'gabali'))} · ${esc(cashLabel(m.cash||''))}</div></div></div></div><div class="modal-actions"><button class="btn secondary" type="button" data-action="continue-entry">Turpināt</button><button class="btn primary" type="button" data-action="view-saved-entry">Apskatīt ierakstu</button></div>`;
 }else if(m.type==='import-complete'){
  title='Imports pabeigts';sub='Katalogā ievietotās un atjauninātās pozīcijas';
  const res=m.result||{},count=Array.isArray(res.imported_rows)?res.imported_rows.length:0;
  body=`<div class="import-complete"><p>Pievienotas: <strong>${esc(res.added||0)}</strong> · Atjauninātas: <strong>${esc(res.updated||0)}</strong> · Izlaistas: <strong>${esc(res.skipped||0)}</strong></p><p>Faktiski saglabātas ${count} pozīcijas. Eksporta failā norādītas plauktu cenas pēc PVN aprēķina.</p><div class="modal-actions"><button class="btn secondary" data-action="close">Aizvērt</button><button class="btn primary" data-action="xlsx-download-actual" ${count?'':'disabled'}>Lejupielādēt faktiskos importētos datus (XLSX)</button></div></div>`;
 }else if(m.type==='xlsx'||m.type==='year-wizard'){
  const isYear=m.type==='year-wizard';title=isYear?'Jauna inventarizācijas gada konfigurēšana':'Pavadzīmes XLS/XLSX imports';
  sub=isYear?`Nākamā gada katalogs: iepriekšējā gada pozīcijas un pavadzīmes dati.`:'Pilns pavadzīmes fails ar kolonnu atpazīšanu un obligātu pārbaudi.';
  const inspection=this.xlsxInspection,summary=this.xlsxPreview?.import||this.xlsxPreview,issues=this.xlsxParseProblems||[];
  const conflicts=this.xlsxConflictRows||[];
  const reviewed=conflicts.map(r=>{const resolved=this.xlsxResolutions[Number(r.row)]||{};return `<div class="import-conflict-review"><div class="import-conflict-main"><strong>${esc(r.row)}. rinda</strong> · ${esc(r.code||'—')} · ${esc(r.name||'')} · PZ ${money(r.invoice_price)}</div><div class="import-conflict-previous">${esc(r.reason||'Parametru nesakritība')}</div><label>Risinājums<select class="field" data-xlsx-resolution="${r.row}"><option value="" ${!resolved.resolution?'selected':''}>Izvēlies</option><option value="skip" ${resolved.resolution==='skip'?'selected':''}>Izlaist šo rindu</option>${r.can_update?`<option value="update" ${resolved.resolution==='update'?'selected':''}>Apstiprināt esošās preces atjaunināšanu</option>`:''}${r.can_add?`<option value="add" ${resolved.resolution==='add'?'selected':''}>Pievienot ar kopīgu svītrkodu</option>`:''}</select></label></div>`}).join('');
  const sheet=inspection?.sheets?.[inspection.sheetIndex];
  const header=sheet?.rows?.find(r=>r.row===Number(inspection.headerRow));
  const availableColumns=header?Object.entries(header.cells).map(([n,c])=>({value:Number(n),label:`${Number(n)+1}. kolonna — ${c.text||'(tukša)'}`})):[];
  const mapFields=inspection?INVOICE_FIELDS.map(f=>`<div class="form-field xlsx-map-row"><label>${esc(f.title)}</label><select class="field" data-xlsx-map="${f.key}">${options([{value:'',label:'Nav kolonnas / izvēlies'},...availableColumns],inspection.mapping[f.key]??'')}</select></div>`).join(''):'';
  const changeDetails=(this.xlsxPreview?.import?.details||this.xlsxPreview?.details||[]).filter(d=>d.status==='updated');
  const changeSummary=changeDetails.map(d=>`<li><strong>${esc(d.row)}. rinda: ${esc(d.name||d.code||'Prece')}</strong>${Array.isArray(d.changes)&&d.changes.length?`<ul>${d.changes.map(c=>`<li>${esc(c.field)}: ${esc(c.before??'nav norādīts')} → ${esc(c.after??'nav norādīts')}</li>`).join('')}</ul>`:'<span> Papildinātas esošās preces vērtības</span>'}</li>`).join('');
  const conflictSummary=(summary?.conflicts||[]).map(d=>`<li><strong>${esc(d.row)}. rinda: ${esc(d.name||d.code||'Prece')}</strong> — ${esc(d.reason||'Nesakritība')}</li>`).join('');
  const displayImportPrice=(v,key)=>String(v??''); // preserve source precision while correcting; parser applies the existing import rules
  const previewList=issues.length?`<div class="notice error"><strong>${issues.length} rindas jāpārbauda, jālabo vai jāignorē pirms importa</strong></div><div class="xlsx-invalid-list">${issues.map(problem=>`<div class="xlsx-invalid-row"><div class="xlsx-review-line"><div class="xlsx-review-message"><strong>${esc(problem.row)}. rinda</strong> · ${esc(problem.issues.join('; '))}</div><label class="xlsx-ignore-option"><input type="checkbox" data-xlsx-ignore="${problem.row}"> Ignorēt šo rindu</label></div><div class="xlsx-fix-grid">${INVOICE_FIELDS.map(f=>`<label class="xlsx-fix-field xlsx-fix-${f.key}"><span>${esc(f.title)}</span><input data-xlsx-edit="${problem.row}:${f.key}" ${['invoice_price','shelf_price'].includes(f.key)?'class="field xlsx-price-input"':'class="field"'} value="${eattr(['invoice_price','shelf_price'].includes(f.key)?displayImportPrice((this.xlsxEdits[problem.row]||{})[f.key]??problem.values[f.key],f.key):((this.xlsxEdits[problem.row]||{})[f.key]??problem.values[f.key]??''))}" ${autocompleteOff}></label>`).join('')}</div></div>`).join('')}</div>`:'';
  const reviewable=this.xlsxRows||[];
  const ignoreList=reviewable.length?`<details class="xlsx-source-review"><summary>Importējamās rindas (${reviewable.length}) — izvēlēties, kuras ignorēt</summary><div class="xlsx-source-list">${reviewable.map(r=>`<label class="xlsx-source-row"><input type="checkbox" data-xlsx-ignore="${Number(r.source_row)}" aria-label="Ignorēt ${Number(r.source_row)}. rindu"><span class="mono xlsx-source-index">${Number(r.source_row)}.</span><span class="mono xlsx-source-code">${esc(r.code||'—')}</span><span class="xlsx-source-name">${esc(r.name)}</span><span class="mono xlsx-source-price">PZ ${money(r.invoice_price)}</span><span class="xlsx-source-action">Ignorēt</span></label>`).join('')}</div></details>`:'';
  // Ignored source rows must remain reversible after validation and after a
  // previous successful preview: never make 'ignore' a one-way action.
  const ignoredList=this.xlsxIgnoredRows.size?`<details class="xlsx-source-review xlsx-ignored-review" open><summary>Ignorētās rindas (${this.xlsxIgnoredRows.size}) — var atjaunot</summary><div class="xlsx-source-list">${[...this.xlsxIgnoredRows].sort((a,b)=>a-b).map(row=>{
   const raw=sheet?.rows?.find(r=>Number(r.row)===row);
   const code=inspection?.mapping?.code==null?'':raw?.cells?.[inspection.mapping.code]?.text||'';
   const name=inspection?.mapping?.name==null?'':raw?.cells?.[inspection.mapping.name]?.text||'';
   return `<label class="xlsx-source-row"><input type="checkbox" data-xlsx-ignore="${row}" aria-label="Atjaunot ${row}. rindu" checked><span class="mono xlsx-source-index">${row}.</span><span class="mono xlsx-source-code">${esc(code||'—')}</span><span class="xlsx-source-name">${esc(name||'Tukša vai nekorekta rinda')}</span><span class="xlsx-source-price">Izlaista</span><span class="xlsx-source-action">Atjaunot</span></label>`;
  }).join('')}</div></details>`:'';

  body=`<div class="layout-stack"><p>Izvēlies pilnu pavadzīmes XLS vai XLSX failu. Atpazīsim galvenes pirmajās 30 rindās; ja vajag, norādi darblapu, galvenes rindu un kolonnu atbilstību pats. <strong>PZ cenai PVN netiek pievienots; uzglabājam līdz 4 zīmēm aiz komata, pārmērīgu Excel aprēķina precizitāti noapaļojam tikai pirms importa.</strong> Tikai PL cenai piemēros ${esc(this.importVatRate)}% PVN, noapaļojot līdz 0,01 €.</p>
    <div class="table-wrap always-visible"><table class="data-table sample-table"><thead><tr><th>KODS</th><th>PREČU NOSAUKUMS</th><th>MĒRV.</th><th>CENA</th><th>SVĪTRKODS</th><th>PLAUKTA CENA</th></tr></thead><tbody><tr><td>1-45</td><td>Sēklas</td><td>gab.</td><td>2,1234</td><td>4770012345679</td><td>3,50</td></tr></tbody></table></div>
    <a class="btn secondary template-link" href="./assets/Kataloga_importa_paraugs.xlsx" download>Lejupielādēt XLSX paraugu</a>
    <div class="form-field"><label for="xlsx-file">Pavadzīmes fails (XLS/XLSX, līdz 12 MB)</label><div class="xlsx-file-drop" data-xlsx-drop><input class="xlsx-native-file" id="xlsx-file" type="file" accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-describedby="xlsx-file-hint"><label class="btn secondary xlsx-browse-button" for="xlsx-file">${icon('upload',16)} Izvēlēties failu</label><span id="xlsx-file-hint" class="xlsx-file-hint" aria-live="polite">${this.xlsxFileName?esc(this.xlsxFileName):'vai ievelc failu šeit'}</span></div></div>
    ${inspection?`<div class="invoice-mapping"><div class="notice info">Atlasīts: <strong>${esc(this.xlsxFileName)}</strong> · ${inspection.sheets.length} darblapas</div><div class="form-grid"><div class="form-field"><label>Darblapa</label><select class="field" id="xlsx-sheet">${options(inspection.sheets.map((sh,i)=>({value:i,label:sh.title})),inspection.sheetIndex)}</select></div><div class="form-field"><label>Galvenes rinda</label><input class="field" type="number" min="1" max="5000" id="xlsx-header-row" value="${esc(inspection.headerRow)}"></div>${mapFields}</div></div>`:''}
    ${previewList}
    ${ignoreList}
    ${ignoredList}
    ${this.xlsxIgnoredRows.size?`<div class="notice info">Manuāli ignorētas ${this.xlsxIgnoredRows.size} Excel avota rindas. Tās netiks nosūtītas datubāzei. Pēc izvēles vēlreiz nospied “Pārbaudīt failu”.</div>`:''}
    ${summary?`<div class="import-result" role="status"><strong>Importa priekšskatījums</strong><div>Jauni kataloga ieraksti: <strong>${esc(summary.added||0)}</strong></div><div>Papildināti esošie ieraksti: <strong>${esc(summary.updated||0)}</strong></div><div>Izlaižami ieraksti (identiski esošajiem): <strong>${esc(summary.skipped||0)}</strong></div><div>Konflikti: <strong>${esc(summary.conflict_count||0)}</strong></div>${changeDetails.length?`<div class="import-change-summary"><strong>Kuri ieraksti un kā tiks papildināti</strong><ul>${changeSummary}</ul></div>`:''}${conflictSummary?`<div class="import-conflict-summary"><strong>Konfliktu saraksts</strong><ul>${conflictSummary}</ul></div>`:''}${summary.vat_rate!=null?`<div>PL cenas PVN: ${esc(summary.vat_rate)}%</div>`:''}</div>`:''}
    ${reviewed}
    <p class="tip">Obligāti ir tikai nosaukums un PZ cena. Nezināmas mērvienības, svītrkodus un PL cenas neizdomājam. Identiskās rindas tiek izlaistas. PL cena 0,00 € nozīmē nezināmu cenu; tā nepārraksta jau zināmu pozitīvu cenu. Zināmās jaunākās PL cenas iegūst prioritāti; vecās versijas tiek saglabātas. Ja pazīstams svītrkods ir citai precei, nepieciešams manuāls apstiprinājums. Rindas ar kļūdām netiek importētas, kamēr tās nav izlabotas vai manuāli ignorētas. Pilnīgi tukšas Excel rindas tiek izlaistas automātiski; jebkuru nolasītu preces rindu var ignorēt ar izvēles rūtiņu.</p>
    ${isYear?`<div class="notice warn-strong">${this.config.year_closed?'Pašreizējais gads ir noslēgts.':'Nākamo gadu var atvērt tikai pēc pašreizējā gada noslēgšanas.'}</div>`:''}
    <div class="modal-actions"><button class="btn secondary" data-action="close">Atcelt</button><button class="btn ${summary&&!this.xlsxNeedsRecheck&&!issues.length&&!Number(summary.conflict_count||0)?'xlsx-check-ok':'xlsx-check-needed'}" data-action="xlsx-preview" ${inspection?'':'disabled'}>${summary&&!this.xlsxNeedsRecheck&&!issues.length&&!Number(summary.conflict_count||0)?`${icon('check',16)} Faila pārbaude veiksmīga`:'Pārbaudīt failu'}</button><button class="btn primary" data-action="xlsx-commit" ${!summary||this.xlsxNeedsRecheck||issues.length||Number(summary.conflict_count||0)>0||(isYear&&!this.config.year_closed)?'disabled':''}>${isYear?'Atvērt nākamo gadu':'Apstiprināt importu'}</button></div></div>`;
 }

  h.innerHTML=`<div class="modal-backdrop ${['xlsx','year-wizard','import-complete'].includes(m.type)?'xlsx-import-backdrop':''}"><section class="modal ${['details','xlsx','year-wizard'].includes(m.type)?'wide':''} ${['xlsx','year-wizard','import-complete'].includes(m.type)?'xlsx-import-modal':''}" role="dialog" aria-modal="true" aria-label="${eattr(title)}">${m.type==='quick-entry-success'&&this.isPhone()?'':`<header class="modal-header"><div><h2>${esc(title)}</h2><p>${esc(sub)}</p></div><button class="icon-btn" data-action="close" aria-label="Aizvērt">${icon('close')}</button></header>`}${m.type==='user'?`<form id="user-form" autocomplete="off" novalidate>${body}</form>`:body}</section></div>`;
 this.dismissibleNotices(h);
 if(m.type==='scan')this.startScan();
 if(m.type==='entry'&&!m.edit&&!m.fromScan)root.querySelector('#f-name')?.focus();
 }
 // Read only; the normal preview/commit workflow and accounting parser stay unchanged.
 async loadInvoiceFile(file){
  const modal=this.modal;if(!['xlsx','year-wizard'].includes(modal?.type))return;
  const token=this.xlsxFileLoadToken=(this.xlsxFileLoadToken||0)+1;
  const active=()=>this.modal===modal&&this.xlsxFileLoadToken===token;
  const zone=root.querySelector('[data-xlsx-drop]');
  if(zone){zone.setAttribute('aria-busy','true');zone.classList.remove('is-dragover');const hint=zone.querySelector('.xlsx-file-hint');if(hint)hint.textContent='Nolasa failu…';}
  // Old preview must not be committed while another file is being inspected.
  root.querySelectorAll('[data-action="xlsx-preview"],[data-action="xlsx-commit"]').forEach(b=>b.disabled=true);
  try{
   const inspect=await inspectInvoiceXlsx(file);if(!active())return;
   this.xlsxPreview=null;this.xlsxRows=[];this.xlsxConflictRows=[];this.xlsxResolutions={};this.xlsxEdits={};this.xlsxIgnoredRows=new Set();this.xlsxParseProblems=[];
   this.xlsxInspection=inspect;this.xlsxFileName=file.name;this.importedSourceName=file.name;this.xlsxNeedsRecheck=true;
   this.showModal({type:modal.type});this.toast('Fails nolasīts. Pārbaudi kolonnu kartējumu.');
  }catch(err){if(!active())return;this.renderModal();this.toast(err.message,'error');}
 }
 showModal(m){this.modal=m;this.renderModal()}
 closeModal(){this.stopScan();const previous=this.modal;this.modal=this.modalStack.pop()||null;this.renderModal();if(previous?.type==='catalogue-price-choice'&&previous.resolve)previous.resolve(false)}
 toast(text,type='',duration=4900){
  const host=root.querySelector('#toast-host')||document.body;
  const b=document.createElement('div');b.className='toast '+type;b.setAttribute('role','status');
  const label=document.createElement('span');label.className='toast-text';label.textContent=text;b.appendChild(label);
  const close=document.createElement('button');close.type='button';close.className='notice-close';close.dataset.action='dismiss-notice';
  close.setAttribute('aria-label','Aizvērt paziņojumu');close.title='Aizvērt';close.textContent='×';b.appendChild(close);
  host.appendChild(b);setTimeout(()=>b.remove(),duration);
 }
 setBusy(b){this.busy=b;root.querySelectorAll('[data-action="save-entry"],[data-action="save-cat"],[data-action="confirmed-password"],#user-form button[type=submit],#quick-entry-form button[type=submit]').forEach(x=>x.disabled=b)}
 async click(e){const btn=e.target.closest('[data-action]');if(!btn)return;const action=btn.dataset.action;try{
   if(action==='dismiss-notice'){
    const element=btn.closest('.toast,.notice,.barcode-fallback-banner');
    if(element?.classList.contains('barcode-fallback-banner')){
     this.entryBarcodeFallbackDismissedFor=this.entryBarcodeFallbackCode;
     const panel=root.querySelector('#entry-barcode-fallback');if(panel)panel.hidden=true;
    }else element?.remove();
   }
   else if(action==='nav'){if(this.busy)return;await this.navigateSection(btn.dataset.id)}
   else if(action==='logout'){const pair=this.desktopPairId;this.desktopPairId=null;if(pair)await this.api.remoteScannerCancel(pair).catch(()=>{});this.stopRemoteScanner();await this.api.logout();this.me=null;this.login()}
   else if(action==='clear-search'){this.search='';this.offset=0;this.expandedRow=-1;this.expandedDetails=[];await this.loadSection();}
   else if(action==='diagnostic-open'){
    const f=this.anomalyActionEntry(btn);if(f)await this.openInventoryContext({entryId:f.entry_id,year:Number(f.year||this.year),code:f.code,name:f.name,invoice_price:f.invoice_price,shelf_price:f.shelf_price,cash:f.cash,unit:f.unit});
   }
   else if(action==='anomaly-edit'){const f=this.anomalyActionEntry(btn);if(f&&Number(f.year||this.year)===Number(this.year)&&this.current)this.showModal({type:'entry',edit:true,fromScan:true,fromAnomaly:true,data:f})}
   else if(action==='anomaly-void'){const f=this.anomalyActionEntry(btn);if(f&&Number(f.year||this.year)===Number(this.year)&&this.current)this.showModal({type:'confirm',message:`Anulēt ierakstu ${f.code||''} · ${f.name||''} (${formatQty(f.quantity)} ${unitLabel(f.unit)})? Ieraksts paliks audita vēsturē.`,callback:()=>this.voidEntry(f,f)})}
   else if(action==='anomaly-accept'){const idx=Number(btn.dataset.i),f=this.diagnostics?.findings?.[idx];if(f&&!this.anomalyIsDone(f))await this.acceptVisibleAnomalies([idx]);}
   else if(action==='anomaly-group-accept'){const group=(this.anomalyDisplayedGroups||[])[Number(btn.dataset.g)];if(group)await this.acceptVisibleAnomalies(group.primary,true);}
   else if(action==='anomaly-band-toggle'){await this.toggleAnomalyBand(Number(btn.dataset.g),btn.dataset.band);}
   else if(action==='anomaly-band-open-list'){
    const group=(this.anomalyDisplayedGroups||[])[Number(btn.dataset.g)];
    const band=group&&this.anomalyGroupBands(group).find(b=>b.key===btn.dataset.band);
    const row=band?.rows?.[0];
    if(row)await this.openInventoryAuditBand(group,band);
   }
   else if(action==='anomaly-accept-selected'){const all=this.diagnostics?.findings||[];const indexes=all.map((f,i)=>!this.anomalyIsDone(f)&&this.anomalySelections.has(f.entry_id+'|'+f.rule_code)?i:-1).filter(i=>i>=0);if(indexes.length)await this.acceptVisibleAnomalies(indexes);}
   else if(action==='add-unit'){if(!this.isAdmin)return;const unit=root.querySelector('#new-unit-name')?.value.trim()||'',short=root.querySelector('#new-unit-short')?.value.trim()||'';if(!unit||!short)throw Error('Norādi mērvienības nosaukumu un saīsinājumu');await this.api.adminUnitChange('add',unit,short);await this.loadAccountingSettings();await this.loadSection();this.toast('Mērvienība pievienota');}
   else if(action==='deactivate-unit'){if(!this.isAdmin)return;const unit=btn.dataset.unit;if(!window.confirm('Deaktivizēt mērvienību '+unit+'? Esošie ieraksti saglabāsies.'))return;await this.api.adminUnitChange('deactivate',unit);await this.loadAccountingSettings();await this.loadSection();this.toast('Mērvienība deaktivizēta');}
   else if(action==='export-inventory'){await this.exportInventoryData()}
   else if(action==='download-backup'){await this.downloadBackup()}
   else if(action==='save-anomaly-thresholds'){await this.saveAnomalySettings()}
   else if(action==='save-import-vat'){if(!this.isAdmin)return;const rate=Number(root.querySelector('#import-vat-rate')?.value);if(!Number.isFinite(rate)||rate<0||rate>100||!/^\d+(\.\d{1,2})?$/.test(String(root.querySelector('#import-vat-rate')?.value)))throw Error('Ievadi PVN likmi 0–100%, līdz divām zīmēm aiz komata');await this.api.setImportVatRate(rate);this.importVatRate=rate;await this.loadSection();this.toast('PVN likme saglabāta nākotnes importiem');}
   else if(action==='refresh'){if(this.section==='entry')this.readQuickDraft();this.pageCountKey='';await this.loadSection();this.toast('Dati atjaunoti')}
   else if(action==='new-entry'){await this.navigateSection('entry')}
   else if(action==='toggle-remote-scanner'){await this.toggleDesktopPair()}
   else if(action==='remote-start-camera'){await this.startRemoteScanner()}
   else if(action==='toggle-torch'){await this.toggleTorch(btn.dataset.scanner)}
   else if(action==='remote-send-manual'){const value=root.querySelector('#remote-manual-barcode')?.value||'';await this.remoteSendCode(value)}
   else if(action==='details'){const i=Number(btn.dataset.i);if(this.expandedRow===i){this.expandedRow=-1;this.expandedDetails=[];}else{const g=this.inventory[i];if(!g)return;this.expandedDetails=await this.api.inventoryDetails(g,this.year,this.inventoryUser);this.expandedRow=i;this.inlineHistory={};}this.displaySection()}
   else if(action==='new-cat'){if(!this.isAdmin)return;this.showModal({type:'catalogue',edit:false,data:{shelf_price:null}})}
   else if(action==='edit-cat'||action==='see-cat'){const d=this.catalogue[Number(btn.dataset.i)];if(d)this.showModal({type:'catalogue',edit:action==='edit-cat'&&Number(this.catalogueYear)===Number(this.config.active_year),readonly:action==='see-cat'||Number(this.catalogueYear)!==Number(this.config.active_year),data:d})}
   else if(['page-first','page-next','page-prev','page-last'].includes(action)){const size=this.section==='inventory'?this.invPageSize:this.catPageSize;this.offset=action==='page-first'?0:action==='page-last'?Math.max(0,Math.ceil(this.pageCount/size)-1)*size:Math.max(0,this.offset+(action==='page-next'?size:-size));this.expandedRow=-1;this.expandedDetails=[];await this.loadSection()}
   else if(action==='close'){this.closeModal()}
   else if(action==='continue-entry'){this.closeModal()}
   else if(action==='view-saved-entry'){const target=this.lastSavedEntry;this.closeModal();if(target)await this.openInventoryContext(target)}
   else if(action==='mark-inventory-seen'){
    if(this.section!=='inventory'||this.inventoryViewSnapshot===null||this.inventoryUnreadCount<=0)return;
    const seen=await this.api.inventoryMarkSeen(Number(this.year),this.inventoryViewSnapshot);
    this.inventorySeenCursor=Math.max(this.inventorySeenCursor,Number(seen||0));
    // Re-read has_unread from the database: it is group-level aggregation and
    // cannot be recomputed safely from the group's latest feed ID alone.
    await this.loadSection();
    this.toast('Apskates atzīme saglabāta. Jaunākie ieraksti paliek neapskatīti.');
   }
   else if(action==='open-recent-entry'){const g=this.entryRecentRows[Number(btn.dataset.i)];if(g)await this.openInventoryContext({entryId:g.entry_id,year:Number(this.config.active_year),code:g.code,name:g.name,invoice_price:g.invoice_price,shelf_price:g.shelf_price,cash:g.cash,unit:g.unit})}
   else if(action==='history-entry'){const d=this.modal?.items?.[Number(btn.dataset.i)];if(d&&this.isAdmin){const rows=await this.api.adminHistory(d.entry_id);this.showModal({type:'history',heading:'Inventarizācijas ieraksta vēsture',items:rows})}}
   else if(action==='history-cat'){const d=this.modal?.data;if(d&&this.isAdmin){const rows=await this.api.adminCatalogueHistory(d.item_id);this.modalStack.push(this.modal);this.showModal({type:'history',heading:'Kataloga izmaiņu vēsture',items:rows})}}
   else if(action==='edit-entry'){const d=this.modal?.items?.[Number(btn.dataset.i)],g=this.modal?.group;if(!d||!g)return;this.showModal({type:'entry',edit:true,data:{...g,...d,quantity:d.quantity,barcode:d.barcode||''}})}
   else if(action==='void-entry'){const d=this.modal?.items?.[Number(btn.dataset.i)],g=this.modal?.group;if(!d||!g)return;this.showModal({type:'confirm',message:`Anulēt ierakstu ${d.legacy_id||d.entry_id} (${g.name}; ${formatQty(d.quantity)} ${d.unit})? Ieraksts netiks fiziski dzēsts.`,callback:()=>this.voidEntry(d,g)})}
   else if(action==='catalogue-price-keep'||action==='catalogue-price-update'){const resolver=this.modal?.resolve;this.closeModal();if(resolver)resolver(action==='catalogue-price-update')}
   else if(action==='confirmed'){const fn=this.modal?.callback;this.closeModal();if(fn)await fn()}
   else if(action==='confirmed-password'){
     if(this.busy)return;
     const fn=this.modal?.callback,pw=root.querySelector('#year-confirm-password')?.value||'';
     if(!pw)throw Error('Ievadiet administratora paroli');
     this.setBusy(true);
     try{const confirmation=this.modal;if(fn)await fn(pw);if(this.modal===confirmation)this.closeModal();}catch(error){const field=root.querySelector('#year-confirm-password');if(field)field.value='';throw error;}finally{this.setBusy(false)}
   }
   else if(action==='save-entry'){await this.saveEntry()}
   else if(action==='save-quick'){await this.saveQuickEntry()}
   else if(action==='save-cat'){await this.saveCatalogue()}
   else if(action==='hide-cat'){const d=this.modal.data;this.showModal({type:'confirm',message:`Izņemt no kataloga: ${d.name}? Vēsturiskie dati paliks nemainīgi.`,callback:()=>this.saveCatalogue('hide',d)})}
   else if(action==='scan-entry'){this.readQuickDraft();this.scanSource='entry';this.showModal({type:'scan'})}
   else if(action==='scan'){this.scanSource='edit';this.scanReturn={...this.modal.data,_scan_edit:!!this.modal.edit,...Object.fromEntries([['code','f-code'],['name','f-name'],['quantity','f-qty'],['unit','f-unit'],['invoice_price','f-pz'],['shelf_price','f-pl'],['cash','f-cash'],['note','f-note'],['barcode','f-barcode']].map(([key,id])=>[key,root.querySelector('#'+id)?.value||'']))};this.showModal({type:'scan',returnTo:'entry'})}
   else if(action==='scan-stop'){this.stopScan();if(this.scanSource==='entry'){this.closeModal()}else{this.showModal({type:'entry',edit:!!this.scanReturn?._scan_edit,data:this.scanReturn||{}});this.scanReturn=null}}
   else if(action==='scan-manual-search'){const barcode=root.querySelector('#scan-manual')?.value.trim();if(!barcode)throw Error('Ievadiet svītrkodu');await this.handleScannedBarcode(barcode)}
   else if(action==='correct-entry-barcode'){this.readQuickDraft();const advice=barcodePrefixAdvice(this.entryDraft.barcode);if(advice?.candidate&&this.current&&!this.busy){this.entryLinkedCatalogue=null;await this.handleBarcodeLookup(advice.candidate)}}
   else if(action==='clear-entry-field'){const f=root.querySelector('#'+btn.dataset.field);if(f){f.value='';f.dispatchEvent(new Event('input',{bubbles:true,detail:{clearing:true}}));}}
   else if(action==='dismiss-empty-catalogue'){this.dismissEmptyCatalogue()}
   else if(action==='dismiss-entry-catalogue'){this.entrySearchEnabled=false;this.entryCatalogueOpen=false;this.entrySeq++;this.entrySearchState='idle';this.updateEntryResults()}
   else if(action==='open-entry-catalogue'){this.entrySearchEnabled=true;this.entryNoMatchAwaitNext=false;this.handleEntrySearchChange({clearing:true});root.querySelector('#e-code')?.focus()}
   else if(action==='entry-load-more'){await this.loadMoreEntryResults()}
   else if(action==='pick-entry-catalogue'){const item=this.entryResults[Number(btn.dataset.i)];if(item)this.pickEntryProduct(item)}
   else if(action==='pick-scan-variant'){const item=this.modal?.items?.[Number(btn.dataset.i)];if(item){this.closeModal();this.pickEntryProduct(item)}}
   else if(action==='select-entry-cash'){if(cashOptions.includes(btn.dataset.cash)){this.entryDraft.cash=btn.dataset.cash;this.entryRequestId=null;root.querySelectorAll('.cash-choice').forEach(b=>{const chosen=b.dataset.cash===btn.dataset.cash;b.classList.toggle('is-selected',chosen);b.setAttribute('aria-pressed',chosen?'true':'false')});try{localStorage.setItem('entry_last_cash_'+this.me.id,btn.dataset.cash)}catch{}}}
   else if(action==='qty-plus'||action==='qty-minus'){this.readQuickDraft();const original=dec2(this.entryDraft.quantity||'0');const next=original+(action==='qty-plus'?100n:-100n);this.fillQuickDraft({quantity:fromDec2(next<0n?0n:next)})}
   else if(action==='clear-entry'){this.debouncedSearch?.cancel?.();this.barcodeLookupSeq=(this.barcodeLookupSeq||0)+1;this.resetBarcodeFallback();this.fillQuickDraft({code:'',name:'',barcode:'',quantity:'1.00',unit:'gabali',invoice_price:'',shelf_price:'',note:''});this.entryQuery='';this.entryResults=[];this.entryCatalogueOpen=false;this.entrySearchEnabled=true;this.entryForceSearch=false;this.entrySearchSuppressed=false;this.entrySearchState='idle';this.entryNoMatchAwaitNext=false;this.entryUnitManual=false;this.entrySeq++;this.updateEntryResults();this.entryRequestId=null}
   else if(action==='close-year'){this.showModal({type:'confirm-password',title:'Noslēgt inventarizācijas gadu',message:`Noslēgt ${this.config.active_year}. gada inventarizāciju? Pēc noslēgšanas ievade būs bloķēta. Apstipriniet ar administratora paroli.`,callback:async(password)=>{await this.api.adminCloseYear(Number(this.config.active_year),password);this.config=await this.api.config();await this.loadSection();this.toast('Gads noslēgts')}})}
   else if(action==='new-year-wizard'){this.xlsxRows=[];this.xlsxInspection=null;this.xlsxEdits={};this.xlsxIgnoredRows=new Set();this.xlsxParseProblems=[];this.xlsxPreview=null;this.xlsxFileName='';this.importedSourceName='';this.xlsxConflictRows=[];this.xlsxResolutions={};this.xlsxNeedsRecheck=false;this.showModal({type:'year-wizard'})}
   else if(action==='xlsx-import'){this.xlsxRows=[];this.xlsxInspection=null;this.xlsxEdits={};this.xlsxIgnoredRows=new Set();this.xlsxParseProblems=[];this.xlsxPreview=null;this.xlsxFileName='';this.importedSourceName='';this.xlsxConflictRows=[];this.xlsxResolutions={};this.xlsxNeedsRecheck=false;this.showModal({type:'xlsx'})}
   else if(action==='xlsx-preview'){btn.classList.remove('file-ready-pulse');await this.previewXlsx()}
   else if(action==='xlsx-commit'){await this.commitXlsx()}
   else if(action==='xlsx-download-actual'){if(!this.importedXlsxBlob)throw Error('Eksporta fails nav pieejams');offerImportedDownload(this.importedXlsxBlob,this.importedSourceName)}
   else if(action==='self-password'){this.showModal({type:'self-password'})}
   else if(action==='save-self-password'){await this.saveSelfPassword()}
   else if(action==='new-user'){this.showModal({type:'user',edit:false,data:{role:'staff'}})}
   else if(action==='edit-inline-entry'){const d=this.expandedDetails[Number(btn.dataset.i)],g=this.inventory[this.expandedRow];if(d&&g&&this.current)this.showModal({type:'entry',edit:true,data:{...g,...d}})}
   else if(action==='void-inline-entry'){const d=this.expandedDetails[Number(btn.dataset.i)],g=this.inventory[this.expandedRow];if(d&&g&&this.current)this.showModal({type:'confirm',message:`Anulēt ${g.name}, ${formatQty(d.quantity)} ${d.unit}? Ieraksts paliks audita vēsturē.`,callback:()=>this.voidEntry(d,g)})}
   else if(action==='history-inline-entry'){const d=this.expandedDetails[Number(btn.dataset.i)];if(d&&this.isAdmin){if(this.inlineHistory[d.entry_id])delete this.inlineHistory[d.entry_id];else this.inlineHistory[d.entry_id]=await this.api.adminHistory(d.entry_id);this.displaySection()}}
   else if(action==='edit-user'){const d=this.users[Number(btn.dataset.i)];if(d)this.showModal({type:'user',edit:true,data:d})}
   else if(action==='toggle-user'){const d=this.users[Number(btn.dataset.i)];if(!d||d.id===this.me?.id||this.busy)return;const active=!d.active;this.showModal({type:'confirm',message:`${active?'Atkārtoti aktivizēt':'Deaktivizēt'} lietotāju ${d.display_name||d.email_address}? ${active?'Lietotājs atkal varēs pieslēgties un izmantot aplikāciju.':'Piekļuve aplikācijas datiem tiks bloķēta, bet vēsturiskie ieraksti tiks saglabāti.'}`,callback:async()=>{this.setBusy(true);try{await this.api.adminUsers('PATCH',{id:d.id,display_name:d.display_name||'',role:d.role,active});await this.loadSection();this.toast(active?'Lietotājs aktivizēts':'Lietotājs deaktivizēts');}finally{this.setBusy(false)}}})}

  }catch(err){this.toast(err.message||'Darbība neizdevās','error');this.setBusy(false)}
 }
 async voidEntry(d,g){if(!this.current)return;const payload={p_request_id:crypto.randomUUID(),p_action:'void',p_year:this.year,p_entry_id:d.entry_id,p_expected_event:d.event_id,p_code:g.code,p_name:g.name,p_quantity:d.quantity,p_unit:d.unit,p_invoice_price:g.invoice_price,p_shelf_price:g.shelf_price,p_cash:g.cash,p_note:d.note||'',p_barcode:d.barcode||null};const result=await this.api.inventorySubmit(payload);this.pageCountKey='';await this.loadSection();this.toast('Ieraksts anulēts (audita vēsture saglabāta)')}
 async entryCataloguePricePlan(code,name,pz,pl){
  // Resolve the exact identity from the active-year catalogue, not from a
  // fuzzy/paginated name search. PZ distinguishes box and individual unit.
  const context=await this.api.catalogueEntryContext(code,name,pz);
  if(!context||typeof context!=='object'||!Object.prototype.hasOwnProperty.call(context,'exact')||
     !Number.isSafeInteger(Number(context.other_variant_count))||Number(context.other_variant_count)<0){
   throw Error('Kataloga identitātes pārbaude nav pieejama. Pārbaudi datubāzes migrāciju 033.');
  }
  const candidate=context.exact||null;
  let newVariantConfirmed=false;
  if(!candidate&&Number(context.other_variant_count)>0){
   const prices=Array.isArray(context.other_prices)?context.other_prices:[];
   const previous=prices.slice(0,5).map(p=>money(p)).join(', ');
   const message=`Esošā PZ cena${prices.length>1?'s':''}: ${previous||'—'}.\n`+
    `Jaunā PZ: ${money(pz)} · PL: ${money(pl)}.\n`+
    `Izveidot atsevišķu kataloga preci? Esošās preces nemainīsies.`;
   if(!window.confirm(message))return null;
   newVariantConfirmed=true;
  }
  // A PL change is a revision of the SAME code+name+PZ identity, never a new item.
  // v041 checks the expected item and old PL atomically (rejects stale prices).
  const priceUpdateConfirmed=!!candidate&&candidate.shelf_price!==null&&
    candidate.shelf_price!==undefined&&dec2(String(candidate.shelf_price))!==dec2(String(pl));
  return {candidate,newVariantConfirmed,priceUpdateConfirmed};
 }
 async saveEntry(){if(this.busy||!this.current)return;const g=id=>root.querySelector('#'+id)?.value.trim()??'';const m=this.modal;if(m.type!=='entry')return;
  if(!g('f-name'))throw Error('Norādiet preces nosaukumu');if(!g('f-qty')||!g('f-pz')||!g('f-pl'))throw Error('Daudzums un abas cenas ir obligātas');
  const qty=safeNum(g('f-qty')),pz=safeNum(g('f-pz')),pl=safeNum(g('f-pl'));dec2(qty);dec4(pz);dec2(pl);
  if(dec2(qty)<=0n||dec4(pz)<=0n||dec2(pl)<=0n)throw Error('Daudzumam un abām cenām jābūt lielākām par 0');
  if(Number(pl)<Number(pz)&&!window.confirm('Plaukta cena ir zemāka par pavadzīmes cenu. Vai šis izņēmums ir pareizs?'))return;

  if(!this.confirmBarcodeField('f-barcode'))return;
  this.setBusy(true);try{
   const plan=await this.entryCataloguePricePlan(g('f-code'),g('f-name'),pz,pl);
   if(!plan)return;
   const payload={p_request_id:m.requestId||(m.requestId=crypto.randomUUID()),p_action:m.edit?'replace':'create',p_year:Number(this.year),p_entry_id:m.edit?m.data.entry_id:null,p_expected_event:m.edit?m.data.event_id:null,p_code:g('f-code'),p_name:g('f-name'),p_quantity:qty,p_unit:g('f-unit'),p_invoice_price:pz,p_shelf_price:pl,p_cash:g('f-cash'),p_note:g('f-note'),p_barcode:g('f-barcode')||null,
     p_catalogue_variant_confirmed:plan.newVariantConfirmed,
     p_catalogue_price_confirmed:plan.priceUpdateConfirmed,
     p_expected_catalogue_item_id:plan.priceUpdateConfirmed?plan.candidate.item_id:null,
     p_expected_catalogue_shelf_price:plan.priceUpdateConfirmed?plan.candidate.shelf_price:null};
   const saved=await this.api.inventorySubmit(payload);
   this.pageCountKey='';this.closeModal();
   if(m.fromAnomaly&&m.edit&&this.section==='review'){
    try{await this.reconcileAnomalyEdit(payload,saved)}
    catch(error){this.toast('Labojums saglabāts, bet saraksta rindas atjaunināšana neizdevās: '+(error?.message||'kļūda'),'warn')}
    this.toast('Labojums saglabāts; pārbaudes saraksts paliek atvērts.');
   }else{this.search='';this.offset=0;await this.loadSection();this.toast(m.edit?'Labojums saglabāts ar audita vēsturi':'Ieraksts saglabāts')}
  }finally{this.setBusy(false)}
 }
 async saveCatalogue(forceAction=null,data=null){if(this.busy||!this.isAdmin||this.config.year_closed)return;const m=this.modal,d=data||m.data,action=forceAction||(m.edit?'update':'create');const g=id=>root.querySelector('#'+id)?.value.trim()??'';
  if(action!=='hide'&&!g('c-name'))throw Error('Norādiet nosaukumu');if(action==='create'&&!g('c-unit'))throw Error('Izvēlies mērvienību');let pz=action==='hide'?d.invoice_price:safeNum(g('c-pz'));let pl=action==='hide'?d.shelf_price:(g('c-pl')===''?null:safeNum(g('c-pl')));if(action!=='hide'){if(pz==='')throw Error('Norādiet PZ cenu');dec4(pz);if(pl!==null)dec2(pl);
  if(dec4(pz)<=0n||(pl!==null&&dec2(pl)<0n))throw Error('PZ cenai jābūt lielākai par 0; PL cena nedrīkst būt negatīva');}

  if(action!=='hide'&&!this.confirmBarcodeField('c-barcode'))return;
  const body={p_action:action,p_item_id:action==='create'?null:d.item_id,p_expected_revision:action==='create'?null:d.revision,p_code:action==='hide'?d.code:g('c-code'),p_name:action==='hide'?d.name:g('c-name'),p_invoice_price:pz,p_shelf_price:pl,p_barcode:action==='hide'?d.barcode:g('c-barcode')||null,p_unit:action==='hide'?(d.unit||null):(g('c-unit')||null)};
  this.setBusy(true);try{await this.api.catalogueChange(body);this.pageCountKey='';this.closeModal();await this.loadSection();this.toast(action==='hide'?'Prece izņemta no kataloga':'Kataloga izmaiņas saglabātas')}finally{this.setBusy(false)}
 }
 async saveUser(){if(this.busy)return;const d=this.modal.data,m=this.modal,g=id=>root.querySelector('#'+id)?.value.trim()??'';const password=root.querySelector('#u-password')?.value||'';const email=g('u-email');if(!m.edit){if(!email)throw Error('Ievadiet e-pastu');if(!/^\S+@\S+\.\S+$/.test(email))throw Error('Ievadiet derīgu e-pasta adresi');}if((!m.edit||password)&& (password.length<8||password.length>128))throw Error('Parolei jābūt 8–128 rakstzīmju garai');const payload=m.edit?{id:d.id,display_name:g('u-name'),role:g('u-role'),active:!!root.querySelector('#u-active')?.checked,...(password?{password}:{})}:{email,password,display_name:g('u-name'),role:g('u-role')};this.setBusy(true);try{const res=await this.api.adminUsers(m.edit?'PATCH':'POST',payload);this.closeModal();await this.loadSection();this.toast(res.message||'Saglabāts')}finally{this.setBusy(false)}}
change(e){
 if(e.target.id==='scan-desktop-camera'){
  if(this.modal?.type==='scan'&&isDesktopCameraClient())this.startDesktopScan(e.target.value).catch(error=>this.toast(error.message,'warn'));
  return;
 }
 if(e.target.id==='local-barcode-photo'||e.target.id==='remote-barcode-photo'){
  const file=e.target.files?.[0],scope=e.target.id.startsWith('remote')?'remote':'local';
  e.target.value='';
  if(file)this.handleBarcodePhoto(file,scope).catch(error=>this.toast(error.message||'Neizdevās nolasīt svītrkodu.','warn'));
  return;
 }
  if(e.target.matches('[data-anomaly-rule]')){
   if(!this.isAdmin||!this.anomalyRulesConfig)return;
   if(this.busy){e.target.checked=!e.target.checked;this.toast('Vispirms pabeidziet sliekšņu saglabāšanu.','warn');return;}
   const key=e.target.dataset.anomalyRule;
   if(!ANOMALY_RULES.some(r=>r[0]===key))return;
   this.anomalyRulesOptimistic={...(this.anomalyRulesOptimistic||this.anomalyRulesConfig.enabled),[key]:!!e.target.checked};
   this.anomalyRulesDesired={...this.anomalyRulesOptimistic};
   this.persistAnomalyRules().catch(error=>this.toast(error.message,'error'));return;
  }
  if(e.target.matches('[data-xlsx-ignore]')){
   if(!['xlsx','year-wizard'].includes(this.modal?.type))return;
   const row=Number(e.target.dataset.xlsxIgnore);
   if(!Number.isInteger(row)||row<1)return;
   if(e.target.checked)this.xlsxIgnoredRows.add(row);else this.xlsxIgnoredRows.delete(row);
   this.xlsxPreview=null;this.xlsxConflictRows=[];this.xlsxResolutions={};this.xlsxNeedsRecheck=true;
   try{const parsed=this.parsedXlsx();this.xlsxRows=parsed.rows;this.xlsxParseProblems=parsed.problems;}
   catch(error){this.toast(error.message,'warn');}
   const openReview=root.querySelector('.xlsx-source-review')?.open;
   const type=this.modal.type;this.showModal({type});
   if(openReview)root.querySelector('.xlsx-source-review')?.setAttribute('open','');
   return;
  }
  if(e.target.matches('[data-xlsx-resolution]')){const row=Number(e.target.dataset.xlsxResolution);const meta=this.xlsxConflictRows.find(r=>Number(r.row)===row);if(!meta)return;this.xlsxResolutions[row]={...this.xlsxResolutions[row],resolution:e.target.value};this.xlsxNeedsRecheck=true;const submit=root.querySelector('[data-action="xlsx-commit"]');if(submit)submit.disabled=true;return;}
  if(e.target.id==='xlsx-file'){
   const file=e.target.files?.[0];if(file)this.loadInvoiceFile(file);return;
  }
  if(e.target.id==='xlsx-sheet'){
   if(!this.xlsxInspection)return;const i=Number(e.target.value),sh=this.xlsxInspection.sheets[i];if(!sh)return;
   this.xlsxInspection.sheetIndex=i;this.xlsxIgnoredRows=new Set();this.xlsxEdits={};const candidate=sh.candidates[0]||{row:12,mapping:{}};
   this.xlsxInspection.headerRow=candidate.row;this.xlsxInspection.mapping={...candidate.mapping};this.xlsxPreview=null;this.xlsxNeedsRecheck=true;this.showModal({type:this.modal.type});return;
  }
  if(e.target.id==='xlsx-header-row'){
   if(!this.xlsxInspection)return;const n=Number(e.target.value);if(!Number.isInteger(n)||n<1||n>5000)return;
   this.xlsxInspection.headerRow=n;this.xlsxIgnoredRows=new Set();this.xlsxEdits={};const candidate=this.xlsxInspection.sheets[this.xlsxInspection.sheetIndex].candidates.find(c=>c.row===n);
   this.xlsxInspection.mapping={...(candidate?.mapping||{})};this.xlsxPreview=null;this.xlsxNeedsRecheck=true;this.showModal({type:this.modal.type});return;
  }
  if(e.target.matches('[data-xlsx-map]')){
   if(!this.xlsxInspection)return;const key=e.target.dataset.xlsxMap;
   if(e.target.value==='')delete this.xlsxInspection.mapping[key];else this.xlsxInspection.mapping[key]=Number(e.target.value);
   this.xlsxPreview=null;this.xlsxNeedsRecheck=true;
   const commit=root.querySelector('[data-action="xlsx-commit"]');if(commit)commit.disabled=true;return;
  }

  if(e.target.id==='admin-export-year'&&this.section==='admin'&&this.isAdmin){this.exportYear=Number(e.target.value);return}
  if(e.target.id==='inventory-year-select'&&this.section==='inventory'){
   this.year=Number(e.target.value);this.inventoryViewSnapshot=null;this.inventoryMarkerYear=null;
   try{localStorage.setItem('inventory_view_year_'+this.me.id,String(this.year))}catch{}
   this.offset=0;this.expandedRow=-1;this.expandedDetails=[];this.pageCountKey='';this.loadSection();return;
  }
  if(e.target.id==='catalogue-year-select'&&this.section==='catalogue'){
   this.catalogueYear=Number(e.target.value);
   try{localStorage.setItem('catalogue_view_year_'+this.me.id,String(this.catalogueYear))}catch{}
   this.offset=0;this.pageCountKey='';this.loadSection();return;
  }
  if(e.target.id==='entry-recent-count'){const size=Number(e.target.value);if(![5,10,20,50].includes(size))return;this.entryRecentLimit=size;try{localStorage.setItem('entry_recent_limit_'+this.me.id,String(size))}catch{}this.loadEntryRecent();return;}
  if(e.target.id==='entry-recent-enabled'){
   this.readQuickDraft();this.entryRecentEnabled=e.target.checked;
   try{localStorage.setItem('entry_recent_enabled_'+this.me.id,this.entryRecentEnabled?'1':'0')}catch{}
   const panel=root.querySelector('.entry-recent');if(panel)panel.hidden=!this.showEntryRecent;
   if(this.showEntryRecent)this.loadEntryRecent().then(()=>this.pollEntryFeed());
   return;
  }
  if(e.target.id==='entry-search-toggle'){this.readQuickDraft();this.entrySearchEnabled=e.target.checked;this.entrySeq++;this.entryNoMatchAwaitNext=false;if(this.entrySearchEnabled)this.handleEntrySearchChange({clearing:true});else{this.entryCatalogueOpen=false;this.entrySearchState='idle';this.updateEntryResults()}return}
  if(e.target.id==='e-unit'){this.entryUnitManual=true;this.readQuickDraft();this.entryRequestId=null;return}
  if(e.target.id==='page-select'&&['inventory','catalogue'].includes(this.section)){const max=Math.max(1,Math.ceil(this.pageCount/(this.section==='inventory'?this.invPageSize:this.catPageSize))),n=Number(e.target.value);if(!Number.isInteger(n)||n<1||n>max){this.toast('Nederīgs lapas numurs','warn');return;}this.offset=(n-1)*(this.section==='inventory'?this.invPageSize:this.catPageSize);this.expandedRow=-1;this.expandedDetails=[];this.loadSection();return;}
  if(e.target.id==='inventory-sort'){this.inventorySort=e.target.value;this.offset=0;this.expandedRow=-1;this.expandedDetails=[];this.loadSection();return}
  if(e.target.id==='inventory-direction'){this.inventoryDirection=e.target.value;this.offset=0;this.expandedRow=-1;this.expandedDetails=[];this.loadSection();return}
  if(e.target.id==='catalogue-sort'){this.catalogueSort=e.target.value;this.offset=0;this.loadSection();return}
  if(e.target.id==='catalogue-direction'){this.catalogueDirection=e.target.value;this.offset=0;this.loadSection();return}
  if(e.target.id==='inventory-user'){this.inventoryUser=e.target.value;this.offset=0;this.expandedRow=-1;this.loadSection();return}
  if(e.target.id==='cash-select'){this.cash=e.target.value;this.offset=0;this.expandedRow=-1;this.loadSection();return}
  if(e.target.id==='anomaly-show-accepted'&&this.section==='review'){
   const includeAccepted=!!e.target.checked;
   if(includeAccepted===this.anomalyShowApproved)return;
   this.anomalyShowApproved=includeAccepted;
   this.reviewLoadLabel=includeAccepted?'Ielādējam arī apstiprinātās anomālijas…':'Ielādējam vēl nepārbaudītās anomālijas…';
   // Re-query, not just toggle visibility: the RPC normally excludes reviewed
   // findings. loadSection has a scoped loading panel and stale-response guard.
   this.loadSection().then(()=>{
    if(this.section!=='review'||this.anomalyShowApproved!==includeAccepted)return;
    if(this.diagnosticError)this.toast('Anomāliju atlasi neizdevās atjaunot.','error');
    else this.toast(includeAccepted?'Parādītas arī apstiprinātās anomālijas.':'Parādītas tikai nepārbaudītās anomālijas.');
    this.reviewLoadLabel='';
   }).catch(error=>{this.reviewLoadLabel='';this.toast('Anomāliju atlasi neizdevās atjaunot: '+(error?.message||'Savienojuma kļūda'),'error');});
   return;
  }
  if(e.target.id==='stats-year'||e.target.id==='review-year'){this.year=Number(e.target.value);this.inventoryViewSnapshot=null;this.inventoryMarkerYear=null;try{localStorage.setItem('inventory_view_year_'+this.me.id,String(this.year))}catch{}this.loadSection();return}
  if(e.target.id==='stats-cash'||e.target.id==='review-cash'){this.statsCash=e.target.value;this.loadSection();return}
  if(e.target.id==='user-status-filter'){this.userStatusFilter=e.target.value;this.refreshUserRows();return}
  if(e.target.id==='inventory-page-size'){this.invPageSize=Number(e.target.value);this.offset=0;this.expandedRow=-1;this.loadSection();return}
  if(e.target.id==='catalogue-page-size'){this.catPageSize=Number(e.target.value);this.offset=0;this.loadSection();return}
  if(e.target.id.startsWith('e-')){this.readQuickDraft();this.entryRequestId=null;this.quickPriceWarning();return}
 }
 blur(e){
  if(['e-pz','e-pl','c-pz','c-pl','f-pz','f-pl'].includes(e.target.id)){
   const raw=e.target.value.trim().replace(',','.');
   if(raw&&/^\d+(\.\d{1,2})?$/.test(raw)){e.target.value=inputMoney(raw);if(e.target.id.startsWith('e-'))this.readQuickDraft();}
  }
 }
 input(e){
  if(e.target.matches('[data-camera-zoom],[data-camera-focus]')){
   const scope=e.target.dataset.cameraZoom||e.target.dataset.cameraFocus;
   const type=e.target.matches('[data-camera-zoom]')?'zoom':'focus';
   this.setCameraControl(scope,type,e.target.value).catch(error=>this.toast(error.message,'warn'));return;
  }
  if(e.target.matches('[data-xlsx-edit]')){const [row,key]=e.target.dataset.xlsxEdit.split(':');this.xlsxEdits[row]={...(this.xlsxEdits[row]||{}),[key]:e.target.value};this.xlsxNeedsRecheck=true;const commit=root.querySelector('[data-action="xlsx-commit"]');if(commit)commit.disabled=true;return;}
  if(e.target.matches('[data-xlsx-shelf]')){const row=Number(e.target.dataset.xlsxShelf);const meta=this.xlsxConflictRows.find(r=>Number(r.row)===row);if(!meta)return;this.xlsxResolutions[row]={...this.xlsxResolutions[row],shelf_price:e.target.value.trim(),expected_item_id:meta.existing_item_id,expected_revision:meta.existing_revision};this.xlsxNeedsRecheck=true;const submit=root.querySelector('[data-action="xlsx-commit"]');if(submit)submit.disabled=true;return;}
  if(e.target.id.startsWith('e-')){
   const k={'e-code':'code','e-name':'name','e-barcode':'barcode'}[e.target.id];const previous=k?String(this.entryDraft[k]||''):'';
   this.readQuickDraft();this.entryRequestId=null;
   if(k&&String(this.entryDraft[k]||'')!==previous)this.barcodeLookupSeq=(this.barcodeLookupSeq||0)+1;
   if(k==='barcode'&&String(this.entryDraft.barcode||'')!==previous)this.resetBarcodeFallback();
   if((k==='code'||k==='name')&&this.entryLinkedCatalogue&&canonical(this.entryDraft[k])!==canonical(this.entryLinkedCatalogue[k]))this.entryLinkedCatalogue=null;
   this.quickPriceWarning();
   if(k)this.handleEntrySearchChange({clearing:!!e.detail?.clearing||String(this.entryDraft[k]||'').length<=previous.length});
   return;
  }
  if(e.target.id==='search-input'){this.search=e.target.value;this.offset=0;this.expandedRow=-1;this.debouncedSearch();return}
  if(this.modal?.type==='entry'&&e.target.id==='f-name'){this.searchSuggestions(e.target.value);this.modal.requestId=null;return}
  if(this.modal?.type==='entry'&&e.target.id.startsWith('f-'))this.modal.requestId=null;
 }
  async searchSuggestions(term){if(!term||term.trim().length<2){root.querySelector('#suggestions')?.classList.add('hidden');return}const q=term.trim();try{const arr=await this.api.catalogueSearch(q,0,8);if(this.modal?.type!=='entry'||root.querySelector('#f-name')?.value!==term)return;this.suggest=arr;const box=root.querySelector('#suggestions');if(!box)return;box.classList.toggle('hidden',!arr.length);box.innerHTML=arr.map((r,i)=>`<button class="suggestion" data-action="choose-suggestion" data-i="${i}"><b>${esc(r.name)}</b><span>${esc(r.code||'Bez koda')} · PZ ${money(r.invoice_price)} · PL ${money(r.shelf_price)}</span></button>`).join('');}catch{}}
 async bindTorchButton(scanner,scope){
  if(!scanner?.stream)return;
  const track=scanner.stream.getVideoTracks()[0];
  let caps={};try{caps=track?.getCapabilities?.()||{}}catch{}
  scanner.torchSupported=track?.readyState==='live'&&caps.torch===true&&typeof track.applyConstraints==='function';
  scanner.torchOn=false;
  const button=root.querySelector(`[data-action="toggle-torch"][data-scanner="${scope}"]`);
  if(button){button.hidden=false;button.disabled=!scanner.torchSupported;button.setAttribute('aria-pressed','false');button.textContent=scanner.torchSupported?'☀ Ieslēgt gaismu':'☀ Gaisma nav pieejama';button.title=scanner.torchSupported?'Ieslēgt kameras gaismu':'Šī kamera vai pārlūks neļauj kontrolēt zibspuldzi';}
  // The browser has no universal camera 'macro mode'. Progressive camera-track
  // capabilities are more reliable than claiming all Android/iOS lenses support it.
  try{if(Array.isArray(caps.focusMode)&&caps.focusMode.includes('continuous'))await track.applyConstraints({advanced:[{focusMode:'continuous'}]})}catch{}
  const zoom=root.querySelector(`[data-camera-zoom="${scope}"]`);
  if(zoom&&caps.zoom&&Number.isFinite(caps.zoom.min)&&Number.isFinite(caps.zoom.max)&&caps.zoom.max>caps.zoom.min){
   zoom.parentElement.hidden=false;zoom.min=String(caps.zoom.min);zoom.max=String(caps.zoom.max);zoom.step=String(caps.zoom.step||0.1);
   zoom.value=String(track.getSettings?.().zoom||caps.zoom.min);
   const label=root.querySelector(`[data-camera-zoom-value="${scope}"]`);if(label)label.textContent=Number(zoom.value).toFixed(1)+'×';
  }
  const focus=root.querySelector(`[data-camera-focus="${scope}"]`);
  if(focus&&caps.focusDistance&&Array.isArray(caps.focusMode)&&caps.focusMode.includes('manual')&&caps.focusDistance.max>caps.focusDistance.min){
   focus.parentElement.hidden=false;focus.min=String(caps.focusDistance.min);focus.max=String(caps.focusDistance.max);focus.step=String(caps.focusDistance.step||0.01);
   focus.value=String(track.getSettings?.().focusDistance||caps.focusDistance.min);
   const label=root.querySelector(`[data-camera-focus-value="${scope}"]`);if(label)label.textContent='Manuāli';
  }
 }
 async setCameraControl(scope,type,value){
  const scanner=scope==='remote'?this.remoteScanner:this.scanner,track=scanner?.stream?.getVideoTracks?.()[0];
  if(!scanner?.active||track?.readyState!=='live')return;
  const numeric=Number(value);if(!Number.isFinite(numeric))return;
  try{
   const setting=type==='zoom'?{zoom:numeric}:{focusMode:'manual',focusDistance:numeric};
   await track.applyConstraints({advanced:[setting]});
   const label=root.querySelector(`[data-camera-${type}-value="${scope}"]`);
   if(label)label.textContent=type==='zoom'?numeric.toFixed(1)+'×':'Manuāli';
  }catch{this.toast('Šajā kamerā pielāgošana nav pieejama.','warn')}
 }
 async toggleTorch(scope){
  const scanner=scope==='remote'?this.remoteScanner:this.scanner;
  const track=scanner?.stream?.getVideoTracks?.()[0];
  if(!scanner?.torchSupported||!track||track.readyState!=='live'){
   this.toast('Šī kamera vai pārlūks neatbalsta zibspuldzes ieslēgšanu.','warn');return;
  }
  const next=!scanner.torchOn;
  try{
   await track.applyConstraints({advanced:[{torch:next}]});
   if((scope==='remote'?this.remoteScanner:this.scanner)!==scanner)return;
   scanner.torchOn=next;
   const button=root.querySelector(`[data-action="toggle-torch"][data-scanner="${scope}"]`);
   if(button){button.setAttribute('aria-pressed',String(next));button.textContent=next?'\u2600 Izslēgt gaismu':'\u2600 Ieslēgt gaismu';}
  }catch{this.toast('Kameras gaismu nevar ieslēgt šajā ierīcē.','warn');}
 }
 async startScan(){
  if(isDesktopCameraClient())return this.startDesktopScan();
  this.stopScan();const view=root.querySelector('#barcode-view');if(!view)return;
  const video=view.querySelector('video');
  if(!navigator.mediaDevices?.getUserMedia){
   view.insertAdjacentHTML('beforeend','<div class="scan-unavailable">Kamera nav pieejama. Izmanto fotoattēlu vai ievadi kodu zemāk.</div>');return;
  }
  try{
   const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false});
   if(this.modal?.type!=='scan'){stream.getTracks().forEach(t=>t.stop());return}
   this.scanner={stream,active:true};video.srcObject=stream;await video.play();await this.bindTorchButton(this.scanner,'local');
   const detector=createBarcodeVideoDecoder();
   const scanner=this.scanner;scanner.decoder=detector;
   const scan=async()=>{if(this.scanner!==scanner||!scanner.active||this.modal?.type!=='scan')return;
    if(!document.hidden){
     try{
      const found=await detector.detect(video);
      if(this.scanner!==scanner||!scanner.active||this.modal?.type!=='scan')return;
      if(found[0]?.rawValue){try{await this.handleScannedBarcode(found[0].rawValue)}catch{this.toast('Svītrkoda meklēšana neizdevās','error')}return;}
     }catch{}
    }
    if(this.scanner===scanner&&scanner.active)this.scannerTimer=setTimeout(scan,detector.engine==='native'?180:300);
   };scan();
  }catch{this.stopScan();if(view.isConnected)view.insertAdjacentHTML('beforeend','<div class="scan-unavailable">Kamera nav pieejama. Izmanto fotoattēlu vai ievadi kodu zemāk.</div>')}
 }
 // Webcam-only startup: do not change the Android/iOS getUserMedia path above.
 async startDesktopScan(deviceId=''){
  this.stopScan();
  const epoch=this.desktopScanEpoch;
  const view=root.querySelector('#barcode-view'),video=view?.querySelector('video');
  const chooser=root.querySelector('#scan-desktop-camera');
  const status=root.querySelector('#scan-desktop-status');
  if(!view||!video||!isDesktopCameraClient())return;
  const current=()=>this.desktopScanEpoch===epoch&&this.modal?.type==='scan'&&view.isConnected&&root.querySelector('#barcode-view')===view;
  if(chooser)chooser.disabled=true;
  if(status)status.textContent='Pieprasām piekļuvi kamerai…';
  if(!navigator.mediaDevices?.getUserMedia){
   if(status)status.textContent='Šim pārlūkam nepieciešams HTTPS un kameras atbalsts.';
   view.insertAdjacentHTML('beforeend','<div class="scan-unavailable">Kamera nav pieejama. Izvēlies attēlu vai ievadi kodu.</div>');
   return;
  }
  let stream=null;
  try{
   const constraints=deviceId?{deviceId:{exact:deviceId},width:{ideal:1280},height:{ideal:720}}:{width:{ideal:1280},height:{ideal:720}};
   try{stream=await navigator.mediaDevices.getUserMedia({video:constraints,audio:false});}
   catch(error){
    if(!current())return;
    // Some desktop browsers/cameras reject resolution or a removed camera.
    // Never retry a denied permission or an already-busy camera.
    if(!['OverconstrainedError','TypeError'].includes(error.name)&&!(deviceId&&error.name==='NotFoundError'))throw error;
    stream=await navigator.mediaDevices.getUserMedia({video:true,audio:false});
   }
   if(!current()){stream.getTracks().forEach(t=>t.stop());return;}
   const scanner={stream,active:true,desktop:true};this.scanner=scanner;
   video.srcObject=stream;
   await video.play();
   if(!current()||this.scanner!==scanner){this.stopDesktopStreamIfStale(scanner);return;}
   await this.bindTorchButton(scanner,'local');
   if(!current()||this.scanner!==scanner){this.stopDesktopStreamIfStale(scanner);return;}
   if(status)status.textContent='Kamera ieslēgta. Svītrkodu novieto rāmī.';
   this.populateDesktopCameras(scanner,deviceId,epoch).catch(()=>{});
   const decoder=createBarcodeVideoDecoder();scanner.decoder=decoder;
   const scan=async()=>{
    if(!current()||this.scanner!==scanner||!scanner.active)return;
    if(!document.hidden){
     try{
      const found=await decoder.detect(video);
      if(!current()||this.scanner!==scanner||!scanner.active)return;
      if(found[0]?.rawValue){
       try{await this.handleScannedBarcode(found[0].rawValue);}
       catch{this.toast('Svītrkoda meklēšana neizdevās','error');}
       return;
      }
     }catch{}
    }
    if(current()&&this.scanner===scanner&&scanner.active)this.scannerTimer=setTimeout(scan,decoder.engine==='native'?180:300);
   };
   scan();
  }catch(error){
   if(!current()){if(stream)stream.getTracks().forEach(t=>t.stop());return;}
   this.stopScan();
   const message=['NotAllowedError','PermissionDeniedError','SecurityError'].includes(error?.name)
    ?'Atļauj kameru pārlūka vietnes iestatījumos.'
    :['NotFoundError','DevicesNotFoundError'].includes(error?.name)
     ?'Datoram nav atrasta pieejama kamera.'
     :['NotReadableError','TrackStartError'].includes(error?.name)
      ?'Kamera ir aizņemta citā lietotnē.'
      :'Neizdevās ieslēgt kameru.';
   if(status)status.textContent=message;
   if(view.isConnected)view.insertAdjacentHTML('beforeend','<div class="scan-unavailable">Izvēlies attēlu vai ievadi svītrkodu manuāli.</div>');
  }
 }
 stopDesktopStreamIfStale(scanner){
  if(this.scanner===scanner){this.stopScan();return;}
  scanner.active=false;scanner.stream.getTracks().forEach(t=>t.stop());
 }
 async populateDesktopCameras(scanner,requestedId,epoch){
  let devices=[];
  try{if(navigator.mediaDevices?.enumerateDevices)devices=(await navigator.mediaDevices.enumerateDevices()).filter(device=>device.kind==='videoinput');}
  catch{} // A camera can still work even if the browser refuses device enumeration.
  if(this.desktopScanEpoch!==epoch||this.scanner!==scanner||!scanner.active)return;
  const chooser=root.querySelector('#scan-desktop-camera');if(!chooser)return;
  const activeId=scanner.stream.getVideoTracks()[0]?.getSettings?.().deviceId||requestedId||'';
  const seen=new Set();
  const cameras=devices.filter(device=>device.deviceId&&!seen.has(device.deviceId)&&seen.add(device.deviceId));
  chooser.replaceChildren();
  const defaultOption=document.createElement('option');defaultOption.value='';defaultOption.textContent='Kamera pēc noklusējuma';chooser.append(defaultOption);
  cameras.forEach((device,index)=>{
   const option=document.createElement('option');option.value=device.deviceId;
   option.textContent=device.label||`Kamera ${index+1}`;chooser.append(option);
  });
  chooser.value=cameras.some(device=>device.deviceId===activeId)?activeId:'';
  chooser.disabled=cameras.length<2;
 }
 async handleBarcodePhoto(file,scope){
  const id=scope==='remote'?this.mobilePairId:null;
  if(scope==='remote'&&!id||scope==='local'&&this.modal?.type!=='scan')return;
  const barcode=await decodeBarcodePhoto(file);
  if(scope==='remote'&&this.mobilePairId!==id||scope==='local'&&this.modal?.type!=='scan')return;
  if(!barcode){this.toast('Attēlā svītrkods netika nolasīts. Mēģini pietuvinātu, asāku attēlu.','warn');return;}
  if(scope==='remote')await this.remoteSendCode(barcode);
  else await this.handleScannedBarcode(barcode);
 }
 async handleScannedBarcode(barcode){
  this.stopScan();
  if(this.scanSource==='edit'){
   this.showModal({type:'entry',edit:!!this.scanReturn?._scan_edit,fromScan:true,data:{...this.scanReturn,barcode}});
   this.scanReturn=null;
   try{const found=await this.catalogueMatchesBarcode(barcode);if(found.length===1)this.applyProduct(found[0]);else if(found.length>1)this.showEditSuggestions(found)}catch{}
  }else{
   this.closeModal();this.fillQuickDraft({barcode});await this.handleBarcodeLookup(barcode);
  }
 }
 async catalogueMatchesBarcode(rawValue){
  const code=String(rawValue||'').trim();
  const matches=await this.api.catalogueByBarcode(code);
  if(matches?.length)return matches;
  // UPC-A is encoded like EAN-13 with a leading zero. Support both legacy
  // catalogue representations without changing any saved barcode value.
  const alternative=/^\d{12}$/.test(code)?'0'+code:/^0\d{12}$/.test(code)?code.slice(1):null;
  return alternative?this.api.catalogueByBarcode(alternative):matches;
 }
 async handleBarcodeLookup(barcode){
  const code=String(barcode||'').trim();if(!code)return;
  this.debouncedSearch?.cancel?.();
  const scanSeq=this.barcodeLookupSeq=(this.barcodeLookupSeq||0)+1;this.entrySeq++;
  this.resetBarcodeFallback();this.entryLinkedCatalogue=null;this.entryCatalogueOpen=false;this.entrySearchState='idle';this.fillQuickDraft({barcode:code});this.updateEntryResults();
  const matches=await this.catalogueMatchesBarcode(code);
  if(this.busy||scanSeq!==this.barcodeLookupSeq||String(this.entryDraft.barcode||'').trim()!==code||this.section!=='entry')return;
  if(matches.length===1){this.pickEntryProduct(matches[0]);this.toast('Prece atrasta katalogā')}
  else if(matches.length>1){this.showModal({type:'barcode-options',items:matches});}
  else{
   this.entryBarcodeFallbackCode=code;this.entryBarcodeFallback=true;this.entryLinkedCatalogue=null;
   this.barcodeNotFoundNotice();
   this.entrySearchSuppressed=false;this.entryForceSearch=false;this.entrySeq++;
   if(this.entrySearchEnabled&&this.entryHasSufficientQuery())await this.lookupEntry();
   else{this.entryCatalogueOpen=this.entrySearchEnabled;this.entrySearchState='idle';this.updateEntryResults()}

  }
 }
 showEditSuggestions(matches){this.suggest=matches;const box=root.querySelector('#suggestions');if(box){box.classList.remove('hidden');box.innerHTML=matches.map((r,i)=>`<button class="suggestion" data-action="choose-suggestion" data-i="${i}"><b>${esc(r.name)}</b><span>PZ ${money(r.invoice_price)} · PL ${money(r.shelf_price)}</span></button>`).join('')}}
 applyProduct(r){
  if(this.modal?.type==='entry'){
   for(const [id,val] of [['f-code',r.code],['f-name',r.name],['f-pz',inputPz(r.invoice_price)],['f-pl',inputMoney(r.shelf_price)],['f-barcode',r.barcode]]){const f=root.querySelector('#'+id);if(f)f.value=val??''}
   root.querySelector('#suggestions')?.classList.add('hidden');
  }else this.pickEntryProduct(r);
 }
 stopScan(){this.desktopScanEpoch=(this.desktopScanEpoch||0)+1;if(this.scannerTimer)clearTimeout(this.scannerTimer);if(this.scanner)this.scanner.active=false;if(this.scanner?.stream)this.scanner.stream.getTracks().forEach(t=>t.stop());if(this.scanner?.desktop){const video=root.querySelector('#scan-video');if(video)video.srcObject=null;}this.scanner=null;this.scannerTimer=null}
 async saveQuickEntry(){
  if(this.busy)return;
  if(!this.current)throw Error('Skata gads neatbilst atvērtajam inventarizācijas gadam');
  this.readQuickDraft();const d=this.entryDraft;
  if(!d.name.trim())throw Error('Norādiet nosaukumu');
  if(!d.quantity.trim()||!d.invoice_price.trim()||!d.shelf_price.trim())throw Error('Daudzums un abas cenas ir obligātas');
  const q=String(d.quantity).replace(',','.'),pz=String(d.invoice_price).replace(',','.'),pl=String(d.shelf_price).replace(',','.');
  dec2(q);dec4(pz);dec2(pl);
  if(dec2(q)<=0n||dec4(pz)<=0n||dec2(pl)<=0n)throw Error('Daudzumam, PZ un PL cenai jābūt lielākai par 0');
  if(Number(pl)<Number(pz)&&!window.confirm('Plaukta cena ir zemāka par pavadzīmes cenu. Vai saglabāt šo izņēmumu?'))return;
  const advice=barcodePrefixAdvice(d.barcode);
  if(advice&&!window.confirm(`Pārbaudi svītrkodu ${advice.raw}. Vai saglabāt nemainītu?`))return;
  // Do not allow a second save or stale scanner result during preflight.
  this.debouncedSearch?.cancel?.();this.barcodeLookupSeq=(this.barcodeLookupSeq||0)+1;
  this.setBusy(true);
  try{
  const plan=await this.entryCataloguePricePlan(d.code.trim(),d.name.trim(),pz,pl);
  if(!plan)return;
  const candidate=plan.candidate;
  const linked=this.entryLinkedCatalogue;
  const pzChangedFromLinked=!!linked&&dec4(pz)!==dec4(String(linked.invoice_price));
  // A scanned barcode can belong to a NEW PZ variant. Do not claim it on the
  // selected original item when its PZ changed; preserve the scanned barcode
  // as data for the new variant instead.
  if(linked&&!pzChangedFromLinked&&(
    !linked.item_id||!Number.isInteger(linked.revision)||linked.revision<1||
    d.barcode.trim()!==linked.barcode||canonical(d.code)!==canonical(linked.code)||
    canonical(d.name)!==canonical(linked.name)
  ))throw Error('Izvēlētās kataloga preces identitāte vai svītrkods ir mainījies. Izvēlies preci vēlreiz.');
  if(linked&&!pzChangedFromLinked&&(!candidate||candidate.item_id!==linked.item_id||String(candidate.barcode||'').trim()))
    throw Error('Kataloga preces ieraksts ir mainījies. Pārlādē kataloga rezultātus un izvēlies preci vēlreiz.');
  let confirmedCode=d.code.trim(),confirmedName=d.name.trim();
  if(candidate){
   if(candidate.unit&&candidate.unit!==d.unit&&!window.confirm(`Mērvienība (${d.unit}) atšķiras no kataloga (${candidate.unit}). Vai apstiprināt ievadi?`))return;
   // The inventory snapshot retains user's spelling unless they explicitly
   // choose catalogue spelling. A declined normalisation is not a cancelled save.
   const useCatalogueSpelling=(candidate.name===d.name.trim()&&candidate.code===d.code.trim()) ||
     window.confirm(`Atrasta kataloga prece ar pielīdzināmu nosaukumu vai kodu: ${candidate.code} · ${candidate.name}. Vai izmantot kataloga rakstību? Atceļot saglabāsim Jūsu ievadīto nosaukumu.`);
   if(useCatalogueSpelling){confirmedCode=candidate.code;confirmedName=candidate.name;}
  }
  const priceUpdateConfirmed=plan.priceUpdateConfirmed;
  const id=this.entryRequestId||(this.entryRequestId=crypto.randomUUID());
  const payload={p_request_id:id,p_action:'create',p_year:Number(this.config.active_year),p_entry_id:null,p_expected_event:null,p_code:confirmedCode,p_name:confirmedName,p_quantity:q,p_unit:d.unit,p_invoice_price:pz,p_shelf_price:pl,p_cash:d.cash,p_note:d.note.trim(),p_barcode:d.barcode.trim()||null,
    p_catalogue_price_confirmed:priceUpdateConfirmed,
    p_expected_catalogue_item_id:priceUpdateConfirmed?candidate.item_id:null,
    p_expected_catalogue_shelf_price:priceUpdateConfirmed?candidate.shelf_price:null,
    p_catalogue_variant_confirmed:plan.newVariantConfirmed,
    p_catalogue_barcode_claimed:!!linked&&!pzChangedFromLinked,
    p_expected_barcode_item_id:linked&&!pzChangedFromLinked?linked.item_id:null,
    p_expected_barcode_revision:linked&&!pzChangedFromLinked?linked.revision:null};
   const saved=await this.api.inventorySubmit(payload);this.pageCountKey='';
   this.spotlightPending=true;this.lastSavedEntry={entryId:saved?.entry_id,year:Number(this.config.active_year),code:payload.p_code,name:payload.p_name,invoice_price:payload.p_invoice_price,shelf_price:payload.p_shelf_price,cash:payload.p_cash,unit:payload.p_unit};
   this.entryRequestId=null;
   const cash=d.cash,unit=d.unit,quantity=q,name=d.name.trim();try{localStorage.setItem('entry_last_cash_'+this.me.id,cash)}catch{}
   this.resetBarcodeFallback();this.fillQuickDraft({code:'',name:'',barcode:'',quantity:'1.00',unit,invoice_price:'',shelf_price:'',cash,note:''});
   this.entryQuery='';this.entryResults=[];this.entryCatalogueOpen=false;this.entrySearchEnabled=true;this.entryForceSearch=false;this.entrySearchSuppressed=false;this.entrySearchState='idle';this.entryNoMatchAwaitNext=false;this.entryUnitManual=false;this.entrySeq++;this.updateEntryResults();const toggle=root.querySelector('#entry-search-toggle');if(toggle)toggle.checked=true;if(this.showEntryRecent){
     await this.pollEntryFeed();
     if(this.entryRecentError)this.toast('Ieraksts saglabāts, bet jaunāko ierakstu paneli neizdevās atjaunināt.','warn');
    }else this.showModal({type:'quick-entry-success',name,quantity,unit,cash,invoice_price:pz,shelf_price:pl});
  }finally{this.setBusy(false)}
 }

 parsedXlsx(){
  if(!this.xlsxInspection)throw Error('Vispirms izvēlies XLS vai XLSX failu');
  const inspection=this.xlsxInspection;
  return parseInvoiceRows(inspection,{sheetIndex:inspection.sheetIndex,headerRow:inspection.headerRow,
    mapping:inspection.mapping,units,edits:this.xlsxEdits,ignoredRows:this.xlsxIgnoredRows});
 }
 reviewedXlsxRows(){
  const details=this.xlsxPreview?.import?.details||this.xlsxPreview?.details||[];
  return this.xlsxRows.map(r=>{
    const meta=this.xlsxResolutions[Number(r.source_row)]||{},observed=details.find(x=>Number(x.row)===Number(r.source_row));
    return {...r,...(meta.resolution?{resolution:meta.resolution}:{}),
      ...(observed?.existing_item_id?{expected_item_id:observed.existing_item_id,expected_revision:observed.existing_revision}:{}) ,
      ...(this.xlsxPreview?.vat_rate!=null?{expected_vat_rate:this.xlsxPreview.vat_rate}:{}),
      ...(this.xlsxPreview?.import?.vat_rate!=null?{expected_vat_rate:this.xlsxPreview.import.vat_rate}:{})};
  });
 }
 async previewXlsx(){
  const inspection=this.xlsxInspection;
  if(!inspection)throw Error('Vispirms izvēlies XLS vai XLSX failu');
  const parsed=this.parsedXlsx();
  this.xlsxParseProblems=parsed.problems;
  if(parsed.problems.length){this.xlsxPreview=null;this.xlsxRows=parsed.rows;this.showModal({type:this.modal.type});this.toast(`${parsed.problems.length} rindas jāpārbauda un jālabo pirms importa`,'warn');return;}
  if(!parsed.rows.length)throw Error('Nav nevienas importējamas preces');
  this.xlsxRows=parsed.rows;
  const rows=this.reviewedXlsxRows();
  const result=this.modal?.type==='year-wizard'
   ?await this.api.adminPrepareNextYear(Number(this.config.active_year)+1,rows,true)
   :await this.api.adminCatalogueBatch(rows,true);
  this.xlsxPreview=result;
  this.xlsxConflictRows=result.import?.conflicts||result.conflicts||[];
  this.xlsxNeedsRecheck=false;
  const type=this.modal.type;this.showModal({type});
  const c=Number(result.import?.conflict_count??result.conflict_count??0);
  this.toast(c?`${c} neatrisināti konflikti. Izvēlies risinājumu un pārbaudi vēlreiz.`:'Pārbaude pabeigta. Var apstiprināt importu.',c?'warn':'');
 }
 async commitXlsx(){
  if(!this.xlsxRows.length||!this.xlsxPreview)throw Error('Vispirms pārbaudi Excel failu');
  if(this.xlsxNeedsRecheck||this.xlsxParseProblems.length)throw Error('Pēc korekcijām pārbaudi failu vēlreiz');
  const conflicts=Number(this.xlsxPreview.import?.conflict_count??this.xlsxPreview.conflict_count??0);
  if(conflicts)throw Error('Vispirms atrisini konfliktus');
  const isYear=this.modal?.type==='year-wizard';
  if(isYear&&!this.config.year_closed)throw Error('Vispirms noslēdz pašreizējo gadu');
  const rows=this.reviewedXlsxRows();
  this.showModal({type:isYear?'confirm-password':'confirm',title:isYear?'Atvērt nākamo inventarizācijas gadu':undefined,
    message:isYear?`Atvērt ${Number(this.config.active_year)+1}. gadu un importēt ${rows.length} rindas? Apstiprini ar administratora paroli.`:`Importēt ${rows.length} rindas? Pavadzīmes cenas (PZ) saglabāsies bez PVN un bez papildu PVN piemērošanas; plaukta cenām (PL) tiks piemērots ${this.importVatRate}% PVN, noapaļojot līdz centa precizitātei.`,
    callback:async(password)=>{
     this.setBusy(true);
     try{
      const result=isYear?await this.api.adminPrepareNextYear(Number(this.config.active_year)+1,rows,false,password):await this.api.adminCatalogueBatch(rows,false);
      // The server has COMMITTED by the time the RPC returns. Everything below is
      // presentation-only: its failure must not turn an actual import into an
      // apparent unsuccessful submission that invites accidental repetition.
      const out=result.import||result;this.pageCountKey='';
      this.xlsxPreview=null;this.xlsxInspection=null;this.xlsxRows=[];this.xlsxEdits={};this.xlsxIgnoredRows=new Set();this.xlsxParseProblems=[];this.xlsxConflictRows=[];this.xlsxResolutions={};this.xlsxNeedsRecheck=false;
      const actual=Array.isArray(out.imported_rows)?out.imported_rows:[];
      let postCommitWarning='';this.importedXlsxBlob=null;
      try{if(actual.length)this.importedXlsxBlob=await makeImportedXlsx(actual);}
      catch{postCommitWarning='Imports ir saglabāts, bet rezultātu XLSX failu neizdevās sagatavot.';}
      if(isYear){
       try{this.config=await this.api.config();this.year=Number(this.config.active_year);this.catalogueYear=this.year;this.catalogueYears=null;this.inventoryYears=null;localStorage.setItem('inventory_view_year_'+this.me.id,String(this.year));localStorage.setItem('catalogue_view_year_'+this.me.id,String(this.year));}
       catch{postCommitWarning+=' Gads ir atvērts, bet skata statusu neizdevās atjaunot.';}
      }
      try{await this.loadSection();}
      catch{postCommitWarning+=' Datu sarakstu neizdevās pārlādēt; pārbaudi savienojumu.';}
      this.showModal({type:'import-complete',result:out});
      if(postCommitWarning)this.toast(postCommitWarning.trim(),'warn');
     }finally{this.setBusy(false)}
    }});
 }
 async saveSelfPassword(){
  const password=root.querySelector('#self-new-password')?.value||'';
  if(password.length<8||password.length>128)throw Error('Parolei jābūt 8–128 rakstzīmju garai');
  const self=this.users.find(u=>u.id===this.me.id)||{...this.me,active:true};
  this.setBusy(true);
  try{
   await this.api.adminUsers('PATCH',{id:self.id,display_name:self.display_name,role:'admin',active:true,password});
   this.closeModal();this.toast('Parole nomainīta. Turpmāk izmanto jauno paroli.');
  }finally{this.setBusy(false)}
 }

}
const controller=new InventoryApp();
// Delegate suggestions separately to avoid placing product text inside executable markup.
root.addEventListener('click',e=>{const b=e.target.closest('[data-action="choose-suggestion"]');if(!b)return;e.stopImmediatePropagation();const p=controller.suggest[Number(b.dataset.i)];if(p)controller.applyProduct(p)},true);
controller.boot();

// Installable PWA on GitHub Pages; all requests stay online, including Supabase API.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  });
}
