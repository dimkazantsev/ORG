import hashlib, json, os, socket, subprocess, sys, tempfile
from pathlib import Path
import psycopg

runtime = Path(os.environ["QWIZ_TEST_ROOT"]).resolve()
pg = runtime / "node_modules/@embedded-postgres/linux-x64/native/bin"
sql = Path("rpc-snapshot.local.sql").read_text()
with socket.socket() as sock:
    sock.bind(("127.0.0.1",0))
    port = sock.getsockname()[1]
def connect(db):
    return psycopg.connect(host="127.0.0.1", port=port, dbname=db, user="agent", autocommit=True)
def snapshot(c):
    cur = c.execute(sql)
    while cur.description is None:
        assert cur.nextset()
    return cur.fetchone()[0]
def refuse(c, expected):
    try:
        snapshot(c)
    except psycopg.Error as err:
        assert expected in str(err), err
        c.execute("rollback")
    else:
        raise AssertionError("catalog export failed open")
def compare(d, basis, current, expected, mutate=None):
    ref = d / "reference.json"
    target = d / "current.json"
    ref.write_text(json.dumps(basis,sort_keys=True))
    target.write_text(json.dumps(current,sort_keys=True))
    digest = hashlib.sha256(ref.read_bytes()).hexdigest()
    if mutate == "digest": digest = "f"*64
    cmd = [sys.executable,"compare-rpc.py",str(ref),str(target),"--reference-sha256",digest]
    r = subprocess.run(cmd, capture_output=True,text=True)
    assert r.returncode==expected,(r.returncode,r.stdout,r.stderr)
    return json.loads(r.stdout) if r.stdout else None

fixture = """
 CREATE TABLE public.org_next_rooms(phase text);
 CREATE FUNCTION public.qwiz_submit_answer(uuid,jsonb) RETURNS integer LANGUAGE sql
  SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT 1 $$;
 REVOKE ALL ON FUNCTION public.qwiz_submit_answer(uuid,jsonb) FROM PUBLIC;
 CREATE FUNCTION public.fixture_rpc(p text DEFAULT 'ready') RETURNS text LANGUAGE sql
  AS $$ SELECT p $$;
 CREATE FUNCTION public.fixture_rpc(p integer) RETURNS integer LANGUAGE sql AS $$ SELECT p $$;
 CREATE SCHEMA qwiz_internal;
 CREATE FUNCTION qwiz_internal.fixture_private() RETURNS integer LANGUAGE sql AS $$SELECT 0$$;
"""
with tempfile.TemporaryDirectory() as work:
    base = Path(work)
    cluster = base / "pg"
    subprocess.run([pg/"initdb","-D",cluster,"-U","agent","-A","trust","--no-locale","-E","UTF8"], check=True, stdout=subprocess.DEVNULL)
    subprocess.run([pg/"pg_ctl","-D",cluster,"-l",cluster/"sql.log","-o",f"-h 127.0.0.1 -p {port} -c unix_socket_directories=''","-w","start"], check=True, stdout=subprocess.DEVNULL)
    try:
        with connect("postgres") as c:
            refuse(c,"dedicated local QA")
            c.execute("CREATE DATABASE qwiz_audit10_review")
        with connect("qwiz_audit10_review") as c:
            refuse(c,"QA reference objects")
            c.execute(fixture)
            refuse(c,"QA API roles")
            c.execute("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN; CREATE ROLE fixture_owner NOLOGIN")
            c.execute("GRANT EXECUTE ON FUNCTION public.qwiz_submit_answer(uuid,jsonb) TO service_role")
            old = snapshot(c)
            assert len(old["functions"]) == 3
            f = "public.qwiz_submit_answer(uuid, jsonb)"
            assert old["functions"][f]["effective_execute"] == {"anon":False,"authenticated":False,"service_role":True}
        with connect("postgres") as c:
            c.execute("DROP DATABASE qwiz_audit10_review")
            c.execute("CREATE DATABASE qwiz_audit10_review")
        with connect("qwiz_audit10_review") as c:
            c.execute(fixture)
            c.execute("GRANT EXECUTE ON FUNCTION public.qwiz_submit_answer(uuid,jsonb) TO service_role")
            assert compare(base,old,snapshot(c),0)["changed"] == {}
            compare(base,old,snapshot(c),2,"digest")
            c.execute("CREATE OR REPLACE FUNCTION public.fixture_rpc(p integer) RETURNS integer LANGUAGE sql AS $$ SELECT p+1 $$")
            assert compare(base,old,snapshot(c),1)["changed"] == {"public.fixture_rpc(integer)":["sha256"]}
            c.execute("CREATE OR REPLACE FUNCTION public.fixture_rpc(p integer) RETURNS integer LANGUAGE sql AS $$ SELECT p $$")
            c.execute("REVOKE EXECUTE ON FUNCTION public.qwiz_submit_answer(uuid,jsonb) FROM service_role")
            assert compare(base,old,snapshot(c),1)["changed"] == {f:["effective_execute","grants"]}
            c.execute("GRANT EXECUTE ON FUNCTION public.qwiz_submit_answer(uuid,jsonb) TO service_role")
            c.execute("GRANT service_role TO authenticated")
            assert compare(base,old,snapshot(c),1)["changed"] == {f:["effective_execute"]}
            c.execute("REVOKE service_role FROM authenticated")
            c.execute("ALTER FUNCTION public.fixture_rpc(text) OWNER TO fixture_owner")
            assert "owner" in compare(base,old,snapshot(c),1)["changed"]["public.fixture_rpc(text)"]
            c.execute("ALTER FUNCTION public.fixture_rpc(text) OWNER TO agent")
            c.execute("DROP FUNCTION public.fixture_rpc(text); CREATE FUNCTION public.new_fixture() RETURNS integer LANGUAGE sql AS $$ SELECT 0 $$")
            drift=compare(base,old,snapshot(c),1)
            assert drift["missing"]==["public.fixture_rpc(text)"] and drift["unexpected"]==["public.new_fixture()"]
            c.execute("CREATE FUNCTION public.fixture_rpc(p text DEFAULT 'ready') RETURNS text LANGUAGE sql AS $$ SELECT p $$; DROP FUNCTION public.new_fixture()")
            assert compare(base,old,snapshot(c),0)["changed"]=={}
        print("PASS: disposable PostgreSQL 17; 3 export refusals, 2 same catalogs, 1 wrong reference refusal, 5 drift cases (body, direct ACL, inherited ACL, owner, routine set); synthetic fixture re-created in empty QA with new OIDs.")
    finally:
        subprocess.run([pg/"pg_ctl","-D",cluster,"-w","stop","-m","fast"],check=True,stdout=subprocess.DEVNULL)
