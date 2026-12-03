from typing import Any, Dict, Optional
# pyrefly: ignore [missing-import]
from fastapi import FastAPI, Depends, HTTPException, status, Header
# pyrefly: ignore [missing-import]
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
import uuid
import os
# pyrefly: ignore [missing-import]
import jwt
# pyrefly: ignore [missing-import]
from jwt import PyJWKClient
from pydantic import BaseModel, Field

from voting.voting_engine import (
    VotingEngine,
    UnknownSessionError,
    InactiveSessionError,
    UnknownVoterError,
    IneligibleVoterError,
    DuplicateVoteError,
    UnknownCandidateError,
    CandidateNotAssignedError,
    InvalidChoiceError,
    UnknownOptionError,
    OptionNotAssignedError,
    VotingError,
)
from voting.pqc_mlkem import (
    CRYPTO_MODE_BB84_FERNET,
    CRYPTO_MODE_MLKEM_AES256GCM,
    DEFAULT_MLKEM_ALG,
    AuthenticatedElectionPublicKey,
    load_authenticated_public_key_from_file,
)
from cryptography.hazmat.primitives import serialization
from pathlib import Path

app = FastAPI(title="Voting M2 API")

from voting.classical_channel import MAX_FRAMES

def simulation_auth_key_provider(req_len: int) -> bytes:
    """
    Generates fresh cryptographically random bytes.
    This is locally generated simulation material, not a physical QKD KMS
    or a deployed pre-shared secret.
    """
    return os.urandom(max(req_len, 16 + MAX_FRAMES * 16))


def _load_configured_mlkem_public_key() -> AuthenticatedElectionPublicKey:
    """
    Loads and authenticates the election ML-KEM public key from explicit configuration.
    Never loads or stores private decapsulation keys in the runtime API.
    """
    bundle_path = os.environ.get("MLKEM_PUBLIC_KEY_BUNDLE_PATH")
    verify_key_path = os.environ.get("MLKEM_AUTHORITY_VERIFY_KEY_PATH")
    if bundle_path:
        if not verify_key_path:
            raise VotingError(
                "MLKEM_AUTHORITY_VERIFY_KEY_PATH is required to authenticate MLKEM_PUBLIC_KEY_BUNDLE_PATH."
            )
        verify_key = serialization.load_pem_public_key(Path(verify_key_path).read_bytes())
        return load_authenticated_public_key_from_file(
            bundle_path,
            authority_verify_key=verify_key,
        )

    pk_path = os.environ.get("MLKEM_PUBLIC_KEY_PATH")
    pk_sha256 = os.environ.get("MLKEM_PUBLIC_KEY_SHA256")
    kem_alg = os.environ.get("MLKEM_ALG", DEFAULT_MLKEM_ALG)
    if pk_path and pk_sha256:
        return load_authenticated_public_key_from_file(
            pk_path,
            expected_fingerprint_sha256=pk_sha256,
            kem_alg=kem_alg,
        )

    raise VotingError(
        "mlkem_aes256gcm mode requires authenticated public key configuration "
        "(MLKEM_PUBLIC_KEY_BUNDLE_PATH + MLKEM_AUTHORITY_VERIFY_KEY_PATH, or "
        "MLKEM_PUBLIC_KEY_PATH + MLKEM_PUBLIC_KEY_SHA256)."
    )


def create_default_engine():
    crypto_mode = os.environ.get("VOTING_CRYPTO_MODE", CRYPTO_MODE_BB84_FERNET).strip()
    if crypto_mode == CRYPTO_MODE_BB84_FERNET:
        return VotingEngine(
            use_postgres=True,
            auth_key_provider=simulation_auth_key_provider,
        )
    if crypto_mode == CRYPTO_MODE_MLKEM_AES256GCM:
        auth_pk = _load_configured_mlkem_public_key()
        return VotingEngine(
            use_postgres=True,
            crypto_mode=CRYPTO_MODE_MLKEM_AES256GCM,
            mlkem_public_key=auth_pk,
        )
    raise VotingError(f"Unsupported VOTING_CRYPTO_MODE '{crypto_mode}'.")

# Instantiate a global engine; using PostgreSQL backed engine as requested.
# The endpoint should be synchronous to avoid event loop issues with psycopg2.
try:
    engine = create_default_engine()
except Exception as e:
    engine = None
    print(f"Failed to initialize PostgreSQL VotingEngine: {e}")

class Principal(BaseModel):
    issuer: str
    subject: str
    permissions: list[str] = []

security = HTTPBearer(auto_error=False)

OIDC_ISSUER = os.environ.get("OIDC_ISSUER")
OIDC_AUDIENCE = os.environ.get("OIDC_AUDIENCE")
OIDC_JWKS_URL = os.environ.get("OIDC_JWKS_URL")

jwks_client = PyJWKClient(OIDC_JWKS_URL) if OIDC_JWKS_URL else None

def get_current_principal(credentials: HTTPAuthorizationCredentials = Depends(security)) -> Principal:
    if not credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated"
        )
    if not OIDC_ISSUER or not OIDC_AUDIENCE or not jwks_client:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="OIDC is not configured"
        )

    token = credentials.credentials
    try:
        signing_key = jwks_client.get_signing_key_from_jwt(token)
        payload = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            audience=OIDC_AUDIENCE,
            issuer=OIDC_ISSUER,
            options={"require": ["exp", "iss", "sub", "aud"]}
        )
        subject = payload.get("sub")
        if not subject:
            raise ValueError("Missing 'sub' claim")

        permissions = payload.get("permissions", [])
        return Principal(issuer=OIDC_ISSUER, subject=subject, permissions=permissions)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication failed"
        )

class VoteRequest(BaseModel):
    session_id: str = Field(..., description="The session ID to vote in")
    choice_id: Optional[str] = None
    candidate_id: Optional[str] = None
    option_id: Optional[str] = None

def require_admin(principal: Principal = Depends(get_current_principal)) -> Principal:
    if "admin" not in principal.permissions:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin permission required"
        )
    return principal

class SessionStatusUpdateRequest(BaseModel):
    status: str
    reason: Optional[str] = None

class LegalHoldRequest(BaseModel):
    active: bool

@app.get("/sessions")
def get_voter_sessions_endpoint(
    principal: Principal = Depends(get_current_principal)
):
    if not engine or not getattr(engine, 'repo', None):
        raise HTTPException(status_code=500, detail="Database not initialized")

    voter_id = engine.repo.get_voter_id_by_identity(principal.issuer, principal.subject)
    if not voter_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Unknown identity"
        )

    sessions = engine.repo.get_voter_sessions(voter_id)
    return {"sessions": sessions}

@app.get("/sessions/{session_id}")
def get_voter_session_details_endpoint(
    session_id: str,
    principal: Principal = Depends(get_current_principal)
):
    if not engine or not getattr(engine, 'repo', None):
        raise HTTPException(status_code=500, detail="Database not initialized")

    voter_id = engine.repo.get_voter_id_by_identity(principal.issuer, principal.subject)
    if not voter_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Unknown identity"
        )

    session_details = engine.repo.get_voter_session_details(voter_id, session_id)
    if not session_details:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Session not found or not assigned to this voter"
        )

    return session_details

@app.post("/vote")
def cast_vote_endpoint(
    request: VoteRequest,
    idempotency_key: uuid.UUID = Header(alias="Idempotency-Key"),
    principal: Principal = Depends(get_current_principal)
):
    if not engine or not getattr(engine, 'repo', None):
        raise HTTPException(status_code=500, detail="Database not initialized")

    # Map the authenticated principal to an internal voter_id
    voter_id = engine.repo.get_voter_id_by_identity(principal.issuer, principal.subject)
    if not voter_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Unknown identity"
        )

    try:
        # Call the existing synchronous engine method
        result = engine.cast_vote(
            session_id=request.session_id,
            voter_id=voter_id,
            choice_id=request.choice_id,
            candidate_id=request.candidate_id,
            option_id=request.option_id,
            idempotency_key=str(idempotency_key)
        )
        return result
    except UnknownSessionError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except (UnknownVoterError, IneligibleVoterError) as e:
        raise HTTPException(status_code=403, detail=str(e))
    except DuplicateVoteError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except (
        InvalidChoiceError,
        UnknownOptionError,
        OptionNotAssignedError,
        UnknownCandidateError,
        CandidateNotAssignedError,
    ) as e:
        raise HTTPException(status_code=422, detail=str(e))
    except InactiveSessionError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except VotingError as e:
        # Other base domain errors generally map to 422 if it's a validation error
        # like "Multiple vote choices supplied" or similar parameter errors.
        raise HTTPException(status_code=422, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail="Internal server error")

@app.post("/admin/sessions/{session_id}/status")
def admin_update_session_status(
    session_id: str,
    request: SessionStatusUpdateRequest,
    principal: Principal = Depends(require_admin)
):
    if not engine or not getattr(engine, 'repo', None):
        raise HTTPException(status_code=500, detail="Database not initialized")

    try:
        engine.repo.update_session_status(
            session_id=session_id,
            new_status=request.status,
            approver_id=principal.subject,
            reason=request.reason
        )
        return {"status": "success"}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail="Internal server error")

@app.post("/admin/sessions/{session_id}/certify")
def admin_certify_session(
    session_id: str,
    principal: Principal = Depends(require_admin)
):
    if not engine or not getattr(engine, 'repo', None):
        raise HTTPException(status_code=500, detail="Database not initialized")

    try:
        engine.repo.certify_session(
            session_id=session_id,
            approver_id=principal.subject
        )
        return {"status": "success"}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail="Internal server error")

@app.post("/admin/sessions/{session_id}/legal-hold")
def admin_toggle_legal_hold(
    session_id: str,
    request: LegalHoldRequest,
    principal: Principal = Depends(require_admin)
):
    if not engine or not getattr(engine, 'repo', None):
        raise HTTPException(status_code=500, detail="Database not initialized")

    try:
        engine.repo.toggle_legal_hold(
            session_id=session_id,
            active=request.active,
            approver_id=principal.subject
        )
        return {"status": "success"}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail="Internal server error")

@app.get('/admin/check-auth')
def admin_check_auth(principal: Principal = Depends(require_admin)):
    if os.environ.get("DEV_ADMIN_CHECK_ENABLED") != "1":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Not Found"
        )
    return {'status': 'success', 'message': 'Admin check passed'}