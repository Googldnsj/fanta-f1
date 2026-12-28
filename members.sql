-- Which email belongs to which team. Only the admin can see or change it.
create table members(team_id int primary key references teams, email text not null unique check(email=lower(email)));
alter table members enable row level security;
create policy admin on members for all to authenticated using (is_admin()) with check (is_admin());
grant select on members to authenticated;

-- Called at sign-in: puts the person on the team registered to their email.
create function join_my_team() returns void language plpgsql security definer set search_path=public as $$
declare t int;
begin
  select team_id into t from members where email=lower(auth.jwt()->>'email');
  update teams set user_id=null where user_id=auth.uid() and id is distinct from t;
  if t is not null then update teams set user_id=auth.uid() where id=t; end if;
end $$;

create function set_member(team int, mail text) returns text language plpgsql security definer set search_path=public as $$
declare e text := lower(trim(coalesce(mail,'')));
begin
  if not coalesce(is_admin(),false) then raise exception 'Admin only'; end if;
  if e<>'' and exists(select 1 from members where email=e and team_id<>team) then raise exception 'That email is already on another team'; end if;
  delete from members where team_id=team;
  update teams set user_id=null where id=team;
  if e<>'' then insert into members values(team,e); end if;
  return 'Saved';
end $$;

revoke execute on function join_my_team(), set_member(int,text), claim_team(int,text) from public, anon, authenticated;
grant execute on function join_my_team(), set_member(int,text) to authenticated;
insert into members values (2,'googldnsj@gmail.com');
