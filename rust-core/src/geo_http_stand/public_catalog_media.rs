//! Shipped source catalogs, not an author-controlled URL or arbitrary bank reader.
use serde_json::Value;
use super::jwt;
pub(super) fn lookup(key:&Value)->Option<&'static Value>{
    static BANK:std::sync::OnceLock<Value>=std::sync::OnceLock::new();
    let key=key.as_str()?;
    BANK.get_or_init(||serde_json::from_str(include_str!("catalog-media-source.json")).expect("checked native source corpus")).get(key)
}
pub(super) fn attested<'a>(q:&'a Value,topic:&str)->Option<&'static Value>{
    let row=lookup(&q["catalog_media_ref"])?;
    (q["id"].as_str().is_some_and(jwt::uuid)&&row[0]==topic&&row[1]==q["kind"]&&row[6]==q["catalog_digest"]&&row[7]==q["task_key"]).then_some(row)
}
pub(super) fn compiled(q:&Value)->bool{
 let Some(row)=lookup(&q["catalog_media_ref"]) else{return false};
 if q.get("stock_media").is_some()||q.get("cinema_bank_id").is_some()||q.get("flag_source").is_some()||q["topic"]!=row[0]||q["kind"]!=row[1]||q["task_key"]!=row[7]||q["prompt"]!=row[2]||q["explanation"]!=row[5]||q["card_type"]!="round"||
    !["flag_visual","flag_assembly","flag_memory"].iter().all(|k|q[*k].is_null())||q["media_url"]!=row[4]["media_url"]||
    q["illustration_url"]!=row[4]["illustration_url"].as_str().unwrap_or("")||q["correct"]!=q["solution"]["correct"]{return false;}
 let orig=row[3].as_array().expect("verified options");let Some(opts)=q["options"].as_array().filter(|o|o.len()==orig.len()) else{return false};
 if !opts.iter().enumerate().all(|(i,o)|orig.contains(o)&&!opts[..i].contains(o)){return false;}
 let Some(right)=q["correct"].as_u64().and_then(|i|opts.get(i as usize)) else{return false;};
 if right!=&orig[row[4]["correct"].as_u64().unwrap() as usize]{return false;}
 let Some(sol)=q["solution"].as_object() else{return false};
 let expected=row[4].as_object().unwrap();
 sol.len()==expected.len()&&expected.iter().all(|(k,v)|k=="correct"||sol.get(k)==Some(v))
}

#[cfg(test)]
mod tests {
 use super::*; use serde_json::json;
 #[test] fn all_approved_rows_preserve_exact_shuffled_answers_and_credit(){
    let all:Value=serde_json::from_str(include_str!("catalog-media-source.json")).unwrap();
    let rows=all.as_object().unwrap();assert_eq!(rows.len(),1290);
    for (key,row) in rows{
       let measured=json!({"id":"00000000-0000-4000-8000-000000000001","kind":row[1],"catalog_media_ref":key,"catalog_digest":row[6],"task_key":row[7]});
       assert!(attested(&measured,row[0].as_str().unwrap()).is_some());assert!(attested(&measured,"not this catalog").is_none());
       let c=super::super::public_studio::compile(&json!({"cards":[{"type":"round","title":"r","topic_name":row[0],"topic_id":null,"settings":{"count":1}}],"bank":[measured]})).unwrap();
       let q=&c["questions"][0];assert!(compiled(q),"{key}");
       let mut bad=q.clone();bad["solution"]["license"]=json!("changed");assert!(!compiled(&bad));
    }
 }
}
