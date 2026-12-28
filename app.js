const app=document.getElementById('app');
// 2027 grid. Scores are matched on the 3-letter code.
const DRIVERS={ALB:'Albon',ALO:'Alonso',ANT:'Antonelli',BEA:'Bearman',BOR:'Bortoleto',BOT:'Bottas',CAM:'Câmara',COL:'Colapinto',GAS:'Gasly',HAD:'Hadjar',HAM:'Hamilton',HUL:'Hülkenberg',LAW:'Lawson',LEC:'Leclerc',LIN:'Lindblad',NOR:'Norris',PER:'Pérez',PIA:'Piastri',RUS:'Russell',SAI:'Sainz',STR:'Stroll',VER:'Verstappen'};
const dn=c=>DRIVERS[c]||c, names=a=>a.map(dn);
function el(tag,props,...kids){const e=Object.assign(document.createElement(tag),props||{});e.append(...kids.flat().filter(k=>k!=null));return e}
const h2=t=>el('h2',null,t), card=(...k)=>el('div',{className:'card'},...k), row=(a,b)=>el('div',{className:'row'},el('span',null,a),el('b',null,b));
const input=(placeholder,type='text',value='')=>el('input',{placeholder,type,value});
function rng(a){return()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function shuffle(a,r){a=a.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
// Every 5 weekends everyone meets everyone once, then the order is reshuffled.
function pairs(seed,w){const o=shuffle([0,1,2,3,4,5],rng(seed+Math.floor(w/5))),rest=o.slice(1),a=[o[0],...rest.map((_,i)=>rest[(i+w%5)%5])];return[[a[0],a[5]],[a[1],a[4]],[a[2],a[3]]]}
const randomTwo=(seed,round,team)=>shuffle(team.drivers,rng(seed+1000+round*6+team.id)).slice(0,2);

if(!window.CONFIG.url){app.textContent='Not set up yet: add the Supabase details in config.js.'}else start();

async function start(){
 const db=supabase.createClient(CONFIG.url,CONFIG.key);
 let msg='',openRace=null;
 const act=async p=>{const{error}=await p;msg=error?error.message:'Saved';await draw()};
 async function draw(){
  const{data:{user}}=await db.auth.getUser();
  if(!user){
   const em=input('Email','email'),pw=input('Password (make a new one)','password');
   const go=f=>async()=>{const{error}=await db.auth[f]({email:em.value,password:pw.value});msg=error?error.message:'';draw()};
   app.replaceChildren(el('h1',null,'Fanta F1'),card(em,pw,el('button',{className:'go',onclick:go('signInWithPassword')},'Sign in'),el('button',{onclick:go('signUp')},'Create account')),el('p',null,msg));return}
  const joined=await db.rpc('join_my_team');if(joined.error)msg=joined.error.message;
  const q=async(t)=>{const{data,error}=await db.from(t).select('*');if(error)msg=error.message;return data||[]};
  const[teams,rounds,lineups,scores,extras,seedRes,admRes]=await Promise.all([q('teams'),q('rounds'),q('lineups'),q('scores'),q('extras'),db.rpc('league_seed'),db.rpc('is_admin')]);
  teams.sort((a,b)=>a.id-b.id);rounds.sort((a,b)=>a.id-b.id);
  const seed=seedRes.data,admin=admRes.data,me=teams.find(t=>t.user_id===user.id);
  const members=admin?await q('members'):[];
  const out=[el('h1',null,'Fanta F1'),el('p',null,msg)];msg='';
  if(me)out.push(el('p',null,'You are '+me.player+' · '+me.name));
  else out.push(card('Your email is not linked to a team yet. Ask the league admin to add '+user.email+'.'));
  if(teams.some(t=>t.drivers.length!==3))out.push(card('Drivers have not all been entered yet.'));
  else out.push(h2('Teams'),card(teams.map(t=>row(t.player,names(t.drivers).join(' · ')))));

  out.push(h2('Races'));
  const upcoming=rounds.map((r,w)=>({r,w})).filter(x=>new Date(x.r.lock_at)>new Date());
  if(!upcoming.length)out.push(card(rounds.length?'No more races to pick.':'The race calendar is not published yet.'));
  upcoming.forEach(({r,w},n)=>{
   const saved=me&&lineups.find(l=>l.team_id===me.id&&l.round_id===r.id&&l.drivers.every(d=>me.drivers.includes(d)));
   const opp=me&&teams[pairs(seed,w).find(p=>p.includes(me.id)).find(i=>i!==me.id)];
   const box=el('details',{className:'card',open:openRace===null?n===0:openRace===r.id},
    el('summary',{},row(r.name,me?(saved?names(saved.drivers).join(' + '):'not picked'):'')),
    el('small',null,'Pick before '+new Date(r.lock_at).toLocaleString()));
   box.addEventListener('toggle',()=>{if(box.open)openRace=r.id});
   if(!me)box.append(...pairs(seed,w).map(([a,b])=>el('p',null,teams[a].player+' v '+teams[b].player)));
   else{
    box.append(el('p',null,'You play '+opp.player));
    if(me.drivers.length===3){
     let pick=saved?saved.drivers.slice():[];
     const btns=me.drivers.map(d=>el('button',{onclick:()=>{pick=pick.includes(d)?pick.filter(x=>x!==d):[...pick,d].slice(-2);paint()}},dn(d)));
     const save=el('button',{className:'go',onclick:()=>{openRace=r.id;act(db.from('lineups').upsert({team_id:me.id,round_id:r.id,drivers:pick}))}},'Save lineup');
     const paint=()=>{btns.forEach(x=>x.setAttribute('aria-pressed',pick.includes(me.drivers[btns.indexOf(x)])));save.disabled=pick.length!==2};paint();
     box.append(...btns,save,el('small',null,'If you don\'t pick, 2 of your 3 are drawn at random.'));
    }
   }
   out.push(box);
  });

  // A weekend counts once it is locked and has been scored. A driver who did not race gets 0.
  const table=teams.map(t=>({t,w:0,p:0,used:{}}));const results=[];let done=0;
  rounds.forEach((r,w)=>{
   const rows=scores.filter(s=>s.round_id===r.id),ex=extras.filter(e=>e.round_id===r.id);
   if(new Date(r.lock_at)>new Date()||!rows.length||!teams.every(t=>t.drivers.length===3))return;
   done++;
   const pts=d=>+(rows.find(s=>s.driver===d)?.points||0)+ex.filter(e=>e.driver===d).reduce((n,e)=>n+ +e.points,0);
   const why=d=>[rows.find(s=>s.driver===d)?.detail||'Did not race',...ex.filter(e=>e.driver===d).map(e=>e.label+' '+e.points)].join('; ');
   const sc=teams.map(t=>{const l=lineups.find(x=>x.team_id===t.id&&x.round_id===r.id&&x.drivers.every(d=>t.drivers.includes(d))),d=l?l.drivers:randomTwo(seed,r.id,t),benched=t.drivers.find(x=>!d.includes(x));return{t,d,out:benched,random:!l,total:pts(d[0])+pts(d[1]),third:pts(benched)}});
   sc.forEach(s=>{table[s.t.id].p+=s.total;s.d.forEach(d=>table[s.t.id].used[d]=(table[s.t.id].used[d]||0)+1)});
   const cards=pairs(seed,w).map(([a,b])=>{const x=sc[a],y=sc[b],diff=(x.total-y.total)||(x.third-y.third),win=diff>0?x:diff<0?y:null;if(win)table[win.t.id].w++;
    return card([x,y].map(s=>el('details',{},el('summary',{},row(s.t.player+(s===win?' wins':'')+' · '+names(s.d).join(' + ')+(s.random?' (random)':''),s.total)),[...s.d,s.out].map(d=>el('small',null,dn(d)+' '+pts(d)+(d===s.out?' (not counted)':'')+': '+why(d))))))});
   results.unshift(h2('Results: '+r.name),...cards);
  });
  // Rulebook: every driver at least 5 times, else -1 league point per missing appearance at season end.
  const over=rounds.length>0&&done===rounds.length;
  table.forEach(x=>{x.wins=x.w-(over?x.t.drivers.reduce((n,d)=>n+Math.max(0,5-(x.used[d]||0)),0):0)});
  table.sort((a,b)=>b.wins-a.wins||b.p-a.p);
  const mine=me&&table.find(x=>x.t.id===me.id);
  const owed=mine&&done&&!over?me.drivers.filter(d=>(mine.used[d]||0)<5).map(d=>dn(d)+' '+(5-(mine.used[d]||0))):[];
  out.push(h2('League table'),card(table.map((x,i)=>row((i+1)+'. '+x.t.player,x.wins+' wins · '+x.p+' pts'))),
   owed.length?el('p',null,'Each driver must race for you at least 5 times. Still needed: '+owed.join(', ')):null,...results);

  if(admin){
   const box=el('details',{className:'card'},el('summary',null,'Admin'));box.open=!!draw.admin;box.addEventListener('toggle',()=>draw.admin=box.open);
   const run=(name,args)=>async()=>{msg='Working, this takes a few seconds…';const{data,error}=await db.rpc(name,args);msg=error?error.message:String(data);draw()};
   teams.forEach(t=>{const taken=teams.filter(x=>x.id!==t.id).flatMap(x=>x.drivers);
    const picks=[0,1,2].map(n=>{const sel=el('select',null,el('option',{value:''},'Driver '+(n+1)),Object.keys(DRIVERS).filter(c=>!taken.includes(c)).map(c=>el('option',{value:c},DRIVERS[c])));sel.value=t.drivers[n]||'';return sel});
    box.append(el('small',null,t.player),...picks,el('button',{onclick:()=>{const d=picks.map(x=>x.value).filter(Boolean);if(new Set(d).size!==3){msg='Choose 3 different drivers';return draw()}act(db.from('teams').update({drivers:d}).eq('id',t.id))}},'Save drivers'))});
   box.append(h2('Who is on which team'),el('small',null,'Enter the email each person signs up with.'));
   teams.forEach(t=>{const i=input('email','email',members.find(m=>m.team_id===t.id)?.email||'');box.append(el('small',null,t.player),i,el('button',{onclick:()=>act(db.rpc('set_member',{team:t.id,mail:i.value}))},'Save email'))});
   box.append(h2('Calendar and scores'),el('small',null,'Both update by themselves every morning.'),el('button',{onclick:run('sync_calendar')},'Load calendar now'));
   if(rounds.length){
    const rs=el('select',null,rounds.map(r=>el('option',{value:r.id},r.name)));
    box.append(rs,el('button',{onclick:()=>run('score_round',{rnd:+rs.value})()},'Score this weekend now'));
    const kinds=[['Driver of the day',1],['Track record',5],['Fastest pit stop',2],['Penalty 6s or more',-5],['Penalty 5s or less',-3],['Correction','']];
    const who=el('select',null,teams.flatMap(t=>t.drivers).map(d=>el('option',{value:d},dn(d)))),kind=el('select',null,kinds.map((k,i)=>el('option',{value:i},k[0]+(k[1]===''?'':' ('+k[1]+')')))),amount=input('Points (only for Correction)','number');
    box.append(h2('Add by hand'),el('small',null,'Add driver of the day, fastest pit stop and track records after each race.'),who,kind,amount,el('button',{onclick:()=>{const k=kinds[+kind.value],p=k[1]===''?+amount.value:k[1];if(!p){msg='Enter the points';return draw()}act(db.from('extras').insert({round_id:+rs.value,driver:who.value,label:k[0],points:p}))}},'Add to selected weekend'),
     ...extras.map(e=>el('button',{onclick:()=>act(db.from('extras').delete().eq('id',e.id))},'Remove: '+(rounds.find(r=>r.id===e.round_id)?.name||'')+' '+dn(e.driver)+' '+e.label+' '+e.points)));
   }
   out.push(box);
  }
  out.push(el('button',{onclick:async()=>{await db.auth.signOut();draw()}},'Sign out'));
  app.replaceChildren(...out);
 }
 draw();
}
