-- Server-owned search weights, legacy account assignments and library retention.
begin;

create table if not exists public.novi_search_profiles (
 server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
 id text not null check (id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'),
 name text not null check (length(btrim(name)) between 1 and 120),
 quality integer not null check (quality between 0 and 100),
 efficient_size integer not null check (efficient_size between 0 and 100),
 version integer not null default 1 check (version > 0),
 built_in boolean not null default false,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 primary key (server_id,id)
);
-- Supabase account metadata is primary; these assignments only preserve legacy fallback.
-- Account IDs may be older non-UUID IDs and are always scoped to a server.
create table if not exists public.novi_user_search_profiles (
 server_id text not null, user_id text not null check (length(btrim(user_id)) between 1 and 200),
 profile_id text not null, updated_at timestamptz not null default now(),
 primary key (server_id,user_id),
 foreign key (server_id,profile_id) references public.novi_search_profiles(server_id,id)
);

create or replace function public.novi_valid_retention_record(r jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare item jsonb; k text; n numeric;
begin
 if r is null or jsonb_typeof(r) <> 'object' or octet_length(r::text)>262144 then return false; end if;
 if not (r ?& array['tvdbId','mediaType','scope','seasonNumber','keep','title','year','imdbId','isAnime','episodeMap']) then return false; end if;
 if jsonb_typeof(r->'tvdbId') is distinct from 'number' then return false; end if;
 n := (r->>'tvdbId')::numeric;
 if n<>trunc(n) or n<1 or n>9007199254740991 then return false; end if;
 if jsonb_typeof(r->'mediaType') is distinct from 'string' or r->>'mediaType' not in ('movie','series')
 or jsonb_typeof(r->'scope') is distinct from 'string' or r->>'scope' not in ('title','season') then return false; end if;
 if r->>'scope'='season' then
  if r->>'mediaType'<>'series' or jsonb_typeof(r->'seasonNumber') is distinct from 'number' then return false; end if;
  n:=(r->>'seasonNumber')::numeric;
  if n<>trunc(n) or n<0 or n>2147483647 then return false; end if;
 elsif jsonb_typeof(r->'seasonNumber') is distinct from 'null' then return false;
 end if;
 if jsonb_typeof(r->'keep') is distinct from 'boolean' or jsonb_typeof(r->'isAnime') is distinct from 'boolean'
 or jsonb_typeof(r->'title') is distinct from 'string' or length(btrim(r->>'title')) not between 1 and 240 then return false; end if;
 if r->>'year' is not null and (jsonb_typeof(r->'year')<>'string' or length(r->>'year')>10) then return false; end if;
 if r->>'imdbId' is not null and (jsonb_typeof(r->'imdbId')<>'string' or r->>'imdbId' !~ '^tt[0-9]{7,10}$') then return false; end if;
 if jsonb_typeof(r->'episodeMap') is distinct from 'array' or jsonb_array_length(r->'episodeMap')>10000 then return false; end if;
 for item in select value from jsonb_array_elements(r->'episodeMap') loop
  if jsonb_typeof(item) <> 'object' then return false; end if;
  foreach k in array array['episodeNumber','absoluteNumber'] loop
   if jsonb_typeof(item->k) is distinct from 'number' then return false; end if;
   n:=(item->>k)::numeric;
   if n<>trunc(n) or n<0 or n>9007199254740991 then return false; end if;
  end loop;
 end loop;
 return true;
exception when others then return false;
end; $$;

create table if not exists public.novi_retention_policies (
 server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
 id text not null default gen_random_uuid()::text check (length(id) between 1 and 100),
 tvdb_id bigint not null, media_type text not null, scope text not null, season_number integer,
 record jsonb not null check (public.novi_valid_retention_record(record)),
 created_by text not null check (length(btrim(created_by)) between 1 and 200),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 primary key (server_id,id),
 check (tvdb_id=(record->>'tvdbId')::bigint and media_type=record->>'mediaType' and scope=record->>'scope'
 and season_number is not distinct from (record->>'seasonNumber')::integer)
);
-- Null is a single title policy, rather than PostgreSQL's usual distinct NULLs.
create unique index if not exists novi_retention_policy_target on public.novi_retention_policies(server_id,tvdb_id,media_type,scope,coalesce(season_number,-1));

do $$ declare tbl text; begin
 foreach tbl in array array['novi_search_profiles','novi_user_search_profiles','novi_retention_policies'] loop
  execute format('alter table public.%I enable row level security',tbl);
  execute format('revoke all on table public.%I from public,anon,authenticated',tbl);
  execute format('grant select,insert,update,delete on table public.%I to service_role',tbl);
 end loop;
end; $$;

create or replace function public.novi_seed_search_profiles(p_server_id text)
returns void language plpgsql security invoker set search_path='' as $$
begin
 insert into public.novi_search_profiles(server_id,id,name,quality,efficient_size,built_in) values
 (p_server_id,'compact','Compact',45,90,true),(p_server_id,'balanced','Balanced',70,60,true),(p_server_id,'cinema','Cinema',95,25,true)
 on conflict(server_id,id) do nothing;
end; $$;

create or replace function public.novi_list_search_profiles(p_server_id text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 perform public.novi_seed_search_profiles(p_server_id);
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'quality',quality,'efficientSize',efficient_size,'version',version,'builtIn',built_in)
 order by case id when 'compact' then 1 when 'balanced' then 2 when 'cinema' then 3 else 4 end,name,id),'[]'::jsonb) into result
 from public.novi_search_profiles where server_id=p_server_id;
 return result;
end; $$;

create or replace function public.novi_update_search_profiles(p_server_id text,p_changes jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r jsonb; k text;
begin
 if p_changes is null or jsonb_typeof(p_changes)<>'array' or jsonb_array_length(p_changes)>100 or octet_length(p_changes::text)>65536 then raise exception 'Invalid search profile batch' using errcode='22023'; end if;
 if (select count(*)<>count(distinct value->>'id') from jsonb_array_elements(p_changes)) then raise exception 'Duplicate profile changes' using errcode='22023'; end if;
 perform public.novi_seed_search_profiles(p_server_id);
 -- Validation and all writes are in one transaction; any missing profile rolls back the batch.
 for r in select value from jsonb_array_elements(p_changes) loop
  if jsonb_typeof(r)<>'object' or jsonb_typeof(r->'id') is distinct from 'string' or r->>'id' !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$' then raise exception 'Invalid search profile' using errcode='22023'; end if;
  foreach k in array array['quality','efficientSize'] loop
   if jsonb_typeof(r->k) is distinct from 'number' then raise exception 'Invalid search weight' using errcode='22023'; end if;
   if (r->>k)::numeric not between 0 and 100 then raise exception 'Invalid search weight' using errcode='22023'; end if;
  end loop;
  update public.novi_search_profiles set quality=round((r->>'quality')::numeric)::integer,
   efficient_size=round((r->>'efficientSize')::numeric)::integer,version=version+1,updated_at=now()
   where server_id=p_server_id and id=r->>'id';
  if not found then raise exception 'Search profile not found' using errcode='P0002'; end if;
 end loop;
 return public.novi_list_search_profiles(p_server_id);
exception
 when no_data_found then return jsonb_build_object('error','search_profile_not_found');
 when invalid_parameter_value then return jsonb_build_object('error','invalid_search_profile');
end; $$;

create or replace function public.novi_list_search_assignments(p_server_id text)
returns jsonb language sql security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('userId',user_id,'profileId',profile_id) order by user_id),'[]'::jsonb)
 from public.novi_user_search_profiles where server_id=p_server_id
$$;
create or replace function public.novi_assign_search_profile(p_server_id text,p_user_id text,p_profile_id text)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
 if p_user_id is null or length(btrim(p_user_id)) not between 1 and 200 then raise exception 'Invalid account assignment' using errcode='22023'; end if;
 perform public.novi_seed_search_profiles(p_server_id);
 perform 1 from public.novi_search_profiles where server_id=p_server_id and id=p_profile_id;
 if not found then raise exception 'Search profile not found' using errcode='P0002'; end if;
 insert into public.novi_user_search_profiles(server_id,user_id,profile_id) values(p_server_id,p_user_id,p_profile_id)
 on conflict(server_id,user_id) do update set profile_id=excluded.profile_id,updated_at=now();
 return jsonb_build_object('userId',p_user_id,'profileId',p_profile_id);
exception
 when no_data_found then return jsonb_build_object('error','search_profile_not_found');
 when invalid_parameter_value then return jsonb_build_object('error','invalid_search_profile');
end; $$;
create or replace function public.novi_resolve_search_profile(p_server_id text,p_user_id text default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare profiles jsonb; chosen text;
begin
 profiles:=public.novi_list_search_profiles(p_server_id);
 select profile_id into chosen from public.novi_user_search_profiles where server_id=p_server_id and user_id=p_user_id;
 return (select value from jsonb_array_elements(profiles) where value->>'id'=coalesce(chosen,'balanced'));
end; $$;

create or replace function public.novi_list_retention_policies(p_server_id text,p_tvdb_id bigint default null,p_media_type text default null,p_kept_only boolean default false)
returns jsonb language sql security invoker set search_path='' as $$
 select coalesce(jsonb_agg(record || jsonb_build_object('id',id) order by tvdb_id,media_type,scope,season_number),'[]'::jsonb)
 from public.novi_retention_policies where server_id=p_server_id and (p_tvdb_id is null or tvdb_id=p_tvdb_id)
 and (p_media_type is null or media_type=p_media_type) and (not p_kept_only or (record->>'keep')::boolean)
$$;
create or replace function public.novi_set_retention_policy(p_server_id text,p_record jsonb,p_actor_id text,p_insert_only boolean default false)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 if not public.novi_valid_retention_record(p_record) or p_insert_only is null
 or p_actor_id is null or length(btrim(p_actor_id)) not between 1 and 200 then raise exception 'Invalid retention policy' using errcode='22023'; end if;
 insert into public.novi_retention_policies(server_id,tvdb_id,media_type,scope,season_number,record,created_by)
 values(p_server_id,(p_record->>'tvdbId')::bigint,p_record->>'mediaType',p_record->>'scope',(p_record->>'seasonNumber')::integer,p_record-'id',p_actor_id)
 on conflict(server_id,tvdb_id,media_type,scope,(coalesce(season_number,-1))) do update
 set record=excluded.record,created_by=excluded.created_by,updated_at=now() where not p_insert_only;
 select record || jsonb_build_object('id',id) into result from public.novi_retention_policies
 where server_id=p_server_id and tvdb_id=(p_record->>'tvdbId')::bigint and media_type=p_record->>'mediaType'
 and scope=p_record->>'scope' and season_number is not distinct from (p_record->>'seasonNumber')::integer;
 return result;
exception when invalid_parameter_value then return jsonb_build_object('error','invalid_retention');
end; $$;

-- Import before first read to preserve existing weights. Re-running never overwrites cloud changes.
create or replace function public.novi_import_search_profiles(p_server_id text,p_records jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare r jsonb; total integer:=0; affected integer; k text;
begin
 if p_records is null or jsonb_typeof(p_records)<>'array' or jsonb_array_length(p_records)>100 or octet_length(p_records::text)>65536 then raise exception 'Invalid profile import'; end if;
 for r in select value from jsonb_array_elements(p_records) loop
  if jsonb_typeof(r)<>'object' or jsonb_typeof(r->'id') is distinct from 'string' or jsonb_typeof(r->'name') is distinct from 'string'
  or jsonb_typeof(r->'builtIn') is distinct from 'boolean' or jsonb_typeof(r->'version') is distinct from 'number'
  or (r->>'version')::numeric<>trunc((r->>'version')::numeric) then raise exception 'Invalid profile import record'; end if;
  foreach k in array array['quality','efficientSize'] loop
   if jsonb_typeof(r->k) is distinct from 'number' or (r->>k)::numeric not between 0 and 100 then raise exception 'Invalid import weight'; end if;
  end loop;
  insert into public.novi_search_profiles(server_id,id,name,quality,efficient_size,version,built_in)
  values(p_server_id,r->>'id',r->>'name',round((r->>'quality')::numeric)::integer,round((r->>'efficientSize')::numeric)::integer,(r->>'version')::integer,(r->>'builtIn')::boolean)
  on conflict(server_id,id) do nothing;
  get diagnostics affected=row_count; total:=total+affected;
 end loop;
 return total;
end; $$;
create or replace function public.novi_import_retention_policies(p_server_id text,p_records jsonb,p_actor_id text)
returns integer language plpgsql security invoker set search_path='' as $$
declare r jsonb; result jsonb; total integer:=0;
begin
 if p_records is null or jsonb_typeof(p_records)<>'array' or jsonb_array_length(p_records)>500 then raise exception 'Invalid retention import'; end if;
 for r in select value from jsonb_array_elements(p_records) loop
  result:=public.novi_set_retention_policy(p_server_id,r,p_actor_id,true);
  if result ? 'error' then raise exception 'Invalid retention import record'; end if;
  total:=total+1;
 end loop;
 return total;
end; $$;

revoke all on function public.novi_valid_retention_record(jsonb),public.novi_seed_search_profiles(text),public.novi_list_search_profiles(text),public.novi_update_search_profiles(text,jsonb),public.novi_list_search_assignments(text),public.novi_assign_search_profile(text,text,text),public.novi_resolve_search_profile(text,text),public.novi_list_retention_policies(text,bigint,text,boolean),public.novi_set_retention_policy(text,jsonb,text,boolean),public.novi_import_search_profiles(text,jsonb),public.novi_import_retention_policies(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.novi_valid_retention_record(jsonb),public.novi_seed_search_profiles(text),public.novi_list_search_profiles(text),public.novi_update_search_profiles(text,jsonb),public.novi_list_search_assignments(text),public.novi_assign_search_profile(text,text,text),public.novi_resolve_search_profile(text,text),public.novi_list_retention_policies(text,bigint,text,boolean),public.novi_set_retention_policy(text,jsonb,text,boolean),public.novi_import_search_profiles(text,jsonb),public.novi_import_retention_policies(text,jsonb,text) to service_role;
commit;
