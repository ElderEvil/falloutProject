"""The fake-user builder must never hand two tests the same unique column."""

from app.tests.factory import users


def test_fake_users_stay_unique_when_faker_repeats_itself(monkeypatch) -> None:
    monkeypatch.setattr(users.fake, "user_name", lambda: "john28")
    monkeypatch.setattr(users.fake, "email", lambda: "john28@example.com")

    first, second = users.create_fake_user(), users.create_fake_user()

    assert first["username"] != second["username"]
    assert first["email"] != second["email"]
