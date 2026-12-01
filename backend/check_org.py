import os
from pathlib import Path
from dotenv import load_dotenv
import groq

load_dotenv(Path(__file__).parent / ".env")

keys = {
    "KEY_1": os.getenv("GROQ_API_KEY_1"),
    "KEY_2": os.getenv("GROQ_API_KEY_2"),
    "KEY_3": os.getenv("GROQ_API_KEY_3"),
    "KEY": os.getenv("GROQ_API_KEY"),
}

for name, k in keys.items():
    if not k:
        continue
    client = groq.Groq(api_key=k)
    try:
        res = client.chat.completions.with_raw_response.create(
            model=os.getenv("GROQ_MODEL", "openai/gpt-oss-20b"),
            messages=[{"role": "user", "content": "1"}],
            max_tokens=1,
        )
        print(f"=== {name} ({k[:6]}...{k[-4:]}) ===")
        for h, v in res.headers.items():
            if any(term in h.lower() for term in ["org", "ratelimit", "project"]):
                print(f"  {h}: {v}")
    except Exception as e:
        print(f"=== {name} ERROR: {e} ===")
