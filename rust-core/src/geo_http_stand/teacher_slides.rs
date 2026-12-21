//! Private teacher storyboard, derived only from the scoped, saved room snapshot.
use serde_json::{json,Value};

pub(super) fn deck(w:&Value)->Value {
    let n=w["total"].as_i64().unwrap_or(0);
    let nc=w["cards_total"].as_i64().unwrap_or(0);
    let idx=w["index"].as_i64().unwrap_or(0);
    let cur=w["card"].as_i64().unwrap_or(0);
    let phase=w["phase"].as_str().unwrap_or("");
    let slots=(-1_i64..=1).map(|pos| {
        let i=(pos+1) as usize;
        let q=&w["q"][i];let c=&w["c"][i];let qi=idx+pos;let ci=cur+pos;
        let active=matches!(phase,"question"|"result"|"countdown");
        let question=qi>=0&&qi<n&&(nc==0||active&&(pos==0||q["round_index"].as_i64().unwrap_or(0)==cur));
        let mut s=if question {
            json!({"position":pos,"index":qi,"kind":"question","type":"round","card_position":cur,
                "title":q["round_title"].as_str().map(str::to_owned).unwrap_or_else(||format!("Вопрос {}",qi+1)),
                "prompt":q["prompt"].as_str().or(q["text"].as_str()).unwrap_or("Вопрос"),
                "media_url":q["media_url"].as_str().filter(|x|!x.is_empty()).or(q["illustration_url"].as_str().filter(|x|!x.is_empty())),
                "options":q["options"].as_array().cloned().unwrap_or_default(),"correct":q["correct"].as_str().map(str::to_owned).or_else(||q["correct"].as_i64().map(|x|x.to_string())).or_else(||q["solution"]["correct"].as_i64().map(|x|x.to_string())),"mode":null})
        }else if ci>=0&&ci<nc {
            let kind=c["type"].as_str().unwrap_or("break");let mode=c["settings"]["arcade_mode"].as_str();
            let title=match mode{Some("captain")=>"Дуэль капитанов",Some("blitz")=>"Русская рулетка",_=>c["title"].as_str().unwrap_or(kind)};
            let prompt=match (mode,kind){(Some("russia_map"),_)=>"Индивидуальная карта 89 субъектов России · задания и прогресс игроков",(Some(_),_)=>"Командная мини-игра · ход и результаты в реальном времени",(_,"team_stats")=>"Рейтинг команд по набранным очкам",(_,"player_stats")=>"Личный рейтинг участников",(_,"finale")=>"Финальный рейтинг игроков и команд",_=>c["title"].as_str().unwrap_or("Следующий этап")};
            json!({"position":pos,"index":c["first_question"].as_i64().unwrap_or(-1),"kind":if kind=="finale"{"final"}else{"activity"},"type":kind,"title":title,"prompt":prompt,"correct":null,"media_url":null,"options":[],"mode":mode,"card_position":ci})
        }else{
            json!({"position":pos,"index":-1,"kind":if pos<0{"start"}else{"final"},"type":if pos<0{"intro"}else{"finale"},"title":if pos<0{"Начало игры"}else{"Финал игры"},"prompt":if pos<0{"Присоединение игроков"}else{"Итоги и награды"},"options":[],"mode":null})
        };
        if pos==0&&phase=="intermission"&&w["activity_kind"]=="round_stats" {
            s["kind"]=json!("activity");s["type"]=json!("round_stats");s["title"]=json!("Итоги раунда");s["prompt"]=json!("Результаты команд и участников");s["media_url"]=Value::Null;s["correct"]=Value::Null;s["mode"]=Value::Null;s["options"]=json!([]);
        }else if pos==0&&phase=="result"{s["type"]=json!("question_result");} s
    }).collect::<Vec<_>>();
    json!({"index":idx,"total":n,"phase":phase,"activity_card":cur,"cards_total":nc,"slides":slots})
}
