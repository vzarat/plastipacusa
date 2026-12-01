-- Per-quote PDF layout: classic (original blue) vs letter (Centeno-style).
alter table public.sales_quotes
  add column if not exists pdf_template text not null default 'letter';

alter table public.sales_quotes
  drop constraint if exists sales_quotes_pdf_template_check;

alter table public.sales_quotes
  add constraint sales_quotes_pdf_template_check
  check (pdf_template in ('classic', 'letter'));

comment on column public.sales_quotes.pdf_template is
  'PDF layout: classic = original blue quote; letter = Centeno-style letter.';
