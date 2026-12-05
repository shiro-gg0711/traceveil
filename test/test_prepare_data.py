import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "train"))
from prepare_data import SPEC, secret_lines, validate, with_spec


def call(name, args):
    return {
        "role": "assistant",
        "content": "",
        "tool_calls": [{"type": "function", "function": {"name": name, "arguments": args}}],
    }


GOOD = {
    "messages": [
        {"role": "user", "content": "読んで"},
        call("read_file", {"path": "a.log"}),
        {"role": "tool", "name": "read_file", "content": "ok"},
        {"role": "assistant", "content": "完了"},
    ]
}


class ValidateTest(unittest.TestCase):
    def test_sample_data_is_valid(self):
        lines = (ROOT / "data" / "agent_sft.jsonl").read_text(encoding="utf-8").splitlines()
        self.assertGreaterEqual(len(lines), 20)
        for line in lines:
            self.assertEqual(validate(json.loads(line)), [])

    def test_good_record(self):
        self.assertEqual(validate(GOOD), [])

    def test_rejects_bad_records(self):
        bad = {
            "unknown role": [{"role": "bot", "content": "x"}],
            "unknown tool": [
                {"role": "user", "content": "x"},
                call("delete_all", {}),
                {"role": "tool", "content": "x"},
                {"role": "assistant", "content": "y"},
            ],
            "missing argument": [
                {"role": "user", "content": "x"},
                call("read_file", {}),
                {"role": "tool", "content": "x"},
                {"role": "assistant", "content": "y"},
            ],
            "string arguments": [
                {"role": "user", "content": "x"},
                call("read_file", '{"path": "a"}'),
                {"role": "tool", "content": "x"},
                {"role": "assistant", "content": "y"},
            ],
            "missing tool result": [
                {"role": "user", "content": "x"},
                call("list_files", {}),
                {"role": "assistant", "content": "y"},
            ],
            "orphan tool result": [
                {"role": "user", "content": "x"},
                {"role": "tool", "content": "x"},
                {"role": "assistant", "content": "y"},
            ],
            "ends with a call": [{"role": "user", "content": "x"}, call("list_files", {})],
            "starts with assistant": [{"role": "assistant", "content": "y"}],
            "empty answer": [{"role": "user", "content": "x"}, {"role": "assistant", "content": " "}],
        }
        for name, messages in bad.items():
            with self.subTest(name):
                self.assertNotEqual(validate({"messages": messages}), [])
        self.assertNotEqual(validate([]), [])

    def test_shared_system_prompt_and_tools_are_added(self):
        row = with_spec(GOOD)
        self.assertEqual(row["messages"][0], {"role": "system", "content": SPEC["system"]})
        self.assertEqual(row["tools"], SPEC["tools"])
        self.assertEqual(len(with_spec(row)["messages"]), len(row["messages"]))


class CommandTest(unittest.TestCase):
    def run_script(self, data, out):
        return subprocess.run(
            [sys.executable, "-I", str(ROOT / "train" / "prepare_data.py"), str(data), "--out", str(out)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )

    def test_splits_and_secret_warning(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "d.jsonl"
            rows = [GOOD] * 4 + [
                {"messages": [{"role": "user", "content": "token=fake-test-value"}, {"role": "assistant", "content": "ok"}]}
            ]
            data.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
            done = self.run_script(data, Path(tmp) / "out")
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertEqual(len((Path(tmp) / "out" / "train.jsonl").read_text(encoding="utf-8").splitlines()), 4)
            self.assertEqual(len((Path(tmp) / "out" / "eval.jsonl").read_text(encoding="utf-8").splitlines()), 1)
            if secret_lines(["x"]) is not None:
                self.assertIn("line(s) [5]", done.stderr)
            self.assertNotIn("fake-test-value", done.stderr + done.stdout)

    def test_invalid_data_writes_nothing_and_does_not_echo(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "d.jsonl"
            data.write_text(
                '{"messages": [{"role": "bot", "content": "private-value"}]}\nnot json private-value\n', encoding="utf-8"
            )
            done = self.run_script(data, Path(tmp) / "out")
            self.assertEqual(done.returncode, 1)
            self.assertIn("line 2: not valid JSON", done.stderr)
            self.assertNotIn("private-value", done.stderr)
            self.assertFalse((Path(tmp) / "out").exists())


if __name__ == "__main__":
    unittest.main()
