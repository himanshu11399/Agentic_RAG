from langgraph.graph import MessagesState
from typing import NotRequired
class ChatState(MessagesState):
    """State passed between chatbot graph nodes"""
    tool_approval:NotRequired[bool]
    pass