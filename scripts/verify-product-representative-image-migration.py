"""Offline verification for the product representative image migration."""

from io import BytesIO
from importlib.util import module_from_spec, spec_from_file_location
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier, Lock
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from PIL import Image


spec = spec_from_file_location("representative_migration", Path(__file__).with_name(
    "migrate-product-representative-images.py"))
migration = module_from_spec(spec)
spec.loader.exec_module(migration)

BRAND_A = "00000000-0000-4000-8000-000000000011"
BRAND_B = "00000000-0000-4000-8000-000000000012"
SOURCE = "Prod_Images/Clean/M0001.png"
STYLE = migration.Style("00000000-0000-4000-8000-000000000021", BRAND_A, "M0001", {})


def image_bytes(format, mode, size, color, **kwargs):
    content = BytesIO()
    Image.new(mode, size, color).save(content, format=format, **kwargs)
    return content.getvalue()


class MockHttp:
    def __init__(self, responses):
        self.responses = iter(responses)
        self.calls = []

    def request(self, stage, url, **kwargs):
        self.calls.append((stage, url, kwargs))
        result = next(self.responses)
        if isinstance(result, Exception):
            raise result
        return result

    def json(self, *args, **kwargs):
        return self.request(*args, **kwargs)


class MigrationTest(unittest.TestCase):
    def test_inventory_filters_folder_case_urls_and_preference(self):
        inventory = migration.clean_inventory({"items": [
            {"key": SOURCE, "size": 999, "url": "https://outside.invalid/anything"},
            {"key": "Prod_Images/Clean/M0001.jpg", "size": 1000},
            {"key": "Prod_Images/Clean/m0002.jpg"},
            {"key": "Prod_Images/Clean/nested/M0002.jpg"},
            {"key": "Prod_Images/M_code/M0001.jpg"},
        ]})
        self.assertEqual(len(inventory), 3)
        source = migration.source_url(SOURCE)
        self.assertEqual(source, "https://cdn2.auchee.com/Prod_Images/Clean/M0001.png")
        found, _ = migration.build_plan([STYLE], inventory)
        self.assertEqual(found[0].source_key, "Prod_Images/Clean/M0001.jpg")
        explicit = migration.Style(STYLE.id, BRAND_A, "m0001", {"imageUrl": source})
        found, _ = migration.build_plan([explicit], inventory)
        self.assertEqual(found[0].source_key, SOURCE)
        found, skipped = migration.build_plan([migration.Style(STYLE.id, BRAND_A, "M0002", {})], inventory)
        self.assertEqual(found, [])
        self.assertEqual(skipped[0]["status"], "source-not-listed")
        with self.assertRaisesRegex(migration.MigrationFailure, "inventory-incomplete"):
            migration.clean_inventory({"items": [], "truncated": True})

    def test_ambiguous_brand_and_existing_or_unverified_source(self):
        other = migration.Style("00000000-0000-4000-8000-000000000022", BRAND_B, "m0001", {})
        found, skipped = migration.build_plan([STYLE, other], {SOURCE: 42}, BRAND_A)
        self.assertEqual(found, [])
        self.assertEqual(skipped[0]["status"], "ambiguous-style-no")
        for values, reason in [
            ({"productImagePath": "validated elsewhere"}, "has-representative-image"),
            ({"imageUrl": "https://outside.invalid/secret"}, "explicit-source-unverified"),
        ]:
            found, skipped = migration.build_plan([migration.Style(STYLE.id, BRAND_A, "M0001", values)], {SOURCE: 42})
            self.assertEqual(found, [])
            self.assertEqual(skipped[0]["status"], reason)
            self.assertNotIn("imageUrl", skipped[0])

    def test_orientation_bounded_dimensions_alpha_and_stable_bytes(self):
        exif = Image.Exif()
        exif[274] = 6
        jpeg = image_bytes("JPEG", "RGB", (1000, 500), "white", exif=exif)
        encoded, dimensions = migration.encode_webp(jpeg)
        self.assertEqual(dimensions, (320, 640))
        self.assertEqual(migration.encode_webp(jpeg)[0], encoded)
        with Image.open(BytesIO(encoded)) as image:
            self.assertEqual(image.format, "WEBP")
            self.assertNotIn(274, image.getexif())
        png = image_bytes("PNG", "RGBA", (120, 60), (0, 0, 150, 123))
        webp, dimensions = migration.encode_webp(png)
        self.assertEqual(dimensions, (120, 60))
        with Image.open(BytesIO(webp)) as image:
            self.assertEqual(image.getpixel((0, 0))[3], 123)

    def test_no_writes_on_dry_run_or_failed_download_and_conversion(self):
        png = image_bytes("PNG", "RGB", (20, 10), "navy")
        for response, expected, apply in [
            (png, "dry-run", False),
            (b"not an image", "conversion-failed", True),
            (migration.MigrationFailure("download-http-403", 403), "download-http-403", True),
            (migration.MigrationFailure("download-http-404", 404), "download-http-404", True),
            (migration.MigrationFailure("download-redirect", 301), "download-redirect", True),
        ]:
            http = MockHttp([response])
            db = migration.Atelier(http, migration.SUPABASE_ORIGIN, "fixture-only")
            row = migration.process_candidate(http, db, migration.Candidate(STYLE, SOURCE, len(png)), apply)
            self.assertEqual(row["status"], expected)
            self.assertEqual([call[0] for call in http.calls], ["download"])
            self.assertFalse(http.calls[0][2].get("headers"))

    def test_upload_verification_precedes_guarded_link_and_conflict_reuse(self):
        png = image_bytes("PNG", "RGB", (10, 10), "white")
        webp, _ = migration.encode_webp(png)
        digest = hashlib.sha256(webp).hexdigest()
        path = f"{migration.COMPANY_ID}/style/{BRAND_A}/{STYLE.id}/{digest}.webp"
        candidate = migration.Candidate(STYLE, SOURCE, len(png))
        for responses, expected, stages in [
            ([{"Key": f"{migration.BUCKET}/{path}"}, "linked"], "linked", ["upload", "link"]),
            ([migration.MigrationFailure("upload-http-409", 409), webp, "already-linked"],
             "already-linked", ["upload", "verify-existing", "link"]),
            ([migration.MigrationFailure("upload-http-400", 400), b"mismatch"],
             "existing-object-mismatch", ["upload", "verify-existing"]),
            ([{"Key": "unexpected"}], "upload-unconfirmed", ["upload"]),
            ([migration.MigrationFailure("upload-http-403", 403)], "upload-http-403", ["upload"]),
            ([{"Key": f"{migration.BUCKET}/{path}"}, "has-representative-image"],
             "has-representative-image", ["upload", "link"]),
            ([{"Key": f"{migration.BUCKET}/{path}"}, migration.MigrationFailure("link-http-500", 500)],
             "link-http-500", ["upload", "link"]),
        ]:
            http = MockHttp([png, *responses])
            db = migration.Atelier(http, migration.SUPABASE_ORIGIN, "fixture-only")
            row = migration.process_candidate(http, db, candidate, True)
            self.assertEqual(row["status"], expected)
            self.assertEqual(row["object_path"], path)
            self.assertEqual([call[0] for call in http.calls], ["download", *stages])
            self.assertEqual(http.calls[1][2]["headers"]["x-upsert"], "false")
            if stages[-1] == "link":
                self.assertEqual(json.loads(http.calls[-1][2]["body"]), {
                    "p_brand_id": BRAND_A, "p_style_id": STYLE.id,
                    "p_expected_style_no": "M0001", "p_path": path,
                })

    def test_company_validation_and_keyset_pagination(self):
        local = {"id": BRAND_A, "company_id": migration.COMPANY_ID}
        row = {"id": STYLE.id, "brand_id": BRAND_A, "style_no": STYLE.style_no, "image_url": None, "image_path": None}
        with self.assertRaises(migration.MigrationFailure):
            migration.Atelier(MockHttp([]), "https://elsewhere.supabase.co", "fixture-only")
        http = MockHttp([[local], [], [row], []])
        db = migration.Atelier(http, migration.SUPABASE_ORIGIN, "sb_secret_fixture_only")
        self.assertEqual(db.read_styles(BRAND_A), [STYLE])
        self.assertEqual(parse_qs(urlsplit(http.calls[0][1]).query)["company_id"], [f"eq.{migration.COMPANY_ID}"])
        self.assertEqual(parse_qs(urlsplit(http.calls[-1][1]).query)["id"], [f"gt.{STYLE.id}"])
        self.assertNotIn("Authorization", http.calls[0][2]["headers"])
        db = migration.Atelier(MockHttp([[{"id": BRAND_B, "company_id": BRAND_B}], []]),
                               migration.SUPABASE_ORIGIN, "fixture-only")
        with self.assertRaisesRegex(migration.MigrationFailure, "db-company-or-brand-scope-unverified"):
            db.read_styles(None)

    def test_operator_reads_only_selected_local_settings_and_renews_in_memory(self):
        key = "sb_publishable_fixture_only"
        email = "operator@example.invalid"
        password = "literal#password$with-space "
        with TemporaryDirectory() as directory, patch.dict(migration.os.environ, {}, clear=True):
            config = Path(directory) / ".env.fixture"
            config.write_text(
                f'VITE_SUPABASE_URL={migration.SUPABASE_ORIGIN}\n'
                f'export VITE_SUPABASE_PUBLISHABLE_KEY="{key}"\n'
                f'VITE_DEV_LOGIN_EMAIL={email} # inline comment\n'
                f"VITE_DEV_LOGIN_PASSWORD='{password}'\nUNRELATED='badly quoted\n",
                encoding="utf-8",
            )
            url, actual_key, actual_email, actual_password = migration.operator_settings(config)
        self.assertEqual((url, actual_key, actual_email, actual_password),
                         (migration.SUPABASE_ORIGIN, key, email, password))
        http = MockHttp([
            {"access_token": "test-access-one", "expires_in": 120},
            {"access_token": "test-access-two", "expires_in": 120},
        ])
        instant = [0.0]
        operator = migration.OperatorSession(http, key, email, password, now=lambda: instant[0])
        db = migration.Atelier(http, url, key, operator)
        self.assertEqual(db.headers, {"apikey": key, "Authorization": "Bearer test-access-one"})
        self.assertEqual(db.headers["Authorization"], "Bearer test-access-one")
        self.assertEqual(len(http.calls), 1)
        instant[0] = 61.0
        self.assertEqual(db.headers["Authorization"], "Bearer test-access-two")
        for stage, destination, params in http.calls:
            self.assertEqual(stage, "operator-auth")
            self.assertEqual(destination, f"{migration.SUPABASE_ORIGIN}/auth/v1/token?grant_type=password")
            self.assertEqual(json.loads(params["body"]), {"email": email, "password": password})
            self.assertEqual(params["headers"]["apikey"], key)
            self.assertNotIn("Authorization", params["headers"])

    def test_worker_limit_and_report_order(self):
        arrived = Barrier(3, timeout=5)
        mutex = Lock()
        active = max_active = 0

        def fake_work(http, db, candidate, apply):
            nonlocal active, max_active
            with mutex:
                active += 1
                max_active = max(active, max_active)
            if candidate < 3:
                arrived.wait()
            with mutex:
                active -= 1
            return candidate

        with patch.object(migration, "process_candidate", fake_work):
            outcomes = list(migration.process_plan(None, None, list(range(4)), False, 3))
        self.assertEqual(outcomes, list(range(4)))
        self.assertEqual(max_active, 3)

    def test_operator_scope_must_match_company_brand_listing(self):
        brand = {"id": BRAND_A, "company_id": migration.COMPANY_ID}
        for access in (
            {"operator": True, "brandDomains": {BRAND_B: []}},
            {"operator": False, "brandDomains": {BRAND_A: []}},
            {"operator": True, "brandDomains": {BRAND_A: [], BRAND_B: []}},
        ):
            http = MockHttp([{"access_token": "fixture", "expires_in": 3600}, [brand], [], access])
            session = migration.OperatorSession(http, "fixture-key", "user@example.invalid", "fixture-secret")
            db = migration.Atelier(http, migration.SUPABASE_ORIGIN, "fixture-key", session)
            with self.assertRaisesRegex(migration.MigrationFailure, "operator-access-unverified"):
                db.read_styles(BRAND_A)
            self.assertEqual(http.calls[-1][0], "operator-access")


if __name__ == "__main__":
    unittest.main()
