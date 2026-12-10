use chrono::{DateTime, Utc};
use regex::Regex;
use reqwest::header::SET_COOKIE;
use std::sync::LazyLock;

// A browser keeps a Google session alive by posting to RotateCookies every few
// minutes and keeping the short-lived __Secure-*PSIDTS and SIDCC cookies it
// gets back. A pasted cookie that never does this is signed out within days.
// The body and headers are the ones youtube.com's RotateCookiesPage frame
// sends; the web app's listening/google-cookie.ts sends the same request.
// youtube.com holds its own copy of the session cookies, so they rotate on
// accounts.youtube.com; accounts.google.com answers them with 401.
pub const DEFAULT_ROTATE_URL: &str = "https://accounts.youtube.com/RotateCookies";
const ROTATE_ORIGIN: &str = "https://accounts.youtube.com";
const ROTATE_REFERER: &str =
    "https://accounts.youtube.com/RotateCookiesPage?origin=https://www.youtube.com&yt_pid=1";
const ROTATE_BODY: &str = r#"[000,"-0000000000000000000"]"#;

static SESSION_COOKIE_NAME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^(__Secure-[13]P(SID|APISID|SIDTS|SIDCC)|S?SID|HSID|SSID|S?APISID|SIDCC|LOGIN_INFO)$",
    )
    .unwrap()
});

// Google answers a rotation it considers too early with no new cookies, so an
// unchanged cookie is a normal answer. A failed request keeps the cookie too:
// the history fetch that follows reports a dead session.
pub async fn rotate_cookie(client: &reqwest::Client, rotate_url: &str, cookie: &str) -> String {
    let response = client
        .post(rotate_url)
        .header("Cookie", cookie)
        .header("Content-Type", "application/json")
        .header("Origin", ROTATE_ORIGIN)
        .header("Referer", ROTATE_REFERER)
        .body(ROTATE_BODY)
        .send()
        .await;

    match response {
        Ok(response) if response.status().is_success() => {
            let set_cookies: Vec<&str> = response
                .headers()
                .get_all(SET_COOKIE)
                .iter()
                .filter_map(|value| value.to_str().ok())
                .collect();
            apply_set_cookies(cookie, &set_cookies, Utc::now())
        }
        Ok(response) => {
            tracing::warn!(
                "Google refused the cookie rotation: HTTP {}",
                response.status()
            );
            cookie.to_string()
        }
        Err(error) => {
            tracing::warn!("The cookie rotation failed: {}", error.without_url());
            cookie.to_string()
        }
    }
}

pub fn apply_set_cookies(cookie: &str, set_cookies: &[&str], now: DateTime<Utc>) -> String {
    let mut jar = parse_cookie(cookie);
    for (name, value) in set_cookies.iter().filter_map(|c| session_update(c, now)) {
        match jar.iter_mut().find(|(stored, _)| *stored == name) {
            Some(entry) => entry.1 = value,
            None => jar.push((name, value)),
        }
    }
    jar.iter()
        .map(|(name, value)| format!("{name}={value}"))
        .collect::<Vec<_>>()
        .join("; ")
}

fn parse_cookie(cookie: &str) -> Vec<(String, String)> {
    cookie.split(';').filter_map(split_pair).collect()
}

fn split_pair(text: &str) -> Option<(String, String)> {
    let (name, value) = text.split_once('=')?;
    let name = name.trim();
    (!name.is_empty()).then(|| (name.to_string(), value.trim().to_string()))
}

// A deletion is ignored: dropping a session cookie would sign the stored copy
// out for good, while a stale value only fails the next rotation.
fn session_update(set_cookie: &str, now: DateTime<Utc>) -> Option<(String, String)> {
    let mut parts = set_cookie.split(';');
    let (name, value) = split_pair(parts.next()?)?;
    if !SESSION_COOKIE_NAME.is_match(&name) || value.is_empty() || expires(parts, now) {
        return None;
    }
    Some((name, value))
}

fn expires<'a>(mut attributes: impl Iterator<Item = &'a str>, now: DateTime<Utc>) -> bool {
    attributes.any(|attribute| match split_pair(attribute) {
        Some((name, value)) if name.eq_ignore_ascii_case("max-age") => {
            value.parse::<i64>().is_ok_and(|seconds| seconds <= 0)
        }
        Some((name, value)) if name.eq_ignore_ascii_case("expires") => {
            parse_expires(&value).is_some_and(|at| at < now)
        }
        _ => false,
    })
}

// Google writes Expires as "Thu, 01-Jan-1970 00:00:01 GMT"; RFC 2822 wants
// spaces between the date fields.
fn parse_expires(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc2822(&value.replace('-', " "))
        .ok()
        .map(|at| at.with_timezone(&Utc))
}
