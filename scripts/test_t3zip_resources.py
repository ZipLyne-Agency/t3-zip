import runpy
import unittest
from pathlib import Path

report = runpy.run_path(str(Path(__file__).with_name("t3zip-resources.py")))


class ResourceTests(unittest.TestCase):
    def test_shared_agent_nested_commands_and_unrelated_processes(self):
        rows = {1: (0, 0, 0, "T3 Zip"), 2: (1, 0, 0, "codex"),
                3: (2, 0, 0, "claude"), 4: (3, 0, 0, "node"),
                5: (0, 0, 0, "claude"), 6: (1, 0, 0, "claude"),
                7: (7, 0, 0, "codex"), 8: (1, 0, 0, "renderer")}
        self.assertEqual(report["ownership"](rows), {2: [2, 3, 4], 6: [6]})

    def test_folders_do_not_expose_prompt_or_claim_a_shared_project(self):
        home = Path("/home/test")
        label = report["label"]
        self.assertEqual(label(home / ".t3/scratch/private-prompt", home), "T3 scratch / shared")
        self.assertEqual(label(home / ".t3-zip/worktrees/mail/branch", home), "mail (worktree)")
        self.assertEqual(label(home, home), "home / shared")
        self.assertEqual(label(None, home), "unknown")
