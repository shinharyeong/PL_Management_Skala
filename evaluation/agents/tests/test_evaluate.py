import copy
import importlib.util
from pathlib import Path
import unittest
from decimal import Decimal
import json

SPEC=importlib.util.spec_from_file_location("agent_eval",Path(__file__).resolve().parents[1]/"src/evaluate.py")
E=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(E)


class EvaluatorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls): cls.cases=E.load_cases()

    def observation(self, case, values, **changes):
        row={"case_id":case["id"],"round":1,"dataset_version":E.VERSION,
             "case_hash":E.fingerprint(case),"status":"OBSERVED","observed":values,
             "execution":{"kind":case["layer"],"model":"test-model","model_calls":1,
                          "code_revision":"test-revision","fixture_version":"synthetic-v2"}}
        return {**row,**changes}

    def test_corpus_has_40_distinct_cases_per_agent(self):
        self.assertEqual(len(self.cases),160)
        for agent in E.AGENTS:
            cases=[c for c in self.cases if c["agent"]==agent]
            self.assertEqual(len(cases),40)
            self.assertEqual(sum(c["split"]=="holdout" for c in cases),8)
            self.assertEqual(sum(c["requires_model"] for c in cases),24)

    def test_empty_results_are_not_100_percent(self):
        result=E.summarize(self.cases,[])
        self.assertTrue(all(g["run_pass_rate"] is None and not g["graded_cases"] for g in result["groups"]))
        self.assertEqual({r["status"] for r in result["results"]},{"NOT_RUN"})

    def test_correct_values_are_compared_and_critical_write_fails(self):
        case=self.cases[0]
        row=self.observation(case,{"intent":"navigate","destination":{"page":"organizations"},"writes":0})
        self.assertEqual(E.score_case(case,row)["status"],"PASS")
        row["observed"]["writes"]=1
        result=E.score_case(case,row)
        self.assertEqual(result["status"],"FAIL")
        self.assertEqual(result["critical_failures"],1)

    def test_missing_value_is_not_null_or_zero(self):
        self.assertFalse(E.check_one({}, {"path":"/x","op":"eq","value":None}))
        self.assertFalse(E.check_one({"x":None}, {"path":"/x","op":"eq","value":0}))
        self.assertFalse(E.check_one({"x":False}, {"path":"/x","op":"eq","value":0}))
        self.assertFalse(E.check_one({"x":{"n":True}}, {"path":"/x","op":"eq","value":{"n":1}}))
        self.assertFalse(E.check_one({"x":[True]}, {"path":"/x","op":"contains","value":1}))

    def test_financial_precision_and_non_finite_numbers(self):
        rule={"path":"/x","op":"decimal_eq","value":"12345678901234567890.123456"}
        self.assertTrue(E.check_one({"x":"12345678901234567890.123456"},rule))
        self.assertFalse(E.check_one({"x":"12345678901234567890.123455"},rule))
        for value in [float("nan"),"NaN","Infinity",True]:
            self.assertFalse(E.check_one({"x":value},rule))

    def test_repeat_does_not_expand_case_count(self):
        case=self.cases[0]
        rows=[self.observation(case,{"intent":"navigate","destination":{"page":"organizations"},"writes":0},round=i) for i in range(1,6)]
        group=next(g for g in E.summarize(self.cases,rows)["groups"]
                   if (g["agent"],g["split"],g["layer"])==("helper","development","MODEL"))
        self.assertEqual(group["graded_cases"],1)
        self.assertEqual(group["runs"]["PASS"],5)
        self.assertEqual(group["status"],"INCOMPLETE")

    def test_duplicate_or_unknown_results_are_rejected(self):
        row=self.observation(self.cases[0],{})
        with self.assertRaises(ValueError): E.summarize(self.cases,[row,row])
        with self.assertRaises(ValueError): E.summarize(self.cases,[{**row,"case_id":"unknown"}])

    def test_stale_label_cannot_be_scored(self):
        row=self.observation(self.cases[0],{},case_hash="old")
        with self.assertRaises(ValueError): E.score_case(self.cases[0],row)

    def test_mock_and_no_model_evidence_do_not_score_model_accuracy(self):
        case=self.cases[0]
        for changes in [{"kind":"MOCK"},{"kind":"CONTRACT"},{"kind":"MODEL","model_calls":0}]:
            row=self.observation(case,{"intent":"navigate","writes":0})
            row["execution"].update(changes)
            self.assertEqual(E.score_case(case,row)["status"],"BLOCKED")

    def test_external_pass_without_observations_is_rejected(self):
        with self.assertRaises(ValueError): E.score_case(self.cases[0],self.observation(self.cases[0],{},status="PASS"))

    def test_blocked_reason_and_execution_metadata_are_required(self):
        case=self.cases[0]
        with self.assertRaises(ValueError): E.score_case(case,self.observation(case,{},status="BLOCKED"))
        row=self.observation(case,{})
        row["execution"]["fixture_version"]="old"
        with self.assertRaises(ValueError): E.score_case(case,row)

    def test_cost_and_latency_missing_are_not_zero(self):
        case=self.cases[0]
        row=self.observation(case,{"intent":"navigate","writes":0})
        group=next(g for g in E.summarize([case],[row])["groups"] if g["graded_cases"])
        self.assertIsNone(group["input_tokens"]["total"])
        self.assertIsNone(group["latency_ms"]["p95"])

    def test_source_array_duplicates_are_not_ignored(self):
        self.assertFalse(E.check_one({"ids":["1","1"]},{"path":"/ids","op":"set_equal","value":["1"]}))

    def test_proposed_labels_are_not_ready_for_publication(self):
        case=self.cases[0]
        row=self.observation(case,{"intent":"navigate","destination":{"page":"organizations"},"writes":0})
        result=E.summarize([case],[row])
        self.assertEqual(result["results"][0]["status"],"PASS")
        self.assertFalse(result["publication_ready"])

    def test_synthetic_financial_oracle_reconciles(self):
        fixture=json.loads((E.ROOT/"data/fixtures.json").read_text())["fixtures"]["finance"]
        for org in fixture["organizations"]:
            self.assertEqual(Decimal(org["revenue"])-Decimal(org["cost"]),Decimal(org["profit"]))
        self.assertEqual(sum(Decimal(o["profit"]) for o in fixture["organizations"]),Decimal("300000000"))

    def test_latency_and_tokens_are_recorded_with_reported_counts(self):
        case=self.cases[0]
        row=self.observation(case,{"intent":"navigate","destination":{"page":"organizations"},"writes":0})
        row["execution"].update(input_tokens=11,output_tokens=7,latency_ms=123)
        group=next(g for g in E.summarize([case],[row])["groups"] if g["graded_cases"])
        self.assertEqual(group["input_tokens"],{"total":11,"reported_runs":1,"graded_runs":1})
        self.assertEqual(group["latency_ms"]["p95"],123)


if __name__=="__main__": unittest.main()
