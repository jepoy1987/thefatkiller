-- psql read-only inventory for a verified source or isolated recovery target.
-- No raw rows are returned. Fail closed if RLS would hide rows.
begin transaction isolation level repeatable read read only;
set local row_security = off;
set local timezone = 'UTC';
set local datestyle = 'ISO, YMD';
set local intervalstyle = 'iso_8601';
set local statement_timeout = '30s';
-- Hash canonical row JSON inside Postgres, sorted by individual digest.
-- ONLY avoids double-counting inherited/partitioned child tables.
select format($q$
select jsonb_build_object('relation',%L,'count',count(*),
  'sha256',encode(sha256(convert_to(coalesce(string_agg(h,'' order by h collate "C"),''),'UTF8')),'hex'),
  'columns_sha256',%L)
from (select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') h
      from only %I.%I t limit 10001) bounded;
$q$, n.nspname||'.'||c.relname,
 encode(sha256(convert_to(coalesce((select jsonb_agg(jsonb_build_array(a.attname,
   format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated) order by a.attnum)::text
   from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),'[]'),'UTF8')),'hex'),
 n.nspname,c.relname)
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind in ('r','p') and n.nspname in ('public','private','auth','storage','tfk_stripe_sandbox')
order by n.nspname,c.relname
\gexec
commit;
