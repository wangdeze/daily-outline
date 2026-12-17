//! Opt-in, read-only desktop bridge. Only the WebView opens IndexedDB.
use axum::{
    extract::State,
    http::{header, HeaderMap, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{Manager, WebviewWindow};
use tokio::{net::TcpListener, sync::oneshot};

const ADDRESS: &str = "127.0.0.1:18789";
type Replies = Arc<Mutex<HashMap<u32, oneshot::Sender<(u16, Value)>>>>;

#[derive(Default)]
pub(super) struct LocalApi {
    server: Mutex<Option<Server>>,
    replies: Replies,
}

struct Server {
    active: Arc<AtomicBool>,
    shutdown: oneshot::Sender<()>,
}

#[derive(Clone)]
struct Access {
    window: WebviewWindow,
    active: Arc<AtomicBool>,
    replies: Replies,
    authorization: String,
    space: String,
}

fn respond(status: StatusCode, body: Value) -> Response {
    (status, [(header::CACHE_CONTROL, "no-store")], Json(body)).into_response()
}

fn error(status: StatusCode, message: &str) -> Response {
    respond(status, json!({ "error": message }))
}

struct Pending {
    id: u32,
    replies: Replies,
}

impl Drop for Pending {
    fn drop(&mut self) {
        self.replies.lock().unwrap().remove(&self.id);
    }
}

async fn read(State(access): State<Access>, headers: HeaderMap, uri: Uri) -> Response {
    let valid_host = headers.get(header::HOST).is_some_and(|v| v == ADDRESS);
    if !valid_host || headers.contains_key(header::ORIGIN) {
        return error(StatusCode::FORBIDDEN, "Local clients only");
    }
    if !access.active.load(Ordering::Acquire)
        || !headers
            .get(header::AUTHORIZATION)
            .is_some_and(|v| v == access.authorization.as_str())
    {
        return error(StatusCode::UNAUTHORIZED, "Bearer token required");
    }

    static NEXT_ID: AtomicU32 = AtomicU32::new(1);
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = oneshot::channel();
    {
        let mut replies = access.replies.lock().unwrap();
        if replies.len() >= 4 {
            return error(StatusCode::TOO_MANY_REQUESTS, "Too many pending queries");
        }
        replies.insert(id, tx);
    }
    // Remove the pending sender even if the caller disconnects before the reply.
    let _pending = Pending {
        id,
        replies: access.replies.clone(),
    };
    // Serialize fixed fields as JSON literals, including the untrusted request strings.
    let detail = json!({
        "id": id,
        "space": access.space,
        "path": uri.path(),
        "query": uri.query().unwrap_or_default(),
    });
    let script = format!(
        "window.dispatchEvent(new CustomEvent('daily-outline:local-read',{{detail:{detail}}}))"
    );
    if access.window.eval(&script).is_err() {
        return error(StatusCode::SERVICE_UNAVAILABLE, "Local journal unavailable");
    }
    match tokio::time::timeout(Duration::from_secs(8), rx).await {
        Ok(Ok((status, body))) if access.active.load(Ordering::Acquire) => respond(
            StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            body,
        ),
        _ => error(StatusCode::SERVICE_UNAVAILABLE, "Local journal unavailable"),
    }
}

#[tauri::command]
pub(super) fn local_api_reply(
    state: tauri::State<'_, LocalApi>,
    id: u32,
    status: u16,
    body: Value,
) {
    if let Some(tx) = state.replies.lock().unwrap().remove(&id) {
        let _ = tx.send((status, body));
    }
}

#[tauri::command]
pub(super) async fn configure_local_api(
    window: WebviewWindow,
    token: Option<String>,
    space: Option<String>,
) -> Result<(), String> {
    let state = window.state::<LocalApi>();
    let mut server = state.server.lock().unwrap();
    if let Some(old) = server.take() {
        old.active.store(false, Ordering::Release);
        let _ = old.shutdown.send(());
        state.replies.lock().unwrap().clear();
    }
    let (Some(token), Some(space)) = (token, space) else {
        return Ok(());
    };
    if !matches!(space.as_str(), "work" | "life")
        || token.len() != 64
        || !token.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("无效的本机接口配置".into());
    }
    let listener = std::net::TcpListener::bind(ADDRESS)
        .map_err(|e| format!("无法监听 {ADDRESS}，请检查端口占用（{e}）"))?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let listener = TcpListener::from_std(listener).map_err(|e| e.to_string())?;
    let active = Arc::new(AtomicBool::new(true));
    let app = Router::new()
        .route("/v1/:skill", get(read))
        .with_state(Access {
            window: window.clone(),
            active: active.clone(),
            replies: state.replies.clone(),
            authorization: format!("Bearer {token}"),
            space,
        });
    let (shutdown, stop) = oneshot::channel();
    tauri::async_runtime::spawn(async move {
        let _ = axum::serve(listener, app)
            .with_graceful_shutdown(async {
                let _ = stop.await;
            })
            .await;
    });
    *server = Some(Server { active, shutdown });
    Ok(())
}
