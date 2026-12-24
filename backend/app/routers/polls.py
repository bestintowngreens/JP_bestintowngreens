from typing import Dict

from fastapi import APIRouter, Depends, HTTPException, Request
from app.core.rate_limit import limiter
from pydantic import BaseModel, Field

from app.core.auth import get_current_user_id
from app.core.supabase_client import get_supabase

router = APIRouter()

# Each poll lists its allowed choices. Votes for anything else are refused.
POLLS: Dict[str, dict] = {
    "custom-combo-first": {
        "question": "How should we start the custom combo builder?",
        "options": {
            "budget-199": "Start at ₹199",
            "budget-299": "Start at ₹299",
            "budget-399": "Start at ₹399",
            "any-budget": "Any budget I choose",
        },
    },
}


class VoteIn(BaseModel):
    choice: str = Field(min_length=1, max_length=40)


def _poll(key: str) -> dict:
    poll = POLLS.get(key)
    if not poll:
        raise HTTPException(404, "That poll isn't open.")
    return poll


@router.get("/{key}")
@limiter.limit("60/minute")
def results(request: Request, key: str):
    """Public counts for a poll. No names, only totals per choice."""
    poll = _poll(key)
    rows = get_supabase().table("poll_votes").select("choice").eq("poll_key", key).execute().data or []
    counts = {opt: 0 for opt in poll["options"]}
    for row in rows:
        if row["choice"] in counts:
            counts[row["choice"]] += 1
    return {
        "question": poll["question"],
        "total": sum(counts.values()),
        "options": [{"id": k, "label": v, "votes": counts[k]} for k, v in poll["options"].items()],
    }


@router.get("/{key}/mine")
@limiter.limit("30/minute")
def my_choice(request: Request, key: str, user_id: str = Depends(get_current_user_id)):
    _poll(key)
    rows = (
        get_supabase()
        .table("poll_votes")
        .select("choice")
        .eq("poll_key", key)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return {"choice": rows[0]["choice"] if rows else None}


@router.post("/{key}/vote")
@limiter.limit("10/minute")
def vote(request: Request, key: str, body: VoteIn, user_id: str = Depends(get_current_user_id)):
    poll = _poll(key)
    if body.choice not in poll["options"]:
        raise HTTPException(400, "That choice isn't on this poll.")
    get_supabase().table("poll_votes").upsert(
        {"poll_key": key, "user_id": user_id, "choice": body.choice},
        on_conflict="poll_key,user_id",
    ).execute()
    return {"ok": True, "choice": body.choice}
