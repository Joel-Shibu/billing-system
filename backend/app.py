"""Flask application factory serving Person 2 APIs and built React SPA."""

from __future__ import annotations

from datetime import timedelta
from pathlib import Path
from typing import Any

from flask import Flask, Response, jsonify, send_from_directory
from flask_cors import CORS

from backend.config import (
    get_allowed_origins,
    get_cloud_database_url,
    get_database_path,
    get_secret_key,
    get_turso_config,
    is_demo_login_enabled,
    is_production,
)
from backend.db.connection import connect_db, init_db
from backend.errors import AppError
from backend.routes import close_db_conn, get_db_conn
from backend.routes.auth import auth_bp, enforce_route_rbac
from backend.routes.billing import billing_bp
from backend.routes.customers import customers_bp
from backend.routes.inventory import inventory_bp
from backend.routes.products import products_bp
from backend.routes.purchases import purchases_bp
from backend.routes.reports import reports_bp
from backend.routes.sync import sync_bp
from backend.services.auth_service import ensure_default_store_and_users

FRONTEND_DIST_DIR = Path(__file__).resolve().parent.parent / "frontend" / "dist"


def create_app(test_config: dict[str, Any] | None = None) -> Flask:
    """Create and configure the Flask application instance."""
    app = Flask(__name__, static_folder=None)
    turso_cfg = get_turso_config()
    app.config["DATABASE_PATH"] = get_database_path()
    app.config["TURSO_DATABASE_URL"] = turso_cfg[0] if turso_cfg else None
    app.config["TURSO_AUTH_TOKEN"] = turso_cfg[1] if turso_cfg else None
    app.config["CLOUD_DATABASE_URL"] = get_cloud_database_url()
    app.config["SECRET_KEY"] = get_secret_key()
    app.config["AUTH_REQUIRED"] = True
    app.config["DEMO_LOGIN_ENABLED"] = is_demo_login_enabled()
    app.config["SESSION_COOKIE_HTTPONLY"] = True
    app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
    app.config["SESSION_COOKIE_SECURE"] = is_production()
    app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(days=7)

    if test_config:
        app.config.update(test_config)

    CORS(
        app,
        resources={r"/api/*": {"origins": get_allowed_origins()}},
        supports_credentials=True,
    )
    init_db(
        app.config["DATABASE_PATH"],
        turso_url=app.config.get("TURSO_DATABASE_URL"),
        turso_auth_token=app.config.get("TURSO_AUTH_TOKEN"),
    )
    bootstrap_conn = connect_db(
        app.config["DATABASE_PATH"],
        turso_url=app.config.get("TURSO_DATABASE_URL"),
        turso_auth_token=app.config.get("TURSO_AUTH_TOKEN"),
    )
    try:
        ensure_default_store_and_users(bootstrap_conn)
    finally:
        bootstrap_conn.close()

    app.before_request(enforce_route_rbac)
    app.teardown_appcontext(close_db_conn)
    app.register_blueprint(auth_bp)
    app.register_blueprint(products_bp)
    app.register_blueprint(inventory_bp)
    app.register_blueprint(purchases_bp)
    app.register_blueprint(reports_bp)
    app.register_blueprint(sync_bp)
    app.register_blueprint(customers_bp)
    app.register_blueprint(billing_bp)

    @app.after_request
    def apply_security_headers(resp: Response) -> Response:
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("X-Frame-Options", "DENY")
        resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        if resp.mimetype == "application/json":
            resp.headers.setdefault("Cache-Control", "no-store")
        return resp

    @app.errorhandler(AppError)
    def handle_app_error(err: AppError):
        return jsonify({"error": {"code": err.code, "message": err.message}}), err.status_code

    @app.errorhandler(ValueError)
    def handle_value_error(err: ValueError):
        return jsonify({"error": {"code": "VALIDATION_ERROR", "message": str(err)}}), 422

    @app.get("/api/health")
    def health_check():
        get_db_conn().execute("SELECT 1 FROM products LIMIT 1").fetchone()
        return jsonify(
            {
                "status": "ok",
                "database": "ready",
                "db_provider": "turso" if app.config.get("TURSO_DATABASE_URL") else "sqlite",
            }
        )

    @app.get("/")
    @app.get("/<path:path>")
    def serve_frontend(path: str = ""):
        if path.startswith("api/"):
            return (
                jsonify({"error": {"code": "NOT_FOUND", "message": "API endpoint not found"}}),
                404,
            )
        if FRONTEND_DIST_DIR.exists():
            candidate = FRONTEND_DIST_DIR / path
            if path and candidate.is_file():
                return send_from_directory(FRONTEND_DIST_DIR, path)
            index_file = FRONTEND_DIST_DIR / "index.html"
            if index_file.is_file():
                return send_from_directory(FRONTEND_DIST_DIR, "index.html")
        return jsonify({"status": "backend_ready", "message": "Build frontend/dist to serve UI."})

    return app


if __name__ == "__main__":
    application = create_app()
    application.run(host="127.0.0.1", port=5000, debug=False)
