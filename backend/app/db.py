import os
from functools import lru_cache

from sqlalchemy import create_engine
from sqlalchemy.engine import URL
from sqlalchemy.orm import Session


def database_url() -> URL:
    return URL.create(
        "postgresql+psycopg",
        username=os.getenv("POSTGRES_USER", "lifequest"),
        password=os.environ["POSTGRES_PASSWORD"],
        host="127.0.0.1",
        port=int(os.getenv("POSTGRES_PORT", "55432")),
        database=os.getenv("POSTGRES_DB", "lifequest_dev"),
        query={"connect_timeout": "3"},
    )


@lru_cache
def engine():
    return create_engine(database_url(), pool_pre_ping=True)


def session():
    with Session(engine()) as db:
        yield db
