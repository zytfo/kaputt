"""Short-lived results for the single-process call host. No media or transcript."""
import asyncio

from ..errors import ApiError
from ..models import VoiceReceipt

KEEP_SECONDS = 15 * 60
_receipts: dict[tuple[str, str], VoiceReceipt] = {}


def begin(room: str, citizen_id: str) -> VoiceReceipt:
    receipt = VoiceReceipt()
    _receipts[room, citizen_id] = receipt
    return receipt


def get(room: str, citizen_id: str) -> VoiceReceipt:
    receipt = _receipts.get((room, citizen_id))
    if receipt is None:
        raise ApiError(404, "not_found", "No receipt for this call")
    return receipt


def finish(room: str, citizen_id: str) -> None:
    key = room, citizen_id
    receipt = _receipts.get(key)
    if receipt is not None:
        receipt.ended = True
        asyncio.get_running_loop().call_later(KEEP_SECONDS, _receipts.pop, key, None)
