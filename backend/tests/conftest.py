import os

import pytest


@pytest.fixture(scope="session", autouse=True)
def require_test_database():
    assert os.getenv("POSTGRES_DB") == "lifequest_test"
    assert os.getenv("POSTGRES_PORT") == os.getenv("TEST_POSTGRES_PORT", "55433")
    assert os.getenv("LIFE_QUEST_DEMO") == "true"
