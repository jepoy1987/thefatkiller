"""Real TOTP Auth integration probe. Disposable loopback-only DB + Auth, no hosted use.

Run only in an isolated fresh database after all migrations, with the local
official Auth service configured for email autoconfirm + TOTP. Requires the
local runner's PG variables, AUTH_PORT, JWT_SECRET, TFK_DISPOSABLE_LOCAL=1.
No codes, passwords, factor secrets, token contents or IDs are printed.
"""
import base64
import hashlib
import hmac
import json
import os
import secrets
import struct
import subprocess
import time
import urllib.request
import uuid

assert os.environ.get("TFK_DISPOSABLE_LOCAL") == "1"
assert os.environ.get("PGHOST") == "127.0.0.1"
assert os.environ.get("PGDATABASE") == "postgres"
port = int(os.environ["AUTH_PORT"])
assert 1024 < port <= 65535
base = f"http://127.0.0.1:{port}"
jwt_key = os.environ["JWT_SECRET"].encode()
assert len(jwt_key) >= 32


def request(path, body=None, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(base + path, data=None if body is None else json.dumps(body).encode(), headers=headers)
    # No redirects to an external service, even if the local service is misconfigured.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None
    with urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect()).open(req, timeout=8) as res:
        raw = res.read()
        return json.loads(raw) if raw else None


def sql(statement, expected=True):
    proc = subprocess.run(["psql", "-X", "-qAt", "-U", "postgres", "-v", "ON_ERROR_STOP=1"], input=statement,
                          text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if expected:
        assert proc.returncode == 0, "Local SQL operation failed"
    else:
        assert proc.returncode != 0 and "42501" in proc.stderr, "Expected authorization denial"
    return proc.stdout.strip()


def decode(token):
    def unb64(s):
        return base64.urlsafe_b64decode(s + "=" * ((4 - len(s) % 4) % 4))
    header, payload, signature = token.split(".")
    assert json.loads(unb64(header))["alg"] == "HS256"
    assert hmac.compare_digest(unb64(signature), hmac.new(jwt_key, f"{header}.{payload}".encode(), hashlib.sha256).digest())
    claims = json.loads(unb64(payload))
    assert claims["role"] == "authenticated" and claims["exp"] > time.time()
    return claims


def call(token, statement, expected=True):
    claims = json.dumps(decode(token), separators=(",", ":")).replace("'", "''")
    return sql(f"\\set VERBOSITY verbose\nbegin; set local role authenticated; "
               f"select set_config('request.jwt.claims','{claims}',true); {statement}; commit;", expected).splitlines()[-1:] 


def totp(secret):
    key = base64.b32decode(secret + "=" * ((8 - len(secret) % 8) % 8))
    digest = hmac.new(key, struct.pack(">Q", int(time.time()) // 30), hashlib.sha1).digest()
    offset = digest[-1] & 15
    return str((int.from_bytes(digest[offset:offset+4], "big") & 0x7fffffff) % 1000000).zfill(6)


def check(condition, label):
    assert condition, label
    print("PASS:", label, flush=True)


for _ in range(60):
    try:
        request("/health")
        break
    except Exception:
        time.sleep(.2)
else:
    raise RuntimeError("Local Auth not available")

suffix = secrets.token_hex(6)
session = request("/signup", {"email": f"admin-{suffix}@example.test", "password": secrets.token_urlsafe(32)})
aal1 = session["access_token"]
actor = str(uuid.UUID(decode(aal1)["sub"]))
target, approver, case = (str(uuid.uuid4()) for _ in range(3))
sql(f"""insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
 values ('{target}','authenticated','authenticated','target-{suffix}@example.test','{{}}','{{}}'),
 ('{approver}','authenticated','authenticated','approver-{suffix}@example.test','{{}}','{{}}');
 update public.user_roles set role='admin' where user_id='{actor}';
 insert into private.admin_case_grants(id,operator_id,target_id,approved_by,action,expires_at)
 values('{case}','{actor}','{target}','{approver}','support_lookup',now()+interval '1 hour');""")
lookup = f"select public.admin_support_lookup('{target}','{case}')"
check(call(aal1, "select public.admin_mfa_ready()") == ["f"], "real AAL1 token denied")
call(aal1, lookup, False)
print("PASS: AAL1 valid-case denial", flush=True)
factor = request("/factors", {"factor_type": "totp", "friendly_name": "Local probe"}, aal1)
fid = str(uuid.UUID(factor["id"]))
challenge = request(f"/factors/{fid}/challenge", {}, aal1)
verified = request(f"/factors/{fid}/verify", {"challenge_id": challenge["id"], "code": totp(factor["totp"]["secret"])}, aal1)
aal2 = verified["access_token"]
check(decode(aal2)["aal"] == "aal2", "real enrollment/challenge issued AAL2")
check(call(aal2, "select public.admin_mfa_ready()") == ["f"], "unapproved real factor denied")
sql(f"insert into private.admin_mfa_approved_factors(factor_id,operator_id,approved_by) values('{fid}','{actor}','{approver}');")
check(call(aal2, "select public.admin_mfa_ready()") == ["t"], "approved real session accepted")
check(json.loads(call(aal2, lookup)[0])["member_id"] == target, "scoped support with actual MFA token")
refreshed = request("/token?grant_type=refresh_token", {"refresh_token": verified["refresh_token"]})["access_token"]
check(decode(refreshed)["amr"] == decode(aal2)["amr"], "token refresh leaves TOTP verification timestamp unchanged")
check(call(refreshed, "select public.admin_mfa_ready()") == ["t"], "refreshed genuine token retains current assurance")
sql(f"update private.admin_mfa_approved_factors set revoked_at=now() where factor_id='{fid}';")
check(call(refreshed, "select public.admin_mfa_ready()") == ["f"], "owner revocation blocks real existing token")
call(refreshed, lookup, False)
print("PASS: revoked factor valid-case denial", flush=True)
sql(f"update private.admin_mfa_approved_factors set revoked_at=null where factor_id='{fid}';")
request("/logout?scope=local", {}, refreshed)
check(call(refreshed, "select public.admin_mfa_ready()") == ["f"], "real Auth logout invalidates old token at DB boundary")
check(sql(f"select count(*) from private.admin_case_audit where case_id='{case}';") == "1", "only permitted case logged as success")
# No real records; remove only exact synthetic fixtures from this disposable DB.
sql(f"delete from private.admin_case_audit where case_id='{case}'; delete from auth.users where id in ('{actor}','{target}','{approver}');")
