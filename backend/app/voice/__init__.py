"""Live voice and video with Mazed Percept-1 over LiveKit.

The backend joins each LiveKit room as the host ("Kaputt"), starts Percept-1 there and runs
its tools in-process. Browsers join the same room with a token from the backend; the Mazed
key and the LiveKit secret never leave the server.
"""
