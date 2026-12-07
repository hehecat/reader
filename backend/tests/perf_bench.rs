//! Release-mode benchmark harness for local CPU hot paths.
//! Run with: `cargo test --release --test perf_bench -- --ignored --nocapture`

use std::hint::black_box;
use std::time::Instant;

use reader_dev::model::ReplaceRule;
use reader_dev::service::book::{apply_replace_rules, CompiledPurifier, PurifyTarget};
use reader_dev::util::regex::Regex;

fn sample_rules() -> Vec<ReplaceRule> {
    let mut rules = Vec::with_capacity(100);
    // Representative Legado rules: lookbehind, Java \u escapes, multiline, plain text, scoped, title-scoped
    let templates = [
        (
            r"(?<=[\u4e00-\u9fa5])(\.|．|·|-)(?=[\u4e00-\u9fa5])",
            "•",
            true,
            true,
            false,
            None,
        ),
        (r"「(([^「」]+){1,3})」", "“$1”", true, true, false, None),
        (
            r"(?m)“([^“”]+)“([^“”]+(“|$))",
            "“$1”$2",
            true,
            true,
            false,
            None,
        ),
        (r"(?<=(！|？))\1+", "", true, true, false, None),
        (r"(?m)^\s*求月票.*$", "", true, true, false, None),
        (r"(?m)^\s*ps[:：].*$", "", true, true, true, None),
        (
            r"【.*?(?:求推荐|求收藏|正版订阅).*?】",
            "",
            true,
            true,
            true,
            None,
        ),
        (r"（未完待续）", "", false, true, false, None),
        (r"www\.biquge\.\w+", "", true, true, false, None),
        (
            r"其他书专属规则",
            "",
            true,
            true,
            false,
            Some("不存在的书名"),
        ),
    ];
    for i in 0..96 {
        let (pat, rep, is_re, sc_c, sc_t, scope) = templates[i % templates.len()];
        let find = if i < templates.len() {
            pat.to_string()
        } else if is_re {
            format!(r"(?m)广告标记_{i:02}_[\u4e00-\u9fa5]{{1,4}}")
        } else {
            format!("普通广告词_{i:02}")
        };
        rules.push(ReplaceRule {
            id: format!("r-{i}"),
            name: format!("rule-{i}"),
            find,
            replace: rep.to_string(),
            is_regex: is_re,
            enabled: true,
            scope_content: sc_c,
            scope_title: sc_t,
            scope: scope.map(str::to_string),
            ..ReplaceRule::default()
        });
    }
    // Add 3 quick-purify plain text rules
    for (idx, word) in ["目录", "贝克兰德，皇后区。", "奥黛丽•霍尔"]
        .iter()
        .enumerate()
    {
        rules.push(ReplaceRule {
            id: format!("q-{idx}"),
            name: format!("quick-{idx}"),
            find: (*word).to_string(),
            replace: String::new(),
            is_regex: false,
            enabled: true,
            scope_content: true,
            scope_title: false,
            ..ReplaceRule::default()
        });
    }
    rules
}

fn sample_chapter_4k() -> String {
    let para =
        "克莱恩·莫雷蒂站在贝克兰德，皇后区。的阳台上，轻声道：「今天的雾气比往常更浓！！！」\n\
                他回想起奥黛丽·霍尔在塔罗会上的发言，又翻开笔记核对了一遍魔药配方。\n\
                “测试“未闭合引号与普通段落交错出现，窗外煤气灯在薄雾中泛出昏黄光晕。（未完待续）\n";
    let mut out = String::with_capacity(14_000);
    for _ in 0..32 {
        out.push_str(para);
    }
    out
}

fn sample_toc_1000() -> Vec<String> {
    (1..=1000)
        .map(|i| format!("第{i}章 雾都迷案【求推荐】"))
        .collect()
}

fn measure_runs<F: FnMut() -> usize>(label: &str, runs: usize, mut f: F) {
    // Warmup
    let warm = f();
    assert!(warm > 0, "{label}: warmup returned 0 work");

    let mut samples_us = Vec::with_capacity(runs);
    let mut checksum = 0usize;
    for _ in 0..runs {
        let t0 = Instant::now();
        checksum ^= black_box(f());
        samples_us.push(t0.elapsed().as_micros());
    }
    samples_us.sort_unstable();
    let median = samples_us[runs / 2];
    let min = samples_us[0];
    let max = samples_us[runs - 1];
    println!(
        "BENCH {label}: median={median}us range=[{min}us, {max}us] runs={runs} checksum={checksum}"
    );
}

#[test]
#[ignore = "run explicitly with --release -- --ignored --nocapture"]
fn bench_hot_paths() {
    let rules = sample_rules();
    let chapter = sample_chapter_4k();
    let toc = sample_toc_1000();

    // 1. Purify 4k-char chapter with 99 rules
    measure_runs("purify_chapter_4k_99rules", 11, || {
        let out = apply_replace_rules(
            black_box(&chapter),
            black_box(&rules),
            PurifyTarget::Content,
            Some("诡秘之主"),
            Some("https://example.test"),
        );
        assert!(out.contains("克莱恩•莫雷蒂"));
        assert!(!out.contains("奥黛丽•霍尔"));
        out.len()
    });

    // 2. Purify 1000-chapter TOC with 99 rules (matching chapter.rs purify_chapter_titles)
    measure_runs("purify_toc_1000_99rules", 11, || {
        let purifier = CompiledPurifier::new(
            black_box(&rules),
            PurifyTarget::Title,
            Some("诡秘之主"),
            Some("https://example.test"),
        );
        let mut total = 0usize;
        for title in &toc {
            let out = purifier.apply(black_box(title));
            assert!(!out.contains("【求推荐】"));
            total += out.len();
        }
        total
    });

    // 3. 10,000 warm Regex::new lookups
    let patterns: Vec<String> = rules
        .iter()
        .filter(|r| r.is_regex)
        .take(20)
        .map(|r| {
            r.find
                .replace(r"\u4e00", r"\u{4e00}")
                .replace(r"\u9fa5", r"\u{9fa5}")
        })
        .collect();
    measure_runs("regex_cache_10k_lookups", 11, || {
        let mut hits = 0usize;
        for i in 0..10_000 {
            let p = &patterns[i % patterns.len()];
            let re = Regex::new(black_box(p)).unwrap();
            hits += usize::from(re.is_match("abc"));
        }
        hits + 1
    });
}
