//! Property tests for past bug classes and core state-machine invariants.
//! Uses deterministic seeded PRNG (`rand::rngs::StdRng`) so every failure reproduces identically.

use std::collections::HashSet;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};
use serde_json::{json, Value};
use tower::ServiceExt;

use reader_dev::api::router::router;
use reader_dev::model::ReplaceRule;
use reader_dev::service::book::{apply_replace_rules, CompiledPurifier, PurifyTarget};
use reader_dev::storage::{init as init_storage, ProgressUpdateResult, Storage};
use reader_dev::util::regex::Regex;
use reader_dev::AppConfig;

const SEED: u64 = 0x504F_5445_544F_2026;

async fn temp_app(tag: &str) -> (axum::Router, Storage, std::path::PathBuf) {
    let dir = std::env::temp_dir().join(format!(
        "reader-prop-{tag}-{}-{}",
        std::process::id(),
        rand::random::<u32>()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let cfg = AppConfig {
        work_dir: dir.to_string_lossy().to_string(),
        mode: "single".into(),
        secure: false,
        ..AppConfig::from_env()
    };
    let storage = init_storage(&cfg).await.unwrap();
    let app = router(cfg, storage.clone());
    (app, storage, dir)
}

async fn post_json(app: &axum::Router, uri: &str, body: Value) -> Value {
    let req = Request::builder()
        .method("POST")
        .uri(uri)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 4 * 1024 * 1024)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

async fn get_json(app: &axum::Router, uri: &str) -> Value {
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 4 * 1024 * 1024)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

/// Property 1: Cross-device progress sync invariants (monotonic clock, stale-write conflict safety,
/// same-position idempotence, force convergence) over 250 randomized two-device operations.
#[tokio::test]
async fn prop_progress_sync_monotonic_and_conflict_safe() {
    let (app, storage, dir) = temp_app("sync").await;
    let ns = "default";
    let book_url = "https://book.test/prop-sync";
    let saved = post_json(
        &app,
        "/reader3/saveBook",
        json!({
            "bookUrl": book_url,
            "name": "同步不变量测试",
            "author": "测试",
            "origin": "https://book.test",
            "originName": "测试源",
            "durChapterIndex": 0,
            "durChapterPos": 0,
            "durChapterTime": 1000
        }),
    )
    .await;
    assert_eq!(saved["isSuccess"], true);
    let initial = storage.find_book(ns, book_url).await.unwrap().unwrap();

    let mut rng = StdRng::seed_from_u64(SEED);
    let mut known_a_time: i64 = initial.dur_chapter_time;
    let mut known_b_time: i64 = initial.dur_chapter_time;
    let mut db_index: i64 = initial.dur_chapter_index;
    let mut db_pos: i64 = initial.dur_chapter_pos;
    let mut db_time: i64 = initial.dur_chapter_time;
    let mut server_clock: i64 = initial.dur_chapter_time;

    for step in 0..250 {
        // Advance or jitter server wall clock (even backwards slightly to test monotonicity!)
        server_clock += rng.gen_range(-50..=500);
        let is_a = rng.gen_bool(0.5);
        let base_time = if is_a { known_a_time } else { known_b_time };
        let force = rng.gen_bool(0.15);
        let next_idx = rng.gen_range(0..=100);
        let next_pos = rng.gen_range(0..=50);
        let skewed_client_time = Some(rng.gen_range(0..=5_000_000));
        let title = format!("第{}章", next_idx + 1);

        let res = storage
            .save_book_progress_checked(
                ns,
                book_url,
                Some(&title),
                next_idx,
                next_pos,
                Some(base_time),
                force,
                skewed_client_time,
                server_clock,
            )
            .await
            .unwrap();

        let expect_conflict = !force
            && base_time > 0
            && db_time > base_time
            && (db_index != next_idx || db_pos != next_pos);

        match res {
            ProgressUpdateResult::Conflict {
                dur_chapter_index,
                dur_chapter_pos,
                dur_chapter_time,
                ..
            } => {
                assert!(
                    expect_conflict,
                    "step {step}: unexpected conflict (base={base_time}, db_time={db_time}, force={force})"
                );
                assert_eq!(dur_chapter_index, db_index);
                assert_eq!(dur_chapter_pos, db_pos);
                assert_eq!(dur_chapter_time, db_time);
                // Device optionally syncs up to remote after conflict
                if rng.gen_bool(0.5) {
                    if is_a {
                        known_a_time = dur_chapter_time;
                    } else {
                        known_b_time = dur_chapter_time;
                    }
                }
            }
            ProgressUpdateResult::Updated {
                dur_chapter_index,
                dur_chapter_pos,
                dur_chapter_time,
                ..
            } => {
                assert!(
                    !expect_conflict,
                    "step {step}: missed conflict (base={base_time}, db_time={db_time}, force={force})"
                );
                // Invariant: server clock is strictly monotonic on modern writes
                assert!(
                    dur_chapter_time > db_time,
                    "step {step}: dur_chapter_time not strictly monotonic ({dur_chapter_time} <= {db_time})"
                );
                assert_eq!(dur_chapter_index, next_idx);
                assert_eq!(dur_chapter_pos, next_pos);
                db_index = dur_chapter_index;
                db_pos = dur_chapter_pos;
                db_time = dur_chapter_time;
                if is_a {
                    known_a_time = dur_chapter_time;
                } else {
                    known_b_time = dur_chapter_time;
                }
            }
            ProgressUpdateResult::NotFound => panic!("step {step}: book vanished"),
        }

        // Cross-check real SQLite row matches our model
        let persisted = storage.find_book(ns, book_url).await.unwrap().unwrap();
        assert_eq!(persisted.dur_chapter_index, db_index);
        assert_eq!(persisted.dur_chapter_pos, db_pos);
        assert_eq!(persisted.dur_chapter_time, db_time);
    }

    // Counterexample test: uninitialized client (base_time = Some(0)) MUST NOT clobber
    // an already-read book (db_index > 0 || db_pos > 0) back to chapter 0!
    if db_index == 0 && db_pos == 0 {
        let adv = storage
            .save_book_progress_checked(
                ns,
                book_url,
                Some("第65章"),
                64,
                10,
                Some(db_time),
                false,
                None,
                server_clock + 1000,
            )
            .await
            .unwrap();
        if let ProgressUpdateResult::Updated {
            dur_chapter_index,
            dur_chapter_pos,
            dur_chapter_time,
            ..
        } = adv
        {
            db_index = dur_chapter_index;
            db_pos = dur_chapter_pos;
            db_time = dur_chapter_time;
        }
    }
    let uninit_write = storage
        .save_book_progress_checked(
            ns,
            book_url,
            Some("第1章"),
            0,
            0,
            Some(0),
            false,
            None,
            server_clock + 2000,
        )
        .await
        .unwrap();
    assert!(
        matches!(uninit_write, ProgressUpdateResult::Conflict { .. }),
        "uninitialized client (base=0) must not overwrite an already-read book (db_index={db_index}, db_pos={db_pos})"
    );
    let persisted = storage.find_book(ns, book_url).await.unwrap().unwrap();
    assert_eq!(persisted.dur_chapter_index, db_index);
    assert_eq!(persisted.dur_chapter_pos, db_pos);
    assert_eq!(persisted.dur_chapter_time, db_time);

    let _ = std::fs::remove_dir_all(&dir);
}

/// Property 2: CompiledPurifier is semantically identical to apply_replace_rules across 500 random
/// rule sets, scopes (include + !exclude), targets, and UTF-8 inputs.
#[test]
fn prop_compiled_purifier_matches_apply_replace_rules() {
    let mut rng = StdRng::seed_from_u64(SEED ^ 0x1111);
    let patterns = [
        ("广告", "", false),
        ("·", "•", false),
        (r"(?<=[\u4e00-\u9fa5])·(?=[\u4e00-\u9fa5])", "•", true),
        (r"「([^「」]+)」", "“$1”", true),
        (r"(?m)^\s*PS[:：].*$", "", true),
        (r"(\d+)s", "$1s_ok", true),
        (r"(?<=(！|？))\1+", "", true),
        (r"(?<=unclosed", "BAD", true), // malformed regex must be safely skipped
        ("", "EMPTY", false),
    ];
    let scopes = [
        None,
        Some(""),
        Some("诡秘之主"),
        Some("!诡秘之主"),
        Some("诡秘之主,!诡秘之主"), // exclude must dominate include
        Some("大主宰,诡秘之主"),
        Some("https://src.a;!https://src.b"),
    ];
    let books = [
        (Some("诡秘之主"), Some("https://src.a")),
        (Some("诡秘之主"), Some("https://src.b")),
        (Some("大主宰"), Some("https://src.a")),
        (None, None),
    ];

    for case in 0..500 {
        let rule_count = rng.gen_range(0..=12);
        let mut rules = Vec::with_capacity(rule_count);
        for i in 0..rule_count {
            let (find, rep, is_re) = patterns[rng.gen_range(0..patterns.len())];
            let scope = scopes[rng.gen_range(0..scopes.len())].map(str::to_string);
            rules.push(ReplaceRule {
                id: format!("p-{case}-{i}"),
                name: format!("rule-{i}"),
                find: find.to_string(),
                replace: rep.to_string(),
                is_regex: is_re,
                enabled: rng.gen_bool(0.8),
                scope_content: rng.gen_bool(0.75),
                scope_title: rng.gen_bool(0.5),
                scope,
                ..ReplaceRule::default()
            });
        }

        let target = if rng.gen_bool(0.5) {
            PurifyTarget::Content
        } else {
            PurifyTarget::Title
        };
        let (book_name, source_url) = books[rng.gen_range(0..books.len())];
        let text = format!(
            "克莱恩·莫雷蒂说：「广告！！！」\nPS: 12s {}\n",
            if rng.gen_bool(0.5) {
                "测试？？？"
            } else {
                ""
            }
        );

        let direct = apply_replace_rules(&text, &rules, target, book_name, source_url);
        let compiled = CompiledPurifier::new(&rules, target, book_name, source_url);
        let batched = compiled.apply(&text);
        assert_eq!(
            direct,
            batched.as_ref(),
            "case {case}: CompiledPurifier diverged from apply_replace_rules"
        );
    }
}

/// Property 3: Scope exclusion (!token) always dominates inclusion regardless of token order.
#[test]
fn prop_purify_exclude_dominates_include() {
    let mut rng = StdRng::seed_from_u64(SEED ^ 0x2222);
    let tokens = ["诡秘", "大主宰", "src.a", "src.b", "仙侠"];
    for case in 0..300 {
        let mut parts: Vec<String> = (0..rng.gen_range(1..=5))
            .map(|_| tokens[rng.gen_range(0..tokens.len())].to_string())
            .collect();
        let insert_pos = rng.gen_range(0..=parts.len());
        parts.insert(insert_pos, "!诡秘".to_string());
        let sep = if rng.gen_bool(0.5) { "," } else { ";\n" };
        let rule = ReplaceRule {
            id: format!("ex-{case}"),
            name: "ex".into(),
            find: "TARGET".into(),
            replace: "REPLACED".into(),
            is_regex: false,
            enabled: true,
            scope_content: true,
            scope_title: true,
            scope: Some(parts.join(sep)),
            ..ReplaceRule::default()
        };
        let out = apply_replace_rules(
            "abc TARGET def",
            &[rule],
            PurifyTarget::Content,
            Some("诡秘之主"),
            Some("https://src.a"),
        );
        assert_eq!(
            out,
            "abc TARGET def",
            "case {case}: !诡秘 exclusion failed for scope {:?}",
            parts.join(sep)
        );
    }
}

/// Property 4: Malformed regexes and arbitrary replacement strings never panic in Regex::new / replace_all.
#[test]
fn prop_regex_and_purify_never_panic_on_fuzzed_inputs() {
    let mut rng = StdRng::seed_from_u64(SEED ^ 0x3333);
    let alphabet: Vec<char> = "abc123()[]{}?+*\\u4e00$0$1$9s!^|中文字\n".chars().collect();
    for _ in 0..600 {
        let pat_len = rng.gen_range(0..=24);
        let rep_len = rng.gen_range(0..=16);
        let pat: String = (0..pat_len)
            .map(|_| alphabet[rng.gen_range(0..alphabet.len())])
            .collect();
        let rep: String = (0..rep_len)
            .map(|_| alphabet[rng.gen_range(0..alphabet.len())])
            .collect();
        let rule = ReplaceRule {
            id: "fuzz".into(),
            name: "fuzz".into(),
            find: pat.clone(),
            replace: rep.clone(),
            is_regex: true,
            enabled: true,
            scope_content: true,
            scope_title: false,
            ..ReplaceRule::default()
        };
        let _ = apply_replace_rules(
            "测试文本 abc 123\n第二行",
            &[rule],
            PurifyTarget::Content,
            None,
            None,
        );
        if let Ok(re) = Regex::new(&pat) {
            let _ = re.replace_all("测试文本 abc 123", &rep);
        }
    }
}

/// Property 5: saveReplaceRules semantic deduplication is idempotent over arbitrary duplicate batches.
#[tokio::test]
async fn prop_replace_rule_dedup_is_idempotent() {
    let (app, _storage, dir) = temp_app("dedup").await;

    let mut rng = StdRng::seed_from_u64(SEED ^ 0x4444);
    let patterns = ["广告A", "广告B", "奥黛丽•霍尔", r"\s+$", "目录"];
    let scopes = ["", "诡秘之主", " 诡秘之主 ", "!大主宰"];

    let mut batch = Vec::new();
    for i in 0..40 {
        batch.push(json!({
            "name": format!("规则-{i}"),
            "group": "测试",
            "pattern": patterns[rng.gen_range(0..patterns.len())],
            "replacement": if rng.gen_bool(0.5) { "" } else { "X" },
            "scope": scopes[rng.gen_range(0..scopes.len())],
            "scopeTitle": rng.gen_bool(0.3),
            "scopeContent": true,
            "isEnabled": true,
            "isRegex": rng.gen_bool(0.5),
        }));
    }

    let r1 = post_json(
        &app,
        "/reader3/saveReplaceRules",
        Value::Array(batch.clone()),
    )
    .await;
    assert_eq!(r1["isSuccess"], true);
    let after1 = get_json(&app, "/reader3/getReplaceRules").await;
    let list1 = after1["data"].as_array().unwrap();

    // Save the exact same batch a second time: count must not grow!
    let r2 = post_json(&app, "/reader3/saveReplaceRules", Value::Array(batch)).await;
    assert_eq!(r2["isSuccess"], true);
    let after2 = get_json(&app, "/reader3/getReplaceRules").await;
    let list2 = after2["data"].as_array().unwrap();

    assert_eq!(
        list1.len(),
        list2.len(),
        "re-importing same rules grew rule count"
    );

    // Every stored rule must have a unique semantic key
    let mut keys = HashSet::new();
    for item in list2 {
        let key = (
            item["find"].as_str().unwrap_or("").to_string(),
            item["replace"].as_str().unwrap_or("").to_string(),
            item["scope"].as_str().unwrap_or("").trim().to_string(),
            item["scopeTitle"].as_bool().unwrap_or(false),
            item["scopeContent"].as_bool().unwrap_or(true),
            item["isRegex"].as_bool().unwrap_or(false),
        );
        assert!(keys.insert(key), "duplicate semantic key persisted in DB");
    }

    let _ = std::fs::remove_dir_all(&dir);
}

/// Property 6: Regex::replace_all literal `$$` escaping preserves exact dollar count for any capture.
#[test]
fn prop_regex_dollar_escaping_invariant() {
    let re = Regex::new(r"(\d+)").unwrap();
    for n in 1..=20 {
        let escaped = "$$".repeat(n);
        let out = re.replace_all("x123y", &escaped);
        let expected = format!("x{}y", "$".repeat(n));
        assert_eq!(out, expected, "n={n}: $$ escaping broke");
    }
    // Java-style `$1s` adjacent identifier must expand group 1 followed by literal `s`
    let out = re.replace_all("a42b", "$1s.jpg");
    assert_eq!(out, "a42s.jpgb");
}
