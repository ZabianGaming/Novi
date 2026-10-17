-- Canonical source identities and probe facts. Media bytes and asset inventory remain local.
begin;
create table if not exists public.novi_media_sources (
 server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
 id text not null check (id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
 item_id text not null,
 provider text not null check(provider in ('local','torbox','r2')),
 provider_key text not null check(length(provider_key) between 1 and 2048),
 protocol text not null check(protocol in ('file','https','r2')),
 display_name text not null check(length(display_name)<=4096),
 container text, size bigint check(size>=0), duration_seconds double precision check(duration_seconds>=0 and duration_seconds<'Infinity'::double precision),
 overall_bit_rate bigint check(overall_bit_rate>=0),
 seekable boolean not null default true, requires_opening boolean not null default false,
 supports_range boolean not null default true, available boolean not null default true,
 fingerprint text not null check(length(fingerprint)<=4096), probe_version integer not null default 1 check(probe_version>=1),
 last_probed_at timestamptz, last_error text check(length(last_error)<=500),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 primary key(server_id,id),
 unique(server_id,provider,provider_key),
 foreign key(server_id,item_id) references public.novi_catalog_items(server_id,id) on delete cascade
);
create index if not exists novi_sources_item_available on public.novi_media_sources(server_id,item_id,available);
create table if not exists public.novi_media_streams (
 server_id text not null, id text not null check(length(id) between 1 and 256), source_id text not null,
 stream_index integer not null check(stream_index>=0), codec_type text not null check(codec_type in ('video','audio','subtitle','attachment','data')),
 codec_name text not null, profile text, level integer, bit_rate bigint, sample_rate integer, channels integer, channel_layout text,
 width integer, height integer, pixel_format text, frame_rate double precision, color_transfer text, language text, title text,
 disposition_default boolean not null default false, disposition_forced boolean not null default false, disposition_hearing_impaired boolean not null default false,
 bit_depth integer, color_primaries text, color_space text, chroma_location text, field_order text, sample_aspect_ratio text, codec_tag text,
 is_attachment boolean not null default false, raw_disposition_json text,
 primary key(server_id,id),
 unique(server_id,source_id,stream_index),
 foreign key(server_id,source_id) references public.novi_media_sources(server_id,id) on delete cascade
);
create index if not exists novi_streams_source on public.novi_media_streams(server_id,source_id,stream_index);
alter table public.novi_media_sources enable row level security;
alter table public.novi_media_streams enable row level security;
revoke all on public.novi_media_sources,public.novi_media_streams from public,anon,authenticated;
grant select,insert,update,delete on public.novi_media_sources,public.novi_media_streams to service_role;
create or replace function public.novi_upsert_sources(p_server_id text,p_sources jsonb,p_streams jsonb default null)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare entry jsonb; existing jsonb; source_row public.novi_media_sources; stream_row public.novi_media_streams;
begin
 if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' then raise exception 'Invalid server ID'; end if;
 if p_sources is null or jsonb_typeof(p_sources)<>'array' or jsonb_array_length(p_sources)>500 or octet_length(p_sources::text)>8388608 then raise exception 'Invalid sources'; end if;
 if p_streams is not null and (jsonb_typeof(p_streams)<>'array' or jsonb_array_length(p_streams)>20000 or octet_length(p_streams::text)>8388608) then raise exception 'Invalid streams'; end if;
 for entry in select value from jsonb_array_elements(p_sources) loop
  if jsonb_typeof(entry)<>'object' or (entry ? 'server_id' and entry->>'server_id'<>p_server_id) then raise exception 'Invalid source scope'; end if;
  select to_jsonb(s) into existing from public.novi_media_sources s where s.server_id=p_server_id and s.id=entry->>'id' for update;
  source_row := jsonb_populate_record(null::public.novi_media_sources,
   jsonb_build_object('seekable',true,'requires_opening',false,'supports_range',true,'available',true,'probe_version',1,'created_at',now())
   ||coalesce(existing,'{}'::jsonb)||entry||jsonb_build_object('server_id',p_server_id,'updated_at',now()));
  insert into public.novi_media_sources select source_row.* on conflict(server_id,id) do update set item_id=excluded.item_id, provider=excluded.provider, provider_key=excluded.provider_key, protocol=excluded.protocol, display_name=excluded.display_name, container=excluded.container, size=excluded.size, duration_seconds=excluded.duration_seconds, overall_bit_rate=excluded.overall_bit_rate, seekable=excluded.seekable, requires_opening=excluded.requires_opening, supports_range=excluded.supports_range, available=excluded.available, fingerprint=excluded.fingerprint, probe_version=excluded.probe_version, last_probed_at=excluded.last_probed_at, last_error=excluded.last_error, updated_at=excluded.updated_at;
 end loop;
 if p_streams is not null then
  if exists(select 1 from jsonb_array_elements(p_streams) s where jsonb_typeof(s)<>'object'
   or (s ? 'server_id' and s->>'server_id'<>p_server_id)
   or not exists(select 1 from jsonb_array_elements(p_sources) p where p->>'id'=s->>'source_id')) then raise exception 'Invalid stream scope'; end if;
  delete from public.novi_media_streams where server_id=p_server_id and source_id in(select value->>'id' from jsonb_array_elements(p_sources));
  for entry in select value from jsonb_array_elements(p_streams) loop
   stream_row:=jsonb_populate_record(null::public.novi_media_streams,jsonb_build_object('disposition_default',false,'disposition_forced',false,'disposition_hearing_impaired',false,'is_attachment',false)||entry||jsonb_build_object('server_id',p_server_id));
   insert into public.novi_media_streams select stream_row.*;
  end loop;
 end if;
end;
$$;
revoke all on function public.novi_upsert_sources(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.novi_upsert_sources(text,jsonb,jsonb) to service_role;
commit;
