(function(){
 var params=new URLSearchParams(location.search);
 var saved=params.get('theme')||localStorage.getItem('ws-mockup-theme')||'light';
 if(saved==='dark')document.documentElement.dataset.theme='dark';
 var items=[
  ['prep','备稿','prep.html','<rect x="4" y="4" width="7" height="7"/><rect x="13" y="4" width="7" height="7"/><rect x="4" y="13" width="7" height="7"/><path d="M13 16.5h7M16.5 13v7"/>'],
  ['home','稿面','index.html','<path d="M6 3h9l4 4v14H6z"/><path d="M9 11h7M9 15h7"/>'],
  ['editor','稿纸','editor.html','<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>'],
  ['schedule','排期','schedule.html','<rect x="4" y="5" width="16" height="15"/><path d="M4 10h16M9 3v4M15 3v4"/>'],
  ['insights','复盘','insights.html','<path d="M4 19l5-6 4 3 7-9"/>'],
  ['skills','技能','skills.html','<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/>']
 ];
 var bottom=[
  ['速记','<path d="M5 19h14M7 15l9-9 3 3-9 9H7z"/>'],
  ['模型','<path d="M12 3l3 6 6 3-6 3-3 6-3-6-6-3 6-3z"/>'],
  ['设置','<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>']
 ];
 var on=document.body.dataset.page, h='';
 items.forEach(function(i){h+='<a href="'+i[2]+'" class="'+(i[0]===on?'on':'')+'"><svg viewBox="0 0 24 24">'+i[3]+'</svg>'+i[1]+'</a>'});
 h+='<div class="sp"></div>';
 h+='<a id="ws-theme-toggle" title="切换宣纸浅色 / 夜墨深色"><svg viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/></svg>夜墨</a>';
 bottom.forEach(function(i){h+='<a><svg viewBox="0 0 24 24">'+i[1]+'</svg>'+i[0]+'</a>'});
 var rail=document.querySelector('.rail');
 rail.innerHTML=h;
 var btn=document.getElementById('ws-theme-toggle');
 function syncLabel(){
  var isDark=document.documentElement.dataset.theme==='dark';
  btn.lastChild.textContent=isDark?'宣纸':'夜墨';
 }
 syncLabel();
 btn.addEventListener('click',function(e){
  e.preventDefault();
  var next=document.documentElement.dataset.theme==='dark'?'light':'dark';
  if(next==='dark')document.documentElement.dataset.theme='dark';
  else delete document.documentElement.dataset.theme;
  localStorage.setItem('ws-mockup-theme',next);
  syncLabel();
 });
})();
