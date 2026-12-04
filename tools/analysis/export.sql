begin read only;

-- only the self-hosted install (exactly one user, the SELF_HOSTED_USER of models/users.ts) exports rows;
-- otherwise the document holds just the count and the failed gate
with owner as (
  select id from users where (select count(*) from users) = 1 and email = 'taxhacker@localhost'
),
tx as (
  select t.* from transactions t join owner o on t.user_id = o.id
),
it as (
  select i.* from transactionitems i join tx on i.transaction_id = tx.id
)
select case
  when not exists (select 1 from owner) then
    json_build_object('users', (select count(*) from users), 'self_hosted', false)
  else json_build_object(
    'box_commit', :'commit',
    'users', (select count(*) from users),
    'self_hosted', true,
    'default_currency', (
      select s.value from settings s join owner o on s.user_id = o.id where s.code = 'default_currency'
    ),
    'counts', json_build_object(
      'transactions', (select count(*) from tx),
      'items', (select count(*) from it),
      'categories', (select count(*) from categories c join owner o on c.user_id = o.id),
      'projects', (select count(*) from projects p join owner o on p.user_id = o.id)
    ),
    'transactions', (
      select coalesce(json_agg(json_build_object(
        'id', tx.id,
        'day', to_char((tx.issued_at at time zone 'UTC') at time zone 'Pacific/Auckland', 'YYYY-MM-DD'),
        'issued_at', to_char(tx.issued_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'merchant', tx.merchant,
        'name', tx.name,
        'type', tx.type,
        'total_cents', tx.total,
        'currency', tx.currency_code,
        'category', tx.category_code,
        'project', tx.project_code
      ) order by tx.id), '[]'::json)
      from tx
    ),
    'items', (
      select coalesce(json_agg(json_build_object(
        'id', it.id,
        'transaction_id', it.transaction_id,
        'name', it.name,
        'product_name', it.product_name,
        'sub_category', it.sub_category,
        'quantity', it.quantity,
        'unit', it.unit,
        'unit_price_cents', it.unit_price,
        'total_cents', it.total,
        'pack_size', it.pack_size,
        'pack_unit', it.pack_unit
      ) order by it.id), '[]'::json)
      from it
    ),
    'categories', (
      select coalesce(json_agg(json_build_object('code', c.code, 'name', c.name) order by c.code), '[]'::json)
      from categories c join owner o on c.user_id = o.id
    ),
    'projects', (
      select coalesce(json_agg(json_build_object('code', p.code, 'name', p.name) order by p.code), '[]'::json)
      from projects p join owner o on p.user_id = o.id
    )
  )
end;

commit;
