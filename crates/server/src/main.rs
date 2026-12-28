use server::{api, App, Config};

fn env(k: &str, default: &str) -> String {
    std::env::var(k).unwrap_or_else(|_| default.to_string())
}

#[tokio::main]
async fn main() {
    let var = |k: &str| std::env::var(k).ok();
    let db = server::db::place(var("CIV_DB"), var("DATA_DIR"), std::path::Path::new("")).unwrap_or_else(|e| {
        eprintln!("cannot start: {e}");
        std::process::exit(1);
    });
    let cfg = Config { data: env("CIV_DATA", "data").into(), web: env("CIV_WEB", "web/dist").into(), db, fast_clock: false, trust_proxy: env("CIV_TRUST_PROXY", "0") == "1", admins: env("CIV_ADMINS", "").split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect() };
    let app = match App::new(cfg) {
        Ok(a) => a,
        Err(e) => {
            eprintln!("cannot start: {e}");
            std::process::exit(1);
        }
    };
    let addr = format!("{}:{}", env("CIV_HOST", "127.0.0.1"), env("PORT", "8080"));
    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap_or_else(|e| {
        eprintln!("cannot listen on {addr}: {e}");
        std::process::exit(1);
    });
    println!("ruleset {} | http://{addr}", &app.ruleset.hash[..12]);
    for id in server::integrity::backlog(&app) {
        tokio::spawn(server::integrity::conclude(app.clone(), id));
    }
    axum::serve(listener, api::router(app).into_make_service_with_connect_info::<std::net::SocketAddr>())
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .unwrap();
}
