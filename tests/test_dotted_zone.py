"""Integration coverage for discovered zones with periods in their IDs."""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from tests.helpers import LiveServer, REPO_ROOT, login, request, write_config


class TestDottedZoneIntegration(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.zone_dir = self.root / "repos" / "fadeshed.github.io" / "work" / "exchange"
        self.zone_dir.mkdir(parents=True)
        self.zone_id = "fadeshed.github.io-work-exchange"
        self.config = write_config(
            self.root,
            zones=[{"id": "other", "directory": str(self.root / "other")}],
            groups=[{"name": "FadeShed", "pattern": ["^@fadeshed$"]}],
            auth_enabled=True,
            password="integration-password",
            extra=(
                '\n[[zone_collection]]\n'
                'id = "@fadeshed"\n'
                f'base_directory = {json.dumps(str(self.root / "repos"))}\n'
                'pattern = "^[^/]+/work/exchange$"\n'
                'max_depth = 3\n'
            ),
        )
        self.server = LiveServer(self.config)
        self.addCleanup(self.server.stop)
        self.cookie = login(self.server.port, "integration-password")

    def run_command(self, args, token, *, input_text=None):
        env = {**os.environ, "PYTHONPATH": str(REPO_ROOT), "PASTEBERTH_TOKEN": token}
        env.pop("PASTEBERTH_PASSWORD", None)
        return subprocess.run(
            [sys.executable, "-m", "PasteBerth.runtime", *args],
            input=input_text,
            capture_output=True,
            text=True,
            cwd=REPO_ROOT,
            env=env,
            timeout=60,
        )

    def test_discovery_bearer_cli_mcp_and_http_routes(self):
        status, _, body = request(
            self.server.port, "GET", "/api/zones?schema=items", cookie=self.cookie
        )
        self.assertEqual(status, 200, body)
        overview = json.loads(body)
        self.assertIn(self.zone_id, {zone["id"] for zone in overview["zones"]})
        group = next(group for group in overview["groups"] if group["name"] == "FadeShed")
        self.assertEqual(group["zone_ids"], [self.zone_id])

        token_request = {
            "label": "dotted zone test",
            "duration_seconds": 3600,
            "grants": [{
                "scope_type": "zone",
                "scope_value": self.zone_id,
                "permissions": ["L", "R", "W"],
                "allow_replace": False,
            }],
        }
        status, _, body = request(
            self.server.port,
            "POST",
            "/api/tokens",
            body=json.dumps(token_request).encode(),
            headers={"Content-Type": "application/json"},
            cookie=self.cookie,
        )
        self.assertEqual(status, 201, body)
        token = json.loads(body)["token"]
        auth = {"Authorization": f"Bearer {token}"}
        status, _, body = request(self.server.port, "GET", "/api/zones/other/items", headers=auth)
        self.assertEqual(status, 404, body)

        source = self.root / "cli.txt"
        source.write_text("from CLI", encoding="utf-8")
        server_url = f"http://127.0.0.1:{self.server.port}"
        cli = self.run_command(
            ["drop", "--config", str(self.config), "--server", server_url,
             "--zone", self.zone_id, str(source)],
            token,
        )
        self.assertEqual(cli.returncode, 0, cli.stderr)
        self.assertEqual((self.zone_dir / "cli.txt").read_text(), "from CLI")

        mcp_request = {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {
                "name": "drop",
                "arguments": {
                    "zone": self.zone_id,
                    "items": [{"filename": "mcp.txt", "content": "from MCP"}],
                },
            },
        }
        mcp = self.run_command(
            ["mcp", "--config", str(self.config), "--server", server_url],
            token,
            input_text=json.dumps(mcp_request) + "\n",
        )
        self.assertEqual(mcp.returncode, 0, mcp.stderr)
        response = json.loads(mcp.stdout)
        self.assertFalse(response["result"]["isError"], response)
        result = json.loads(response["result"]["content"][0]["text"])
        self.assertEqual(result["errors"], [])
        self.assertEqual((self.zone_dir / "mcp.txt").read_text(), "from MCP")

        status, _, body = request(
            self.server.port, "GET", f"/api/zones/{self.zone_id}/items", headers=auth
        )
        self.assertEqual(status, 200, body)
        items = {item["filename"]: item for item in json.loads(body)["items"]}
        self.assertEqual(set(items), {"cli.txt", "mcp.txt"})
        status, _, body = request(
            self.server.port, "GET", items["mcp.txt"]["content_url"], headers=auth
        )
        self.assertEqual((status, body), (200, b"from MCP"))


if __name__ == "__main__":
    unittest.main()
