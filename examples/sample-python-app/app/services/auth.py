import requests
from .users import lookup_user


def verify_token(token: str) -> str:
    """Verify an API bearer token and return the owner name."""
    if not token:
        return "anonymous"
    return lookup_user(token)


def fetch_remote_status(url: str) -> int:
    resp = requests.get(url, timeout=5)
    return resp.status_code
