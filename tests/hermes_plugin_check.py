"""Behaviour check for the Hermes plugin (.hermes/__init__.py) against a stand-in for
Hermes' plugin context. Run by tests/hermes-plugin.test.js; exits non-zero on failure."""

import importlib.util
import os
import re
import shutil
import subprocess
import sys
import tempfile
import types
from pathlib import Path

PLUGIN = Path(__file__).resolve().parent.parent / ".hermes"


def load():
    spec = importlib.util.spec_from_file_location("honey_hermes_plugin", PLUGIN / "__init__.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class OldCtx:
    """Hermes before register_system_prompt_section."""

    def __init__(self):
        self.sections, self.hooks, self.commands, self.skills = {}, {}, {}, {}

    def register_hook(self, name, fn):
        self.hooks[name] = fn

    def register_command(self, name, fn, **_):
        self.commands[name] = fn

    def register_skill(self, name, path, description=""):
        assert Path(path).is_file(), path
        self.skills[name] = description


class Ctx(OldCtx):
    def register_system_prompt_section(self, id, content, *, position, max_chars):
        self.sections[id] = (content, max_chars)


mod = load()
ctx = Ctx()
mod.register(ctx)

on_disk = sorted(p.name for p in (PLUGIN / "skills").iterdir() if (p / "SKILL.md").is_file())
assert sorted(ctx.skills) == on_disk, (sorted(ctx.skills), on_disk)
assert all(ctx.skills.values()), "every skill needs a description for the skill catalogue"

content, max_chars = ctx.sections["honey.core"]
text = content({})
assert (PLUGIN / "COMPACT.md").read_text(encoding="utf-8").strip() in text
assert mod.CHECK_GUARD in text and mod.TEST_RULE in text
assert len(text) <= max_chars, len(text)
assert all(f"honey:{n}" in text for n in on_disk)

# A skill that runs bin/check.js finds it two directories above its SKILL.md.
for name in on_disk:
    if "bin/check.js" in (PLUGIN / "skills" / name / "SKILL.md").read_text(encoding="utf-8"):
        assert (PLUGIN / "skills" / name / ".." / ".." / "bin" / "check.js").resolve().is_file(), name

# Skills that cannot work from a Hermes install are not shipped; what the shipped ones
# point at is in the plugin folder.
assert not {"honey-gain", "honey-px", "honey-superpowers"} & set(on_disk), on_disk
for rel in ("bin/eso.js", "eso/index.js", "eso/ccr.js", "agents/hive-scout.md", "agents/hive-reviewer.md",
            "scripts/eco-session.js", "hooks/eco.js", "hooks/eco-config.json",
            "hooks/honey-state.js"):
    assert (PLUGIN / rel).is_file(), rel

# Entry-time GC on terminal output: rewrites only when shorter, restorable, off with /honey off.
gc = ctx.hooks["transform_terminal_output"]
stash_dir = tempfile.mkdtemp(prefix="honey-hermes-check-")
os.environ["HONEY_CCR_DIR"] = stash_dir
call = dict(command="x", returncode=0, task_id="", env_type="local")
storm = "\r\n".join(["2026-01-01T00:00:00Z retrying connection to db:5432"] * 200 + ["done"])
blanks = "\n".join([f"step {i} ok" for i in range(200)] + ["", "", "", ""] + [f"check {i} ok" for i in range(200)])
assert gc(output="short", **call) is None
assert gc(output=storm, **call) is None, "without Hermes' redaction nothing is rewritten or stashed"
assert os.listdir(stash_dir) == []

# Stand-ins for Hermes' redaction and control-sequence stripping. Like Hermes', the
# redaction masks an assignment only when the name sits directly before `=`, and it
# records the command it was given.
seen = []
redact = types.ModuleType("agent.redact")
redact.redact_terminal_output = lambda output, command=None, **_: (
    seen.append(command), re.sub(r"(?m)^(DB_PASSWORD=).*$", r"\1***", output))[1]
sys.modules["agent"], sys.modules["agent.redact"] = types.ModuleType("agent"), redact
assert gc(output=storm, **call) is None, "without Hermes' control-sequence stripping nothing is rewritten"
assert os.listdir(stash_dir) == []
ansi = types.ModuleType("tools.ansi_strip")
ansi.strip_ansi = lambda text: re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", text)
sys.modules["tools"], sys.modules["tools.ansi_strip"] = types.ModuleType("tools"), ansi

assert gc(output=blanks, **call) is None, "a rewrite that is not shorter is refused"
if shutil.which("node"):
    view = gc(output=storm, **call)
    assert view and len(view) < len(storm), view
    cmd = re.search(r'`HONEY_CCR_DIR="([^"]+)" node "([^"]+)" retrieve ([0-9a-f]{16})`', view)
    assert cmd and Path(cmd.group(2)).is_file(), view
    restore = dict(os.environ, HONEY_CCR_DIR=cmd.group(1))
    back = subprocess.run(["node", cmd.group(2), "retrieve", cmd.group(3)], capture_output=True, env=restore).stdout
    assert back.decode("utf-8") == storm, "the stash restores the original byte for byte"
    # The restore command's own output is left alone, or the original could never be read.
    assert gc(output=storm, **{**call, "command": cmd.group(0).strip("`")}) is None
    # Other backends cannot reach this machine's stash; background output arrives as "".
    for remote in ("docker", "ssh", ""):
        assert gc(output=storm, **{**call, "env_type": remote}) is None, remote
    # Redaction runs first, for the command that produced the output: no secret in view or stash.
    # A colour code inside the name must not hide the assignment from redaction.
    for line in ("DB_PASSWORD=hunter2", "DB_\x1b[01;31m\x1b[KPASSWORD\x1b[m\x1b[K=hunter2"):
        secret = "\n".join([line] + ["retrying connection to db:5432"] * 200)
        view = gc(output=secret, **{**call, "command": "cat .env && npm ci"})
        assert view and "hunter2" not in view and seen[-1] == "cat .env && npm ci", view
        for name in os.listdir(stash_dir):
            assert "hunter2" not in (Path(stash_dir) / name).read_text(encoding="utf-8"), (line, name)
    ctx.commands["honey"]("off")
    assert gc(output=storm, **call) is None, "/honey off disables the GC"
    ctx.commands["honey"]("full")
    real_path = os.environ["PATH"]
    os.environ["PATH"] = ""
    try:
        assert gc(output=storm, **call) is None, "no node on PATH: output unchanged"
    finally:
        os.environ["PATH"] = real_path

hook, honey = ctx.hooks["pre_llm_call"], ctx.commands["honey"]
assert hook(is_first_turn=True) is None, "default level adds nothing per turn"
assert "ultra" in honey("ultra") and "ultra" in hook()["context"]
honey("off")
assert "off" in hook()["context"].lower()
assert honey("bogus").startswith("Usage")
honey("full")
assert hook() is None

# /honey stats: what Honey kept out of a session's model calls, counted only from what Hermes
# reports (docs/superpowers/specs/2026-12-01-honey-stats-design.md).
api, compacted = ctx.hooks["post_api_request"], ctx.hooks["post_compaction"]
declared = re.findall(r"(?m)^  - (\w+)$", (PLUGIN / "plugin.yaml").read_text(encoding="utf-8"))
assert sorted(declared) == sorted(ctx.hooks), (declared, sorted(ctx.hooks))
own = mod.own_tokens_per_call()
assert own >= len(text) // 4, own
assert "no model calls" in honey("stats", session_id="s-none").lower()
assert "session" in honey("stats").lower(), "without a session id the reply says so"
# Hermes binds the running tool call's session in a context variable; the terminal hook's own
# task_id is a sandbox key such as "default", so it must not be what files a cut.
import contextvars
approval = types.ModuleType("tools.approval_context")
approval._approval_session_id = contextvars.ContextVar("approval_session_id", default="")
sys.modules["tools.approval_context"] = approval
tool_session = approval._approval_session_id.set
hook(session_id="s1", task_id="uuid-turn-1", is_first_turn=True)
api(session_id="s1", task_id="uuid-turn-1", usage={"prompt_tokens": 10000})
assert mod._stats["s1"]["calls"] == 1 and mod._stats["s1"]["input"] == 10000
assert mod._stats["s1"]["own"] == own and mod._stats["s1"]["from_start"]
if shutil.which("node"):
    limits = types.ModuleType("tools.tool_output_limits")
    limits.get_max_bytes = lambda: 10**9
    sys.modules["tools.tool_output_limits"] = limits
    sandbox_key = {**call, "task_id": "default"}
    tool_session("s1")
    view = gc(output=storm, **sandbox_key)
    cut = (len(storm) - len(view)) // 4
    assert cut > 0 and mod._stats["s1"]["cuts"] == 1, "a cut is filed under the running tool call's session"
    assert mod._stats["s1"]["kept"] == 0, "the call that ran the tool did not carry the output yet"
    api(session_id="s1", task_id="uuid-turn-2", usage={"prompt_tokens": 12000})
    api(session_id="s1", task_id="uuid-turn-2", usage={"prompt_tokens": 13000})
    assert mod._stats["s1"]["kept"] == 2 * cut, (mod._stats["s1"], cut)
    # Hermes cuts long output to its own limit after this hook: only the part it would have kept counts.
    limits.get_max_bytes = lambda: 1000
    view2 = gc(output=storm, **sandbox_key)
    assert mod._stats["s1"]["live"] == cut + (1000 - min(len(view2), 1000)) // 4
    limits.get_max_bytes = lambda: 10**9
    # Compaction: Hermes continues under a new session id; totals move with it, nothing more is carried.
    compacted(session_id="s2", old_session_id="s1")
    kept = mod._stats["s2"]["kept"]
    api(session_id="s2", task_id="uuid-turn-3", usage={"prompt_tokens": 5000})
    assert mod._stats["s2"]["kept"] == kept and "s1" not in mod._stats
    report = honey("stats", session_id="s2")
    assert "Terminal output cut: 2 outputs" in report and "4 model calls" in report, report
    assert "not counted" in report, report
    # A cut from a session with no record, or with no session bound, is dropped, never guessed.
    for unknown in ("s-unknown", ""):
        tool_session(unknown)
        gc(output=storm, **sandbox_key)
    assert sum(s["cuts"] for s in mod._stats.values()) == 2 and "s-unknown" not in mod._stats
    tool_session("")
# The record is capped: the oldest sessions are dropped first.
for i in range(mod.STATS_MAX_SESSIONS + 5):
    api(session_id=f"cap-{i}", task_id=f"cap-{i}", usage={"prompt_tokens": 1})
assert len(mod._stats) == mod.STATS_MAX_SESSIONS and "cap-0" not in mod._stats
assert api(session_id="s3", task_id="t3", usage=None) is None, "a call without usage is counted, not fatal"
assert re.search(r"since \d\d:\d\d", honey("stats", session_id="s-none")), "the empty reply says when counting began"

# Hermes builds a new module object on every forced plugin rediscovery (install --enable,
# plugins enable, reload-plugins), in the same process. The new module keeps this process's
# counters and pinned level; only a process restart starts them again.
honey("ultra")
again, again_ctx = load(), Ctx()
again.register(again_ctx)
assert again is not mod
assert again._stats.get("s3", {}).get("calls") == 1, "a plugin reload keeps the session counters"
assert "1 model calls" in again_ctx.commands["honey"]("stats", session_id="s3")
assert "ultra" in again_ctx.hooks["pre_llm_call"]()["context"], "a plugin reload keeps the pinned level"
again_ctx.commands["honey"]("full")
assert again_ctx.hooks["pre_llm_call"]() is None and hook() is None, "both module copies share one level"

old = OldCtx()
load().register(old)
assert text in old.hooks["pre_llm_call"](is_first_turn=True)["context"]
assert old.hooks["pre_llm_call"](is_first_turn=False) is None
old.commands["honey"]("off")
assert "HONEY (I Shrunk" not in old.hooks["pre_llm_call"](is_first_turn=True)["context"], "off sends no directive"

print("ok: hermes plugin")
sys.exit(0)
