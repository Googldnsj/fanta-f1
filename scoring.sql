create extension if not exists http with schema extensions;
create extension if not exists pg_cron;
alter table league add column season int not null default 2027;
alter table scores add column detail text not null default '';
create table extras(id int generated always as identity primary key, round_id int not null references rounds, driver text not null, label text not null, points numeric not null);
alter table extras enable row level security;
create policy read on extras for select to authenticated using (true);
create policy admin on extras for all to authenticated using (is_admin()) with check (is_admin());
grant select,insert,delete on extras to authenticated;

create function get_json(url text) returns jsonb language plpgsql set search_path=public,extensions as $$
declare r record;
begin
  perform http_set_curlopt('CURLOPT_TIMEOUT_MS','20000');
  for i in 1..4 loop
    perform pg_sleep(case when i=1 then 0.4 else 3*i end);
    select status, content into r from http_get(url);
    if r.status=200 then return r.content::jsonb; end if;
    if r.status=404 then return '[]'::jsonb; end if;
  end loop;
  raise exception 'Could not load % (status %)', url, r.status;
end $$;

-- Points for every driver in one Grand Prix, following the Fanta F1 rulebook. Writes nothing.
create function compute_round(yr int, rnd int) returns table(driver text, points numeric, detail text)
language plpgsql set search_path=public,extensions as $$
#variable_conflict use_column
declare
  base text := format('https://api.jolpi.ca/ergast/f1/%s/%s/',yr,rnd);
  race jsonb; res jsonb; quali jsonb; sprint jsonb; rc jsonb := '[]'; pits jsonb := '[]';
  sk text; x jsonb; m text[]; code text; num text; grid int; pos int; qpos int; last int; fastest_pit text;
  pts numeric; d text; retired boolean; dsq boolean; secs int; gp numeric[] := array[25,18,15,12,10,8,6,4,2,1];
begin
  race := get_json(base||'results.json?limit=40')#>'{MRData,RaceTable,Races,0}';
  if race is null then return; end if;
  res := race->'Results';
  quali := coalesce(get_json(base||'qualifying.json?limit=40')#>'{MRData,RaceTable,Races,0,QualifyingResults}','[]');
  sprint := coalesce(get_json(base||'sprint.json?limit=40')#>'{MRData,RaceTable,Races,0,SprintResults}','[]');
  if jsonb_array_length(quali)=0 then return; end if;
  -- penalties and pit stop times
  select s->>'session_key' into sk from jsonb_array_elements(get_json(format('https://api.openf1.org/v1/sessions?year=%s&session_name=Race',yr))) s
    where abs((left(s->>'date_start',10))::date - (race->>'date')::date) <= 1 limit 1;
  if sk is null then raise exception 'No timing data yet for round %', rnd; end if;
  rc := get_json('https://api.openf1.org/v1/race_control?session_key='||sk);
  pits := get_json('https://api.openf1.org/v1/pit?session_key='||sk);
  select p->>'driver_number' into fastest_pit from jsonb_array_elements(pits) p
    where (p->>'stop_duration') is not null and (p->>'stop_duration')::numeric > 1.5 order by (p->>'stop_duration')::numeric limit 1;
  select max((r->>'position')::int) into last from jsonb_array_elements(res) r
    where r->>'status' in ('Finished','Lapped') or r->>'status' like '+%';

  for x in select * from jsonb_array_elements(res) loop
    code := x#>>'{Driver,code}'; num := x->>'number'; pos := (x->>'position')::int; pts := 0; d := '';
    dsq := x->>'positionText'='D' or x->>'status'='Disqualified';
    retired := not dsq and (x->>'positionText' !~ '^\d+$' or not (x->>'status' in ('Finished','Lapped') or x->>'status' like '+%'));

    for m in select array[s->>'position'] from jsonb_array_elements(sprint) s
             where s#>>'{Driver,code}'=code and s->>'positionText' ~ '^\d+$' and (s->>'position')::int<=8 loop
      pts := pts + 9-m[1]::int; d := d||format('Sprint P%s %s; ',m[1],9-m[1]::int);
    end loop;

    select (q->>'position')::int into qpos from jsonb_array_elements(quali) q where q#>>'{Driver,code}'=code;
    if qpos=1 then pts:=pts+2; d:=d||'Pole +2; '; end if;
    if qpos is null or qpos>16 then pts:=pts-1; d:=d||'Out in Q1 -1; '; end if;
    if x#>>'{FastestLap,rank}'='1' then pts:=pts+1; d:=d||'Fastest lap +1; '; end if;
    if num=fastest_pit then pts:=pts+2; d:=d||'Fastest pit stop +2; '; end if;

    if dsq then pts:=pts-7; d:=d||'Disqualified -7; ';
    else
      if x->>'positionText' ~ '^\d+$' and pos<=10 then pts:=pts+gp[pos]; d:=d||format('Race P%s %s; ',pos,gp[pos]); end if;
      if retired then pts:=pts-4; d:=d||'Did not finish -4; ';
      else
        grid := coalesce(nullif((x->>'grid')::int,0),22);  -- 0 means pit lane start
        if grid>=19 and pos<=10 then pts:=pts+2; d:=d||'From last two rows into points +2; '; end if;
        if grid<>pos then pts:=pts+0.5*(grid-pos); d:=d||format('Grid %s to P%s %s; ',grid,pos,trim_scale(0.5*(grid-pos))); end if;
        if pos=last then pts:=pts-2; d:=d||'Last finisher -2; '; end if;
      end if;
    end if;

    for m in select regexp_match(upper(c->>'message'),'(?:(\d+) SECOND (?:TIME |STOP.?(?:AND.?)?GO )?PENALTY|(DRIVE.?THROUGH) PENALTY) FOR CAR (\d+) ')
             from jsonb_array_elements(rc) c where upper(c->>'message') !~ 'SERVED|WILL BE|RESCIND|CANCEL' loop
      if m is not null and m[3]=num then
        secs := m[1]::int;
        -- drive-throughs are not in the rulebook: counted as a 6s+ penalty
        if secs is not null and secs<=5 then pts:=pts-3; d:=d||format('%ss penalty -3; ',secs);
        else pts:=pts-5; d:=d||coalesce(secs||'s penalty','Drive-through')||' -5; '; end if;
      end if;
    end loop;
    return query select code, pts, rtrim(d,'; ');
  end loop;
end $$;

create function score_round(rnd int) returns text language plpgsql security definer set search_path=public,extensions as $$
declare n int;
begin
  if auth.uid() is not null and not is_admin() then raise exception 'Admin only'; end if;
  create temp table if not exists _s(driver text, points numeric, detail text) on commit drop;
  delete from _s where true;
  insert into _s select * from compute_round((select season from league), rnd);
  select count(*) into n from _s;
  if n=0 then return 'No results yet'; end if;
  delete from scores where round_id=rnd;
  insert into scores(round_id,driver,points,detail) select rnd,driver,points,detail from _s;
  return format('Scored %s drivers', n);
end $$;

-- Weekends from the official calendar. Lineups close Thursday 20:00 (rulebook).
create function sync_calendar() returns int language plpgsql security definer set search_path=public,extensions as $$
declare r jsonb; n int := 0; thu date;
begin
  if auth.uid() is not null and not is_admin() then raise exception 'Admin only'; end if;
  for r in select * from jsonb_array_elements(coalesce(get_json(format('https://api.jolpi.ca/ergast/f1/%s.json?limit=40',(select season from league)))#>'{MRData,RaceTable,Races}','[]')) loop
    thu := (r->>'date')::date - ((extract(isodow from (r->>'date')::date)::int + 3) % 7);
    insert into rounds(id,name,lock_at) values ((r->>'round')::int, r->>'raceName', (thu + time '20:00') at time zone 'Europe/Rome')
    on conflict (id) do update set name=excluded.name, lock_at=excluded.lock_at where rounds.lock_at>now();
    n := n+1;
  end loop;
  return n;
end $$;

-- Every run: refresh the calendar, then (re)score races from the last 8 days to catch late penalties.
create function auto_update() returns void language plpgsql security definer set search_path=public,extensions as $$
declare r record;
begin
  perform sync_calendar();
  for r in select id from rounds where lock_at < now() - interval '3 days' and lock_at > now() - interval '12 days' loop
    begin perform score_round(r.id); exception when others then raise warning 'round %: %', r.id, sqlerrm; end;
  end loop;
end $$;

revoke execute on function get_json(text), compute_round(int,int), auto_update() from public, anon, authenticated;
revoke execute on function score_round(int), sync_calendar() from public, anon;
grant execute on function score_round(int), sync_calendar() to authenticated;
select cron.schedule('fanta-f1-auto', '0 7 * * *', 'select public.auto_update()');
