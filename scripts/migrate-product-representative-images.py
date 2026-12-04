"""Migrate the existing Atelier Clean CDN images. Dry run unless --apply is set."""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import hashlib
from http.client import HTTPException
from io import BytesIO
import json
import os
from pathlib import Path
import re
import sys
from threading import Lock, local
from time import monotonic
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID

from PIL import Image, ImageOps


PROJECT_REF = "pmzgdqvtzwfwqmvhzcyo"
SUPABASE_ORIGIN = f"https://{PROJECT_REF}.supabase.co"
COMPANY_ID = "e0000000-0000-4000-8000-000000000001"
BUCKET = "product-representative-images"
LIST_URL = "https://r2-worker.masmarulez-upload.workers.dev/list?type=Prod_Images"
CDN_ORIGIN = "https://cdn2.auchee.com"
CLEAN_PREFIX = "Prod_Images/Clean/"
SOURCE_MAX_BYTES = 32 * 1024 * 1024
JSON_MAX_BYTES = 16 * 1024 * 1024
OPERATOR_KEYS = ("VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY", "VITE_DEV_LOGIN_EMAIL", "VITE_DEV_LOGIN_PASSWORD")


class MigrationFailure(Exception):
    def __init__(self, kind, detail=None):
        self.kind = kind
        self.detail = detail
        super().__init__(kind)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Http:
    def __init__(self):
        self.local = local()

    def request(self, stage, url, *, method="GET", body=None, headers=None, limit=JSON_MAX_BYTES):
        request = Request(url, data=body, method=method, headers={
            "User-Agent": "AtelierRepresentativeImageMigration/1.0",
            **(headers or {}),
        })
        try:
            if not hasattr(self.local, "opener"):
                self.local.opener = build_opener(NoRedirect())
            with self.local.opener.open(request, timeout=20) as response:
                data = response.read(limit + 1)
                if len(data) > limit:
                    raise MigrationFailure(f"{stage}-too-large")
                return data
        except HTTPError as error:
            error.close()
            suffix = "redirect" if 300 <= error.code < 400 else f"http-{error.code}"
            raise MigrationFailure(f"{stage}-{suffix}", error.code) from None
        except (URLError, OSError, HTTPException) as error:
            raise MigrationFailure(f"{stage}-connection", type(error).__name__) from None

    def json(self, stage, url, **kwargs):
        raw = self.request(stage, url, headers={"Accept": "application/json", **kwargs.pop("headers", {})}, **kwargs)
        try:
            return json.loads(raw)
        except (UnicodeError, ValueError):
            raise MigrationFailure(f"{stage}-invalid-json") from None


def valid_uuid(value):
    try:
        return isinstance(value, str) and str(UUID(value)) == value
    except ValueError:
        return False


def source_url(key):
    return f"{CDN_ORIGIN}/{quote(key, safe='/')}"


@dataclass(frozen=True)
class Style:
    id: str
    brand_id: str
    style_no: str
    values: dict

    @property
    def source_stem(self):
        return self.style_no.strip().upper()


@dataclass(frozen=True)
class Candidate:
    style: Style
    source_key: str
    source_bytes: int | None


def clean_inventory(payload):
    if (not isinstance(payload, dict) or not isinstance(payload.get("items"), list)
            or payload.get("truncated") or payload.get("nextCursor")):
        raise MigrationFailure("inventory-incomplete")
    files = {}
    for item in payload["items"]:
        key = item.get("key") if isinstance(item, dict) else None
        if not isinstance(key, str) or not re.fullmatch(r"Prod_Images/Clean/[^/\\\x00-\x1f]+\.(?:jpg|png)", key):
            continue
        size = item.get("size")
        files[key] = size if type(size) is int and size >= 0 else None
    if not files:
        raise MigrationFailure("inventory-no-clean-images")
    return files


def build_plan(styles, inventory, brand_id=None):
    sku_counts = Counter(style.source_stem for style in styles)
    candidates, skipped = [], []
    for style in styles:
        if brand_id is not None and style.brand_id != brand_id:
            continue
        stem = style.source_stem
        jpg, png = (f"{CLEAN_PREFIX}{stem}.{ext}" for ext in ("jpg", "png"))
        explicit = style.values.get("imageUrl")
        if style.values.get("productImagePath"):
            reason = "has-representative-image"
        elif not stem or stem in {".", ".."} or re.search(r"[/\\\x00-\x1f]", stem):
            reason = "invalid-style-no"
        elif explicit and explicit not in (source_url(jpg), source_url(png)):
            reason = "explicit-source-unverified"
        elif jpg not in inventory and png not in inventory:
            reason = "source-not-listed"
        elif sku_counts[stem] != 1:
            reason = "ambiguous-style-no"
        else:
            # The explicit source takes precedence, matching the app.
            key = png if explicit == source_url(png) or (not explicit and jpg not in inventory) else jpg
            if key in inventory:
                candidates.append(Candidate(style, key, inventory[key]))
                continue
            reason = "explicit-source-not-listed"
        skipped.append({"brand_id": style.brand_id, "style_id": style.id, "style_no": style.style_no, "status": reason})
    return candidates, skipped


def encode_webp(content):
    try:
        with Image.open(BytesIO(content), formats=("JPEG", "PNG")) as source:
            if source.width * source.height > 40_000_000:
                raise MigrationFailure("conversion-pixel-limit")
            image = ImageOps.exif_transpose(source)
            has_alpha = "A" in image.getbands() or "transparency" in image.info
            image = image.convert("RGBA" if has_alpha else "RGB")
            image.thumbnail((640, 640), Image.Resampling.LANCZOS)
            output = BytesIO()
            image.save(output, format="WEBP", quality=82)
            return output.getvalue(), image.size
    except (OSError, ValueError, Image.DecompressionBombError) as error:
        raise MigrationFailure("conversion-failed", type(error).__name__) from None


def operator_settings(path):
    settings = {}
    if path:
        try:
            lines = path.read_text(encoding="utf-8-sig").splitlines()
        except (OSError, UnicodeError) as error:
            raise MigrationFailure("operator-env-unreadable", type(error).__name__) from None
        for line in lines:
            assignment = re.fullmatch(r"\s*(?:export\s+)?([A-Za-z_][A-Za-z_0-9]*)\s*=\s*(.*)", line)
            if not assignment or assignment[1] not in OPERATOR_KEYS:
                continue
            name, raw = assignment.groups()
            if raw.startswith(("'", '"')):
                match = re.fullmatch(r"""(['"])(.*?)\1\s*(?:#.*)?""", raw)
                if not match:
                    raise MigrationFailure("operator-env-invalid-value")
                settings[name] = match[2]
            else:
                settings[name] = raw.split("#", 1)[0].rstrip()
    for name in OPERATOR_KEYS:
        if name in os.environ:
            settings[name] = os.environ[name]
    if not all(settings.get(name) for name in OPERATOR_KEYS):
        raise MigrationFailure("operator-env-missing-configuration")
    return (settings[name] for name in OPERATOR_KEYS)


class OperatorSession:
    def __init__(self, http, key, email, password, now=monotonic):
        self.http, self.key, self.email, self.password = http, key, email, password
        self.now = now
        self.token = ""
        self.renew_at = 0.0
        self.lock = Lock()

    def headers(self):
        with self.lock:
            if not self.token or self.now() >= self.renew_at:
                result = self.http.json("operator-auth", f"{SUPABASE_ORIGIN}/auth/v1/token?grant_type=password",
                                        method="POST", headers={"apikey": self.key, "Content-Type": "application/json"},
                                        body=json.dumps({"email": self.email, "password": self.password}).encode())
                token = result.get("access_token") if isinstance(result, dict) else None
                lifetime = result.get("expires_in") if isinstance(result, dict) else None
                if not isinstance(token, str) or not token or type(lifetime) is not int or lifetime <= 0:
                    raise MigrationFailure("operator-auth-unconfirmed")
                self.token = token
                self.renew_at = self.now() + lifetime - min(60, lifetime / 2)
            return {"apikey": self.key, "Authorization": f"Bearer {self.token}"}


class Atelier:
    def __init__(self, http, url, key, operator=None):
        if not url or url.rstrip("/") != SUPABASE_ORIGIN or not key:
            raise MigrationFailure("expected-atelier-supabase-url-and-api-key")
        self.http = http
        self.operator = operator
        self.service_headers = {"apikey": key}
        if not key.startswith("sb_secret_"):
            self.service_headers["Authorization"] = f"Bearer {key}"

    @property
    def headers(self):
        return self.operator.headers() if self.operator else self.service_headers

    def get_json(self, stage, path, params=None):
        suffix = f"?{urlencode(params)}" if params else ""
        return self.http.json(stage, SUPABASE_ORIGIN + path + suffix, headers=self.headers)

    def rows(self, table, params):
        cursor = None
        while True:
            page_params = {**params, "order": "id.asc", "limit": 500}
            if cursor:
                page_params["id"] = "gt." + cursor
            page = self.get_json("db-read", f"/rest/v1/{table}", page_params)
            if not isinstance(page, list):
                raise MigrationFailure("db-invalid-page")
            if not page:
                return
            for row in page:
                row_id = row.get("id") if isinstance(row, dict) else None
                if not valid_uuid(row_id) or (cursor and row_id <= cursor):
                    raise MigrationFailure("db-invalid-row-order")
                cursor = row_id
                yield row

    def read_styles(self, selected_brand):
        brands = list(self.rows("brands", {"select": "id,company_id", "company_id": f"eq.{COMPANY_ID}"}))
        brand_ids = {brand["id"] for brand in brands if brand.get("company_id") == COMPANY_ID}
        if not brand_ids or len(brand_ids) != len(brands) or (selected_brand and selected_brand not in brand_ids):
            raise MigrationFailure("db-company-or-brand-scope-unverified")
        if self.operator:
            access = self.get_json("operator-access", "/rest/v1/rpc/get_my_basic_work_access")
            domains = access.get("brandDomains") if isinstance(access, dict) else None
            if not isinstance(domains, dict) or access.get("operator") is not True or set(domains) != brand_ids:
                raise MigrationFailure("operator-access-unverified")
        styles = []
        fields = "id,brand_id,style_no,image_url:values->>imageUrl,image_path:values->>productImagePath"
        for brand_id in sorted(brand_ids):
            for row in self.rows("styles", {"select": fields, "brand_id": f"eq.{brand_id}"}):
                image_url, image_path = row.get("image_url"), row.get("image_path")
                if (row.get("brand_id") != brand_id or not isinstance(row.get("style_no"), str)
                        or "image_url" not in row or "image_path" not in row
                        or any(value is not None and not isinstance(value, str) for value in (image_url, image_path))):
                    raise MigrationFailure("db-invalid-style")
                values = {key: value for key, value in (("imageUrl", image_url), ("productImagePath", image_path)) if value}
                styles.append(Style(row["id"], brand_id, row["style_no"], values))
        return styles

    def require_private_bucket(self):
        bucket = self.get_json("bucket", f"/storage/v1/bucket/{BUCKET}")
        if not isinstance(bucket, dict) or bucket.get("id") != BUCKET or bucket.get("public") is not False:
            raise MigrationFailure("bucket-scope-unverified")

    def upload(self, path, content):
        resource = quote(f"{BUCKET}/{path}", safe="/")
        try:
            result = self.http.json("upload", f"{SUPABASE_ORIGIN}/storage/v1/object/{resource}",
                                    method="POST", body=content, headers={
                                        **self.headers, "Content-Type": "image/webp", "x-upsert": "false",
                                    })
        except MigrationFailure as error:
            if error.detail not in (400, 409):
                raise
            # Storage reports duplicate uploads as 400 or 409. Only reuse a
            # private object after proving its bytes match this exact upload.
            existing = self.http.request("verify-existing",
                                         f"{SUPABASE_ORIGIN}/storage/v1/object/authenticated/{resource}",
                                         headers=self.headers, limit=len(content))
            if existing != content:
                raise MigrationFailure("existing-object-mismatch")
            return "reused"
        if not isinstance(result, dict) or result.get("Key") != f"{BUCKET}/{path}":
            raise MigrationFailure("upload-unconfirmed")
        return "uploaded"

    def link(self, style, path):
        result = self.http.json("link", f"{SUPABASE_ORIGIN}/rest/v1/rpc/set_migrated_product_representative_image",
                                method="POST", headers={**self.headers, "Content-Type": "application/json"},
                                body=json.dumps({
                                    "p_brand_id": style.brand_id, "p_style_id": style.id,
                                    "p_expected_style_no": style.style_no, "p_path": path,
                                }).encode())
        if result not in ("linked", "already-linked", "has-representative-image"):
            raise MigrationFailure("link-unconfirmed")
        return result


def process_candidate(http, db, candidate, apply=False):
    style = candidate.style
    outcome = {"style_id": style.id, "brand_id": style.brand_id, "style_no": style.style_no,
               "source_key": candidate.source_key}
    try:
        source = http.request("download", source_url(candidate.source_key), limit=SOURCE_MAX_BYTES)
        content, dimensions = encode_webp(source)
        digest = hashlib.sha256(content).hexdigest()
        path = f"{COMPANY_ID}/style/{style.brand_id}/{style.id}/{digest}.webp"
        outcome.update(object_path=path, original_bytes=len(source), webp_bytes=len(content), width=dimensions[0],
                       height=dimensions[1], status="dry-run")
        if apply:
            outcome["storage"] = db.upload(path, content)
            outcome["status"] = db.link(style, path)
    except MigrationFailure as error:
        outcome.update(status=error.kind, failure=True)
        if error.detail is not None:
            outcome["detail"] = error.detail
    return outcome


def process_plan(http, db, candidates, apply, workers):
    with ThreadPoolExecutor(max_workers=workers) as executor:
        for offset in range(0, len(candidates), workers):
            batch = candidates[offset:offset + workers]
            yield from executor.map(lambda item: process_candidate(http, db, item, apply), batch)


def main():
    parser = argparse.ArgumentParser(description=__doc__, epilog=(
        "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY or opt into existing app authentication with --operator. "
        "Requires Pillow with WebP support. Use --limit to convert a sample. "
        "An apply run only uploads new objects and calls the guarded link RPC."
    ))
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--operator", action="store_true", help="use existing VITE_* app credentials instead of a service-role key")
    parser.add_argument("--operator-env", type=Path, help="read the four app settings from this local dotenv file")
    parser.add_argument("--project-ref", choices=[PROJECT_REF], help="confirmation required for --apply")
    parser.add_argument("--company-id", choices=[COMPANY_ID], help="confirmation required for --apply")
    parser.add_argument("--brand-id", type=str, help="optional exact brand UUID in the Atelier company")
    parser.add_argument("--limit", type=int, help="process only the first N confirmed candidates")
    parser.add_argument("--workers", type=int, choices=range(1, 6), default=3, help="concurrent image work, default 3")
    parser.add_argument("--report", type=Path, help="write detailed JSON Lines to a new local file")
    args = parser.parse_args()
    if args.apply and (args.project_ref != PROJECT_REF or args.company_id != COMPANY_ID):
        parser.error("--apply requires the exact --project-ref and --company-id")
    if args.operator_env and not args.operator:
        parser.error("--operator-env requires --operator")
    if args.limit is not None and args.limit < 1:
        parser.error("--limit must be positive")
    if args.brand_id and not valid_uuid(args.brand_id):
        parser.error("--brand-id must be a canonical UUID")

    try:
        http = Http()
        if args.operator:
            url, publishable_key, email, password = operator_settings(args.operator_env)
            db = Atelier(http, url, publishable_key, OperatorSession(http, publishable_key, email, password))
        else:
            db = Atelier(http, os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_ROLE_KEY"))
        styles = db.read_styles(args.brand_id)
        inventory = clean_inventory(http.json("inventory", LIST_URL))
        candidates, skipped = build_plan(styles, inventory, args.brand_id)
        # Bucket metadata inspection uses the service role. The authenticated
        # route targets the same fixed bucket and relies on its migration RLS.
        if args.apply and not args.operator:
            db.require_private_bucket()

        # Open the report before uploads and flush each completed row so failed
        # links can be reviewed even if the process is interrupted.
        selected = candidates[:args.limit]
        status = Counter(row["status"] for row in skipped)
        planned_source_bytes = sum(candidate.source_bytes or 0 for candidate in candidates)
        summary = {"mode": "apply" if args.apply else "dry-run", "authentication": "operator" if args.operator else "service-role",
                   "workers": args.workers, "clean_files": len(inventory),
                   "selected_style_rows": len(candidates) + len(skipped), "candidates": len(candidates),
                   "candidate_formats": dict(Counter(candidate.source_key.rsplit(".", 1)[1] for candidate in candidates)),
                   "will_process": len(selected), "planned_source_bytes_known": planned_source_bytes,
                   "candidates_with_unknown_size": sum(candidate.source_bytes is None for candidate in candidates)}
        print(json.dumps({"plan": summary}, ensure_ascii=False), flush=True)
        original_bytes = webp_bytes = converted = failures = 0
        storage = Counter()
        report = args.report.open("x", encoding="utf-8") if args.report else None
        try:
            def emit(kind, value):
                if report:
                    print(json.dumps({kind: value}, ensure_ascii=False), file=report, flush=True)

            emit("plan", summary)
            for row in skipped:
                emit("item", row)
            for row in process_plan(http, db, selected, args.apply, args.workers):
                emit("item", row)
                status[row["status"]] += 1
                original_bytes += row.get("original_bytes", 0)
                webp_bytes += row.get("webp_bytes", 0)
                converted += "webp_bytes" in row
                failures += int(row.get("failure", False))
                if row.get("storage"):
                    storage[row["storage"]] += 1
                    if row["status"] not in ("linked", "already-linked"):
                        storage["link-unconfirmed-or-skipped"] += 1
                if row.get("failure") and report is None:
                    print(json.dumps({"item": row}, ensure_ascii=False), file=sys.stderr, flush=True)
            report_summary = {**summary, "converted": converted, "processed_original_bytes": original_bytes,
                              "processed_webp_bytes": webp_bytes, "failures": failures, "storage": dict(storage),
                              "status": dict(sorted(status.items()))}
            emit("summary", report_summary)
            print(json.dumps({"summary": report_summary}, ensure_ascii=False))
        finally:
            if report:
                report.close()
        return 1 if failures else 0
    except (MigrationFailure, OSError) as error:
        info = {"error": error.kind, "detail": error.detail} if isinstance(error, MigrationFailure) else {
            "error": "local-io", "detail": type(error).__name__,
        }
        print(json.dumps(info), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
