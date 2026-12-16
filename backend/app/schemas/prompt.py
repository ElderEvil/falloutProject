from app.models.prompt import PromptBase
from app.utils.partial import optional


class PromptCreate(PromptBase):
    pass


@optional()
class PromptUpdate(PromptBase):
    pass
