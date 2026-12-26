"""Package reviewed local edits for the next separate inspection."""
from draft_shapes5 import OUT,progress
from draft_shapes4_publish import publish


if __name__=="__main__":
    publish(root=OUT,panels_by_group=dict(alternatives="options",joint="joints",point="points"),card=progress)
