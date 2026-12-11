"""
voting/audit_ledger.py
M6 persistent audit-ledger hashing primitives.

Computes deterministic SHA-256 hashes over encrypted ballot payloads and canonical
block headers without including voter identities, candidate IDs, plaintext choices,
or encoded ballot bits.
"""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import re
from typing import Any, Dict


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
