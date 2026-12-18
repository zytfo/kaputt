"""Compile KaputtRegistry.sol into KaputtRegistry.json (ABI + bytecode) for the backend.

Run from backend/:  uv run python ../chain/build.py
The JSON is committed, so the backend never needs a Solidity compiler.
"""

import json
from pathlib import Path

import solcx

HERE = Path(__file__).parent
VERSION = "0.8.24"

solcx.install_solc(VERSION)
out = solcx.compile_source((HERE / "KaputtRegistry.sol").read_text(), output_values=["abi", "bin"],
                           solc_version=VERSION, optimize=True, optimize_runs=200)
_, contract = next((k, v) for k, v in out.items() if k.endswith(":KaputtRegistry"))
(HERE / "KaputtRegistry.json").write_text(json.dumps(
    {"compiler": f"solc {VERSION}", "abi": contract["abi"], "bytecode": "0x" + contract["bin"]}, indent=1) + "\n")
print("wrote KaputtRegistry.json,", len(contract["bin"]) // 2, "bytes")
