"""Run ONLY on a dedicated disposable staging database seeded with at least one synthetic identity per player plus one host.
Install psycopg 3 (with binary extra). Set QWIZ_TEST_DATABASE_URL to its direct DB
connection and QWIZ_CONFIRM_DISPOSABLE_DB=YES. No credentials in this repository.
"""
import concurrent.futures as futures
import json
import math
import os
import threading
import time
import uuid
from urllib.parse import urlsplit

import psycopg

DSN = os.environ.get("QWIZ_TEST_DATABASE_URL", "")
if (not DSN or os.environ.get("QWIZ_CONFIRM_DISPOSABLE_DB") != "YES"
        or urlsplit(DSN).hostname not in ("127.0.0.1", "localhost", "::1")):
    raise SystemExit("Explicit disposable staging DB required; production forbidden.")

def connect():
    return psycopg.connect(DSN, connect_timeout=10)

def fixture(n, rid, qid, code, title, device_alias=False):
    with connect() as conn:
        if conn.execute("SELECT EXISTS(SELECT 1 FROM public.org_next_rooms WHERE phase <> 'finished')").fetchone()[0]:
            raise RuntimeError("Active room found; refusing test.")
        ids = [x[0] for x in conn.execute("SELECT id FROM auth.users ORDER BY id LIMIT %s", (n + 1,))]
        if len(ids) != n + 1:
            raise RuntimeError(f"Need {n + 1} seeded test accounts.")
        owner, actors = ids[0], ids[1:]
        question = [{"kind":"single","prompt":"Concurrency fixture","options":["A","B"],
                     "correct":0,"duration":120,"answer_duration":8,"round_index":0}]
        conn.execute("INSERT INTO public.org_next_quizzes(id,owner_id,title,questions) VALUES(%s,%s,%s,%s::jsonb)",
                     (qid, owner, title, json.dumps(question)))
        conn.execute("INSERT INTO public.org_next_rooms(id,quiz_id,owner_id,code,title) VALUES(%s,%s,%s,%s,%s)",
                     (rid,qid,owner,code,title))
        teams = [uuid.uuid4() for _ in range(max(4, math.ceil(n / 15)))]
        for i, team in enumerate(teams,1):
            conn.execute("INSERT INTO public.org_next_teams(id,room_id,position,name) VALUES(%s,%s,%s,%s)",
                         (team,rid,i,f"Test {i}"))
        for i, actor in enumerate(actors):
            conn.execute("INSERT INTO public.org_next_players(room_id,user_id,name,team_id) VALUES(%s,%s,%s,%s)",
                         (rid,actor,f"Test {i}",teams[i % len(teams)]))
        conn.execute("UPDATE public.org_next_rooms SET phase='countdown',question_index=0,ends_at=clock_timestamp()-interval '1 second' WHERE id=%s",(rid,))
        assert conn.execute("SELECT public.qwiz_tick(%s)",(code,)).fetchone()[0]
        if device_alias:
            alias = conn.execute("SELECT id FROM auth.users ORDER BY id OFFSET %s LIMIT 1", (n + 1,)).fetchone()[0]
            player_id = conn.execute("SELECT id FROM public.org_next_players WHERE room_id=%s AND user_id=%s", (rid, actors[0])).fetchone()[0]
            conn.execute("INSERT INTO public.qwiz_player_device_access(room_id,player_id,user_id) VALUES(%s,%s,%s)", (rid, player_id, alias))
            actors[0] = alias
        return actors

def answer(rid, actor, barrier, hold_ms):
    with connect() as conn:
        conn.execute("SET LOCAL lock_timeout='12s'")
        conn.execute("SET LOCAL statement_timeout='20s'")
        conn.execute("SELECT set_config('request.jwt.claim.sub',%s,true),set_config('request.jwt.claims',%s,true)",
                     (str(actor),json.dumps({"sub":str(actor),"role":"authenticated"})))
        pid = conn.execute("SELECT pg_backend_pid()").fetchone()[0]
        barrier.wait(timeout=45)
        # Server timestamps bracket the actual SQL statement; round-trip includes network.
        start = conn.execute("SELECT clock_timestamp()").fetchone()[0]
        t0 = time.perf_counter()
        result = conn.execute("SELECT public.qwiz_submit_answer(%s,'{\"index\":0}'::jsonb)",(rid,)).fetchone()[0]
        rpc_ms = (time.perf_counter()-t0)*1000
        end = conn.execute("SELECT clock_timestamp()").fetchone()[0]
        if hold_ms:
            conn.execute("SELECT pg_sleep(%s)",(hold_ms/1000,))
        conn.commit()
        return {"pid":pid,"start":start,"end":end,"rpc_ms":rpc_ms,
                "accepted":result.get("accepted") is True}

def observe(rid, stop, started, samples):
    # Sample actual backend lock waits; no production credentials or data printed.
    with connect() as conn:
        conn.autocommit = True
        started.set()
        while not stop.is_set():
            waits = conn.execute("""SELECT count(*) FROM pg_stat_activity
                WHERE datname=current_database() AND wait_event_type='Lock'
                AND query LIKE 'SELECT public.qwiz_submit_answer(%'""").fetchone()[0]
            samples.append(waits)
            stop.wait(0.025)

def run(n, hold_ms=0, device_alias=False):
    rid,qid = uuid.uuid4(),uuid.uuid4()
    code = uuid.uuid4().hex[:8].upper()
    title = "QWIZ disposable test "+str(rid)
    try:
        actors = fixture(n,rid,qid,code,title,device_alias)
        barrier = threading.Barrier(n)
        stop, started = threading.Event(), threading.Event()
        samples = []
        with futures.ThreadPoolExecutor(max_workers=n+1) as pool:
            observer = pool.submit(observe,rid,stop,started,samples)
            try:
                if not started.wait(10):
                    raise RuntimeError("Lock observer unavailable")
                jobs = [pool.submit(answer,rid,actor,barrier,hold_ms) for actor in actors]
                results = [job.result(timeout=70) for job in jobs]
            finally:
                stop.set()
                observer.result(timeout=10)
        assert len({x["pid"] for x in results}) == n, "Independent backend sessions not proven"
        overlap = any(a["start"] < b["end"] and b["start"] < a["end"]
                      for i,a in enumerate(results) for b in results[i+1:])
        assert overlap, "No overlapping server intervals; invalid concurrency test"
        assert all(x["accepted"] for x in results)
        with connect() as conn:
            phase = conn.execute("SELECT phase FROM public.org_next_rooms WHERE id=%s",(rid,)).fetchone()[0]
            count,points = conn.execute("SELECT count(*),sum(points) FROM public.org_next_answers WHERE room_id=%s",(rid,)).fetchone()
            score = conn.execute("SELECT sum(score) FROM public.org_next_teams WHERE room_id=%s",(rid,)).fetchone()[0]
            assert (phase,count,points,score) == ("result",n,10*n,10*n)
            assert conn.execute("SELECT count(DISTINCT player_id) FROM public.org_next_answers WHERE room_id=%s",(rid,)).fetchone()[0] == n
        # A retransmission after all players finish must not award more points.
        with connect() as conn:
            conn.execute("SELECT set_config('request.jwt.claim.sub',%s,true),set_config('request.jwt.claims',%s,true)", (str(actors[0]),json.dumps({"sub":str(actors[0]),"role":"authenticated"})))
            try:
                duplicate=conn.execute("SELECT public.qwiz_submit_answer(%s,'{\"index\":0}'::jsonb)",(rid,)).fetchone()[0]
                assert not duplicate.get("accepted"), "Duplicate accepted"
            except psycopg.errors.RaiseException:
                conn.rollback()
        with connect() as conn:
            assert conn.execute("SELECT count(*),sum(points) FROM public.org_next_answers WHERE room_id=%s",(rid,)).fetchone() == (n,10*n)
            assert conn.execute("SELECT sum(score) FROM public.org_next_teams WHERE room_id=%s",(rid,)).fetchone()[0] == 10*n
        ms = sorted(x["rpc_ms"] for x in results)
        print(json.dumps({"players":n,"artificial_hold_ms":hold_ms,
                          "p50_rpc_roundtrip_ms":round(ms[math.ceil(.50*n)-1],2),
                          "p95_rpc_roundtrip_ms":round(ms[math.ceil(.95*n)-1],2),
                          "p99_rpc_roundtrip_ms":round(ms[math.ceil(.99*n)-1],2),
                          "max_rpc_roundtrip_ms":round(ms[-1],2),"peak_sampled_lock_waiters":max(samples,default=0),
                          "accepted":count,"score":score,"phase":phase,"overlap":overlap,"duplicate_rejected":True, "lock_samples":len(samples), "sampled_waiter_ms":25*sum(samples)}),flush=True)
    finally:
        with connect() as conn:
            conn.execute("DELETE FROM public.org_next_rooms WHERE id=%s AND quiz_id=%s AND title=%s",(rid,qid,title))
            conn.execute("DELETE FROM public.org_next_quizzes WHERE id=%s AND title=%s",(qid,title))
            assert conn.execute("SELECT NOT EXISTS(SELECT 1 FROM public.org_next_rooms WHERE id=%s)",(rid,)).fetchone()[0]

def verify_identity_regressions():
    """Check duplicate and unauthorized responses while the question remains open."""
    rid, qid = uuid.uuid4(), uuid.uuid4()
    code = uuid.uuid4().hex[:8].upper()
    title = "QWIZ disposable identity test " + str(rid)
    try:
        actors = fixture(6, rid, qid, code, title, device_alias=True)
        with connect() as conn:
            primary = conn.execute(
                """SELECT p.user_id FROM public.qwiz_player_device_access d
                   JOIN public.org_next_players p ON p.id=d.player_id AND p.room_id=d.room_id
                   WHERE d.room_id=%s AND d.user_id=%s""", (rid, actors[0])
            ).fetchone()[0]
            owner = conn.execute("SELECT owner_id FROM public.org_next_rooms WHERE id=%s", (rid,)).fetchone()[0]
        assert answer(rid, actors[0], threading.Barrier(1), 0)["accepted"]
        for actor, message in ((primary, "Ответ уже принят"), (owner, "Участник не найден")):
            with connect() as conn:
                conn.execute("SELECT set_config('request.jwt.claim.sub',%s,true),set_config('request.jwt.claims',%s,true)",
                             (str(actor), json.dumps({"sub":str(actor),"role":"authenticated"})))
                try:
                    conn.execute("SELECT public.qwiz_submit_answer(%s,%s::jsonb)", (rid, '{"index":0}'))
                except psycopg.errors.RaiseException as exc:
                    assert exc.diag.message_primary == message, exc.diag.message_primary
                    conn.rollback()
                else:
                    raise AssertionError("Unexpected duplicate or unauthorized acceptance")
        with connect() as conn:
            assert conn.execute("SELECT phase FROM public.org_next_rooms WHERE id=%s",(rid,)).fetchone()[0] == "question"
            assert conn.execute("SELECT count(*),sum(points) FROM public.org_next_answers WHERE room_id=%s",(rid,)).fetchone() == (1,10)
            assert conn.execute("SELECT sum(score) FROM public.org_next_teams WHERE room_id=%s",(rid,)).fetchone()[0] == 10
        for actor in actors[1:]:
            assert answer(rid,actor,threading.Barrier(1),0)["accepted"]
        with connect() as conn:
            assert conn.execute("SELECT phase FROM public.org_next_rooms WHERE id=%s",(rid,)).fetchone()[0] == "result"
            assert conn.execute("SELECT count(*),sum(points) FROM public.org_next_answers WHERE room_id=%s",(rid,)).fetchone() == (6,60)
            assert conn.execute("SELECT sum(score) FROM public.org_next_teams WHERE room_id=%s",(rid,)).fetchone()[0] == 60
        print(json.dumps({"players":6,"artificial_hold_ms":-1,"identity_regression":True,
                          "accepted":6,"duplicate_rejected":True,"unauthorized_rejected":True}),flush=True)
    finally:
        with connect() as conn:
            conn.execute("DELETE FROM public.org_next_rooms WHERE id=%s AND quiz_id=%s AND title=%s",(rid,qid,title))
            conn.execute("DELETE FROM public.org_next_quizzes WHERE id=%s AND title=%s",(qid,title))

if __name__ == "__main__":
    tiers = tuple(int(n) for n in os.environ.get("QWIZ_COMPONENT_TIERS", "6,15,30,40").split(","))
    if not tiers or any(n < 2 or n > 100 for n in tiers) or len(set(tiers)) != len(tiers):
        raise SystemExit("QWIZ_COMPONENT_TIERS must be unique counts from 2 to 100.")
    for count in tiers:
        run(count)
    # Separate artificial contention probe; do not confuse with production latency.
    # Include a legitimate secondary-device identity in the isolated contention probe.
    run(6,hold_ms=100,device_alias=True)
    verify_identity_regressions()
