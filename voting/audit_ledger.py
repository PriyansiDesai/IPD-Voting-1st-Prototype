"""
voting/audit_ledger.py
M6 persistent audit-ledger hashing primitives.

Computes deterministic SHA-256 hashes over encrypted ballot payloads and canonical
block headers without including voter identities, candidate IDs, plaintext choices,
or encoded ballot bits.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
import hashlib
import hmac
import json
import re
from typing import Any, Dict, Mapping, Optional, Sequence


GENESIS_PREV_HASH = "0" * 64
_SHA256_HEX_RE = re.compile(r"^[0-9a-fA-F]{64}$")


class LedgerHashError(ValueError):
    """Raised when persistent audit-ledger hashing inputs fail validation."""


def validate_session_id(session_id: Any) -> str:
    """Validates a non-empty session_id without leading or trailing whitespace."""
    if not isinstance(session_id, str) or not session_id or session_id != session_id.strip():
        raise LedgerHashError(
            "session_id must be a non-empty string without leading or trailing whitespace."
        )
    return session_id


def validate_block_index(block_index: Any) -> int:
    """Validates a non-negative integer block_index (rejecting booleans)."""
    if isinstance(block_index, bool) or not isinstance(block_index, int) or block_index < 0:
        raise LedgerHashError("block_index must be a non-negative integer.")
    return block_index


def validate_sha256_hex(value: Any, field_name: str = "hash") -> str:
    """Validates a 64-character hexadecimal digest and returns lowercase hex."""
    if not isinstance(value, str) or not _SHA256_HEX_RE.fullmatch(value):
        raise LedgerHashError(f"{field_name} must be a 64-character hexadecimal string.")
    return value.lower()


def normalize_utc_timestamp(timestamp: datetime | str) -> str:
    """
    Normalizes a timezone-aware datetime or ISO-8601 timestamp string to a
    canonical UTC ISO-8601 string with microsecond precision.
    """
    if isinstance(timestamp, datetime):
        dt = timestamp
    elif isinstance(timestamp, str):
        raw = timestamp.strip()
        if not raw:
            raise LedgerHashError("timestamp must be a non-empty timezone-aware timestamp.")
        try:
            dt = datetime.fromisoformat(raw)
        except ValueError as exc:
            raise LedgerHashError(f"Invalid ISO-8601 timestamp: {exc}") from exc
    else:
        raise LedgerHashError("timestamp must be a timezone-aware datetime or ISO-8601 string.")

    if dt.tzinfo is None or dt.utcoffset() is None:
        raise LedgerHashError("timestamp must be timezone-aware (naive timestamps are rejected).")

    utc_dt = dt.astimezone(timezone.utc)
    return utc_dt.isoformat(timespec="microseconds")


def compute_encrypted_payload_hash(encrypted_payload: str) -> str:
    """
    Returns the lowercase SHA-256 hex digest of the exact stored encrypted-payload
    string encoded as UTF-8.
    """
    if not isinstance(encrypted_payload, str) or not encrypted_payload:
        raise LedgerHashError("encrypted_payload must be a non-empty string.")
    return hashlib.sha256(encrypted_payload.encode("utf-8")).hexdigest()


def build_canonical_block_header(
    session_id: str,
    block_index: int,
    timestamp: datetime | str,
    payload_hash: str,
    prev_hash: str,
) -> Dict[str, Any]:
    """
    Validates ledger header fields and returns a canonical dictionary containing only
    session_id, block_index, normalized UTC timestamp, payload_hash, and prev_hash.
    """
    return {
        "session_id": validate_session_id(session_id),
        "block_index": validate_block_index(block_index),
        "timestamp": normalize_utc_timestamp(timestamp),
        "payload_hash": validate_sha256_hex(payload_hash, field_name="payload_hash"),
        "prev_hash": validate_sha256_hex(prev_hash, field_name="prev_hash"),
    }


def serialize_canonical_block_header(
    session_id: str,
    block_index: int,
    timestamp: datetime | str,
    payload_hash: str,
    prev_hash: str,
) -> bytes:
    """
    Serializes the validated canonical block header as compact sorted-key UTF-8 JSON.
    """
    header = build_canonical_block_header(
        session_id=session_id,
        block_index=block_index,
        timestamp=timestamp,
        payload_hash=payload_hash,
        prev_hash=prev_hash,
    )
    return json.dumps(
        header,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")


def compute_ledger_block_hash(
    session_id: str,
    block_index: int,
    timestamp: datetime | str,
    payload_hash: str,
    prev_hash: str,
) -> str:
    """
    Computes the lowercase SHA-256 hex digest of the canonical persistent-ledger
    block header.
    """
    canonical_bytes = serialize_canonical_block_header(
        session_id=session_id,
        block_index=block_index,
        timestamp=timestamp,
        payload_hash=payload_hash,
        prev_hash=prev_hash,
    )
    return hashlib.sha256(canonical_bytes).hexdigest()


def _is_exact_lower_sha256(value: Any, expected_lower_hex: str) -> bool:
    return (
        isinstance(value, str)
        and len(value) == 64
        and hmac.compare_digest(value, expected_lower_hex)
    )


def verify_ledger_records(
    session_id: str,
    ledger_rows: Sequence[Mapping[str, Any]],
    ballot_payloads: Sequence[str],
    session_exists: bool = True,
) -> Dict[str, Any]:
    """
    Verifies a session's ordered audit_ledger rows and compares encrypted payloads
    against ballots as multisets without returning payloads or voter data.

    Limitation: A database-resident hash chain alone detects partial tampering, gaps,
    broken links, and ballot-ledger divergence, but cannot detect a full database
    rewrite from block 0 or deletion of an entire tail without an external checkpoint.
    """
    sid = validate_session_id(session_id)
    block_count = len(ledger_rows)
    ballot_count = len(ballot_payloads)

    ledger_counts = Counter(row.get("encrypted_vote_payload") for row in ledger_rows)
    ballot_counts = Counter(ballot_payloads)
    missing_in_ledger_count = sum((ballot_counts - ledger_counts).values())
    extra_in_ledger_count = sum((ledger_counts - ballot_counts).values())

    def _result(
        *,
        valid: bool,
        head_block_hash: Optional[str],
        error_category: Optional[str],
        block_index: Optional[int],
        error_detail: Optional[str],
    ) -> Dict[str, Any]:
        return {
            "valid": valid,
            "session_id": sid,
            "block_count": block_count,
            "ballot_count": ballot_count,
            "head_block_hash": head_block_hash,
            "error_category": error_category,
            "block_index": block_index,
            "error_detail": error_detail,
            "missing_in_ledger_count": missing_in_ledger_count,
            "extra_in_ledger_count": extra_in_ledger_count,
        }

    if not session_exists:
        return _result(
            valid=False,
            head_block_hash=None,
            error_category="session_not_found",
            block_index=None,
            error_detail=f"Session '{sid}' not found.",
        )

    expected_index = 0
    expected_prev = GENESIS_PREV_HASH

    for row in ledger_rows:
        row_idx = row.get("block_index")
        if isinstance(row_idx, bool) or not isinstance(row_idx, int) or row_idx != expected_index:
            report_idx = (
                row_idx
                if (not isinstance(row_idx, bool) and isinstance(row_idx, int) and row_idx < expected_index)
                else expected_index
            )
            return _result(
                valid=False,
                head_block_hash=None,
                error_category="index_gap",
                block_index=report_idx,
                error_detail=f"Expected contiguous block_index {expected_index}, found {row_idx!r}.",
            )

        try:
            actual_payload_hash = compute_encrypted_payload_hash(row.get("encrypted_vote_payload"))  # type: ignore[arg-type]
        except LedgerHashError as exc:
            return _result(
                valid=False,
                head_block_hash=None,
                error_category="payload_hash_mismatch",
                block_index=row_idx,
                error_detail=f"Invalid encrypted payload at block_index {row_idx}: {exc}",
            )

        if not _is_exact_lower_sha256(row.get("payload_hash"), actual_payload_hash):
            return _result(
                valid=False,
                head_block_hash=None,
                error_category="payload_hash_mismatch",
                block_index=row_idx,
                error_detail=f"Stored payload_hash does not match SHA-256 of encrypted payload at block_index {row_idx}.",
            )

        if not _is_exact_lower_sha256(row.get("prev_hash"), expected_prev):
            return _result(
                valid=False,
                head_block_hash=None,
                error_category="prev_hash_mismatch",
                block_index=row_idx,
                error_detail=f"Stored prev_hash does not match expected predecessor hash at block_index {row_idx}.",
            )

        try:
            expected_block_hash = compute_ledger_block_hash(
                session_id=sid,
                block_index=row_idx,
                timestamp=row.get("timestamp"),  # type: ignore[arg-type]
                payload_hash=actual_payload_hash,
                prev_hash=expected_prev,
            )
        except LedgerHashError as exc:
            return _result(
                valid=False,
                head_block_hash=None,
                error_category="block_hash_mismatch",
                block_index=row_idx,
                error_detail=f"Invalid block header data at block_index {row_idx}: {exc}",
            )

        if not _is_exact_lower_sha256(row.get("block_hash"), expected_block_hash):
            return _result(
                valid=False,
                head_block_hash=None,
                error_category="block_hash_mismatch",
                block_index=row_idx,
                error_detail=f"Stored block_hash does not match canonical recomputed hash at block_index {row_idx}.",
            )

        expected_prev = expected_block_hash
        expected_index += 1

    if missing_in_ledger_count > 0 or extra_in_ledger_count > 0:
        offending_index: Optional[int] = None
        if extra_in_ledger_count > 0:
            remaining_ballots = Counter(ballot_counts)
            for row in ledger_rows:
                payload = row.get("encrypted_vote_payload")
                if remaining_ballots[payload] > 0:
                    remaining_ballots[payload] -= 1
                else:
                    offending_index = row.get("block_index")
                    break

        return _result(
            valid=False,
            head_block_hash=None,
            error_category="ballot_ledger_mismatch",
            block_index=offending_index,
            error_detail=(
                f"Encrypted payload multiset mismatch between ballots and audit_ledger "
                f"(missing_in_ledger={missing_in_ledger_count}, extra_in_ledger={extra_in_ledger_count})."
            ),
        )

    return _result(
        valid=True,
        head_block_hash=expected_prev if block_count > 0 else None,
        error_category=None,
        block_index=None,
        error_detail=None,
    )
