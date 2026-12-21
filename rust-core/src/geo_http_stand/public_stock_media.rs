//! Original media authoring for release-sealed public assets; never fetches a URL.
use serde_json::Value;
use std::sync::OnceLock;

const PAGES: &str = "https://dimkazantsev.github.io/ORG";
const CLIP_03_STILL: &str = "https://dimkazantsev.github.io/ORG/next/media/cinema/c100-fallback-6dc417fb-6e32-4d45-ad56-a0d3000ca7a9.jpg";
const CLIP_04_STILL: &str = "https://dimkazantsev.github.io/ORG/next/media/cinema/c100-fallback-733544f4-3d64-4b6b-8428-c576d3fe3964.jpg";

pub(super) fn kind(kind: &str) -> bool {
    matches!(
        kind,
        "image" | "portrait" | "audio" | "video" | "map" | "hotspot"
    )
}

fn numbered(path: &str, prefix: &str, extension: &str, count: u16, width: usize) -> bool {
    let Some(n) = path
        .strip_prefix(prefix)
        .and_then(|v| v.strip_suffix(extension))
    else {
        return false;
    };
    n.bytes().all(|b| b.is_ascii_digit())
        && n.parse::<u16>().is_ok_and(|id| {
            let digits = if id >= 100 {
                3
            } else if id >= 10 {
                2
            } else {
                1
            };
            (1..=count).contains(&id) && n.len() == width.max(digits)
        })
}

fn image(url: &str) -> bool {
    let Some(path) = url.strip_prefix(PAGES) else {
        return false;
    };
    matches!(url, CLIP_03_STILL | CLIP_04_STILL)
        || numbered(path, "/next/assets/paintings-v1/p", ".webp", 300, 3)
        || numbered(path, "/next/assets/landmarks-v1/l", ".webp", 300, 3)
        || numbered(path, "/next/assets/flag-maps/outline-", ".svg", 12, 2)
        || portrait_asset(url).is_some()
}

pub(super) fn portrait_asset(url: &str) -> Option<&str> {
    let path = url.strip_prefix(PAGES)?;
    numbered(path, "/next/assets/portraits-v1/p", ".webp", 200, 2).then_some(path)
}

fn audio(url: &str) -> bool {
    static FILES: OnceLock<Vec<&str>> = OnceLock::new();
    let Some(path) = url
        .strip_prefix(PAGES)
        .and_then(|u| u.strip_prefix("/next/assets/music-v1/"))
    else {
        return false;
    };
    FILES
        .get_or_init(|| include_str!("stock-audio-assets.txt").lines().collect())
        .binary_search(&path)
        .is_ok()
}

fn clip_still(url: &str) -> Option<&'static str> {
    match url.strip_prefix(PAGES)? {
        "/next/media/cinema/clip-03.webm" | "/next/media/cinema/clip-03.mp4" => Some(CLIP_03_STILL),
        "/next/media/cinema/clip-04.webm" | "/next/media/cinema/clip-04.mp4" => Some(CLIP_04_STILL),
        _ => None,
    }
}

// Credits are links rendered only after reveal, never downloaded by the service.
pub(super) fn credit_links(v: &Value) -> bool {
    v.as_array().is_some_and(|links| {
        (1..=8).contains(&links.len())
            && links.iter().all(|v| {
                v.as_str().is_some_and(|s| {
                    s.len() <= 1024
                        && !s
                            .chars()
                            .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
                        && s.strip_prefix("https://").is_some_and(|s| {
                            let host = s.split(['/', '?', '#']).next().unwrap_or("");
                            !host.is_empty()
                                && host
                                    .bytes()
                                    .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
                        })
                })
            })
    })
}

pub(super) fn media_fields<'a>(
    kind: &str,
    options: &Value,
    solution: &'a Value,
) -> Option<(&'a str, &'a str)> {
    let fields = solution.as_object()?;
    let choices = options.as_array()?;
    let media = solution["media_url"].as_str()?;
    let allowed: &[&str] = if kind == "hotspot" {
        &["x", "y", "radius", "media_url", "source_urls"]
    } else {
        &["correct", "media_url", "illustration_url", "source_urls"]
    };
    if fields.keys().any(|k| !allowed.contains(&k.as_str()))
        || fields.get("source_urls").is_some_and(|v| !credit_links(v))
    {
        return None;
    }
    if kind == "hotspot" {
        if !choices.is_empty() || !image(media) {
            return None;
        }
        crate::ordinary_clock::coordinate(&solution["x"], false)?;
        crate::ordinary_clock::coordinate(&solution["y"], false)?;
        crate::ordinary_clock::coordinate(&solution["radius"], true)?;
        return Some((media, ""));
    }
    if !(2..=6).contains(&choices.len())
        || !choices.iter().all(|s| {
            s.as_str()
                .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 3000)
        })
        || !solution["correct"]
            .as_u64()
            .is_some_and(|i| i < choices.len() as u64)
    {
        return None;
    }
    let authored = fields.get("illustration_url");
    let still = match authored {
        Some(v) => v.as_str().filter(|url| image(url))?,
        None => "",
    };
    match kind {
        "image" | "map" if image(media) => Some((media, still)),
        "portrait" if portrait_asset(media).is_some() && (still.is_empty() || still == media) => {
            Some((media, media))
        }
        "audio" if audio(media) => Some((media, still)),
        "video" => {
            let fallback = clip_still(media)?;
            Some((media, if still.is_empty() { fallback } else { still }))
        }
        _ => None,
    }
}

pub(super) fn compiled(q: &Value) -> bool {
    if q["stock_media"] != true
        || q["card_type"] != "round"
        || !q["task_key"]
            .as_str()
            .is_some_and(|k| k.len() == 32 && k.bytes().all(|b| b.is_ascii_hexdigit()))
        || q["correct"] != q["solution"]["correct"]
        || [
            "flag_memory",
            "flag_assembly",
            "flag_visual",
            "cinema_bank_id",
            "catalog_media_ref",
        ]
        .iter()
        .any(|f| !q[*f].is_null())
    {
        return false;
    }
    let Some(kind) = q["kind"].as_str() else {
        return false;
    };
    let Some((media, still)) = media_fields(kind, &q["options"], &q["solution"]) else {
        return false;
    };
    q["media_url"] == media
        && q["illustration_url"] == still
        && if kind == "portrait" {
            portrait_asset(media).is_some_and(|asset| q["portrait_asset"] == asset)
        } else {
            q["portrait_asset"].is_null()
        }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn exact_release_media_never_admits_unlisted_remote_or_ambiguous_urls() {
        let o = json!(["Нет", "Да"]);
        let make = |url: &str| json!({"correct":1,"media_url":url});
        for (k, path) in [
            ("image", "/next/assets/paintings-v1/p300.webp"),
            ("portrait", "/next/assets/portraits-v1/p01.webp"),
            ("audio", "/next/assets/music-v1/m001bb1ae652f5569.mp3"),
            ("video", "/next/media/cinema/clip-03.mp4"),
            ("map", "/next/assets/flag-maps/outline-12.svg"),
        ] {
            let item = make(&format!("{PAGES}{path}"));
            let (_, still) = media_fields(k, &o, &item).unwrap();
            if k == "video" {
                assert_eq!(still, CLIP_03_STILL);
            }
            for bad in [
                format!("{PAGES}{path}?redirect=1"),
                format!("{PAGES}/other{path}"),
                format!("https://example.com/ORG{path}"),
                format!("{PAGES}{path}#ignored"),
            ] {
                assert!(media_fields(k, &o, &make(&bad)).is_none());
            }
        }
        let hotspot = |radius| {
            json!({"media_url":format!("{PAGES}/next/assets/landmarks-v1/l001.webp"),
             "x":0,"y":100,"radius":radius})
        };
        assert!(media_fields("hotspot", &json!([]), &hotspot(0.1)).is_some());
        assert!(media_fields("hotspot", &json!([]), &hotspot(0.099)).is_none());
    }
}
