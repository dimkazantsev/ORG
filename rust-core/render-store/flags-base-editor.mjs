// Adds the two stock modes only after the known, complete Cinema editor revision.
export function flagsEditorBody(name,body){
 const replace=(a,b)=>{if(body.split(a).length!==2)throw Error('unknown editor source');body=body.replace(a,()=>b);};
 if(name==='studio_records'){
  replace("('questions','questions_cinema_v3')","('questions','questions_cinema_v3','questions_flags_base')");
  replace("AND (action<>'questions_cinema_v3'","AND (action<>'questions_flags_base' OR (q.kind='flag' AND (body->>'mode'='' OR q.solution->>'flag_mode'=body->>'mode') AND EXISTS(SELECT FROM public.qwiz_topics t WHERE t.id=q.topic_id AND t.owner_id=sub AND t.name='Флаги мира')))\n AND (action<>'questions_cinema_v3'");
 }else{
  replace('cards jsonb; bank jsonb;', 'cards jsonb; bank jsonb; flagbank jsonb; ft uuid[];');
  replace(' WITH rows AS MATERIALIZED(', " SELECT array_agg(DISTINCT (c->>'topic_id')::uuid) INTO ft FROM jsonb_array_elements(cards) c WHERE c->>'topic_name'='Флаги мира' AND c->>'type'='round';\n WITH rows AS MATERIALIZED(");
  replace('AND k.topic_id IN(SELECT', 'AND (ft IS NULL OR NOT(k.topic_id=ANY(ft))) AND k.topic_id IN(SELECT');
  replace(" RETURN jsonb_build_object('title',b.title,", [
   " IF ft IS NOT NULL THEN",
   " WITH approved AS MATERIALIZED(SELECT k.* FROM public.qwiz_bank k WHERE k.owner_id=sub AND k.topic_id=ANY(ft) AND k.kind='flag'",
   " AND k.tags @> ARRAY['fw:published'] AND NOT(k.tags @> ARRAY['fw:needs_review']) AND EXISTS(SELECT FROM jsonb_array_elements(cards) c WHERE (c->>'topic_id')::uuid=k.topic_id AND c->'settings'->'flag_modes' ? (k.solution->>'flag_mode')) LIMIT 389)",
   " SELECT jsonb_agg(jsonb_build_object('id',r.id,'topic_id',r.topic_id,'kind',r.kind,'prompt',r.prompt,'options',r.options,'solution',r.solution,'tags',r.tags,'difficulty',r.difficulty,'explanation',r.explanation,'task_key',public.qwiz_task_key(r.kind,r.prompt,r.options,r.solution)) ORDER BY r.id) INTO flagbank FROM approved r;",
   " IF jsonb_array_length(flagbank)>388 OR pg_column_size(flagbank)>1048576 THEN RETURN '{\"error\":\"unsupported\"}'; END IF;",
   " bank:=coalesce(bank,'[]'::jsonb)||coalesce(flagbank,'[]'::jsonb); END IF;",
   " RETURN jsonb_build_object('title',b.title,"
  ].join('\n'));
 }
 return body;
}
