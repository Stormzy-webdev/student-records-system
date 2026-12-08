-- =============================================================================
-- 005  Audit trail
-- -----------------------------------------------------------------------------
-- Every INSERT, UPDATE and DELETE on enrollments and grades is recorded by a
-- database trigger, so the audit trail is complete no matter which path made
-- the change: the API, the batch process, a migration or someone in psql.
--
-- WHO made the change: the application identifies its operator per
-- transaction with
--     SELECT set_config('app.current_user', 'registrar.web', true);
-- (the `true` makes it local to the transaction, so it cannot leak to another
-- request that reuses the pooled connection). If nothing was set, the
-- database login name is recorded instead.
-- =============================================================================

CREATE TABLE audit_log (
    audit_id         bigserial    PRIMARY KEY,
    table_name       text         NOT NULL,
    record_id        bigint       NOT NULL,
    action           varchar(6)   NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
    changed_by       text         NOT NULL,
    changed_at       timestamptz  NOT NULL DEFAULT now(),
    changed_columns  text[],                 -- UPDATE only: which columns changed
    old_data         jsonb,                  -- row before (UPDATE, DELETE)
    new_data         jsonb                   -- row after  (INSERT, UPDATE)
);

CREATE INDEX audit_log_record_idx     ON audit_log (table_name, record_id);
CREATE INDEX audit_log_changed_at_idx ON audit_log (changed_at DESC);

-- Generic row-level audit function. TG_ARGV[0] names the table's primary-key
-- column, so one function serves any table.
CREATE FUNCTION audit_row_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_old      jsonb;
    v_new      jsonb;
    v_columns  text[];
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN v_old := to_jsonb(OLD); END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN v_new := to_jsonb(NEW); END IF;

    IF TG_OP = 'UPDATE' THEN
        SELECT array_agg(n.key ORDER BY n.key)
          INTO v_columns
          FROM jsonb_each(v_new) AS n
         WHERE n.value IS DISTINCT FROM v_old -> n.key;

        -- An UPDATE that changed nothing is not worth an audit row.
        IF v_columns IS NULL THEN
            RETURN NULL;
        END IF;
    END IF;

    INSERT INTO audit_log (table_name, record_id, action, changed_by,
                           changed_columns, old_data, new_data)
    VALUES (TG_TABLE_NAME,
            (coalesce(v_new, v_old) ->> TG_ARGV[0])::bigint,
            TG_OP,
            coalesce(nullif(current_setting('app.current_user', true), ''), session_user),
            v_columns,
            v_old,
            v_new);

    RETURN NULL;  -- AFTER trigger: return value is ignored
END;
$$;

CREATE TRIGGER enrollments_audit
    AFTER INSERT OR UPDATE OR DELETE ON enrollments
    FOR EACH ROW EXECUTE FUNCTION audit_row_change('enrollment_id');

CREATE TRIGGER grades_audit
    AFTER INSERT OR UPDATE OR DELETE ON grades
    FOR EACH ROW EXECUTE FUNCTION audit_row_change('grade_id');

-- The audit log is append-only: an audit trail that can be edited is not one.
-- (TRUNCATE, used only when re-seeding a demo database, does not fire row
-- triggers.)
CREATE FUNCTION audit_log_is_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'audit_log is append-only; % is not allowed', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER audit_log_no_update_or_delete
    BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();
