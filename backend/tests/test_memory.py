"""
Memory guards for small hosts (Render's free tier is 512 MB):
  * the shared, memory-lean embedder (storage/embedder.py)
  * the gate that holds heavy requests back while boot seeding is running
"""

import os
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import chromadb
import numpy as np

from storage import embedder


class TestLeanEmbedder(unittest.TestCase):
    def test_TC382_the_lean_embedder_is_active_by_default(self):
        self.assertIsNotNone(embedder.EMBEDDER)
        self.assertIn("embedding_function", embedder.collection_kwargs())

    def test_TC383_it_answers_to_the_name_chroma_stored_for_the_default(self):
        # Collections created with Chroma's stock embedder record it as "default".
        self.assertEqual(embedder.EMBEDDER.name(), "default")
        self.assertEqual(embedder.EMBEDDER.get_config(), {})

    def test_TC384_a_store_built_with_the_stock_embedder_still_opens(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
            client = chromadb.PersistentClient(path=d)
            stock = client.get_or_create_collection(name="evidence_test")          # stock embedder
            stock.upsert(ids=["a"], documents=["WHO: vaccines are safe"])
            del stock
            reopened = client.get_or_create_collection(name="evidence_test", **embedder.collection_kwargs())
            self.assertEqual(reopened.count(), 1)
            hit = reopened.query(query_texts=["vaccine safety"], n_results=1)
            self.assertEqual(hit["ids"][0], ["a"])

    def test_TC385_the_vectors_are_the_same_model_s_vectors(self):
        from chromadb.utils.embedding_functions.onnx_mini_lm_l6_v2 import ONNXMiniLM_L6_V2
        texts = ["Ballot-paper elections and EVM bans", "पीएम मोदी को दो का पहाड़ा"]
        stock = np.array(ONNXMiniLM_L6_V2()(texts))
        lean = np.array(embedder.EMBEDDER(texts))
        self.assertLess(float(np.abs(stock - lean).max()), 1e-5)

    def test_TC386_the_model_session_is_built_once_and_reused(self):
        # Chroma's stock default builds a new session on every call; that is the spike.
        embedder.EMBEDDER(["warm up"])
        first = embedder.EMBEDDER.model
        embedder.EMBEDDER(["another text"])
        self.assertIs(embedder.EMBEDDER.model, first)

    def test_TC387_the_session_runs_without_a_scratch_arena_and_on_one_thread(self):
        so = embedder._LeanOrt(__import__("onnxruntime")).SessionOptions()
        self.assertFalse(so.enable_cpu_mem_arena)
        self.assertFalse(so.enable_mem_pattern)
        self.assertEqual(so.intra_op_num_threads, 1)
        self.assertEqual(so.inter_op_num_threads, 1)

    def test_TC388_it_can_be_switched_off(self):
        with mock.patch.dict(os.environ, {"LEAN_EMBEDDER": "0"}):
            self.assertIsNone(embedder._build())

    def test_TC389_a_chroma_change_falls_back_instead_of_crashing(self):
        with mock.patch.dict(sys.modules, {"chromadb.utils.embedding_functions.onnx_mini_lm_l6_v2": None}):
            self.assertIsNone(embedder._build())


class TestSeedingGate(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import main
        cls.main = main

    def setUp(self):
        self.addCleanup(self.main._seeding_idle.set)       # never leave the gate shut

    def test_TC390_nothing_waits_when_no_seeding_is_running(self):
        self.main._seeding_idle.set()
        t0 = time.time()
        self.assertTrue(self.main.wait_for_seeding())
        self.assertLess(time.time() - t0, 0.5)

    def test_TC391_a_request_waits_while_seeding_runs_and_goes_on_when_it_ends(self):
        self.main._seeding_idle.clear()
        threading.Timer(0.4, self.main._seeding_idle.set).start()
        t0 = time.time()
        self.assertTrue(self.main.wait_for_seeding(timeout=5))
        self.assertGreaterEqual(time.time() - t0, 0.3)

    def test_TC392_a_stuck_seeding_run_cannot_block_a_request_forever(self):
        self.main._seeding_idle.clear()
        t0 = time.time()
        self.assertFalse(self.main.wait_for_seeding(timeout=0.3))
        self.assertLess(time.time() - t0, 2.0)

    def test_TC393_the_gate_reopens_even_if_seeding_fails(self):
        self.main._seeding_idle.clear()
        with mock.patch.object(self.main, "_seed_evidence_worker", side_effect=RuntimeError("boom")):
            with self.assertRaises(RuntimeError):
                self.main._run_seeding()
        self.assertTrue(self.main._seeding_idle.is_set())

    def test_TC394_starting_seeding_shuts_the_gate_until_the_thread_finishes(self):
        released = threading.Event()
        with mock.patch.object(self.main, "count_documents", return_value=0), \
             mock.patch.object(self.main, "_seed_evidence_worker", side_effect=lambda: released.wait(5)), \
             mock.patch.dict(os.environ, {"SEED_ON_START": "1"}):
            self.assertTrue(self.main.maybe_start_seeding())
            self.assertFalse(self.main._seeding_idle.is_set())
            released.set()
            self.assertTrue(self.main.wait_for_seeding(timeout=5))

    def test_TC395_the_pull_says_why_it_is_waiting(self):
        self.main._seeding_idle.clear()
        phases = []
        job = mock.Mock()
        job.set.side_effect = lambda **kw: (phases.append(kw.get("phase")),
                                            self.main._seeding_idle.set())      # seeding ends
        with mock.patch.object(self.main, "_database_ready", return_value=False):
            with self.assertRaises(Exception):
                self.main._run_pull(job, {}, 0, 1)
        self.assertEqual(phases[0], "waiting for the evidence store to finish loading")


if __name__ == "__main__":
    unittest.main(verbosity=2)
