import smtplib
from datetime import timedelta
from email.message import EmailMessage
from uuid import UUID, uuid4

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import case, delete, or_, select
from sqlalchemy.dialects.postgresql import insert

from .main import Db, TabOwner, cookie, csrf_guard, digest, issue_session, now
from .models import Account, AccountToken, AuthLimit, DemoSession

router = APIRouter(prefix="/api/v1/accounts", dependencies=[Depends(csrf_guard)])
hasher = PasswordHasher()
dummy_hash = hasher.hash(str(uuid4()))


class Address(BaseModel):
    email: EmailStr = Field(max_length=254)


class Credentials(Address):
    password: str = Field(min_length=12, max_length=128)


class Token(BaseModel):
    token: UUID


class Reset(Token):
    password: str = Field(min_length=12, max_length=128)


def limit(db, request, action, email=""):
    window = int(now().timestamp()) // 900
    address = request.client.host if request.client else "unknown"
    for subject, maximum in [(f"ip:{address}", 50), (f"email:{email}", 8)]:
        if subject == "email:":
            continue
        key = digest(f"{action}:{subject}")
        stmt = insert(AuthLimit).values(key=key, window=window, attempts=1)
        stmt = stmt.on_conflict_do_update(
            index_elements=["key"],
            set_={
                "attempts": case(
                    (AuthLimit.window < window, 1), else_=AuthLimit.attempts + 1
                ),
                "window": window,
            },
            where=or_(
                AuthLimit.window < window,
                (AuthLimit.window == window) & (AuthLimit.attempts < maximum),
            ),
        ).returning(AuthLimit.key)
        if db.scalar(stmt) is None:
            db.commit()
            raise HTTPException(
                429, "Too many attempts", headers={"Retry-After": "900"}
            )
    db.commit()


def mail_token(db, account, purpose):
    token = uuid4()
    db.execute(
        delete(AccountToken).where(
            AccountToken.owner == account.id, AccountToken.purpose == purpose
        )
    )
    db.add(
        AccountToken(
            digest=digest(str(token)),
            owner=account.id,
            purpose=purpose,
            expires_at=now() + timedelta(minutes=30),
        )
    )
    mail = EmailMessage()
    mail["Subject"] = f"LIFE QUEST: {purpose}"
    mail["From"] = "life-quest@example.invalid"
    mail["To"] = account.email
    mail.set_content(f"Код для формы LIFE QUEST: {token}\nДействует 30 минут.")
    try:
        # Dedicated local capture service. No configurable relay or external delivery.
        with smtplib.SMTP("127.0.0.1", 1025, timeout=3) as smtp:
            smtp.send_message(mail)
    except OSError:
        raise HTTPException(503, "Local mail unavailable") from None
    db.commit()


def consume(db, token, purpose):
    key = digest(str(token))
    token_row = db.get(AccountToken, key)
    if token_row is None:
        raise HTTPException(400, "Invalid or expired code")
    account = db.get(Account, token_row.owner, with_for_update=True)
    valid = db.scalar(
        delete(AccountToken)
        .where(
            AccountToken.digest == key,
            AccountToken.purpose == purpose,
            AccountToken.expires_at > now(),
        )
        .returning(AccountToken.digest)
    )
    if account is None or valid is None:
        raise HTTPException(400, "Invalid or expired code")
    return account


@router.post("/register", status_code=202)
def register(body: Credentials, request: Request, db: Db):
    email = body.email.lower()
    limit(db, request, "register", email)
    stmt = insert(Account).values(email=email, password_hash=hasher.hash(body.password))
    account = db.scalar(
        stmt.on_conflict_do_nothing(index_elements=["email"]).returning(Account)
    )
    if account is not None:
        mail_token(db, account, "verify")
    return {"accepted": True}


@router.post("/verify")
def verify(body: Token, request: Request, db: Db):
    limit(db, request, "verify")
    account = consume(db, body.token, "verify")
    account.verified = True
    db.commit()
    return {"verified": True}


@router.post("/login")
def login(body: Credentials, request: Request, response: Response, db: Db):
    email = body.email.lower()
    limit(db, request, "login", email)
    account = db.scalar(select(Account).where(Account.email == email).with_for_update())
    try:
        hasher.verify(account.password_hash if account else dummy_hash, body.password)
    except VerificationError:
        raise HTTPException(401, "Invalid credentials") from None
    if account is None or not account.verified:
        raise HTTPException(401, "Invalid credentials")
    issue_session(request, response, db, account.id)
    return {"account": account.id}


@router.post("/forgot", status_code=202)
def forgot(body: Address, request: Request, db: Db):
    email = body.email.lower()
    limit(db, request, "forgot", email)
    account = db.scalar(select(Account).where(Account.email == email).with_for_update())
    if account is not None:
        mail_token(db, account, "reset" if account.verified else "verify")
    return {"accepted": True}


@router.post("/reset")
def reset(body: Reset, request: Request, db: Db):
    limit(db, request, "reset")
    account = consume(db, body.token, "reset")
    account.password_hash = hasher.hash(body.password)
    db.execute(delete(DemoSession).where(DemoSession.owner == account.id))
    db.commit()
    return {"reset": True}


@router.get("/sessions")
def sessions(request: Request, owner: TabOwner, db: Db):
    current = digest(request.cookies[cookie])
    active = db.scalars(
        select(DemoSession).where(
            DemoSession.owner == owner, DemoSession.expires_at > now()
        )
    )
    return [
        {
            "id": digest(row.digest),
            "expires_at": row.expires_at,
            "current": row.digest == current,
        }
        for row in active
    ]


@router.delete("/sessions/{session_id}", status_code=204)
def revoke(session_id: str, request: Request, owner: TabOwner, db: Db):
    active = db.scalars(select(DemoSession).where(DemoSession.owner == owner))
    target = next((row for row in active if digest(row.digest) == session_id), None)
    if target is None:
        raise HTTPException(404, "Session not found")
    is_current = target.digest == digest(request.cookies[cookie])
    db.delete(target)
    db.commit()
    response = Response(status_code=204)
    if is_current:
        response.delete_cookie(
            cookie, path="/api", secure=request.url.scheme == "https"
        )
    return response
