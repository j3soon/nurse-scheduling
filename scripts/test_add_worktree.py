"""Check that agent worktrees stay isolated, survive a changed mount path, and keep staging settings."""

# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Johnson Sun
# This test is mostly AI generated.

import fcntl
import os
import shutil
import subprocess
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HELPER = ROOT / "scripts/add_worktree.sh"
REMOVER = ROOT / "scripts/remove_worktree.sh"


class AgentWorktreeTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name) / "host checkout"
        self.root.mkdir()
        self.git("init", "-q")
        self.git("config", "--local", "user.name", "Worktree Test")
        self.git("config", "--local", "user.email", "worktree-test@example.invalid")
        (self.root / ".gitignore").write_text("/.worktrees/\n/artifacts/\n.env.*\n", encoding="utf-8")
        (self.root / "shared.txt").write_text("original\n", encoding="utf-8")
        self.git("add", ".")
        self.git("commit", "-qm", "Seed worktree fixture")

    def git(self, *args, cwd=None):
        return subprocess.check_output(
            ["git", "-C", str(cwd or self.root), *args],
            text=True,
            stderr=subprocess.PIPE,
            timeout=20,
        ).strip()

    def add(self, *args, cwd=None, env=None):
        return self.run_script(HELPER, *args, cwd=cwd, env=env)

    def remove(self, *args, env=None):
        return self.run_script(REMOVER, *args, env=env)

    def run_script(self, script, *args, cwd=None, env=None):
        return subprocess.run(
            ["bash", str(script), *args],
            cwd=cwd or self.root,
            env=env,
            text=True,
            capture_output=True,
            timeout=20,
            check=False,
        )

    def write_staging_env(self, root, text):
        path = root / "docker/.env.staging"
        path.parent.mkdir(exist_ok=True)
        path.write_text(text, encoding="utf-8")
        return path

    def test_parallel_checkouts_survive_a_different_mount_path(self):
        with ThreadPoolExecutor(max_workers=2) as workers:
            results = list(workers.map(self.add, ["feat/shared", "fix/shared"]))
        for result in results:
            self.assertEqual(result.returncode, 0, result.stderr)
        feature = self.root / ".worktrees/feat/shared"
        fix = self.root / ".worktrees/fix/shared"
        (feature / "shared.txt").write_text("feature change\n", encoding="utf-8")
        self.assertEqual((fix / "shared.txt").read_text(encoding="utf-8"), "original\n")
        self.assertEqual(self.git("status", "--porcelain"), "")
        for path in (feature, fix):
            gitdir = (
                (path / ".git")
                .read_text(encoding="utf-8")
                .removeprefix("gitdir: ")
                .strip()
            )
            self.assertFalse(Path(gitdir).is_absolute())
        relocated = self.root.with_name("container mount")
        self.root.rename(relocated)
        self.root = relocated
        feature = self.root / ".worktrees/feat/shared"
        fix = self.root / ".worktrees/fix/shared"
        self.assertEqual(self.git("branch", "--show-current", cwd=feature), "feat/shared")
        self.assertEqual(self.git("branch", "--show-current", cwd=fix), "fix/shared")
        self.git("add", "shared.txt", cwd=feature)
        self.git("commit", "-qm", "Independent agent change", cwd=feature)
        self.assertEqual(self.git("status", "--porcelain"), "")
        listing = self.git("worktree", "list", "--porcelain")
        self.assertNotIn("prunable", listing)
        self.git("worktree", "remove", str(feature))
        self.git("worktree", "remove", str(fix))

    def test_invalid_names_refs_and_existing_content_are_preserved(self):
        for name in (
            "../outside",
            "fix/nested/path",
            "fix/..",
            "bare-name",
            "agent/legacy",
            "j3soon/legacy",
        ):
            self.assertNotEqual(self.add(name).returncode, 0, name)
        self.assertNotEqual(self.add("fix/bad-base", "does-not-exist").returncode, 0)
        occupied = self.root / ".worktrees/fix/occupied"
        occupied.mkdir(parents=True)
        (occupied / "keep.txt").write_text("keep", encoding="utf-8")
        self.assertNotEqual(self.add("fix/occupied").returncode, 0)
        self.assertEqual((occupied / "keep.txt").read_text(encoding="utf-8"), "keep")
        self.git("branch", "fix/existing")
        self.assertNotEqual(self.add("fix/existing").returncode, 0)
        self.assertFalse((self.root / ".worktrees/fix/existing").exists())
        self.assertEqual(self.git("branch", "--list", "fix/bad-base"), "")

    def test_existing_flat_worktree_cannot_be_a_type_directory(self):
        legacy = self.root / ".worktrees/docs"
        self.git("worktree", "add", "--relative-paths", "-b", "docs/legacy", str(legacy))
        result = self.add("docs/nested")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("already contains a checkout", result.stderr)
        self.assertFalse((legacy / "nested").exists())
        self.assertEqual(self.git("branch", "--list", "docs/nested"), "")

    def test_linked_checkout_cannot_hide_git_metadata_outside_the_mount(self):
        self.assertEqual(self.add("feat/first").returncode, 0)
        checkout = self.root / ".worktrees/feat/first"
        result = self.add("fix/nested", cwd=checkout)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("main clone", result.stderr)
        self.assertFalse((checkout / ".worktrees").exists())

    def test_old_git_fails_before_creating_a_worktree(self):
        shim_dir = Path(self.temporary.name) / "bin"
        shim_dir.mkdir()
        shim = shim_dir / "git"
        shim.write_text(
            '#!/bin/sh\nif [ "$*" = "worktree add -h" ]; then echo "old Git help"; exit 129; fi\n'
            'exec "$WORKTREE_TEST_REAL_GIT" "$@"\n',
            encoding="utf-8",
        )
        shim.chmod(0o755)
        result = self.add(
            "fix/old",
            env={
                **os.environ,
                "PATH": f"{shim_dir}{os.pathsep}{os.environ['PATH']}",
                "WORKTREE_TEST_REAL_GIT": shutil.which("git"),
            },
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Git 2.48+", result.stderr)
        self.assertFalse((self.root / ".worktrees").exists())

    def test_new_checkout_receives_the_staging_env_file(self):
        self.write_staging_env(self.root, "API_TOKEN=main\n")
        self.assertEqual(self.add("feat/env").returncode, 0)
        checkout = self.root / ".worktrees/feat/env"
        self.assertEqual((checkout / "docker/.env.staging").read_text(encoding="utf-8"), "API_TOKEN=main\n")
        self.assertEqual(self.git("status", "--porcelain", cwd=checkout), "")

    def test_remove_requires_every_branch_commit_in_the_base(self):
        self.git("branch", "dev")
        self.assertEqual(self.add("fix/merge").returncode, 0)
        checkout = self.root / ".worktrees/fix/merge"
        (checkout / "shared.txt").write_text("fix\n", encoding="utf-8")
        self.git("commit", "-qam", "Unmerged fix", cwd=checkout)
        result = self.remove("fix/merge")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("Unmerged fix", result.stderr)
        self.assertTrue(checkout.exists())
        self.git("branch", "-f", "dev", "fix/merge")
        result = self.remove("fix/merge")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(checkout.parent.exists())
        self.assertEqual(self.git("branch", "--list", "fix/merge"), "")

    def test_remove_cleans_branch_config_before_reusing_the_name(self):
        self.git("branch", "dev")
        self.assertEqual(self.add("fix/reuse").returncode, 0)
        self.git("config", "--local", "branch.fix/reuse.remote", ".")
        self.git("config", "--local", "branch.fix/reuse.merge", "refs/heads/old-target")
        self.git("config", "--local", "branch.fix/reuse.rebase", "true")
        self.git("config", "--local", "branch.fix/reuse.other.rebase", "true")

        removed = self.remove("fix/reuse")
        self.assertEqual(removed.returncode, 0, removed.stderr)
        recreated = self.add("fix/reuse")
        self.assertEqual(recreated.returncode, 0, recreated.stderr)
        keys = self.git("config", "--local", "--name-only", "--list").splitlines()
        self.assertFalse(any(key.rsplit(".", 1)[0] == "branch.fix/reuse" for key in keys))
        self.assertIn("branch.fix/reuse.other.rebase", keys)

    def test_remove_checks_the_branch_when_a_tag_has_the_same_name(self):
        self.git("branch", "dev")
        self.assertEqual(self.add("fix/merge").returncode, 0)
        checkout = self.root / ".worktrees/fix/merge"
        (checkout / "shared.txt").write_text("fix\n", encoding="utf-8")
        self.git("commit", "-qam", "Unmerged fix", cwd=checkout)
        tip = self.git("rev-parse", "HEAD", cwd=checkout)
        self.git("tag", "fix/merge", "dev")

        result = self.remove("fix/merge")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("Unmerged fix", result.stderr)
        self.assertTrue(checkout.exists())
        self.assertEqual(self.git("rev-parse", "refs/heads/fix/merge"), tip)

    def test_remove_preserves_a_branch_that_advances_during_removal(self):
        self.git("branch", "dev")
        self.assertEqual(self.add("fix/merge").returncode, 0)
        self.git("config", "--local", "branch.fix/merge.rebase", "true")
        checkout = self.root / ".worktrees/fix/merge"
        new_tip = self.git("commit-tree", "dev^{tree}", "-p", "dev", "-m", "Concurrent commit")
        shim_dir = Path(self.temporary.name) / "bin"
        shim_dir.mkdir()
        shim = shim_dir / "git"
        shim.write_text(
            '#!/bin/sh\nset -e\n'
            'if [ "$1" = worktree ] && [ "$2" = remove ]; then\n'
            '  "$WORKTREE_TEST_REAL_GIT" "$@"\n'
            '  exec "$WORKTREE_TEST_REAL_GIT" update-ref refs/heads/fix/merge "$WORKTREE_TEST_NEW_TIP"\n'
            'fi\n'
            'exec "$WORKTREE_TEST_REAL_GIT" "$@"\n',
            encoding="utf-8",
        )
        shim.chmod(0o755)
        result = self.remove(
            "fix/merge",
            env={
                **os.environ,
                "PATH": f"{shim_dir}{os.pathsep}{os.environ['PATH']}",
                "WORKTREE_TEST_REAL_GIT": shutil.which("git"),
                "WORKTREE_TEST_NEW_TIP": new_tip,
            },
        )
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("branch was kept", result.stderr)
        self.assertFalse(checkout.exists())
        self.assertEqual(self.git("rev-parse", "refs/heads/fix/merge"), new_tip)
        self.assertEqual(self.git("config", "--local", "--get", "branch.fix/merge.rebase"), "true")

    def test_remove_accepts_a_cherry_picked_branch(self):
        self.git("branch", "dev")
        self.assertEqual(self.add("fix/pick").returncode, 0)
        checkout = self.root / ".worktrees/fix/pick"
        (checkout / "picked.txt").write_text("fix\n", encoding="utf-8")
        self.git("add", "picked.txt", cwd=checkout)
        self.git("commit", "-qm", "Picked fix", cwd=checkout)
        (checkout / "picked.txt").write_text("follow-up\n", encoding="utf-8")
        self.git("commit", "-qam", "Unpicked follow-up", cwd=checkout)
        self.git("switch", "-q", "dev")
        (self.root / "dev.txt").write_text("dev\n", encoding="utf-8")
        self.git("add", "dev.txt")
        self.git("commit", "-qm", "Advance dev")
        self.git("cherry-pick", "fix/pick~1")
        result = self.remove("fix/pick")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("Unpicked follow-up", result.stderr)
        self.assertNotIn("Picked fix", result.stderr)

        self.git("cherry-pick", "fix/pick")
        result = self.remove("fix/pick")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Deleted branch fix/pick", result.stdout)
        self.assertFalse(checkout.exists())
        self.assertEqual(self.git("branch", "--list", "fix/pick"), "")

    def test_remove_keeps_a_branch_whose_pick_lost_whitespace(self):
        self.git("branch", "dev")
        self.assertEqual(self.add("fix/indent").returncode, 0)
        checkout = self.root / ".worktrees/fix/indent"
        (checkout / "indent.py").write_text("if True:\n\tVALUE = 1\n", encoding="utf-8")
        self.git("add", "indent.py", cwd=checkout)
        self.git("commit", "-qm", "Indent with a tab", cwd=checkout)
        self.git("switch", "-q", "dev")
        (self.root / "indent.py").write_text("if True:\n    VALUE = 1\n", encoding="utf-8")
        self.git("add", "indent.py")
        self.git("commit", "-qm", "Indent with spaces")
        self.assertTrue(self.git("cherry", "dev", "fix/indent").startswith("- "))
        result = self.remove("fix/indent")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("Indent with a tab", result.stderr)
        self.assertTrue(checkout.exists())
        self.git("config", "--local", "color.ui", "always")
        result = self.remove("fix/indent")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("Indent with a tab", result.stderr)
        self.assertTrue(checkout.exists())

    def test_remove_keeps_a_branch_when_an_identical_patch_changed_another_block(self):
        block = "header\nfirst\nsecond\nthird\nVALUE=1\nfourth\nfifth\nsixth\nfooter\n"
        (self.root / "shared.txt").write_text(block * 2, encoding="utf-8")
        self.git("commit", "-qam", "Add two identical blocks")
        self.git("branch", "dev")
        self.assertEqual(self.add("fix/repeated").returncode, 0)
        checkout = self.root / ".worktrees/fix/repeated"
        changed = block.replace("VALUE=1", "VALUE=2")
        (checkout / "shared.txt").write_text(changed + block, encoding="utf-8")
        self.git("commit", "-qam", "Change the first block", cwd=checkout)
        self.git("switch", "-q", "dev")
        (self.root / "shared.txt").write_text(block + changed, encoding="utf-8")
        self.git("commit", "-qam", "Change the second block")
        self.assertTrue(self.git("cherry", "dev", "fix/repeated").startswith("- "))

        result = self.remove("fix/repeated")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("would change dev", result.stderr)
        self.assertTrue(checkout.exists())
        self.assertEqual(self.git("branch", "--list", "fix/repeated"), "+ fix/repeated")

    def test_remove_checks_the_changes_of_merge_commits(self):
        self.git("branch", "dev")
        self.assertEqual(self.add("fix/merge").returncode, 0)
        checkout = self.root / ".worktrees/fix/merge"
        (checkout / "fix.txt").write_text("fix\n", encoding="utf-8")
        self.git("add", "fix.txt", cwd=checkout)
        self.git("commit", "-qm", "Branch fix", cwd=checkout)
        self.git("switch", "-q", "dev")
        (self.root / "dev.txt").write_text("dev\n", encoding="utf-8")
        self.git("add", "dev.txt")
        self.git("commit", "-qm", "Advance dev")
        self.git("merge", "-q", "--no-edit", "dev", cwd=checkout)
        self.git("cherry-pick", "fix/merge~1")
        # A clean merge of dev adds nothing of its own.
        self.assertEqual(self.git("cherry", "dev", "fix/merge").count("+"), 0)
        self.git("branch", "keep", "fix/merge")
        (checkout / "extra.txt").write_text("only in the merge\n", encoding="utf-8")
        self.git("add", "extra.txt", cwd=checkout)
        self.git("commit", "-q", "--amend", "--no-edit", cwd=checkout)
        result = self.remove("fix/merge")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("Merge branch 'dev'", result.stderr)

        self.git("reset", "-q", "--hard", "keep", cwd=checkout)
        result = self.remove("fix/merge")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(checkout.exists())

    def test_remove_waits_for_a_decision_on_a_changed_staging_env(self):
        self.git("branch", "dev")
        main_env = self.write_staging_env(self.root, "KEEP=1\nTOKEN=old-secret\nDROP=1\n")
        changed = "KEEP=1\nTOKEN=new-secret\nADDED=1\n"
        for name in ("fix/keep", "fix/update"):
            self.assertEqual(self.add(name).returncode, 0)
            self.write_staging_env(self.root / ".worktrees" / name, changed)
        result = self.remove("fix/keep")
        self.assertEqual(result.returncode, 3, result.stderr)
        for line in ("added: ADDED", "removed: DROP", "changed: TOKEN"):
            self.assertIn(line, result.stderr)
        self.assertNotIn("secret", result.stdout + result.stderr)
        self.assertTrue((self.root / ".worktrees/fix/keep").exists())
        self.assertEqual(self.remove("fix/keep", "--keep-env-staging").returncode, 0)
        self.assertIn("TOKEN=old-secret", main_env.read_text(encoding="utf-8"))
        self.assertEqual(self.remove("fix/update", "--update-env-staging").returncode, 0)
        self.assertEqual(main_env.read_text(encoding="utf-8"), changed)

    def test_remove_keeps_a_main_staging_env_changed_after_the_copy(self):
        self.git("branch", "dev")
        main_env = self.write_staging_env(self.root, "TOKEN=old\n")
        self.assertEqual(self.add("fix/stale").returncode, 0)
        main_env.write_text("TOKEN=rotated\n", encoding="utf-8")
        result = self.remove("fix/stale")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Only the main clone changed", result.stdout)
        self.assertEqual(main_env.read_text(encoding="utf-8"), "TOKEN=rotated\n")

    def test_remove_explains_how_to_recover_from_a_partial_staging_env_write(self):
        self.git("branch", "dev")
        main_env = self.write_staging_env(self.root, "TOKEN=old\n")
        self.assertEqual(self.add("fix/env").returncode, 0)
        checkout = self.root / ".worktrees/fix/env"
        changed = "TOKEN=new\n"
        worktree_env = self.write_staging_env(checkout, changed)

        shim_dir = Path(self.temporary.name) / "bin"
        shim_dir.mkdir()
        shim = shim_dir / "cat"
        shim.write_text(
            '#!/bin/sh\n'
            'if [ "${2:-}" = "$WORKTREE_TEST_STAGING_ENV" ]; then printf "TOKEN="; exit 1; fi\n'
            'exec "$WORKTREE_TEST_REAL_CAT" "$@"\n',
            encoding="utf-8",
        )
        shim.chmod(0o755)
        result = self.remove(
            "fix/env",
            "--update-env-staging",
            env={
                **os.environ,
                "PATH": f"{shim_dir}{os.pathsep}{os.environ['PATH']}",
                "WORKTREE_TEST_REAL_CAT": shutil.which("cat"),
                "WORKTREE_TEST_STAGING_ENV": str(worktree_env),
            },
        )
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(main_env.read_text(encoding="utf-8"), "TOKEN=")
        self.assertEqual(worktree_env.read_text(encoding="utf-8"), changed)
        self.assertIn("It may be incomplete.", result.stderr)
        self.assertIn("restore the main file from a backup before using --keep-env-staging", result.stderr)

        result = self.remove("fix/env", "--update-env-staging")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(main_env.read_text(encoding="utf-8"), changed)
        self.assertFalse(checkout.exists())

    def test_remove_keeps_local_chat_history_until_the_user_decides(self):
        self.git("branch", "dev")
        self.assertEqual(self.add("fix/chat").returncode, 0)
        checkout = self.root / ".worktrees/fix/chat"
        data = checkout / "artifacts/dev-postgres/pg16/data"
        data.mkdir(parents=True)
        (data / "PG_VERSION").write_text("16\n", encoding="utf-8")
        result = self.remove("fix/chat")
        self.assertEqual(result.returncode, 4, result.stderr)
        self.assertIn("--delete-chat-history", result.stderr)

        (data / "postmaster.pid").write_text("123\n", encoding="utf-8")
        result = self.remove("fix/chat", "--delete-chat-history")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("start_postgres.sh --stop", result.stderr)
        self.assertTrue((data / "PG_VERSION").exists())
        self.assertIn(str(checkout), self.git("worktree", "list"))
        (data / "postmaster.pid").unlink()

        # The dev container account `user` keeps its cluster in pg<major>-user.
        user_data = checkout / "artifacts/dev-postgres/pg16-user/data"
        user_data.mkdir(parents=True)
        (user_data / "postmaster.pid").write_text("123\n", encoding="utf-8")
        result = self.remove("fix/chat", "--delete-chat-history")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("start_postgres.sh --stop", result.stderr)
        (user_data / "postmaster.pid").unlink()

        old_data = checkout / "artifacts/dev-postgres/data"
        old_data.mkdir()
        pid_file = old_data / "postmaster.pid"
        pid_file.write_text("123\n", encoding="utf-8")
        result = self.remove("fix/chat", "--delete-chat-history")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn(f"Use pg_ctl to stop the server for {old_data}", result.stderr)
        self.assertTrue(pid_file.exists())
        pid_file.unlink()

        result = self.remove("fix/chat", "--delete-chat-history")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(checkout.exists())

    @unittest.skipUnless(shutil.which("flock"), "remove_worktree.sh takes the PostgreSQL start lock with flock")
    def test_remove_refuses_while_postgres_starts(self):
        self.git("branch", "dev")
        self.assertEqual(self.add("fix/starting").returncode, 0)
        checkout = self.root / ".worktrees/fix/starting"
        postgres_dir = checkout / "artifacts/dev-postgres"
        postgres_dir.mkdir(parents=True)
        with (postgres_dir / "start.lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            result = self.remove("fix/starting", "--delete-chat-history")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("PostgreSQL is starting", result.stderr)
        self.assertIn(str(checkout), self.git("worktree", "list"))

        result = self.remove("fix/starting", "--delete-chat-history")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(checkout.exists())

    @unittest.skipIf(hasattr(os, "geteuid") and os.geteuid() == 0, "root can delete every directory")
    def test_remove_stops_before_a_directory_this_account_cannot_delete(self):
        self.git("branch", "dev")
        self.assertEqual(self.add("fix/owned").returncode, 0)
        checkout = self.root / ".worktrees/fix/owned"
        locked = checkout / "artifacts/cache"
        locked.mkdir(parents=True)
        (locked / "entry").write_text("kept\n", encoding="utf-8")
        locked.chmod(0o500)
        self.addCleanup(lambda: locked.exists() and locked.chmod(0o700))
        result = self.remove("fix/owned")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn(str(locked), result.stderr)
        self.assertIn("chmod -R u+rwX", result.stderr)
        self.assertNotIn("sudo chown", result.stderr)
        self.assertTrue((locked / "entry").exists())
        self.assertIn(str(checkout), self.git("worktree", "list"))

        locked.chmod(0o700)
        self.assertEqual(self.remove("fix/owned").returncode, 0)
        self.assertFalse(checkout.exists())


if __name__ == "__main__":
    unittest.main()
