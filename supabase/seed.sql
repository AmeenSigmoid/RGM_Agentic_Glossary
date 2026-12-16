-- Markets shown in the app. Australia is the first market with data.
insert into public.markets (id, name, currency, is_active) values
  ('AU', 'Australia', 'AUD', true),
  ('UK', 'United Kingdom', 'GBP', false),
  ('FR', 'France', 'EUR', false),
  ('DE', 'Germany', 'EUR', false),
  ('IN', 'India', 'INR', false),
  ('MY', 'Malaysia', 'MYR', false),
  ('OTHER', 'Other', null, false)
on conflict (id) do update set name = excluded.name, currency = excluded.currency;
