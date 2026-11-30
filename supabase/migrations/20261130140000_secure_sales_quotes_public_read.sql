-- Remove over-broad public SELECT on sales_quotes.
-- Token-based accept flow uses the service role in app code (getSalesQuoteByToken),
-- so anon/authenticated clients must not be able to list active quotes.

drop policy if exists "Public read sales quote by token" on public.sales_quotes;
