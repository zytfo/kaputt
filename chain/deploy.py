"""Deploy KaputtRegistry to Avalanche Fuji with the agent wallet from .env.

Run from backend/:  uv run python ../chain/deploy.py
Needs FUJI_PRIVATE_KEY with some test AVAX (https://core.app/tools/testnet-faucet).
Prints FUJI_REGISTRY_ADDRESS to put into .env; then set CHAIN=fuji.
"""

import json
import sys
from pathlib import Path

from web3 import Web3

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.config import settings  # noqa: E402

artifact = json.loads((Path(__file__).parent / "KaputtRegistry.json").read_text())
w3 = Web3(Web3.HTTPProvider(settings.fuji_rpc_url))
account = w3.eth.account.from_key(settings.fuji_private_key)
balance = w3.eth.get_balance(account.address)
print(f"agent wallet {account.address}, {w3.from_wei(balance, 'ether')} AVAX on chain {w3.eth.chain_id}")
if balance == 0:
    sys.exit("no test AVAX yet: fund the wallet from the faucet first")

tx = w3.eth.contract(abi=artifact["abi"], bytecode=artifact["bytecode"]).constructor().build_transaction({
    "from": account.address, "chainId": settings.fuji_chain_id,
    "nonce": w3.eth.get_transaction_count(account.address, "pending")})
tx_hash = w3.eth.send_raw_transaction(account.sign_transaction(tx).raw_transaction)
receipt = w3.eth.wait_for_transaction_receipt(tx_hash, timeout=120)
print(f"deployed in tx {w3.to_hex(tx_hash)}")
print(f"FUJI_REGISTRY_ADDRESS={receipt.contractAddress}")
print(f"FUJI_REGISTRY_BLOCK={receipt.blockNumber}")
print(f"https://testnet.snowtrace.io/address/{receipt.contractAddress}")
