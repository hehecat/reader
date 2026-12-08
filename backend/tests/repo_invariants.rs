//! Mechanically enforced repository invariants migrated out of AGENTS.md prose.

use std::path::PathBuf;

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("backend/ lives directly under repo root")
        .to_path_buf()
}

#[test]
fn rust_toolchain_matches_dockerfile_and_ci() {
    let root = repo_root();
    let dockerfile = std::fs::read_to_string(root.join("Dockerfile")).expect("read Dockerfile");
    let ci_yml =
        std::fs::read_to_string(root.join(".github/workflows/ci.yml")).expect("read ci.yml");

    let docker_ver = dockerfile
        .lines()
        .find_map(|line| {
            let trimmed = line.trim();
            let rest = trimmed.strip_prefix("FROM rust:")?;
            Some(rest.split('-').next()?.trim().to_string())
        })
        .expect("Dockerfile must pin FROM rust:<ver>-slim");

    let ci_ver = ci_yml
        .lines()
        .find_map(|line| {
            let trimmed = line.trim();
            let rest = trimmed.strip_prefix("toolchain:")?;
            Some(rest.trim().trim_matches('"').trim_matches('\'').to_string())
        })
        .expect("ci.yml must pin toolchain: \"<ver>\"");

    assert_eq!(
        docker_ver, ci_ver,
        "Dockerfile rust:{docker_ver} and ci.yml toolchain:{ci_ver} drifted"
    );
}

#[test]
fn windows_gnu_getrandom_backend_preserved() {
    let cfg = std::fs::read_to_string(repo_root().join("backend/.cargo/config.toml"))
        .expect("read backend/.cargo/config.toml");
    assert!(
        cfg.contains("target.x86_64-pc-windows-gnu"),
        "missing windows-gnu target section"
    );
    assert!(
        cfg.contains("getrandom_backend=\\\"windows_legacy\\\"")
            || cfg.contains("getrandom_backend=\"windows_legacy\""),
        "missing windows_legacy getrandom_backend override"
    );
}

#[test]
fn gitignore_blocks_runtime_storage_and_override() {
    let gi = std::fs::read_to_string(repo_root().join(".gitignore")).expect("read .gitignore");
    assert!(
        gi.contains("deploy/docker-compose.override.yml")
            || gi.contains("docker-compose.override.yml"),
        ".gitignore must ignore docker-compose.override.yml"
    );
    assert!(
        gi.contains("deploy/storage") || gi.contains("storage/"),
        ".gitignore must ignore runtime storage directory"
    );
}

#[test]
fn frontend_api_param_naming_contract_book_source_vs_url() {
    let endpoints = std::fs::read_to_string(repo_root().join("frontend-v2/src/api/endpoints.ts"))
        .expect("read frontend-v2/src/api/endpoints.ts");
    // Single-source JSON body endpoints use `bookSource`
    assert!(
        endpoints.contains("bookSource?: string"),
        "JSON body endpoints must keep `bookSource` parameter name"
    );
    // SSE query endpoints use `bookSourceUrl`
    assert!(
        endpoints.contains("bookSourceUrl"),
        "SSE query endpoints must keep `bookSourceUrl` parameter name"
    );
}
