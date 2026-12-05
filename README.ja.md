# TraceVeil Agent

Hugging Face のモデルを LoRA で追加学習し、Ollama で動かして、ファイルを調べるローカルAIエージェントとして使うためのツール一式です。
エージェント本体は外部依存なしの Node.js、学習は Python です。秘密情報の伏せ字化には TraceVeil 0.2.0 のエンジン（`agent/redact.mjs`）をそのまま使っています。

```
Hugging Face のモデル ─QLoRA─▶ LoRA ─merge─▶ 統合モデル ─GGUF化・量子化─▶ Ollama ─▶ agent/cli.mjs
```

| パス | 役割 |
| --- | --- |
| `agent/agent.json` | システムプロンプトとツール定義。エージェント・学習・評価で共通に使う |
| `agent/cli.mjs` ほか | エージェント本体（ツール: `list_files` / `read_file` / `redact_text`、読み取りのみ） |
| `data/agent_sft.jsonl` | 学習データ（架空のサンプル23件） |
| `train/` | データの検証・分割、QLoRA 学習、統合（設定は `train/config.yaml`） |
| `scripts/convert_gguf.sh` | llama.cpp で GGUF に変換し、量子化 |
| `models/Modelfile` | Ollama 用の設定（Qwen2.5 のツール呼び出し用テンプレート） |
| `eval/eval_tools.py` | ツール呼び出しの正答率を測る |

## 1. まず元のモデルのままエージェントを試す

[Ollama](https://ollama.com/) と Node.js 22 以上を用意します。

```sh
ollama pull qwen2.5:3b
node agent/cli.mjs --model qwen2.5:3b --root ./logs "app.log のエラーを要約して"
```

`--root` の外のファイルは読めません（シンボリックリンクも含む）。`--log run.json` を付けると、秘密情報を伏せた会話記録を新しいファイルに保存します。既存のファイルは上書きしません。LLM サーバーは既定で localhost だけに接続します（別ホストにつなぐときは `--allow-remote`）。終了コードは、成功が `0`、エラーが `2` です。

## 2. 学習データを用意する

`data/agent_sft.jsonl` に、1行1会話で書きます。形式は OpenAI 形式の `messages` で、`arguments` は JSON オブジェクトにします。

```sh
python train/prepare_data.py          # 検証して train/out/{train,eval}.jsonl を作る（5件に1件を評価用にする）
```

存在しないツール名、必須引数の欠け、ツールの結果がない呼び出しなどがあると、行番号を表示して何も書き出しません。メールアドレス・IP・認証情報らしき値があると警告します（Node.js が必要）。実在の値はモデルに記憶されるおそれがあるので、架空の値を使ってください。

## 3. 学習・統合・変換（GPU 付き PC または Google Colab で実行）

```sh
pip install -r train/requirements.txt
python train/train.py                 # train/out/lora に LoRA アダプタを保存
python train/merge.py                 # train/out/merged に統合したモデルを保存
LLAMA_CPP=~/llama.cpp scripts/convert_gguf.sh   # models/traceveil-agent-q4_k_m.gguf を作る
ollama create traceveil-agent -f models/Modelfile
node agent/cli.mjs "このフォルダに何がありますか？"
```

- 既定の元モデルは `Qwen/Qwen2.5-3B-Instruct`（Apache-2.0）です。CUDA 環境では 4bit（QLoRA）で読み込み、目安は 8GB 前後の GPU メモリです。
- ほかのモデルを使うときは、`train/config.yaml` の `base_model` を変えます。ライセンスを確認し、`models/Modelfile` の `TEMPLATE` もそのモデルの会話形式に合わせてください。
- `scripts/convert_gguf.sh` を動かすには、llama.cpp を clone して `pip install -r requirements.txt` と `cmake -B build && cmake --build build` を済ませておく必要があります。

## 4. 改造の効果を測る

```sh
python eval/eval_tools.py --model qwen2.5:3b
python eval/eval_tools.py --model traceveil-agent
```

評価用データの各会話について、最初のツール呼び出し（またはツールを使わずに答えるべきか）が正しいかを数えて、両モデルの正答率を比べます。

## テスト

```sh
npm test    # node --test と python -m unittest（実モデルやネットワークは使いません）
```

## 限界

- エージェントは既知の形式を伏せるだけで、すべての秘密情報を見つけるわけではありません。共有する前に結果を確認してください。
- サンプルデータ23件は動作確認用です。精度を上げるには、自分のタスクに合わせた会話を数百件ほど用意してください。
- 元の TraceVeil（ブラウザ版のログ伏せ字ツール）は `main` ブランチにあります。
