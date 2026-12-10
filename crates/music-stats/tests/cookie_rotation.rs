use chrono_tz::Tz;
use music_stats::app::renew_youtube_cookie;
use music_stats::config::{Config, LastFmConfig, Provider};
use std::path::PathBuf;
use wiremock::matchers::{body_string, header, method};
use wiremock::{Mock, MockServer, ResponseTemplate};

const COOKIE: &str = "__Secure-3PAPISID=sapisid; SID=old-sid; SIDCC=old-cc";

fn config(out: PathBuf) -> Config {
    config_for(Provider::YouTube(COOKIE.to_string()), out)
}

fn config_for(provider: Provider, out: PathBuf) -> Config {
    Config {
        gist: None,
        upload: None,
        provider,
        youtube_cookie_out: Some(out),
        timezone: Tz::UTC,
        days: 7,
        top_n: 5,
    }
}

fn out_path(test: &str) -> PathBuf {
    let path = std::env::temp_dir().join(format!("music-stats-{}-{test}", std::process::id()));
    let _ = std::fs::remove_file(&path);
    path
}

async fn rotate_server(response: ResponseTemplate) -> MockServer {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(header("Cookie", COOKIE))
        .and(body_string(r#"[000,"-0000000000000000000"]"#))
        .respond_with(response)
        .mount(&server)
        .await;
    server
}

#[tokio::test]
async fn stores_the_session_cookies_google_renews() {
    let response = ResponseTemplate::new(200)
        .append_header(
            "Set-Cookie",
            "__Secure-1PSIDTS=fresh-ts; Domain=.google.com; Secure",
        )
        .append_header("Set-Cookie", "SIDCC=fresh-cc; Max-Age=31536000")
        .append_header("Set-Cookie", "SID=; Max-Age=0")
        .append_header(
            "Set-Cookie",
            "HSID=gone; Expires=Thu, 01-Jan-1970 00:00:01 GMT",
        )
        .append_header("Set-Cookie", "NID=tracking; Path=/");
    let server = rotate_server(response).await;
    let providers = [
        ("youtube", Provider::YouTube(COOKIE.to_string())),
        (
            "both",
            Provider::Both {
                lastfm: LastFmConfig {
                    api_key: "key".to_string(),
                    username: "user".to_string(),
                },
                youtube_cookie: COOKIE.to_string(),
            },
        ),
    ];
    for (name, provider) in providers {
        let out = out_path(name);
        let mut config = config_for(provider, out.clone());

        renew_youtube_cookie(&reqwest::Client::new(), &mut config, &server.uri())
            .await
            .unwrap_or_else(|error| panic!("{name}: {error}"));

        // Deletions and the non-session NID leave the stored cookie as it was.
        let expected =
            "__Secure-3PAPISID=sapisid; SID=old-sid; SIDCC=fresh-cc; __Secure-1PSIDTS=fresh-ts";
        assert_eq!(config.provider.youtube_cookie(), Some(expected), "{name}");
        assert_eq!(std::fs::read_to_string(&out).unwrap(), expected, "{name}");
        std::fs::remove_file(out).unwrap();
    }
}

#[tokio::test]
async fn keeps_the_cookie_and_writes_nothing_when_google_renews_nothing() {
    let cases = [
        ("unchanged", ResponseTemplate::new(200)),
        (
            "refused",
            ResponseTemplate::new(401).append_header("Set-Cookie", "SIDCC=x"),
        ),
    ];
    for (name, response) in cases {
        let server = rotate_server(response).await;
        let out = out_path(name);
        let mut config = config(out.clone());

        renew_youtube_cookie(&reqwest::Client::new(), &mut config, &server.uri())
            .await
            .unwrap_or_else(|error| panic!("{name}: {error}"));

        assert_eq!(config.provider.youtube_cookie(), Some(COOKIE), "{name}");
        assert!(!out.exists(), "{name}: wrote {}", out.display());
    }
}

#[tokio::test]
async fn fails_when_the_renewed_cookie_cannot_be_written() {
    let response = ResponseTemplate::new(200).append_header("Set-Cookie", "SIDCC=fresh-cc");
    let server = rotate_server(response).await;
    let mut config = config(std::env::temp_dir().join("music-stats-missing-dir/cookie"));

    let result = renew_youtube_cookie(&reqwest::Client::new(), &mut config, &server.uri()).await;

    assert!(
        matches!(result, Err(music_stats::errors::Error::CookieOut { .. })),
        "{result:?}"
    );
}
