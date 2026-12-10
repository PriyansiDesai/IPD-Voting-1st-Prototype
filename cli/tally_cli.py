"""
tally_cli.py
Authorized offline tallying CLI for M5 `mlkem_aes256gcm` encrypted ballots.

Loads the election ML-KEM private key from an external PEM file outside PostgreSQL
and computes aggregate session tallies without retaining or printing per-voter choices
or private key material.
"""

import argparse
import getpass
import json
import os
import sys

from voting.pqc_mlkem import CRYPTO_MODE_MLKEM_AES256GCM, load_tally_private_key
from voting.voting_engine import VotingEngine


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Authorized offline tallying for M5 ML-KEM + AES-256-GCM encrypted ballots."
    )
    parser.add_argument("session_id", help="Voting session ID to tally")
    parser.add_argument(
        "--private-key-file",
        required=True,
        help="Path to external PKCS#8 PEM ML-KEM private decapsulation key (kept outside DB)",
    )
    parser.add_argument(
        "--prompt-password",
        action="store_true",
        help="Prompt interactively for private key passphrase if PEM is encrypted",
    )
    parser.add_argument(
        "--allow-incomplete",
        action="store_true",
        help="Allow tallying sessions not yet in COMPLETED status",
    )
    args = parser.parse_args()

    if not os.environ.get("DATABASE_URL") and not os.environ.get("USE_MEMORY_STORAGE"):
        print(
            "Error: Set DATABASE_URL (or USE_MEMORY_STORAGE=1 for local testing).",
            file=sys.stderr,
        )
        sys.exit(1)

    password = getpass.getpass("Private key passphrase: ").encode("utf-8") if args.prompt_password else None
    private_key = load_tally_private_key(args.private_key_file, password=password)

    engine = VotingEngine(crypto_mode=CRYPTO_MODE_MLKEM_AES256GCM)
    result = engine.tally_mlkem_session(
        session_id=args.session_id,
        private_key=private_key,
        require_completed=not args.allow_incomplete,
    )
    print(json.dumps(result, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
