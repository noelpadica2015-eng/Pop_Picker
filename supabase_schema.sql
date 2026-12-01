-- ============================================================================
-- Pop Picker — Supabase PostgreSQL Schema, RLS Policies, RPCs & Realtime Setup
-- Run this entire script in the Supabase SQL Editor (https://supabase.com/dashboard)
-- ============================================================================

-- 0. Extensions
create extension if not exists pgcrypto;

-- ============================================================================
-- 1. Tables
-- ============================================================================

-- User profiles (linked 1:1 with Supabase Auth users)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  role text check (role in ('teacher', 'student')),
  updated_at timestamptz not null default now()
);

-- Live classroom rooms hosted by a teacher
create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z2-9]{6}$'),
  name text not null default 'Pop Picker Class',
  teacher_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'lobby' check (status in ('lobby', 'active', 'ended')),
  is_locked boolean not null default false,
  current_state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_classes_teacher_status on public.classes (teacher_id, status);
create index if not exists idx_classes_code on public.classes (code);

-- Joined students & optional teacher-added guest students (user_id is NULL for guests)
create table if not exists public.class_students (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  user_id uuid references auth.users (id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 1 and 40),
  is_picked boolean not null default false,
  joined_at timestamptz not null default now(),
  constraint class_students_class_user_unique unique (class_id, user_id)
);

create index if not exists idx_class_students_class_id on public.class_students (class_id, joined_at);
create index if not exists idx_class_students_user_id on public.class_students (user_id);

-- ============================================================================
-- 2. Auto-populate profile on Google OAuth sign-up
-- ============================================================================

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, updated_at)
  values (
    new.id,
    new.email,
    coalesce(
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      split_part(coalesce(new.email, ''), '@', 1)
    ),
    now()
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(public.profiles.full_name, excluded.full_name),
        updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================================
-- 3. Non-recursive SECURITY DEFINER RLS helper functions
-- ============================================================================

create or replace function public.is_class_teacher(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.classes c
    where c.id = p_class_id
      and c.teacher_id = auth.uid()
  );
$$;

create or replace function public.is_class_member(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.class_students cs
    where cs.class_id = p_class_id
      and cs.user_id = auth.uid()
  );
$$;

create or replace function public.is_class_joinable(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.classes c
    where c.id = p_class_id
      and c.status in ('lobby', 'active')
      and c.is_locked = false
  );
$$;

grant execute on function public.is_class_teacher(uuid) to authenticated;
grant execute on function public.is_class_member(uuid) to authenticated;
grant execute on function public.is_class_joinable(uuid) to authenticated;

-- ============================================================================
-- 4. Row Level Security (RLS)
-- ============================================================================

alter table public.profiles enable row level security;
alter table public.classes enable row level security;
alter table public.class_students enable row level security;

-- ---- profiles ----
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles
  for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- ---- classes ----
-- Teachers can read their own classes; students can ONLY read classes they have joined.
drop policy if exists "classes_select_teacher_or_member" on public.classes;
create policy "classes_select_teacher_or_member"
  on public.classes
  for select
  to authenticated
  using (auth.uid() = teacher_id or public.is_class_member(id));

drop policy if exists "classes_insert_teacher" on public.classes;
create policy "classes_insert_teacher"
  on public.classes
  for insert
  to authenticated
  with check (auth.uid() = teacher_id);

drop policy if exists "classes_update_teacher" on public.classes;
create policy "classes_update_teacher"
  on public.classes
  for update
  to authenticated
  using (auth.uid() = teacher_id)
  with check (auth.uid() = teacher_id);

drop policy if exists "classes_delete_teacher" on public.classes;
create policy "classes_delete_teacher"
  on public.classes
  for delete
  to authenticated
  using (auth.uid() = teacher_id);

-- ---- class_students ----
-- Teachers can view their class roster; joined students can view their own joined class roster.
drop policy if exists "class_students_select_scope" on public.class_students;
create policy "class_students_select_scope"
  on public.class_students
  for select
  to authenticated
  using (
    user_id = auth.uid()
    or public.is_class_teacher(class_id)
    or public.is_class_member(class_id)
  );

-- Students can insert ONLY their own row into an open, unlocked class.
-- Teachers can insert guest students (user_id IS NULL) into their own class.
drop policy if exists "class_students_insert_self_or_guest" on public.class_students;
create policy "class_students_insert_self_or_guest"
  on public.class_students
  for insert
  to authenticated
  with check (
    (
      user_id = auth.uid()
      and is_picked = false
      and public.is_class_joinable(class_id)
    )
    or (
      user_id is null
      and public.is_class_teacher(class_id)
    )
  );

-- Only the teacher of a class can update student rows (e.g. marking is_picked / resetting pool).
drop policy if exists "class_students_update_teacher" on public.class_students;
create policy "class_students_update_teacher"
  on public.class_students
  for update
  to authenticated
  using (public.is_class_teacher(class_id))
  with check (public.is_class_teacher(class_id));

-- Teachers can kick any student in their class; students can leave by deleting their own row.
drop policy if exists "class_students_delete_teacher_or_self" on public.class_students;
create policy "class_students_delete_teacher_or_self"
  on public.class_students
  for delete
  to authenticated
  using (
    public.is_class_teacher(class_id)
    or user_id = auth.uid()
  );

-- ============================================================================
-- 5. Secure RPC Functions
-- ============================================================================

-- Validate class code, enforce lock/status rules, prevent duplicates, and join cleanly.
create or replace function public.join_class_by_code(
  p_code text,
  p_display_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(trim(coalesce(p_code, '')));
  v_name text := trim(coalesce(p_display_name, ''));
  v_class public.classes%rowtype;
  v_member public.class_students%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Please sign in with Google first.');
  end if;

  if char_length(v_code) <> 6 then
    return jsonb_build_object('ok', false, 'error', 'Enter a valid 6-character class code.');
  end if;

  if char_length(v_name) < 1 or char_length(v_name) > 40 then
    return jsonb_build_object('ok', false, 'error', 'Display name must be between 1 and 40 characters.');
  end if;

  select *
  into v_class
  from public.classes
  where code = v_code
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Class code not found. Double-check the code with your teacher.');
  end if;

  if v_class.status = 'ended' then
    return jsonb_build_object('ok', false, 'error', 'This class has already ended.');
  end if;

  -- Check if this user is already in the class (prevents duplicates & lets them rejoin smoothly)
  select *
  into v_member
  from public.class_students
  where class_id = v_class.id
    and user_id = v_uid
  limit 1;

  if found then
    if v_member.display_name <> v_name then
      update public.class_students
      set display_name = v_name
      where id = v_member.id
      returning * into v_member;
    end if;

    return jsonb_build_object(
      'ok', true,
      'rejoined', true,
      'class', to_jsonb(v_class),
      'membership', to_jsonb(v_member)
    );
  end if;

  if v_class.is_locked then
    return jsonb_build_object('ok', false, 'error', 'This class is currently locked by the teacher.');
  end if;

  insert into public.class_students (class_id, user_id, display_name, is_picked)
  values (v_class.id, v_uid, v_name, false)
  returning * into v_member;

  return jsonb_build_object(
    'ok', true,
    'rejoined', false,
    'class', to_jsonb(v_class),
    'membership', to_jsonb(v_member)
  );
end;
$$;

grant execute on function public.join_class_by_code(text, text) to authenticated;

-- Allow ONLY the currently picked student (or the class teacher) to lock in challenge number 1, 2, or 3.
create or replace function public.choose_challenge_number(
  p_class_id uuid,
  p_num integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_class public.classes%rowtype;
  v_state jsonb;
  v_winner_uid text;
  v_existing_num text;
  v_new_state jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Not authenticated.');
  end if;

  if p_num not in (1, 2, 3) then
    return jsonb_build_object('ok', false, 'error', 'Invalid challenge number.');
  end if;

  select *
  into v_class
  from public.classes
  where id = p_class_id
  for update;

  if not found or v_class.status = 'ended' then
    return jsonb_build_object('ok', false, 'error', 'Class is no longer active.');
  end if;

  v_state := coalesce(v_class.current_state, '{}'::jsonb);
  v_winner_uid := v_state -> 'winner' ->> 'user_id';
  v_existing_num := v_state -> 'pick_challenge' ->> 'chosen_num';

  if v_class.teacher_id <> v_uid and (v_winner_uid is null or v_winner_uid <> v_uid::text) then
    return jsonb_build_object('ok', false, 'error', 'Only the picked student or teacher can choose a number.');
  end if;

  if v_existing_num is not null then
    return jsonb_build_object('ok', true, 'already_chosen', true, 'current_state', v_state);
  end if;

  v_new_state := jsonb_set(
    jsonb_set(
      v_state,
      '{phase}',
      '"question"'::jsonb,
      true
    ),
    '{pick_challenge}',
    jsonb_build_object(
      'stage', 'question',
      'chosen_num', p_num,
      'show_answer', false,
      'timer_started_at', (extract(epoch from now()) * 1000)::bigint
    ),
    true
  );

  update public.classes
  set current_state = v_new_state
  where id = p_class_id;

  return jsonb_build_object('ok', true, 'already_chosen', false, 'current_state', v_new_state);
end;
$$;

grant execute on function public.choose_challenge_number(uuid, integer) to authenticated;

-- ============================================================================
-- 6. Realtime Publication & Replica Identity
-- ============================================================================

-- REPLICA IDENTITY FULL ensures DELETE/UPDATE events carry class_id & user_id
-- so students receive instant kick/remove and class-end notifications.
alter table public.classes replica identity full;
alter table public.class_students replica identity full;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'classes'
  ) then
    alter publication supabase_realtime add table public.classes;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'class_students'
  ) then
    alter publication supabase_realtime add table public.class_students;
  end if;
end $$;
