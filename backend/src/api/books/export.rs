//! 在线书籍导出 API：GET `/reader3/exportBook?url=<bookUrl>&format=txt|epub`
//!
//! 仅允许导出当前认证用户书架中的在线文字书籍；优先读取已缓存章节，未缓存章节按当前书源拉取并缓存；
//! 任一章节抓取失败时明确报错中断，避免把不完整文件误当作完整导出。

use std::collections::HashMap;
use std::io::{Cursor, Write};

use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use zip::write::FileOptions;
use zip::{CompressionMethod, ZipWriter};

use super::chapter::{load_book_chapters_cached_or_fetch, purify_book_content};
use crate::api::auth::resolve_namespace;
use crate::api::router::{AppState, ReturnData};
use crate::api::sources::resolve_book_source_for_url;

fn xml_escape(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\r' | '\n' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "book".to_string()
    } else {
        trimmed.chars().take(80).collect()
    }
}

fn strip_html_to_paragraphs(raw: &str) -> Vec<String> {
    let normalized = raw
        .replace("\r\n", "\n")
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("<br>", "\n")
        .replace("</p>", "\n")
        .replace("</div>", "\n");
    // 仅剥离标准 ASCII HTML 标签（</?[a-zA-Z]...），保留正文中的 `<测试>` 等尖括号内容
    let bytes = normalized.as_bytes();
    let mut plain = String::with_capacity(normalized.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            let next = bytes.get(i + 1).copied();
            let is_html_tag = match next {
                Some(b) if b.is_ascii_alphabetic() => true,
                Some(b'/') => bytes.get(i + 2).is_some_and(|b| b.is_ascii_alphabetic()),
                _ => false,
            };
            if is_html_tag {
                if let Some(rel_end) = normalized[i..].find('>') {
                    i += rel_end + 1;
                    continue;
                }
            }
        }
        let ch = normalized[i..].chars().next().unwrap();
        plain.push(ch);
        i += ch.len_utf8();
    }
    plain
        .lines()
        .map(|l| l.trim_matches(|c: char| c.is_whitespace() || c == '\u{3000}'))
        .filter(|l| !l.is_empty())
        .map(str::to_string)
        .collect()
}

/// 生成 UTF-8 纯文本电子书
pub(crate) fn build_txt_export(
    book_name: &str,
    author: &str,
    chapters: &[(String, String)],
) -> Vec<u8> {
    let mut out = String::new();
    out.push_str(book_name.trim());
    out.push('\n');
    if !author.trim().is_empty() {
        out.push_str("作者：");
        out.push_str(author.trim());
        out.push('\n');
    }
    for (title, raw) in chapters {
        out.push_str("\n\n");
        out.push_str(title.trim());
        out.push_str("\n\n");
        let paras = strip_html_to_paragraphs(raw);
        for p in paras {
            out.push_str("　　");
            out.push_str(&p);
            out.push('\n');
        }
    }
    out.into_bytes()
}

/// 生成标准 EPUB 3（兼容 EPUB 2 NCX）电子书字节
pub(crate) fn build_epub_export(
    book_name: &str,
    author: &str,
    chapters: &[(String, String)],
) -> anyhow::Result<Vec<u8>> {
    let buf = Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(buf);

    // 1. mimetype 必须是 ZIP 首条目且不压缩（EPUB 规范强制要求）
    let stored = FileOptions::default().compression_method(CompressionMethod::Stored);
    zip.start_file("mimetype", stored)?;
    zip.write_all(b"application/epub+zip")?;

    let deflated = FileOptions::default().compression_method(CompressionMethod::Deflated);

    // 2. META-INF/container.xml
    zip.start_file("META-INF/container.xml", deflated)?;
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"#,
    )?;

    // 3. OEBPS/style.css
    zip.start_file("OEBPS/style.css", deflated)?;
    zip.write_all(
        br#"body { line-height: 1.75; margin: 1em; font-family: serif; }
h1 { font-size: 1.35em; margin-bottom: 1em; }
p { text-indent: 2em; margin: 0 0 0.65em 0; }
"#,
    )?;

    let esc_title = xml_escape(book_name.trim());
    let esc_author = xml_escape(if author.trim().is_empty() {
        "未知作者"
    } else {
        author.trim()
    });
    let book_uid = format!(
        "urn:uuid:reader-export-{}",
        crate::util::md5::md5_encode(book_name)
    );

    let mut manifest = String::new();
    let mut spine = String::new();
    let mut ncx_nav = String::new();
    let mut nav_li = String::new();

    // 4. 逐章写入 OEBPS/ch_XXXX.xhtml
    for (idx, (ch_title, raw)) in chapters.iter().enumerate() {
        let num = idx + 1;
        let id = format!("ch_{num:04}");
        let href = format!("{id}.xhtml");
        let esc_ch = xml_escape(ch_title.trim());

        manifest.push_str(&format!(
            "    <item id=\"{id}\" href=\"{href}\" media-type=\"application/xhtml+xml\"/>\n"
        ));
        spine.push_str(&format!("    <itemref idref=\"{id}\"/>\n"));
        ncx_nav.push_str(&format!(
            "    <navPoint id=\"nav_{num:04}\" playOrder=\"{num}\"><navLabel><text>{esc_ch}</text></navLabel><content src=\"{href}\"/></navPoint>\n"
        ));
        nav_li.push_str(&format!("      <li><a href=\"{href}\">{esc_ch}</a></li>\n"));

        let mut xhtml = format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE html>\n<html xmlns=\"http://www.w3.org/1999/xhtml\" xml:lang=\"zh-CN\">\n<head><title>{esc_ch}</title><link rel=\"stylesheet\" type=\"text/css\" href=\"style.css\"/></head>\n<body>\n<h1>{esc_ch}</h1>\n"
        );
        for p in strip_html_to_paragraphs(raw) {
            xhtml.push_str("<p>");
            xhtml.push_str(&xml_escape(&p));
            xhtml.push_str("</p>\n");
        }
        xhtml.push_str("</body>\n</html>\n");

        zip.start_file(format!("OEBPS/{href}"), deflated)?;
        zip.write_all(xhtml.as_bytes())?;
    }

    // 5. OEBPS/nav.xhtml (EPUB 3 导航)
    let nav_xhtml = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE html>\n<html xmlns=\"http://www.w3.org/1999/xhtml\" xmlns:epub=\"http://www.idpf.org/2007/ops\" xml:lang=\"zh-CN\">\n<head><title>{esc_title}</title></head>\n<body>\n  <nav epub:type=\"toc\" id=\"toc\">\n    <h1>目录</h1>\n    <ol>\n{nav_li}    </ol>\n  </nav>\n</body>\n</html>\n"
    );
    zip.start_file("OEBPS/nav.xhtml", deflated)?;
    zip.write_all(nav_xhtml.as_bytes())?;

    // 6. OEBPS/toc.ncx (EPUB 2 兼容目录)
    let toc_ncx = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<ncx xmlns=\"http://www.daisy.org/z3986/2005/ncx/\" version=\"2005-1\">\n  <head>\n    <meta name=\"dtb:uid\" content=\"{book_uid}\"/>\n    <meta name=\"dtb:depth\" content=\"1\"/>\n  </head>\n  <docTitle><text>{esc_title}</text></docTitle>\n  <navMap>\n{ncx_nav}  </navMap>\n</ncx>\n"
    );
    zip.start_file("OEBPS/toc.ncx", deflated)?;
    zip.write_all(toc_ncx.as_bytes())?;

    // 7. OEBPS/content.opf
    let opf = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<package xmlns=\"http://www.idpf.org/2007/opf\" unique-identifier=\"bookid\" version=\"3.0\">\n  <metadata xmlns:dc=\"http://purl.org/dc/elements/1.1/\">\n    <dc:identifier id=\"bookid\">{book_uid}</dc:identifier>\n    <dc:title>{esc_title}</dc:title>\n    <dc:creator>{esc_author}</dc:creator>\n    <dc:language>zh-CN</dc:language>\n  </metadata>\n  <manifest>\n    <item id=\"nav\" href=\"nav.xhtml\" media-type=\"application/xhtml+xml\" properties=\"nav\"/>\n    <item id=\"ncx\" href=\"toc.ncx\" media-type=\"application/x-dtbncx+xml\"/>\n    <item id=\"css\" href=\"style.css\" media-type=\"text/css\"/>\n{manifest}  </manifest>\n  <spine toc=\"ncx\">\n{spine}  </spine>\n</package>\n"
    );
    zip.start_file("OEBPS/content.opf", deflated)?;
    zip.write_all(opf.as_bytes())?;

    let cursor = zip.finish()?;
    Ok(cursor.into_inner())
}

/// GET `/reader3/exportBook?url=<bookUrl>&format=txt|epub`
pub async fn export_book(
    State(state): State<AppState>,
    Query(params): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Response {
    let namespace = match resolve_namespace(&state, &params, &headers).await {
        Ok(ns) => ns,
        Err(ret) => return (StatusCode::UNAUTHORIZED, Json(ret)).into_response(),
    };
    let book_url = params
        .get("url")
        .or_else(|| params.get("bookUrl"))
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    if book_url.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(ReturnData::err("缺少书籍链接")),
        )
            .into_response();
    }
    let format = params
        .get("format")
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_else(|| "epub".to_string());
    if format != "txt" && format != "epub" {
        return (
            StatusCode::BAD_REQUEST,
            Json(ReturnData::err("仅支持导出 txt 或 epub 格式")),
        )
            .into_response();
    }

    let Ok(Some(book)) = state.storage.find_book(&namespace, &book_url).await else {
        return (
            StatusCode::NOT_FOUND,
            Json(ReturnData::err("书籍不在当前用户的书架中")),
        )
            .into_response();
    };
    if crate::service::local_book::is_local_book(&book.book_url, &book.origin) {
        return (
            StatusCode::BAD_REQUEST,
            Json(ReturnData::err("本地导入书籍无需再次导出")),
        )
            .into_response();
    }
    if book.book_type > 0 {
        return (
            StatusCode::BAD_REQUEST,
            Json(ReturnData::err("仅支持导出在线文字书籍")),
        )
            .into_response();
    }

    let chapters = match load_book_chapters_cached_or_fetch(&state, &namespace, &book).await {
        Ok(list) => list,
        Err(msg) => return (StatusCode::BAD_GATEWAY, Json(ReturnData::err(msg))).into_response(),
    };

    let source =
        resolve_book_source_for_url(&state, &namespace, &book.origin, &book.book_url).await;
    let mut collected: Vec<(String, String)> = Vec::with_capacity(chapters.len());
    let mut failed_titles: Vec<String> = Vec::new();

    for ch in &chapters {
        let hash = crate::util::md5::chapter_url_hash(&ch.url);
        let mut content_opt = state
            .storage
            .get_chapter_content(&namespace, &book.book_url, hash)
            .await
            .ok()
            .flatten()
            .filter(|c| !c.trim().is_empty());

        if content_opt.is_none() {
            if let Some(ref src) = source {
                if let Ok(fetched) = crate::service::book::analyze_content(
                    &namespace,
                    &ch.url,
                    src,
                    3,
                    Some(ch.title.as_str()),
                    Some(book.name.as_str()),
                    &book.book_url,
                )
                .await
                {
                    if !fetched.trim().is_empty() {
                        if state.storage.config.cache_chapter_content {
                            let _ = state
                                .storage
                                .cache_chapter_content(
                                    &namespace,
                                    &book.book_url,
                                    hash,
                                    &ch.title,
                                    &fetched,
                                )
                                .await;
                        }
                        content_opt = Some(fetched);
                    }
                }
            }
        }

        match content_opt {
            Some(raw) => {
                let purified = purify_book_content(
                    &state,
                    &namespace,
                    raw,
                    book.use_replace_rule,
                    Some(book.name.as_str()),
                    Some(book.origin.as_str()),
                )
                .await;
                collected.push((ch.title.clone(), purified));
            }
            None => {
                failed_titles.push(ch.title.clone());
                if failed_titles.len() >= 5 {
                    break;
                }
            }
        }
    }

    if !failed_titles.is_empty() {
        let sample = failed_titles
            .iter()
            .take(3)
            .cloned()
            .collect::<Vec<_>>()
            .join("、");
        return (
            StatusCode::BAD_GATEWAY,
            Json(ReturnData::err(format!(
                "导出中断：至少 {} 章正文获取失败（{}），建议先执行整书缓存或稍后重试",
                failed_titles.len(),
                sample
            ))),
        )
            .into_response();
    }

    let safe_name = sanitize_filename(&book.name);
    let (bytes, content_type, ext) = if format == "txt" {
        (
            build_txt_export(&book.name, &book.author, &collected),
            "text/plain; charset=utf-8",
            "txt",
        )
    } else {
        match build_epub_export(&book.name, &book.author, &collected) {
            Ok(b) => (b, "application/epub+zip", "epub"),
            Err(e) => {
                tracing::error!("生成 EPUB 失败 [{}]: {e}", book.name);
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(ReturnData::err("生成 EPUB 失败")),
                )
                    .into_response();
            }
        }
    };

    let filename = format!("{safe_name}.{ext}");
    let encoded_name = urlencoding::encode(&filename);
    let disposition =
        format!("attachment; filename=\"book.{ext}\"; filename*=UTF-8''{encoded_name}");

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_DISPOSITION, disposition)
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(bytes))
        .unwrap_or_else(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ReturnData::err("导出响应构造失败")),
            )
                .into_response()
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use zip::ZipArchive;

    #[test]
    fn txt_export_preserves_order_and_utf8() {
        let chapters = vec![
            (
                "第1章 启程".to_string(),
                "<p>第一段内容。</p><p>第二段内容。</p>".to_string(),
            ),
            (
                "第2章 归途".to_string(),
                "第三段内容。\n第四段内容。".to_string(),
            ),
        ];
        let bytes = build_txt_export("测试书名", "测试作者", &chapters);
        let text = String::from_utf8(bytes).expect("valid utf-8");
        assert!(text.contains("测试书名"));
        assert!(text.contains("作者：测试作者"));
        let p1 = text.find("第1章 启程").unwrap();
        let p2 = text.find("第2章 归途").unwrap();
        assert!(p1 < p2);
        assert!(text.contains("第一段内容。"));
        assert!(text.contains("第四段内容。"));
    }

    #[test]
    fn epub_export_builds_valid_archive_with_uncompressed_mimetype() {
        let chapters = vec![
            (
                "第1章 <特殊>&标题".to_string(),
                "<p>正文 & 符号 <测试></p>".to_string(),
            ),
            ("第2章 续篇".to_string(), "第二章正文".to_string()),
        ];
        let bytes = build_epub_export("测试<书名>", "作者A", &chapters).expect("epub build");
        let mut archive = ZipArchive::new(Cursor::new(bytes)).expect("valid zip");

        // EPUB 规范：首条目必须为不压缩的 mimetype
        {
            let mut mt = archive.by_index(0).expect("first entry");
            assert_eq!(mt.name(), "mimetype");
            assert_eq!(mt.compression(), CompressionMethod::Stored);
            let mut s = String::new();
            mt.read_to_string(&mut s).unwrap();
            assert_eq!(s, "application/epub+zip");
        }

        // 检查必需元数据与导航文件
        for required in [
            "META-INF/container.xml",
            "OEBPS/content.opf",
            "OEBPS/toc.ncx",
            "OEBPS/nav.xhtml",
            "OEBPS/ch_0001.xhtml",
            "OEBPS/ch_0002.xhtml",
        ] {
            assert!(archive.by_name(required).is_ok(), "missing {required}");
        }

        let mut ch1 = String::new();
        archive
            .by_name("OEBPS/ch_0001.xhtml")
            .unwrap()
            .read_to_string(&mut ch1)
            .unwrap();
        assert!(ch1.contains("&lt;特殊&gt;&amp;标题"));
        assert!(ch1.contains("正文 &amp; 符号 &lt;测试&gt;"));
    }
}
