const app=document.getElementById('app');
function el(tag,props,...kids){const e=Object.assign(document.createElement(tag),props||{});e.append(...kids.flat().filter(k=>k!=null));return e}
const h2=t=>el('h2',null,t), card=(...k)=>el('div',{className:'card'},...k), row=(a,b)=>el('div',{className:'row'},el('span',null,a),el('b',null,b));
const input=(placeholder,type='text',value='')=>el('input',{placeholder,type,value});
function rng(a){return()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function shuffle(a,r){a=a.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
// Every 5 weekends everyone meets everyone once, then the order is reshuffled.
function pairs(seed,w){const o=shuffle([0,1,2,3,4,5],rng(seed+Math.floor(w/5))),rest=o.slice(1),a=[o[0],...rest.map((_,i)=>rest[(i+w%5)%5])];return[[a[0],a[5]],[a[1],a[4]],[a[2],a[3]]]}

if(!window.CONFIG.url){app.textContent='Not set up yet: add the Supabase details in config.js.'}else start();

async function start(){
 const db=supabase.createClient(CONFIG.url,CONFIG.key);
 let msg='';
 const act=async p=>{const{error}=await p;msg=error?error.message:'Saved';await draw()};
 async function draw(){
  const{data:{user}}=await db.auth.getUser();
  if(!user){
   const em=input('Email','email'),pw=input('Password (make a new one)','password');
   const go=f=>async()=>{const{error}=await db.auth[f]({email:em.value,password:pw.value});msg=error?error.message:'';draw()};
   app.replaceChildren(el('h1',null,'Fanta F1'),card(em,pw,el('button',{className:'go',onclick:go('signInWithPassword')},'Sign in'),el('button',{onclick:go('signUp')},'Create account')),el('p',null,msg));return}
  const q=async(t)=>{const{data,error}=await db.from(t).select('*');if(error)msg=error.message;return data||[]};
  const[teams,rounds,scores,extras,seedRes,admRes]=await Promise.all([q('teams'),q('rounds'),q('scores'),q('extras'),db.rpc('league_seed'),db.rpc('is_admin')]);
  teams.sort((a,b)=>a.id-b.id);rounds.sort((a,b)=>a.id-b.id);
  const seed=seedRes.data,admin=admRes.data;
  const out=[el('h1',null,'Fanta F1'),el('p',null,msg)];msg='';
  const next=rounds.findIndex(r=>new Date(r.lock_at)>Date.now()-4*864e5&&!scores.some(x=>x.round_id===r.id));
  if(next>=0)out.push(h2('Next: '+rounds[next].name),card(pairs(seed,next).map(([a,b])=>row(teams[a].player+' v '+teams[b].player,''))),el('p',null,'Your best 2 drivers count automatically.'));
  if(teams.some(t=>t.drivers.length!==3))out.push(card('Drivers have not all been entered yet.'));
  else out.push(h2('Teams'),card(teams.map(t=>row(t.player,t.drivers.join(' · ')))));

  // A weekend counts once it is locked and has been scored. A driver who did not race gets 0.
  const table=teams.map(t=>({t,w:0,p:0}));const results=[];let done=0;
  rounds.forEach((r,w)=>{
   const rows=scores.filter(s=>s.round_id===r.id),ex=extras.filter(e=>e.round_id===r.id);
   if(new Date(r.lock_at)>new Date()||!rows.length||!teams.every(t=>t.drivers.length===3))return;
   done++;
   const pts=d=>+(rows.find(s=>s.driver===d)?.points||0)+ex.filter(e=>e.driver===d).reduce((n,e)=>n+ +e.points,0);
   const why=d=>[rows.find(s=>s.driver===d)?.detail||'Did not race',...ex.filter(e=>e.driver===d).map(e=>e.label+' '+e.points)].join('; ');
   const sc=teams.map(t=>{const d=t.drivers.slice().sort((x,y)=>pts(y)-pts(x));return{t,d:d.slice(0,2),out:d[2],total:pts(d[0])+pts(d[1]),third:pts(d[2])}});
   sc.forEach(s=>table[s.t.id].p+=s.total);
   const cards=pairs(seed,w).map(([a,b])=>{const x=sc[a],y=sc[b],diff=(x.total-y.total)||(x.third-y.third),win=diff>0?x:diff<0?y:null;if(win)table[win.t.id].w++;
    return card([x,y].map(s=>el('details',{},el('summary',{},row(s.t.player+(s===win?' wins':'')+' · '+s.d.join(' + '),s.total)),[...s.d,s.out].map(d=>el('small',null,d+' '+pts(d)+(d===s.out?' (not counted)':'')+': '+why(d))))))});
   results.unshift(h2('Results: '+r.name),...cards);
  });
  table.sort((a,b)=>b.w-a.w||b.p-a.p);
  out.push(h2('League table'),card(table.map((x,i)=>row((i+1)+'. '+x.t.player,x.w+' wins · '+x.p+' pts'))),...results);

  if(admin){
   const box=el('details',{className:'card'},el('summary',null,'Admin'));
   const run=(name,args)=>async()=>{msg='Working, this takes a few seconds…';const{data,error}=await db.rpc(name,args);msg=error?error.message:String(data);draw()};
   teams.forEach(t=>{const i=input('3 codes, e.g. VER, HAM, ANT','text',t.drivers.join(', '));box.append(el('small',null,t.player),i,el('button',{onclick:()=>{const d=i.value.toUpperCase().split(',').map(s=>s.trim()).filter(Boolean);if(new Set(d).size!==3||!d.every(c=>/^[A-Z]{3}$/.test(c))){msg='Enter 3 different 3-letter codes';return draw()}act(db.from('teams').update({drivers:d}).eq('id',t.id))}},'Save drivers'))});
   box.append(h2('Calendar and scores'),el('small',null,'Both update by themselves every morning.'),el('button',{onclick:run('sync_calendar')},'Load calendar now'));
   if(rounds.length){
    const rs=el('select',null,rounds.map(r=>el('option',{value:r.id},r.name)));
    box.append(rs,el('button',{onclick:()=>run('score_round',{rnd:+rs.value})()},'Score this weekend now'));
    const kinds=[['Driver of the day',1],['Track record',5],['Fastest pit stop',2],['Penalty 6s or more',-5],['Penalty 5s or less',-3],['Correction','']];
    const who=el('select',null,teams.flatMap(t=>t.drivers).map(d=>el('option',{value:d},d))),kind=el('select',null,kinds.map((k,i)=>el('option',{value:i},k[0]+(k[1]===''?'':' ('+k[1]+')')))),amount=input('Points (only for Correction)','number');
    box.append(h2('Add by hand'),el('small',null,'Add driver of the day, fastest pit stop and track records after each race.'),who,kind,amount,el('button',{onclick:()=>{const k=kinds[+kind.value],p=k[1]===''?+amount.value:k[1];if(!p){msg='Enter the points';return draw()}act(db.from('extras').insert({round_id:+rs.value,driver:who.value,label:k[0],points:p}))}},'Add to selected weekend'),
     ...extras.map(e=>el('button',{onclick:()=>act(db.from('extras').delete().eq('id',e.id))},'Remove: '+(rounds.find(r=>r.id===e.round_id)?.name||'')+' '+e.driver+' '+e.label+' '+e.points)));
   }
   out.push(box);
  }
  out.push(el('button',{onclick:async()=>{await db.auth.signOut();draw()}},'Sign out'));
  app.replaceChildren(...out);
 }
 draw();
}
