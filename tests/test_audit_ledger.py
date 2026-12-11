from datetime import datetime, timedelta, timezone
import hashlib
import inspect
import json
from pathlib import Path
import sys
import unittest

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from voting.audit_ledger import (
    GENESIS_PREV_HASH,
    LedgerHashError,
    build_canonical_block_header,
    compute_encrypted_payload_hash,
    compute_ledger_block_hash,
    normalize_utc_timestamp,
    serialize_canonical_block_header,
)


class TestAuditLedgerHashing(unittest.TestCase):
    SAMPLE_ENVELOPE = json.dumps(
        {
            "aead": "AES-256-GCM",
            "ciphertext": "YWJjZA==",
            "kdf": "HKDF-SHA256",
            "kem_alg": "ML-KEM-768",
            "kem_ciphertext": "ZGVmZw==",
            "key_id": "a" * 64,
            "mode": "mlkem_aes256gcm",
            "nonce": "MTIzNDU2Nzg5MDEy",
            "version": "m5-mlkem-aes256gcm-v1",
        },
        sort_keys=True,
        separators=(",", ":"),
    )

    def test_encrypted_payload_hash_exact_utf8_and_repeatable(self):
        expected = hashlib.sha256(self.SAMPLE_ENVELOPE.encode("utf-8")).hexdigest()
        h1 = compute_encrypted_payload_hash(self.SAMPLE_ENVELOPE)
        h2 = compute_encrypted_payload_hash(self.SAMPLE_ENVELOPE)

        self.assertEqual(h1, expected)
        self.assertEqual(h1, h2)
        self.assertEqual(h1, h1.lower())
        self.assertEqual(len(h1), 64)

        # Exact-string hashing must preserve whitespace differences (never strip)
        self.assertNotEqual(
            compute_encrypted_payload_hash(self.SAMPLE_ENVELOPE + " "),
            h1,
        )
        # Payload change changes payload hash
        self.assertNotEqual(
            compute_encrypted_payload_hash(self.SAMPLE_ENVELOPE.replace("YWJjZA==", "eHl6dw==")),
            h1,
        )

    def test_canonical_header_serialization_and_repeatable_block_hash(self):
        payload_hash = compute_encrypted_payload_hash(self.SAMPLE_ENVELOPE)
        ts = datetime(2026, 12, 11, 13, 50, 27, 123456, tzinfo=timezone.utc)

        canonical_bytes = serialize_canonical_block_header(
            session_id="SESS-2026-01",
            block_index=0,
            timestamp=ts,
            payload_hash=payload_hash,
            prev_hash=GENESIS_PREV_HASH,
        )
        expected_json = (
            '{"block_index":0,'
            f'"payload_hash":"{payload_hash}",'
            f'"prev_hash":"{GENESIS_PREV_HASH}",'
            '"session_id":"SESS-2026-01",'
            '"timestamp":"2026-12-11T13:50:27.123456+00:00"}'
        ).encode("utf-8")
        self.assertEqual(canonical_bytes, expected_json)

        b1 = compute_ledger_block_hash(
            session_id="SESS-2026-01",
            block_index=0,
            timestamp=ts,
            payload_hash=payload_hash,
            prev_hash=GENESIS_PREV_HASH,
        )
        b2 = compute_ledger_block_hash(
            session_id="SESS-2026-01",
            block_index=0,
            timestamp=ts,
            payload_hash=payload_hash.upper(),
            prev_hash=GENESIS_PREV_HASH.upper(),
        )
        self.assertEqual(b1, hashlib.sha256(expected_json).hexdigest())
        self.assertEqual(b1, b2)
        self.assertEqual(b1, b1.lower())
        self.assertEqual(len(b1), 64)

    def test_header_and_payload_changes_alter_block_hash(self):
        payload_hash = compute_encrypted_payload_hash(self.SAMPLE_ENVELOPE)
        ts = datetime(2026, 12, 11, 13, 50, 27, 0, tzinfo=timezone.utc)
        base_hash = compute_ledger_block_hash(
            session_id="SESS-001",
            block_index=1,
            timestamp=ts,
            payload_hash=payload_hash,
            prev_hash="b" * 64,
        )

        # Changing any single field produces a distinct hash
        self.assertNotEqual(
            compute_ledger_block_hash("SESS-002", 1, ts, payload_hash, "b" * 64),
            base_hash,
        )
        self.assertNotEqual(
            compute_ledger_block_hash("SESS-001", 2, ts, payload_hash, "b" * 64),
            base_hash,
        )
        self.assertNotEqual(
            compute_ledger_block_hash("SESS-001", 1, ts + timedelta(microseconds=1), payload_hash, "b" * 64),
            base_hash,
        )
        alt_payload_hash = compute_encrypted_payload_hash(self.SAMPLE_ENVELOPE + "!")
        self.assertNotEqual(
            compute_ledger_block_hash("SESS-001", 1, ts, alt_payload_hash, "b" * 64),
            base_hash,
        )
        self.assertNotEqual(
            compute_ledger_block_hash("SESS-001", 1, ts, payload_hash, "c" * 64),
            base_hash,
        )

    def test_timestamp_normalization_across_offsets_and_formats(self):
        utc_dt = datetime(2026, 12, 11, 13, 50, 27, 0, tzinfo=timezone.utc)
        ist_dt = utc_dt.astimezone(timezone(timedelta(hours=5, minutes=30)))
        est_dt = utc_dt.astimezone(timezone(timedelta(hours=-5)))
        expected_iso = "2026-12-11T13:50:27.000000+00:00"

        equivalent_inputs = [
            utc_dt,
            ist_dt,
            est_dt,
            "2026-12-11T13:50:27Z",
            "2026-12-11T13:50:27.000000Z",
            "2026-12-11T13:50:27+00:00",
            "2026-12-11T19:20:27+05:30",
            "2026-12-11T08:50:27.000000-05:00",
        ]
        payload_hash = compute_encrypted_payload_hash(self.SAMPLE_ENVELOPE)
        hashes = set()
        for raw_ts in equivalent_inputs:
            self.assertEqual(normalize_utc_timestamp(raw_ts), expected_iso)
            hashes.add(
                compute_ledger_block_hash(
                    session_id="SESS-TZ",
                    block_index=0,
                    timestamp=raw_ts,
                    payload_hash=payload_hash,
                    prev_hash=GENESIS_PREV_HASH,
                )
            )
        self.assertEqual(len(hashes), 1)

    def test_invalid_inputs_raise_ledger_hash_error(self):
        valid_hash = "a" * 64
        valid_ts = datetime(2026, 12, 11, 13, 50, 27, tzinfo=timezone.utc)

        for bad_payload in ["", None, 123, b"bytes"]:
            with self.assertRaises(LedgerHashError):
                compute_encrypted_payload_hash(bad_payload)  # type: ignore[arg-type]

        for bad_sid in ["", "   ", " SESS-1", "SESS-1 ", None, 42]:
            with self.assertRaises(LedgerHashError):
                compute_ledger_block_hash(bad_sid, 0, valid_ts, valid_hash, GENESIS_PREV_HASH)  # type: ignore[arg-type]

        for bad_idx in [-1, True, False, 1.5, "0", None]:
            with self.assertRaises(LedgerHashError):
                compute_ledger_block_hash("SESS-1", bad_idx, valid_ts, valid_hash, GENESIS_PREV_HASH)  # type: ignore[arg-type]

        for bad_ts in [
            datetime(2026, 12, 11, 13, 50, 27),  # naive datetime
            "2026-12-11T13:50:27",               # naive ISO string
            "2026-12-11",                        # date-only string
            "",
            "   ",
            "not-a-timestamp",
            None,
            1700000000,
        ]:
            with self.assertRaises(LedgerHashError):
                compute_ledger_block_hash("SESS-1", 0, bad_ts, valid_hash, GENESIS_PREV_HASH)  # type: ignore[arg-type]

        for bad_hex in [
            "",
            "a" * 63,
            "a" * 65,
            "g" * 64,
            "0x" + ("a" * 62),
            " " + ("a" * 64),
            None,
        ]:
            with self.assertRaises(LedgerHashError):
                compute_ledger_block_hash("SESS-1", 0, valid_ts, bad_hex, GENESIS_PREV_HASH)  # type: ignore[arg-type]
            with self.assertRaises(LedgerHashError):
                compute_ledger_block_hash("SESS-1", 0, valid_ts, valid_hash, bad_hex)  # type: ignore[arg-type]

    def test_hashing_inputs_exclude_voter_and_choice_fields(self):
        payload_hash = compute_encrypted_payload_hash(self.SAMPLE_ENVELOPE)
        ts = datetime(2026, 12, 11, 13, 50, 27, tzinfo=timezone.utc)
        header = build_canonical_block_header(
            session_id="SESS-PRIV",
            block_index=0,
            timestamp=ts,
            payload_hash=payload_hash,
            prev_hash=GENESIS_PREV_HASH,
        )

        self.assertEqual(
            set(header.keys()),
            {"session_id", "block_index", "timestamp", "payload_hash", "prev_hash"},
        )
        forbidden = {"voter_id", "candidate_id", "option_id", "choice", "choice_id", "encoded_bits"}
        for fn in (build_canonical_block_header, serialize_canonical_block_header, compute_ledger_block_hash):
            params = set(inspect.signature(fn).parameters.keys())
            self.assertTrue(params.isdisjoint(forbidden), f"Unexpected params in {fn.__name__}: {params}")
        self.assertTrue(set(header.keys()).isdisjoint(forbidden))


if __name__ == "__main__":
    unittest.main()
