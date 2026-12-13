-- ============================================================================
-- Pop Picker — Classroom Game Hub (Hardened High-Scale Supabase Schema & RPCs)
-- Features:
--   * get_server_time() RPC for sub-second NTP-style Host <-> Student timer sync
--   * Strict host_token hiding (never exposed to anon/authenticated SELECT)
--   * Server-side input sanitization (control & zero-width char stripping, length caps)
--   * Hard room capacity cap (150 students/class) & JSONB payload size cap (32 KB)
--   * Composite indexes on (class_id, joined_at) and (class_id, is_picked)
-- Run once in Supabase Dashboard → SQL Editor (idempotent / safe to re-run).
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. Tables
-- ----------------------------------------------------------------------------
create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (char_length(code) = 6 and code = upper(code)),
  host_token text not null check (char_length(host_token) >= 32),
  status text not null default 'active' check (status in ('active', 'ended')),
  is_locked boolean not null default false,
  active_game text not null default 'dart-wheel' check (active_game in ('dart-wheel', 'balloon-pop', 'sprint-race')),
  current_state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.class_students (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  client_id text not null check (char_length(client_id) between 4 and 64),
  display_name text not null check (char_length(trim(display_name)) between 1 and 32),
  avatar text not null default '🦊' check (char_length(avatar) between 1 and 8),
  is_picked boolean not null default false,
  joined_at timestamptz not null default now(),
  unique (class_id, client_id)
);

-- High-Scale Indexes
create index if not exists classes_status_code_idx on public.classes (status, code);
create index if not exists class_students_class_id_idx on public.class_students (class_id);
create index if not exists class_students_class_joined_idx on public.class_students (class_id, joined_at);
create index if not exists class_students_class_picked_idx on public.class_students (class_id, is_picked);

-- 2. Realtime Replica Identity & Publication
-- ----------------------------------------------------------------------------
alter table public.classes replica identity full;
alter table public.class_students replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'classes'
  ) then
    alter publication supabase_realtime add table public.classes;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'class_students'
  ) then
    alter publication supabase_realtime add table public.class_students;
  end if;
end $$;

-- 3. Row-Level Security & Least-Privilege Column Grants
-- ----------------------------------------------------------------------------
alter table public.classes enable row level security;
alter table public.class_students enable row level security;

revoke all on public.classes from public, anon, authenticated;
revoke all on public.class_students from public, anon, authenticated;

-- NEVER expose host_token to anon/authenticated SELECT!
grant select (id, code, status, is_locked, active_game, current_state, created_at)
  on public.classes to anon, authenticated;
grant select (id, class_id, client_id, display_name, avatar, is_picked, joined_at)
  on public.class_students to anon, authenticated;

drop policy if exists classes_public_select on public.classes;
create policy classes_public_select on public.classes
  for select
  to anon, authenticated
  using (true);

drop policy if exists class_students_public_select on public.class_students;
create policy class_students_public_select on public.class_students
  for select
  to anon, authenticated
  using (
    exists (
      select 1 from public.classes c
      where c.id = class_students.class_id
    )
  );

-- 4. Helper Functions (Server Time & Input Sanitization)
-- ----------------------------------------------------------------------------

-- Read-only server epoch timestamp in milliseconds for NTP-style timer calibration
create or replace function public.get_server_time()
returns bigint
language sql
volatile
set search_path = public, pg_temp
as $$
  select (extract(epoch from clock_timestamp()) * 1000)::bigint;
$$;

-- Strip ASCII control characters, zero-width spoofing chars, and collapse whitespace
create or replace function public.sanitize_classroom_text(p_text text, p_max_len int)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select left(
    trim(
      regexp_replace(
        regexp_replace(
          coalesce(p_text, ''),
          E'[\\x00-\\x1F\\x7F\\u200B-\\u200F\\u202A-\\u202E\\uFEFF]',
          '',
          'g'
        ),
        E'\\s+',
        ' ',
        'g'
      )
    ),
    greatest(1, p_max_len)
  );
$$;

-- Generate a 6-char class code excluding confusing 0/O and 1/I
create or replace function public.generate_class_code()
returns text
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  candidate text;
  i int;
begin
  loop
    candidate := '';
    for i in 1..6 loop
      candidate := candidate || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.classes where code = candidate);
  end loop;
  return candidate;
end;
$$;

-- 5. Audited RPC Functions
-- ----------------------------------------------------------------------------

-- Host creates a new live class room
create or replace function public.create_class(
  p_host_token text,
  p_active_game text default 'dart-wheel',
  p_initial_state jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text;
  v_state jsonb := coalesce(p_initial_state, '{}'::jsonb);
  v_row public.classes%rowtype;
begin
  if p_host_token is null or char_length(trim(p_host_token)) < 32 then
    raise exception 'Invalid host token.';
  end if;
  if octet_length(v_state::text) > 32768 then
    raise exception 'Initial class state payload too large.';
  end if;
  if v_state ? 'className' then
    v_state := jsonb_set(
      v_state,
      '{className}',
      to_jsonb(coalesce(nullif(public.sanitize_classroom_text(v_state->>'className', 60), ''), 'My Class'))
    );
  end if;

  v_code := public.generate_class_code();

  insert into public.classes (code, host_token, active_game, current_state)
  values (
    v_code,
    trim(p_host_token),
    coalesce(nullif(p_active_game, ''), 'dart-wheel'),
    v_state
  )
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'code', v_row.code,
    'status', v_row.status,
    'is_locked', v_row.is_locked,
    'active_game', v_row.active_game,
    'current_state', v_row.current_state,
    'created_at', v_row.created_at
  );
end;
$$;

-- Student joins by 6-char code (capacity-capped at 150, control-char stripped, duplicate-safe)
create or replace function public.join_class_by_code(
  p_code text,
  p_client_id text,
  p_display_name text,
  p_avatar text default '🦊'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_allowed_avatars constant text[] := array[
    '🦊','🐼','🦁','🐸','🦄','🐙','🐝','🦋',
    '🚀','⭐','🍓','🌈','🦖','🐱','🐶','🦉'
  ];
  v_clean_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_clean_client text := public.sanitize_classroom_text(p_client_id, 64);
  v_base_name text := public.sanitize_classroom_text(p_display_name, 26);
  v_final_name text;
  v_suffix int := 2;
  v_clean_avatar text := trim(coalesce(p_avatar, '🦊'));
  v_class public.classes%rowtype;
  v_existing public.class_students%rowtype;
  v_student public.class_students%rowtype;
  v_count int;
begin
  if v_clean_code !~ '^[A-HJ-NP-Z2-9]{6}$' then
    raise exception 'Please enter a valid 6-character class code.';
  end if;
  if char_length(v_base_name) < 1 then
    raise exception 'Please enter your display name.';
  end if;
  if char_length(v_clean_client) < 4 then
    raise exception 'Invalid device session.';
  end if;
  if not (v_clean_avatar = any(v_allowed_avatars)) then
    v_clean_avatar := '🦊';
  end if;

  select * into v_class from public.classes where code = v_clean_code;
  if not found then
    raise exception 'Class code not found. Double-check with your teacher.';
  end if;
  if v_class.status <> 'active' then
    raise exception 'This class has already ended.';
  end if;

  select * into v_existing
  from public.class_students
  where class_id = v_class.id and client_id = v_clean_client;

  if not found then
    if v_class.is_locked then
      raise exception 'This room is currently locked by the teacher.';
    end if;

    -- Hard anti-DoS room capacity cap: 150 concurrent students per class
    select count(*) into v_count from public.class_students where class_id = v_class.id;
    if v_count >= 150 then
      raise exception 'This class room is full (max 150 students).';
    end if;
  end if;

  -- Disambiguate duplicate display names from different students
  v_final_name := v_base_name;
  while exists (
    select 1 from public.class_students
    where class_id = v_class.id
      and client_id <> v_clean_client
      and lower(display_name) = lower(v_final_name)
  ) loop
    v_final_name := left(v_base_name, 26) || ' #' || v_suffix::text;
    v_suffix := v_suffix + 1;
    exit when v_suffix > 150;
  end loop;

  insert into public.class_students (class_id, client_id, display_name, avatar)
  values (v_class.id, v_clean_client, v_final_name, v_clean_avatar)
  on conflict (class_id, client_id)
  do update set
    display_name = excluded.display_name,
    avatar = excluded.avatar
  returning * into v_student;

  return jsonb_build_object(
    'class', jsonb_build_object(
      'id', v_class.id,
      'code', v_class.code,
      'status', v_class.status,
      'is_locked', v_class.is_locked,
      'active_game', v_class.active_game,
      'current_state', v_class.current_state,
      'created_at', v_class.created_at
    ),
    'student', jsonb_build_object(
      'id', v_student.id,
      'class_id', v_student.class_id,
      'client_id', v_student.client_id,
      'display_name', v_student.display_name,
      'avatar', v_student.avatar,
      'is_picked', v_student.is_picked,
      'joined_at', v_student.joined_at
    )
  );
end;
$$;

-- Host verifies ownership & updates class settings / authoritative state
create or replace function public.host_update_class(
  p_class_id uuid,
  p_host_token text,
  p_is_locked boolean default null,
  p_active_game text default null,
  p_status text default null,
  p_current_state jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.classes%rowtype;
begin
  if p_current_state is not null and octet_length(p_current_state::text) > 32768 then
    raise exception 'State payload too large.';
  end if;

  update public.classes
  set
    is_locked = coalesce(p_is_locked, is_locked),
    active_game = coalesce(p_active_game, active_game),
    status = coalesce(p_status, status),
    current_state = coalesce(p_current_state, current_state)
  where id = p_class_id
    and host_token = p_host_token
  returning * into v_row;

  if not found then
    raise exception 'Unauthorized host action or class not found.';
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'code', v_row.code,
    'status', v_row.status,
    'is_locked', v_row.is_locked,
    'active_game', v_row.active_game,
    'current_state', v_row.current_state
  );
end;
$$;

-- Host adds manual fallback student(s) (respects 150-student room cap)
create or replace function public.host_add_students(
  p_class_id uuid,
  p_host_token text,
  p_students jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_item jsonb;
  v_added jsonb := '[]'::jsonb;
  v_row public.class_students%rowtype;
  v_clean_name text;
  v_count int;
begin
  if not exists (
    select 1 from public.classes
    where id = p_class_id and host_token = p_host_token and status = 'active'
  ) then
    raise exception 'Unauthorized host action or class ended.';
  end if;

  select count(*) into v_count from public.class_students where class_id = p_class_id;

  for v_item in select * from jsonb_array_elements(coalesce(p_students, '[]'::jsonb))
  loop
    exit when v_count >= 150;
    v_clean_name := public.sanitize_classroom_text(v_item->>'display_name', 32);
    continue when char_length(v_clean_name) < 1;

    insert into public.class_students (class_id, client_id, display_name, avatar)
    values (
      p_class_id,
      coalesce(nullif(public.sanitize_classroom_text(v_item->>'client_id', 64), ''), 'manual_' || gen_random_uuid()::text),
      v_clean_name,
      left(coalesce(nullif(trim(v_item->>'avatar'), ''), '🦊'), 8)
    )
    on conflict (class_id, client_id) do nothing
    returning * into v_row;

    if v_row.id is not null then
      v_count := v_count + 1;
      v_added := v_added || jsonb_build_object(
        'id', v_row.id,
        'class_id', v_row.class_id,
        'client_id', v_row.client_id,
        'display_name', v_row.display_name,
        'avatar', v_row.avatar,
        'is_picked', v_row.is_picked,
        'joined_at', v_row.joined_at
      );
    end if;
  end loop;

  return v_added;
end;
$$;

-- Host kicks/removes a student
create or replace function public.host_kick_student(
  p_class_id uuid,
  p_host_token text,
  p_student_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from public.classes where id = p_class_id and host_token = p_host_token
  ) then
    raise exception 'Unauthorized host action.';
  end if;

  delete from public.class_students
  where id = p_student_id and class_id = p_class_id;

  return true;
end;
$$;

-- Host marks a student picked/unpicked
create or replace function public.host_set_student_picked(
  p_class_id uuid,
  p_host_token text,
  p_student_id uuid,
  p_is_picked boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from public.classes where id = p_class_id and host_token = p_host_token
  ) then
    raise exception 'Unauthorized host action.';
  end if;

  update public.class_students
  set is_picked = p_is_picked
  where id = p_student_id and class_id = p_class_id;

  return true;
end;
$$;

-- Host resets picked pool for all students in class
create or replace function public.host_reset_pool(
  p_class_id uuid,
  p_host_token text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from public.classes where id = p_class_id and host_token = p_host_token
  ) then
    raise exception 'Unauthorized host action.';
  end if;

  update public.class_students
  set is_picked = false
  where class_id = p_class_id;

  return true;
end;
$$;

-- Student leaves cleanly
create or replace function public.student_leave_class(
  p_class_id uuid,
  p_client_id text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.class_students
  where class_id = p_class_id and client_id = public.sanitize_classroom_text(p_client_id, 64);
  return true;
end;
$$;

-- Explicit EXECUTE grants
revoke all on function public.generate_class_code() from public;
revoke all on function public.sanitize_classroom_text(text, int) from public;
revoke all on function public.get_server_time() from public;
revoke all on function public.create_class(text, text, jsonb) from public;
revoke all on function public.join_class_by_code(text, text, text, text) from public;
revoke all on function public.host_update_class(uuid, text, boolean, text, text, jsonb) from public;
revoke all on function public.host_add_students(uuid, text, jsonb) from public;
revoke all on function public.host_kick_student(uuid, text, uuid) from public;
revoke all on function public.host_set_student_picked(uuid, text, uuid, boolean) from public;
revoke all on function public.host_reset_pool(uuid, text) from public;
revoke all on function public.student_leave_class(uuid, text) from public;

grant execute on function public.get_server_time() to anon, authenticated;
grant execute on function public.create_class(text, text, jsonb) to anon, authenticated;
grant execute on function public.join_class_by_code(text, text, text, text) to anon, authenticated;
grant execute on function public.host_update_class(uuid, text, boolean, text, text, jsonb) to anon, authenticated;
grant execute on function public.host_add_students(uuid, text, jsonb) to anon, authenticated;
grant execute on function public.host_kick_student(uuid, text, uuid) to anon, authenticated;
grant execute on function public.host_set_student_picked(uuid, text, uuid, boolean) to anon, authenticated;
grant execute on function public.host_reset_pool(uuid, text) to anon, authenticated;
grant execute on function public.student_leave_class(uuid, text) to anon, authenticated;
