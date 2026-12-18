//! Dedicated ordinary-answer acceptance gate, on the existing disposable stand.
//! No production data, retries, or simulated database responses.
use super::*;

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires initialized disposable PostgreSQL"]
async fn ordinary_answer_hundred_clients_and_atomic_rollback() {
    const PLAYERS: usize = 80;
    const LINKED: usize = 18;
    const CLIENTS: usize = PLAYERS + LINKED + 2; // teacher and projector
    const VISITS: i32 = 6;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as i64;
    let k = key();
    let cache = std::sync::Arc::new(KeyCache::new(
        ISS, &snapshot(now()-1,&k,"stand-1"), Duration::from_secs(120)
    ).unwrap());
    // Same worker count, same fixture and burst, only bounded admission differs.
    let before = bind_with_queue(cache.clone(),config(),0,4,80).await.unwrap();
    let after = bind(cache,config(),0,4).await.unwrap();
    let addrs = [before.address().unwrap(),after.address().unwrap()];
    let (s0,r0)=tokio::sync::oneshot::channel();
    let (s1,r1)=tokio::sync::oneshot::channel();
    let server0=tokio::spawn(before.serve(async{let _=r0.await;}));
    let server1=tokio::spawn(after.serve(async{let _=r1.await;}));
    let result=tokio::task::spawn_blocking(move || {
        let mut db=config().connect(postgres::NoTls).unwrap();
        for (arm,addr) in addrs.into_iter().enumerate() {
            let prefix=stamp+arm as i64;
            let room=run_sid(prefix,7300);
            let generation=run_sid(prefix,7301);
            let code=format!("{:08X}",prefix & 0xffff_ffff);
            let roles:Vec<_>=(0..CLIENTS-1).map(|i|
                (run_sid(prefix,7400+i as u32),run_sid(prefix,7600+i as u32))
            ).collect();
            let mut tx=db.transaction().unwrap();
            let question=json!({"kind":"single","prompt":"Answer burst","options":["A","B"],
                "correct":1,"round_index":0,"duration":120,"answer_duration":30,
                "solution":{"answer":"never-visible"}});
            tx.execute("INSERT INTO qwiz_round_stand.rooms(id,phase,generation,question_index,deadline_us,question)
                VALUES($1::text::uuid,'question',$2,0,(extract(epoch FROM clock_timestamp())*1000000)::bigint+120000000,$3)",
                &[&room,&generation,&question]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.display(room,code,title,total,owner_id,show_projector)
                VALUES($1::text::uuid,$2,'Answer burst',$4,$3,true)",&[&room,&code,&roles[CLIENTS-2].0,&if arm==0{1}else{VISITS+1}]).unwrap();
            tx.execute("INSERT INTO qwiz_geo_stand.host_admins VALUES($1)",&[&roles[CLIENTS-2].0]).unwrap();
            for (sub,sid) in &roles {
                tx.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",
                    &[sid,sub]).unwrap();
            }
            for team in 1_i64..=4 {
                tx.execute("INSERT INTO qwiz_round_stand.teams(room,id) VALUES($1::text::uuid,$2)",&[&room,&team]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.team_display VALUES($1::text::uuid,$2,gen_random_uuid(),$2::bigint::int,$3)",
                    &[&room,&team,&format!("Team {team}")]).unwrap();
            }
            for player in 1..=PLAYERS {
                let p=player as i64;
                let team=(p-1)%4+1;
                tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$3,true)",
                    &[&room,&p,&team]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.player_display(room,id,public_id,nickname,joined_us)
                    VALUES($1::text::uuid,$2,gen_random_uuid(),$3,$2)",&[&room,&p,&format!("Player {p}")]).unwrap();
                tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",
                    &[&room,&roles[player-1].0,&p]).unwrap();
            }
            for player in 1..=LINKED {
                tx.execute("INSERT INTO qwiz_round_stand.access VALUES($1::text::uuid,$2,$3)",
                    &[&room,&roles[PLAYERS+player-1].0,&(player as i64)]).unwrap();
            }
            tx.execute("INSERT INTO qwiz_round_stand.clock_rooms VALUES($1::text::uuid)",&[&room]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.rewind_rooms VALUES($1::text::uuid,true)",&[&room]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.rewind_questions VALUES($1::text::uuid,0,$2)",&[&room,&question]).unwrap();
            tx.execute("INSERT INTO qwiz_round_stand.ordinary_cards(room,card,kind,title,first_index,last_index)
                VALUES($1::text::uuid,0,'round','Round',0,$2)",&[&room,&if arm==0{0}else{VISITS}]).unwrap();
            if arm==1{
                for visit in 1..=VISITS {
                    let q=json!({"kind":"single","prompt":format!("Visit {visit}"),"options":["A","B"],
                        "correct":visit%2,"round_index":0,"duration":120,"answer_duration":30,
                        "solution":{"answer":"never-visible"}});
                    tx.execute("INSERT INTO qwiz_round_stand.rewind_questions VALUES($1::text::uuid,$2,$3)",
                        &[&room,&visit,&q]).unwrap();
                }
            }
            tx.execute("INSERT INTO qwiz_round_stand.ordinary_runs(room,question_index,generation,started_us,duration_seconds)
                SELECT id,0,generation,deadline_us-120000000,120 FROM qwiz_round_stand.rooms WHERE id=$1::text::uuid",
                &[&room]).unwrap();
            // Player 79 joined after this visit opened. Global eligibility alone
            // must not grant an answer or delay automatic reveal.
            tx.execute("INSERT INTO qwiz_round_stand.ordinary_run_members(room,question_index,player,team)
                SELECT room,0,id,team FROM qwiz_round_stand.players WHERE room=$1::text::uuid AND id<>79",
                &[&room]).unwrap();
            tx.commit().unwrap();
            let tokens:Vec<_>=roles.iter().map(|(sub,sid)|{
                let mut c=claims();c["sub"]=json!(sub);c["session_id"]=json!(sid);sign(&k,&c,"stand-1")
            }).collect();
            let answer=|client:usize,choice:usize|rpc_wire(addr,"qwiz_submit_answer",Some(&tokens[client]),&[],
                json!({"p_room":room,"p_payload":{"index":choice,"expected_question_generation":generation,"expected_question_index":0}}));
            let gate=std::sync::Barrier::new(CLIENTS);
            let observed=std::thread::scope(|scope|{
                let tasks:Vec<_>=(0..CLIENTS).map(|client|{
                    let gate=&gate;let tokens=&tokens;let code=&code;let answer=&answer;
                    scope.spawn(move||{
                        gate.wait();
                        let started=Instant::now();
                        let reply=if client==CLIENTS-1{
                            rpc_wire(addr,"qwiz_party_projection_read",None,&[],json!({"p_code":code}))
                        }else if client==CLIENTS-2{
                            rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[client]),&[],json!({"p_code":code}))
                        }else{
                            let player=if client<PLAYERS{client+1}else{client-PLAYERS+1};
                            // A bad last answer must not close the room.
                            answer(client,if player==PLAYERS{2}else{usize::from(player%2==0)})
                        };
                        (client,reply.0,reply.2,started.elapsed().as_micros())
                    })
                }).collect();
                tasks.into_iter().map(|task|task.join().unwrap()).collect::<Vec<_>>()
            });
            let mut times=Vec::new();
            let (mut busy,mut duplicate,mut denied,mut invalid,mut reads)=(0,0,0,0,0);
            for (client,status,body,us) in &observed {
                match (*status,body["error"].as_str()) {
                    (503,Some("stand_busy"))=>busy+=1,
                    (200,_) if *client>=CLIENTS-2=>{
                        assert_eq!(body["phase"],"question");
                        assert!(body["question"].get("correct").is_none());
                        assert!(body["question"].get("solution").is_none());
                        if *client==CLIENTS-1 {assert!(body.get("players").is_none());}
                        reads+=1;
                    }
                    (200,_)=>{
                        assert_eq!(*body,json!({"accepted":true}));
                        assert!(*client!=78&&*client!=79);
                        times.push(*us);
                    }
                    (409,Some("answer_already_accepted"))=>duplicate+=1,
                    (403,Some("forbidden"))=>{assert_eq!(*client,78);denied+=1;}
                    (400,Some("invalid_request"))=>{assert_eq!(*client,79);invalid+=1;}
                    _=>panic!("ordinary answer burst arm={arm} client={client} status={status}: {body}"),
                }
            }
            times.sort_unstable();
            let percentile=|p:usize|times.get((times.len()*p).div_ceil(100).saturating_sub(1)).copied().unwrap_or(0);
            let row=db.query_one("SELECT r.phase,(SELECT count(*) FROM qwiz_round_stand.answers a WHERE a.room=r.id),
                (SELECT coalesce(sum(points),0) FROM qwiz_round_stand.answers a WHERE a.room=r.id),
                (SELECT coalesce(sum(score),0) FROM qwiz_round_stand.teams t WHERE t.room=r.id),
                (SELECT count(*) FROM qwiz_round_stand.phase_events e WHERE e.room=r.id)
                FROM qwiz_round_stand.rooms r WHERE r.id=$1::text::uuid",&[&room]).unwrap();
            assert_eq!(row.get::<_,String>(0),"question");
            assert_eq!(row.get::<_,i64>(1),times.len() as i64);
            assert_eq!(row.get::<_,i64>(2),row.get::<_,i64>(3));
            assert_eq!(row.get::<_,i64>(4),0);
            println!("ORDINARY_ANSWER_BURST slots={} workers=4 clients={CLIENTS} accepted={} duplicate={duplicate} denied={denied} invalid={invalid} reads={reads} busy={busy} p50_us={} p95_us={} max_us={}",
                if arm==0{80}else{100},times.len(),percentile(50),percentile(95),times.last().copied().unwrap_or(0));
            if arm==0 {continue;}
            assert_eq!((times.len(),duplicate,denied,invalid,reads,busy),(78,18,1,1,2,0));
            assert_eq!(row.get::<_,i64>(2),390);
            let late=rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[78]),&[],json!({"p_code":code}));
            assert_eq!(late.0,200);
            assert_eq!(late.2["eligible"],false,"late participant must see the same admission status as submit");

            // Force a real PostgreSQL write failure at the very last eligible
            // answer. No answer, team award or reveal may survive rollback.
            db.execute("UPDATE qwiz_round_stand.teams SET score=2147483647 WHERE room=$1::text::uuid AND id=4",&[&room]).unwrap();
            let failed=answer(79,1);
            assert_eq!((failed.0,failed.2["error"].as_str()),(503,Some("stand_unavailable")));
            let rolled=db.query_one("SELECT r.phase,v.closed_us,(SELECT count(*) FROM qwiz_round_stand.answers a WHERE a.room=r.id),
                (SELECT count(*) FROM qwiz_round_stand.phase_events e WHERE e.room=r.id)
                FROM qwiz_round_stand.rooms r JOIN qwiz_round_stand.ordinary_runs v ON v.room=r.id
                WHERE r.id=$1::text::uuid",&[&room]).unwrap();
            assert_eq!(rolled.get::<_,String>(0),"question");
            assert!(rolled.get::<_,Option<i64>>(1).is_none());
            assert_eq!((rolled.get::<_,i64>(2),rolled.get::<_,i64>(3)),(78,0));
            db.execute("UPDATE qwiz_round_stand.teams SET score=190 WHERE room=$1::text::uuid AND id=4",&[&room]).unwrap();
            assert_eq!(answer(79,1).2,json!({"accepted":true}));
            assert_eq!(answer(79,1).2["error"],"round_closed");
            let row=db.query_one("SELECT r.phase,v.closed_us,(SELECT count(*) FROM qwiz_round_stand.answers a WHERE a.room=r.id),
                (SELECT sum(points) FROM qwiz_round_stand.answers a WHERE a.room=r.id),
                (SELECT sum(score) FROM qwiz_round_stand.teams t WHERE t.room=r.id),
                (SELECT count(*) FROM qwiz_round_stand.phase_events e WHERE e.room=r.id)
                FROM qwiz_round_stand.rooms r JOIN qwiz_round_stand.ordinary_runs v ON v.room=r.id
                WHERE r.id=$1::text::uuid",&[&room]).unwrap();
            assert_eq!(row.get::<_,String>(0),"result");
            assert!(row.get::<_,Option<i64>>(1).is_some());
            assert_eq!((row.get::<_,i64>(2),row.get::<_,i64>(3),row.get::<_,i64>(4),row.get::<_,i64>(5)),(79,400,400,1));
            println!("ORDINARY_ANSWER_ATOMIC_GATE passed: frozen roster, paired retries, read secrecy, rollback, one reveal and exact awards");
            // The first visit above was prepared without caps. Configure the
            // remaining synthetic visits under the settled room; the real host
            // control opens each fresh visit and freezes the new roster.
            db.execute("UPDATE qwiz_round_stand.ordinary_cards SET team_cap=3,player_cap=75 WHERE room=$1::text::uuid",&[&room]).unwrap();
            db.execute("UPDATE qwiz_round_stand.players SET entry_question=3 WHERE room=$1::text::uuid AND id=1",&[&room]).unwrap();
            let mut previous=generation.clone();
            let mut total_answers=79_i64;
            let mut total_score=400_i64;
            let mut all_times=Vec::new();
            let mut reconnect_sid=roles[PLAYERS+1].1.clone(); // linked device of player 2
            for visit in 1..=VISITS {
                let host=rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[CLIENTS-2]),&[],json!({"p_code":code}));
                assert_eq!(host.0,200);
                let advance=rpc_wire(addr,"qwiz_party_control_checked",Some(&tokens[CLIENTS-2]),&[],
                    json!({"p_room":room,"p_action":"next","p_revision":host.2["control_revision"]}));
                assert_eq!(advance.0,200,"next visit {visit}: {}",advance.2);
                assert_eq!(advance.2["phase"],"question");
                let snap=rpc_wire(addr,"qwiz_party_state_read",Some(&tokens[74]),&[],json!({"p_code":code}));
                assert_eq!(snap.0,200);
                assert_eq!(snap.2["index"],visit);
                assert_eq!(snap.2["eligible"],true);
                let current=snap.2["question_generation"].as_str().unwrap().to_owned();
                assert_ne!(current,previous);
                let eligible=|player:usize|player<=75 && player%4!=0 && (player!=1 || visit>=3);
                let expected=(1..=PLAYERS).filter(|&p|eligible(p)).count();
                let members:Vec<i64>=db.query_one("SELECT ARRAY(SELECT player FROM qwiz_round_stand.ordinary_run_members WHERE room=$1::text::uuid AND question_index=$2 ORDER BY player)",
                    &[&room,&visit]).unwrap().get(0);
                assert_eq!(members,(1..=PLAYERS).filter(|&p|eligible(p)).map(|p|p as i64).collect::<Vec<_>>(),"visit {visit} roster");

                // Replace the linked-device session between visits, without
                // replaying any mutation. Old session must fail closed.
                db.execute("UPDATE qwiz_geo_stand.auth_sessions SET not_after=clock_timestamp() WHERE id=$1",&[&reconnect_sid]).unwrap();
                let old=if visit==1{tokens[PLAYERS+1].clone()}else{
                    let mut c=claims();c["sub"]=json!(roles[PLAYERS+1].0);c["session_id"]=json!(reconnect_sid);sign(&k,&c,"stand-1")
                };
                reconnect_sid=run_sid(prefix,7900+visit as u32);
                db.execute("INSERT INTO qwiz_geo_stand.auth_sessions VALUES($1,$2,clock_timestamp()+interval '5 minutes')",
                    &[&reconnect_sid,&roles[PLAYERS+1].0]).unwrap();
                let mut c=claims();c["sub"]=json!(roles[PLAYERS+1].0);c["session_id"]=json!(reconnect_sid);
                let refreshed=sign(&k,&c,"stand-1");
                assert_eq!(rpc_wire(addr,"qwiz_party_state_read",Some(&old),&[],json!({"p_code":code})).0,403);
                let read=|token:Option<&str>|rpc_wire(addr,if token.is_some(){"qwiz_party_state_read"}else{"qwiz_party_projection_read"},token,&[],json!({"p_code":code}));
                for player in [1,4,76]{
                    let state=read(Some(&tokens[player-1]));
                    assert_eq!(state.0,200);
                    assert_eq!(state.2["eligible"],eligible(player),"visit {visit} player {player}");
                }
                let submit=|token:&str,gen:&str,index:i32|rpc_wire(addr,"qwiz_submit_answer",Some(token),&[],
                    json!({"p_room":room,"p_payload":{"index":visit%2,"expected_question_generation":gen,"expected_question_index":index}}));
                // Leave player 75 unanswered until every concurrent operation
                // is done. This makes secrecy and the early-reveal guard
                // deterministic even at maximum queue pressure.
                let gate=std::sync::Barrier::new(CLIENTS);
                let results=std::thread::scope(|scope|{
                    let tasks:Vec<_>=(0..CLIENTS).map(|client|{
                        let (gate,read,submit,tokens,current,previous,refreshed)=(&gate,&read,&submit,&tokens,&current,&previous,&refreshed);
                        scope.spawn(move||{
                            gate.wait();let start=Instant::now();
                            let reply=match client{
                                x if x==CLIENTS-1=>read(None),
                                x if x==CLIENTS-2||x==74=>read(Some(&tokens[x])),
                                x if x>=PLAYERS=>submit(if x==PLAYERS+1{refreshed}else{&tokens[x]},previous,visit-1),
                                x=>submit(&tokens[x],current,visit),
                            };
                            (client,reply.0,reply.2,start.elapsed().as_micros())
                        })
                    }).collect();
                    tasks.into_iter().map(|t|t.join().unwrap()).collect::<Vec<_>>()
                });
                let mut accepted=0;
                let mut times=Vec::with_capacity(CLIENTS);
                for (client,status,body,us) in results {
                    times.push(us);
                    if client==CLIENTS-1||client==CLIENTS-2||client==74{
                        assert_eq!(status,200,"visit {visit} read {client}: {body}");
                        assert_eq!(body["phase"],"question");
                        assert!(body["question"].get("correct").is_none());
                        assert!(body["question"].get("solution").is_none());
                        if client==74{assert_eq!(body["has_answer"],false);}
                        if client==CLIENTS-2{assert_eq!(body["eligible"],true);}
                    }else if client>=PLAYERS{
                        assert_eq!((status,body["error"].as_str()),(409,Some("stale_question")),"visit {visit}, client {client}: {body}");
                    }else if eligible(client+1){
                        assert_eq!(status,200,"visit {visit} answer {client}: {body}");
                        assert_eq!(body,json!({"accepted":true}));
                        accepted+=1;
                    }else{
                        assert_eq!((status,body["error"].as_str()),(403,Some("forbidden")),"visit {visit}, client {client}: {body}");
                    }
                }
                assert_eq!(accepted,expected-1);
                assert_eq!(read(Some(&refreshed)).2["has_answer"],true);
                assert_eq!(submit(&refreshed,&current,visit).2["error"],"answer_already_accepted");
                assert_eq!(read(None).2["phase"],"question");
                assert_eq!(submit(&tokens[74],&current,visit).2,json!({"accepted":true}));
                assert_eq!(read(None).2["phase"],"result");
                total_answers+=expected as i64;
                total_score+=expected as i64*10;
                let durable=db.query_one("SELECT (SELECT count(*) FROM qwiz_round_stand.answers a WHERE a.room=r.id),
                    (SELECT sum(points) FROM qwiz_round_stand.answers a WHERE a.room=r.id),
                    (SELECT sum(score) FROM qwiz_round_stand.teams t WHERE t.room=r.id),
                    (SELECT count(*) FROM qwiz_round_stand.phase_events e WHERE e.room=r.id),
                    (SELECT count(*) FROM qwiz_round_stand.ordinary_runs v WHERE v.room=r.id AND v.closed_us IS NOT NULL)
                    FROM qwiz_round_stand.rooms r WHERE r.id=$1::text::uuid",&[&room]).unwrap();
                for (col,want) in [(0_usize,total_answers),(1,total_score),(2,total_score),(3,visit as i64+1),(4,visit as i64+1)]{
                    assert_eq!(durable.get::<_,i64>(col),want,"visit {visit} durable column {col}");
                }
                times.sort_unstable();
                println!("ORDINARY_ANSWER_REPEAT visit={visit} clients={CLIENTS} accepted={expected} p50_us={} p95_us={} max_us={}",times[49],times[94],times[99]);
                all_times.extend(times);
                previous=current;
            }
            // Tie at the cap boundary: production uses (joined_at,id), not
            // the synthetic bigint. Move player 76 ahead of 75 by public UUID.
            // Player 76 is still excluded by team cap and must consume a rank.
            db.execute("UPDATE qwiz_round_stand.player_display SET joined_us=75,public_id=CASE WHEN id=75 THEN 'ffffffff-ffff-4fff-8fff-ffffffffffff'::uuid ELSE '00000000-0000-4000-8000-000000000001'::uuid END WHERE room=$1::text::uuid AND id IN (75,76)",&[&room]).unwrap();
            let tied:Vec<i64>=db.query_one("SELECT ARRAY(SELECT player FROM qwiz_round_stand.ordinary_roster($1::text::uuid,$2,0) ORDER BY player)",&[&room,&VISITS]).unwrap().get(0);
            assert_eq!(tied,(1..75_usize).filter(|p|p%4!=0).map(|p|p as i64).collect::<Vec<_>>());
            all_times.sort_unstable();
            println!("ORDINARY_ANSWER_REPEAT_GATE visits={VISITS} mixed_requests={} p95_us={} max_us={} durable_answers={total_answers} score={total_score}",
                all_times.len(),all_times[(all_times.len()*95).div_ceil(100)-1],all_times.last().unwrap());

        }
    }).await;
    s0.send(()).unwrap();s1.send(()).unwrap();
    server0.await.unwrap().unwrap();server1.await.unwrap().unwrap();result.unwrap();
}
