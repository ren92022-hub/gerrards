"""Open Agent Skills (`SKILL.md`) discovery, parsing, toggling & custom import runtime for Gerrard's.

Compatible with the portable `SKILL.md` folder specification used across modern AI agents
(including `janestreet/agent_skills`, Claude Code, Antigravity, and Cursor).
"""

from __future__ import annotations

import json
import os
import re
import shutil
import sys
from typing import Any, Dict, List, Optional, Tuple

import broker_adapter

SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,63}$")


def resolve_builtin_skills_dir() -> str:
    """Locate bundled `skills/` directory across PyInstaller desktop apps and source checkouts."""
    override = os.environ.get("GERRARDS_SKILLS_DIR")
    if override and os.path.isdir(override):
        return os.path.abspath(override)
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        cand = os.path.join(meipass, "skills")
        if os.path.isdir(cand):
            return os.path.abspath(cand)
    backend_dir = os.path.dirname(os.path.abspath(__file__))
    return os.path.abspath(os.path.join(os.path.dirname(backend_dir), "skills"))


def resolve_custom_skills_dir() -> str:
    """Resolve user-writable custom skills directory for imported third-party SKILL.md folders."""
    override = os.environ.get("GERRARDS_CUSTOM_SKILLS_DIR")
    if override:
        os.makedirs(override, exist_ok=True)
        return os.path.abspath(override)

    if getattr(sys, "frozen", False):
        if sys.platform == "darwin":
            base = os.path.join(os.path.expanduser("~"), "Library", "Application Support", "Gerrards", "custom_skills")
        elif sys.platform == "win32":
            appdata = os.environ.get("APPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Roaming")
            base = os.path.join(appdata, "Gerrards", "custom_skills")
        else:
            xdg = os.environ.get("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share")
            base = os.path.join(xdg, "gerrards", "custom_skills")
    else:
        backend_dir = os.path.dirname(os.path.abspath(__file__))
        base = os.path.join(backend_dir, "custom_skills")

    os.makedirs(base, exist_ok=True)
    return os.path.abspath(base)


def parse_skill_markdown(raw_text: str, fallback_name: str = "unnamed-skill") -> Tuple[Dict[str, Any], str]:
    """Parse YAML frontmatter + Markdown body from a standard SKILL.md without external YAML deps."""
    text = raw_text.replace("\r\n", "\n").lstrip("\ufeff")
    meta: Dict[str, Any] = {}
    body = text

    if text.startswith("---\n"):
        end_idx = text.find("\n---", 4)
        if end_idx != -1:
            fm_block = text[4:end_idx]
            body = text[end_idx + 4 :].lstrip("\n")
            cur_key: Optional[str] = None
            cur_val_lines: List[str] = []

            def _commit() -> None:
                nonlocal cur_key, cur_val_lines
                if not cur_key:
                    return
                joined = "\n".join(cur_val_lines).strip()
                if joined.startswith("[") and joined.endswith("]"):
                    try:
                        meta[cur_key] = json.loads(joined.replace("'", '"'))
                    except Exception:
                        meta[cur_key] = [
                            item.strip().strip('"').strip("'")
                            for item in joined[1:-1].split(",")
                            if item.strip()
                        ]
                elif (joined.startswith('"') and joined.endswith('"')) or (
                    joined.startswith("'") and joined.endswith("'")
                ):
                    meta[cur_key] = joined[1:-1]
                else:
                    meta[cur_key] = joined
                cur_key = None
                cur_val_lines = []

            for line in fm_block.split("\n"):
                if not line.strip() or line.lstrip().startswith("#"):
                    continue
                if not line.startswith(" ") and not line.startswith("\t") and ":" in line:
                    _commit()
                    k, v = line.split(":", 1)
                    cur_key = k.strip()
                    v_s = v.strip()
                    if v_s in ("|", ">", "|-", ">-"):
                        cur_val_lines = []
                    else:
                        cur_val_lines = [v_s]
                elif cur_key is not None:
                    cur_val_lines.append(line.strip())
            _commit()

    name = str(meta.get("name") or fallback_name).strip()
    description = str(meta.get("description") or "").strip()
    category = str(meta.get("category") or "custom").strip().lower()
    tools = meta.get("tools")
    if not isinstance(tools, list):
        tools = []
    else:
        tools = [str(x).strip() for x in tools if str(x).strip()]

    normalized_meta = {
        "name": name,
        "description": description,
        "category": category,
        "tools": tools,
        "version": str(meta.get("version") or "1.0.0"),
        "attribution": str(meta.get("attribution") or ""),
    }
    return normalized_meta, body.strip()


def _scan_dir(root_dir: str, source: str, disabled_set: set[str]) -> List[Dict[str, Any]]:
    found: List[Dict[str, Any]] = []
    if not os.path.isdir(root_dir):
        return found
    for entry in sorted(os.listdir(root_dir)):
        skill_dir = os.path.join(root_dir, entry)
        skill_file = os.path.join(skill_dir, "SKILL.md")
        if not os.path.isdir(skill_dir) or not os.path.isfile(skill_file):
            continue
        try:
            with open(skill_file, "r", encoding="utf-8") as fh:
                raw = fh.read()
        except Exception:
            continue
        meta, body = parse_skill_markdown(raw, fallback_name=entry)
        skill_id = entry.lower().strip()
        found.append(
            {
                "id": skill_id,
                "name": meta["name"],
                "description": meta["description"],
                "category": meta["category"],
                "tools": meta["tools"],
                "version": meta["version"],
                "attribution": meta["attribution"],
                "source": source,  # "builtin" | "custom"
                "enabled": skill_id not in disabled_set,
                "path": skill_file,
                "raw_markdown": raw,
                "body": body,
            }
        )
    return found


def list_skills(include_body: bool = False) -> List[Dict[str, Any]]:
    disabled = set(broker_adapter.get_disabled_skills())
    builtin = _scan_dir(resolve_builtin_skills_dir(), "builtin", disabled)
    custom = _scan_dir(resolve_custom_skills_dir(), "custom", disabled)

    # Custom skills override built-in skills of the same slug if desired
    by_id: Dict[str, Dict[str, Any]] = {}
    for s in builtin:
        by_id[s["id"]] = s
    for s in custom:
        by_id[s["id"]] = s

    results: List[Dict[str, Any]] = []
    for s in sorted(by_id.values(), key=lambda x: (0 if x["source"] == "builtin" else 1, x["id"])):
        item = {
            "id": s["id"],
            "name": s["name"],
            "description": s["description"],
            "category": s["category"],
            "tools": s["tools"],
            "version": s["version"],
            "attribution": s["attribution"],
            "source": s["source"],
            "enabled": s["enabled"],
        }
        if include_body:
            item["raw_markdown"] = s["raw_markdown"]
            item["body"] = s["body"]
        results.append(item)
    return results


def get_skill(skill_id: str) -> Optional[Dict[str, Any]]:
    sid = skill_id.lower().strip()
    for s in list_skills(include_body=True):
        if s["id"] == sid or s["name"].lower() == sid:
            return s
    return None


def import_custom_skill(slug: str, markdown_content: str) -> Dict[str, Any]:
    """Import a user-supplied SKILL.md (e.g., from janestreet/agent_skills or custom quant workflow)."""
    clean_slug = re.sub(r"[^a-z0-9_-]+", "-", slug.strip().lower()).strip("-")
    if not SLUG_RE.match(clean_slug):
        raise ValueError("Skill ID must be 2–64 lowercase letters, digits, hyphens, or underscores.")
    if not markdown_content or len(markdown_content.strip()) < 20:
        raise ValueError("SKILL.md content is too short.")
    if len(markdown_content) > 100_000:
        raise ValueError("SKILL.md content exceeds 100 KB limit.")

    base = resolve_custom_skills_dir()
    target_dir = os.path.abspath(os.path.join(base, clean_slug))
    if not target_dir.startswith(base + os.sep):
        raise ValueError("Invalid skill directory path.")

    os.makedirs(target_dir, exist_ok=True)
    target_file = os.path.join(target_dir, "SKILL.md")
    with open(target_file, "w", encoding="utf-8") as fh:
        fh.write(markdown_content.strip() + "\n")

    # Automatically ensure newly imported skill is enabled
    broker_adapter.set_skill_enabled(clean_slug, True)
    saved = get_skill(clean_slug)
    if not saved:
        raise RuntimeError("Failed to reload imported skill.")
    return saved


def delete_custom_skill(skill_id: str) -> Dict[str, Any]:
    clean_slug = skill_id.strip().lower()
    if not SLUG_RE.match(clean_slug):
        raise ValueError("Invalid skill ID.")
    base = resolve_custom_skills_dir()
    target_dir = os.path.abspath(os.path.join(base, clean_slug))
    if not target_dir.startswith(base + os.sep) or not os.path.isdir(target_dir):
        raise ValueError("Custom skill not found (built-in skills can be disabled instead of deleted).")
    shutil.rmtree(target_dir)
    return {"deleted": clean_slug}


def build_active_skills_prompt(max_chars: int = 16000) -> Tuple[str, List[str]]:
    """Build the system prompt segment combining all enabled SKILL.md protocols."""
    active = [s for s in list_skills(include_body=True) if s["enabled"]]
    active_ids = [s["id"] for s in active]
    if not active:
        return "", []

    chunks: List[str] = [
        "## Loaded Platform Skills (`SKILL.md` Standard)",
        "Follow the protocols, guards, and tool rules of any relevant enabled skill below:",
    ]
    used = 0
    for s in active:
        header = (
            f"\n### Skill: `{s['name']}` (id={s['id']}, category={s['category']})\n"
            f"Description: {s['description']}\n"
        )
        body = s.get("body", "")
        block = header + body + "\n"
        if used + len(block) > max_chars:
            # Include summary header + pointer to `read_skill_manual` if context budget is tight
            short = header + "(Use `read_skill_manual` to inspect full instructions if triggered.)\n"
            chunks.append(short)
            used += len(short)
        else:
            chunks.append(block)
            used += len(block)

    return "\n".join(chunks), active_ids
