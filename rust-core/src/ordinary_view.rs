//! Ordinary-round state on the disposable stand. One read-only MVCC snapshot,
//! explicit public/private projections, and no tick or mutation on reconnect.
use crate::ordinary_pg_stand::Error;
use postgres::{Client, Statement};
use serde_json::{json, Map, Value};

pub(crate) struct Viewer<'a> {
    pub sid: &'a str,
    pub sub: &'a str,
    pub expiry: u64,
}
pub(crate) struct View(Statement, Statement);

// Private verdict lookup. One indexed answer lookup in the same MVCC
// statement as membership, session expiry and the disclosure boundary.
// Never grade again or reveal the answer key. Rewinds delete later receipts.
const VERDICT: &str = r#"
WITH wall AS MATERIALIZED(SELECT clock_timestamp() AS at)
SELECT r.phase,r.question_index,d.total,a.correct
FROM qwiz_round_stand.rooms r
JOIN qwiz_round_stand.display d ON d.room=r.id
JOIN qwiz_round_stand.access x ON x.room=r.id AND x.user_id=$3
JOIN qwiz_round_stand.players p ON (p.room,p.id)=(x.room,x.player)
JOIN qwiz_geo_stand.auth_sessions s ON s.id=$2 AND s.user_id=x.user_id
CROSS JOIN wall w
LEFT JOIN qwiz_round_stand.answers a ON
 (a.room,a.player,a.question_index)=(r.id,p.id,$5)
 AND (r.phase='finished' OR a.generation=r.generation)
WHERE r.id=$1::text::uuid AND (s.not_after IS NULL OR s.not_after>w.at)
 AND w.at<to_timestamp($4::bigint::double precision)
"#;

const SNAPSHOT: &str = r#"
WITH wall AS MATERIALIZED (SELECT clock_timestamp() AS at),
 scope AS MATERIALIZED (
  SELECT r.*,d.code,d.title,d.total,d.pause_remaining_us,d.control_epoch,d.sound_enabled,d.volume,d.music_enabled,d.cinema_key,w.at,
     (extract(epoch FROM w.at)*1000000)::bigint AS at_us,
     coalesce(s.user_id=d.owner_id AND a_admin.user_id IS NOT NULL,false) AS host,
     a.player,CASE WHEN p.id IS NULL THEN NULL ELSE (p.eligible AND p.entry_question<=greatest(r.question_index,0)
       AND (r.phase<>'question' OR NOT EXISTS(SELECT FROM qwiz_round_stand.ordinary_cards c WHERE c.room=r.id)
          OR EXISTS(SELECT FROM qwiz_round_stand.ordinary_runs v
             WHERE (v.room,v.question_index,v.generation)=(r.id,r.question_index,r.generation)
               AND v.closed_us IS NULL AND m.player IS NOT NULL))) END AS eligible,
     qwiz_round_stand.roulette_skipped(r.id,p.id,coalesce((SELECT ca.card FROM qwiz_round_stand.ordinary_activity ca WHERE ca.room=r.id),(r.question->>'round_index')::int)) AS roulette_skip,
     coalesce(m.cut_micros,p.cut_seconds::bigint*1000000,0) AS cut,coalesce(m.blind_indices,p.blind_indices) AS blind_indices,m.penalty_remaining
  FROM qwiz_round_stand.display d
  JOIN qwiz_round_stand.rooms r ON r.id=d.room
  CROSS JOIN wall w
  LEFT JOIN qwiz_geo_stand.auth_sessions s ON s.id=$2 AND s.user_id=$3
    AND (s.not_after IS NULL OR s.not_after>w.at)
    AND w.at<to_timestamp($4::bigint::double precision)
  LEFT JOIN qwiz_geo_stand.host_admins a_admin ON a_admin.user_id=s.user_id
  LEFT JOIN qwiz_round_stand.access a ON a.room=r.id AND a.user_id=s.user_id
  LEFT JOIN qwiz_round_stand.players p ON (p.room,p.id)=(a.room,a.player)
  LEFT JOIN qwiz_round_stand.ordinary_run_members m ON (m.room,m.question_index,m.player)=(r.id,r.question_index,p.id)
  WHERE d.code=$1 AND (
   ($5::bool AND d.show_projector) OR
   (NOT $5 AND s.id IS NOT NULL AND (a.player IS NOT NULL OR
     (s.user_id=d.owner_id AND a_admin.user_id IS NOT NULL)))
  )
 ), answer_counts AS MATERIALIZED (
  SELECT p.team,count(*) members,count(a.player) answered,count(*) FILTER(WHERE a.correct) correct
  FROM scope r JOIN qwiz_round_stand.players p ON p.room=r.id
  LEFT JOIN qwiz_round_stand.answers a ON (a.room,a.player,a.question_index,a.generation)=
        (p.room,p.id,r.question_index,r.generation)
  GROUP BY p.team
 ), team_rows AS (
  SELECT jsonb_agg(jsonb_build_object('id',d.public_id,'position',d.position,'name',d.name,'score',t.score,
    'players',coalesce(c.members,0),'answered',coalesce(c.answered,0),'correct',coalesce(c.correct,0)) ORDER BY d.position) AS value
  FROM scope r JOIN qwiz_round_stand.teams t ON t.room=r.id
  JOIN qwiz_round_stand.team_display d ON (d.room,d.id)=(t.room,t.id)
  LEFT JOIN answer_counts c ON c.team=t.id
 )
SELECT r.id::text,r.code,r.title,r.phase,r.question_index,r.total,r.generation,r.paused,r.deadline_us,
       r.at_us,to_jsonb(r.at),r.question,r.host,r.cinema_wait_us,r.flag_unlock_us,r.cut,r.blind_indices,
       (SELECT coalesce(sum(c.answered),0)::bigint FROM answer_counts c),
       EXISTS(SELECT FROM qwiz_round_stand.answers a
          WHERE (a.room,a.player,a.question_index,a.generation)=(r.id,r.player,r.question_index,r.generation)),
       coalesce(r.eligible,true) AND NOT r.roulette_skip,
       (SELECT jsonb_build_object('id',pd.public_id,'team_id',td.public_id)
        FROM qwiz_round_stand.players p
        JOIN qwiz_round_stand.player_display pd ON (pd.room,pd.id)=(p.room,p.id)
        JOIN qwiz_round_stand.team_display td ON (td.room,td.id)=(p.room,p.team)
        WHERE (p.room,p.id)=(r.id,r.player)),
       coalesce(team_rows.value,'[]'::jsonb),
       CASE WHEN r.host AND NOT $5 THEN
          (SELECT coalesce(jsonb_agg(jsonb_build_object('id',pd.public_id,'name',pd.nickname,
             'nickname',pd.nickname,'team_id',td.public_id) || CASE WHEN r.phase='lobby' THEN jsonb_build_object('group',pd.group_name) ELSE '{}'::jsonb END ORDER BY p.id),'[]'::jsonb)
           FROM qwiz_round_stand.players p
           JOIN qwiz_round_stand.player_display pd ON (pd.room,pd.id)=(p.room,p.id)
           JOIN qwiz_round_stand.team_display td ON (td.room,td.id)=(p.room,p.team)
           WHERE p.room=r.id)
       ELSE '[]'::jsonb END,
       (SELECT coalesce(sum(c.members),0)::bigint FROM answer_counts c),
       to_jsonb(to_timestamp(
         (CASE WHEN r.cinema_mode='waiting' THEN NULL
          WHEN r.paused AND r.pause_remaining_us IS NOT NULL THEN r.at_us+r.pause_remaining_us
          WHEN NOT r.paused THEN r.deadline_us ELSE NULL END -
          CASE WHEN r.phase='question' AND NOT r.host AND NOT $5 THEN r.cut ELSE 0 END
         )::double precision/1000000)),
       r.pause_remaining_us,
       CASE WHEN r.host AND NOT $5 AND EXISTS(SELECT FROM qwiz_round_stand.clock_rooms c WHERE c.room=r.id) THEN
         md5(jsonb_build_array(r.id,r.phase,r.generation,r.question_index,r.deadline_us,r.paused,r.pause_remaining_us,r.control_epoch,r.cinema_wait_us,r.cinema_mode)::text)
       END,
       (SELECT jsonb_build_object('type',CASE WHEN r.phase='intermission' THEN 'round_stats' ELSE 'round_intro' END,
           'title',CASE WHEN r.phase='intermission' THEN 'Итоги раунда' ELSE c.title END,
           'icon',c.icon,'settings',jsonb_build_object('stats_seconds',c.stats_seconds,'round_card',c.card,'lead_seconds',c.lead_seconds))
        FROM qwiz_round_stand.ordinary_cards c WHERE c.room=r.id AND c.kind='round'
          AND r.question->'round_index'=to_jsonb(c.card)),
       coalesce((SELECT rr.round_results FROM qwiz_round_stand.ordinary_activity a JOIN qwiz_round_stand.roulette_runs rr USING(room,card) WHERE a.room=r.id AND a.kind='roulette' AND rr.generation=r.generation AND rr.settled_us IS NOT NULL),
          (SELECT cp.round_results FROM qwiz_round_stand.ordinary_activity a
          JOIN qwiz_round_stand.captain_runs cp USING(room,card)
          WHERE a.room=r.id AND a.kind='captain' AND cp.generation=r.generation AND cp.awarded_us IS NOT NULL),
          (SELECT rr.payload FROM qwiz_round_stand.geography_timeline g
           JOIN qwiz_round_stand.ordinary_activity a ON (a.room,a.card)=(g.room,g.card)
           JOIN qwiz_round_stand.ordinary_round_results rr ON (rr.room,rr.card)=(g.room,g.card)
           WHERE g.room=r.id AND g.ordinary_generation=r.generation AND g.stage='stats'),
          (SELECT rr.payload FROM qwiz_round_stand.ordinary_round_results rr
          WHERE rr.room=r.id AND r.question->'round_index'=to_jsonb(rr.card))),
       (SELECT jsonb_build_object('type','finale','title',c.title,'sound',c.sound)
          FROM qwiz_round_stand.ordinary_cards c WHERE c.room=r.id AND c.kind='finale' ORDER BY c.card DESC LIMIT 1),
       (SELECT fr.payload FROM qwiz_round_stand.ordinary_final_results fr WHERE fr.room=r.id),
       r.countdown_seconds,
       (SELECT rr.public_metrics FROM qwiz_round_stand.ordinary_round_results rr
          WHERE rr.room=r.id AND r.question->'round_index'=to_jsonb(rr.card)),
       (SELECT jsonb_build_object('type',CASE WHEN a.kind='secret' AND s.stage='intro' THEN 'card_intro' WHEN a.kind='blitz' AND b.room IS NULL THEN 'card_intro' WHEN a.kind='captain' AND cp.room IS NULL THEN 'card_intro' WHEN a.kind='geography' AND gt.stage='intro' THEN 'card_intro' WHEN a.kind='geography' AND gt.stage='stats' THEN 'round_stats' WHEN a.kind IN ('secret','blitz','captain','roulette','noise','geography') THEN 'round' ELSE a.kind END,'title',CASE WHEN a.kind='geography' AND gt.stage='stats' THEN 'Итоги раунда' ELSE c.title END,'icon',c.icon,
          'settings',CASE WHEN a.kind='secret' AND s.stage='intro' THEN jsonb_build_object('queued_kind','round','queued_settings',jsonb_build_object('arcade_mode','sequence_memory'),'queued_icon',c.icon,'lead_seconds',10) WHEN a.kind='secret' THEN jsonb_build_object('arcade_mode','sequence_memory','arcade_seconds',sc.answer_seconds,'stats_seconds',7) WHEN a.kind='blitz' AND b.room IS NULL THEN jsonb_build_object('queued_kind','round','queued_settings',jsonb_build_object('arcade_mode','blitz','arcade_seconds',bc.duration_seconds),'queued_icon',c.icon,'lead_seconds',10) WHEN a.kind='blitz' THEN jsonb_build_object('arcade_mode','blitz','arcade_seconds',b.duration_seconds,'stats_seconds',7)
          WHEN a.kind='captain' AND cp.room IS NULL THEN jsonb_build_object('queued_kind','round','queued_settings',jsonb_build_object('arcade_mode','captain','arcade_seconds',cc.duration_seconds),'queued_icon',c.icon,'lead_seconds',10)
          WHEN a.kind='captain' THEN jsonb_build_object('arcade_mode','captain','arcade_seconds',cp.duration_seconds,'stats_seconds',7)
          WHEN a.kind='noise' THEN jsonb_build_object('arcade_mode','noise','arcade_seconds',na.seconds,'noise_mode',na.mode,'_noise_attempt',na.id,'stats_seconds',8,
            'noise_duration',33+na.seconds*CASE WHEN na.mode='hall' THEN (SELECT count(*) FROM qwiz_round_stand.noise_teams t WHERE t.attempt=na.id) ELSE 1 END
            +CASE WHEN na.mode='hall' THEN greatest(0,(SELECT count(*) FROM qwiz_round_stand.noise_teams t WHERE t.attempt=na.id)-1)*2 ELSE 0 END)
          WHEN a.kind='geography' AND gt.stage='intro' THEN jsonb_build_object('queued_kind','round','queued_settings',jsonb_build_object('arcade_mode','russia_map','arcade_seconds',gt.duration_seconds,'geo_count',gt.task_count,'geo_modes',gt.modes,'seconds',gt.question_seconds,'answer_seconds',gt.answer_seconds,'stats_seconds',c.stats_seconds),'queued_icon',c.icon,'lead_seconds',10)
          WHEN a.kind='geography' AND gt.stage='stats' THEN jsonb_build_object('stats_seconds',c.stats_seconds,'round_card',c.card)
          WHEN a.kind='geography' THEN jsonb_build_object('arcade_mode','russia_map','arcade_seconds',gt.duration_seconds,'geo_count',gt.task_count,'geo_modes',gt.modes,'seconds',gt.question_seconds,'answer_seconds',gt.answer_seconds,'stats_seconds',c.stats_seconds)
          WHEN a.kind='roulette' THEN jsonb_build_object('arcade_mode','blitz','arcade_seconds',greatest(1,(rr.betting_ends_us-rr.started_us-10000000)/1000000),'stats_seconds',6) ELSE '{}'::jsonb END,'sound',c.sound)
        FROM qwiz_round_stand.ordinary_activity a JOIN qwiz_round_stand.ordinary_cards c
          ON (c.room,c.card,c.kind)=(a.room,a.card,a.kind)
        LEFT JOIN qwiz_round_stand.secret_runs s ON (s.room,s.card)=(a.room,a.card)
        LEFT JOIN qwiz_round_stand.secret_config sc ON (sc.room,sc.card)=(a.room,a.card)
        LEFT JOIN qwiz_round_stand.blitz_runs b ON (b.room,b.card,b.generation)=(a.room,a.card,r.generation)
        LEFT JOIN qwiz_round_stand.blitz_config bc ON (bc.room,bc.card)=(a.room,a.card)
        LEFT JOIN qwiz_round_stand.captain_runs cp ON (cp.room,cp.card,cp.generation)=(a.room,a.card,r.generation)
        LEFT JOIN qwiz_round_stand.captain_config cc ON (cc.room,cc.card)=(a.room,a.card)
        LEFT JOIN qwiz_round_stand.roulette_runs rr ON (rr.room,rr.card,rr.generation)=(a.room,a.card,r.generation)
        LEFT JOIN qwiz_round_stand.noise_attempts na ON (na.room,na.card,na.generation)=(a.room,a.card,r.generation)
        LEFT JOIN qwiz_round_stand.geography_timeline gt ON (gt.room,gt.card,gt.ordinary_generation)=(a.room,a.card,r.generation) WHERE a.room=r.id),
       (EXISTS(SELECT FROM qwiz_round_stand.ordinary_activity a JOIN qwiz_round_stand.secret_runs s USING(room,card) WHERE a.room=r.id AND s.stage='settled')
       OR EXISTS(SELECT FROM qwiz_round_stand.ordinary_activity a JOIN qwiz_round_stand.blitz_runs b USING(room,card) WHERE a.room=r.id AND b.awarded_us IS NOT NULL)
       OR EXISTS(SELECT FROM qwiz_round_stand.ordinary_activity a JOIN qwiz_round_stand.captain_runs cp USING(room,card) WHERE a.room=r.id AND cp.awarded_us IS NOT NULL)),r.penalty_remaining,r.roulette_skip,
       EXISTS(SELECT FROM qwiz_round_stand.ordinary_activity a JOIN qwiz_round_stand.roulette_runs b USING(room,card) WHERE a.room=r.id AND a.kind='roulette' AND b.settled_us IS NOT NULL),
       EXISTS(SELECT FROM qwiz_round_stand.lobby_admission l WHERE l.room=r.id),
       jsonb_build_object('sound_enabled',r.sound_enabled,'volume',r.volume,'music_enabled',r.music_enabled),
       r.cinema_mode,to_jsonb(to_timestamp(r.cinema_wait_us::double precision/1000000)),
       CASE WHEN r.host AND NOT $5 THEN r.cinema_key::text END
FROM scope r CROSS JOIN team_rows
"#;

impl View {
    pub(crate) fn attach(db: &mut Client) -> Result<Option<Self>, postgres::Error> {
        let available: bool = db
            .query_one(
                "SELECT to_regclass('qwiz_round_stand.display') IS NOT NULL",
                &[],
            )?
            .get(0);
        if available {
            Ok(Some(Self(db.prepare(SNAPSHOT)?,db.prepare(VERDICT)?)))
        } else {
            Ok(None)
        }
    }

    // Discovery is global only among explicitly public stand rooms.
    // The public payload is deliberately limited to code, phase and title.
    // The host directory is owner-scoped before applying its 30-room limit.
    // Count archive entries separately, including empty finished shells.
    // Neither query reads private answers or performs any writes.
    pub(crate) fn host_directory(&self,db:&mut Client,viewer:Viewer<'_>,archive_preview:bool)->Result<Value,Error>{
        let expiry=i64::try_from(viewer.expiry).map_err(|_|Error::Denied)?;
        let sql=if archive_preview{
            r#"WITH auth AS MATERIALIZED(
                SELECT s.user_id FROM qwiz_geo_stand.auth_sessions s
                JOIN qwiz_geo_stand.host_admins a USING(user_id)
                WHERE s.id=$1 AND s.user_id=$2 AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
                  AND clock_timestamp()<to_timestamp($3::bigint::double precision)
              )
              SELECT jsonb_build_object('count',(SELECT count(*) FROM qwiz_round_stand.display d
                JOIN qwiz_round_stand.rooms r ON r.id=d.room
                WHERE d.owner_id=auth.user_id AND (d.archived OR r.phase='finished')),'deleted',false)
              FROM auth"#
        }else{
            r#"WITH auth AS MATERIALIZED(
                SELECT s.user_id FROM qwiz_geo_stand.auth_sessions s
                JOIN qwiz_geo_stand.host_admins a USING(user_id)
                WHERE s.id=$1 AND s.user_id=$2 AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
                  AND clock_timestamp()<to_timestamp($3::bigint::double precision)
              ), recent AS MATERIALIZED(
                SELECT d.room,d.code,d.title,d.created_at,r.phase
                FROM auth JOIN qwiz_round_stand.display d ON d.owner_id=auth.user_id
                JOIN qwiz_round_stand.rooms r ON r.id=d.room
                WHERE NOT d.archived AND (r.phase<>'finished'
                  OR EXISTS(SELECT FROM qwiz_round_stand.players p WHERE p.room=d.room)
                  OR EXISTS(SELECT FROM qwiz_round_stand.answers a WHERE a.room=d.room))
                ORDER BY d.created_at DESC,d.room DESC LIMIT 30
              )
              SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.room,'code',r.code,'title',r.title,
                'phase',r.phase,'created_at',r.created_at,
                'players',(SELECT count(*) FROM qwiz_round_stand.players p WHERE p.room=r.room),
                'teams',(SELECT count(*) FROM qwiz_round_stand.teams t WHERE t.room=r.room))
                ORDER BY r.created_at DESC,r.room DESC) FROM recent r),'[]'::jsonb) FROM auth"#
        };
        Ok(db.query_opt(sql,&[&viewer.sid,&viewer.sub,&expiry])?.ok_or(Error::Denied)?.get(0))
    }

    pub(crate) fn audience_active_room(&self,db:&mut Client)->Result<Value,Error>{
        Ok(db.query_one("SELECT coalesce((SELECT jsonb_build_object('code',d.code,'phase',r.phase,'title',d.title)
          FROM qwiz_round_stand.display d JOIN qwiz_round_stand.rooms r ON r.id=d.room
          WHERE d.show_projector AND r.phase IN ('lobby','countdown','question','result','intermission')
          ORDER BY (r.phase='lobby'),d.created_at DESC,d.room DESC LIMIT 1),
          jsonb_build_object('code',NULL,'phase',NULL,'title',NULL))",&[])?.get(0))
    }

    pub(crate) fn projector_preferences(&self,db:&mut Client,viewer:Viewer<'_>,room:&str,
        enabled:Option<bool>,volume:Option<i16>,music:Option<bool>,music_only:bool)->Result<Value,Error>{
        if volume.is_some_and(|v|!(0..=100).contains(&v)){return Err(Error::Invalid)}
        let expiry=i64::try_from(viewer.expiry).map_err(|_|Error::Denied)?;
        // Read requests do not create preference rows or acquire mutation locks.
        let row=if enabled.is_none()&&volume.is_none()&&music.is_none(){
            db.query_opt("SELECT d.sound_enabled,d.volume,d.music_enabled FROM qwiz_round_stand.display d
              JOIN qwiz_geo_stand.auth_sessions s ON s.id=$2 AND s.user_id=$3 AND s.user_id=d.owner_id
              JOIN qwiz_geo_stand.host_admins a ON a.user_id=s.user_id
              WHERE d.room=$1::text::uuid AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
                AND clock_timestamp()<to_timestamp($4::bigint::double precision)",&[&room,&viewer.sid,&viewer.sub,&expiry])?
        }else{
            // Lock only the display row and the authorized session; coalesce
            // against the latest committed values so concurrent independent
            // controls cannot overwrite each other.
            db.query_opt("WITH authorized AS MATERIALIZED(
              SELECT s.id FROM qwiz_geo_stand.auth_sessions s JOIN qwiz_geo_stand.host_admins a ON a.user_id=s.user_id
              WHERE s.id=$2 AND s.user_id=$3 AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
                AND clock_timestamp()<to_timestamp($4::bigint::double precision) FOR SHARE OF s,a)
              UPDATE qwiz_round_stand.display d SET sound_enabled=coalesce($5,d.sound_enabled),
                 volume=coalesce($6,d.volume),music_enabled=coalesce($7,d.music_enabled)
              FROM authorized WHERE d.room=$1::text::uuid AND d.owner_id=$3
                AND clock_timestamp()<to_timestamp($4::bigint::double precision)
                AND EXISTS(SELECT FROM qwiz_geo_stand.auth_sessions s WHERE s.id=authorized.id AND (s.not_after IS NULL OR s.not_after>clock_timestamp()))
              RETURNING d.sound_enabled,d.volume,d.music_enabled",&[&room,&viewer.sid,&viewer.sub,&expiry,&enabled,&volume,&music])?
        }.ok_or(Error::Denied)?;
        Ok(if music_only{json!({"music_enabled":row.get::<_,bool>(2)})}else{
            json!({"sound_enabled":row.get::<_,bool>(0),"volume":row.get::<_,i16>(1),"music_enabled":row.get::<_,bool>(2)})
        })
    }

    // The room lock serializes capacity, assignment and reconnects. A
    // provisioned device already in access keeps its existing player ID.
    // New principals must be explicitly admitted to this synthetic subset.
    pub(crate) fn join(&self,db:&mut Client,viewer:Viewer<'_>,code:&str,name:&str,group:&str,
        team:Option<&str>,inviter:Option<&str>)->Result<Value,Error>{
        let name=name.trim();
        if !(2..=100).contains(&name.chars().count())||name.contains('\0')||group.contains('\0')||inviter.is_some()&&team.is_none(){
            return Err(Error::Invalid)
        }
        let group:String=group.trim().chars().take(50).collect();
        let expiry=i64::try_from(viewer.expiry).map_err(|_|Error::Denied)?;
        let mut tx=db.transaction()?;
        // Same per-subject lock as profile linking. Lock room after verifying
        // session; no credential hashing is performed while holding the room.
        tx.query_one("SELECT pg_advisory_xact_lock(hashtextextended('qwiz-student:'||$1::text,0))",&[&viewer.sub])?;
        if tx.query_opt("SELECT id FROM qwiz_geo_stand.auth_sessions WHERE id=$1 AND user_id=$2
          AND (not_after IS NULL OR not_after>clock_timestamp()) AND clock_timestamp()<to_timestamp($3::bigint::double precision)
          FOR SHARE",&[&viewer.sid,&viewer.sub,&expiry])?.is_none(){return Err(Error::Denied)}
        let room=tx.query_opt("SELECT r.id::text,r.phase,r.question_index,r.paused,r.deadline_us,d.owner_id
          FROM qwiz_round_stand.display d JOIN qwiz_round_stand.rooms r ON r.id=d.room
          JOIN qwiz_round_stand.lobby_admission l ON l.room=r.id
          WHERE d.code=$1 FOR UPDATE OF r FOR SHARE OF d,l",&[&code])?.ok_or(Error::Denied)?;
        let id:String=room.get(0);
        let phase:String=room.get(1);
        let owner:String=room.get(5);
        if tx.query_opt("SELECT id FROM qwiz_geo_stand.auth_sessions WHERE id=$1 AND user_id=$2
          AND (not_after IS NULL OR not_after>clock_timestamp()) AND clock_timestamp()<to_timestamp($3::bigint::double precision)
          FOR SHARE",&[&viewer.sid,&viewer.sub,&expiry])?.is_none(){return Err(Error::Denied)}
        if phase=="finished"{return Err(Error::Closed)}
        let requested=if let Some(team)=team{
            let t=tx.query_opt("SELECT id FROM qwiz_round_stand.team_display WHERE room=$1::text::uuid AND public_id=$2::text::uuid",
                &[&id,&team])?.ok_or(Error::Denied)?.get::<_,i64>(0);
            if let Some(inviter)=inviter{
                if tx.query_opt("SELECT p.id FROM qwiz_round_stand.player_display d
                 JOIN qwiz_round_stand.players p ON (p.room,p.id)=(d.room,d.id)
                 WHERE d.room=$1::text::uuid AND d.public_id=$2::text::uuid AND p.team=$3",
                 &[&id,&inviter,&t])?.is_none(){return Err(Error::Denied)}
            }
            Some(t)
        }else{None};
        let account:Option<String>=tx.query_opt("SELECT account_id::text FROM qwiz_round_stand.student_links WHERE user_id=$1",&[&viewer.sub])?.map(|r|r.get(0));
        let direct:Option<i64>=tx.query_opt("SELECT player FROM qwiz_round_stand.access WHERE room=$1::text::uuid AND user_id=$2",&[&id,&viewer.sub])?.map(|r|r.get(0));
        let existing=if let Some(ref account)=account{
            // Canonical membership plus pre-existing linked-device history.
            // Ambiguous historical rows are never merged or chosen arbitrarily.
            let rows=tx.query("SELECT player FROM qwiz_round_stand.student_room_membership WHERE room=$1::text::uuid AND account_id=$2::text::uuid
              UNION SELECT x.player FROM qwiz_round_stand.access x JOIN qwiz_round_stand.student_links l ON l.user_id=x.user_id
               WHERE x.room=$1::text::uuid AND l.account_id=$2::text::uuid",&[&id,account])?;
            if rows.len()>1{return Err(Error::Denied)}
            let canonical:Option<i64>=rows.first().map(|r|r.get(0));
            if direct.is_some()&&canonical.is_some()&&direct!=canonical{return Err(Error::Denied)}
            direct.or(canonical)
        }else{direct};
        if let Some(player)=existing{
            let p=tx.query_opt("SELECT d.public_id::text,t.public_id::text,p.team
              FROM qwiz_round_stand.players p
              JOIN qwiz_round_stand.player_display d ON (d.room,d.id)=(p.room,p.id)
              JOIN qwiz_round_stand.team_display t ON (t.room,t.id)=(p.room,p.team)
              WHERE p.room=$1::text::uuid AND p.id=$2",&[&id,&player])?.ok_or(Error::Denied)?;
            if requested.is_some_and(|t|t!=p.get::<_,i64>(2)){return Err(Error::Denied)}
            if let Some(ref account)=account{
                if owner==viewer.sub{return Err(Error::Denied)}
                let foreign:bool=tx.query_one("SELECT EXISTS(
                  SELECT FROM qwiz_round_stand.student_room_membership WHERE room=$1::text::uuid AND player=$2 AND account_id<>$3::text::uuid
                  UNION ALL SELECT FROM qwiz_round_stand.access x JOIN qwiz_round_stand.student_links l ON l.user_id=x.user_id
                    WHERE x.room=$1::text::uuid AND x.player=$2 AND l.account_id<>$3::text::uuid
                  )",&[&id,&player,account])?.get(0);
                if foreign{return Err(Error::Denied)}
                tx.execute("INSERT INTO qwiz_round_stand.student_room_membership(room,account_id,player)
                  VALUES($1::text::uuid,$2::text::uuid,$3) ON CONFLICT(room,account_id) DO NOTHING",&[&id,account,&player])?;
                if direct.is_none(){
                    tx.execute("INSERT INTO qwiz_round_stand.access(room,user_id,player) VALUES($1::text::uuid,$2,$3)",&[&id,&viewer.sub,&player])?;
                }
            }
            let result=json!({"code":code,"player_id":p.get::<_,String>(0),"team_id":p.get::<_,String>(1)});
            tx.commit()?;return Ok(result)
        }
        if phase!="lobby"||room.get::<_,i32>(2)>=0||room.get::<_,bool>(3)||room.get::<_,Option<i64>>(4).is_some(){return Err(Error::Legacy)}
        if owner==viewer.sub||tx.query_opt("SELECT user_id FROM qwiz_round_stand.lobby_guests WHERE room=$1::text::uuid AND user_id=$2 FOR SHARE",
            &[&id,&viewer.sub])?.is_none(){return Err(Error::Denied)}
        let counts=tx.query_one("SELECT count(*),coalesce(max(id),0) FROM qwiz_round_stand.players WHERE room=$1::text::uuid",&[&id])?;
        if counts.get::<_,i64>(0)>=80{return Err(Error::Closed)}
        let player=counts.get::<_,i64>(1).checked_add(1).ok_or(Error::Invalid)?;
        let chosen=tx.query_opt("SELECT d.id,d.public_id::text FROM qwiz_round_stand.team_display d
            LEFT JOIN qwiz_round_stand.players p ON (p.room,p.team)=(d.room,d.id)
            WHERE d.room=$1::text::uuid AND ($2::bigint IS NULL OR d.id=$2)
            GROUP BY d.id,d.public_id ORDER BY count(p.id),random() LIMIT 1",&[&id,&requested])?.ok_or(Error::Legacy)?;
        let team_id:i64=chosen.get(0);
        let team_public:String=chosen.get(1);
        tx.execute("INSERT INTO qwiz_round_stand.players(room,id,team,eligible) VALUES($1::text::uuid,$2,$3,true)",&[&id,&player,&team_id])?;
        let public:String=tx.query_one("INSERT INTO qwiz_round_stand.player_display(room,id,public_id,nickname,joined_us,group_name)
            VALUES($1::text::uuid,$2,gen_random_uuid(),$3,(extract(epoch FROM clock_timestamp())*1000000)::bigint,$4)
            RETURNING public_id::text",&[&id,&player,&name,&group])?.get(0);
        tx.execute("INSERT INTO qwiz_round_stand.access(room,user_id,player) VALUES($1::text::uuid,$2,$3)",&[&id,&viewer.sub,&player])?;
        if let Some(ref account)=account{
            tx.execute("INSERT INTO qwiz_round_stand.student_room_membership(room,account_id,player)
              VALUES($1::text::uuid,$2::text::uuid,$3)",&[&id,account,&player])?;
        }
        tx.commit()?;
        Ok(json!({"code":code,"player_id":public,"team_id":team_public}))
    }

    pub(crate) fn verdict(&self,db:&mut Client,room:&str,index:i32,viewer:Viewer<'_>)->Result<Value,Error>{
        if index<0{return Err(Error::Invalid)}
        let expiry=i64::try_from(viewer.expiry).map_err(|_|Error::Denied)?;
        let row=db.query_opt(&self.1,&[&room,&viewer.sid,&viewer.sub,&expiry,&index])?.ok_or(Error::Denied)?;
        let phase:&str=row.get(0);
        let current:i32=row.get(1);
        let total:i32=row.get(2);
        if index>=total{return Err(Error::Invalid)}
        if !matches!(phase,"result"|"finished")||phase=="result"&&index!=current{return Err(Error::Closed)}
        let correct:Option<bool>=row.get(3);
        Ok(json!({"answered":correct.is_some(),"correct":correct.unwrap_or(false)}))
    }

    pub(crate) fn read(
        &self,
        db: &mut Client,
        code: &str,
        viewer: Option<Viewer<'_>>,
    ) -> Result<Value, Error> {
        let projector = viewer.is_none();
        let sid = viewer.as_ref().map(|v| v.sid);
        let sub = viewer.as_ref().map(|v| v.sub);
        let expiry = viewer.and_then(|v| i64::try_from(v.expiry).ok());
        let row = db
            .query_opt(&self.0, &[&code, &sid, &sub, &expiry, &projector])?
            .ok_or(Error::Denied)?;
        let phase: &str = row.get(3);
        let paused: bool = row.get(7);
        let deadline: Option<i64> = row.get(8);
        let now: i64 = row.get(9);
        let q: Value = row.get(11);
        let host: bool = row.get(12);
        let cinema: Option<i64> = row.get(13);
        let memory: Option<i64> = row.get(14);
        let cinema_mode:Option<&str>=row.get(40);
        if phase=="lobby" {
            if !row.get::<_,bool>(38)||paused||deadline.is_some()||row.get::<_,i32>(4)>=0{return Err(Error::Legacy)}
            let raw:Value=row.get(21);
            let teams=raw.as_array().ok_or(Error::Legacy)?.iter().map(|t|{
                if projector {json!({"id":t["id"],"name":t["name"],"position":t["position"],"members":t["players"],"answered":0,"correct":null,"score":null})}
                else {json!({"id":t["id"],"name":t["name"],"position":t["position"],"players":t["players"],"score":t["score"]})}
            }).collect::<Vec<_>>();
            let common=json!({"code":row.get::<_,&str>(1),"title":row.get::<_,&str>(2),"phase":"lobby","index":row.get::<_,i32>(4),
                "total":row.get::<_,i32>(5),"server_now":row.get::<_,Value>(10),"ends_at":null,"duration":0,"question":null,
                "activity":null,"round_results":null,"paused":false,"teams":teams,"_transition":{"action":"none"}});
            let mut frame=common.as_object().cloned().ok_or(Error::Invalid)?;
            if projector{
                frame.insert("screen_settings".into(),row.get::<_,Value>(39));
                frame.insert("player_count".into(),json!(row.get::<_,i64>(23)));
                frame.insert("question_stats".into(),json!([]));
            }else{
                let me:Option<Value>=row.get(20);
                if !host&&me.is_none(){return Err(Error::Denied)}
                let private=json!({"room_id":row.get::<_,&str>(0),"host":host,"me":me,"players":row.get::<_,Value>(22),
                   "answers_count":0,"has_answer":false,"eligible":false,"answer":null,
                   "public_stats":{"teams":[],"players":[],"question_stats":[]}});
                frame.extend(private.as_object().cloned().ok_or(Error::Invalid)?);
                if host{frame.insert("cinema_control_key".into(),json!(row.get::<_,Option<String>>(42)));}
            }
            return Ok(Value::Object(frame))
        }
        let kind = q["kind"].as_str().unwrap_or("single");
        let cinema_active=kind=="video"&&phase=="question"&&cinema.is_some()&&matches!(cinema_mode,Some("waiting"|"video"|"frame"));
        if !supported(kind)
            || kind=="video"&&(!crate::ordinary_clock::cinema_question(&q)||phase=="question"&&!cinema_active)
            || kind=="hotspot"&&crate::ordinary_clock::hotspot_values(&q).is_none()
            || !matches!(phase, "question" | "result" | "countdown" | "intermission" | "finished")
            || paused && row.get::<_, Option<i64>>(25).is_none()
            || phase != "finished" && !paused && deadline.is_none_or(|d| d <= now) && !row.get::<_,bool>(34) && !(cinema_active&&cinema_mode==Some("waiting"))
            || cinema.is_some()&&!cinema_active
            || memory.is_some()
            || !crate::ordinary_clock::active_flag_shape(&q)
        {
            // Never wake the legacy mutating tick for a Rust-owned room.
            // The standalone clock is separately opted in; reads never advance it.
            return Err(Error::Legacy);
        }
        let result = phase == "result";
        let passive: Option<Value> = if phase=="intermission" {row.get(33)} else {None};
        let stats = phase == "intermission" && passive.is_none();
        let finished = phase == "finished";
        let mut activity: Option<Value> = if finished { row.get(29) } else if passive.is_some() {passive.clone()} else if stats || phase == "countdown" { row.get(27) } else { None };
        let captain_results=passive.as_ref().is_some_and(|a|a["settings"]["arcade_mode"]=="captain")&&row.get::<_,bool>(34);
        let roulette_results=passive.as_ref().is_some_and(|a|a["settings"]["arcade_mode"]=="blitz")&&row.get::<_,bool>(37);
        let geography_results=passive.as_ref().is_some_and(|a|a["type"]=="round_stats");
        let mut round_results: Option<Value> = if stats || captain_results || roulette_results || geography_results { row.get(28) } else { None };
        let final_results: Option<Value> = if finished { row.get(30) } else if stats || passive.as_ref().is_some_and(|p|matches!(p["type"].as_str(),Some("team_stats"|"player_stats"))) { row.get(32) } else { None };
        if (stats && (activity.is_none() || round_results.is_none() || final_results.is_none())) ||
            (finished && (activity.is_none() || final_results.is_none())) {
            return Err(Error::Legacy);
        }
        // The projector is aggregate-only, including cached round summaries.
        if projector {
            if let Some(Value::Object(r)) = round_results.as_mut() {
                r.remove("players");
                r.remove("player_unit");
            }
        }
        let disclosed = result || stats || finished || final_results.is_some();
        if phase == "countdown" && activity.is_none() {
            activity=Some(json!({"type":"round_intro","title":q["topic"].as_str().unwrap_or("Раунд")}));
        }
        let mut safe_question = question_view(&q, kind);
        if kind=="video"&&!projector&&!host { safe_question.as_object_mut().ok_or(Error::Invalid)?.remove("media_url"); }
        if !q["flag_assembly"].is_null(){
            let (palette,order)=crate::ordinary_clock::assembly_view(&q,kind).ok_or(Error::Legacy)?;
            if matches!(phase,"question"|"result"){
                safe_question["flag_assembly"]=palette;
                // The original artwork renderer reads solution.order only
                // after reveal. Never serialize any other solution fields.
                if result{safe_question["solution"]=json!({"order":order});}
            }
        }
        if phase == "countdown" {
            // Keep only already sanitized intro metadata, no prompt or options.
            if let Some(obj) = safe_question.as_object_mut() {
                obj.retain(|k, _| matches!(k.as_str(), "round_index" | "topic" | "round_sound"));
            }
        }
        if phase=="intermission" || finished { safe_question=Value::Null; }
        let reveal = if result {
            answer_view(&q, kind)?
        } else {
            Value::Null
        };
        let cut: i64 = row.get(15);
        let blind: Option<Vec<i32>> = row.get(16);
        let raw: Value = row.get(21);
        let raw = raw.as_array().ok_or(Error::Legacy)?;
        let show_metrics = projector || host || disclosed;
        let mut metrics: Vec<_> = raw
            .iter()
            .filter(|_| show_metrics)
            .map(|t| {
                json!({
                   "id":t["id"],"name":t["name"],"position":t["position"],
                   "score":if disclosed{t["score"].clone()}else{Value::Null},
                   "members":t["players"],"answered":t["answered"],
                   "correct":if disclosed{t["correct"].clone()}else{Value::Null},
                })
            })
            .collect();
        if let Some(f)=final_results.as_ref(){
            metrics=f["teams"].as_array().ok_or(Error::Legacy)?.clone();
        }
        let teams: Vec<_> = raw
            .iter()
            .map(|t| {
                json!({"id":t["id"],"name":t["name"],"position":t["position"],
            "score":t["score"],"players":t["players"]})
            })
            .collect();
        let ends: Option<Value> = row.get(24);
        let base_duration = if phase == "countdown" { i64::from(row.get::<_,i32>(31)) } else if stats { int(&activity.as_ref().ok_or(Error::Legacy)?["settings"]["stats_seconds"],7) } else if let Some(a)=passive.as_ref(){if a["type"]=="break"{12}else if a["type"]=="card_intro"{10}else if a["type"]=="round_stats"{int(&a["settings"]["stats_seconds"],7)}else if a["settings"]["arcade_mode"]=="russia_map"{int(&a["settings"]["arcade_seconds"],60)}else if a["settings"]["arcade_mode"]=="sequence_memory"{int(&a["settings"]["arcade_seconds"],45)+21}else if a["settings"]["arcade_mode"]=="captain"{int(&a["settings"]["arcade_seconds"],100)}else if a["settings"]["arcade_mode"]=="noise"{int(&a["settings"]["noise_duration"],53)}else{9}} else if finished { 0 } else if result {
            int(&q["answer_duration"], 8).clamp(5, 30)
        } else {
            int(&q["duration"], 30).clamp(10, 120)
        };
        let duration = seconds_json((base_duration.saturating_mul(1_000_000)
            - if phase == "question" && !projector && !host { cut } else { 0 })
            .max(1_000_000));
        let common = json!({"code":row.get::<_,&str>(1),"title":row.get::<_,&str>(2),"phase":phase,
          "index":row.get::<_,i32>(4),"total":row.get::<_,i32>(5),"server_now":row.get::<_,Value>(10),
          "ends_at":ends,"duration":duration,"question":safe_question,"activity":activity,"round_results":round_results,
          "paused":paused,"_transition":{"action":"none"}});
        let mut frame = common.as_object().cloned().ok_or(Error::Invalid)?;
        if cinema_active{
            frame.insert("cinema_mode".into(),json!(cinema_mode));
            frame.insert("cinema_wait_until".into(),row.get::<_,Value>(41));
        }
        if host{frame.insert("cinema_control_key".into(),json!(row.get::<_,Option<String>>(42)));}
        if !projector && !host && row.get::<_, Option<Value>>(20).is_none() {
            return Err(Error::Legacy);
        }
        if projector {
            frame.insert("screen_settings".into(),row.get::<_,Value>(39));
            frame.insert("teams".into(), json!(metrics));
            frame.insert("question_stats".into(), final_results.as_ref().map(|f|f["question_stats"].clone()).unwrap_or(json!([])));
            frame.insert("player_count".into(), json!(row.get::<_, i64>(23)));
            if result {
                frame.insert("answer".into(), reveal);
            }
        } else {
            let private = json!({"room_id":row.get::<_,&str>(0),"host":host,"answer":reveal,
              "eligible":row.get::<_,bool>(19),"roulette_skip":row.get::<_,bool>(36),"me":row.get::<_,Option<Value>>(20),
              "teams":teams,"players":row.get::<_,Value>(22),
              "answers_count":row.get::<_,i64>(17),"has_answer":row.get::<_,bool>(18),
              "public_stats":{"teams":metrics,"players":final_results.as_ref().map(|f|f["players"].clone()).unwrap_or(json!([])),"question_stats":final_results.as_ref().map(|f|f["question_stats"].clone()).unwrap_or(json!([]))}});
            frame.extend(private.as_object().cloned().ok_or(Error::Invalid)?);
            if host {
                if let Some(revision) = row.get::<_, Option<String>>(26) {
                    frame.insert("control_revision".into(), json!(revision));
                }
            }
            if !host && phase == "question" {
                frame.insert("question_generation".into(), json!(row.get::<_, &str>(6)));
                if cut > 0 {
                    frame.insert(
                        "penalty".into(),
                        json!({"kind":"time_fog","cut_seconds":seconds_json(cut)}),
                    );
                } else if let Some(indices) = blind {
                    frame.insert(
                        "penalty".into(),
                        json!({"kind":"blind_zone","allowed_indices":indices}),
                    );
                }
                if let (Some(remaining),Some(penalty))=(row.get::<_,Option<i32>>(35),frame.get_mut("penalty")) {
                    penalty["remaining"]=json!(remaining);
                }
            }
        }
        Ok(Value::Object(frame))
    }
}

// Preserve the legacy integer JSON representation for whole seconds.
fn seconds_json(micros:i64)->Value {
    if micros%1_000_000==0 { json!(micros/1_000_000) } else { json!(micros as f64/1_000_000.0) }
}
fn int(number: &Value, default: i64) -> i64 {
    number
        .as_i64()
        .or_else(|| number.as_str()?.parse().ok())
        .unwrap_or(default)
}
fn supported(kind: &str) -> bool {
    matches!(
        kind,
        "single"
            | "boolean"
            | "flag"
            | "portrait"
            | "image"
            | "audio"
            | "video"
            | "map"
            | "poll"
            | "multi"
            | "order"
            | "sequence"
            | "match"
            | "text"
            | "riddle"
            | "puzzle"
            | "blitz"
            | "date"
            | "number"
            | "estimate"
            | "hotspot"
    )
}
fn safe_url(v: &Value) -> Option<&str> {
    let s = v.as_str()?;
    ((s.starts_with("https://") || s.starts_with("./")) && !s.chars().any(char::is_whitespace))
        .then_some(s)
}
fn option_label(v: &Value) -> Option<&str> {
    v.as_str().or_else(|| v["label"].as_str())
}
fn question_view(q: &Value, kind: &str) -> Value {
    let mut out = Map::new();
    out.insert("kind".into(), json!(kind));
    for key in [
        "prompt",
        "topic",
        "round_sound",
        "round_index",
        "duration",
        "answer_duration",
    ] {
        if q[key].is_string() || q[key].is_number() {
            out.insert(key.into(), q[key].clone());
        }
    }
    for key in ["media_url", "illustration_url"] {
        if let Some(url) = safe_url(&q[key]) {
            out.insert(key.into(), json!(url));
        }
    }
    if let Some(visual)=crate::ordinary_clock::flag_visual(q){
        out.insert("flag_visual".into(),visual);
    }
    if let Some(options) = q["options"].as_array() {
        out.insert("options".into(),json!(options.iter().map(|v|match v{
            Value::String(_)=>v.clone(),
            Value::Object(_)=>{
                if let Some(stripes)=crate::ordinary_clock::stripe_option(v){stripes}
                else{
                    let mut o=Map::new();
                    if let Some(label)=option_label(v){o.insert("label".into(),json!(label));}
                    if let Some(url)=safe_url(&v["image_url"]){o.insert("image_url".into(),json!(url));}
                    Value::Object(o)
                }
            },
            _=>Value::Null
        }).collect::<Vec<_>>()));
    }
    if let Some(choices) = q["match_choices"].as_array() {
        out.insert(
            "match_choices".into(),
            json!(choices.iter().filter_map(Value::as_str).collect::<Vec<_>>()),
        );
    }
    Value::Object(out)
}
fn answer_view(q: &Value, kind: &str) -> Result<Value, Error> {
    let sol = &q["solution"];
    let mut indices = Vec::<usize>::new();
    let mut image = None;
    let mut hotspot=Value::Null;
    let options = || q["options"].as_array().ok_or(Error::Legacy);
    let labels = |i: usize| {
        sol["option_labels"]
            .get(i)
            .and_then(Value::as_str)
            .or_else(|| options().ok()?.get(i).and_then(option_label))
            .ok_or(Error::Legacy)
    };
    let text = match kind {
        "hotspot" => {
            crate::ordinary_clock::hotspot_values(q).ok_or(Error::Legacy)?;
            hotspot=json!({"x":sol["x"],"y":sol["y"],"radius":sol["radius"]});
            "Правильная область отмечена на иллюстрации".to_owned()
        }
        "poll" => "Голосование завершено".to_owned(),
        "multi" => {
            indices = sol["correct_indices"]
                .as_array()
                .ok_or(Error::Legacy)?
                .iter()
                .map(|v| {
                    v.as_u64()
                        .and_then(|i| usize::try_from(i).ok())
                        .ok_or(Error::Legacy)
                })
                .collect::<Result<Vec<_>, _>>()?;
            indices
                .iter()
                .map(|&i| labels(i))
                .collect::<Result<Vec<_>, _>>()?
                .join(" · ")
        }
        "match" => {
            let keys = sol["matches"].as_array().ok_or(Error::Legacy)?;
            if options()?.len() != keys.len() {
                return Err(Error::Legacy);
            }
            options()?
                .iter()
                .zip(keys)
                .map(|(q, a)| {
                    Ok(format!(
                        "{} → {}",
                        option_label(q).ok_or(Error::Legacy)?,
                        a.as_str().ok_or(Error::Legacy)?
                    ))
                })
                .collect::<Result<Vec<_>, Error>>()?
                .join("; ")
        }
        "order" | "sequence" if !q["flag_assembly"].is_null() =>
            crate::ordinary_clock::assembly_view(q,kind).ok_or(Error::Legacy)?.1.join(" → "),
        "order" | "sequence" => sol["order"]
            .as_array()
            .ok_or(Error::Legacy)?
            .iter()
            .map(|v| v.as_str().ok_or(Error::Legacy))
            .collect::<Result<Vec<_>, _>>()?
            .join(" → "),
        "text" | "number" | "estimate" | "date" | "riddle" | "puzzle" | "blitz" => {
            sol["answer"].as_str().ok_or(Error::Legacy)?.to_owned()
        }
        _ => {
            let i = q["correct"]
                .as_u64()
                .or_else(|| sol["correct"].as_u64())
                .and_then(|i| usize::try_from(i).ok())
                .ok_or(Error::Legacy)?;
            indices.push(i);
            image = options()?
                .get(i)
                .and_then(|v| safe_url(&v["image_url"]))
                .filter(|u| {
                    u.starts_with("https://")
                        && u.split('?').next().is_some_and(|p| p.ends_with(".svg"))
                });
            labels(i)?.to_owned()
        }
    };
    let sources = sol["source_urls"]
        .as_array()
        .map(|a| a.iter().filter_map(safe_url).collect::<Vec<_>>())
        .unwrap_or_default();
    Ok(
        json!({"text":if text.is_empty(){"Ответ не указан"}else{&text},"image_url":image,
        "explanation":q["explanation"].as_str().unwrap_or(""),"sources":sources,"indices":indices,"hotspot":hotspot}),
    )
}
