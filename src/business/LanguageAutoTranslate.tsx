import { useEffect, useMemo, useState } from 'react';
import { Globe2 } from 'lucide-react';

declare global {
 interface Window { google?: any; emberGoogleTranslateInit?: () => void; }
}

const LANGUAGES=[
 {code:'auto',label:'Automático'},{code:'pt',label:'Português'},{code:'en',label:'English'},{code:'es',label:'Español'},
 {code:'fr',label:'Français'},{code:'de',label:'Deutsch'},{code:'it',label:'Italiano'},{code:'nl',label:'Nederlands'},
 {code:'pl',label:'Polski'},{code:'sv',label:'Svenska'},{code:'da',label:'Dansk'},{code:'no',label:'Norsk'},
 {code:'fi',label:'Suomi'},{code:'ro',label:'Română'},{code:'el',label:'Ελληνικά'},{code:'tr',label:'Türkçe'},
 {code:'uk',label:'Українська'},{code:'ru',label:'Русский'},{code:'ar',label:'العربية'},{code:'hi',label:'हिन्दी'},
 {code:'ja',label:'日本語'},{code:'ko',label:'한국어'},{code:'zh-CN',label:'中文'},{code:'id',label:'Bahasa Indonesia'},
 {code:'th',label:'ไทย'},{code:'vi',label:'Tiếng Việt'},{code:'cs',label:'Čeština'},{code:'hu',label:'Magyar'},
 {code:'he',label:'עברית'},{code:'hr',label:'Hrvatski'},{code:'sk',label:'Slovenčina'},{code:'bg',label:'Български'}
];
const supported=new Set(LANGUAGES.map(item=>item.code));
function browserLanguage(){
 const preferences=[...(navigator.languages||[]),navigator.language||'en'];
 for(const value of preferences){
  const normalized=value.toLowerCase();
  const code=normalized.split('-')[0];
  if(supported.has(code))return code;
  if(normalized.startsWith('zh'))return 'zh-CN';
 }
 return 'en';
}
function setGoogleCookie(language:string){
 const value=language==='pt'?'':'/pt/'+language;
 document.cookie='googtrans='+value+';path=/;max-age='+(language==='pt'?0:31536000)+';SameSite=Lax';
}
export default function LanguageAutoTranslate({section=''}:{section?:string}){
 const initial=useMemo(()=>{try{return localStorage.getItem('ember-language')||'auto'}catch{return 'auto'}},[]);
 const [language,setLanguage]=useState(initial);
 const target=language==='auto'?browserLanguage():language;

 useEffect(()=>{
  document.documentElement.lang='pt';
  setGoogleCookie(target);
  if(target==='pt')return;
  const init=()=>{
   try{
    if(window.google?.translate?.TranslateElement){
     new window.google.translate.TranslateElement({
      pageLanguage:'pt',
      includedLanguages:LANGUAGES.filter(x=>x.code!=='auto'&&x.code!=='pt').map(x=>x.code).join(','),
      autoDisplay:false,
      multilanguagePage:true
     },'ember-google-translate');
    }
   }catch{/* Translation service may be unavailable; app remains usable. */}
  };
  window.emberGoogleTranslateInit=init;
  if(window.google?.translate?.TranslateElement){init();return;}
  let script=document.querySelector<HTMLScriptElement>('script[data-ember-google-translate]');
  if(!script){
   script=document.createElement('script');
   script.src='https://translate.google.com/translate_a/element.js?cb=emberGoogleTranslateInit';
   script.async=true;
   script.dataset.emberGoogleTranslate='true';
   document.head.appendChild(script);
  }
  return()=>{if(window.emberGoogleTranslateInit===init)delete window.emberGoogleTranslateInit;};
 },[target]);

 // Google Translate's original widget is hidden, but its language selector is used
 // to translate the complete React-rendered workspace, not just the navigation.
 useEffect(()=>{
  if(target==='pt')return;
  let disposed=false;
  const timers:number[]=[];
  const apply=()=>{
   if(disposed)return false;
   const selector=document.querySelector<HTMLSelectElement>('.goog-te-combo');
   if(!selector)return false;
   selector.value=target;
   selector.dispatchEvent(new Event('change',{bubbles:true}));
   return true;
  };
  [500,1200,2200,3800,6000,9000].forEach(delay=>{
   timers.push(window.setTimeout(()=>{apply();},delay));
  });
  const observer=new MutationObserver(records=>{
   if(disposed)return;
   const widgetReady=records.some(record=>{
    const nodes=[...Array.from(record.addedNodes)];
    return nodes.some(node=>node instanceof Element && (node.matches('.goog-te-combo')||node.querySelector('.goog-te-combo')));
   });
   if(widgetReady)apply();
  });
  observer.observe(document.body,{childList:true,subtree:true});
  return()=>{
   disposed=true;
   timers.forEach(timer=>window.clearTimeout(timer));
   observer.disconnect();
  };
 },[target,section]);

 const change=(value:string)=>{
  const next=value==='auto'?browserLanguage():value;
  try{localStorage.setItem('ember-language',value)}catch{}
  setGoogleCookie(next);
  window.location.reload();
 };
 return <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] right-3 z-[120] flex items-center gap-2 rounded-xl border border-white/10 bg-[#111318]/90 px-2.5 py-2 shadow-xl backdrop-blur-xl sm:right-5">
  <Globe2 size={14} className="shrink-0 text-[#9bb6a0]"/>
  <label htmlFor="ember-language-select" className="sr-only">Idioma da EMBER</label>
  <select id="ember-language-select" aria-label="Idioma da EMBER" value={language} onChange={event=>change(event.target.value)} className="max-w-[138px] bg-transparent text-[11px] text-neutral-200 outline-none">
   {LANGUAGES.map(item=><option key={item.code} value={item.code} className="bg-[#111318] text-white">{item.label}</option>)}
  </select>
  <div id="ember-google-translate" aria-hidden="true" style={{position:"fixed",left:"-10000px",top:0,width:1,height:1,overflow:"hidden",opacity:0,pointerEvents:"none"}}/>
 </div>;
}
