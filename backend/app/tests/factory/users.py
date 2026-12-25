from uuid import uuid4

from faker import Faker

fake = Faker()


def create_fake_user():
    """Credentials for a new user; the tag keeps the unique columns apart when Faker repeats a name."""
    tag = uuid4().hex[:8]
    return {
        "username": f"{fake.user_name()[:23]}-{tag}",
        "password": fake.password(length=12),
        "email": f"{tag}.{fake.email()}",
    }
