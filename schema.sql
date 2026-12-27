create table league(id int primary key default 1 check(id=1), admin_email text not null, invite_code text not null, seed int not null);
create table teams(id int primary key, player text not null, name text not null, drivers text[] not null default '{}', user_id uuid unique);
create table rounds(id int primary key, name text not null, lock_at timestamptz not null);
create table lineups(team_id int references teams, round_id int references rounds, drivers text[] not null, primary key(team_id,round_id));
create table scores(round_id int references rounds, driver text, points numeric not null, primary key(round_id,driver));

create function is_admin() returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from league where lower(admin_email)=lower(auth.jwt()->>'email')) $$;
create function my_team() returns int language sql stable security definer set search_path=public as
$$ select id from teams where user_id=auth.uid() $$;
create function claim_team(team int, code text) returns void language plpgsql security definer set search_path=public as $$
begin
  if auth.uid() is null or not exists(select 1 from league where invite_code=code) then raise exception 'Wrong invite code'; end if;
  update teams set user_id=auth.uid() where id=team and user_id is null;
  if not found then raise exception 'That team is already taken'; end if;
end $$;
create function league_seed() returns int language sql stable security definer set search_path=public as $$ select seed from league $$;
create function can_edit(t int, r int, d text[]) returns boolean language sql stable security definer set search_path=public as $$
  select t=my_team() and exists(select 1 from rounds where id=r and now()<lock_at)
  and array_length(d,1)=2 and d[1]<>d[2] and d <@ (select drivers from teams where id=t) $$;

alter table league enable row level security;
alter table teams enable row level security;
alter table rounds enable row level security;
alter table lineups enable row level security;
alter table scores enable row level security;

create policy read on teams for select to authenticated using (true);
create policy read on rounds for select to authenticated using (true);
create policy read on scores for select to authenticated using (true);
create policy admin on teams for all to authenticated using (is_admin()) with check (is_admin());
create policy admin on rounds for all to authenticated using (is_admin()) with check (is_admin());
create policy admin on scores for all to authenticated using (is_admin()) with check (is_admin());
-- others' lineups stay hidden until the weekend locks
create policy read on lineups for select to authenticated using (team_id=my_team() or exists(select 1 from rounds where id=round_id and now()>=lock_at));
create policy ins on lineups for insert to authenticated with check (can_edit(team_id,round_id,drivers));
create policy upd on lineups for update to authenticated using (team_id=my_team()) with check (can_edit(team_id,round_id,drivers));

grant select,insert,update,delete on teams,rounds,lineups,scores to authenticated;

insert into teams(id,player,name) values (0,'Angelo','The Racist'),(1,'Giorgio','Red Bus'),(2,'Giovannino','One Man Wolf Pack'),(3,'Sebastian','Roulettebull'),(4,'Tommaso','Safety Car'),(5,'Marco','Doom Strolling');
-- CHANGE these two before running
insert into league(admin_email,invite_code,seed) values ('YOUR_EMAIL','PICK_AN_INVITE_CODE', floor(random()*1000000000));
