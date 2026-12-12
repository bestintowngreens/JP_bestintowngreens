from supabase import create_client, Client
from app.core.config import settings


def get_supabase() -> Client:
    """Create a fresh Supabase client per request.
    Avoids HTTP/2 connection corruption from reused stale connections."""
    return create_client(settings.SUPABASE_URL, settings.SUPABASE_SERVICE_KEY)