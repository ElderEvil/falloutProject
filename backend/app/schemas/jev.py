"""Typed Jev decision contracts; the producing client lives in ``app.services.jev_service``.

Jev output types must follow the Jev docs: one judgement per field; the prompt
is the material judged, the field docstring the question; pin ``JEV_MODEL``
once a confidence threshold is tuned — ``jev-latest`` shifts the numbers.
"""

from typing import TypeVar

from pydantic import BaseModel, Field

OutputT = TypeVar("OutputT", bound=BaseModel)


class JevFieldAnswer(BaseModel):
    """One judged field. confidence is the probability of the answer shown:
    False at 0.96 means 96% sure it is *not* this — never display without the flag.
    """

    answer: bool
    confidence: float


class FieldRoute(BaseModel):
    """One pick-one field routed by probability: a confident pick or the offered alternatives."""

    pick: str | None
    probability: float
    confident: bool
    offered: list[str]


class JevDecision[OutputT: BaseModel](BaseModel):
    """Typed answer plus per-field 0-1 confidence; pick the acting threshold per use.
    model_name records the versioned id that answered, even for ``jev-latest``.
    """

    output: OutputT
    confidence: dict[str, float]
    probabilities: dict[str, dict[str, float]] = Field(default_factory=dict)
    model_name: str
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    total_tokens: int | None = None
    elapsed_s: float = 0.0

    def confidence_for(self, field: str) -> float:
        """Confidence for one field, 0.0 when Jev reported none."""
        return self.confidence.get(field, 0.0)

    def route(self, field: str, *, threshold: float, minimum: float) -> FieldRoute:
        """Route one pick-one field: act on the top option, else offer the plausible ones.

        The pick is the output's value when Jev reported a probability for it, otherwise the
        argmax. Confident when its probability clears ``threshold`` (offered stays empty);
        otherwise ``offered`` lists options at or above ``minimum``, most likely first.
        """
        probabilities = self.probabilities.get(field) or {}
        if not probabilities:
            return FieldRoute(pick=None, probability=0.0, confident=False, offered=[])

        output_value = getattr(self.output, field, None)
        if isinstance(output_value, str) and output_value in probabilities:
            pick = output_value
        else:
            pick = max(probabilities, key=probabilities.__getitem__)
        probability = probabilities[pick]
        if probability >= threshold:
            return FieldRoute(pick=pick, probability=probability, confident=True, offered=[])

        offered = [
            option
            for option, option_probability in sorted(probabilities.items(), key=lambda item: -item[1])
            if option_probability >= minimum
        ]
        return FieldRoute(pick=pick, probability=probability, confident=False, offered=offered)
