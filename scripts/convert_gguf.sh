#!/usr/bin/env bash
# Convert the merged model to GGUF and quantize it for Ollama / llama.cpp.
# Usage: LLAMA_CPP=~/llama.cpp scripts/convert_gguf.sh [merged_dir] [out_dir] [quant]
# Needs a llama.cpp checkout with its Python requirements installed and llama-quantize built.
set -euo pipefail

merged=${1:-train/out/merged}
out=${2:-models}
quant=${3:-Q4_K_M}
llama=${LLAMA_CPP:?Set LLAMA_CPP to your llama.cpp checkout.}

[ -f "$merged/config.json" ] || { echo "convert_gguf: no merged model; run train/merge.py first." >&2; exit 2; }
[ -f "$llama/convert_hf_to_gguf.py" ] || { echo "convert_gguf: convert_hf_to_gguf.py not found in LLAMA_CPP." >&2; exit 2; }
quantize=$(command -v llama-quantize || true)
for candidate in "$llama/build/bin/llama-quantize" "$llama/llama-quantize"; do
  if [ -z "$quantize" ] && [ -x "$candidate" ]; then quantize=$candidate; fi
done
[ -n "$quantize" ] || { echo "convert_gguf: build llama-quantize first (cmake -B build && cmake --build build)." >&2; exit 2; }

mkdir -p "$out"
f16="$out/traceveil-agent-f16.gguf"
final="$out/traceveil-agent-$(echo "$quant" | tr '[:upper:]' '[:lower:]').gguf"
python "$llama/convert_hf_to_gguf.py" "$merged" --outtype f16 --outfile "$f16"
"$quantize" "$f16" "$final" "$quant"
rm -f "$f16"
echo "convert_gguf: wrote $final"
