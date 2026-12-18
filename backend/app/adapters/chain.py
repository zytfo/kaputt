"""Chain adapter (§9 P1): FujiChain writes to KaputtRegistry on Avalanche Fuji, FakeChain
makes up transaction hashes for offline demos and tests."""

import asyncio
import hashlib
import json
import uuid
from pathlib import Path

from ..config import settings

ARTIFACT = Path(__file__).resolve().parents[3] / "chain" / "KaputtRegistry.json"
EXPLORER = "https://testnet.snowtrace.io"
RECEIPT_TIMEOUT_S = 90


def b32(text: str) -> bytes:
    raw = text.encode()[:32]
    return raw.ljust(32, b"\0")


class FakeChain:
    network = "fake"
    address = None

    async def file_report(self, report_id, content_hash, category, department, geohash, status) -> str:
        return self._tx(f"file:{report_id}:{content_hash}")

    async def set_status(self, report_id, status) -> str:
        return self._tx(f"status:{report_id}:{status}")

    async def read_hash(self, report_id) -> str | None:
        return None  # nothing to read: the stored hash stands in

    def tx_url(self, tx_hash: str) -> str | None:
        return None

    @staticmethod
    def _tx(seed: str) -> str:
        return "0x" + hashlib.sha256(f"{seed}:{uuid.uuid4()}".encode()).hexdigest()


class FujiChain:
    network = "fuji"

    def __init__(self, *, w3=None, address: str | None = None, sender: str | None = None,
                 private_key: str | None = None):
        from web3 import Web3

        self.w3 = w3 or Web3(Web3.HTTPProvider(settings.fuji_rpc_url, request_kwargs={"timeout": 30}))
        self.address = Web3.to_checksum_address(address or settings.fuji_registry_address)
        self.contract = self.w3.eth.contract(address=self.address, abi=json.loads(ARTIFACT.read_text())["abi"])
        self.account = None
        if private_key or (sender is None and settings.fuji_private_key):
            self.account = self.w3.eth.account.from_key(private_key or settings.fuji_private_key)
        self.sender = sender or self.account.address
        self._lock = asyncio.Lock()  # one transaction at a time keeps nonces in order

    async def file_report(self, report_id, content_hash, category, department, geohash, status) -> str:
        fn = self.contract.functions.fileReport(report_id, bytes.fromhex(content_hash.removeprefix("0x")),
                                                b32(category), b32(department), geohash.encode()[:6].ljust(6, b"0"),
                                                b32(status))
        return await self._send(fn)

    async def set_status(self, report_id, status) -> str:
        return await self._send(self.contract.functions.setStatus(report_id, b32(status)))

    async def read_hash(self, report_id) -> str | None:
        content_hash, _, filed_at, _ = await asyncio.to_thread(self.contract.functions.reports(report_id).call)
        return "0x" + bytes(content_hash).hex() if filed_at else None

    def tx_url(self, tx_hash: str) -> str:
        return f"{EXPLORER}/tx/{tx_hash}"

    async def _send(self, fn) -> str:
        async with self._lock:
            return await asyncio.to_thread(self._send_sync, fn)

    def _send_sync(self, fn) -> str:
        if self.account is None:  # an unlocked node account (tests)
            tx_hash = fn.transact({"from": self.sender})
        else:
            tx = fn.build_transaction({
                "from": self.sender, "chainId": settings.fuji_chain_id,
                "nonce": self.w3.eth.get_transaction_count(self.sender, "pending"),
            })
            signed = self.account.sign_transaction(tx)
            tx_hash = self.w3.eth.send_raw_transaction(signed.raw_transaction)
        receipt = self.w3.eth.wait_for_transaction_receipt(tx_hash, timeout=RECEIPT_TIMEOUT_S)
        if receipt.status != 1:
            raise RuntimeError(f"transaction reverted: {self.w3.to_hex(tx_hash)}")
        return self.w3.to_hex(tx_hash)


_fuji: FujiChain | None = None


def get_chain():
    from .. import providers

    global _fuji
    if providers.active("chain") == "fuji" and "fuji" in providers._available("chain"):
        if _fuji is None:
            _fuji = FujiChain()
        return _fuji
    return FakeChain()


def address_url(address: str | None) -> str | None:
    return f"{EXPLORER}/address/{address}" if address else None
