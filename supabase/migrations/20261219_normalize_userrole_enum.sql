-- Align PostgreSQL enums with the API's lowercase enum values.
-- Safe to run repeatedly. Existing records keep the same semantic values.
DO $$
DECLARE
    enum_name text;
    enum_schema text;
    enum_oid oid;
    source_label text;
    target_label text;
    column_info record;
BEGIN
    FOREACH enum_name IN ARRAY ARRAY[
        'userrole',
        'incidentstatus',
        'incidentmode',
        'contactnotificationstatus',
        'streetlightcondition',
        'reportprovenance',
        'cctvrequeststatus',
        'auditaction'
    ] LOOP
        enum_schema := NULL;
        enum_oid := NULL;
        SELECT t.oid, n.nspname
        INTO enum_oid, enum_schema
        FROM pg_type AS t
        JOIN pg_namespace AS n ON n.oid = t.typnamespace
        WHERE t.typname = enum_name
          AND t.typtype = 'e'
        ORDER BY (n.nspname = 'public') DESC
        LIMIT 1;

        IF enum_oid IS NULL THEN
            IF enum_name = 'userrole' THEN
                RAISE EXCEPTION 'PostgreSQL enum type userrole was not found';
            END IF;
            CONTINUE;
        END IF;

        FOR source_label IN
            SELECT e.enumlabel::text
            FROM pg_enum AS e
            WHERE e.enumtypid = enum_oid
              AND e.enumlabel::text <> lower(e.enumlabel::text)
        LOOP
            target_label := lower(source_label);
            IF EXISTS (
                SELECT 1
                FROM pg_enum AS e
                WHERE e.enumtypid = enum_oid
                  AND e.enumlabel::text = target_label
            ) THEN
                FOR column_info IN
                    SELECT ns.nspname AS schema_name,
                           tbl.relname AS table_name,
                           attr.attname AS column_name
                    FROM pg_attribute AS attr
                    JOIN pg_class AS tbl ON tbl.oid = attr.attrelid
                    JOIN pg_namespace AS ns ON ns.oid = tbl.relnamespace
                    WHERE attr.atttypid = enum_oid
                      AND attr.attnum > 0
                      AND NOT attr.attisdropped
                      AND tbl.relkind IN ('r', 'p')
                LOOP
                    EXECUTE format(
                        'UPDATE %I.%I SET %I = %L::%I.%I WHERE %I::text = %L',
                        column_info.schema_name,
                        column_info.table_name,
                        column_info.column_name,
                        target_label,
                        enum_schema,
                        enum_name,
                        column_info.column_name,
                        source_label
                    );
                END LOOP;
            ELSE
                EXECUTE format(
                    'ALTER TYPE %I.%I RENAME VALUE %L TO %L',
                    enum_schema,
                    enum_name,
                    source_label,
                    lower(source_label)
                );
            END IF;
        END LOOP;

        IF enum_name = 'auditaction' THEN
            FOREACH target_label IN ARRAY ARRAY[
                'incident_resolved',
                'journey_checkin_started',
                'journey_checkin_completed',
                'journey_checkin_cancelled'
            ] LOOP
                IF NOT EXISTS (
                    SELECT 1
                    FROM pg_enum AS e
                    WHERE e.enumtypid = enum_oid
                      AND e.enumlabel::text = target_label
                ) THEN
                    EXECUTE format(
                        'ALTER TYPE %I.%I ADD VALUE %L',
                        enum_schema,
                        enum_name,
                        target_label
                    );
                END IF;
            END LOOP;
        END IF;

        IF enum_name = 'userrole' THEN
            IF NOT EXISTS (
                SELECT 1 FROM pg_enum
                WHERE enumtypid = enum_oid AND enumlabel::text = 'user'
            ) OR NOT EXISTS (
                SELECT 1 FROM pg_enum
                WHERE enumtypid = enum_oid AND enumlabel::text = 'admin'
            ) THEN
                RAISE EXCEPTION 'userrole must contain both lowercase labels: user, admin';
            END IF;

            IF to_regclass('public.users') IS NOT NULL
               AND EXISTS (
                   SELECT 1
                   FROM pg_attribute
                   WHERE attrelid = 'public.users'::regclass
                     AND attname = 'role'
                     AND atttypid = enum_oid
                     AND NOT attisdropped
               ) THEN
                EXECUTE format(
                    'ALTER TABLE public.users ALTER COLUMN role SET DEFAULT %L::%I.%I',
                    'user',
                    enum_schema,
                    enum_name
                );
            END IF;
        END IF;
    END LOOP;
END;
$$;
