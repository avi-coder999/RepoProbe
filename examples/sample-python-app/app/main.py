from app.services.auth import verify_token
from app.utils import normalize_name


def start() -> str:
    """Start the sample API service."""
    user = verify_token("tok_demo")
    return normalize_name(user)


if __name__ == "__main__":
    print(start())
