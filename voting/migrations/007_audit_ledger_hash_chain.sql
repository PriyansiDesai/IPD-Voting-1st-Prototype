-- Migration 007: Persistent SHA-256 Hash Chain Fields for audit_ledger (M6 Step 2)
--
-- Legacy Tamper-Evidence Caveat:
--   Existing (legacy) audit_ledger rows are backfilled and chained from their
--   database state as observed at migration time. This establishes tamper-evidence
--   from migration time onward, but does NOT retroactively prove that legacy
--   rows were free from tampering prior to migration 007.
--
-- Data-Preservation & Scope:
--   Preserves all existing rows, encrypted_vote_payload values, timestamps,
--   and block_index numbers. Fails clearly on per-session gaps or inconsistent
--   indices without renumbering or discarding rows. Leaves runtime permissions,
--   vote handling, and retention policy unchanged.

ALTER TABLE audit_ledger ADD COLUMN IF NOT EXISTS payload_hash TEXT;
ALTER TABLE audit_ledger ADD COLUMN IF NOT EXISTS prev_hash TEXT;
ALTER TABLE audit_ledger ADD COLUMN IF NOT EXISTS block_hash TEXT;

DO $migration_007$
DECLARE
    r RECORD;
    v_current_session TEXT := NULL;
    v_expected_index INTEGER := 0;
    v_genesis_prev TEXT := repeat('0', 64);
    v_prev_hash TEXT := repeat('0', 64);
    v_payload_hash TEXT;
    v_ts_utc TEXT;
    v_canonical_json TEXT;
    v_block_hash TEXT;
BEGIN
    FOR r IN
        SELECT session_id, block_index, timestamp, encrypted_vote_payload, payload_hash, prev_hash, block_hash
        FROM audit_ledger
        ORDER BY session_id ASC, block_index ASC
    LOOP
        IF r.session_id IS NULL
           OR r.session_id = ''
           OR r.session_id ~ '^[[:space:]]'
           OR r.session_id ~ '[[:space:]]$' THEN
            RAISE EXCEPTION
                'audit_ledger migration 007 aborted: invalid blank or whitespace-padded session_id % at block_index %. Operator review required; existing rows were preserved.',
                to_json(r.session_id)::text, r.block_index;
        END IF;

        IF v_current_session IS DISTINCT FROM r.session_id THEN
            v_current_session := r.session_id;
            v_expected_index := 0;
            v_prev_hash := v_genesis_prev;
        END IF;

        IF r.block_index IS NULL OR r.block_index <> v_expected_index THEN
            RAISE EXCEPTION
                'audit_ledger migration 007 aborted: session "%" has non-contiguous or inconsistent block_index % (expected %). Operator review required; existing rows were preserved without renumbering.',
                r.session_id, r.block_index, v_expected_index;
        END IF;

        IF r.encrypted_vote_payload IS NULL OR r.encrypted_vote_payload = '' THEN
            RAISE EXCEPTION
                'audit_ledger migration 007 aborted: session "%" block_index % has empty encrypted_vote_payload. Operator review required.',
                r.session_id, r.block_index;
        END IF;

        IF r.timestamp IS NULL THEN
            RAISE EXCEPTION
                'audit_ledger migration 007 aborted: session "%" block_index % has NULL timestamp. Operator review required.',
                r.session_id, r.block_index;
        END IF;

        v_payload_hash := encode(sha256(convert_to(r.encrypted_vote_payload, 'UTF8')), 'hex');
        v_ts_utc := to_char(r.timestamp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"');
        v_canonical_json := '{'
            || '"block_index":' || r.block_index::text || ','
            || '"payload_hash":' || to_json(v_payload_hash)::text || ','
            || '"prev_hash":' || to_json(v_prev_hash)::text || ','
            || '"session_id":' || to_json(r.session_id)::text || ','
            || '"timestamp":' || to_json(v_ts_utc)::text
            || '}';
        v_block_hash := encode(sha256(convert_to(v_canonical_json, 'UTF8')), 'hex');

        IF r.payload_hash IS NOT NULL OR r.prev_hash IS NOT NULL OR r.block_hash IS NOT NULL THEN
            IF r.payload_hash IS DISTINCT FROM v_payload_hash
               OR r.prev_hash IS DISTINCT FROM v_prev_hash
               OR r.block_hash IS DISTINCT FROM v_block_hash THEN
                RAISE EXCEPTION
                    'audit_ledger migration 007 aborted: session "%" block_index % already has hash values inconsistent with canonical M6 hashes. Operator review required.',
                    r.session_id, r.block_index;
            END IF;
        ELSE
            UPDATE audit_ledger
            SET payload_hash = v_payload_hash,
                prev_hash = v_prev_hash,
                block_hash = v_block_hash
            WHERE session_id = r.session_id
              AND block_index = r.block_index;
        END IF;

        v_prev_hash := v_block_hash;
        v_expected_index := v_expected_index + 1;
    END LOOP;
END
$migration_007$;

ALTER TABLE audit_ledger ALTER COLUMN payload_hash SET NOT NULL;
ALTER TABLE audit_ledger ALTER COLUMN prev_hash SET NOT NULL;
ALTER TABLE audit_ledger ALTER COLUMN block_hash SET NOT NULL;

DO $constraints_007$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'audit_ledger'::regclass AND conname = 'chk_audit_ledger_session_id_valid'
    ) THEN
        ALTER TABLE audit_ledger
            ADD CONSTRAINT chk_audit_ledger_session_id_valid
            CHECK (session_id <> '' AND session_id !~ '^[[:space:]]' AND session_id !~ '[[:space:]]$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'audit_ledger'::regclass AND conname = 'chk_audit_ledger_block_index_non_negative'
    ) THEN
        ALTER TABLE audit_ledger
            ADD CONSTRAINT chk_audit_ledger_block_index_non_negative
            CHECK (block_index >= 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'audit_ledger'::regclass AND conname = 'chk_audit_ledger_payload_hash_hex'
    ) THEN
        ALTER TABLE audit_ledger
            ADD CONSTRAINT chk_audit_ledger_payload_hash_hex
            CHECK (payload_hash ~ '^[0-9a-f]{64}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'audit_ledger'::regclass AND conname = 'chk_audit_ledger_prev_hash_hex'
    ) THEN
        ALTER TABLE audit_ledger
            ADD CONSTRAINT chk_audit_ledger_prev_hash_hex
            CHECK (prev_hash ~ '^[0-9a-f]{64}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'audit_ledger'::regclass AND conname = 'chk_audit_ledger_block_hash_hex'
    ) THEN
        ALTER TABLE audit_ledger
            ADD CONSTRAINT chk_audit_ledger_block_hash_hex
            CHECK (block_hash ~ '^[0-9a-f]{64}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'audit_ledger'::regclass AND conname = 'uq_audit_ledger_session_block_hash'
    ) THEN
        ALTER TABLE audit_ledger
            ADD CONSTRAINT uq_audit_ledger_session_block_hash
            UNIQUE (session_id, block_hash);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'audit_ledger'::regclass AND conname = 'uq_audit_ledger_session_prev_hash'
    ) THEN
        ALTER TABLE audit_ledger
            ADD CONSTRAINT uq_audit_ledger_session_prev_hash
            UNIQUE (session_id, prev_hash);
    END IF;
END
$constraints_007$;
