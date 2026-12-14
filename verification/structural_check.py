"""Structural and guideline checks for a BPMN 2.0 collaboration.

Usage: python3 structural_check.py model.bpmn

Checks (per process, sub-process scopes included):
  S1  every flow node except start events has an incoming sequence flow
  S2  every flow node except end events has an outgoing sequence flow
  S3  every flow node is reachable from a start event of its scope
  S4  every flow node can reach an end event of its scope
  S5  no implicit merge (activity/event with more than one incoming flow)
  S6  no implicit split (activity/event with more than one outgoing flow)
  S7  no mixed gateway (both several incoming and several outgoing flows)
  S8  diverging XOR/inclusive gateways have a label and labelled outgoing flows
  M1  every message catch element (message start/catch/boundary, receive task) has an incoming message flow
  M2  every send task / message throw element has an outgoing message flow
  D1  every data store reference is connected to at least one activity
  N1  activities, events and diverging gateways are named
  N2  plain start/end events inside sub-processes are named (minor)
"""
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict

NS = {"bpmn": "http://www.omg.org/spec/BPMN/20100524/MODEL"}
B = "{%s}" % NS["bpmn"]
TASKS = {"task", "userTask", "serviceTask", "sendTask", "receiveTask", "scriptTask", "businessRuleTask", "manualTask", "callActivity", "subProcess"}
GWS = {"exclusiveGateway", "parallelGateway", "eventBasedGateway", "inclusiveGateway"}
EVENTS = {"startEvent", "endEvent", "intermediateCatchEvent", "intermediateThrowEvent", "boundaryEvent"}


def local(tag):
    return tag.split("}")[1]


def check(path):
    root = ET.parse(path).getroot()
    issues = []
    byid = {e.get("id"): e for e in root.iter() if e.get("id")}
    msg_targets = {m.get("targetRef") for m in root.iter(B + "messageFlow")}
    msg_sources = {m.get("sourceRef") for m in root.iter(B + "messageFlow")}

    def scopes(el):
        yield el
        for sp in el.findall(B + "subProcess"):
            yield from scopes(sp)

    for proc in root.findall(B + "process"):
        pname = proc.get("name") or proc.get("id")
        for sc in scopes(proc):
            scope_name = pname if sc is proc else f"{pname} / {sc.get('name')}"
            # event sub-processes are triggered by events, not by sequence flows
            nodes = {e.get("id"): e for e in sc if local(e.tag) in TASKS | GWS | EVENTS
                     and e.get("triggeredByEvent") != "true"}
            inc, out = defaultdict(list), defaultdict(list)
            for f in sc.findall(B + "sequenceFlow"):
                out[f.get("sourceRef")].append(f)
                inc[f.get("targetRef")].append(f)
            starts = [i for i, e in nodes.items() if local(e.tag) == "startEvent"]
            boundaries = [i for i, e in nodes.items() if local(e.tag) == "boundaryEvent"]

            def reach(frontier, nxt):
                seen = set(frontier)
                while frontier:
                    cur = frontier.pop()
                    for x in nxt(cur):
                        if x not in seen:
                            seen.add(x)
                            frontier.append(x)
                return seen

            def succ(i):
                s = [f.get("targetRef") for f in out[i]]
                s += [b for b in boundaries if nodes[b].get("attachedToRef") == i]
                return s

            def pred(i):
                p = [f.get("sourceRef") for f in inc[i]]
                if local(nodes[i].tag) == "boundaryEvent":
                    p.append(nodes[i].get("attachedToRef"))
                return p

            fwd = reach(list(starts), succ)
            ends = [i for i, e in nodes.items() if local(e.tag) == "endEvent"]
            bwd = reach(list(ends), pred)
            for i, e in nodes.items():
                kind, name = local(e.tag), e.get("name") or ""
                label = f"{scope_name}: {kind} '{name or i}'"
                is_start = kind in ("startEvent", "boundaryEvent")
                if not is_start and not inc[i]:
                    issues.append(("S1", label, "no incoming sequence flow"))
                if kind != "endEvent" and not out[i]:
                    issues.append(("S2", label, "no outgoing sequence flow"))
                if i not in fwd:
                    issues.append(("S3", label, "not reachable from a start event"))
                if i not in bwd:
                    issues.append(("S4", label, "cannot reach an end event"))
                if kind not in GWS and len(inc[i]) > 1:
                    issues.append(("S5", label, "implicit merge"))
                if kind not in GWS and len(out[i]) > 1:
                    issues.append(("S6", label, "implicit split"))
                if kind in GWS and len(inc[i]) > 1 and len(out[i]) > 1:
                    issues.append(("S7", label, "mixed gateway (merge and split)"))
                if kind in ("exclusiveGateway", "inclusiveGateway") and len(out[i]) > 1:
                    if not name:
                        issues.append(("S8", label, "diverging gateway without a question label"))
                    if any(not f.get("name") for f in out[i]):
                        issues.append(("S8", label, "outgoing flow without a condition label"))
                has_msg = e.find(B + "messageEventDefinition") is not None
                if (kind == "receiveTask" or (has_msg and kind in ("startEvent", "intermediateCatchEvent", "boundaryEvent"))) and i not in msg_targets:
                    issues.append(("M1", label, "waits for a message that no message flow delivers"))
                if (kind == "sendTask" or (has_msg and kind in ("intermediateThrowEvent", "endEvent"))) and i not in msg_sources:
                    issues.append(("M2", label, "sends a message that no message flow carries"))
                inner = sc is not proc and kind in ("startEvent", "endEvent") and not has_msg
                if not name and inner:
                    issues.append(("N2", label, "unnamed start/end event inside a sub-process (minor)"))
                if not name and not inner and (kind in TASKS | EVENTS or (kind in GWS and len(out[i]) > 1 and kind != "parallelGateway" and kind != "eventBasedGateway")):
                    issues.append(("N1", label, "unnamed element"))
        used = set()
        for e in proc.iter():
            for a in e.findall(B + "dataInputAssociation"):
                used.add(a.findtext(B + "sourceRef"))
            for a in e.findall(B + "dataOutputAssociation"):
                used.add(a.findtext(B + "targetRef"))
        for ds in proc.iter(B + "dataStoreReference"):
            if ds.get("id") not in used:
                issues.append(("D1", f"{pname}: data store '{ds.get('name')}'", "not connected to any activity"))
    return issues


if __name__ == "__main__":
    found = check(sys.argv[1])
    for code, where, what in sorted(found):
        print(f"[{code}] {where}: {what}")
    print(f"\n{len(found)} issue(s) found")
