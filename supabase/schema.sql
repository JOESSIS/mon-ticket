-- =============================================================================
-- SOIRÉE HIGHLIGHT 2026 — MonTicket
-- Schéma PostgreSQL + Sécurité Zero-Trust (Row Level Security) pour Supabase
-- =============================================================================

create table if not exists public.tickets (
  id text primary key,
  reference text not null unique,
  name text not null,
  phone text not null,
  normalized_phone text not null,
  standard_qty integer not null default 0,
  vip_qty integer not null default 0,
  total_amount integer not null,
  payment_provider text not null,
  transaction_ref text not null,
  status text not null default 'pending_payment',
  checked_in boolean not null default false,
  checked_in_at timestamptz,
  charged_amount text,
  net_amount text,
  created_at timestamptz not null default now(),

  -- Intégrité stricte du schéma et protection anti-fraude au niveau base de données
  constraint tickets_id_matches_ref check (id = reference),
  constraint tickets_ref_format check (reference ~ '^SH26-[A-Z0-9]{4,8}$'),
  constraint tickets_name_len check (char_length(trim(name)) between 2 and 120),
  constraint tickets_phone_len check (char_length(trim(phone)) between 8 and 25),
  constraint tickets_norm_phone_format check (normalized_phone ~ '^[0-9]{8,15}$'),
  constraint tickets_qty_bounds check (
    standard_qty between 0 and 20
    and vip_qty between 0 and 20
    and (standard_qty + vip_qty) >= 1
  ),
  constraint tickets_exact_price check (
    total_amount = (standard_qty * 3000 + vip_qty * 5000)
  ),
  constraint tickets_valid_provider check (
    payment_provider in ('saspay', 'wave', 'orange', 'mtn', 'moov', 'djamo')
  ),
  constraint tickets_valid_status check (
    status in ('pending_payment', 'confirmed', 'cancelled')
  ),
  constraint tickets_checkin_requires_confirmed check (
    (checked_in = false and checked_in_at is null)
    or (checked_in = true and status = 'confirmed' and checked_in_at is not null)
  )
);

-- Index rapides pour les recherches (Retrouver mon billet, Webhook SasPay, Portail Staff)
create index if not exists idx_tickets_normalized_phone
  on public.tickets (normalized_phone);

create index if not exists idx_tickets_transaction_ref
  on public.tickets (transaction_ref);

create index if not exists idx_tickets_created_at_desc
  on public.tickets (created_at desc);

-- =============================================================================
-- Trigger d'immuabilité et de transitions irréversibles (sécurité anti-fraude)
-- =============================================================================
create or replace function public.enforce_ticket_invariants()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Les champs identitaires et montants ne peuvent jamais être modifiés après création
  if new.id <> old.id
     or new.reference <> old.reference
     or new.name <> old.name
     or new.phone <> old.phone
     or new.normalized_phone <> old.normalized_phone
     or new.standard_qty <> old.standard_qty
     or new.vip_qty <> old.vip_qty
     or new.total_amount <> old.total_amount
     or new.payment_provider <> old.payment_provider
     or new.created_at <> old.created_at then
    raise exception 'Les informations de base d''un billet sont immuables.';
  end if;

  -- Un billet confirmé ne peut jamais être rétrogradé ni voir sa transaction modifiée
  if old.status = 'confirmed' then
    new.status := 'confirmed';
    new.transaction_ref := old.transaction_ref;
  end if;

  -- Un check-in effectué ne peut jamais être réinitialisé
  if old.checked_in = true then
    new.checked_in := true;
    new.checked_in_at := old.checked_in_at;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_ticket_invariants on public.tickets;
create trigger trg_enforce_ticket_invariants
before update on public.tickets
for each row
execute function public.enforce_ticket_invariants();

-- =============================================================================
-- Sécurité Zero-Trust : Row Level Security (RLS) activé SANS aucune policy publique
-- Résultat : les clés publiques (anon / publishable) ont ZERO accès en lecture/écriture.
-- Seules les routes API serveur Next.js utilisant SUPABASE_SERVICE_ROLE_KEY accèdent à la table.
-- =============================================================================
alter table public.tickets enable row level security;

revoke all on table public.tickets from anon, authenticated;
