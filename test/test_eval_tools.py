import json
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "eval"))
from eval_tools import case, first_call, score

CALL = {
    "role": "assistant",
    "content": "",
    "tool_calls": [{"type": "function", "function": {"name": "read_file", "arguments": {"path": "a.log"}}}],
}
RECORD = {
    "messages": [
        {"role": "system", "content": "s"},
        {"role": "user", "content": "u"},
        CALL,
        {"role": "tool", "content": "x"},
        {"role": "assistant", "content": "done"},
    ],
    "tools": [],
}


class EvalTest(unittest.TestCase):
    def test_case_stops_before_the_first_assistant_turn(self):
        messages, expected = case(RECORD)
        self.assertEqual([m["role"] for m in messages], ["system", "user"])
        self.assertEqual(expected, {"name": "read_file", "arguments": {"path": "a.log"}})
        self.assertIsNone(case({"messages": [{"role": "user", "content": "u"}, {"role": "assistant", "content": "a"}]})[1])

    def test_first_call_formats(self):
        expected = {"name": "read_file", "arguments": {"path": "a.log"}}
        native = {"tool_calls": [{"function": {"name": "read_file", "arguments": '{"path": "a.log"}'}}]}
        self.assertEqual(first_call(native), expected)
        self.assertEqual(
            first_call({"content": '<tool_call>\n{"name": "read_file", "arguments": {"path": "a.log"}}\n</tool_call>'}), expected
        )
        self.assertEqual(first_call({"content": '{"name": "read_file", "arguments": {"path": "a.log"}}'}), expected)
        for content in ("答えです", "<tool_call>{bad</tool_call>", '{"answer": 1}', None):
            self.assertIsNone(first_call({"content": content}))

    def test_score(self):
        call = {"name": "read_file", "arguments": {"path": "a"}}
        self.assertEqual(score(call, call), (True, True))
        self.assertEqual(score(call, {"name": "read_file", "arguments": {"path": "b"}}), (True, False))
        self.assertEqual(score(call, None), (False, False))
        self.assertEqual(score(None, call), (False, False))
        self.assertEqual(score(None, None), (True, True))

    def test_command_against_a_fake_server(self):
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                self.rfile.read(int(self.headers["Content-Length"]))
                body = json.dumps(
                    {
                        "choices": [
                            {
                                "message": {
                                    "content": '<tool_call>{"name": "read_file", "arguments": {"path": "a.log"}}</tool_call>'
                                }
                            }
                        ]
                    }
                )
                self.send_response(200)
                self.end_headers()
                self.wfile.write(body.encode())

            def log_message(self, *args):
                pass

        server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                data = Path(tmp) / "eval.jsonl"
                data.write_text(json.dumps(RECORD) + "\n", encoding="utf-8")
                command = [sys.executable, "-I", str(ROOT / "eval" / "eval_tools.py"), "--model", "m", "--data", str(data)]
                done = subprocess.run(
                    [*command, "--base-url", f"http://127.0.0.1:{server.server_port}"],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(done.returncode, 0, done.stderr)
                self.assertIn("m: tool 1/1 (100%), arguments 1/1 (100%)", done.stdout)
                down = subprocess.run([*command, "--base-url", "http://127.0.0.1:9"], capture_output=True, text=True, check=False)
                self.assertEqual(down.returncode, 1)
                self.assertIn("request failed", down.stderr)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
