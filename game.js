(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const board=$('board'),timeEl=$('time'),movesEl=$('moves'),pairsEl=$('pairs'),messageEl=$('message'),modal=$('modal'),undoBtn=$('undo');
  if(!board||!timeEl||!movesEl||!pairsEl||!messageEl||!modal)return;
  const SAVE_KEY='mahjong-solitaire-save-v1';
  const FOCUS_KEY='mahjong-focus-mode';
  const ZEN_KEY='mahjong-zen-mode';
  const LAYOUT_KEY='mahjong-layout';
  let focusMode = false;
  try { focusMode = localStorage.getItem(FOCUS_KEY) === 'true'; } catch(e){}
  let zenMode = false;
  try { zenMode = localStorage.getItem(ZEN_KEY) === 'true'; } catch(e){}
  let comboStreak = 0, lastMatchTime = 0, comboTimeout = null;
  let activeLayoutId = 'turtle';
  try { const s = localStorage.getItem(LAYOUT_KEY); if(s) activeLayoutId = s; } catch(e){}
  const honors=[['東','east'],['南','south'],['西','west'],['北','north'],['中','red'],['發','green'],['白','white']];
  const special=[['梅','flower'],['蘭','flower'],['菊','flower'],['竹','flower'],['春','season'],['夏','season'],['秋','season'],['冬','season']];
  const chinese=['一','二','三','四','五','六','七','八','九'];
  const bamboo=['🀐','🀑','🀒','🀓','🀔','🀕','🀖','🀗','🀘'];
  let tiles=[],selected=null,moves=0,pairs=0,timer=null,soundOn=true,started=false,history=[],hintToken=0,audioContext=null,completionFocusOrder=null;
  let positions=[], solutionOrder=[];
  // Session clock: only time the board is actually in front of the player
  // counts. elapsedBaseMs banks finished segments; segmentStartedAt is null
  // while paused (tab hidden or another style in front), so leaving the tab
  // open overnight no longer inflates the clock, saved elapsed or best time.
  let elapsedBaseMs=0, segmentStartedAt=null;
  function elapsedMs(){return elapsedBaseMs+(segmentStartedAt===null?0:Math.max(0,Date.now()-segmentStartedAt));}
  function pauseClock(){if(segmentStartedAt!==null){elapsedBaseMs=elapsedMs();segmentStartedAt=null;}}
  function resumeClock(){if(started&&segmentStartedAt===null&&document.visibilityState!=='hidden')segmentStartedAt=Date.now();}
  function resetClock(elapsed=0){elapsedBaseMs=Math.max(0,elapsed);segmentStartedAt=null;resumeClock();}

  /* ── Layout loading ─────────────────────────────────────────── */
  function loadLayout(id) {
    const layout = (window.getLayoutById && window.getLayoutById(id)) || null;
    if(layout && layout.positions && layout.solutionOrder) {
      positions = layout.positions;
      solutionOrder = layout.solutionOrder;
      activeLayoutId = id;
      board.dataset.layout = id;
    } else {
      // Fallback: build classic turtle inline
      positions = [];
      function addLayer(z,rows,cols,x0,y0){for(let r=0;r<rows;r++)for(let c=0;c<cols;c++)positions.push({x:x0+c*52,y:y0+r*68,z});}
      addLayer(0,6,16,84,90);addLayer(1,4,8,292,158);addLayer(2,3,4,396,226);addLayer(3,2,2,448,260);
      solutionOrder=[15,32,48,127,79,95,33,119,14,112,31,96,0,103,97,120,34,78,77,94,47,104,1,80,13,93,63,98,2,111,35,92,49,76,91,99,30,64,50,102,65,81,46,82,29,62,66,90,12,45,16,28,27,61,11,60,3,10,83,89,4,51,5,88,17,67,6,87,18,84,19,44,9,20,21,135,22,118,23,100,59,126,131,139,141,143,75,110,8,43,113,132,130,140,52,142,121,136,68,109,42,74,125,138,36,105,37,128,69,106,122,137,101,129,117,134,24,58,73,124,57,116,41,133,86,108,38,107,53,114,72,123,54,115,26,55,25,39,40,70,7,71,56,85];
      activeLayoutId = 'turtle';
      board.dataset.layout = 'turtle';
    }
    const layoutDef = window.SOLITAIRE_LAYOUTS?.find(l=>l.id===activeLayoutId);
    if(!layoutDef) {board.style.width='1000px';board.style.height='590px';}
  }

  /* ── Layout Switcher UI ─────────────────────────────────────── */
  function buildLayoutSwitcher() {
    if(document.getElementById('layoutSwitcher')) return;
    const layouts = window.SOLITAIRE_LAYOUTS;
    if(!layouts || !layouts.length) return;
    const gameCard = board.closest('.game-card');
    if(!gameCard) return;
    const switcher = document.createElement('div');
    switcher.className = 'layout-switcher';
    switcher.id = 'layoutSwitcher';
    switcher.setAttribute('role', 'group');
    switcher.setAttribute('aria-label', 'Board layout selector');
    const label = document.createElement('span');
    label.className = 'layout-switcher-label';
    label.textContent = 'Layout';
    switcher.appendChild(label);
    for(const layout of layouts) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'layout-pill' + (layout.id === activeLayoutId ? ' active' : '');
      btn.dataset.layoutId = layout.id;
      btn.setAttribute('aria-pressed', String(layout.id === activeLayoutId));
      btn.setAttribute('title', layout.desc || layout.name);
      btn.innerHTML = `<span class="layout-pill-icon">${layout.icon}</span><span class="layout-pill-name">${layout.name}</span>`;
      btn.addEventListener('click', () => switchLayout(layout.id));
      switcher.appendChild(btn);
    }
    const bottomBar = gameCard.querySelector('.bottom-bar');
    if(bottomBar) bottomBar.insertAdjacentElement('afterend', switcher);
    else gameCard.appendChild(switcher);
  }

  function switchLayout(id) {
    if(id === activeLayoutId && started) return;
    try { localStorage.setItem(LAYOUT_KEY, id); } catch(e){}
    board.classList.add('layout-transitioning');
    setTimeout(() => {
      loadLayout(id);
      clearSavedGame();
      const switcher = document.getElementById('layoutSwitcher');
      if(switcher) {
        switcher.querySelectorAll('.layout-pill').forEach(btn => {
          const isActive = btn.dataset.layoutId === id;
          btn.classList.toggle('active', isActive);
          btn.setAttribute('aria-pressed', String(isActive));
        });
      }
      board.classList.remove('layout-transitioning');
      board.classList.add('layout-entering');
      setTimeout(() => board.classList.remove('layout-entering'), 300);
      start(false);
      window.mahjongAudio?.playSlide();
      flash(`${window.getLayoutById?.(id)?.icon || ''} ${window.getLayoutById?.(id)?.name || id} layout`);
    }, 200);
  }

  window.switchSolitaireLayout = switchLayout;

  const types=[];
  for(const suit of ['characters','bamboo','dots'])for(let i=0;i<9;i++)for(let n=0;n<4;n++)types.push({kind:'suited',suit,value:i,label:suit==='dots'?String(i+1):chinese[i],glyph:suit==='characters'?chinese[i]:suit==='bamboo'?bamboo[i]:'●'});
  for(const [glyph,key] of honors)for(let n=0;n<4;n++)types.push({kind:'honor',key,glyph,label:glyph});
  for(const [glyph,key] of special)types.push({kind:'special',key,glyph,label:glyph});
  function shuffle(a){for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
  function same(a,b){if(a.kind!==b.kind)return false;if(a.kind==='special')return a.key===b.key;if(a.kind==='honor')return a.key===b.key;return a.suit===b.suit&&a.value===b.value;}
  function matchKey(data){if(data.kind==='special'||data.kind==='honor')return `${data.kind}:${data.key}`;return `${data.kind}:${data.suit}:${data.value}`;}
  function overlap(a,b){return a.x<b.x+52&&a.x+52>b.x&&a.y<b.y+68&&a.y+68>b.y;}
  function isFree(t,active=tiles){if(active.some(o=>!o.removed&&o.z>t.z&&overlap(t,o)))return false;const left=active.some(o=>!o.removed&&o.z===t.z&&o.x<t.x&&o.x+52>t.x-3&&Math.abs(o.y-t.y)<20);const right=active.some(o=>!o.removed&&o.z===t.z&&o.x>t.x&&o.x<t.x+55&&Math.abs(o.y-t.y)<20);return !left||!right;}

  function makeSolvableDeck(){
    if (window.mahjongDaily?.isDailyActive()) {
      return window.mahjongDaily.getDailyDeck(window.mahjongDaily.getDailyDate(), solutionOrder, types, special);
    }
    const unique=[];
    types.forEach(t=>{if(t.kind==='special')return;if(!unique.some(u=>same(u,t)))unique.push({...t});});
    const pairTypes=[];
    unique.forEach(t=>{pairTypes.push([{...t},{...t}]);pairTypes.push([{...t},{...t}]);});
    const flowers=special.filter(t=>t[1]==='flower').map(t=>({kind:'special',key:'flower',glyph:t[0],label:t[0]}));
    const seasons=special.filter(t=>t[1]==='season').map(t=>({kind:'special',key:'season',glyph:t[0],label:t[0]}));
    pairTypes.push([flowers[0],flowers[1]],[flowers[2],flowers[3]],[seasons[0],seasons[1]],[seasons[2],seasons[3]]);
    if(pairTypes.length!==72)throw new Error(`Invalid deck pair count: ${pairTypes.length}`);
    shuffle(pairTypes);
    const deck=new Array(144);
    for(let i=0;i<72;i++){
      const pair=pairTypes[i].slice();
      shuffle(pair);
      deck[solutionOrder[i*2]]=pair[0];
      deck[solutionOrder[i*2+1]]=pair[1];
    }
    return deck;
  }

  function saveState(){if(!started||!tiles.length||modal.classList.contains('hidden')===false)return;try{localStorage.setItem(SAVE_KEY,JSON.stringify({version:1,savedAt:Date.now(),layoutId:activeLayoutId,elapsed:elapsedMs(),moves,pairs,selected:selected?.order??null,tiles:tiles.map(t=>({x:t.x,y:t.y,z:t.z,order:t.order,removed:t.removed,data:t.data})),history:history.map(action=>action.type==='move'?{type:'move',tiles:action.tiles.map(t=>t.order)}:{type:'shuffle',before:[...action.before.entries()]} )}));}catch(e){}}
  function hasSavedGame(){try{return !!localStorage.getItem(SAVE_KEY);}catch(e){return false;}}
  function clearSavedGame(){try{localStorage.removeItem(SAVE_KEY);}catch(e){}}
  function isValidSavedGame(saved){
    if(!saved||saved.version!==1||!Array.isArray(saved.tiles)||saved.tiles.length!==144)return false;
    if(!Number.isFinite(saved.elapsed)||saved.elapsed<0||saved.elapsed>7*24*3600*1000)return false;
    const orders=new Set();let removed=0;
    for(const t of saved.tiles){
      if(!t||!Number.isInteger(t.order)||t.order<0||t.order>143||orders.has(t.order))return false;
      orders.add(t.order);
      if(![t.x,t.y,t.z].every(Number.isFinite)||typeof t.removed!=='boolean')return false;
      const d=t.data;
      if(!d||typeof d.glyph!=='string'||!d.glyph||typeof d.label!=='string')return false;
      if(d.kind==='suited'){if(!['characters','bamboo','dots'].includes(d.suit)||!Number.isInteger(d.value)||d.value<0||d.value>8)return false;}
      else if(d.kind==='honor'){if(!honors.some(h=>h[1]===d.key))return false;}
      else if(d.kind==='special'){if(d.key!=='flower'&&d.key!=='season')return false;}
      else return false;
      if(t.removed)removed++;
    }
    // pairs/moves must agree with the board, else the restored game can be
    // soft-locked (e.g. every tile removed but pairs 0: no win, no moves).
    if(!Number.isInteger(saved.pairs)||saved.pairs<0||saved.pairs>72||removed!==saved.pairs*2)return false;
    if(!Number.isInteger(saved.moves)||saved.moves<saved.pairs)return false;
    if(saved.selected!==null&&saved.selected!==undefined){
      const sel=saved.tiles.find(t=>t.order===saved.selected);
      if(!sel||sel.removed)return false;
    }
    if(saved.history!==undefined&&!Array.isArray(saved.history))return false;
    return true;
  }
  function restoreSavedGame(){if(!hasSavedGame())return false;try{const saved=JSON.parse(localStorage.getItem(SAVE_KEY));if(!isValidSavedGame(saved)){clearSavedGame();return false;}if(saved.layoutId && saved.layoutId !== activeLayoutId){loadLayout(saved.layoutId);}tiles=saved.tiles.map(t=>({...t}));const byOrder=new Map(tiles.map(t=>[t.order,t]));history=Array.isArray(saved.history)?saved.history.map(action=>action.type==='move'?{type:'move',tiles:(action.tiles||[]).map(order=>byOrder.get(order)).filter(Boolean)}:{type:'shuffle',before:new Map(action.before||[])}).filter(action=>action.type==='shuffle'||action.tiles.length===2):[];moves=saved.moves;pairs=saved.pairs;selected=saved.selected===null||saved.selected===undefined?null:byOrder.get(saved.selected)||null;started=true;resetClock(saved.elapsed);clearInterval(timer);timer=setInterval(tick,1000);tick();modal.classList.add('hidden');messageEl.classList.add('hidden');render();flash('Saved game restored.');return true;}catch(e){clearSavedGame();return false;}}
  function findSolvableShufflePairs(active){const remaining=new Set(active.map(t=>t.order));const solution=[];let nodes=0;function search(){if(remaining.size===0)return true;if(++nodes>5000)return false;const current=active.filter(t=>remaining.has(t.order));const free=current.filter(t=>isFree(t,current));if(free.length<2)return false;const candidates=[];for(let i=0;i<free.length;i++)for(let j=i+1;j<free.length;j++)candidates.push([free[i],free[j]]);shuffle(candidates);for(const [a,b] of candidates){remaining.delete(a.order);remaining.delete(b.order);solution.push([a.order,b.order]);if(search())return true;solution.pop();remaining.add(a.order);remaining.add(b.order);}return false;}return search()?solution:null;}
  function safeShuffleRemaining(){const active=tiles.filter(t=>!t.removed);if(active.length<2)return false;const groups=[],standard=[],flowers=[],seasons=[];active.forEach(t=>{if(t.data.kind==='special'){(t.data.key==='flower'?flowers:seasons).push({...t.data});return;}const found=standard.find(g=>same(g[0],t.data));if(found)found.push({...t.data});else standard.push([{...t.data}]);});if(standard.some(group=>group.length%2!==0)||flowers.length%2!==0||seasons.length%2!==0)return false;standard.forEach(group=>{for(let i=0;i<group.length;i+=2)groups.push([group[i],group[i+1]]);});for(let i=0;i<flowers.length;i+=2)groups.push([flowers[i],flowers[i+1]]);for(let i=0;i<seasons.length;i+=2)groups.push([seasons[i],seasons[i+1]]);if(groups.length!==active.length/2)return false;const before=new Map(active.map(t=>[t.order,{...t.data}]));const pairOrders=findSolvableShufflePairs(active);if(!pairOrders)return false;shuffle(groups);pairOrders.forEach(([a,b],index)=>{const pair=groups[index].slice();shuffle(pair);tiles[a].data=pair[0];tiles[b].data=pair[1];});if(!findPair()){before.forEach((data,order)=>{tiles[order].data={...data};});return false;}history.push({type:'shuffle',before});saveState();return true;}
  function focusAdjacent(current,dx,dy){const active=tiles.filter(t=>!t.removed);if(!active.length)return;const cx=current.x+26,cy=current.y+34,candidates=active.filter(t=>{const tx=t.x+26,ty=t.y+34;return dx<0?tx<cx-4:dx>0?tx>cx+4:dy<0?ty<cy-4:ty>cy+4;});if(!candidates.length)return;candidates.sort((a,b)=>{const da=(a.x+26-cx)**2+(a.y+34-cy)**2,db=(b.x+26-cx)**2+(b.y+34-cy)**2;return da-db;});const el=board.querySelector(`[data-order="${candidates[0].order}"]`);if(el)el.focus();}
  function render(){const focusedOrder=document.activeElement?.dataset?.order;board.innerHTML='';tiles.forEach(t=>{if(t.removed)return;const free=isFree(t),el=document.createElement('button');el.type='button';el.className=`tile ${free?'free':'blocked'}${selected===t?' selected':''}`;el.disabled=!free;el.style.cssText=`left:${t.x}px;top:${t.y}px;z-index:${t.z*200+t.order}`;el.dataset.order=String(t.order);el.dataset.matchKey=matchKey(t.data);el.setAttribute('aria-label',`${t.data.label} tile${free?', open':', blocked'}`);el.setAttribute('aria-disabled',String(!free));el.setAttribute('aria-description',free?'Available tile':'Blocked tile');el.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'||e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();const dx=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0,dy=e.key==='ArrowUp'?-1:e.key==='ArrowDown'?1:0;focusAdjacent(t,dx,dy);}});const glyph=document.createElement('span');glyph.className='glyph';glyph.textContent=t.data.glyph;el.appendChild(glyph);const small=document.createElement('span');small.className='small';small.textContent=t.data.kind==='suited'?(t.data.suit==='characters'?'萬':t.data.suit==='bamboo'?'索':'筒'):t.data.kind==='honor'?'字':t.data.key==='flower'?'花':'季';el.appendChild(small);el.addEventListener('click',()=>clickTile(t));board.appendChild(el);});if(focusedOrder!==undefined){const next=board.querySelector(`[data-order="${focusedOrder}"]`);if(next)next.focus();}update();}
  function focusFirstAvailable(){const first=tiles.find(t=>!t.removed&&isFree(t));if(!first)return;const el=board.querySelector(`[data-order="${first.order}"]`);if(el)el.focus();}
  function updateFocusModeUI() {
    const btn = $('focusModeBtn');
    if (btn) {
      btn.textContent = focusMode ? 'Focus: ON ✦' : 'Focus: Off';
      btn.classList.toggle('active', focusMode);
      btn.setAttribute('aria-pressed', String(focusMode));
    }
    board.classList.toggle('focus-mode', focusMode);
  }
  function toggleFocusMode() {
    focusMode = !focusMode;
    try { localStorage.setItem(FOCUS_KEY, String(focusMode)); } catch(e){}
    updateFocusModeUI();
    window.mahjongAudio?.playClick();
  }
  function updateZenModeUI() {
    const btn = $('zenModeBtn');
    if (btn) {
      btn.textContent = zenMode ? 'Zen: ON ☯' : 'Zen: Off';
      btn.classList.toggle('active', zenMode);
      btn.setAttribute('aria-pressed', String(zenMode));
    }
    if (started) {
      if (zenMode) timeEl.textContent = 'ZEN ☯';
      else tick();
    }
  }
  function toggleZenMode() {
    zenMode = !zenMode;
    try { localStorage.setItem(ZEN_KEY, String(zenMode)); } catch(e){}
    updateZenModeUI();
    window.mahjongAudio?.playClick();
  }
  function showComboToast(streak) {
    let banner = document.querySelector('.combo-badge-banner');
    if (!banner) {
      banner = document.createElement('div');
      banner.className = 'combo-badge-banner';
      board.parentElement?.appendChild(banner);
    }
    banner.textContent = streak >= 5 ? `🔥 MEGA COMBO x${streak}!` : `⚡ COMBO x${streak}!`;
    clearTimeout(comboTimeout);
    comboTimeout = setTimeout(() => {
      banner?.remove();
    }, 1400);
  }

  function spawnMatchParticles(a, b) {
    const boardWrap = board.parentElement;
    if (!boardWrap) return;
    [a, b].forEach(t => {
      const cx = t.x + 26;
      const cy = t.y + 34;
      for (let i = 0; i < 4; i++) {
        const p = document.createElement('div');
        p.className = 'match-particle';
        p.textContent = ['✦', '✨', '•', '★'][Math.floor(Math.random() * 4)];
        const angle = Math.random() * Math.PI * 2;
        const dist = 20 + Math.random() * 28;
        p.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
        p.style.setProperty('--dy', `${Math.sin(angle) * dist - 22}px`);
        p.style.setProperty('--rot', `${(Math.random() - 0.5) * 180}deg`);
        p.style.left = `${cx}px`;
        p.style.top = `${cy}px`;
        board.appendChild(p);
        setTimeout(() => p.remove(), 580);
      }
    });
  }

  function launchConfetti() {
    const canvas = document.createElement('canvas');
    canvas.className = 'confetti-canvas';
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    document.body.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const colors = ['#c99a45', '#153d32', '#e67e22', '#2ecc71', '#f1c40f', '#e74c3c'];
    const pieces = Array.from({ length: 55 }, () => ({
      x: Math.random() * canvas.width,
      y: -10 - Math.random() * 40,
      w: 6 + Math.random() * 6,
      h: 10 + Math.random() * 8,
      color: colors[Math.floor(Math.random() * colors.length)],
      vx: (Math.random() - 0.5) * 3,
      vy: 2.5 + Math.random() * 3.5,
      rot: Math.random() * 360,
      vRot: (Math.random() - 0.5) * 8
    }));
    let frame = 0;
    function anim() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      pieces.forEach(p => {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vRot;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.rot * Math.PI) / 180);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });
      if (++frame < 120) requestAnimationFrame(anim);
      else canvas.remove();
    }
    anim();
  }

  function clickTile(t){
    if(!started)return;
    cancelHint(false);
    if(!isFree(t)){flash('That tile is blocked.');return;}
    if(selected===t){selected=null;render();saveState();return;}
    if(!selected){selected=t;render();saveState();window.mahjongAudio?.playClick();return;}
    if(same(selected.data,t.data)){
      const a=selected,b=t;
      const matchedFocusOrder=document.activeElement?.dataset?.order??b.order;
      selected=null;
      history.push({type:'move',tiles:[a,b]});
      a.removed=true;
      b.removed=true;
      moves++;
      pairs++;
      update();
      render();
      beep(620,.07);
      const now=Date.now();
      if(now-lastMatchTime<=4500){comboStreak++;}else{comboStreak=1;}
      lastMatchTime=now;
      window.mahjongAudio?.playChime(true,comboStreak);
      if(comboStreak>1)showComboToast(comboStreak);
      spawnMatchParticles(a, b);
      window.mahjongStats?.recordTileMatch(comboStreak);
      if(pairs===72)finish(matchedFocusOrder);
      else if(!findPair())flash('No open pair remains — shuffle to continue.');
      saveState();
    } else {
      comboStreak=0;
      selected=t;
      flash('Those tiles do not match.');
      render();
      beep(180,.08);
      window.mahjongAudio?.playClick();
      saveState();
    }
  }

  function findPair(){const free=tiles.filter(t=>!t.removed&&isFree(t));for(let i=0;i<free.length;i++)for(let j=i+1;j<free.length;j++)if(same(free[i].data,free[j].data))return [free[i],free[j]];return null;}
  function cancelHint(clearSelection=true){hintToken++;if(clearSelection)selected=null;}
  function undo(){if(!started)return;if(!history.length){if(selected!==null){cancelHint();render();flash('Selection cleared.');saveState();}return;}cancelHint();const action=history.pop();if(action.type==='shuffle'){action.before.forEach((data,order)=>{const tile=tiles[order];if(tile)tile.data={...data};});render();flash('Shuffle undone.');beep(320,.06);saveState();return;}const [a,b]=action.tiles;a.removed=false;b.removed=false;moves=Math.max(0,moves-1);pairs=Math.max(0,pairs-1);update();render();flash('Move undone.');beep(320,.06);saveState();}
  function update(){movesEl.textContent=moves;pairsEl.textContent=`${pairs} / 72`;if(undoBtn)undoBtn.disabled=!started||(!history.length&&selected===null);}
  function flash(text){messageEl.textContent=text;messageEl.classList.remove('hidden');clearTimeout(flash.t);flash.t=setTimeout(()=>messageEl.classList.add('hidden'),1300);}
  function formatTime(s){return `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;}
  function tick(){if(zenMode)timeEl.textContent='ZEN ☯';else timeEl.textContent=formatTime(Math.floor(elapsedMs()/1000));}

  function start(focusBoard=false){
    if($('gameStyle')?.value==='american'&&window.startAmericanGame){window.startAmericanGame();return;}
    if(!started&&restoreSavedGame()){updateFocusModeUI();updateZenModeUI();return;}
    clearInterval(timer);
    cancelHint();
    started=true;
    resetClock(0);
    moves=0;
    pairs=0;
    comboStreak=0;
    lastMatchTime=0;
    history=[];
    if(!positions.length) loadLayout(activeLayoutId);
    const deck=makeSolvableDeck();
    tiles=positions.map((p,i)=>({...p,data:deck[i],order:i,removed:false}));
    modal.classList.add('hidden');
    messageEl.classList.add('hidden');
    updateFocusModeUI();
    updateZenModeUI();
    if(zenMode)timeEl.textContent='ZEN ☯';else timeEl.textContent='00:00';
    timer=setInterval(tick,1000);
    render();
    if(focusBoard)focusFirstAvailable();
    saveState();
    window.mahjongStats?.recordGameStart(activeLayoutId);
    window.mahjongAudio?.playClick();
  }

  function finish(matchedFocusOrder=null){
    clearInterval(timer);
    cancelHint();
    started=false;
    clearSavedGame();
    completionFocusOrder=matchedFocusOrder;
    pauseClock();
    const elapsedSeconds = Math.max(1, Math.floor(elapsedMs() / 1000));
    const timeStr = formatTime(elapsedSeconds);
    $('finalTime').textContent = timeStr;
    $('finalMoves').textContent = moves;
    $('modalTitle').textContent = 'Board cleared!';
    $('modalCopy').textContent = zenMode ?
      `You cleared all 144 tiles peacefully in Zen mode, with ${moves} moves.` :
      `You cleared all 144 tiles in ${timeStr}, with ${moves} moves.`;

    // Record stats and daily challenge
    window.mahjongStats?.recordGameWin(activeLayoutId, timeStr, elapsedSeconds, moves);
    if (window.mahjongDaily?.isDailyActive()) {
      window.mahjongDaily.recordCompletion(timeStr, moves);
    }

    launchConfetti();
    modal.classList.remove('hidden');
    requestAnimationFrame(()=>{const playAgain=$('playAgain');if(playAgain)playAgain.focus();});
    update();
    window.mahjongAudio?.playWin();
  }

  function shuffleRemaining(){if($('gameStyle')?.value==='american')return;if(!started){start();return;}cancelHint();if(safeShuffleRemaining()){render();flash('Remaining tiles safely shuffled.');window.mahjongAudio?.playSlide();}else flash('Shuffle unavailable for this board state.');}
  function hint(){if($('gameStyle')?.value==='american')return;if(!started){flash('Start a game first.');return;}const pair=findPair();if(!pair){flash('No matching open pair found. Shuffle to continue.');return;}cancelHint();const token=hintToken;selected=pair[0];render();saveState();window.mahjongAudio?.playSlide();setTimeout(()=>{if(!started||token!==hintToken)return;selected=pair[1];render();saveState();setTimeout(()=>{if(!started||token!==hintToken)return;selected=null;render();saveState();},650);},650);}
  function beep(freq,dur){if(!soundOn)return;try{audioContext??=new(window.AudioContext||window.webkitAudioContext)();if(audioContext.state==='suspended')audioContext.resume();const o=audioContext.createOscillator(),g=audioContext.createGain();o.frequency.value=freq;o.type='sine';g.gain.value=.025;o.connect(g);g.connect(audioContext.destination);o.start();o.stop(audioContext.currentTime+dur);}catch(e){audioContext=null;}}
  $('startGame').addEventListener('click',()=>start());$('playAgain').addEventListener('click',()=>start(true));$('shuffle').addEventListener('click',shuffleRemaining);$('hint').addEventListener('click',hint);if(undoBtn)undoBtn.addEventListener('click',undo);$('soundBtn').addEventListener('click',()=>{soundOn=!soundOn;$('soundBtn').textContent=soundOn?'🔊':'🔇';window.mahjongAudio?.setMuted(!soundOn);});
  $('focusModeBtn')?.addEventListener('click', toggleFocusMode);
  $('zenModeBtn')?.addEventListener('click', toggleZenMode);
  loadLayout(activeLayoutId);
  if(document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', buildLayoutSwitcher);
  } else {
    buildLayoutSwitcher();
  }
  updateFocusModeUI();
  updateZenModeUI();
  // H/U/Escape belong to Solitaire only: never with Ctrl/Cmd/Alt (Ctrl+U is
  // view-source), never while typing or in a select, never behind an open
  // dialog, and never while another style's table is in front.
  document.addEventListener('keydown',e=>{
    if(e.repeat||e.ctrlKey||e.metaKey||e.altKey||typeof e.key!=='string')return;
    const target=e.target;
    if(target&&(target.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName||'')))return;
    if($('gameStyle')?.value!=='solitaire')return;
    if(document.querySelectorAll('.modal:not(.hidden),[role="dialog"]:not(.hidden)').length)return;
    const key=e.key.toLowerCase();
    if(key==='h')hint();
    else if(key==='u')undo();
    else if(e.key==='Escape'){cancelHint();render();saveState();}
  });
  window.addEventListener('pagehide',()=>{pauseClock();saveState();});
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='hidden'){pauseClock();saveState();}
    else{resumeClock();tick();}
  });
  $('gameStyle')?.addEventListener('change',e=>{
    if(e.target.value==='solitaire'){resumeClock();tick();}
    else{pauseClock();saveState();}
  });
  window.hasSolitaireSave=hasSavedGame;window.clearSolitaireSave=clearSavedGame;update();
})();