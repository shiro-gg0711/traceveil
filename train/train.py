"""Fine-tune the base model with (Q)LoRA on the prepared agent data.

Usage: python train/train.py [--config train/config.yaml]
Run train/prepare_data.py first. A CUDA GPU is strongly recommended.
"""

import argparse
import json
from pathlib import Path

import torch
import yaml
from datasets import Dataset
from peft import LoraConfig
from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig
from trl import SFTConfig, SFTTrainer

ROOT = Path(__file__).resolve().parent.parent


def load_config(path):
    config = yaml.safe_load(Path(path).read_text(encoding="utf-8"))
    for key in ("data_dir", "adapter_dir", "merged_dir"):
        config[key] = str(ROOT / config[key])
    return config


def load_split(tokenizer, path):
    """Renders each conversation with the model's own chat template, tools included."""
    if not path.exists():
        return None
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    texts = [tokenizer.apply_chat_template(row["messages"], tools=row["tools"], tokenize=False) for row in rows]
    return Dataset.from_dict({"text": texts}) if texts else None


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--config", default=str(ROOT / "train" / "config.yaml"))
    config = load_config(parser.parse_args().config)

    tokenizer = AutoTokenizer.from_pretrained(config["base_model"])
    train_data = load_split(tokenizer, Path(config["data_dir"]) / "train.jsonl")
    if train_data is None:
        raise SystemExit("train: no training data. Run train/prepare_data.py first.")
    eval_data = load_split(tokenizer, Path(config["data_dir"]) / "eval.jsonl")

    cuda = torch.cuda.is_available()
    bf16 = cuda and torch.cuda.is_bf16_supported()
    quantization = (
        BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_use_double_quant=True,
            bnb_4bit_compute_dtype=torch.bfloat16 if bf16 else torch.float16,
        )
        if cuda and config["load_in_4bit"]
        else None
    )
    if not cuda:
        print("train: no CUDA GPU found; training on CPU in float32 (slow, for smoke tests only).")
    model = AutoModelForCausalLM.from_pretrained(
        config["base_model"],
        quantization_config=quantization,
        dtype=torch.bfloat16 if bf16 else torch.float16 if cuda else torch.float32,
    )

    lora = config["lora"]
    trainer = SFTTrainer(
        model=model,
        processing_class=tokenizer,
        train_dataset=train_data,
        eval_dataset=eval_data,
        peft_config=LoraConfig(
            r=lora["r"],
            lora_alpha=lora["alpha"],
            lora_dropout=lora["dropout"],
            target_modules=lora["target_modules"],
            task_type="CAUSAL_LM",
        ),
        args=SFTConfig(
            output_dir=config["adapter_dir"],
            dataset_text_field="text",
            max_length=config["max_length"],
            num_train_epochs=config["epochs"],
            learning_rate=config["learning_rate"],
            per_device_train_batch_size=config["batch_size"],
            gradient_accumulation_steps=config["grad_accum"],
            gradient_checkpointing=cuda,
            bf16=bf16,
            fp16=cuda and not bf16,
            logging_steps=5,
            eval_strategy="epoch" if eval_data is not None else "no",
            save_strategy="no",
            report_to="none",
        ),
    )
    trainer.train()
    trainer.save_model(config["adapter_dir"])
    tokenizer.save_pretrained(config["adapter_dir"])
    print(f"train: adapter saved to {config['adapter_dir']}")


if __name__ == "__main__":
    main()
