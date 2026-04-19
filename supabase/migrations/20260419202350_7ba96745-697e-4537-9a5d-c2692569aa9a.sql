
-- Conversations
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New design session',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.conversations enable row level security;

create policy "Users view own conversations" on public.conversations
  for select using (auth.uid() = user_id);
create policy "Users insert own conversations" on public.conversations
  for insert with check (auth.uid() = user_id);
create policy "Users update own conversations" on public.conversations
  for update using (auth.uid() = user_id);
create policy "Users delete own conversations" on public.conversations
  for delete using (auth.uid() = user_id);

-- Messages
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user','assistant','system')),
  content text not null default '',
  image_url text,
  created_at timestamptz not null default now()
);
alter table public.messages enable row level security;

create index idx_messages_conversation on public.messages(conversation_id, created_at);

create policy "Users view own messages" on public.messages
  for select using (auth.uid() = user_id);
create policy "Users insert own messages" on public.messages
  for insert with check (auth.uid() = user_id);
create policy "Users update own messages" on public.messages
  for update using (auth.uid() = user_id);
create policy "Users delete own messages" on public.messages
  for delete using (auth.uid() = user_id);

-- Timestamp trigger
create or replace function public.update_updated_at_column()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger update_conversations_updated_at
  before update on public.conversations
  for each row execute function public.update_updated_at_column();
