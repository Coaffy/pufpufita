-- Rework PufPu: pegar completo en Supabase → SQL Editor → Run.
-- Solo AGREGA columnas: no borra ni modifica registros. Se puede ejecutar más de una vez.
-- Las columnas quedan vacías en los pedidos antiguos; la app las interpreta al leerlos.

alter table public.sales
  add column if not exists "deliveryDate" text,
  add column if not exists "packs" jsonb,
  add column if not exists "payMethod" text,
  add column if not exists "made" boolean,
  add column if not exists "delivered" boolean,
  add column if not exists "paid" boolean,
  add column if not exists "comment" text;

alter table public.settings
  add column if not exists "yieldPerBatch" numeric,
  add column if not exists "investment" numeric,
  add column if not exists "prices" jsonb;

-- Para que la API vea las columnas nuevas de inmediato.
notify pgrst, 'reload schema';
