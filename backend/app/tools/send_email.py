import os
import re
import html
import logging
from typing import Annotated

import resend

from langchain_core.messages import HumanMessage, AIMessage
from langchain_core.runnables import RunnableConfig
from langchain_core.tools import tool
from langgraph.prebuilt import InjectedState


logger = logging.getLogger(__name__)


def is_explicitly_confirmed(
    to: str,
    subject: str,
    body: str,
    state: dict | None = None,
) -> bool:
    """
    Verify that the user has explicitly approved the exact email
    currently being submitted for delivery.

    Confirmation must be established by the trusted application
    workflow after the user reviews and approves the complete
    email draft.

    The approval must contain:
        - confirmed: True
        - to: The approved recipient email address.
        - subject: The approved email subject.
        - body: The approved email body.

    The supplied email details must match the approved details.
    A previous approval for a different email must not authorize
    the current email.

    Args:
        to (str): Recipient email address being submitted.
        subject (str): Subject of the email being submitted.
        body (str): Email body being submitted.
        state (dict | None): Injected LangGraph state containing
            the trusted email approval record.

    Returns:
        bool:
            True if the exact email has been approved.
            False if approval is missing, invalid, or mismatched.

    Security:
        Do not derive approval merely from words such as "yes",
        "send it", or "proceed" in conversation history.

        The application must establish approval through a
        trusted confirmation workflow.
    """

    if not isinstance(state, dict):
        return False

    approval = state.get("email_approval")

    if not isinstance(approval, dict):
        return False

    if approval.get("confirmed") is not True:
        return False

    approved_to = approval.get("to")
    approved_subject = approval.get("subject")
    approved_body = approval.get("body")

    if not all(
        isinstance(value, str)
        for value in (approved_to, approved_subject, approved_body)
    ):
        return False

    # Compare the exact approved email details.
    return (
        approved_to.strip().lower() == to.strip().lower()
        and approved_subject == subject
        and approved_body == body
    )


@tool("send_email")
def send_email(
    to: str,
    subject: str,
    body: str,
    state: Annotated[dict, InjectedState] = None,
) -> str:
    """Send an email via Resend after the user has explicitly reviewed and approved
    the exact recipient (`to`), `subject`, and plain-text `body`. Never call this
    before presenting the complete draft and receiving explicit user approval.
    """

    try:
        # 1. Verify exact email approval.
        if not is_explicitly_confirmed(to, subject, body, state):
            return (
                "Email sending blocked: Explicit approval for this "
                "exact email is required. Present the complete draft "
                "to the user and obtain confirmation first."
            )

        # 2. Validate input types.
        if not all(isinstance(value, str) for value in (to, subject, body)):
            return "Invalid email input. Recipient, subject, and body must be strings."

        to = to.strip()

        # 3. Validate recipient.
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", to):
            return "Please provide a valid recipient email address."

        # 4. Validate subject and body.
        if not subject.strip():
            return "Email subject cannot be empty."

        if not body.strip():
            return "Email body cannot be empty."

        # 5. Load Resend configuration.
        api_key = os.getenv("RESEND_API_KEY")
        sender = os.getenv("RESEND_FROM_EMAIL")

        if not api_key or not sender:
            return (
                "Email configuration is incomplete. "
                "Set RESEND_API_KEY and RESEND_FROM_EMAIL."
            )

        # 6. Configure Resend.
        resend.api_key = api_key

        # 7. Safely format plain-text content as HTML.
        escaped_body = html.escape(body)
        formatted_body = (
            "<div style='font-family: Arial, sans-serif; "
            "line-height: 1.6;'>"
            f"<p>{escaped_body.replace(chr(10), '<br>')}</p>"
            "</div>"
        )

        response = resend.Emails.send(
            {
                "from": sender,
                "to": [to],
                "subject": subject,
                "html": formatted_body,
            }
        )

        # 9. Extract provider email ID.
        email_id = (
            response.get("id")
            if isinstance(response, dict)
            else getattr(response, "id", None)
        )

        if not email_id:
            logger.warning("Resend returned a response without an email ID.")

        # 10. Report provider acceptance.
        return (
            f"Email accepted by Resend for {to}. "
            f"Email ID: {email_id or 'not provided'}. "
            "This does not guarantee inbox delivery."
        )

    except Exception:
        logger.exception("Email sending failed.")

        return (
            "Unable to send the email because the email service "
            "encountered an error. Please check the server logs "
            "and Resend configuration."
        )
