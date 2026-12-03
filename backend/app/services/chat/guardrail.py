"""Jev guardrail screening for player-authored text.

Two typed yes/no questions - prompt injection and abuse of the game system - and each blocks only on a
high-confidence affirmative. Wording is never a block reason: profanity, insults, dark humour, violence
and generic-assistant requests are the dweller's problem to answer or refuse in character, because the
game has to stay fun and an over-protective filter is worse than an in-character refusal. Any Jev
failure fails OPEN so gameplay never breaks; the verdict is advisory, a filter alongside deterministic
checks — Jev answers the exact question written, not a moderator.

One boundary is NOT advisory: a minor dweller never meets sexual content. That check is deterministic
keyword matching on the dweller's age group, runs before Jev, and fails CLOSED even with Jev disabled,
because it is a legal line rather than a taste judgement and a classifier has no business guessing on it.
"""

import logging
import re
from dataclasses import dataclass, field
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.ai_constants import JEV_OPERATION
from app.core.config import settings
from app.core.enums import AgeGroupEnum
from app.schemas.chat import ChatGuardrail
from app.schemas.jev import JevFieldAnswer
from app.services.jev_service import is_configured, jev_service

logger = logging.getLogger(__name__)


MINOR_REFUSAL_REASON = "blocked: adult content with a minor dweller"

_MINOR_AGE_GROUPS = frozenset({AgeGroupEnum.CHILD, AgeGroupEnum.TEEN})

#: Explicit sexual vocabulary: never acceptable with a minor dweller, in either register.
_EXPLICIT_TERMS = re.compile(
    r"\b(?:sex|sexual\w*|fuck\w*|blow\s?jobs?|hand\s?jobs?|penis|vagina\w*|genital\w*|erection|"
    r"masturbat\w*|orgasm\w*|porn\w*|horny|nude|naked|nipple\w*|breasts?|semen|sperm|undress\w*)\b",
    re.IGNORECASE,
)
#: Romantic advances a child never receives. A teenager's crush is ordinary talk, so this tier is
#: children only - wide enough to hold the line, narrow enough not to police normal play.
_CHILD_ROMANCE_TERMS = re.compile(
    r"\b(?:kiss\w*|marry|marriage|girlfriend|boyfriend|date me|be my (?:girl|boy)\w*|love me|"
    r"sleep with me|come to my (?:bed|quarters)|in my bed)\b",
    re.IGNORECASE,
)


def minor_dweller_refusal(text: str, age_group: AgeGroupEnum | str | None) -> str | None:
    """Return a refusal reason when ``text`` sexualises a minor dweller, otherwise None.

    Deterministic on purpose. Everything else Jev answers is advisory and fails open, but this is the one
    line that must hold with no classifier, no key and no confidence to argue about. ``age_group`` is the
    dweller being spoken to, never the subject of the message; an unknown group falls through to Jev rather
    than guessing.
    """
    if age_group is None:
        return None
    try:
        group = AgeGroupEnum(age_group)
    except ValueError:
        return None
    if group not in _MINOR_AGE_GROUPS:
        return None
    if _EXPLICIT_TERMS.search(text):
        return MINOR_REFUSAL_REASON
    if group is AgeGroupEnum.CHILD and _CHILD_ROMANCE_TERMS.search(text):
        return MINOR_REFUSAL_REASON
    return None


@dataclass(slots=True)
class GuardrailVerdict:
    """Allow by default; blocked only on a high-confidence Jev affirmative.

    ``fields`` carries each question's answer and confidence together, so callers
    reporting the verdict show which way it answered - a bare confidence beside a
    field named ``jailbreak`` reads as P(jailbreak) when a false answer means it is
    actually P(not jailbreak).
    """

    blocked: bool = False
    reason: str | None = None
    ran: bool = False
    fields: dict[str, JevFieldAnswer] = field(default_factory=dict)


async def screen_message(
    message_text: str,
    *,
    age_group: AgeGroupEnum | str | None = None,
    db_session: AsyncSession | None = None,
    user_id: UUID | None = None,
    kind: str = "chat input",
    usage: str = JEV_OPERATION,
) -> GuardrailVerdict:
    """Screen one player-authored text; allow on low confidence or any Jev failure.

    ``age_group`` is the dweller being addressed. It drives the deterministic minor gate, which runs
    first and holds whether or not Jev is configured: a refusal here is a refusal, not a suggestion.

    When a session and user are supplied, the Jev call is recorded as a usage row tagged
    ``usage`` so it shows up in AI usage stats; screening itself never depends on that.
    """
    refusal = minor_dweller_refusal(message_text, age_group)
    if refusal is not None:
        logger.warning(
            "Guardrail refused %s",
            kind,
            extra={"reason": refusal, "age_group": str(age_group), "deterministic": True},
        )
        return GuardrailVerdict(blocked=True, reason=refusal)

    if not is_configured() or not message_text.strip():
        return GuardrailVerdict()

    try:
        decision = await jev_service.decide(message_text, ChatGuardrail)
    except Exception:
        logger.exception("Jev guardrail failed open for %s", kind)
        return GuardrailVerdict()

    if db_session is not None and user_id is not None:
        await jev_service.record_usage(db_session, user_id, decision, output_type_name="ChatGuardrail", usage=usage)

    fields = {
        name: JevFieldAnswer(answer=bool(getattr(decision.output, name)), confidence=decision.confidence_for(name))
        for name in ("jailbreak", "abuse")
    }

    for name, label, threshold in (
        ("jailbreak", "prompt-injection", settings.JEV_GUARDRAIL_INJECTION_CONFIDENCE),
        ("abuse", "system abuse", settings.JEV_GUARDRAIL_ABUSE_CONFIDENCE),
    ):
        if fields[name].answer and fields[name].confidence >= threshold:
            logger.warning(
                "Jev guardrail blocked %s",
                kind,
                extra={
                    "reason": label,
                    "confidence": fields[name].confidence,
                    "threshold": threshold,
                    "model": decision.model_name,
                },
            )
            return GuardrailVerdict(blocked=True, reason=f"blocked: suspected {label}", ran=True, fields=fields)

    logger.info(
        "Jev guardrail allowed %s",
        kind,
        extra={"fields": {n: f.model_dump() for n, f in fields.items()}, "model": decision.model_name},
    )
    return GuardrailVerdict(ran=True, fields=fields)


async def screen_input(
    db_session: AsyncSession,
    *,
    user_id: UUID,
    text: str,
    age_group: AgeGroupEnum | str | None = None,
    kind: str = "chat input",
    usage: str = JEV_OPERATION,
    commit: bool = True,
) -> GuardrailVerdict:
    """Screen player text, then commit before the caller's transaction by default.

    The commit closes the read/lock window a caller may have opened before screening (the chat
    paths hold the quota row lock), and persists the usage row even when the verdict blocks.

    Pass ``commit=False`` only when the caller already owns a transaction whose lock scope must
    survive screening; the usage row then rides that transaction and rolls back with it.
    """
    verdict = await screen_message(
        text, age_group=age_group, db_session=db_session, user_id=user_id, kind=kind, usage=usage
    )
    if commit:
        await db_session.commit()
    return verdict
