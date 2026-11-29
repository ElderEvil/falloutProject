"""Spoken text for synthesis: dweller messages mark roleplay stage directions with ``*...*``.

Those beats are prose for the reader, not speech, so synthesis drops every span
before the text reaches a provider. Stored messages keep the markup untouched;
only the audio path cleans it.
"""

import re

_STAGE_DIRECTION = re.compile(r"\*.*?\*", re.DOTALL)
_WHITESPACE = re.compile(r"\s+")


def speech_text(message: str) -> str:
    """Return a message's spoken remainder: stage directions removed, whitespace collapsed."""
    stripped = _STAGE_DIRECTION.sub(" ", message)
    if stripped == message:
        # No beats: the spoken text is the message exactly as authored — but whitespace is not speech.
        return "" if not message.strip() else message
    return _WHITESPACE.sub(" ", stripped).strip()
