-- SimplyGo Trading — accounts, preferences, subscriptions and premium data access.
-- Safe to run more than once.

-- 1. Profiles: one row per user, holds saved preferences (also mirrored to a browser cookie)
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text,
  full_name   text,
  phone       text,
  prefs       jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 2. Subscriptions: written only by the server (edge functions using the service-role key)
create table if not exists public.subscriptions (
  user_id                  uuid primary key references auth.users (id) on delete cascade,
  plan                     text check (plan in ('monthly', 'yearly')),
  status                   text not null default 'none',   -- created | active | cancelled | halted | expired | none
  razorpay_subscription_id text unique,
  razorpay_customer_id     text,
  current_start            timestamptz,
  current_end              timestamptz,
  cancel_at_period_end     boolean not null default false,
  updated_at               timestamptz not null default now()
);

-- 3. Payment log for audit / support
create table if not exists public.payments (
  id                       text primary key,               -- razorpay payment id
  user_id                  uuid references auth.users (id) on delete set null,
  razorpay_subscription_id text,
  amount_paise             integer,
  status                   text,
  raw                      jsonb,
  created_at               timestamptz not null default now()
);

-- Create a profile automatically on sign-up
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Is the calling user a paying subscriber right now?
create or replace function public.has_active_subscription() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.subscriptions
    where user_id = auth.uid()
      and status in ('active', 'cancelled')          -- cancelled = still paid until period end
      and current_end > now()
  );
$$;
grant execute on function public.has_active_subscription() to authenticated;

-- Row-level security
alter table public.profiles      enable row level security;
alter table public.subscriptions enable row level security;
alter table public.payments      enable row level security;

drop policy if exists "own profile read"   on public.profiles;
drop policy if exists "own profile update" on public.profiles;
create policy "own profile read"   on public.profiles for select using (auth.uid() = id);
create policy "own profile update" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "own subscription read" on public.subscriptions;
create policy "own subscription read" on public.subscriptions for select using (auth.uid() = user_id);

drop policy if exists "own payments read" on public.payments;
create policy "own payments read" on public.payments for select using (auth.uid() = user_id);
-- No insert/update policies on subscriptions/payments: only the service role can write them.

-- 4. Private bucket for premium data files (uploaded by GitHub Actions with the service-role key)
insert into storage.buckets (id, name, public)
values ('premium', 'premium', false)
on conflict (id) do update set public = false;

drop policy if exists "subscribers read premium" on storage.objects;
create policy "subscribers read premium" on storage.objects for select to authenticated
  using (bucket_id = 'premium' and public.has_active_subscription());
