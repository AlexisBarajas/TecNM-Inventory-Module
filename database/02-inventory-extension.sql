-- Extensión aditiva: preserva las tablas cargadas desde inventario.dump.
CREATE SCHEMA IF NOT EXISTS app;
CREATE TABLE IF NOT EXISTS public.log_sistema (
  id bigserial PRIMARY KEY,
  fecha timestamptz NOT NULL DEFAULT now(),
  usuario text NOT NULL DEFAULT current_user,
  accion text NOT NULL,
  tabla text NOT NULL,
  registro_id text,
  datos_anteriores jsonb,
  datos_nuevos jsonb,
  ip inet
);
CREATE INDEX IF NOT EXISTS idx_log_sistema_fecha ON public.log_sistema USING btree (fecha DESC);
CREATE INDEX IF NOT EXISTS idx_log_sistema_tabla_accion ON public.log_sistema USING btree (tabla, accion);

CREATE OR REPLACE FUNCTION public.registrar_cambio_inventario() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE old_row jsonb; new_row jsonb; key_value text;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_row := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN new_row := to_jsonb(NEW); END IF;
  key_value := COALESCE(new_row->>'id', old_row->>'id', new_row->>'id_producto', old_row->>'id_producto');
  IF current_setting('application_name', true) IS DISTINCT FROM 'inventario-api' THEN
    INSERT INTO public.log_sistema(usuario, accion, tabla, registro_id, datos_anteriores, datos_nuevos)
    VALUES (session_user, TG_OP, TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME, key_value, old_row, new_row);
    PERFORM pg_notify('inventario_cambios', json_build_object('accion',TG_OP,'tabla',TG_TABLE_SCHEMA||'.'||TG_TABLE_NAME,'id',key_value)::text);
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;

-- Instala trigger de auditoría únicamente en tablas de usuario, evitando catálogos.
DO $$ DECLARE t record; BEGIN
 FOR t IN SELECT schemaname, tablename FROM pg_tables
   WHERE schemaname NOT IN ('pg_catalog','information_schema','app') AND tablename <> 'log_sistema'
 LOOP
   EXECUTE format('DROP TRIGGER IF EXISTS audit_inventario_change ON %I.%I', t.schemaname, t.tablename);
   EXECUTE format('CREATE TRIGGER audit_inventario_change AFTER INSERT OR UPDATE OR DELETE ON %I.%I FOR EACH ROW EXECUTE FUNCTION public.registrar_cambio_inventario()', t.schemaname, t.tablename);
 END LOOP;
END $$;

DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='ADMINISTRADOR') THEN
   CREATE ROLE "ADMINISTRADOR" LOGIN PASSWORD 'Admin123!';
 END IF;
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='AUXILIAR') THEN
   CREATE ROLE "AUXILIAR" LOGIN PASSWORD 'Auxiliar123!';
 END IF;
END $$;
DO $$ BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO "ADMINISTRADOR", "AUXILIAR"', current_database());
END $$;
GRANT USAGE ON SCHEMA public TO "ADMINISTRADOR", "AUXILIAR";
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO "ADMINISTRADOR";
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO "ADMINISTRADOR";
GRANT inventario_app TO "ADMINISTRADOR";
GRANT CREATE ON SCHEMA public TO "ADMINISTRADOR";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "AUXILIAR";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "AUXILIAR";
REVOKE INSERT, UPDATE, DELETE ON public.log_sistema FROM "AUXILIAR";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "AUXILIAR";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO "AUXILIAR";
ALTER DEFAULT PRIVILEGES FOR ROLE inventario_app IN SCHEMA public GRANT ALL ON TABLES TO "ADMINISTRADOR";
ALTER DEFAULT PRIVILEGES FOR ROLE inventario_app IN SCHEMA public GRANT ALL ON SEQUENCES TO "ADMINISTRADOR";
ALTER DEFAULT PRIVILEGES FOR ROLE inventario_app IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "AUXILIAR";
ALTER DEFAULT PRIVILEGES FOR ROLE inventario_app IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO "AUXILIAR";
ALTER FUNCTION public.registrar_cambio_inventario() SECURITY DEFINER;
ALTER FUNCTION public.registrar_cambio_inventario() SET search_path = pg_catalog, public;
GRANT USAGE, CREATE ON SCHEMA public TO inventario_app;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO inventario_app;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO inventario_app;
DO $$ DECLARE t record; BEGIN
 FOR t IN SELECT nspname FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema','app') AND nspname NOT LIKE 'pg_toast%'
 LOOP EXECUTE format('GRANT USAGE, CREATE ON SCHEMA %I TO inventario_app', t.nspname); END LOOP;
 FOR t IN SELECT schemaname, tablename FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema','app')
 LOOP
   EXECUTE format('GRANT ALL PRIVILEGES ON TABLE %I.%I TO inventario_app, "ADMINISTRADOR"', t.schemaname, t.tablename);
   EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.%I TO "AUXILIAR"', t.schemaname, t.tablename);
   EXECUTE format('ALTER TABLE %I.%I OWNER TO inventario_app', t.schemaname, t.tablename);
 END LOOP;
 FOR t IN SELECT sequence_schema, sequence_name FROM information_schema.sequences WHERE sequence_schema NOT IN ('pg_catalog','information_schema','app')
 LOOP
   EXECUTE format('GRANT ALL PRIVILEGES ON SEQUENCE %I.%I TO inventario_app, "ADMINISTRADOR"', t.sequence_schema, t.sequence_name);
   EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I.%I TO "AUXILIAR"', t.sequence_schema, t.sequence_name);
   EXECUTE format('ALTER SEQUENCE %I.%I OWNER TO inventario_app', t.sequence_schema, t.sequence_name);
 END LOOP;
END $$;
