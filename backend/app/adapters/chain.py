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
LOG_CHUNK = 100  # the public Fuji RPC caps eth_getLogs at 100 blocks per request
RPC_RETRY_S = 2.0  # first wait after a refused (rate-limited) RPC call; doubles each time
RPC_TRIES = 6
LOG_PACE_S = 0.1  # between log chunks, so a long history does not trip the rate limit


async def _rpc(fn, *args):
    """Call a blocking web3 function off the loop, retrying when the RPC rate-limits us."""
    for attempt in range(RPC_TRIES):
        try:
            return await asyncio.to_thread(fn, *args)
        except Exception as e:
            if "429" not in str(e) or attempt == RPC_TRIES - 1:
                raise
            await asyncio.sleep(RPC_RETRY_S * 2 ** attempt)


def text32(raw: bytes) -> str:
    return bytes(raw).rstrip(b"\0").decode()


def b32(text: str) -> bytes:
    raw = text.encode()[:32]
    return raw.ljust(32, b"\0")


class FakeChain:
    network = "fake"
    address = None

    async def file_report(self, report_id, content_hash, category, department, geohash, status, at) -> str:
        return self._tx(f"file:{report_id}:{content_hash}")

    async def set_status(self, report_id, status, at) -> str:
        return self._tx(f"status:{report_id}:{status}")

    async def read_events(self) -> list[dict]:
        """The test ledger is the done jobs themselves."""
        from .. import db

        async with db.pool.connection() as conn:
            rows = await (await conn.execute(
                """select j.kind, j.report_id, j.status, j.at, r.department from chain_jobs j
                   join reports r on r.id = j.report_id
                   where j.state = 'done' and j.network = 'fake' order by j.id""")).fetchall()
        out = []
        for j in rows:
            at = int(j["at"].timestamp()) if j["at"] else 0
            if j["kind"] == "file":
                out.append({"event": "filed", "id": j["report_id"], "department": j["department"] or "OPERATOR",
                            "at": at})
            out.append({"event": "status", "id": j["report_id"], "status": j["status"], "at": at})
        return out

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
        self._read_lock = asyncio.Lock()
        self._events: list[dict] = []  # registry events read so far
        self.filings: dict[int, tuple[str, str]] = {}  # registry id -> (content hash, transaction)
        self.reconciled = False
        self._cursor: int | None = None  # next block to read

    async def file_report(self, report_id, content_hash, category, department, geohash, status, at) -> str:
        fn = self.contract.functions.fileReport(report_id, bytes.fromhex(content_hash.removeprefix("0x")),
                                                b32(category), b32(department), geohash.encode()[:6].ljust(6, b"0"),
                                                b32(status), at)
        return await self._send(fn)

    async def set_status(self, report_id, status, at) -> str:
        return await self._send(self.contract.functions.setStatus(report_id, b32(status), at))

    def _deployment_block(self, latest: int) -> int:
        """Avoid walking millions of empty blocks if the optional start block is unset."""
        if settings.fuji_registry_block:
            return settings.fuji_registry_block
        low, high = 0, latest
        while low < high:
            mid = (low + high) // 2
            if self.w3.eth.get_code(self.address, mid):
                high = mid
            else:
                low = mid + 1
        return high

    async def read_events(self) -> list[dict]:
        """All registry events, read from the chain in chunks (public RPCs cap the block range)."""
        async with self._read_lock:
            latest = await _rpc(lambda: self.w3.eth.block_number)
            start = self._cursor
            if start is None:
                start = await asyncio.to_thread(self._deployment_block, latest)
            while start <= latest:
                end = min(start + LOG_CHUNK - 1, latest)
                raw = await _rpc(self.w3.eth.get_logs, {
                    "address": self.address, "fromBlock": start, "toBlock": end})  # both events, one request
                logs = [self._decode(r) for r in sorted(raw, key=lambda r: (r["blockNumber"], r["logIndex"]))]
                logs = [l for l in logs if l is not None]
                for l in logs:
                    if l.event == "ReportFiled":
                        self.filings[l.args.id] = (bytes(l.args.contentHash).hex(), self.w3.to_hex(l.transactionHash))
                        self._events.append({"event": "filed", "id": l.args.id, "at": l.args.at,
                                             "department": text32(l.args.department)})
                    else:
                        self._events.append({"event": "status", "id": l.args.id, "at": l.args.at,
                                             "status": text32(l.args.status)})
                start = end + 1
                self._cursor = start  # progress survives a failure: the next call goes on from here
                if start <= latest and LOG_PACE_S:
                    await asyncio.sleep(LOG_PACE_S)
            return list(self._events)

    async def read_hash(self, report_id) -> str | None:
        content_hash, _, filed_at, _ = await _rpc(self.contract.functions.reports(report_id).call)
        return "0x" + bytes(content_hash).hex() if filed_at else None

    def tx_url(self, tx_hash: str) -> str:
        return f"{EXPLORER}/tx/{tx_hash}"

    def _decode(self, raw):
        for ev in (self.contract.events.ReportFiled(), self.contract.events.StatusChanged()):
            try:
                return ev.process_log(raw)
            except Exception:
                continue
        return None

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
