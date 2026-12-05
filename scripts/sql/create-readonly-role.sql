-- Creates a login role that can only read. Run once as the owner role (app).
-- It does not store a password. Pass one on the command line:
--
--   docker compose exec -T db psql -U app -d investment -v ro_password=CHOOSE_A_PASSWORD < scripts/sql/create-readonly-role.sql
--
-- Re-run after "docker compose down -v", because that wipes roles too.
-- Then add DATABASE_URL_READONLY to .env.local:
--   postgres://readonly_app:CHOOSE_A_PASSWORD@localhost:5432/investment

CREATE ROLE readonly_app LOGIN PASSWORD :'ro_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;

GRANT CONNECT ON DATABASE investment TO readonly_app;
GRANT USAGE ON SCHEMA public TO readonly_app;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO readonly_app;

-- Tables that drizzle-kit creates later, as role app, are readable too.
ALTER DEFAULT PRIVILEGES FOR ROLE app IN SCHEMA public
  GRANT SELECT ON TABLES TO readonly_app;

-- Second layer. The real protection is that the role holds no write privilege.
ALTER ROLE readonly_app SET default_transaction_read_only = on;
