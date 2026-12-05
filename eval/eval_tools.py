"""Measure how often a model makes the expected first tool call. Standard library only.

Usage: python eval/eval_tools.py --model traceveil-agent [--data train/out/eval.jsonl]
Run it for the base model (e.g. qwen2.5:3b) and the fine-tuned one, then compare.
"""

import argparse
import json
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def case(record):
    """Messages up to the first assistant turn, and the expected first call (None: answer directly)."""
    messages = record["messages"]
    turn = next(i for i, m in enumerate(messages) if m["role"] == "assistant")
    calls = messages[turn].get("tool_calls") or []
    expected = {"name": calls[0]["function"]["name"], "arguments": calls[0]["function"]["arguments"]} if calls else None
    return messages[:turn], expected


def first_call(message):
    """Same fallback rules as agent/agent.mjs: native tool_calls, <tool_call> blocks, or one bare JSON object."""
    calls = message.get("tool_calls") or []
    if calls:
        fn = calls[0].get("function", {})
        args = fn.get("arguments")
        try:
            args = json.loads(args) if isinstance(args, str) else args
        except json.JSONDecodeError:
            pass
        return {"name": fn.get("name"), "arguments": args}
    content = (message.get("content") or "").strip()
    block = re.search(r"<tool_call>\s*([\s\S]*?)\s*</tool_call>", content)
    text = block.group(1) if block else content if content.startswith("{") and content.endswith("}") else None
    try:
        call = json.loads(text) if text else None
    except json.JSONDecodeError:
        return None
    return {"name": call["name"], "arguments": call.get("arguments", {})} if isinstance(call, dict) and "name" in call else None


def score(expected, actual):
    """(right tool or rightly no tool, exact arguments too)."""
    if expected is None or actual is None:
        return expected is actual, expected is actual
    same_tool = expected["name"] == actual["name"]
    return same_tool, same_tool and expected["arguments"] == actual["arguments"]


def ask(base_url, model, messages, tools, timeout):
    body = json.dumps({"model": model, "messages": messages, "tools": tools, "stream": False, "temperature": 0}).encode()
    request = urllib.request.Request(base_url.rstrip("/") + "/v1/chat/completions", body, {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.load(response)["choices"][0]["message"]


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--model", required=True)
    parser.add_argument("--data", default=str(ROOT / "train" / "out" / "eval.jsonl"))
    parser.add_argument("--base-url", default="http://127.0.0.1:11434")
    parser.add_argument("--timeout", type=float, default=120)
    args = parser.parse_args()

    try:
        rows = [json.loads(line) for line in Path(args.data).read_text(encoding="utf-8").splitlines() if line.strip()]
    except (OSError, ValueError):
        sys.exit("eval_tools: could not read the data. Run train/prepare_data.py first.")
    tool_ok = args_ok = 0
    for number, row in enumerate(rows, 1):
        messages, expected = case(row)
        try:
            actual = first_call(ask(args.base_url, args.model, messages, row["tools"], args.timeout))
        except (urllib.error.URLError, TimeoutError, OSError, ValueError, KeyError, IndexError) as error:
            sys.exit(f"eval_tools: request failed ({type(error).__name__}). Is Ollama running and the model created?")
        right_tool, right_args = score(expected, actual)
        tool_ok += right_tool
        args_ok += right_args
        print(f"case {number}: tool {'ok' if right_tool else 'NG'}, arguments {'ok' if right_args else 'NG'}")
    total = len(rows) or 1
    print(
        f"{args.model}: tool {tool_ok}/{len(rows)} ({tool_ok / total:.0%}), arguments {args_ok}/{len(rows)} ({args_ok / total:.0%})"
    )


if __name__ == "__main__":
    main()
