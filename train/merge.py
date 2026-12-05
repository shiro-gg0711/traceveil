"""Merge the trained LoRA adapter into the base model, for GGUF conversion.

Usage: python train/merge.py [--config train/config.yaml]
"""

import argparse
from pathlib import Path

import torch
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer

from train import ROOT, load_config


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--config", default=str(ROOT / "train" / "config.yaml"))
    config = load_config(parser.parse_args().config)
    if not (Path(config["adapter_dir"]) / "adapter_config.json").exists():
        raise SystemExit("merge: no adapter found. Run train/train.py first.")

    # Merge in full precision weights, never into a 4-bit model.
    dtype = torch.float16 if torch.cuda.is_available() else torch.float32
    base = AutoModelForCausalLM.from_pretrained(config["base_model"], dtype=dtype)
    model = PeftModel.from_pretrained(base, config["adapter_dir"]).merge_and_unload()
    model.save_pretrained(config["merged_dir"])
    AutoTokenizer.from_pretrained(config["adapter_dir"]).save_pretrained(config["merged_dir"])
    print(f"merge: merged model saved to {config['merged_dir']}")


if __name__ == "__main__":
    main()
