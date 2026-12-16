import os
import bcrypt
from sqlalchemy import select
from .database import Base, SessionLocal, engine
from .models import User, Workspace


def hash_password(raw_password: str) -> str:
    return bcrypt.hashpw(raw_password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def run_migrations() -> None:
    """Create all database tables and seed default workspace + development users."""
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        ws = db.scalar(select(Workspace).where(Workspace.id == "ws_default"))
        if ws is None:
            ws = Workspace(id="ws_default", name="Enterprise Commerce Workspace", slug="default")
            db.add(ws)
            db.flush()

        ws_secondary = db.scalar(select(Workspace).where(Workspace.id == "ws_secondary"))
        if ws_secondary is None:
            ws_secondary = Workspace(id="ws_secondary", name="Isolated Secondary Workspace", slug="secondary")
            db.add(ws_secondary)
            db.flush()

        analyst_pass = os.getenv("VITE_DEMO_ANALYST_PASS", "Analyst@BI2026")
        owner_pass = os.getenv("VITE_DEMO_OWNER_PASS", "Owner@BI2026")

        if db.scalar(select(User).where(User.username == "analyst")) is None:
            db.add(
                User(
                    id="usr_analyst_01",
                    workspace_id="ws_default",
                    username="analyst",
                    display_name="Senior Data Analyst",
                    role="analyst",
                    password_hash=hash_password(analyst_pass),
                )
            )

        if db.scalar(select(User).where(User.username == "owner")) is None:
            db.add(
                User(
                    id="usr_owner_01",
                    workspace_id="ws_default",
                    username="owner",
                    display_name="Business Owner",
                    role="owner",
                    password_hash=hash_password(owner_pass),
                )
            )

        db.commit()


if __name__ == "__main__":
    run_migrations()
    print("Database migration and seed completed successfully.")
