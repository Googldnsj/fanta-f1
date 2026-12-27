const app=document.getElementById('app');
function el(tag,props,...kids){const e=Object.assign(document.createElement(tag),props||{});e.append(...kids.flat().filter(k=>k!=null));return e}
const h2=t=>el('h2',null,t), card=(...k)=>el('div',{className:'card'},...k), row=(a,b)=>el('div',{className:'row'},el('span',null,a),el('b',null,b));
const input=(placeholder,type='text',value='')=>el('input',{placeholder,type,value});
function rng(a){return()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function shuffle(a,r){a=a.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
// Every 5 weekends everyone meets everyone once, then the order is reshuffled.
function pairs(seed,w){const o=shuffle([0,1,2,3,4,5],rng(seed+Math.floor(w/5))),rest=o.slice(1),a=[o[0],...rest.map((_,i)=>rest[(i+w%5)%5])];return[[a[0],a[5]],[a[1],a[4]],[a[2],a[3]]]}
const randomTwo=(seed,w,team)=>shuffle(team.drivers,rng(seed+1000+w*6+team.id)).slice(0,2);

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
  const[teams,rounds,lineups,scores,seedRes,admRes]=await Promise.all([q('teams'),q('rounds'),q('lineups'),q('scores'),db.rpc('league_seed'),db.rpc('is_admin')]);
  teams.sort((a,b)=>a.id-b.id);rounds.sort((a,b)=>a.id-b.id);
  const seed=seedRes.data,admin=admRes.data,me=teams.find(t=>t.user_id===user.id);
  const out=[el('h1',null,'Fanta F1'),el('p',null,msg)];msg='';
  if(!me){
   const sel=el('select',null,teams.filter(t=>!t.user_id).map(t=>el('option',{value:t.id},t.player+' ('+t.name+')'))),code=input('Invite code');
   out.push(h2('Join your team'),card(sel,code,el('button',{className:'go',onclick:()=>act(db.rpc('claim_team',{team:+sel.value,code:code.value}))},'Join')));
  }
  const open=rounds.findIndex(r=>new Date(r.lock_at)>new Date());
  if(me&&open>=0&&me.drivers.length===3){
   const r=rounds[open],saved=lineups.find(l=>l.team_id===me.id&&l.round_id===r.id);
   let pick=saved?saved.drivers.slice():[];
   const opp=teams[pairs(seed,open).find(p=>p.includes(me.id)).find(i=>i!==me.id)];
   const btns=me.drivers.map(n=>el('button',{onclick:()=>{pick=pick.includes(n)?pick.filter(x=>x!==n):[...pick,n].slice(-2);paint()}},n));
   const save=el('button',{className:'go',onclick:()=>act(db.from('lineups').upsert({team_id:me.id,round_id:r.id,drivers:pick}))},'Save lineup');
   const paint=()=>{btns.forEach(b=>b.setAttribute('aria-pressed',pick.includes(b.textContent)));save.disabled=pick.length!==2};paint();
   out.push(h2(r.name),card(el('b',null,'You play '+opp.player),el('small',null,'Locks '+new Date(r.lock_at).toLocaleString()+(saved?'. Lineup saved.':'. No lineup yet.')),btns,save));
  }else if(me)out.push(card(me.drivers.length===3?'No weekend open yet.':'Your drivers have not been entered yet.'));

  // results: a weekend counts once it is locked and all 18 drivers have points
  const table=teams.map(t=>({t,w:0,p:0}));const results=[];
  rounds.forEach((r,w)=>{
   const pts=Object.fromEntries(scores.filter(s=>s.round_id===r.id).map(s=>[s.driver,+s.points]));
   if(new Date(r.lock_at)>new Date()||!teams.every(t=>t.drivers.length===3&&t.drivers.every(d=>d in pts)))return;
   const sc=teams.map(t=>{const l=lineups.find(x=>x.team_id===t.id&&x.round_id===r.id),d=l?l.drivers:randomTwo(seed,w,t);return{t,d,random:!l,total:pts[d[0]]+pts[d[1]],third:pts[t.drivers.find(x=>!d.includes(x))]}});
   sc.forEach(s=>table[s.t.id].p+=s.total);
   const cards=pairs(seed,w).map(([a,b])=>{const x=sc[a],y=sc[b],diff=(x.total-y.total)||(x.third-y.third),win=diff>0?x:diff<0?y:null;if(win)table[win.t.id].w++;
    return card([x,y].map(s=>row(s.t.player+(s===win?' wins':'')+' · '+s.d.join(' + ')+(s.random?' (random)':''),s.total)))});
   results.unshift(h2('Results: '+r.name),...cards);
  });
  table.sort((a,b)=>b.w-a.w||b.p-a.p);
  out.push(h2('League table'),card(table.map((x,i)=>row((i+1)+'. '+x.t.player,x.w+' wins · '+x.p+' pts'))),...results);

  if(admin){
   const box=el('details',{className:'card'},el('summary',null,'Admin'));
   teams.forEach(t=>{const i=input(t.player+': 3 drivers, commas','text',t.drivers.join(', '));box.append(el('small',null,t.player),i,el('button',{onclick:()=>{const d=i.value.split(',').map(s=>s.trim()).filter(Boolean);if(new Set(d).size!==3){msg='Enter 3 different drivers';return draw()}act(db.from('teams').update({drivers:d}).eq('id',t.id))}},'Save drivers'))});
   const nm=input('Weekend name'),lk=input('Locks at','datetime-local');
   box.append(h2('Add a weekend'),nm,el('small',null,'Lineups lock at (start of qualifying)'),lk,el('button',{onclick:()=>{if(!nm.value||!lk.value){msg='Enter a name and a lock time';return draw()}act(db.from('rounds').insert({id:rounds.length?rounds.at(-1).id+1:1,name:nm.value,lock_at:new Date(lk.value).toISOString()}))}},'Add weekend'));
   if(rounds.length){const rs=el('select',null,rounds.map(r=>el('option',{value:r.id},r.name)));
    const fields=teams.flatMap(t=>t.drivers).map(d=>[d,input(d,'number')]);
    box.append(h2('Enter points'),rs,...fields.flatMap(([d,i])=>[el('small',null,d),i]),el('button',{onclick:()=>{const v=fields.filter(([,i])=>i.value!=='').map(([d,i])=>({round_id:+rs.value,driver:d,points:+i.value}));act(db.from('scores').upsert(v))}},'Save points'))}
   out.push(box);
  }
  out.push(el('button',{onclick:async()=>{await db.auth.signOut();draw()}},'Sign out'));
  app.replaceChildren(...out);
 }
 draw();
}
