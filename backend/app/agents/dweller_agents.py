"""PydanticAI agents for dweller content generation."""

from pydantic_ai import Agent, RunContext

from app.agents.deps import BackstoryDeps, ExtendBioDeps, MilestoneLineDeps, VisualAttributesDeps
from app.core.enums import GenderEnum
from app.options.appearance import face_accessory_options
from app.schemas.dweller import DwellerVisualAttributes
from app.schemas.dweller_ai import DwellerBackstory, ExtendedBio
from app.services.ai_service import AIService

# Initialize the model (will be shared across agents)
model = AIService.get_model()

GENDER_PRONOUNS_MAP = {GenderEnum.MALE: "his", GenderEnum.FEMALE: "her", None: "their"}

# Backstory Generation Agent
backstory_agent = Agent(
    model=model,
    output_type=DwellerBackstory,
    deps_type=BackstoryDeps,
)


@backstory_agent.instructions
def backstory_instructions(ctx: RunContext[BackstoryDeps]) -> str:
    """Build dynamic instructions based on dweller information."""
    pronoun = GENDER_PRONOUNS_MAP.get(ctx.deps.gender, "their")
    return (
        f"Generate a biography for {ctx.deps.first_name}, a dweller from {ctx.deps.location}. "
        f"Include details about {pronoun} background, skills, and personality traits "
        f"as they relate to surviving in the post-apocalyptic world. "
        f"Their SPECIAL stats are: {ctx.deps.special_stats}. "
        f"Use these stats to create a unique backstory that reflects their strengths and weaknesses. "
        f"CRITICAL: The biography must be between 600-900 characters. Count carefully and stay within this limit. "
        f"Set origin_place to a SPECIFIC named Fallout settlement (e.g. a town, outpost, or vault). "
        f"Do NOT use generic descriptors like 'Wasteland'. "
        f"Also set visited_places to 0-5 other named places the character has visited, "
        f"each a proper-noun Fallout-style location. "
        f"The location contextual hint is '{ctx.deps.location}' — "
        f"use this as inspiration for the region the dweller comes from."
    )


# Bio Extension Agent
bio_extension_agent = Agent(
    model=model,
    output_type=ExtendedBio,
    deps_type=ExtendBioDeps,
)


@bio_extension_agent.instructions
def bio_extension_instructions(ctx: RunContext[ExtendBioDeps]) -> str:
    """Build dynamic instructions with current bio context."""
    return (
        f"Here is the current biography:\n\n{ctx.deps.current_bio}\n\n"
        "Extend this biography with additional meaningful details. "
        "Add new information about their experiences, relationships, or character development. "
        "Maintain the same writing style and tone. "
        "If you mention any NEW named Fallout locations in the extension, "
        "list them in visited_places (0-3 proper-noun names, max 64 chars each). "
        "Only include places introduced in the extension, not from the original bio."
    )


# Visual Attributes Generation Agent
visual_attributes_agent = Agent(
    model=model,
    output_type=DwellerVisualAttributes,
    deps_type=VisualAttributesDeps,
)


@visual_attributes_agent.instructions
def visual_attributes_instructions(ctx: RunContext[VisualAttributesDeps]) -> str:
    """Build dynamic instructions based on dweller information."""
    pronoun = GENDER_PRONOUNS_MAP.get(ctx.deps.gender, "their")
    bio_context = f"\n\nBackstory: {ctx.deps.bio}" if ctx.deps.bio else ""

    race_context = ""
    if ctx.deps.race:
        race_context = f"\nThe dweller's race is {ctx.deps.race}. "
        match ctx.deps.race:
            case "ghoul":
                race_context += (
                    "Ghouls have leathery, radiation-scarred, slightly decayed skin, sunken eyes, "
                    "and aged facial features. Choose skin_tones like pale_grey, ashen, "
                    "mottled, necrotic, or glowing. Builds include skeletal, withered, or twisted."
                )
            case "super_mutant":
                race_context += (
                    "Super Mutants are large, muscular humanoids with green or dark green skin, "
                    "rough battle-scarred texture, and powerful bulky frames. "
                    "Choose skin_tones like light_green, green, dark_green, or olive_green. "
                    "Builds include muscular, brutish, or towering."
                )
            case "synth":
                race_context += (
                    "Synths have artificial skin that can appear human-like or visibly synthetic. "
                    "Choose skin_tones like synthetic_fair, synthetic_dark, metallic_silver, "
                    "or exposed_component. Builds include slender, muscular, or armored."
                )
            case _:  # human
                race_context += (
                    "Humans have natural skin tones. Choose from pale, light, tan, brown, "
                    "dark_brown, or ebony. Builds include slim, athletic, muscular, "
                    "stocky, average, or overweight."
                )

    faction_context = ""
    if ctx.deps.faction and ctx.deps.faction != "none":
        faction_context = (
            f"\nThe dweller's faction is {ctx.deps.faction}. "
            "Consider how their faction affiliation affects their clothing style, "
            "equipment, and overall appearance."
        )

    equipment_context = ""
    if ctx.deps.equipped_items:
        equipment_context = (
            f"\nThe dweller carries these items: {', '.join(ctx.deps.equipped_items)}. "
            "The 'object_held' field MUST be exactly one of these items (or empty if the list is empty). "
            "The 'accessory' field MUST be exactly one of these items or a face accessory listed below. "
            "NEVER invent items the dweller does not carry."
        )
    equipment_context += (
        f"\nFace accessories: {', '.join(face_accessory_options)}. Set 'accessory' to one of these exact names "
        "only when the biography or personality suggests it; most dwellers wear none, so leave it empty."
    )

    return (
        f"Create visual attributes for {ctx.deps.first_name} {ctx.deps.last_name}. "
        f"Consider {pronoun} background and personality when selecting visual traits."
        f"{race_context}{faction_context}{equipment_context}{bio_context}\n\n"
        "Generate a cohesive visual description that matches their character. "
        "Use the available options to create a believable Fallout character appearance. "
        "IMPORTANT: For the 'build' field, use lore-appropriate options based on the dweller's race. "
        "For the 'skin_tone' field, use options appropriate to the dweller's race."
    )


# Social milestone voice-line agent
milestone_line_agent = Agent(model=model, output_type=str, deps_type=MilestoneLineDeps)


@milestone_line_agent.instructions
def milestone_line_instructions(ctx: RunContext[MilestoneLineDeps]) -> str:
    return (
        f"{ctx.deps.dweller1_name} and {ctx.deps.dweller2_name} share {ctx.deps.room_name or 'a room'} "
        f"and just moved {ctx.deps.direction} ({ctx.deps.kind}). "
        f"SPECIAL for {ctx.deps.dweller1_name}: {ctx.deps.dweller1_special}. "
        f"SPECIAL for {ctx.deps.dweller2_name}: {ctx.deps.dweller2_special}. "
        "Speak ONE line in either dweller's voice. Output the line only — no quotes, "
        "no stage directions, no commentary, 14 words or fewer."
    )
