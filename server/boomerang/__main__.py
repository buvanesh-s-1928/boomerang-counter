"""python -m boomerang"""
import os

import uvicorn

from .app import create_app

if __name__ == "__main__":
    # Listens on the network so a phone on the same Wi-Fi can open its bill. app.py lets nothing else through.
    uvicorn.run(create_app(), host=os.getenv("BOOMERANG_HOST", "0.0.0.0"), port=int(os.getenv("PORT", "8000")), log_level="warning", proxy_headers=False)
