//! 书籍 API 单元测试（目录缓存合成、API 纯 JSON Body 契约与 Query 向后兼容）

use axum::body::{to_bytes, Body};
use axum::http::{header, Method, Request, StatusCode};
use serde_json::{json, Value};
use tower::ServiceExt;

use super::chapter::{cache_url_of, parse_cache_url, synthesize_toc_from_cache};

async fn test_app(
    tag: &str,
    secure: bool,
) -> (axum::Router, crate::storage::Storage, std::path::PathBuf) {
    let dir = std::env::temp_dir().join(format!(
        "reader-books-test-{tag}-{}-{}",
        std::process::id(),
        uuid::Uuid::new_v4().simple()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    let mut cfg = crate::AppConfig::from_env();
    cfg.work_dir = dir.to_string_lossy().into_owned();
    cfg.secure = secure;
    cfg.mode = if secure {
        "multi".to_string()
    } else {
        "single".to_string()
    };
    let storage = crate::storage::init(&cfg).await.unwrap();
    let app = crate::api::router::router(cfg, storage.clone());
    (app, storage, dir)
}

async fn post_json(app: &axum::Router, uri: &str, body: Value, auth: Option<&str>) -> Value {
    let mut builder = Request::builder()
        .method(Method::POST)
        .uri(uri)
        .header(header::CONTENT_TYPE, "application/json");
    if let Some(tok) = auth {
        builder = builder.header(header::AUTHORIZATION, format!("Bearer {tok}"));
    }
    let resp = app
        .clone()
        .oneshot(builder.body(Body::from(body.to_string())).unwrap())
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

async fn post_empty(app: &axum::Router, uri: &str, auth: Option<&str>) -> Value {
    let mut builder = Request::builder().method(Method::POST).uri(uri);
    if let Some(tok) = auth {
        builder = builder.header(header::AUTHORIZATION, format!("Bearer {tok}"));
    }
    let resp = app
        .clone()
        .oneshot(builder.body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

async fn get_json(app: &axum::Router, uri: &str) -> Value {
    let resp = app
        .clone()
        .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

#[test]
fn synthesize_toc_from_cache_orders_by_tail_id_and_chapter_num() {
    let u1 = "https://b.test/ch/1001.html".to_string();
    let u2 = "https://b.test/ch/1002.html".to_string();
    let h1 = crate::util::md5::chapter_url_hash(&u1);
    let h2 = crate::util::md5::chapter_url_hash(&u2);
    let toc = synthesize_toc_from_cache(
        &[(h2, "第2章 续".into()), (h1, "第1章 起".into())],
        &[u1.clone(), u2.clone()],
        "https://b.test/book/1",
    );
    assert_eq!(toc.len(), 2);
    assert_eq!(toc[0].url, u1);
    assert_eq!(toc[1].url, u2);
    assert_eq!(toc[0].index, 0);
    assert_eq!(toc[1].index, 1);
}

#[test]
fn cache_url_roundtrip() {
    let u = cache_url_of("https://a.test/b#1", 42);
    assert_eq!(parse_cache_url(&u), Some(("https://a.test/b#1", 42)));
    assert_eq!(parse_cache_url("https://a.test/b"), None);
}

#[tokio::test]
async fn save_book_progress_accepts_pure_json_body_and_query_fallback() {
    let (app, _storage, dir) = test_app("progress", false).await;
    let book_url = "https://book.test/contract-1";

    let saved = post_json(
        &app,
        "/reader3/saveBook",
        json!({
            "bookUrl": book_url,
            "name": "契约测试书",
            "author": "测试作者",
            "origin": "https://book.test",
            "originName": "测试源"
        }),
        None,
    )
    .await;
    assert_eq!(saved["isSuccess"], true);

    // 1. 纯 JSON Body（标准数字型 + 精简字段名 url/index/pos/title）
    let res = post_json(
        &app,
        "/reader3/saveBookProgress",
        json!({
            "url": book_url,
            "index": 3,
            "pos": 120,
            "title": "第4章 纯JSON"
        }),
        None,
    )
    .await;
    assert_eq!(res["isSuccess"], true);
    let shelf = get_json(&app, "/reader3/getBookshelf").await;
    assert_eq!(shelf["data"][0]["durChapterIndex"], 3);
    assert_eq!(shelf["data"][0]["durChapterPos"], 120);
    assert_eq!(shelf["data"][0]["durChapterTitle"], "第4章 纯JSON");

    // 2. 纯 JSON Body（字符串型数字字段，且 Body 优先于 Query）
    let res = post_json(
        &app,
        "/reader3/saveBookProgress?index=1&pos=1",
        json!({
            "url": book_url,
            "index": "5",
            "pos": "42",
            "durChapterTitle": "第6章 字符串数值"
        }),
        None,
    )
    .await;
    assert_eq!(res["isSuccess"], true);
    let shelf = get_json(&app, "/reader3/getBookshelf").await;
    assert_eq!(shelf["data"][0]["durChapterIndex"], 5);
    assert_eq!(shelf["data"][0]["durChapterPos"], 42);
    assert_eq!(shelf["data"][0]["durChapterTitle"], "第6章 字符串数值");

    // 3. 向后兼容：纯 Query 参数兜底
    let res = post_empty(
        &app,
        "/reader3/saveBookProgress?bookUrl=https%3A%2F%2Fbook.test%2Fcontract-1&durChapterIndex=7&durChapterPos=9&durChapterTitle=%E7%AC%AC8%E7%AB%A0",
        None,
    )
    .await;
    assert_eq!(res["isSuccess"], true);
    let shelf = get_json(&app, "/reader3/getBookshelf").await;
    assert_eq!(shelf["data"][0]["durChapterIndex"], 7);
    assert_eq!(shelf["data"][0]["durChapterPos"], 9);
    assert_eq!(shelf["data"][0]["durChapterTitle"], "第8章");

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn save_book_progress_detects_cross_device_conflict_and_supports_force() {
    let (app, _storage, dir) = test_app("progress-sync", false).await;
    let book_url = "https://book.test/sync-1";

    let saved = post_json(
        &app,
        "/reader3/saveBook",
        json!({
            "bookUrl": book_url,
            "name": "跨设备同步测试",
            "author": "测试作者",
            "origin": "https://book.test",
            "originName": "测试源"
        }),
        None,
    )
    .await;
    assert_eq!(saved["isSuccess"], true);

    // 1. 设备 A 阅读到第 50 章并保存
    let res_a = post_json(
        &app,
        "/reader3/saveBookProgress",
        json!({
            "bookUrl": book_url,
            "durChapterIndex": 49,
            "durChapterPos": 10,
            "durChapterTitle": "第50章",
            "baseChapterTime": 0
        }),
        None,
    )
    .await;
    assert_eq!(res_a["isSuccess"], true);
    assert_eq!(res_a["data"]["conflict"], false);
    let time_a = res_a["data"]["durChapterTime"].as_i64().unwrap();
    assert!(time_a > 0);

    // 2. 设备 B 登录打开（已知 time_a），继续读到第 65 章并保存
    let res_b = post_json(
        &app,
        "/reader3/saveBookProgress",
        json!({
            "bookUrl": book_url,
            "durChapterIndex": 64,
            "durChapterPos": 22,
            "durChapterTitle": "第65章",
            "baseChapterTime": time_a
        }),
        None,
    )
    .await;
    assert_eq!(res_b["isSuccess"], true);
    assert_eq!(res_b["data"]["conflict"], false);
    let time_b = res_b["data"]["durChapterTime"].as_i64().unwrap();
    assert!(time_b > time_a);

    // 3. 设备 A 未退出，停留在旧基线 time_a 上又翻了一页 -> 必须拒绝覆盖并返回 conflict + B 进度
    let res_a_stale = post_json(
        &app,
        "/reader3/saveBookProgress",
        json!({
            "bookUrl": book_url,
            "durChapterIndex": 49,
            "durChapterPos": 14,
            "durChapterTitle": "第50章",
            "baseChapterTime": time_a
        }),
        None,
    )
    .await;
    assert_eq!(res_a_stale["isSuccess"], true);
    assert_eq!(res_a_stale["data"]["conflict"], true);
    assert_eq!(res_a_stale["data"]["remote"]["durChapterIndex"], 64);
    assert_eq!(res_a_stale["data"]["remote"]["durChapterPos"], 22);
    assert_eq!(res_a_stale["data"]["remote"]["durChapterTitle"], "第65章");
    assert_eq!(res_a_stale["data"]["remote"]["durChapterTime"], time_b);

    // 验证数据库中仍保留设备 B 的第 65 章，未被覆盖
    let shelf = get_json(&app, "/reader3/getBookshelf").await;
    assert_eq!(shelf["data"][0]["durChapterIndex"], 64);
    assert_eq!(shelf["data"][0]["durChapterPos"], 22);

    // 4. 用户在设备 A 明确选择「留在当前」后 force=true 覆盖成功
    let res_a_force = post_json(
        &app,
        "/reader3/saveBookProgress",
        json!({
            "bookUrl": book_url,
            "durChapterIndex": 49,
            "durChapterPos": 15,
            "durChapterTitle": "第50章",
            "baseChapterTime": time_a,
            "force": true
        }),
        None,
    )
    .await;
    assert_eq!(res_a_force["isSuccess"], true);
    assert_eq!(res_a_force["data"]["conflict"], false);
    let shelf_after = get_json(&app, "/reader3/getBookshelf").await;
    assert_eq!(shelf_after["data"][0]["durChapterIndex"], 49);
    assert_eq!(shelf_after["data"][0]["durChapterPos"], 15);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn book_group_endpoints_accept_pure_json_body_and_query_fallback() {
    let (app, _storage, dir) = test_app("groups", false).await;
    let book_url = "https://book.test/group-1";

    let saved = post_json(
        &app,
        "/reader3/saveBook",
        json!({
            "bookUrl": book_url,
            "name": "分组测试书",
            "author": "作者",
            "origin": "https://book.test",
            "originName": "测试源"
        }),
        None,
    )
    .await;
    assert_eq!(saved["isSuccess"], true);

    let g1 = post_json(
        &app,
        "/reader3/saveBookGroup",
        json!({ "name": "玄幻" }),
        None,
    )
    .await;
    let g2 = post_json(
        &app,
        "/reader3/saveBookGroup",
        json!({ "name": "科幻" }),
        None,
    )
    .await;
    let g3 = post_json(
        &app,
        "/reader3/saveBookGroup",
        json!({ "name": "历史" }),
        None,
    )
    .await;
    let id1 = g1["data"]["id"].as_i64().unwrap();
    let id2 = g2["data"]["id"].as_i64().unwrap();
    let id3 = g3["data"]["id"].as_i64().unwrap();

    // saveBookGroupId：纯 JSON Body（url + 数字 groupId）
    let res = post_json(
        &app,
        "/reader3/saveBookGroupId",
        json!({ "url": book_url, "groupId": id1 }),
        None,
    )
    .await;
    assert_eq!(res["isSuccess"], true);
    let shelf = get_json(&app, "/reader3/getBookshelf").await;
    assert_eq!(shelf["data"][0]["group"], id1);

    // saveBookGroupId：纯 JSON Body（字符串 groupId，优先于 Query）
    let res = post_json(
        &app,
        &format!("/reader3/saveBookGroupId?groupId={id1}"),
        json!({ "bookUrl": book_url, "groupId": id2.to_string() }),
        None,
    )
    .await;
    assert_eq!(res["isSuccess"], true);
    let shelf = get_json(&app, "/reader3/getBookshelf").await;
    assert_eq!(shelf["data"][0]["group"], id2);

    // deleteBookGroup：纯 JSON Body（{"id": id1} 与 {"groupId": "id2"}）
    let del1 = post_json(&app, "/reader3/deleteBookGroup", json!({ "id": id1 }), None).await;
    assert_eq!(del1["isSuccess"], true);
    let del2 = post_json(
        &app,
        "/reader3/deleteBookGroup",
        json!({ "groupId": id2.to_string() }),
        None,
    )
    .await;
    assert_eq!(del2["isSuccess"], true);

    // deleteBookGroup：纯 Query 参数兜底
    let del3 = post_empty(&app, &format!("/reader3/deleteBookGroup?id={id3}"), None).await;
    assert_eq!(del3["isSuccess"], true);

    let groups = get_json(&app, "/reader3/getBookGroups").await;
    let user_group_count = groups["data"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|g| g["id"].as_i64().unwrap_or(0) > 0)
        .count();
    assert_eq!(user_group_count, 0);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn explore_book_and_clear_inactive_users_accept_pure_json_body() {
    let (app, storage, dir) = test_app("contract-other", true).await;
    let now = chrono::Utc::now().timestamp_millis();
    let day_ms = 86_400_000i64;

    let make_user =
        |username: &str, token: &str, is_admin: bool, last_login_at: i64| crate::model::User {
            username: username.to_string(),
            password: "hash".to_string(),
            salt: "salt".to_string(),
            token: token.to_string(),
            token_map: None,
            is_admin,
            disabled: false,
            enable_webdav: true,
            enable_local_store: true,
            enable_book_source: true,
            enable_rss_source: true,
            book_source_limit: 0,
            book_limit: 0,
            last_login_at,
            created_at: last_login_at,
            user_namespace: username.to_string(),
            raw_json: None,
        };
    storage
        .insert_user(&make_user("admin01", "admintok", true, now))
        .await
        .unwrap();
    storage
        .insert_user(&make_user("stale01", "tok1", false, now - 60 * day_ms))
        .await
        .unwrap();
    storage
        .insert_user(&make_user("fresh01", "tok2", false, now - 5 * day_ms))
        .await
        .unwrap();
    let admin_auth = "admin01:admintok";

    // exploreBook：纯 JSON Body（bookSourceUrl + ruleFindUrl + 字符串 page）
    let explore = post_json(
        &app,
        "/reader3/exploreBook",
        json!({
            "bookSourceUrl": "https://missing-source.test",
            "ruleFindUrl": "https://missing-source.test/rank/{{page}}",
            "page": "2"
        }),
        Some(admin_auth),
    )
    .await;
    assert_eq!(explore["isSuccess"], false);
    assert_eq!(explore["errorMsg"], "书源不存在");

    // clearInactiveUsers：纯 JSON Body {"days": 30} 仅清理超过 30 天未登录的 stale01
    let cleared = post_json(
        &app,
        "/reader3/clearInactiveUsers",
        json!({ "days": 30 }),
        Some(admin_auth),
    )
    .await;
    assert_eq!(cleared["isSuccess"], true);
    assert_eq!(cleared["data"]["count"], 1);
    assert!(storage.find_user("stale01").await.unwrap().is_none());
    assert!(storage.find_user("fresh01").await.unwrap().is_some());

    // clearInactiveUsers：兼容 {"day": "1"} 字符串数值格式，清理 5 天前登录的 fresh01
    let cleared2 = post_json(
        &app,
        "/reader3/clearInactiveUsers",
        json!({ "day": "1" }),
        Some(admin_auth),
    )
    .await;
    assert_eq!(cleared2["isSuccess"], true);
    assert_eq!(cleared2["data"]["count"], 1);
    assert!(storage.find_user("fresh01").await.unwrap().is_none());
    assert!(storage.find_user("admin01").await.unwrap().is_some());

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn test_moonsource_book_url_index_compat_and_private_group() {
    let (app, storage, dir) = test_app("moonsource_private", false).await;

    // 1. 准备书源、书架书籍、目录缓存与正文缓存（离线零网络）
    let source = crate::model::BookSource {
        book_source_url: "https://example.com".to_string(),
        book_source_name: "测试源".to_string(),
        enabled: true,
        ..Default::default()
    };
    storage.save_book_source("default", &source).await.unwrap();

    let book_url = "https://example.com/book/1001";
    let ch0_url = "https://example.com/book/1001/ch0";
    let ch1_url = "https://example.com/book/1001/ch1";
    let book = crate::model::Book {
        book_url: book_url.to_string(),
        toc_url: book_url.to_string(),
        origin: "https://example.com".to_string(),
        origin_name: "测试源".to_string(),
        name: "月读兼容测试书".to_string(),
        author: "作者甲".to_string(),
        ..Default::default()
    };
    storage.upsert_book("default", &book).await.unwrap();

    let chapters = vec![
        crate::model::book_chapter::BookChapter {
            url: ch0_url.to_string(),
            title: "第1章 开篇".to_string(),
            index: 0,
            ..Default::default()
        },
        crate::model::book_chapter::BookChapter {
            url: ch1_url.to_string(),
            title: "第2章 续章".to_string(),
            index: 1,
            ..Default::default()
        },
    ];
    storage
        .cache_toc(
            "default",
            book_url,
            book_url,
            &serde_json::to_string(&chapters).unwrap(),
        )
        .await
        .unwrap();
    let h0 = crate::util::md5::chapter_url_hash(ch0_url);
    storage
        .cache_chapter_content("default", book_url, h0, "第1章 开篇", "第一章正文内容")
        .await
        .unwrap();

    // 2. 月读 reader3 兼容路径：仅传 url=书籍URL + index=0，同时返回 data.content 与 data.text
    let compat = post_json(
        &app,
        "/reader3/getBookContent",
        json!({ "url": book_url, "index": 0, "cache": 1 }),
        None,
    )
    .await;
    assert_eq!(compat["isSuccess"], true);
    assert_eq!(compat["data"]["content"], "第一章正文内容");
    assert_eq!(compat["data"]["text"], "第一章正文内容");

    // 3. 越界 index 返回明确错误
    let oob = post_json(
        &app,
        "/reader3/getBookContent",
        json!({ "url": book_url, "index": 99, "cache": 1 }),
        None,
    )
    .await;
    assert_eq!(oob["isSuccess"], false);
    assert!(oob["errorMsg"].as_str().unwrap_or("").contains("超出"));

    // 4. 网页端原有路径（传 chapterUrl）：保持 data.content 结构不变，不额外注入 text
    let web = post_json(
        &app,
        "/reader3/getBookContent",
        json!({ "url": ch0_url, "chapterUrl": ch0_url, "bookUrl": book_url, "index": 0, "cache": 1 }),
        None,
    )
    .await;
    assert_eq!(web["isSuccess"], true);
    assert_eq!(web["data"]["content"], "第一章正文内容");
    assert!(web["data"].get("text").is_none());

    // 5. Issue #5 私密分组：支持 show=false 与 isPrivate=false 双向切换
    let g_created = post_json(
        &app,
        "/reader3/saveBookGroup",
        json!({ "name": "私密收藏", "isPrivate": true }),
        None,
    )
    .await;
    assert_eq!(g_created["isSuccess"], true);
    let gid = g_created["data"]["id"].as_i64().unwrap();
    assert_eq!(g_created["data"]["show"], false);

    let g_unhidden = post_json(
        &app,
        "/reader3/saveBookGroup",
        json!({ "id": gid, "name": "私密收藏", "show": true }),
        None,
    )
    .await;
    assert_eq!(g_unhidden["isSuccess"], true);
    assert_eq!(g_unhidden["data"]["show"], true);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn reorder_book_groups_persists_order_and_appends_new_groups() {
    let (app, _storage, dir) = test_app("reorder-groups", false).await;

    let mut ids = Vec::new();
    for name in ["甲组", "乙组", "丙组"] {
        let res = post_json(
            &app,
            "/reader3/saveBookGroup",
            json!({ "name": name }),
            None,
        )
        .await;
        assert_eq!(res["isSuccess"], true);
        ids.push(res["data"]["id"].as_i64().unwrap());
    }

    // 重排为 [丙组, 甲组, 乙组]
    let reorder = post_json(
        &app,
        "/reader3/reorderBookGroups",
        json!({ "ids": [ids[2], ids[0], ids[1]] }),
        None,
    )
    .await;
    assert_eq!(reorder["isSuccess"], true);
    assert_eq!(reorder["data"]["updated"], 3);

    // 新建丁组应追加到末尾而非插到队首
    let g4 = post_json(
        &app,
        "/reader3/saveBookGroup",
        json!({ "name": "丁组" }),
        None,
    )
    .await;
    assert_eq!(g4["isSuccess"], true);

    let list = get_json(&app, "/reader3/getBookGroups").await;
    assert_eq!(list["isSuccess"], true);
    let custom_names: Vec<&str> = list["data"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|g| g["id"].as_i64().unwrap_or(0) > 0)
        .map(|g| g["name"].as_str().unwrap())
        .collect();
    assert_eq!(custom_names, vec!["丙组", "甲组", "乙组", "丁组"]);

    let _ = std::fs::remove_dir_all(&dir);
}
