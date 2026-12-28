"""PIN logins. Staff PINs are hashed with scrypt; sessions are random tokens held in an HttpOnly cookie."""
import hashlib
import hmac
import re
import secrets
import time

COOKIE = "boomerang_session"
SESSION_S = 12 * 3600
IDLE_S = 600           # an untouched till locks itself
PIN_RE = re.compile(r"^\d{4,8}$")
LOCK_AFTER, LOCK_S = 5, 300
IP_LOCK_AFTER = 25   # one shared address (a reverse proxy) must not lock out the whole counter


def new_pin(pin: str) -> str:
    if not PIN_RE.match(pin):
        raise ValueError("The PIN must be 4 to 8 digits")
    step = {int(b) - int(a) for a, b in zip(pin, pin[1:])}
    if step in ({0}, {1}, {-1}):
        raise ValueError("That PIN is too easy to guess. Avoid 1111 and 1234.")
    return hash_pin(pin)


def hash_pin(pin: str) -> str:
    salt = secrets.token_bytes(16)
    return f"s1${salt.hex()}${hashlib.scrypt(pin.encode(), salt=salt, n=2**14, r=8, p=1).hex()}"


def check_pin(pin: str, stored: str) -> bool:
    try:
        _, salt, digest = stored.split("$")
        got = hashlib.scrypt(pin.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1)
        return hmac.compare_digest(got, bytes.fromhex(digest))
    except ValueError:
        return False


class Auth:
    def __init__(self, store):
        self.store = store
        self.fails: dict[str, list[float]] = {}

    def has_owner(self) -> bool:
        return bool(self.store.q("SELECT 1 FROM staff WHERE role='owner' AND active=1 LIMIT 1"))

    def add_staff(self, name: str, pin: str, role="staff") -> int:
        hashed = new_pin(pin)
        name = name.strip()
        if not name or len(name) > 40:
            raise ValueError("Enter a name up to 40 letters")
        if self.store.q("SELECT 1 FROM staff WHERE lower(name)=lower(?) AND active=1", name):
            raise ValueError("Someone with that name already exists")
        return self.store.ins("INSERT INTO staff(name,role,pin_hash,active,created) VALUES(?,?,?,1,?)", name, role, hashed, self.store.clock())

    def set_pin(self, staff_id: int, pin: str):
        self.store.ins("UPDATE staff SET pin_hash=? WHERE id=?", new_pin(pin), staff_id)
        self.store.ins("DELETE FROM sessions WHERE staff_id=?", staff_id)

    def deactivate(self, staff_id: int):
        owners = self.store.q("SELECT id FROM staff WHERE role='owner' AND active=1")
        if len(owners) == 1 and owners[0]["id"] == staff_id:
            raise ValueError("Keep at least one owner")
        self.store.ins("UPDATE staff SET active=0 WHERE id=?", staff_id)
        self.store.ins("DELETE FROM sessions WHERE staff_id=?", staff_id)

    def roster(self):
        return self.store.q("SELECT id,name,role FROM staff WHERE active=1 ORDER BY role DESC, name")

    def login(self, staff_id: int, pin: str, client: str) -> tuple[str, dict]:
        now = self.store.clock()
        recent = [t for t in self.fails.get(client, []) if now - t < LOCK_S]
        self.fails[client] = recent
        if len(recent) >= IP_LOCK_AFTER:
            raise PermissionError("Too many wrong PINs. Wait five minutes.")
        # the lock follows the account, is kept in the database, and survives a restart
        if self.store.q("SELECT COUNT(*) n FROM login_fails WHERE staff_id=? AND ts>?", staff_id, now - LOCK_S)[0]["n"] >= LOCK_AFTER:
            raise PermissionError("Too many wrong PINs. Wait five minutes.")
        row = self.store.q("SELECT * FROM staff WHERE id=? AND active=1", staff_id)
        ok = bool(row) and check_pin(pin, row[0]["pin_hash"])
        if not ok:
            recent.append(now)
            self.store.ins("INSERT INTO login_fails VALUES(?,?)", staff_id, now)
            self.store.ins("DELETE FROM login_fails WHERE ts<?", now - 86400)
            raise ValueError("That PIN is not right")
        self.fails.pop(client, None)
        self.store.ins("DELETE FROM login_fails WHERE staff_id=?", staff_id)
        self.store.ins("DELETE FROM sessions WHERE expires<?", now)
        token = secrets.token_urlsafe(32)
        self.store.ins("INSERT INTO sessions(token,staff_id,created,expires,seen) VALUES(?,?,?,?,?)",
                       hashlib.sha256(token.encode()).hexdigest(), staff_id, now, now + SESSION_S, now)
        return token, {"id": row[0]["id"], "name": row[0]["name"], "role": row[0]["role"]}

    def who(self, token: str | None, locked: bool = False) -> dict | None:
        if not token:
            return None
        now = self.store.clock()
        row = self.store.q("""SELECT s.id, s.name, s.role FROM sessions x JOIN staff s ON s.id=x.staff_id
                              WHERE x.token=? AND x.expires>? AND COALESCE(x.seen, x.created)>? AND s.active=1""", hashlib.sha256(token.encode()).hexdigest(), now, 0 if locked else now - IDLE_S)
        return row[0] if row else None

    def touch(self, token: str | None):
        """Someone is using the till, so it stays open."""
        if token:
            self.store.ins("UPDATE sessions SET seen=? WHERE token=?", self.store.clock(), hashlib.sha256(token.encode()).hexdigest())

    def logout(self, token: str | None):
        if token:
            self.store.ins("DELETE FROM sessions WHERE token=?", hashlib.sha256(token.encode()).hexdigest())
