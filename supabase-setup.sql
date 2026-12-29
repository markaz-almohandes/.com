-- مركز المهندس للصيانة: قاعدة البيانات المشتركة
-- شغّل هذا الملف في Supabase SQL Editor.
-- لا تفعّل وصولاً عاماً مباشراً إلى بيانات العملاء.

create extension if not exists pgcrypto;

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  track_token text not null unique default encode(gen_random_bytes(16), 'hex'),
  name text not null,
  phone text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  serial text not null unique,
  device_data jsonb not null default '{}'::jsonb,
  status text not null default 'قيد الانتظار',
  updated_at timestamptz not null default now()
);

create index if not exists devices_customer_id_idx on public.devices(customer_id);
create index if not exists customers_phone_idx on public.customers(phone);

alter table public.customers enable row level security;
alter table public.devices enable row level security;

-- لا توجد سياسات anon مباشرة؛ الوصول العام للعميل سيكون عبر RPC محدود أدناه.
revoke all on public.customers from anon, authenticated;
revoke all on public.devices from anon, authenticated;

-- عميل يشاهد بياناته فقط باستخدام رمز تتبع عشوائي غير قابل للتخمين عملياً.
create or replace function public.get_customer_tracking(p_token text)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', c.id,
    'name', c.name,
    'trackToken', c.track_token,
    'devices', coalesce(
      (select jsonb_agg(
        d.device_data || jsonb_build_object(
          'serial', d.serial,
          'status', d.status,
          'updatedAt', d.updated_at
        ) order by d.updated_at desc
      ) from public.devices d where d.customer_id = c.id),
      '[]'::jsonb
    )
  )
  from public.customers c
  where c.track_token = p_token
  limit 1;
$$;

revoke all on function public.get_customer_tracking(text) from public;
grant execute on function public.get_customer_tracking(text) to anon, authenticated;

-- تنبيه:
-- كتابة/تعديل بيانات المركز يجب أن تتم عبر Edge Function موثّقة
-- تتحقق من هوية الموظف وصلاحيته، ولا تُفتح سياسات الكتابة للـ anon.
