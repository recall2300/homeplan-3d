-- HomePlan 3D 실시간 공유: Supabase SQL Editor에 통째로 붙여넣고 Run (여러 번 실행해도 안전)
-- 표는 공개 키로 직접 접근할 수 없고, 아래 함수만 공개된다 → 공유 키를 아는 사람만 읽고 쓸 수 있음.

create table if not exists public.homes (
  key text primary key check (char_length(key) between 20 and 64),
  rev integer not null check (rev >= 1),
  by text not null,
  at timestamptz not null default now(),
  project text not null check (char_length(project) < 2000000)
);

create table if not exists public.home_history (
  key text not null,
  rev integer not null,
  by text not null,
  at timestamptz not null default now(),
  project text not null,
  primary key (key, rev)
);

alter table public.homes enable row level security;
alter table public.home_history enable row level security;
revoke all on public.homes, public.home_history from anon, authenticated;

-- 현재 도면 (없으면 null)
create or replace function public.home_get(p_key text)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('rev', rev, 'by', by, 'at', at, 'project', project)
  from homes where key = p_key and char_length(p_key) >= 20;
$$;

-- 저장: p_rev 가 (현재 rev + 1) 일 때만. 아니면 {ok:false, rev:현재}
create or replace function public.home_put(p_key text, p_rev integer, p_by text, p_project text)
returns json language plpgsql security definer set search_path = public as $$
declare cur integer;
begin
  if char_length(p_key) < 20 or char_length(p_key) > 64 or char_length(p_project) >= 2000000 or char_length(p_by) > 64 then
    raise exception 'invalid input';
  end if;
  select rev into cur from homes where key = p_key for update;
  if cur is null then
    if p_rev <> 1 then return json_build_object('ok', false, 'rev', 0); end if;
    insert into homes(key, rev, by, project) values (p_key, 1, p_by, p_project)
      on conflict (key) do nothing;
    if not found then return json_build_object('ok', false, 'rev', 1); end if;
  elsif p_rev <> cur + 1 then
    return json_build_object('ok', false, 'rev', cur);
  else
    update homes set rev = p_rev, by = p_by, at = now(), project = p_project where key = p_key;
  end if;
  insert into home_history(key, rev, by, project) values (p_key, p_rev, p_by, p_project)
    on conflict do nothing;
  -- 이력은 최근 300판만 보관
  delete from home_history where key = p_key and rev <= p_rev - 300;
  return json_build_object('ok', true, 'rev', p_rev);
end $$;

-- 변경 이력 목록 (최근 100개)
create or replace function public.home_history_list(p_key text)
returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(t order by t.rev desc), '[]'::json) from (
    select rev, by, at from home_history
    where key = p_key and char_length(p_key) >= 20
    order by rev desc limit 100
  ) t;
$$;

-- 특정 판 내용
create or replace function public.home_history_get(p_key text, p_rev integer)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('rev', rev, 'by', by, 'at', at, 'project', project)
  from home_history where key = p_key and rev = p_rev and char_length(p_key) >= 20;
$$;

revoke all on function public.home_get(text), public.home_put(text, integer, text, text),
  public.home_history_list(text), public.home_history_get(text, integer) from public;
grant execute on function public.home_get(text), public.home_put(text, integer, text, text),
  public.home_history_list(text), public.home_history_get(text, integer) to anon, authenticated;
