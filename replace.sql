-- Points for every driver in one Grand Prix, following the Fanta F1 rulebook. Writes nothing.
create or replace function compute_round(yr int, rnd int) returns table(driver text, points numeric, detail text)
language plpgsql set search_path=public,extensions as $$
#variable_conflict use_column
declare
  base text := format('https://api.jolpi.ca/ergast/f1/%s/%s/',yr,rnd);
  race jsonb; res jsonb; quali jsonb; sprint jsonb; rc jsonb := '[]';
  sk text; x jsonb; m text[]; code text; num text; grid int; pos int; qpos int; last int;
  pts numeric; d text; retired boolean; dsq boolean; secs int; gp numeric[] := array[25,18,15,12,10,8,6,4,2,1];
begin
  race := get_json(base||'results.json?limit=40')#>'{MRData,RaceTable,Races,0}';
  if race is null then return; end if;
  res := race->'Results';
  quali := coalesce(get_json(base||'qualifying.json?limit=40')#>'{MRData,RaceTable,Races,0,QualifyingResults}','[]');
  sprint := coalesce(get_json(base||'sprint.json?limit=40')#>'{MRData,RaceTable,Races,0,SprintResults}','[]');
  if jsonb_array_length(quali)=0 then return; end if;
  -- penalties (fastest pit stop is added by hand: free timing data did not match the official award)
  select s->>'session_key' into sk from jsonb_array_elements(get_json(format('https://api.openf1.org/v1/sessions?year=%s&session_name=Race',yr))) s
    where abs((left(s->>'date_start',10))::date - (race->>'date')::date) <= 1 limit 1;
  if sk is null then raise exception 'No timing data yet for round %', rnd; end if;
  rc := get_json('https://api.openf1.org/v1/race_control?session_key='||sk);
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

