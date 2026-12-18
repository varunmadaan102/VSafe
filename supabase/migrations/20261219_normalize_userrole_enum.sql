-- Align the existing PostgreSQL enum with the API's lowercase UserRole values.
-- Safe to run repeatedly. Existing role records are preserved.
DO $$
DECLARE
    enum_schema text;
    source_label text;
    target_label text;
BEGIN
    SELECT n.nspname
    INTO enum_schema
    FROM pg_type AS t
    JOIN pg_namespace AS n ON n.oid = t.typnamespace
    WHERE t.typname = 'userrole'
      AND t.typtype = 'e'
    ORDER BY (n.nspname = 'public') DESC
    LIMIT 1;

    IF enum_schema IS NULL THEN
        RAISE EXCEPTION 'PostgreSQL enum type userrole was not found';
    END IF;

    FOREACH target_label IN ARRAY ARRAY['user', 'admin'] LOOP
        FOR source_label IN
            SELECT e.enumlabel::text
            FROM pg_enum AS e
            JOIN pg_type AS t ON t.oid = e.enumtypid
            JOIN pg_namespace AS n ON n.oid = t.typnamespace
            WHERE n.nspname = enum_schema
              AND t.typname = 'userrole'
              AND lower(e.enumlabel::text) = target_label
              AND e.enumlabel::text <> target_label
        LOOP
            IF EXISTS (
                SELECT 1
                FROM pg_enum AS e
                JOIN pg_type AS t ON t.oid = e.enumtypid
                JOIN pg_namespace AS n ON n.oid = t.typnamespace
                WHERE n.nspname = enum_schema
                  AND t.typname = 'userrole'
                  AND e.enumlabel::text = target_label
            ) THEN
                IF to_regclass('public.users') IS NOT NULL THEN
                    EXECUTE format(
                        'UPDATE public.users SET role = %L::%I.%I WHERE role::text = %L',
                        target_label,
                        enum_schema,
                        'userrole',
                        source_label
                    );
                END IF;
            ELSE
                EXECUTE format(
                    'ALTER TYPE %I.%I RENAME VALUE %L TO %L',
                    enum_schema,
                    'userrole',
                    source_label,
                    target_label
                );
            END IF;
        END LOOP;
    END LOOP;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_enum AS e
        JOIN pg_type AS t ON t.oid = e.enumtypid
        JOIN pg_namespace AS n ON n.oid = t.typnamespace
        WHERE n.nspname = enum_schema
          AND t.typname = 'userrole'
          AND e.enumlabel::text = 'user'
    ) OR NOT EXISTS (
        SELECT 1
        FROM pg_enum AS e
        JOIN pg_type AS t ON t.oid = e.enumtypid
        JOIN pg_namespace AS n ON n.oid = t.typnamespace
        WHERE n.nspname = enum_schema
          AND t.typname = 'userrole'
          AND e.enumlabel::text = 'admin'
    ) THEN
        RAISE EXCEPTION 'userrole must contain both lowercase labels: user, admin';
    END IF;

    IF to_regclass('public.users') IS NOT NULL THEN
        ALTER TABLE public.users ALTER COLUMN role SET DEFAULT 'user';
    END IF;
END;
$$;
