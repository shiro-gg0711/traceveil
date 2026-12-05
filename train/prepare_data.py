"""Validate agent training data and write train/eval splits. Standard library only.

Usage: python train/prepare_data.py [data/agent_sft.jsonl] [--out train/out] [--eval-every 5]
"""

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SPEC = json.loads((ROOT / "agent" / "agent.json").read_text(encoding="utf-8"))
REQUIRED = {t["function"]["name"]: set(t["function"]["parameters"].get("required", [])) for t in SPEC["tools"]}


def validate(record):
    """Returns a list of problems; an empty list means the record is usable."""
    messages = record.get("messages") if isinstance(record, dict) else None
    if not isinstance(messages, list) or not messages:
        return ["messages must be a non-empty list"]
    errors, pending = [], 0
    for i, m in enumerate(messages):
        role = m.get("role") if isinstance(m, dict) else None
        if role not in ("system", "user", "assistant", "tool"):
            errors.append(f"message {i}: unknown role")
            continue
        if role == "system" and i != 0:
            errors.append(f"message {i}: system must come first")
        if role == "tool":
            if pending == 0:
                errors.append(f"message {i}: tool result without a tool call")
            pending = max(pending - 1, 0)
        elif pending:
            errors.append(f"message {i}: missing tool result")
            pending = 0
        calls = m.get("tool_calls") or []
        if role == "assistant":
            for call in calls:
                fn = call.get("function", {}) if isinstance(call, dict) else {}
                args = fn.get("arguments")
                if fn.get("name") not in REQUIRED:
                    errors.append(f"message {i}: unknown tool")
                elif not isinstance(args, dict) or not REQUIRED[fn["name"]] <= args.keys():
                    errors.append(f"message {i}: arguments must be an object with the required keys")
            pending = len(calls)
            if not calls and not (isinstance(m.get("content"), str) and m["content"].strip()):
                errors.append(f"message {i}: assistant needs content or tool_calls")
        elif not isinstance(m.get("content"), str):
            errors.append(f"message {i}: content must be a string")
    first = 1 if messages[0].get("role") == "system" else 0
    if len(messages) <= first or messages[first].get("role") != "user":
        errors.append("the conversation must start with a user message")
    last = messages[-1]
    if last.get("role") != "assistant" or last.get("tool_calls"):
        errors.append("the conversation must end with an assistant answer")
    return errors


def with_spec(record):
    """Adds the shared system prompt and tool schemas, so training matches the agent at run time."""
    messages = record["messages"]
    if messages[0]["role"] != "system":
        messages = [{"role": "system", "content": SPEC["system"]}, *messages]
    return {"messages": messages, "tools": SPEC["tools"]}


def secret_lines(lines):
    """Line numbers where the TraceVeil engine detects a value; None when Node.js is unavailable."""
    node = shutil.which("node")
    if not node:
        return None
    script = (
        "import { redact } from './agent/redact.mjs';"
        "let s='';for await (const c of process.stdin) s+=c;"
        "console.log(JSON.stringify(JSON.parse(s).flatMap((l,i)=>redact(l).total?[i+1]:[])));"
    )
    done = subprocess.run(
        [node, "--input-type=module", "-e", script],
        input=json.dumps(lines),
        capture_output=True,
        text=True,
        encoding="utf-8",
        cwd=ROOT,
        check=False,
    )
    return json.loads(done.stdout) if done.returncode == 0 else None


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("data", nargs="?", default=str(ROOT / "data" / "agent_sft.jsonl"))
    parser.add_argument("--out", default=str(ROOT / "train" / "out"))
    parser.add_argument("--eval-every", type=int, default=5, help="every Nth record goes to eval (0: none)")
    args = parser.parse_args()

    try:
        lines = [line for line in Path(args.data).read_text(encoding="utf-8").splitlines() if line.strip()]
    except (OSError, UnicodeDecodeError):
        sys.exit("prepare_data: could not read the data file as UTF-8.")
    records, problems = [], 0
    for number, line in enumerate(lines, 1):
        try:
            record = json.loads(line)
        except json.JSONDecodeError:
            record, errors = None, ["not valid JSON"]
        else:
            errors = validate(record)
        for error in errors:  # Report positions only; never echo the data itself.
            print(f"line {number}: {error}", file=sys.stderr)
        problems += bool(errors)
        records.append(record)
    if problems or not records:
        sys.exit(f"prepare_data: {problems} invalid line(s); nothing written.")

    flagged = secret_lines(lines)
    if flagged is None:
        print("prepare_data: warning: Node.js not found; secret check skipped.", file=sys.stderr)
    elif flagged:
        print(
            f"prepare_data: warning: emails, IPs, or credentials on line(s) {flagged}. "
            "Confirm they are fictional (e.g. example.test); a model can memorize real ones.",
            file=sys.stderr,
        )

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    splits = {"train": [], "eval": []}
    for i, record in enumerate(records, 1):
        is_eval = args.eval_every > 0 and i % args.eval_every == 0
        splits["eval" if is_eval else "train"].append(with_spec(record))
    for name, rows in splits.items():
        with open(out / f"{name}.jsonl", "w", encoding="utf-8") as f:
            f.writelines(json.dumps(row, ensure_ascii=False) + "\n" for row in rows)
    print(f"prepare_data: {len(splits['train'])} train, {len(splits['eval'])} eval -> {out}")


if __name__ == "__main__":
    main()
