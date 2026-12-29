import importlib.util
import json
import os
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(importlib.util.find_spec("google") and importlib.util.find_spec("google.auth")
                     and importlib.util.find_spec("requests"), "Install requirements-google.txt")
class GoogleLoginTests(unittest.TestCase):
    def setUp(self):
        settings = patch.dict(os.environ, STOCKSCOPE_GOOGLE_EMAIL="owner@gmail.com",
                              STOCKSCOPE_GOOGLE_CLIENT_ID="test-client", STOCKSCOPE_GOOGLE_USER="owner")
        settings.start()
        self.addCleanup(settings.stop)
        spec = importlib.util.spec_from_file_location("server", ROOT / "scripts/job_server.py")
        self.app = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.app)
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(self.app.database, "DATABASE", Path(directory) / "test.db"))
        self.app.database.initialize_database("owner", "test-password-123")
        self.verify = self.enterContext(patch.object(self.app.id_token, "verify_oauth2_token"))
        self.verify.return_value = {"email": "owner@gmail.com", "email_verified": True}
        server = self.app.ThreadingHTTPServer(("127.0.0.1", 0), self.app.JobHandler)
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        self.client = HTTPConnection(*server.server_address, timeout=3)
        self.addCleanup(self.client.close)

    def login(self, header=True):
        headers = {"X-StockScope-Login": "google"} if header else {}
        self.client.request("POST", "/api/auth/google", '{"credential":"token"}', headers)
        response = self.client.getresponse()
        response.read()
        return response

    def test_session(self):
        response = self.login()
        self.assertEqual(response.status, 200)
        self.assertEqual(self.verify.call_args.args[2], "test-client")
        cookie = response.getheader("Set-Cookie").split(";")[0]
        self.client.request("GET", "/api/auth/session", headers={"Cookie": cookie})
        self.assertEqual(json.load(self.client.getresponse())["user"]["username"], "owner")

    def test_rejected_accounts(self):
        self.assertEqual(self.login(False).status, 403)
        self.verify.assert_not_called()
        for email, verified in [("other@gmail.com", True), ("owner@gmail.com", False)]:
            self.verify.return_value = {"email": email, "email_verified": verified}
            self.assertEqual(self.login().status, 401)
        self.verify.side_effect = ValueError("invalid token")
        self.assertEqual(self.login().status, 401)
        self.verify.side_effect = self.app.TransportError("offline")
        self.assertEqual(self.login().status, 503)

    def test_missing_user_and_disabled_login(self):
        os.environ["STOCKSCOPE_GOOGLE_USER"] = "missing"
        self.assertEqual(self.login().status, 401)
        self.app.GOOGLE_ENABLED = False
        self.assertEqual(self.login().status, 403)
