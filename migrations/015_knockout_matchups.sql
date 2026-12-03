-- 015: Manual knockout matchups (stage label + two players), with organizer approval.
--
-- Schema only: one new table, nothing existing changes. Needs 001 and 004.
--
-- The knockout is played in the eFootball app. Organizers record who meets whom
-- ("Semi-Final 1: A vs B"), never scores. approval_status decides what the public
-- sees: 'published' and 'pending_delete' rows are shown; 'pending_publish' rows are
-- a coordinator's proposal and stay hidden until a main admin approves them. A
-- coordinator's removal request ('pending_delete') keeps the row visible until a
-- main admin approves it. created_by / approved_by are organizer Discord IDs.
create table if not exists knockout_matchups (
  id uuid primary key default gen_random_uuid(),
  tournament_id text not null references tournament(id) on delete cascade,
  stage_label text not null,
  player1_id uuid not null references player(id),
  player2_id uuid not null references player(id),
  sort_order integer not null default 0,
  approval_status text not null default 'pending_publish',
  created_by text not null,
  approved_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint knockout_matchups_stage_label_length
    check (char_length(stage_label) between 1 and 40),
  constraint knockout_matchups_distinct_players
    check (player1_id <> player2_id),
  constraint knockout_matchups_approval_status
    check (approval_status in ('published', 'pending_publish', 'pending_delete')),
  constraint knockout_matchups_created_by_discord
    check (created_by ~ '^[0-9]{17,20}$'),
  constraint knockout_matchups_approved_by_discord
    check (approved_by is null or approved_by ~ '^[0-9]{17,20}$'),
  -- Anything the public sees was approved by a main admin.
  constraint knockout_matchups_public_approved
    check (approval_status = 'pending_publish' or approved_by is not null)
);
revoke all on knockout_matchups from public;
create index if not exists knockout_matchups_tournament_order
  on knockout_matchups(tournament_id, sort_order, created_at);
