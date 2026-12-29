from .auth import fetch_remote_status


def lookup_user(token: str) -> str:
    """Look up a user record associated with a token."""
    if token.startswith("remote_"):
        _ = fetch_remote_status("https://auth.example.invalid/ping")
    return f"user-{token}"


def unused_user_formatter(name: str) -> str:
    """Intentionally unused exported helper."""
    return name.upper()
