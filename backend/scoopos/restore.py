"""Put a backup back. Stop the shop first.   python -m scoopos.restore data/backups/scoopos-20261210-18.db [data]"""
import shutil
import sqlite3
import sys
from pathlib import Path


def main(src: str, data: str = "data"):
    src_p, data_p = Path(src), Path(data)
    if sqlite3.connect(src_p).execute("PRAGMA integrity_check").fetchone()[0] != "ok":
        sys.exit("That backup is damaged. Try an older one.")
    live = data_p / "scoopos.db"
    if live.exists():
        shutil.copy2(live, data_p / "scoopos.db.before-restore")
    for ext in ("-wal", "-shm"):
        (data_p / f"scoopos.db{ext}").unlink(missing_ok=True)
    shutil.copy2(src_p, live)
    photos = src_p.parent / "menu_images-latest"
    if photos.exists():
        shutil.copytree(photos, data_p / "menu_images", dirs_exist_ok=True)
    print("Restored. The old database was kept as scoopos.db.before-restore.")


if __name__ == "__main__":
    main(*sys.argv[1:3])
