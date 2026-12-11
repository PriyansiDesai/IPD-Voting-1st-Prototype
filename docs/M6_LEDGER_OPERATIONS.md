# M6 Persistent Audit-Ledger Verification Runbook

This runbook explains how operators and auditors verify the PostgreSQL M6 hash-chained `audit_ledger` using [cli/ledger_cli.py](../cli/ledger_cli.py), [voting/postgres_db.py](../voting/postgres_db.py), and [voting/audit_ledger.py](../voting/audit_ledger.py).

> [!IMPORTANT]
> **Read-Only Operation:**
> `cli/ledger_cli.py verify` executes inside a read-only `REPEATABLE READ` PostgreSQL snapshot (`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`), rolls back the read-only transaction when finished, and closes its connection pool on exit. It never writes to `audit_ledger`, `ballots`, or `voting_sessions`, and never prints database credentials, ballot payloads, or voter data.

---

## 1. Running Verification (`cli/ledger_cli.py`)

Configure `DATABASE_URL` in your shell or service environment using the project's standard environment setup (see [README.md](../README.md#environment-variables) and [DATABASE_ROLES.md](DATABASE_ROLES.md)), backed by your secret store or operator environment rather than typing passwords inline into shell history or committing DSNs to source control. Use the read-only `voting_backup` role (`SELECT` only); if `voting_backup` is not configured in the target environment, have a DBA configure a dedicated read-only role with `SELECT` privileges on `voting_sessions`, `audit_ledger`, and `ballots` (avoid using `voting_app`, which has `INSERT` and `UPDATE` grants).

Once `DATABASE_URL` is exported in the environment, run from the repository root:

```powershell
python -B -m cli.ledger_cli verify <SESSION_ID>
```

### What `verify` Checks

Inside a single consistent read-only `REPEATABLE READ` snapshot:

1. **Session existence (`voting_sessions`):** Confirms `<SESSION_ID>` exists in `voting_sessions`. A nonexistent session fails with `error_category: "session_not_found"` rather than being reported as a valid empty election. (A real session that exists in `voting_sessions` with `0` ballots returns `valid: true` with `block_count: 0` and `ballot_count: 0`.)
2. **Contiguous indices (`index_gap`):** Verifies `audit_ledger.block_index` values for `<SESSION_ID>` are strictly contiguous starting at `0` (`0, 1, ..., N-1`).
3. **Payload hashes (`payload_hash_mismatch`):** Recomputes lowercase SHA-256 over the exact UTF-8 `encrypted_vote_payload` string and checks equality with stored `payload_hash`.
4. **Hash-chain links (`prev_hash_mismatch`):** Verifies `block_index = 0` has `prev_hash = "0" * 64` (`GENESIS_PREV_HASH`) and each subsequent row links to the preceding row's `block_hash`.
5. **Canonical block hashes (`block_hash_mismatch`):** Recomputes SHA-256 over the compact sorted-key UTF-8 JSON header (`block_index`, `payload_hash`, `prev_hash`, `session_id`, normalized UTC `timestamp`) and checks equality with stored `block_hash`.
6. **Ballot-ledger parity (`ballot_ledger_mismatch`):** Compares the multiset of encrypted payloads in `audit_ledger` against `ballots` for `<SESSION_ID>` to catch missing or extra records without exposing payload contents.

---

## 2. Output Format & Exit Codes

Standard output prints sanitized JSON only:

```json
{
  "ballot_count": 12,
  "block_count": 12,
  "block_index": null,
  "error_category": null,
  "extra_in_ledger_count": 0,
  "missing_in_ledger_count": 0,
  "session_id": "SESS-2026-01",
  "valid": true
}
```

| Exit Code | Meaning | Typical Causes |
| --- | --- | --- |
| `0` | Valid ledger | Session exists, hash chain is intact, and `audit_ledger` matches `ballots` as a multiset (including valid `0`-ballot sessions). |
| `2` | Invalid ledger or unknown session | `session_not_found`, `index_gap`, `payload_hash_mismatch`, `prev_hash_mismatch`, `block_hash_mismatch`, or `ballot_ledger_mismatch`. |
| `1` | Configuration or database error | `DATABASE_URL` unset/blank, invalid `session_id` (blank or leading/trailing whitespace), missing `psycopg2`, or PostgreSQL connection/query error. |

---

## 3. Limits & Operational Caveats

- **Tamper-evident, not immutable or decentralized:** This prototype persists `audit_ledger` in a single-authority PostgreSQL database. Hash chaining detects partial edits, row deletions in the middle, broken links, and `ballots` vs. `audit_ledger` divergence, **but a hash chain alone cannot detect a full database rewrite from block `0` or deletion of an entire trailing suffix without an independently stored external checkpoint**.
- **Legacy migration backfill caveat:** Under [voting/migrations/007_audit_ledger_hash_chain.sql](../voting/migrations/007_audit_ledger_hash_chain.sql), any legacy rows present prior to migration `007` are chained from their state as observed at migration time; verification proves consistency since migration `007` and does not retroactively prove pre-migration rows were untampered.
- **No ballot decryption or voter linkage:** `verify` never reads `voter_participation`, `voters`, or decryption keys, and never confirms decrypted vote choices (`cli/tally_cli.py` performs authorized offline decryption separately).
- **Retention pruning:** Once a certified session passes the >1 year retention window without an active `legal_hold`, `prune_retained_data()` deletes both `ballots` and `audit_ledger` rows for that session ([BACKUP_RESTORE.md](BACKUP_RESTORE.md)).
