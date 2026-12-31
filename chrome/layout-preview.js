// Port of the inline runtime in vendor/layout/layout.js (PAGE script) for MV3 CSP.
// Data comes from #ws-layout-data; inline onclick replaced by delegated listener at the end.
(()=>{
const D=JSON.parse(document.getElementById('ws-layout-data').textContent);
const G=document.getElementById('gif');
const EMBED=document.body.classList.contains('studio-embedded');
const settings=document.getElementById('layout-settings'), settingsToggle=document.getElementById('settings-toggle');
function toggleSettings(open){settings.hidden=!open;settings.parentElement.classList.toggle('settings-closed',!open);
  settingsToggle.setAttribute('aria-expanded',String(open));}
if(!EMBED)toggleSettings(ls('lq_layout_panel')===null?!matchMedia('(max-width:780px)').matches:ls('lq_layout_panel')==='open');
settingsToggle.onclick=()=>{toggleSettings(settings.hidden);if(!EMBED)ls('lq_layout_panel',settings.hidden?'closed':'open')};
document.getElementById('copy-menu').addEventListener('click',event=>{if(event.target.closest('button'))event.currentTarget.open=false});
let saveLayoutPreferences;
window.setStudioOptions=(state, action)=>{
  saveLayoutPreferences=state.layoutPreferences===undefined?undefined:action;
  const saved=state.layoutPreferences;
  if(saved&&D.styles[saved.style]&&D.palette[saved.theme]&&(style!==saved.style||theme!==saved.theme)){
    style=saved.style;theme=saved.theme;render();
  }
  const options=document.getElementById('studio-options'), choices=document.getElementById('banner-choices');
  options.hidden=false;
  choices.replaceChildren(...state.banner.choices.map(choice=>{
    const b=document.createElement('button');b.type='button';b.className='sw'+(choice.id===state.banner.style?' on':'');
    b.textContent=choice.name;b.disabled=state.busy;b.setAttribute('aria-pressed',String(choice.id===state.banner.style));
    b.onclick=()=>{if(choice.id!==state.banner.style)action('banner/style',{style:choice.id})};return b;
  }));
  document.getElementById('banner-status').textContent=state.status;
  const generate=document.getElementById('banner-generate');
  generate.hidden=state.banner.style==='none';generate.disabled=state.busy;
  generate.textContent=state.banner.ready?'重新生成':'生成';generate.onclick=()=>action('banner/generate',{});
  const follow=document.getElementById('follow-card');
  document.getElementById('follow-options').hidden=typeof state.followCard!=='boolean';
  follow.checked=state.followCard===true;follow.disabled=state.followPending;
  follow.onchange=()=>{const enabled=follow.checked;follow.checked=state.followCard;action('layout/follow-card',{enabled})};
};
function ls(k,v){try{if(v===undefined)return localStorage.getItem(k);localStorage.setItem(k,v)}catch(e){return null}}
G.value=ls('lq_banner_gif')||'';
let theme=(D.fixed_theme||EMBED)?D.default_theme:(ls('lq_layout_theme')||D.default_theme); if(!D.palette[theme])theme=D.default_theme;
let style=(D.fixed_style||EMBED)?D.default_style:(ls('lq_layout_style')||D.default_style); if(!D.styles[style])style=D.default_style;
function esc(u){return u.replace(/&/g,'&amp;').replace(/"/g,'&quot;')}
function escHtml(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}
function avatarBadgeHtml(){const m=D.palette[theme].main,ch=escHtml(D.avatar_initial||'文');return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 72" width="72" height="72" style="display:block;width:72px;height:72px;"><rect width="72" height="72" rx="36" fill="'+m+'"/><text x="36" y="47" font-size="30" font-weight="800" fill="#FFFFFF" text-anchor="middle" font-family="\'PingFang SC\',\'Helvetica Neue\',sans-serif">'+ch+'</text></svg>'}
function avatarBadgeSvg(x,y,w,h){const m=D.palette[theme].main,ch=escHtml(D.avatar_initial||'文'),nw=+w,nh=+h,cx=Math.round((+x)+nw/2),aligned=nw===84&&nh===80,cy=aligned?Math.round((+y)+44):Math.round((+y)+nh/2),r=aligned?34:Math.round(Math.min(nw,nh)*0.38),fs=Math.round(r*0.92);return '<g><circle cx="'+cx+'" cy="'+cy+'" r="'+r+'" fill="'+m+'"/><text x="'+cx+'" y="'+Math.round(cy+fs*0.35)+'" font-size="'+fs+'" font-weight="800" fill="#FFFFFF" text-anchor="middle" font-family="\'PingFang SC\',\'Helvetica Neue\',sans-serif">'+ch+'</text></g>'}
function fillAvatar(html,u){if(u)return html.split('GIF_URL_HERE').join(u);return html.replace(/<img\s+src="GIF_URL_HERE"[^>]*\/>/g,()=>avatarBadgeHtml()).replace(/<image\s+x="([^"]+)"\s+y="([^"]+)"\s+width="([^"]+)"\s+height="([^"]+)"[^>]*href="GIF_URL_HERE"\s*\/>/g,(_,x,y,w,h)=>avatarBadgeSvg(x,y,w,h))}
function paint(h){for(const k in D.tokens)h=h.split(D.tokens[k]).join(D.palette[theme][k]);return h}
function parts(u){const BN=(style=='neo'&&D.banner_neo)?D.banner_neo:D.banner;const b=BN?(BN[theme]||BN._):'';return {banner:fillAvatar(b,u),body:fillAvatar(paint(D.styles[style]),u)}}
const review=document.getElementById('review'), reviewCopy=document.getElementById('review-copy');
const popovers=[review,document.getElementById('copy-menu')];
window.dismissLayoutPopovers=()=>{for(const panel of popovers)panel.open=false};
document.addEventListener('pointerdown',event=>{
  for(const panel of popovers){if(panel.open&&!panel.contains(event.target))panel.open=false;}
});
document.addEventListener('keydown',event=>{
  if(event.key!=='Escape')return;
  const opened=popovers.find(panel=>panel.open);
  if(!opened)return;
  window.dismissLayoutPopovers();
  opened.querySelector('summary').focus();
});
function renderReview(){
  const root=document.getElementById('review-items');root.replaceChildren();
  const videos=[...document.querySelectorAll('#pv [data-video-slot]')];
  const groups=[
    ['复制前确认',D.review?.before||[]],
    ['到公众号编辑器处理',videos],
    ['排版提示',D.review?.notes||[]],
  ];
  for(const [title,items] of groups){
    if(!items.length)continue;
    const heading=document.createElement('h3');heading.textContent=title;root.append(heading);
    const list=document.createElement('ul');root.append(list);
    for(const item of items){
      const li=document.createElement('li');list.append(li);
      if(typeof item==='string'){li.textContent=item;continue;}
      const button=document.createElement('button');button.type='button';
      button.textContent='插入视频：'+item.dataset.videoSlot;
      button.onclick=()=>{review.open=false;item.tabIndex=-1;item.focus({preventScroll:true});item.scrollIntoView({block:'center'});};
      li.append(button);
    }
  }
  if(!root.childNodes.length)root.textContent='没有待处理项。';
  review.querySelector('summary').textContent='自查报告'+(groups[0][1].length||videos.length?'（'+(groups[0][1].length+videos.length)+'）':'');
  document.getElementById('review-stats').textContent=D.review?.stats||'';
}
let copyFallback=false;
function setReviewCopyAction(action){reviewAction=action;reviewCopy.textContent=action=='draft'?'确认并推送草稿箱':'确认并复制全文'}
reviewCopy.onclick=()=>{
  if(reviewAction=='draft'){setReviewCopyAction(null);pushDraft(document.getElementById('push-draft'),true);return;}
  setReviewCopyAction(null);copyAll(document.getElementById('copy-all'),true,copyFallback);
};
for(const panel of popovers)panel.addEventListener('toggle',()=>{
  if(panel.open)for(const other of popovers){if(other!==panel)other.open=false;}
});
review.addEventListener('toggle',()=>{if(!review.open){reviewCopy.hidden=true;setReviewCopyAction(null)}});
function fullHtml(p){return (p.banner?'<section style="margin:0 0 24px">'+p.banner+'</section>':'')+p.body}
let booted=false;
function render(){const p=parts(esc(G.value.trim()||''));document.getElementById('pv').innerHTML=fullHtml(p);
  document.getElementById('sts').innerHTML=Object.keys(D.styles).map(k=>'<button type="button" class="sw st'+(k==style?' on':'')+'" title="'+D.style_desc[k]+'" data-style="'+k+'">'+D.style_names[k]+'</button>').join('');
  document.getElementById('sws').innerHTML=Object.keys(D.palette).map(k=>'<button type="button" class="sw'+(k==theme?' on':'')+'" data-theme="'+k+'"><i style="background:'+D.palette[k].main+'"></i>'+D.names[k]+'</button>').join('');renderReview();if(booted)window.frameElement?.dispatchEvent(new Event('studio-layout-change'))}
let savingLayout=false;
async function selectLayout(nextStyle,nextTheme){
  if(savingLayout||!D.styles[nextStyle]||!D.palette[nextTheme])return false;
  const previous={style,theme};
  if(saveLayoutPreferences){
    savingLayout=true;
    style=nextStyle;theme=nextTheme;render();
    try {
      const ok=await saveLayoutPreferences('layout/preferences',{style,theme});
      if(!ok){style=previous.style;theme=previous.theme;render()}
      return ok;
    } finally {savingLayout=false}
  } else {
    style=nextStyle;theme=nextTheme;if(!EMBED){ls('lq_layout_style',style);ls('lq_layout_theme',theme)}render();return true;
  }
}
function pick(k){selectLayout(style,k)}
function pickS(k){const rec=D.style_themes?.[k];const nextT=D.style_auto_themes?.includes(k)&&theme!=='custom'&&rec?.length&&!rec.includes(theme)&&D.palette[rec[0]]?rec[0]:theme;selectLayout(k,nextT)}
G.addEventListener('input',()=>{ls('lq_banner_gif',G.value.trim());render()});
render();booted=true;
const videoSlots=()=>[...document.querySelectorAll('#pv [data-video-slot]')];
window.studioLayout={
  info:()=>({styles:Object.keys(D.styles).map(id=>({id,name:D.style_names[id],desc:D.style_desc[id],themes:D.style_themes?.[id]||[],autoTheme:Boolean(D.style_auto_themes?.includes(id))})),
    palettes:Object.keys(D.palette).map(id=>({id,name:D.names[id],color:D.palette[id].main})),
    style,theme,hasBanner:Boolean(parts('').banner),
    review:{before:D.review?.before||[],notes:D.review?.notes||[],videos:videoSlots().map(el=>el.dataset.videoSlot),stats:D.review?.stats||''}}),
  select:(nextStyle,nextTheme)=>selectLayout(nextStyle,nextTheme),
  content:(part,{fallback}={})=>{const p=contentFor(part,fallback===true);return p?{html:part?p[part]:fullHtml(p)}:{error:'avatar'}},
  markdown:()=>D.md||'',
  avatar:()=>G.value.trim(),
  setAvatar:url=>{G.value=url;ls('lq_banner_gif',G.value.trim());render()},
  focusVideo:index=>{const el=videoSlots()[index];if(el){el.tabIndex=-1;el.focus({preventScroll:true});el.scrollIntoView({block:'center'})}},
};
if(D.studio_options){
  const options=D.studio_options;
  window.setStudioOptions({...options,busy:true,followPending:true,
    status:options.banner.style==='none'?'':options.banner.ready?'已生成':'待生成'});
  window.frameElement?.dispatchEvent(new Event('studio-options-ready'));
  document.getElementById('push-draft').hidden=false;
}
function msg(t,ok,act){const m=document.getElementById('m');m.textContent=t;m.className=ok?'ok':'err';if(act){const btn=document.createElement('button');btn.type='button';btn.className='msg-act';btn.textContent=act.label;btn.onclick=act.onClick;m.append(' ',btn)}}
let toastTimer=0;
function showToast(t){const el=document.getElementById('toast');el.textContent=t;el.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),4000)}
function flash(b,t){const o=b.dataset.l||b.textContent;b.dataset.l=o;b.textContent=t;setTimeout(()=>b.textContent=o,1800)}
function contentFor(part,fallback){const u=G.value.trim();const raw=parts('GIF_URL_HERE');if((part?raw[part]:raw.banner+raw.body).indexOf('GIF_URL_HERE')<0)return parts('');
  if(fallback||!u)return parts('');
  if(!/^https:\/\/(?:[a-z0-9-]+\.)*(?:qpic\.cn|qlogo\.cn)\//i.test(u))return null;
  return parts(esc(u))}
function need(part,fallback,retry){const p=contentFor(part,fallback);
  if(!p){msg('头像地址需要是公众号素材库或微信图床的 https 链接（如 *.qpic.cn / *.qlogo.cn）',false,{label:'改用默认徽章直接复制',onClick:retry});toggleSettings(true);G.focus()}
  return p}
function legacy(h,p){let d=false;const f=e=>{e.clipboardData.setData('text/html',h);e.clipboardData.setData('text/plain',p);e.preventDefault();d=true};
  document.addEventListener('copy',f);let ok=false;try{ok=document.execCommand('copy')}catch(e){}document.removeEventListener('copy',f);return ok&&d}
async function put(h){const t=h.replace(/<[^>]+>/g,'');if(legacy(h,t))return true;
  try{if(navigator.clipboard&&window.ClipboardItem){await navigator.clipboard.write([new ClipboardItem({'text/html':new Blob([h],{type:'text/html'}),'text/plain':new Blob([t],{type:'text/plain'})})]);return true}}catch(e){}return false}
function manual(p){const d=document.getElementById('manual');const t=d.querySelector('textarea');t.value=p;d.style.display='flex';t.focus();t.select()}
async function send(b,h,what){if(await put(h)){flash(b,'已复制 ✓');msg('已复制'+what+'（'+D.style_names[style]+' · '+D.names[theme]+'），去公众号编辑器正文里粘贴',true)}else{msg('这个窗口不允许写剪贴板：请用 Chrome 直接打开本文件',false);manual(h)}}
async function copyAll(b,confirmed=false,fallback=false){const p=need(null,fallback,()=>copyAll(b,confirmed,true));if(!p)return;
  if(!confirmed&&D.review?.before.length){copyFallback=fallback;setReviewCopyAction('copy');reviewCopy.hidden=false;review.open=true;return;}
  copyFallback=false;review.open=false;send(b,fullHtml(p),'全文')}
async function copyMd(b){const t=D.md||'';let ok=false;
  try{await navigator.clipboard.writeText(t);ok=true}catch(e){}
  if(!ok){const f=e=>{e.clipboardData.setData('text/plain',t);e.preventDefault();ok=true};document.addEventListener('copy',f);try{document.execCommand('copy')}catch(e){}document.removeEventListener('copy',f)}
  if(ok){flash(b,'已复制 ✓');msg('已复制 Markdown（'+t.length+' 字），可以贴到朱雀做检测',true)}else{msg('浏览器没让写剪贴板，请手动复制',false);manual(t)}}
async function copyPart(b,k,fallback=false){const p=need(k,fallback,()=>copyPart(b,k,true));if(!p)return;if(!p[k]){msg('这篇没有横幅',false);return}send(b,p[k],k=='banner'?'横幅':'正文')}
let reviewAction=null;
async function pushDraft(b,confirmed=false,fallback=false){const p=need(null,fallback,()=>pushDraft(b,confirmed,true));if(!p)return;
  if(!confirmed&&D.review?.before.length){setReviewCopyAction('draft');reviewCopy.hidden=false;review.open=true;return;}
  review.open=false;
  if(!saveLayoutPreferences){msg('请从工作台里打开排版预览再推送',false);return;}
  const label=b.textContent;b.disabled=true;b.textContent='推送中…';
  const ok=await saveLayoutPreferences('wechat/draft',{html:fullHtml(p)});
  b.disabled=false;b.textContent=label;
  if(ok){b.classList.add('ok');flash(b,'已推送 ✓');setTimeout(()=>b.classList.remove('ok'),1800);showToast('✓ 已推送到公众号草稿箱，去后台「草稿箱」查看')}
  else msg('推送没有成功，看页面上的提示',false)}
document.getElementById('push-draft').onclick=()=>pushDraft(document.getElementById('push-draft'));
document.addEventListener('click',e=>{
  const t=e.target.closest&&e.target.closest('[data-ws-action],[data-style],[data-theme]');if(!t)return;
  if(t.dataset.style)return pickS(t.dataset.style);
  if(t.dataset.theme)return pick(t.dataset.theme);
  const a=t.dataset.wsAction;
  if(a==='copy-all')copyAll(t);
  else if(a==='copy-part')copyPart(t,t.dataset.wsArg);
  else if(a==='copy-md')copyMd(t);
  else if(a==='close-manual')document.getElementById('manual').style.display='none';
});
})();
